from functools import partial
import base64
import mimetypes
import os
import shutil
import stat as stat_mod
from pathlib import Path

from flask import Blueprint, jsonify, request, send_file

# 文件 API 保留物理路径范围检查；根标记本身不扩大软链接的访问范围。
from ..config import WORKSPACE_ROOT, COMFYUI_DIR, resolve_file_path, FilePathError
from ..utils import api_err

bp = Blueprint("files", __name__)


# ====================================================================
# 响应文案 —— 一律 key + params, 由前端翻译 (i18n/locales/*/files.json)
# 契约同 sync.py: error_key=files.err.<key> + error_params; 前端
# apiErrorText() 查 key, 缺条目原样显示 key。str(e) 原文不翻译, 作为
# detail 参数透传。
# ====================================================================
_err = partial(api_err, "files")


_COMPANION_SUFFIXES = [
    ".jpg",               # 预览图 (替换扩展名)
    ".jpeg",
    ".png",
    ".webp",
]

_MAX_TEXT_READ_BYTES = 10 * 1024 * 1024
_BINARY_SNIFF_BYTES = 8192
_MAX_EXISTS_PATHS = 200
_HTML_MIMETYPES = frozenset({"text/html", "application/xhtml+xml"})
_HTML_SUFFIXES = frozenset({".html", ".htm", ".xhtml"})
_EXTRA_MIMETYPES = {
    ".avif": "image/avif",
    ".csv": "text/csv",
    ".flac": "audio/flac",
    ".json": "application/json",
    ".m4a": "audio/mp4",
    ".markdown": "text/markdown",
    ".md": "text/markdown",
    ".mkv": "video/x-matroska",
    ".mov": "video/quicktime",
    ".mp3": "audio/mpeg",
    ".mp4": "video/mp4",
    ".ogg": "audio/ogg",
    ".pdf": "application/pdf",
    ".svg": "image/svg+xml",
    ".tsv": "text/tab-separated-values",
    ".wav": "audio/wav",
    ".webm": "video/webm",
    ".webp": "image/webp",
    ".yaml": "text/yaml",
    ".yml": "text/yaml",
}


def _is_rooted_path(raw: str) -> bool:
    return (
        raw.startswith("/")
        or raw == "{workspace}"
        or raw.startswith("{workspace}/")
        or raw == "{ComfyUI}"
        or raw.startswith("{ComfyUI}/")
    )


def _guess_mimetype(target: Path) -> str:
    suffix = target.suffix.lower()
    if suffix in _EXTRA_MIMETYPES:
        return _EXTRA_MIMETYPES[suffix]
    guessed, _ = mimetypes.guess_type(str(target))
    return guessed or "application/octet-stream"


def _validate_path(
    raw: str, *, allow_root: bool = False
) -> tuple[Path | None, tuple[str, dict] | None]:
    try:
        p = resolve_file_path(raw)
    except FilePathError as exc:
        return None, (exc.key, exc.params)
    resolved = p.resolve()

    if not any(resolved.is_relative_to(root.resolve()) for root in (WORKSPACE_ROOT, Path(COMFYUI_DIR))):
        return None, ("path_outside", {"root": "{workspace}, {ComfyUI}"})
    if not allow_root and resolved == WORKSPACE_ROOT:
        return None, ("path_is_root", {"root": str(WORKSPACE_ROOT)})

    return resolved, None


def _delete_companions(file_path: Path) -> list[str]:
    deleted = []
    base_no_ext = file_path.with_suffix("")

    for suffix in _COMPANION_SUFFIXES:
        companion = base_no_ext.with_suffix(suffix)

        if companion.exists() and companion.is_file():
            companion.unlink()
            deleted.append(str(companion))

    return deleted


