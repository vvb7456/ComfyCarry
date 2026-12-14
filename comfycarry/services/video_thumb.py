"""
ComfyCarry — 视频首帧缩略图服务

为历史/预览面板提供视频产物的首帧 webp 缩略图, 用 ffmpeg 抽帧落盘缓存。

设计要点:
- 部署镜像预装 ffmpeg 二进制, 本模块用 subprocess 调用, 不依赖 python av/moviepy。
- 缓存目录: 当前输出目录下的 .video_thumbs (与产物同分区, 容器重启不丢; ComfyUI
  本身不会扫 output 下的隐藏目录当产物)。陈旧判定: 缓存键含源文件 size+mtime, 源文件
  被覆盖重写后缓存自动失效 (用新的缓存文件名)。
- 源文件定位: 参数与 ComfyUI /view 对齐 (filename/subfolder/type)，output 跟随
  启动参数，input/temp 位于 ComfyUI 目录下；realpath 必须位于对应目录之下。
- 并发: 同一缓存键的抽帧用进程内锁去重; 多 worker 进程下用 os.O_EXCL 原子创建
  占位文件兜底 (此处实现进程内 + 原子写, 跨进程留 .lock 文件名约定)。
- 失败: ffmpeg 非视频/抽帧失败/超时 → 返回明确错误 (HTTP 400/415/502), 不抛 500 堆栈。
"""

import hashlib
import json
import logging
import math
import os
import subprocess
import tempfile
import threading
from pathlib import Path
from typing import Any

from ..config import COMFYUI_DIR, get_comfyui_output_dir

logger = logging.getLogger(__name__)

# ffmpeg 抽帧超时 (秒): 5s 720p mp4 抽首帧实测 <2s, 留余量
FFMPEG_TIMEOUT = 30
FFPROBE_TIMEOUT = 10

# 进程内并发去重锁 (按缓存键)。
# 面板是长驻进程, 每个新视频文件都会新建一把锁 —— 无淘汰会让字典随产物数量单调增长。
# 用「超过上限时清掉当前无人持有的锁」做惰性回收: 正在被持有的锁必须保留 (否则并发去重
# 失效), 空闲锁丢弃后下次访问会重建, 无正确性影响。
_extract_locks: dict[str, threading.Lock] = {}
_locks_guard = threading.Lock()
_LOCKS_SOFT_LIMIT = 512


def _get_lock(key: str) -> threading.Lock:
    with _locks_guard:
        lk = _extract_locks.get(key)
        if lk is None:
            if len(_extract_locks) >= _LOCKS_SOFT_LIMIT:
                # 惰性回收空闲锁 (acquire 成功即说明无人持有, 立刻释放并丢弃)
                for k in [k for k, v in _extract_locks.items() if k != key and v.acquire(blocking=False)]:
                    _extract_locks[k].release()
                    del _extract_locks[k]
            lk = threading.Lock()
            _extract_locks[key] = lk
        return lk


def _resolve_local_path(filename: str, subfolder: str, img_type: str) -> Path | None:
    """把 ComfyUI /view 风格参数解析为本地绝对路径, 做路径穿越防护。

    返回 Path (已 realpath 规范化且确认存在) 或 None (本地不存在/越界)。
    越界路径不区分"不存在"与"越界", 统一返回 None, 避免泄露文件系统结构。
    """
    if not filename:
        return None
    img_type = (img_type or "output").strip() or "output"
    if img_type not in ("output", "temp", "input", "attachment"):
        return None
    subfolder = (subfolder or "").strip()
    if subfolder.startswith("/") or subfolder.startswith("\\"):
        return None
    if img_type == "attachment":
        from .agent_storage import resolve_attachment_file

        rel_path = f"{subfolder.strip('/')}/{filename}" if subfolder and "/" not in filename else filename
        target = resolve_attachment_file(rel_path)
        return target if (target is not None and target.is_file()) else None

    if img_type == "output":
        base_dir = get_comfyui_output_dir()
    else:
        base_dir = Path(COMFYUI_DIR) / img_type
    candidate = base_dir / subfolder / filename
    try:
        real = candidate.resolve()
    except (OSError, RuntimeError):
        return None
    base_real = base_dir.resolve()
    # 必须严格位于 base_real 之下 (base_real 本身也允许, 即 subfolder 为空)
    try:
        real.relative_to(base_real)
    except ValueError:
        return None
    if not real.is_file():
        return None
    return real


