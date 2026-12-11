"""
ComfyCarry — Agent 用户规则（AGENTS.md）、用户技能与独立聊天附件存储服务
"""

from __future__ import annotations

import mimetypes
import os
from pathlib import Path
import re
import shutil
import uuid

from .. import config as cfg

_ATTACHMENT_IMAGE_MIME = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
    "image/bmp": ".bmp",
    "image/gif": ".gif",
}
ATTACHMENT_MAX_BYTES = 50 * 1024 * 1024
_ATTACHMENT_MAX_BYTES = ATTACHMENT_MAX_BYTES
_ATTACHMENT_STREAM_CHUNK_BYTES = 64 * 1024
_ATTACHMENT_SESSION_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,128}$")
_ATTACHMENT_NAME_RE = re.compile(r"^[A-Za-z0-9._-]{1,128}$")
_ATTACHMENT_SAFE_EXT_RE = re.compile(r"^\.[a-z0-9]{1,12}$")
_ATTACHMENT_FORCE_DOWNLOAD_EXTS = {".html", ".htm", ".xhtml", ".svg"}


_AGENT_MD_MAX_BYTES = 16 * 1024
_USER_SKILL_FILE_MAX_BYTES = 64 * 1024
_USER_SKILLS_TOTAL_MAX_BYTES = 512 * 1024
_USER_SKILL_KEY_RE = re.compile(
    r"^(?:[A-Za-z0-9][A-Za-z0-9._-]{0,63}\.md|[A-Za-z0-9][A-Za-z0-9._-]{0,63}/SKILL\.md)$"
)


def _agent_data_dir() -> Path:
    return cfg.get_agent_data_dir()


def read_user_agents_md() -> str:
    """读取用户级 .Pi_Agent/AGENTS.md（与 agent/src/agents-md.ts 保持一致）。"""
    target = _agent_data_dir() / "AGENTS.md"
    if not target.is_file():
        return ""
    try:
        raw = target.read_bytes()
        if len(raw) > _AGENT_MD_MAX_BYTES:
            return ""
        return raw.decode("utf-8", errors="replace").replace("\r\n", "\n")
    except OSError:
        return ""


def write_user_agents_md(content: str) -> None:
    """原子写入或清空用户级 .Pi_Agent/AGENTS.md。"""
    if not isinstance(content, str):
        raise ValueError("AGENTS.md content must be a string")
    normalized = content.replace("\r\n", "\n")
    encoded = normalized.encode("utf-8")
    if len(encoded) > _AGENT_MD_MAX_BYTES:
        raise ValueError(f"AGENTS.md exceeds {_AGENT_MD_MAX_BYTES // 1024} KB limit")
    data_dir = _agent_data_dir()
    target = data_dir / "AGENTS.md"
    if not normalized.strip():
        if target.exists():
            target.unlink()
        return
    data_dir.mkdir(parents=True, exist_ok=True)
    tmp = data_dir / f".AGENTS.md.{uuid.uuid4().hex[:8]}.tmp"
    tmp.write_bytes(encoded)
    os.replace(tmp, target)


def export_user_agent_skills() -> dict[str, str]:
    """按 agent/src/skills.ts 目录约定导出 .Pi_Agent/skills/ 下的用户自定义技能。"""
    skills_dir = _agent_data_dir() / "skills"
    if not skills_dir.is_dir():
        return {}
    exported: dict[str, str] = {}
    total_bytes = 0
    try:
        entries = sorted(skills_dir.iterdir(), key=lambda p: p.name)
    except OSError:
        return {}
    for entry in entries:
        if entry.name.startswith("."):
            continue
        rel_key = ""
        target: Path | None = None
        if entry.is_file() and entry.name.lower().endswith(".md"):
            rel_key = entry.name
            target = entry
        elif entry.is_dir():
            cand = entry / "SKILL.md"
            if cand.is_file():
                rel_key = f"{entry.name}/SKILL.md"
                target = cand
        if not target or not _USER_SKILL_KEY_RE.match(rel_key):
            continue
        try:
            raw = target.read_bytes()
        except OSError:
            continue
        if len(raw) == 0 or len(raw) > _USER_SKILL_FILE_MAX_BYTES:
            continue
        if total_bytes + len(raw) > _USER_SKILLS_TOTAL_MAX_BYTES:
            break
        exported[rel_key] = raw.decode("utf-8", errors="replace").replace("\r\n", "\n")
        total_bytes += len(raw)
    return exported


