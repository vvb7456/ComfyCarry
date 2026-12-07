"""Model metadata index backed by the instance SQLite database.

The model index is deliberately kept in one place.  Download and enrich callers
pass resolver output here, while list/detail/generation callers only read the
normalized rows.  A model file is identified by its resolved absolute path;
``models.id`` is the identifier exposed by HTTP routes.
"""

from __future__ import annotations

import json
import logging
import os
import threading
from concurrent.futures import ThreadPoolExecutor
import time
from pathlib import Path
from typing import Any

from ..config import (
    COMFYUI_DIR,
    MODEL_DIRS,
    MODEL_EXTENSIONS,
    WORKSPACE_ROOT,
    get_extra_model_paths,
)
from ..db import db
from . import arch_detect as _arch_detect
from .arch_detect import arch_from_base_model, detect_arch

_CN_CATEGORIES = frozenset({"controlnet", "model_patches"})


def _arch_detect_version() -> int:
    return int(getattr(_arch_detect, "ARCH_DETECT_VERSION", 1))


def _probe_file_arch(filepath: str, relative_path: str, category: str) -> tuple[str, dict[str, Any]]:
    """探测本地文件架构；ControlNet / ModelPatch 同步提取加载器类型与是否 Union。"""
    if category == "auxiliary":
        return "unknown", {}
    if category in _CN_CATEGORIES:
        fn = getattr(_arch_detect, "detect_controlnet_info", None)
        if callable(fn):
            info = fn(filepath, relative_path) or {}
            extra: dict[str, Any] = {}
            if info.get("loader_type"):
                extra["cn_loader_type"] = info["loader_type"]
            if info.get("is_union"):
                extra["cn_is_union"] = True
            return _text(info.get("arch")) or "unknown", extra
    return (detect_arch(filepath, relative_path) or "unknown"), {}


def _refine_coarse_arch(coarse: str, fine: str, category: str = "") -> str:
    """委托给 arch_detect.refine_coarse_arch（单一真相源，包含 wan22_t2v 与全部可细化子架构）。"""
    fn = getattr(_arch_detect, "refine_coarse_arch", None)
    if callable(fn):
        return fn(coarse, fine, category)
    return coarse


def _merge_arch(source_arch: str, old_arch: str, detected_arch: str, *, category: str = "") -> str:
    """统一优先级：白名单/CivitAI 明确来源 > 已有有效值 > 文件头/目录检测 > unknown；
    同家族内允许精确文件头子架构细化粗粒度外部标签（flux2 / wan / wan22）。"""
    if source_arch and source_arch != "unknown":
        return _refine_coarse_arch(source_arch, detected_arch, category)
    if old_arch and old_arch != "unknown":
        return _refine_coarse_arch(old_arch, detected_arch, category)
    if detected_arch and detected_arch != "unknown":
        return detected_arch
    return "unknown"

log = logging.getLogger(__name__)

_PREVIEW_EXTENSIONS = (".jpg", ".jpeg", ".png", ".webp")
_auto_enrich_lock = threading.Lock()
_auto_enrich_queued: set[int] = set()
_auto_enrich_attempted: set[int] = set()
_auto_enrich_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="model-enrich")
_scan_lock = threading.Lock()
_last_scan_time = 0.0
_last_scan_result: dict | None = None
_hash_locks_guard = threading.Lock()
_hash_locks: dict[str, threading.Lock] = {}