def _video_exts() -> set[str]:
    return {".mp4", ".webm", ".mov", ".mkv", ".avi", ".m4v", ".gif"}


def is_video_filename(filename: str) -> bool:
    return Path(filename).suffix.lower() in _video_exts()


def _cache_key(src_path: Path, variant: str = "") -> str:
    """根据源文件绝对路径 + size + mtime + 变体参数生成缓存文件名 (防陈旧)。

    同名文件被覆盖重写后 mtime/size 变化 → 新缓存键 → 不命中旧缓存 → 重抽。
    """
    try:
        st = src_path.stat()
        sig = f"{src_path.as_posix()}|{st.st_size}|{int(st.st_mtime)}|{variant}"
    except OSError:
        sig = f"{src_path.as_posix()}|{variant}"
    h = hashlib.sha1(sig.encode("utf-8")).hexdigest()[:24]
    return f"{src_path.stem}_{h}.webp"


def _parse_fps(raw: Any) -> float | None:
    if not isinstance(raw, str) or not raw.strip():
        return None
    s = raw.strip()
    try:
        if "/" in s:
            num_s, den_s = s.split("/", 1)
            num, den = float(num_s), float(den_s)
            if den <= 0 or num <= 0:
                return None
            return round(num / den, 2)
        val = float(s)
        return round(val, 2) if val > 0 else None
    except (ValueError, ZeroDivisionError):
        return None


def probe_video_raw(src_path: Path) -> dict[str, Any] | None:
    """调用 ffprobe 返回原始 JSON（包含 format / format.tags / streams）；失败返回 None。"""
    cmd = [
        "ffprobe",
        "-v", "quiet",
        "-print_format", "json",
        "-show_format",
        "-show_streams",
        str(src_path),
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=FFPROBE_TIMEOUT)
    except (subprocess.TimeoutExpired, FileNotFoundError, OSError):
        return None
    if proc.returncode != 0 or not proc.stdout.strip():
        return None
    try:
        raw = json.loads(proc.stdout)
    except json.JSONDecodeError:
        return None
    return raw if isinstance(raw, dict) else None


def parse_probe_video_info(raw: dict[str, Any], src_path: Path | None = None) -> dict[str, Any]:
    """从 ffprobe 原始 JSON 中提取时长、分辨率、帧率、编码与音轨信息。"""
    streams = raw.get("streams") if isinstance(raw.get("streams"), list) else []
    fmt = raw.get("format") if isinstance(raw.get("format"), dict) else {}
    v_stream = next((s for s in streams if isinstance(s, dict) and s.get("codec_type") == "video"), None)
    a_stream = next((s for s in streams if isinstance(s, dict) and s.get("codec_type") == "audio"), None)

    duration: float | None = None
    for cand in (fmt.get("duration"), v_stream.get("duration") if v_stream else None):
        if cand is not None:
            try:
                d = float(cand)
                if math.isfinite(d) and d > 0:
                    duration = round(d, 2)
                    break
            except (TypeError, ValueError):
                pass

    info: dict[str, Any] = {
        "has_audio": a_stream is not None,
    }
    if src_path is not None:
        try:
            info["size_bytes"] = src_path.stat().st_size
        except OSError:
            pass
    if duration is not None:
        info["duration_sec"] = duration
    if v_stream:
        if isinstance(v_stream.get("width"), int) and v_stream["width"] > 0:
            info["width"] = v_stream["width"]
        if isinstance(v_stream.get("height"), int) and v_stream["height"] > 0:
            info["height"] = v_stream["height"]
        fps = _parse_fps(v_stream.get("avg_frame_rate")) or _parse_fps(v_stream.get("r_frame_rate"))
        if fps is not None:
            info["fps"] = fps
        if isinstance(v_stream.get("codec_name"), str) and v_stream["codec_name"]:
            info["video_codec"] = v_stream["codec_name"]
    if a_stream:
        if isinstance(a_stream.get("codec_name"), str) and a_stream["codec_name"]:
            info["audio_codec"] = a_stream["codec_name"]
        if a_stream.get("sample_rate"):
            try:
                info["audio_sample_rate"] = int(a_stream["sample_rate"])
            except (TypeError, ValueError):
                pass
        if isinstance(a_stream.get("channels"), int) and a_stream["channels"] > 0:
            info["audio_channels"] = a_stream["channels"]
    return info