def import_user_agent_skills(skills_map: dict) -> int:
    """安全校验并原子写入用户自定义技能目录 .Pi_Agent/skills/。"""
    if not isinstance(skills_map, dict):
        raise ValueError("agent_skills must be an object")
    validated: list[tuple[str, bytes]] = []
    total_bytes = 0
    for rel_key, content in skills_map.items():
        if not isinstance(rel_key, str) or not _USER_SKILL_KEY_RE.match(rel_key):
            raise ValueError(f"invalid skill path: {rel_key}")
        if not isinstance(content, str):
            raise ValueError(f"skill content must be a string: {rel_key}")
        encoded = content.replace("\r\n", "\n").encode("utf-8")
        if len(encoded) == 0 or len(encoded) > _USER_SKILL_FILE_MAX_BYTES:
            raise ValueError(f"skill size out of bounds: {rel_key}")
        total_bytes += len(encoded)
        if total_bytes > _USER_SKILLS_TOTAL_MAX_BYTES:
            raise ValueError("agent_skills exceeds total size limit")
        validated.append((rel_key, encoded))

    skills_dir = _agent_data_dir() / "skills"
    skills_dir.mkdir(parents=True, exist_ok=True)
    for rel_key, encoded in validated:
        target = (skills_dir / rel_key).resolve()
        target.relative_to(skills_dir.resolve())
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.parent / f".{target.name}.{uuid.uuid4().hex[:8]}.tmp"
        tmp.write_bytes(encoded)
        os.replace(tmp, target)
    return len(validated)


def _agent_attachments_dir() -> Path:
    d = cfg.get_agent_attachments_dir()
    d.mkdir(parents=True, exist_ok=True)
    return d


def _resolve_attachment_session_dir(session_id: str) -> Path | None:
    clean_sid = (session_id or "").strip()
    if not clean_sid or not _ATTACHMENT_SESSION_ID_RE.match(clean_sid):
        return None
    root = _agent_attachments_dir().resolve()
    session_dir = (root / clean_sid).resolve()
    try:
        session_dir.relative_to(root)
    except ValueError:
        return None
    return session_dir


def _resolve_attachment_file(filename: str) -> Path | None:
    clean = (filename or "").strip()
    if not clean or clean.startswith("/") or "\\" in clean or ".." in clean:
        return None
    parts = clean.split("/")
    if len(parts) != 2:
        return None
    session_id, basename = parts
    if not _ATTACHMENT_SESSION_ID_RE.match(session_id) or not _ATTACHMENT_NAME_RE.match(basename):
        return None
    root = _agent_attachments_dir().resolve()
    target = (root / session_id / basename).resolve()
    try:
        target.relative_to(root)
    except ValueError:
        return None
    return target


def _safe_attachment_ext(orig_name: str, mime: str) -> str:
    suffix = Path(orig_name or "").suffix.lower()
    if suffix and _ATTACHMENT_SAFE_EXT_RE.match(suffix):
        return suffix
    guessed = mimetypes.guess_extension(mime) if mime else None
    if guessed and _ATTACHMENT_SAFE_EXT_RE.match(guessed.lower()):
        return guessed.lower()
    return ""



class AgentAttachmentError(ValueError):
    def __init__(self, key: str, status_code: int = 400):
        super().__init__(key)
        self.key = key
        self.status_code = status_code


def should_force_download_attachment(target: Path) -> bool:
    return target.suffix.lower() in _ATTACHMENT_FORCE_DOWNLOAD_EXTS


