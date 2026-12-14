"""ComfyUI 媒体目录浏览、安全批量删除与图片生成元数据提取（零工作流规则解析）。"""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

from PIL import Image, UnidentifiedImageError

IMAGE_EXTENSIONS = frozenset({".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif"})
VIDEO_EXTENSIONS = frozenset({".mp4", ".webm", ".mov", ".mkv", ".avi", ".m4v"})
MEDIA_EXTENSIONS = IMAGE_EXTENSIONS | VIDEO_EXTENSIONS

_EXIF_IFD_TAG = 0x8769
_EXIF_USER_COMMENT_TAG = 0x9286
_EXIF_TEXT_TAGS = (270, 271, 272)  # ImageDescription, Make, Model


def _normalize_rel_subpath(raw: str) -> str:
    cleaned = (raw or "").replace("\\", "/").strip().strip("/")
    return cleaned


def resolve_safe_path(root: Path, rel_path: str) -> Path | None:
    """将相对路径解析到 root 下，越界或绝对路径返回 None。"""
    cleaned = _normalize_rel_subpath(rel_path)
    if not cleaned:
        return root.resolve()
    if cleaned.startswith("/") or any(part in ("", ".", "..") for part in cleaned.split("/")):
        return None
    base = root.resolve()
    try:
        target = (base / cleaned).resolve()
    except OSError:
        return None
    if target != base and not target.is_relative_to(base):
        return None
    return target


def list_media_files(
    root: Path,
    *,
    dir_name: str,
    subfolder: str = "",
    media_type: str = "all",
    query: str = "",
    limit: int = 30,
    offset: int = 0,
) -> dict[str, Any]:
    """扫描 output/ 或 input/ 目录中的媒体文件，按修改时间倒序分页。"""
    base = root.resolve()
    clean_sub = _normalize_rel_subpath(subfolder)
    scan_root = resolve_safe_path(base, clean_sub) if clean_sub else base
    if scan_root is None:
        raise ValueError("invalid_subfolder")

    mt = media_type if media_type in ("all", "image", "video") else "all"
    if mt == "image":
        allowed_exts = IMAGE_EXTENSIONS
    elif mt == "video":
        allowed_exts = VIDEO_EXTENSIONS
    else:
        allowed_exts = MEDIA_EXTENSIONS

    limit = max(1, min(100, int(limit)))
    offset = max(0, int(offset))
    q_lower = (query or "").strip().lower()

    if not scan_root.is_dir():
        return {
            "dir": dir_name,
            "subfolder": clean_sub,
            "media_type": mt,
            "total": 0,
            "offset": offset,
            "limit": limit,
            "has_more": False,
            "subfolders": [],
            "items": [],
        }

    subfolders: list[str] = []
    try:
        for entry in os.scandir(scan_root):
            if entry.name.startswith("."):
                continue
            if entry.is_dir(follow_symlinks=False):
                sub_rel = f"{clean_sub}/{entry.name}" if clean_sub else entry.name
                subfolders.append(sub_rel)
    except OSError:
        pass
    subfolders.sort(reverse=True)

    collected: list[dict[str, Any]] = []
    for cur_dir, dirnames, filenames in os.walk(scan_root):
        dirnames[:] = [d for d in dirnames if not d.startswith(".")]
        cur_path = Path(cur_dir)
        for fname in filenames:
            if fname.startswith("."):
                continue
            ext = os.path.splitext(fname)[1].lower()
            if ext not in allowed_exts:
                continue
            fpath = cur_path / fname
            try:
                st = fpath.stat()
            except OSError:
                continue
            if not os.path.isfile(fpath):
                continue
            rel_posix = fpath.relative_to(base).as_posix()
            if q_lower and q_lower not in rel_posix.lower():
                continue
            sub = fpath.parent.relative_to(base).as_posix()
            if sub == ".":
                sub = ""
            collected.append({
                "path": rel_posix,
                "filename": fname,
                "subfolder": sub,
                "media_type": "video" if ext in VIDEO_EXTENSIONS else "image",
                "size": st.st_size,
                "mtime": int(st.st_mtime),
            })

    collected.sort(key=lambda item: (-item["mtime"], item["path"]))
    total = len(collected)
    page = collected[offset : offset + limit]
    return {
        "dir": dir_name,
        "subfolder": clean_sub,
        "media_type": mt,
        "total": total,
        "offset": offset,
        "limit": limit,
        "has_more": offset + len(page) < total,
        "subfolders": subfolders,
        "items": page,
    }