def probe_video_file(src_path: Path) -> dict[str, Any] | None:
    """调用 ffprobe 读取视频时长、分辨率、帧率、编码与音轨信息；失败返回 None。"""
    raw = probe_video_raw(src_path)
    if raw is None:
        return None
    return parse_probe_video_info(raw, src_path)


def _normalize_media_query(filename: str, subfolder: str, img_type: str) -> tuple[str, str, str]:
    clean_type = (img_type or "output").strip() or "output"
    clean_sub = (subfolder or "").strip().lstrip("/").lstrip("\\")
    clean_name = (filename or "").strip()
    # 聊天附件路径采用 <session_id>/<att_name>；调用方未单独拆 subfolder 时自动拆出供统一校验
    if clean_type == "attachment" and not clean_sub and "/" in clean_name:
        parent, _, leaf = clean_name.rpartition("/")
        clean_sub = parent.strip().lstrip("/").lstrip("\\")
        clean_name = leaf
    return os.path.basename(clean_name), clean_sub, clean_type


def get_video_info(
    filename: str,
    subfolder: str = "",
    img_type: str = "output",
) -> tuple[dict[str, Any] | None, str | None, int]:
    """按 ComfyUI 路径参数读取视频基础元信息。"""
    if not filename:
        return None, "缺少 filename 参数", 400
    filename, subfolder, img_type = _normalize_media_query(filename, subfolder, img_type)

    local_path = _resolve_local_path(filename, subfolder, img_type)
    if local_path is None:
        return None, "视频文件不存在", 404
    if not is_video_filename(filename):
        return None, f"文件不是视频 ({filename})", 415

    info = probe_video_file(local_path)
    if info is None:
        return None, "无法读取视频元信息", 502
    return info, None, 200


def _compute_sample_timestamps(duration: float | None, count: int) -> list[float]:
    """在 [5%, 95%] 区间均匀生成采样时间点，避开首尾常见黑屏。"""
    if count <= 1 or not duration or duration <= 0.15:
        return [0.0]
    start = min(duration * 0.05, max(0.0, duration - 0.1))
    end = max(start, duration * 0.95)
    if count == 2:
        return [round(start, 2), round(end, 2)]
    step = (end - start) / (count - 1)
    return [round(start + step * i, 2) for i in range(count)]


def _extract_single_frame_png(src: Path, dest_png: Path, ts: float | None, max_width: int) -> bool:
    cmd = ["ffmpeg", "-y"]
    if ts is not None and ts > 0:
        cmd.extend(["-ss", f"{ts:.3f}"])
    cmd.extend([
        "-i", str(src),
        "-frames:v", "1",
        "-vf", f"scale='min({max_width},iw)':-2",
        str(dest_png),
    ])
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=FFMPEG_TIMEOUT)
    except (subprocess.TimeoutExpired, FileNotFoundError, OSError):
        return False
    if proc.returncode == 0 and dest_png.is_file() and dest_png.stat().st_size > 0:
        return True
    # 贴近末尾 seek 可能无帧输出，回退到结尾前 0.1s 兜底
    if ts is not None and ts > 0:
        fallback_cmd = [
            "ffmpeg", "-y",
            "-sseof", "-0.1",
            "-i", str(src),
            "-frames:v", "1",
            "-vf", f"scale='min({max_width},iw)':-2",
            str(dest_png),
        ]
        try:
            proc2 = subprocess.run(fallback_cmd, capture_output=True, text=True, timeout=FFMPEG_TIMEOUT)
            return proc2.returncode == 0 and dest_png.is_file() and dest_png.stat().st_size > 0
        except (subprocess.TimeoutExpired, FileNotFoundError, OSError):
            return False
    return False