def resolve_attachment_file(filename: str) -> Path | None:
    return _resolve_attachment_file(filename)


def save_uploaded_attachment(file, session_id: str) -> dict:
    if file is None or not file.filename:
        raise AgentAttachmentError("invalid_attachment", 400)
    clean_sid = (session_id or "").strip()
    session_dir = _resolve_attachment_session_dir(clean_sid)
    if session_dir is None:
        raise AgentAttachmentError("invalid_session_id", 400)
    session_dir.mkdir(parents=True, exist_ok=True)

    orig_name = Path(file.filename).name
    raw_mime = (file.mimetype or "").split(";")[0].strip().lower()
    guessed_mime = (mimetypes.guess_type(orig_name)[0] or "").lower()
    mime = (
        raw_mime
        if raw_mime and raw_mime != "application/octet-stream"
        else (guessed_mime or raw_mime or "application/octet-stream")
    )

    tmp = session_dir / f".upload_{uuid.uuid4().hex[:12]}.tmp"
    total_bytes = 0
    stream = getattr(file, "stream", file)
    try:
        with open(tmp, "wb") as fh:
            while True:
                chunk = stream.read(_ATTACHMENT_STREAM_CHUNK_BYTES)
                if not chunk:
                    break
                total_bytes += len(chunk)
                if total_bytes > _ATTACHMENT_MAX_BYTES:
                    raise AgentAttachmentError("attachment_too_large", 413)
                fh.write(chunk)

        if total_bytes == 0:
            raise AgentAttachmentError("empty_attachment", 400)

        width = None
        height = None
        is_image = mime in _ATTACHMENT_IMAGE_MIME
        if is_image:
            ext = _ATTACHMENT_IMAGE_MIME[mime]
            try:
                from PIL import Image

                # 基于已落盘临时文件校验，避免将最高 50MB 原图整块驻留内存
                with Image.open(tmp) as im:
                    im.verify()
                with Image.open(tmp) as im:
                    width, height = im.size
                    fmt = (im.format or "").upper()
                    if fmt == "PNG":
                        ext, mime = ".png", "image/png"
                    elif fmt == "JPEG":
                        ext, mime = ".jpg", "image/jpeg"
                    elif fmt == "WEBP":
                        ext, mime = ".webp", "image/webp"
                    elif fmt == "BMP":
                        ext, mime = ".bmp", "image/bmp"
                    elif fmt == "GIF":
                        ext, mime = ".gif", "image/gif"
            except Exception as exc:
                raise AgentAttachmentError("invalid_image", 400) from exc
        else:
            ext = _safe_attachment_ext(orig_name, mime)

        out_name = f"att_{uuid.uuid4().hex[:12]}{ext}"
        target = session_dir / out_name
        os.replace(tmp, target)
    except Exception:
        try:
            if tmp.exists():
                tmp.unlink()
        except OSError:
            pass
        raise

    rel_name = f"{clean_sid}/{out_name}"
    return {
        "filename": rel_name,
        "path": str(target),
        "mime_type": mime,
        "size": total_bytes,
        **(dict(width=width, height=height) if width and height else {}),
    }


def copy_attachment_to_comfy_input(filename: str) -> dict:
    src = _resolve_attachment_file(filename)
    if src is None or not src.is_file():
        raise AgentAttachmentError("attachment_not_found", 404)

    input_dir = Path(cfg.COMFYUI_DIR) / "input"
    input_dir.mkdir(parents=True, exist_ok=True)
    ext = src.suffix.lower() or ".png"
    dst_name = f"comfycarry_agent_{uuid.uuid4().hex[:10]}{ext}"
    dst = input_dir / dst_name
    shutil.copy2(src, dst)

    width = None
    height = None
    try:
        from PIL import Image

        with Image.open(dst) as im:
            width, height = im.size
    except Exception:
        pass

    return {
        "filename": dst_name,
        **(dict(width=width, height=height) if width and height else {}),
    }