@bp.route("/api/files/batch-delete", methods=["POST"])
def api_delete_files():
    data = request.get_json(force=True) or {}

    raw_paths: list[str] = []
    if "paths" in data and isinstance(data["paths"], list):
        raw_paths = [str(p) for p in data["paths"] if p]
    elif "path" in data:
        raw_paths = [str(data["path"])]

    if not raw_paths:
        return _err("path_required")

    recursive: bool = bool(data.get("recursive", False))
    companions: bool = bool(data.get("companions", False))

    deleted: list[str] = []
    errors: list[dict] = []

    for raw in raw_paths:
        target, err = _validate_path(raw)
        if err:
            errors.append({"path": raw,
                           "error_key": f"files.err.{err[0]}",
                           "error_params": err[1]})
            continue

        if not target.exists():
            errors.append({"path": raw,
                           "error_key": "files.err.not_found"})
            continue

        try:
            if target.is_file():
                if companions:
                    deleted.extend(_delete_companions(target))
                target.unlink()
                deleted.append(str(target))

            elif target.is_dir():
                if not recursive:
                    errors.append({"path": raw,
                                   "error_key": "files.err.is_directory"})
                    continue
                shutil.rmtree(target)
                deleted.append(str(target))

            else:
                errors.append({"path": raw,
                               "error_key": "files.err.unsupported_type"})

        except PermissionError:
            errors.append({"path": raw, "error_key": "files.err.permission_denied"})
        except OSError as e:
            errors.append({"path": raw, "error_key": "files.err.internal",
                           "error_params": {"detail": str(e)}})

    return jsonify({
        "ok": len(errors) == 0,
        "deleted": deleted,
        "errors": errors,
    })


@bp.route("/api/files/stat", methods=["GET"])
def api_files_stat():
    raw = request.args.get("path", "")
    target, err = _validate_path(raw, allow_root=True)
    if err:
        return _err(err[0], 400, **err[1])

    if not target.exists():
        return jsonify({"exists": False, "path": str(target)})

    stat = target.stat()
    return jsonify({
        "exists": True,
        "is_file": target.is_file(),
        "is_dir": target.is_dir(),
        "size": stat.st_size if target.is_file() else 0,
        "mtime": stat.st_mtime,
        "path": str(target),
    })


@bp.route("/api/files/raw", methods=["GET", "HEAD"])
def api_files_raw():
    raw = request.args.get("path", "")
    target, err = _validate_path(raw)
    if err:
        return _err(err[0], 400, **err[1])

    if not target.is_file():
        return _err("not_a_file", 404)

    mimetype = _guess_mimetype(target)
    as_attachment = request.args.get("download", "").lower() in ("1", "true", "yes")
    try:
        resp = send_file(
            target,
            mimetype=mimetype,
            as_attachment=as_attachment,
            download_name=target.name if as_attachment else None,
            conditional=True,
            max_age=0,
        )
    except OSError as e:
        return _err("internal", 500, detail=str(e))

    resp.headers["X-Content-Type-Options"] = "nosniff"
    suffix = target.suffix.lower()
    if mimetype in _HTML_MIMETYPES or suffix in _HTML_SUFFIXES:
        resp.headers["Content-Security-Policy"] = "sandbox allow-scripts"
    elif mimetype == "image/svg+xml" or suffix == ".svg":
        resp.headers["Content-Security-Policy"] = "sandbox"
    return resp


@bp.route("/api/files/exists", methods=["POST"])
def api_files_exists():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _err("invalid_payload", 400)

    raw_paths = data.get("paths")
    if not isinstance(raw_paths, list):
        return _err("path_required", 400)
    if len(raw_paths) > _MAX_EXISTS_PATHS:
        return _err("too_many_paths", 400, max=_MAX_EXISTS_PATHS)

    base_dir_raw = data.get("base_dir")
    resolved_base = WORKSPACE_ROOT
    if isinstance(base_dir_raw, str) and base_dir_raw.strip():
        base_candidate = base_dir_raw.strip()
        base_lookup = base_candidate if _is_rooted_path(base_candidate) else str(WORKSPACE_ROOT / base_candidate)
        base_target, err = _validate_path(base_lookup, allow_root=True)
        if err or base_target is None:
            return _err(err[0], 400, **err[1])
        resolved_base = base_target.parent if base_target.is_file() else base_target

    results: dict[str, dict] = {}
    for item in raw_paths:
        if not isinstance(item, str):
            continue
        candidate = item.strip()
        if not candidate or "\x00" in candidate:
            results[item] = {"exists": False}
            continue

        lookup_raw = candidate if _is_rooted_path(candidate) else str(resolved_base / candidate)
        target, err = _validate_path(lookup_raw, allow_root=True)
        if err or target is None:
            results[item] = {"exists": False}
            continue

        try:
            st = target.stat()
        except OSError:
            results[item] = {"exists": False}
            continue

        is_file = stat_mod.S_ISREG(st.st_mode)
        results[item] = {
            "exists": True,
            "resolved": str(target),
            "is_file": is_file,
            "size": st.st_size if is_file else 0,
            "mtime": st.st_mtime,
        }

    return jsonify({
        "ok": True,
        "results": results,
    })