def delete_media_files(root: Path, rel_paths: list[str]) -> dict[str, Any]:
    """安全批量删除 root 目录内的媒体文件（不删目录、不越界）。"""
    base = root.resolve()
    deleted: list[str] = []
    not_found: list[str] = []
    errors: dict[str, str] = {}
    seen: set[str] = set()

    for raw in rel_paths:
        if not isinstance(raw, str):
            continue
        cleaned = _normalize_rel_subpath(raw)
        if not cleaned or cleaned in seen:
            continue
        seen.add(cleaned)

        target = resolve_safe_path(base, cleaned)
        if target is None or target == base:
            errors[cleaned] = "invalid_path"
            continue
        if not target.exists():
            not_found.append(cleaned)
            continue
        if not target.is_file() or target.is_symlink():
            errors[cleaned] = "not_a_regular_file"
            continue
        if target.suffix.lower() not in MEDIA_EXTENSIONS:
            errors[cleaned] = "not_a_media_file"
            continue
        try:
            target.unlink()
            deleted.append(cleaned)
        except OSError as exc:
            errors[cleaned] = str(exc)

    return {
        "deleted": deleted,
        "not_found": not_found,
        "errors": errors,
    }


def _decode_user_comment(raw: Any) -> str:
    """解码 EXIF UserComment（兼容 A1111/CivitAI 的 UNICODE/ASCII 8 字节头）。"""
    if isinstance(raw, str):
        return raw.strip("\x00").strip()
    if not isinstance(raw, (bytes, bytearray)):
        return ""
    data = bytes(raw)
    if data.startswith(b"UNICODE\x00"):
        payload = data[8:]
        if payload.startswith(b"\xfe\xff"):
            encodings: tuple[str, ...] = ("utf-16-be", "utf-8")
            payload = payload[2:]
        elif payload.startswith(b"\xff\xfe"):
            encodings = ("utf-16-le", "utf-8")
            payload = payload[2:]
        elif len(payload) >= 2 and len(payload) % 2 == 0:
            even_nulls = payload[0::2].count(0)
            odd_nulls = payload[1::2].count(0)
            if odd_nulls > even_nulls:
                encodings = ("utf-16-le", "utf-16-be", "utf-8")
            elif even_nulls > odd_nulls:
                encodings = ("utf-16-be", "utf-16-le", "utf-8")
            else:
                encodings = ("utf-8", "utf-16-be", "utf-16-le")
        else:
            encodings = ("utf-8", "utf-16-be", "utf-16-le")
        for enc in encodings:
            try:
                text = payload.decode(enc).strip("\x00").strip()
                if text and "\x00" not in text:
                    return text
            except UnicodeDecodeError:
                continue
        return payload.decode("utf-8", errors="replace").strip("\x00").strip()
    if data.startswith(b"ASCII\x00\x00\x00"):
        return data[8:].decode("utf-8", errors="replace").strip("\x00").strip()
    if data.startswith(b"JIS\x00\x00\x00\x00\x00"):
        return data[8:].decode("shift_jis", errors="replace").strip("\x00").strip()
    return data.decode("utf-8", errors="replace").strip("\x00").strip()


def _try_parse_json(raw: Any) -> Any:
    if not isinstance(raw, str):
        return raw
    s = raw.strip()
    if not s:
        return None
    try:
        return json.loads(s)
    except (json.JSONDecodeError, TypeError):
        return s


def _extract_prefixed_comfy_tag(text: str) -> tuple[str | None, Any]:
    """识别 WebP/JPEG EXIF 里的 'Prompt:{...}' 或 'Workflow:{...}'。"""
    s = text.strip("\x00").strip()
    lower = s.lower()
    if lower.startswith("prompt:"):
        return "prompt", _try_parse_json(s[7:].strip())
    if lower.startswith("workflow:"):
        return "workflow", _try_parse_json(s[9:].strip())
    return None, None