def _json_dump(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def _text(value: Any) -> str:
    if value is None:
        return ""
    return str(value).strip()


def _normalize_words(value: list[str]) -> list[str]:
    """Split comma-delimited trigger values, preserving first-seen spelling."""
    result: list[str] = []
    seen: set[str] = set()
    for item in value or []:
        for part in item.split(","):
            word = part.strip()
            if word and word not in seen:
                seen.add(word)
                result.append(word)
    return result


def _normalize_image(image: Any) -> dict[str, Any] | None:
    if not isinstance(image, dict):
        return None
    url = _text(image.get("url"))
    if not url:
        return None
    raw_meta = image.get("meta")
    if not isinstance(raw_meta, dict):
        raw_meta = {}
    # Accept both the CivitAI wire shape and an already normalized image.
    meta: dict[str, Any] = {}
    meta_keys = {
        "seed": "seed",
        "prompt": "prompt",
        "positive": "prompt",
        "negativePrompt": "negative_prompt",
        "negative_prompt": "negative_prompt",
        "steps": "steps",
        "sampler": "sampler",
        "cfgScale": "cfg_scale",
        "cfg_scale": "cfg_scale",
        "Model": "model",
        "model": "model",
        "resources": "resources",
    }
    for source_key, target_key in meta_keys.items():
        if source_key in raw_meta and target_key not in meta:
            meta[target_key] = raw_meta[source_key]

    result: dict[str, Any] = {
        "url": url,
        "type": _text(image.get("type")) or "image",
    }
    for key in ("width", "height"):
        if image.get(key) is not None:
            result[key] = image[key]
    if image.get("nsfw_level") is not None:
        result["nsfw_level"] = image["nsfw_level"]
    elif image.get("nsfwLevel") is not None:
        result["nsfw_level"] = image["nsfwLevel"]
    if meta:
        result["meta"] = meta
    return result


def _normalize_images(value: Any) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        return []
    result = []
    for image in value:
        normalized = _normalize_image(image)
        if normalized is not None:
            result.append(normalized)
    return result


def _normalize_links(value: Any) -> list[dict[str, str]]:
    if not isinstance(value, list):
        return []
    result: list[dict[str, str]] = []
    seen: set[tuple[str, str]] = set()
    for item in value:
        if isinstance(item, str):
            url, kind = item.strip(), "source"
        elif isinstance(item, dict):
            url = _text(item.get("url"))
            kind = _text(item.get("type")) or "source"
        else:
            continue
        # 模型详情只展示可访问的网页链接，不展示 API 地址。
        if kind.lower() == "civitai_api":
            continue
        if not url or (kind, url) in seen:
            continue
        seen.add((kind, url))
        result.append({"type": kind, "url": url})
    return result


def _normalize_source(source_data: dict[str, Any] | None) -> dict[str, Any]:
    """只接受 resolver / 下载入口提供的 snake_case 元数据。"""
    data = source_data or {}
    model_id = _text(data.get("model_id"))
    version_id = _text(data.get("version_id"))
    model_name = _text(data.get("model_name"))
    version_name = _text(data.get("version_name"))
    model_type = _text(data.get("model_type"))
    base_model = _text(data.get("base_model"))
    explicit_arch = _text(data.get("architecture"))
    source_type = _text(data.get("source"))
    display_name = model_name
    trained_words = data.get("trained_words", [])
    file_words = data.get("file_trigger_words", [])
    links = _normalize_links(data.get("links", []))
    images = _normalize_images(data.get("images", []))

    # 白名单专属展示字段保存在 details_json。
    details_extra: dict[str, Any] = {}
    for key in ("author", "image_url", "source_url", "provider"):
        value = data.get(key)
        if value not in (None, ""):
            details_extra[key] = _text(value)
    size_bytes = data.get("size_bytes")
    if size_bytes not in (None, ""):
        try:
            details_extra["size_bytes"] = int(size_bytes)
        except (TypeError, ValueError):
            pass

    # CivitAI links are deterministic and therefore available even when the
    # resolver did not include a pre-built links list.
    if source_type == "civitai" and model_id not in (None, ""):
        # 回链统一走 .red (全模型库, .com 是 NSFW 过滤视图)
        model_url = f"https://civitai.red/models/{model_id}"
        if version_id not in (None, ""):
            model_url += f"?modelVersionId={version_id}"
        existing_urls = {link["url"] for link in links}
        if model_url not in existing_urls:
            links.append({"type": "civitai_web", "url": model_url})

    has_source = bool(
        source_type or model_id not in (None, "") or version_id not in (None, "")
        or model_name or version_name or model_type or base_model or trained_words
        or file_words or links or images
    )
    return {
        "source_type": source_type,
        "source_model_id": _text(model_id),
        "source_version_id": _text(version_id),
        "source_version_name": _text(version_name),
        "display_name": display_name,
        "model_type": _text(model_type),
        "base_model": _text(base_model),
        "architecture": explicit_arch or arch_from_base_model(_text(base_model)),
        "civitai_words": trained_words,
        "file_words": file_words,
        "links": links,
        "images": images,
        "details_extra": details_extra,
        "has_source": has_source,
        "has_images": "images" in data,
        # Generated CivitAI links count as source detail even when the resolver
        # supplied only IDs and names.
        "has_links": bool(links) or "links" in data,
    }


def _merge_words(
    civitai_words: list[str], file_words: list[str]
) -> tuple[list[str], dict[str, list[str]]]:
    civitai = _normalize_words(civitai_words)
    header = _normalize_words(file_words)
    merged: list[str] = []
    seen: set[str] = set()
    for word in [*civitai, *header]:
        if word not in seen:
            seen.add(word)
            merged.append(word)
    if not civitai and not header:
        return merged, {}
    return merged, {"civitai": civitai, "file_header": header}


def _details_from_values(links: list[dict[str, str]], images: list[dict[str, Any]]) -> dict[str, Any]:
    return {"links": links, "images": images}


def _resolve(path: str | os.PathLike[str]) -> Path:
    return Path(path).expanduser().resolve()


def _is_under(path: Path, root: Path) -> bool:
    try:
        path.resolve().relative_to(root.resolve())
        return True
    except (OSError, RuntimeError, TypeError, ValueError):
        return False


def _configured_roots() -> list[tuple[str, Path, str]]:
    """Return (category, root, storage_type) in canonical scan order."""
    result: list[tuple[str, Path, str]] = []
    seen: set[str] = set()
    comfy = _resolve(COMFYUI_DIR)
    for category, rel_dir in MODEL_DIRS.items():
        root = _resolve(comfy / rel_dir)
        key = str(root)
        if key in seen:
            continue
        seen.add(key)
        result.append((category, root, "primary"))
    for category, dirs in get_extra_model_paths().items():
        if not isinstance(dirs, list):
            continue
        for raw in dirs:
            if not raw:
                continue
            root = _resolve(raw)
            # An extra path equal to a primary path has primary ownership.
            key = str(root)
            if key in seen:
                continue
            seen.add(key)
            result.append((category, root, "extra"))
    return result


def get_configured_roots_by_category() -> dict[str, list[Path]]:
    """Return canonical configured roots grouped by model category."""
    grouped: dict[str, list[Path]] = {}
    for category, root, _storage_type in _configured_roots():
        grouped.setdefault(category, []).append(root)
    return grouped


def _path_fields(model_path: Path, category: str) -> tuple[str, str]:
    path = model_path.resolve()
    for root_category, root, storage_type in _configured_roots():
        if root_category != category:
            continue
        if _is_under(path, root):
            return str(path.relative_to(root)), storage_type
    return path.name, "primary" if _is_in_primary_model_dir(path) else "extra"


def _primary_roots(roots: list[tuple[str, Path, str]] | None = None) -> list[Path]:
    comfy = Path(COMFYUI_DIR)
    active_roots = _configured_roots() if roots is None else roots
    return [
        _resolve(comfy),
        _resolve(comfy / "models"),
        *(root for _category, root, storage_type in active_roots if storage_type == "primary"),
    ]


def _is_in_primary_model_dir(path: Path, primary_roots: list[Path] | None = None) -> bool:
    if primary_roots is not None:
        return any(_is_under(path, root) for root in primary_roots)
    comfy = Path(COMFYUI_DIR)
    if _is_under(path, _resolve(comfy)) or _is_under(path, _resolve(comfy / "models")):
        return True
    return any(
        _is_under(path, root)
        for _category, root, storage_type in _configured_roots()
        if storage_type == "primary"
    )


def _can_delete_model(
    path: Path,
    *,
    primary_roots: list[Path] | None = None,
    workspace_root: Path | None = None,
) -> bool:
    ws = _resolve(WORKSPACE_ROOT) if workspace_root is None else workspace_root
    return _is_under(path, ws) or _is_in_primary_model_dir(path, primary_roots)


def local_preview_path(model_path: str | os.PathLike[str] | Path) -> Path | None:
    """Find the first same-stem preview beside a model file.

    Preview files are ordinary sidecar files, not database state.  The fixed
    extension order keeps the result deterministic when more than one exists.
    """
    try:
        path = _resolve(model_path)
    except (OSError, RuntimeError, TypeError, ValueError):
        return None
    for suffix in _PREVIEW_EXTENSIONS:
        candidate = path.with_suffix(suffix)
        try:
            if candidate.is_file():
                return candidate
        except OSError:
            continue
    return None


def _file_stat(path: Path) -> tuple[int, float]:
    try:
        st = path.stat()
        return int(st.st_size), float(st.st_mtime)
    except OSError:
        return 0, 0.0


def _model_row(model_id: int) -> Any:
    return db.fetch_one(
        "SELECT sha256, size_bytes, file_mtime FROM models WHERE id = ?",
        (int(model_id),),
    )


def get_or_compute_model_sha256(
    model_id: int,
    model_path: str | os.PathLike[str],
    compute_sha256,
) -> str | None:
    """Return a valid cached hash or compute and persist the current hash.

    The cache is valid only while both file size and mtime match the indexed
    values.  A newly computed hash is persisted before any remote metadata
    request, so a CivitAI miss still avoids re-reading the same large file on a
    later attempt.  This helper owns the DB write to keep resolver code free of
    metadata-store persistence details.
    """
    path = _resolve(model_path)
    path_key = str(path)
    with _hash_locks_guard:
        file_lock = _hash_locks.setdefault(path_key, threading.Lock())
    with file_lock:
        size_bytes, file_mtime = _file_stat(path)
        if not size_bytes and not file_mtime:
            return None
        row = _model_row(model_id)
        if row:
            cached = _text(row["sha256"]).upper()
            try:
                same_size = int(row["size_bytes"] or 0) == size_bytes
                same_mtime = abs(float(row["file_mtime"] or 0.0) - file_mtime) < 1e-6
            except (TypeError, ValueError):
                same_size = same_mtime = False
            if cached and same_size and same_mtime:
                return cached

        computed = compute_sha256(path_key)
        if not computed:
            return None
        normalized = _text(computed).upper()
        db.execute(
            "UPDATE models SET sha256 = ?, size_bytes = ?, file_mtime = ? WHERE id = ?",
            (normalized, size_bytes, file_mtime, int(model_id)),
        )
        return normalized


def _row_base(
    row: Any,
    *,
    include_path: bool = False,
    primary_roots: list[Path] | None = None,
    workspace_root: Path | None = None,
) -> dict[str, Any]:
    d = dict(row)
    details = json.loads(d.pop("details_json", "{}"))
    d["trigger_words"] = json.loads(d.pop("trigger_words_json", "[]"))
    d["trigger_sources"] = json.loads(d.pop("trigger_sources_json", "{}"))
    d["links"] = details.get("links", [])
    d["images"] = details.get("images", [])
    d["source_url"] = _text(details.get("source_url"))
    d["provider"] = _text(details.get("provider"))
    first_image = d["images"][0] if d["images"] else {}
    d["remote_preview_url"] = first_image.get("url") or None
    d["remote_preview_type"] = first_image.get("type") or None
    d["has_info"] = bool(d.get("has_info"))
    try:
        path = _resolve(d.get("real_path", "")) if d.get("real_path") else Path()
    except (OSError, RuntimeError, TypeError, ValueError):
        path = Path()
    preview = local_preview_path(path) if d.get("real_path") else None
    has_preview = bool(preview)
    d["has_preview"] = has_preview
    d["preview_url"] = f"/api/local-models/{d['id']}/preview" if d["has_preview"] else None
    d["can_fetch_info"] = _is_in_primary_model_dir(path, primary_roots)
    d["can_delete"] = _can_delete_model(path, primary_roots=primary_roots, workspace_root=workspace_root)
    d["capabilities"] = {
        "can_fetch_info": d["can_fetch_info"],
        "can_delete": d["can_delete"],
    }
    source_type = _text(d.get("source_type", ""))
    source_model_id = _text(d.get("source_model_id", ""))
    source_version_id = _text(d.get("source_version_id", ""))
    source_version_name = _text(d.get("source_version_name", ""))
    d["source"] = {
        "type": source_type,
        "model_id": source_model_id,
        "version_id": source_version_id,
        "version_name": source_version_name,
    }
    # Keep the public shape stable and avoid exposing the JSON storage column.
    d["source_type"] = source_type
    d["source_model_id"] = source_model_id
    d["source_version_id"] = source_version_id
    d["source_version_name"] = source_version_name
    if not include_path:
        d.pop("real_path", None)
        d.pop("storage_type", None)
    return d


def _list_select_sql() -> str:
    return (
        "SELECT id, real_path, filename, category, relative_path, storage_type, "
        "size_bytes, file_mtime, display_name, model_type, architecture, base_model, "
        "source_type, source_model_id, source_version_id, source_version_name, "
        "has_info, details_json, updated_at "
        "FROM models"
    )


def register_downloaded_model(
    model_path: str,
    category: str,
    source_data: dict,
    sha256: str,
    file_trigger_words: list[str],
) -> dict:
    path = _resolve(model_path)
    source = _normalize_source(source_data)
    relative_path, storage_type = _path_fields(path, _text(category))
    size_bytes, file_mtime = _file_stat(path)
    detected_arch, cn_extra = _probe_file_arch(str(path), relative_path, _text(category))
    now = time.time()
    with db.transaction() as conn:
        existing = conn.execute("SELECT * FROM models WHERE real_path = ?", (str(path),)).fetchone()
        old = dict(existing) if existing else {}
        words, sources = _merge_words(
            source["civitai_words"],
            file_trigger_words or source["file_words"],
        )
        details = _details_from_values(source["links"], source["images"])
        details.update(source.get("details_extra") or {})
        details.update(cn_extra)
        details["arch_detect_version"] = _arch_detect_version()
        if existing:
            old_details = json.loads(old["details_json"])
            if not source["has_links"]:
                details["links"] = old_details.get("links", [])
            if not source["has_images"]:
                details["images"] = old_details.get("images", [])
        architecture = _merge_arch(source["architecture"], _text(old.get("architecture")), detected_arch, category=_text(category))
        values = {
            "real_path": str(path),
            "filename": path.name,
            "category": _text(category),
            "relative_path": relative_path,
            "storage_type": storage_type,
            "size_bytes": size_bytes,
            "file_mtime": file_mtime,
            "sha256": _text(sha256).upper() or _text(old.get("sha256")),
            "display_name": source["display_name"] or _text(old.get("display_name")) or path.name,
            "model_type": source["model_type"] or _text(old.get("model_type")) or _text(category),
            "architecture": architecture,
            "base_model": source["base_model"] or _text(old.get("base_model")),
            "trigger_words_json": _json_dump(words),
            "trigger_sources_json": _json_dump(sources),
            "source_type": source["source_type"] or _text(old.get("source_type")),
            "source_model_id": source["source_model_id"] or _text(old.get("source_model_id")),
            "source_version_id": source["source_version_id"] or _text(old.get("source_version_id")),
            "source_version_name": source["source_version_name"] or _text(old.get("source_version_name")),
            "details_json": _json_dump(details),
            "has_info": int(source["has_source"] or bool(old.get("has_info"))),
            "created_at": float(old.get("created_at") or now),
            "updated_at": now,
        }
        columns = tuple(values)
        params = tuple(values[column] for column in columns)
        update = ", ".join(f"{column}=excluded.{column}" for column in columns if column != "real_path" and column != "created_at")
        sql = (
            f"INSERT INTO models ({', '.join(columns)}) VALUES ({', '.join('?' for _ in columns)}) "
            f"ON CONFLICT(real_path) DO UPDATE SET {update}"
        )
        conn.execute(sql, params)
        row = conn.execute("SELECT * FROM models WHERE real_path = ?", (str(path),)).fetchone()
    return _row_base(row) if row else {}


def enrich_model(
    model_id: int,
    source_data: dict,
    sha256: str,
    file_trigger_words: list[str] | None = None,
) -> dict:
    source = _normalize_source(source_data)
    now = time.time()
    with db.transaction() as conn:
        existing = conn.execute("SELECT * FROM models WHERE id = ?", (int(model_id),)).fetchone()
        if not existing:
            return {}
        old = dict(existing)
        path = _resolve(old.get("real_path", ""))
        size_bytes, file_mtime = _file_stat(path)
        detected_arch, cn_extra = _probe_file_arch(str(path), old.get("relative_path", ""), _text(old.get("category")))
        architecture = _merge_arch(source["architecture"], _text(old.get("architecture")), detected_arch, category=_text(old.get("category")))
        words, sources = _merge_words(
            source["civitai_words"],
            file_trigger_words or source["file_words"],
        )
        details = json.loads(old["details_json"])
        if source["has_links"]:
            details["links"] = source["links"]
        if source["has_images"]:
            details["images"] = source["images"]
        details.update(source.get("details_extra") or {})
        details.update(cn_extra)
        details["arch_detect_version"] = _arch_detect_version()
        details["civitai_checked"] = True
        values = {
            "size_bytes": size_bytes,
            "file_mtime": file_mtime,
            "sha256": _text(sha256).upper() or _text(old.get("sha256")),
            "display_name": source["display_name"] or _text(old.get("display_name")) or path.name,
            "model_type": source["model_type"] or _text(old.get("model_type")),
            "architecture": architecture or "unknown",
            "base_model": source["base_model"] or _text(old.get("base_model")),
            "trigger_words_json": _json_dump(words),
            "trigger_sources_json": _json_dump(sources),
            "source_type": source["source_type"] or _text(old.get("source_type")),
            "source_model_id": source["source_model_id"] or _text(old.get("source_model_id")),
            "source_version_id": source["source_version_id"] or _text(old.get("source_version_id")),
            "source_version_name": source["source_version_name"] or _text(old.get("source_version_name")),
            "details_json": _json_dump(details),
            "has_info": int(bool(source["has_source"]) or bool(old.get("has_info"))),
            "updated_at": now,
        }
        assignments = ", ".join(f"{key} = ?" for key in values)
        params = tuple(values.values()) + (int(model_id),)
        conn.execute(f"UPDATE models SET {assignments} WHERE id = ?", params)
        row = conn.execute("SELECT * FROM models WHERE id = ?", (int(model_id),)).fetchone()
    return _row_base(row) if row else {}


def list_models(category: str | None = None) -> list[dict]:
    sql = _list_select_sql() + " WHERE category != 'auxiliary'"
    params: tuple[Any, ...] = ()
    if category and category != "all":
        sql += " AND category = ?"
        params = (_text(category),)
    sql += " ORDER BY updated_at DESC, id DESC"
    rows = db.fetch_all(sql, params)
    primary_roots = _primary_roots()
    workspace_root = _resolve(WORKSPACE_ROOT)
    models = [
        _row_base(row, primary_roots=primary_roots, workspace_root=workspace_root)
        for row in rows
    ]
    for model in models:
        for field in ("trigger_words", "trigger_sources", "links", "images"):
            model.pop(field, None)
    return models


def get_model_detail(model_id: int, *, include_path: bool = False) -> dict | None:
    row = db.fetch_one("SELECT * FROM models WHERE id = ?", (int(model_id),))
    if not row:
        return None
    return _row_base(row, include_path=include_path)


def get_generation_metadata(categories: list[str]) -> dict[tuple[str, str], dict]:
    cats = [_text(value) for value in categories if _text(value)]
    if not cats:
        return {}
    placeholders = ", ".join("?" for _ in cats)
    rows = db.fetch_all(
        f"SELECT id, real_path, category, relative_path, storage_type, display_name, "
        f"architecture, base_model, sha256, trigger_words_json, trigger_sources_json, source_type, "
        f"source_model_id, source_version_id, source_version_name, details_json "
        f"FROM models WHERE category IN ({placeholders}) "
        f"ORDER BY id ASC",
        tuple(cats),
    )
    # Re-apply the configured root order in memory.  The schema intentionally
    # keeps only storage_type (not a portable root ID), so two extra roots with
    # the same category/relative path need this deterministic canonical choice.
    roots = _configured_roots()

    def _root_rank(row: Any) -> int:
        try:
            path = _resolve(row["real_path"])
        except (OSError, RuntimeError, TypeError, ValueError):
            return len(roots) + (0 if row["storage_type"] == "primary" else 1)
        for index, (root_category, root, _storage_type) in enumerate(roots):
            if root_category == row["category"] and _is_under(path, root):
                return index
        return len(roots) + (0 if row["storage_type"] == "primary" else 1)

    rows = sorted(rows, key=lambda row: (_root_rank(row), int(row["id"])))
    result: dict[tuple[str, str], dict] = {}
    for row in rows:
        key = (row["category"], row["relative_path"])
        # primary rows are sorted before extra rows; keep the first canonical
        # record when roots overlap and expose one generation option.
        if key in result:
            continue
        details = json.loads(row["details_json"])
        images = details.get("images", [])[:6]
        preview = local_preview_path(row["real_path"])
        has_preview = bool(preview)
        result[key] = {
            "id": row["id"],
            "category": row["category"],
            "relative_path": row["relative_path"],
            "display_name": row["display_name"] or row["relative_path"].rsplit("/", 1)[-1],
            "architecture": row["architecture"] or "unknown",
            "base_model": row["base_model"] or "",
            "sha256": row["sha256"] or "",
            "trigger_words": json.loads(row["trigger_words_json"]),
            "trigger_sources": json.loads(row["trigger_sources_json"] or "{}"),
            "source_type": row["source_type"] or "",
            "source_model_id": row["source_model_id"] or "",
            "source_version_id": row["source_version_id"] or "",
            "source_version_name": row["source_version_name"] or "",
            "preview_url": f"/api/local-models/{row['id']}/preview" if has_preview else None,
            "has_preview": has_preview,
            "images": images,
            "cn_loader_type": details.get("cn_loader_type") or "",
            "cn_is_union": bool(details.get("cn_is_union")),
        }
    return result


def delete_model(model_id: int) -> list[str]:
    row = db.fetch_one("SELECT * FROM models WHERE id = ?", (int(model_id),))
    if not row:
        return []
    model_path = _resolve(row["real_path"])
    if not _can_delete_model(model_path):
        raise PermissionError("model path is outside the current workspace")
    deleted: list[str] = []
    # The database remains until all file operations have succeeded, so a
    # failed unlink leaves a record that can be retried or reconciled.
    if model_path.exists():
        model_path.unlink()
        deleted.append(str(model_path))
    for suffix in _PREVIEW_EXTENSIONS:
        preview = model_path.with_suffix(suffix)
        if preview != model_path and preview.exists():
            preview.unlink()
            deleted.append(str(preview))
    db.execute("DELETE FROM models WHERE id = ?", (int(model_id),))
    return deleted


def _run_auto_enrich(model_id: int, model_path: str) -> None:
    try:
        from ..utils import _get_api_key
        from .civitai_resolver import enrich_model_by_hash

        enrich_model_by_hash(model_path, api_key=_get_api_key(), local_model_id=model_id)
        try:
            from ..routes.generate import invalidate_options_cache
            invalidate_options_cache()
        except Exception:
            pass
    except Exception:
        log.exception("[models] automatic metadata enrich failed: %s", model_path)
    finally:
        with _auto_enrich_lock:
            _auto_enrich_queued.discard(model_id)


def _forget_auto_enrich_attempt(model_id: int) -> None:
    """Allow a changed file to be picked up by the automatic enrich pass again.

    The attempted set is per-process dedup for a stable file.  Once the file
    bytes change, the previous attempt no longer applies and the model must be
    eligible for one new automatic lookup.
    """
    with _auto_enrich_lock:
        _auto_enrich_attempted.discard(model_id)


def _queue_auto_enrich(model_id: int, model_path: str) -> None:
    with _auto_enrich_lock:
        if model_id in _auto_enrich_attempted or model_id in _auto_enrich_queued:
            return
        _auto_enrich_attempted.add(model_id)
        _auto_enrich_queued.add(model_id)
    _auto_enrich_executor.submit(_run_auto_enrich, model_id, model_path)


def _scan_root(
    root: Path,
    category: str,
    storage_type: str,
    *,
    active_downloads: frozenset[str] = frozenset(),
) -> tuple[list[dict[str, Any]], bool]:
    if not root.is_dir():
        return [], False
    from .download_engine import is_incomplete_download

    candidates: list[dict[str, Any]] = []
    scan_ok = True

    def onerror(_error: OSError):
        nonlocal scan_ok
        scan_ok = False

    try:
        for current, _dirs, files in os.walk(root, onerror=onerror, followlinks=False):
            current_path = Path(current)
            for filename in files:
                entry = current_path / filename
                if entry.suffix.lower() not in MODEL_EXTENSIONS:
                    continue
                try:
                    real_path = entry.resolve()
                    if not real_path.is_file() or not _is_under(real_path, root):
                        continue
                    if is_incomplete_download(real_path, active_paths=active_downloads):
                        continue
                    stat = real_path.stat()
                except OSError:
                    scan_ok = False
                    continue
                try:
                    relative = str(entry.relative_to(root))
                except ValueError:
                    relative = entry.name
                candidates.append({
                    "real_path": str(real_path),
                    "filename": entry.name,
                    "category": category,
                    "relative_path": relative,
                    "storage_type": storage_type,
                    "size_bytes": int(stat.st_size),
                    "file_mtime": float(stat.st_mtime),
                })
    except OSError:
        scan_ok = False
    return candidates, scan_ok


def reconcile_model_index(*, min_interval: float = 0) -> dict:
    global _last_scan_time, _last_scan_result
    with _scan_lock:
        if _last_scan_result is not None and time.monotonic() - _last_scan_time < min_interval:
            return _last_scan_result
        _last_scan_result = _reconcile_model_index()
        _last_scan_time = time.monotonic()
        return _last_scan_result


def _reconcile_model_index() -> dict:
    """Scan configured model roots and reconcile the SQLite model index."""
    from .download_engine import get_active_download_paths

    active_downloads = get_active_download_paths()
    candidates: dict[str, dict[str, Any]] = {}
    successful_roots: list[Path] = []
    for category, root, storage_type in _configured_roots():
        found, ok = _scan_root(root, category, storage_type, active_downloads=active_downloads)
        if ok:
            successful_roots.append(root)
        # Roots are visited in canonical priority order, so first real path wins.
        for candidate in found:
            candidates.setdefault(candidate["real_path"], candidate)

    inserted = 0
    updated = 0
    removed = 0
    enrich_ids: list[tuple[int, str]] = []
    rehashed_ids: list[int] = []
    now = time.time()
    with db.transaction() as conn:
        existing_rows = conn.execute("SELECT * FROM models").fetchall()
        existing_by_path = {str(row["real_path"]): row for row in existing_rows}

        for real_path, candidate in candidates.items():
            old = existing_by_path.get(real_path)
            if old and old["category"] == "auxiliary":
                continue
            old_dict = dict(old) if old else {}
            old_details = json.loads(old_dict.get("details_json") or "{}")
            cur_ver = _arch_detect_version()
            old_ver = int(old_details.get("arch_detect_version") or 0)
            file_changed = (
                not old
                or int(old_dict.get("size_bytes") or 0) != int(candidate["size_bytes"])
                or abs(float(old_dict.get("file_mtime") or 0.0) - float(candidate["file_mtime"])) >= 1e-6
            )
            rule_upgraded = bool(old) and not file_changed and old_ver < cur_ver
            old_arch = _text(old_dict.get("architecture"))
            new_details = dict(old_details)
            if file_changed or rule_upgraded:
                if file_changed:
                    new_details.pop("civitai_checked", None)
                detected_arch, cn_extra = _probe_file_arch(real_path, candidate["relative_path"], candidate["category"])
                new_details.pop("cn_loader_type", None)
                new_details.pop("cn_is_union", None)
                new_details.update(cn_extra)
                new_details["arch_detect_version"] = cur_ver
                has_external = bool(_text(old_dict.get("source_type"))) and bool(_text(old_dict.get("base_model")))
                if has_external and not file_changed:
                    bm_arch = arch_from_base_model(_text(old_dict.get("base_model")))
                    # 明确外部来源存在时，保持已有非粗粒度标签，并对粗粒度/unknown 做统一合并细化
                    base_arch = _refine_coarse_arch(old_arch, bm_arch, candidate["category"]) if old_arch not in ("", "unknown") else bm_arch
                    architecture = _merge_arch(base_arch, "", detected_arch, category=candidate["category"])
                elif file_changed:
                    # 文件内容已替换：文件头为主，仅在文件头判不出时回退旧值
                    architecture = _merge_arch("", "", detected_arch, category=candidate["category"])
                    if architecture == "unknown" and old_arch:
                        architecture = old_arch
                else:
                    # 纯本地离线文件规则升级：用新版文件头识别直接替换历史误判/unknown
                    architecture = detected_arch or "unknown"
            else:
                architecture = old_arch or "unknown"
            new_details_json = _json_dump(new_details)
            values = {
                **candidate,
                "sha256": "" if file_changed else _text(old_dict.get("sha256")).upper(),
                "display_name": _text(old_dict.get("display_name")) or candidate["filename"],
                "model_type": _text(old_dict.get("model_type")) or candidate["category"],
                "architecture": architecture,
                "base_model": _text(old_dict.get("base_model")),
                "trigger_words_json": _text(old_dict.get("trigger_words_json")) or "[]",
                "trigger_sources_json": _text(old_dict.get("trigger_sources_json")) or "{}",
                "source_type": _text(old_dict.get("source_type")),
                "source_model_id": _text(old_dict.get("source_model_id")),
                "source_version_id": _text(old_dict.get("source_version_id")),
                "source_version_name": _text(old_dict.get("source_version_name")),
                "details_json": new_details_json if (file_changed or rule_upgraded) else (_text(old_dict.get("details_json")) or "{}"),
                "has_info": int(old_dict.get("has_info") or 0),
                "created_at": float(old_dict.get("created_at") or now),
                "updated_at": now,
            }
            if old:
                changed = rule_upgraded or any(
                    values[key] != old_dict.get(key)
                    for key in ("filename", "category", "relative_path", "storage_type",
                                "size_bytes", "file_mtime", "architecture")
                )
                if not changed:
                    continue
                values["updated_at"] = now
                if file_changed:
                    rehashed_ids.append(int(old["id"]))
            columns = tuple(values)
            params = tuple(values[column] for column in columns)
            update = ", ".join(f"{column}=excluded.{column}" for column in columns if column not in {"real_path", "created_at"})
            sql = (
                f"INSERT INTO models ({', '.join(columns)}) VALUES ({', '.join('?' for _ in columns)}) "
                f"ON CONFLICT(real_path) DO UPDATE SET {update}"
            )
            conn.execute(sql, params)
            if old:
                updated += 1
            else:
                inserted += 1
        # A missing root is not considered a successful scan and cannot cause
        # rows to be removed.  This protects models on temporarily unavailable
        # extra volumes.
        if successful_roots:
            stale = []
            candidate_paths = set(candidates)
            for row in existing_rows:
                real_path = _resolve(row["real_path"])
                if str(real_path) in candidate_paths:
                    continue
                if row["category"] == "auxiliary" and real_path.is_file():
                    continue
                if row["category"] == "auxiliary" or any(_is_under(real_path, root) for root in successful_roots):
                    stale.append(int(row["id"]))
            for model_id in stale:
                conn.execute("DELETE FROM models WHERE id = ?", (model_id,))
            removed = len(stale)

    for model_id in rehashed_ids:
        _forget_auto_enrich_attempt(model_id)

    # One query is enough to find locally indexed models that have never had
    # the automatic metadata attempt. Restrict it to this successful disk scan
    # so an unavailable mounted root is not queued accidentally.
    candidate_paths = set(candidates)
    for row in db.fetch_all(
        "SELECT id, real_path, sha256, details_json FROM models WHERE has_info = 0 AND category != 'auxiliary'"
    ):
        real_path = str(row["real_path"])
        if real_path not in candidate_paths:
            continue
        if _text(row["sha256"]) and json.loads(row["details_json"] or "{}").get("civitai_checked"):
            continue
        enrich_ids.append((int(row["id"]), real_path))

    for model_id, real_path in enrich_ids:
        _queue_auto_enrich(model_id, real_path)

    return {
        "scanned": len(candidates),
        "inserted": inserted,
        "updated": updated,
        "removed": removed,
        "roots": len(successful_roots),
    }


def reconcile_model_index_async(
    *,
    name: str = "model-index-reconcile",
    on_done=None,
    on_error=None,
) -> threading.Thread:
    def _runner():
        try:
            res = reconcile_model_index()
            if on_done:
                on_done(res)
        except Exception as exc:
            if on_error:
                on_error(exc)

    thread = threading.Thread(target=_runner, name=name, daemon=True)
    thread.start()
    return thread