@bp.route("/api/files", methods=["GET"])
def api_files_read():
    raw = request.args.get("path", "")
    target, err = _validate_path(raw)
    if err:
        return _err(err[0], 400, **err[1])

    if not target.is_file():
        return _err("not_a_file", 404)

    st = target.stat()
    size = st.st_size
    mtime = st.st_mtime
    if size > _MAX_TEXT_READ_BYTES:
        return _err("file_too_large", 413, size=size, max=_MAX_TEXT_READ_BYTES)

    is_binary = request.args.get("binary", "").lower() in ("1", "true", "yes")

    try:
        if is_binary:
            data = target.read_bytes()
            return jsonify({
                "ok": True,
                "content_base64": base64.b64encode(data).decode("ascii"),
                "size": size,
                "mtime": mtime,
                "path": str(target),
            })

        encoding = request.args.get("encoding", "utf-8")
        with target.open("rb") as f:
            head = f.read(_BINARY_SNIFF_BYTES)
            if b"\x00" in head:
                return jsonify({
                    "ok": True,
                    "is_binary": True,
                    "path": str(target),
                    "size": size,
                    "mtime": mtime,
                })
            raw_bytes = head + f.read()

        try:
            content = raw_bytes.decode(encoding)
        except UnicodeDecodeError:
            return jsonify({
                "ok": True,
                "is_binary": True,
                "path": str(target),
                "size": size,
                "mtime": mtime,
            })
        except LookupError as e:
            return _err("encoding_error", 400, detail=str(e))

        return jsonify({
            "ok": True,
            "is_binary": False,
            "content": content,
            "size": size,
            "mtime": mtime,
            "path": str(target),
        })
    except OSError as e:
        return _err("internal", 500, detail=str(e))


@bp.route("/api/files", methods=["PUT"])
def api_files_write():
    data = request.get_json(force=True) or {}

    raw = data.get("path", "")
    target, err = _validate_path(raw)
    if err:
        return _err(err[0], 400, **err[1])

    if target.exists() and target.is_dir():
        return _err("is_directory")

    content_text = data.get("content")
    content_b64 = data.get("content_base64")

    if content_text is None and content_b64 is None:
        return _err("content_required")

    if data.get("mkdir", True):
        target.parent.mkdir(parents=True, exist_ok=True)

    if data.get("backup") and target.exists():
        bak = target.with_suffix(target.suffix + ".bak")
        shutil.copy2(target, bak)

    try:
        if content_b64 is not None:
            raw_bytes = base64.b64decode(content_b64)
            target.write_bytes(raw_bytes)
            size = len(raw_bytes)
        else:
            encoding = data.get("encoding", "utf-8")
            target.write_text(content_text, encoding=encoding)
            size = target.stat().st_size
    except (ValueError, UnicodeEncodeError) as e:
        return _err("encoding_error", 400, detail=str(e))
    except OSError as e:
        return _err("internal", 500, detail=str(e))

    mode = data.get("mode")
    if mode:
        try:
            os.chmod(target, int(mode, 8))
        except (ValueError, OSError) as e:
            return _err("chmod_failed", 500, detail=str(e))

    return jsonify({
        "ok": True,
        "path": str(target),
        "size": size,
    })