def _extract_video_metadata(
    file_path: Path,
    *,
    source_type: str,
    rel_path: str,
    include_workflow: bool = False,
) -> dict[str, Any]:
    """从 MP4/WebM/MOV/MKV 容器 format.tags 中提取 ComfyUI/第三方视频元数据及基础视频属性。"""
    from .video_thumb import parse_probe_video_info, probe_video_raw

    st = file_path.stat()
    raw = probe_video_raw(file_path)
    if raw is None:
        raise ValueError("invalid_video: unable to probe video metadata")

    info = parse_probe_video_info(raw)
    fmt = raw.get("format") if isinstance(raw.get("format"), dict) else {}
    raw_tags = fmt.get("tags") if isinstance(fmt.get("tags"), dict) else {}
    tags: dict[str, str] = {
        str(k).strip().lower(): v.strip()
        for k, v in raw_tags.items()
        if isinstance(v, str) and v.strip()
    }

    prompt_val: Any = None
    workflow_val: Any = None
    has_workflow = False
    parameters_val = ""
    comment_val = ""

    if "prompt" in tags:
        prompt_val = _try_parse_json(tags["prompt"])
    if "workflow" in tags:
        has_workflow = True
        if include_workflow:
            workflow_val = _try_parse_json(tags["workflow"])

    for key in ("comment", "description"):
        val = tags.get(key)
        if not val:
            continue
        parsed = _try_parse_json(val)
        if isinstance(parsed, dict) and ("prompt" in parsed or "workflow" in parsed):
            if "prompt" in parsed and parsed["prompt"] and prompt_val is None:
                prompt_val = _try_parse_json(parsed["prompt"])
            if "workflow" in parsed and parsed["workflow"]:
                has_workflow = True
                if include_workflow and workflow_val is None:
                    workflow_val = _try_parse_json(parsed["workflow"])
            continue
        kind, prefixed = _extract_prefixed_comfy_tag(val)
        if kind == "prompt" and prompt_val is None and prefixed is not None:
            prompt_val = prefixed
        elif kind == "workflow":
            has_workflow = True
            if include_workflow and workflow_val is None and prefixed is not None:
                workflow_val = prefixed
        elif not parameters_val and "Steps:" in val:
            parameters_val = val
        elif not comment_val:
            comment_val = val

    if prompt_val is not None or has_workflow:
        metadata_format = "comfyui"
    elif parameters_val:
        metadata_format = "a1111"
    elif comment_val:
        metadata_format = "text"
    else:
        metadata_format = "none"

    result: dict[str, Any] = {
        "source_type": source_type,
        "path": _normalize_rel_subpath(rel_path),
        "media_type": "video",
        "video_format": file_path.suffix.lstrip(".").upper(),
        "size": st.st_size,
        "metadata_format": metadata_format,
    }
    for field in (
        "width",
        "height",
        "duration_sec",
        "fps",
        "video_codec",
        "has_audio",
        "audio_codec",
        "audio_sample_rate",
        "audio_channels",
    ):
        if field in info:
            result[field] = info[field]
    if has_workflow:
        result["has_workflow"] = True
    if prompt_val is not None:
        result["prompt"] = prompt_val
    if include_workflow and workflow_val is not None:
        result["workflow"] = workflow_val
    if parameters_val:
        result["parameters"] = parameters_val
    if comment_val and not parameters_val and prompt_val is None:
        result["comment"] = comment_val
    if metadata_format == "comfyui" and prompt_val is None and has_workflow and not include_workflow:
        result["note"] = (
            "Video embeds ComfyUI workflow layout only (no execution prompt). "
            "Pass include_workflow=true if you still need the raw workflow JSON."
        )
    return result