def _draw_timestamp_badge(img: Any, label: str) -> None:
    from PIL import ImageDraw, ImageFont

    draw = ImageDraw.Draw(img)
    font_size = max(14, min(22, img.width // 24))
    try:
        font = ImageFont.load_default(size=font_size)
    except TypeError:
        font = ImageFont.load_default()
    bbox = draw.textbbox((0, 0), label, font=font)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    pad_x, pad_y = 6, 4
    margin = 6
    draw.rectangle(
        [margin, margin, margin + tw + pad_x * 2, margin + th + pad_y * 2],
        fill=(15, 15, 18),
    )
    draw.text((margin + pad_x, margin + pad_y - bbox[1]), label, fill=(255, 255, 255), font=font)


def _run_ffmpeg_contact_sheet(src: Path, dest: Path, frames: int) -> tuple[bool, str]:
    """抽取多帧并用 Pillow 拼成带时间戳角标的网格 WebP。"""
    from PIL import Image

    info = probe_video_file(src)
    duration = info.get("duration_sec") if info else None
    timestamps = _compute_sample_timestamps(duration, frames)
    if len(timestamps) == 1:
        return _run_ffmpeg_extract(src, dest, ts=timestamps[0], max_width=960)

    cell_max_w = 540 if frames <= 4 else 420
    loaded_cells: list[tuple[Any, str]] = []
    with tempfile.TemporaryDirectory(prefix="cc_vgrid_") as tmp_dir:
        tmp_root = Path(tmp_dir)
        for idx, ts in enumerate(timestamps):
            frame_path = tmp_root / f"f_{idx}.png"
            if not _extract_single_frame_png(src, frame_path, ts, cell_max_w):
                continue
            try:
                with Image.open(frame_path) as im:
                    cell = im.convert("RGB")
                _draw_timestamp_badge(cell, f"{ts:.1f}s")
                loaded_cells.append((cell, f"{ts:.1f}s"))
            except OSError:
                continue

    if not loaded_cells:
        return _run_ffmpeg_extract(src, dest)

    cell_w, cell_h = loaded_cells[0][0].size
    count = len(loaded_cells)
    cols = count if count <= 2 else (2 if count <= 4 else 3)
    rows = math.ceil(count / cols)
    gap = 4
    canvas_w = cols * cell_w + (cols - 1) * gap
    canvas_h = rows * cell_h + (rows - 1) * gap
    canvas = Image.new("RGB", (canvas_w, canvas_h), (24, 24, 28))

    for idx, (cell, _) in enumerate(loaded_cells):
        if cell.size != (cell_w, cell_h):
            cell = cell.resize((cell_w, cell_h), Image.Resampling.LANCZOS)
        r, c = divmod(idx, cols)
        canvas.paste(cell, (c * (cell_w + gap), r * (cell_h + gap)))

    tmp_out = dest.with_suffix(dest.suffix + ".tmp")
    try:
        canvas.save(tmp_out, format="WEBP", quality=85)
        os.replace(tmp_out, dest)
        return True, ""
    except OSError as e:
        _safe_remove(tmp_out)
        return False, f"写入拼图缓存失败: {e}"


def _run_ffmpeg_extract(
    src: Path,
    dest: Path,
    *,
    ts: float | None = None,
    max_width: int = 480,
) -> tuple[bool, str]:
    tmp_out = dest.with_suffix(dest.suffix + ".tmp")

    def _build_cmd(use_sseof: bool) -> list[str]:
        c = ["ffmpeg", "-y"]
        if use_sseof:
            c.extend(["-sseof", "-0.1"])
        elif ts is not None and ts > 0:
            c.extend(["-ss", f"{ts:.3f}"])
        c.extend([
            "-i", str(src),
            "-frames:v", "1",
            "-vf", f"scale='min({max_width},iw)':-2",
            "-c:v", "webp",
            "-quality", "85" if max_width > 480 else "80",
            "-f", "webp",
            str(tmp_out),
        ])
        return c

    try:
        proc = subprocess.run(
            _build_cmd(False), capture_output=True, text=True,
            timeout=FFMPEG_TIMEOUT,
        )
        if (proc.returncode != 0 or not tmp_out.is_file() or tmp_out.stat().st_size == 0) and ts is not None and ts > 0:
            _safe_remove(tmp_out)
            proc = subprocess.run(
                _build_cmd(True), capture_output=True, text=True,
                timeout=FFMPEG_TIMEOUT,
            )
    except subprocess.TimeoutExpired:
        _safe_remove(tmp_out)
        return False, f"ffmpeg 抽帧超时 ({FFMPEG_TIMEOUT}s)"
    except FileNotFoundError:
        return False, "ffmpeg 未安装"
    except Exception as e:
        _safe_remove(tmp_out)
        return False, f"ffmpeg 调用异常: {e}"

    if proc.returncode != 0 or not tmp_out.is_file():
        _safe_remove(tmp_out)
        msg = "ffmpeg 抽帧失败"
        if proc.stderr:
            low = proc.stderr.lower()
            if "invalid data found" in low or "no such file" in low:
                msg = "文件不是有效的视频或无法解码"
            elif "moov atom" in low or "end of file" in low:
                msg = "视频文件损坏或不完整"
        return False, f"{msg}"

    try:
        os.replace(tmp_out, dest)
    except OSError as e:
        _safe_remove(tmp_out)
        return False, f"写入缓存失败: {e}"
    return True, ""


def _safe_remove(p: Path) -> None:
    try:
        if p.exists():
            p.unlink()
    except OSError:
        pass


def get_video_thumbnail(
    filename: str,
    subfolder: str = "",
    img_type: str = "output",
    *,
    frames: int | None = None,
    timestamp: float | None = None,
) -> tuple[bytes | None, str | None, int]:
    """获取视频缩略图（默认首帧 480px；传 frames=2..9 生成带时间戳网格拼图；传 timestamp 抽指定秒数高清帧）。

    参数与 ComfyUI /view 对齐 (filename/subfolder/type)。

    返回 (webp_bytes, error_message, http_status):
      成功: (bytes, None, 200)
      失败: (None, msg, status)  status ∈ {400, 404, 415, 500, 502}
    """
    if not filename:
        return None, "缺少 filename 参数", 400

    # 参数净化 (防注入到日志/路径计算)
    filename, subfolder, img_type = _normalize_media_query(filename, subfolder, img_type)

    local_path = _resolve_local_path(filename, subfolder, img_type)

    if local_path is None:
        return None, "视频文件不存在", 404

    # 扩展名兜底: 非视频扩展名直接拒绝 (ffmpeg 也会失败, 但提前给出明确错误)
    if not is_video_filename(filename):
        return None, f"文件不是视频 ({filename})", 415

    use_ts: float | None = None
    use_frames: int = 1
    variant = ""
    if timestamp is not None:
        use_ts = max(0.0, float(timestamp))
        variant = f"ts={use_ts:.2f}"
    elif frames is not None:
        use_frames = max(1, min(9, int(frames)))
        if use_frames > 1:
            variant = f"frames={use_frames}"
        else:
            variant = "single_hd"

    cache_name = _cache_key(local_path, variant)
    cache_dir = get_comfyui_output_dir() / ".video_thumbs"

    try:
        cache_dir.mkdir(parents=True, exist_ok=True)
    except OSError as e:
        return None, f"无法创建缓存目录: {e}", 500

    cache_path = cache_dir / cache_name

    if cache_path.is_file():
        try:
            data = cache_path.read_bytes()
            return data, None, 200
        except OSError:
            pass  # 缓存读取失败, 降级重抽

    lock = _get_lock(cache_name)
    with lock:
        # double-check (持锁后再查一次)
        if cache_path.is_file():
            try:
                data = cache_path.read_bytes()
                return data, None, 200
            except OSError:
                pass

        if use_ts is not None:
            ok, msg = _run_ffmpeg_extract(local_path, cache_path, ts=use_ts, max_width=960)
        elif use_frames > 1:
            ok, msg = _run_ffmpeg_contact_sheet(local_path, cache_path, use_frames)
        elif variant == "single_hd":
            ok, msg = _run_ffmpeg_extract(local_path, cache_path, max_width=960)
        else:
            ok, msg = _run_ffmpeg_extract(local_path, cache_path)
        if not ok:
            _safe_remove(cache_path)
            status = 415 if "不是" in msg or "损坏" in msg else 502
            return None, msg, status
        try:
            data = cache_path.read_bytes()
            return data, None, 200
        except OSError as e:
            return None, f"读取缩略图缓存失败: {e}", 500