def extract_image_metadata(
    file_path: Path,
    *,
    source_type: str,
    rel_path: str,
    include_workflow: bool = False,
) -> dict[str, Any]:
    """从图片或视频文件提取生成元数据（默认丢弃 ComfyUI workflow 画布布局）。"""
    if file_path.suffix.lower() in VIDEO_EXTENSIONS:
        return _extract_video_metadata(
            file_path,
            source_type=source_type,
            rel_path=rel_path,
            include_workflow=include_workflow,
        )

    st = file_path.stat()
    try:
        with Image.open(file_path) as img:
            image_format = img.format or ""
            width, height = img.size
            info = dict(img.info or {})

            prompt_val: Any = None
            workflow_val: Any = None
            has_workflow = False
            parameters_val: str = ""
            comment_val: str = ""

            # 1. PNG tEXt / iTXt / zTXt
            if "prompt" in info and info["prompt"]:
                prompt_val = _try_parse_json(info["prompt"])
            if "workflow" in info and info["workflow"]:
                has_workflow = True
                if include_workflow:
                    workflow_val = _try_parse_json(info["workflow"])
            if isinstance(info.get("parameters"), str) and info["parameters"].strip():
                parameters_val = info["parameters"].strip()
            if isinstance(info.get("Comment"), str) and info["Comment"].strip():
                comment_val = info["Comment"].strip()

            # 2. EXIF（覆盖 WebP / JPEG 中的 ComfyUI Prompt/Workflow 与 A1111 UserComment）
            try:
                exif = img.getexif()
            except Exception:
                exif = None

            if exif:
                for tag_id in _EXIF_TEXT_TAGS:
                    val = exif.get(tag_id)
                    if isinstance(val, bytes):
                        val = val.decode("utf-8", errors="replace")
                    if not isinstance(val, str) or not val.strip():
                        continue
                    kind, parsed = _extract_prefixed_comfy_tag(val)
                    if kind == "prompt" and prompt_val is None and parsed is not None:
                        prompt_val = parsed
                    elif kind == "workflow":
                        has_workflow = True
                        if include_workflow and workflow_val is None and parsed is not None:
                            workflow_val = parsed
                    elif not parameters_val and "Steps:" in val:
                        parameters_val = val.strip()

                try:
                    exif_ifd = exif.get_ifd(_EXIF_IFD_TAG)
                except Exception:
                    exif_ifd = None
                if exif_ifd and _EXIF_USER_COMMENT_TAG in exif_ifd:
                    uc_text = _decode_user_comment(exif_ifd[_EXIF_USER_COMMENT_TAG])
                    if uc_text:
                        kind, parsed = _extract_prefixed_comfy_tag(uc_text)
                        if kind == "prompt" and prompt_val is None and parsed is not None:
                            prompt_val = parsed
                        elif kind == "workflow":
                            has_workflow = True
                            if include_workflow and workflow_val is None and parsed is not None:
                                workflow_val = parsed
                        elif not parameters_val:
                            parameters_val = uc_text
    except (UnidentifiedImageError, OSError) as exc:
        raise ValueError(f"invalid_image: {exc}") from exc

    if prompt_val is not None or has_workflow:
        metadata_format = "comfyui"
    elif parameters_val:
        metadata_format = "a1111"
    elif comment_val:
        metadata_format = "text"
    else:
        metadata_format = "none"

    result: dict[str, Any] = {
        "source_type": source_type,
        "path": _normalize_rel_subpath(rel_path),
        "media_type": "image",
        "image_format": image_format,
        "width": width,
        "height": height,
        "size": st.st_size,
        "metadata_format": metadata_format,
    }
    if has_workflow:
        result["has_workflow"] = True
    if prompt_val is not None:
        result["prompt"] = prompt_val
    if include_workflow and workflow_val is not None:
        result["workflow"] = workflow_val
    if parameters_val:
        result["parameters"] = parameters_val
    if comment_val and not parameters_val and prompt_val is None:
        result["comment"] = comment_val
    if metadata_format == "comfyui" and prompt_val is None and has_workflow and not include_workflow:
        result["note"] = (
            "Image embeds ComfyUI workflow layout only (no execution prompt). "
            "Pass include_workflow=true if you still need the raw workflow JSON."
        )
    return result
