"""下载前文件头探针 — 在 classify_file 返回 MANUAL 时用一次 HTTP Range 请求
判定文件应落哪个目录。

设计权威: docs/DOWNLOAD_PROBE_CONVERGENCE_SPEC.md。

触发条件 (仅在 MANUAL 分支内):
    .safetensors / .sft + model_type == "Checkpoint" → checkpoints vs diffusion_models
    .gguf + 任意 model_type                            → unet_gguf vs clip_gguf

HTTP 实现要点 (全部为实测踩坑结果, 缺一即失败, 见 docs/DOWNLOAD_PROBE_CONVERGENCE_SPEC.md):
    1. token 用 query 参数, 不用 Authorization 头。跟随 307 到 R2 预签名 URL 时
       绝不能带 Authorization —— S3 判双重鉴权返 400。
    2. Range: bytes=0-1048575, 但不依赖 206 (44% 响应返 200 忽略 Range)。
       流式读满约 1MB 主动断开, 两种响应码都能拿到头部。
    3. 超时 8 秒。
    4. 不做任何限流规避 (不复用预签名 URL、不加限速器、不做配额管理)。

错误处理 (只有两条, 不加别的):
    401 → ProbeAuthError (调用方 toast 且不创建下载任务)
    其它任何失败 (超时/解析失败/非预期格式/网络错) → ProbeError (调用方落回 MANUAL)
"""

import logging

import requests
import requests as http_requests  # http_requests 供测试 stub 替换调用对象

from ..utils import parse_safetensors_header
from .arch_detect import (
    GGUF_DIFFUSION_ARCHS,
    detect_packaging,
    is_diffusion_gguf,
    parse_gguf_header_bytes,
)

logger = logging.getLogger(__name__)

# 探针读取的字节数。safetensors header 实测 max=358KB, 1MB 覆盖全部样本。
# GGUF metadata 段也在此范围内 (8 个样本均在 512KB 内)。
_PROBE_BYTES = 1_048_576
_PROBE_TIMEOUT = 8  # 秒


class ProbeAuthError(Exception):
    """探针收到 401 —— 文件需付费或无权限下载。

    调用方应 toast 且**不创建下载任务** (探针是 preflight, 在建任务前拦住)。
    """


class ProbeError(Exception):
    """探针的其它任何失败 (超时/网络错/非预期格式/解析失败)。

    调用方应原样落回现有 409 + DownloadDirModal 流程 (等于改造前, 零回归)。
    """


def probe_download_url(url: str, timeout: int = _PROBE_TIMEOUT) -> bytes:
    """对下载 URL 发一次 Range 请求, 流式读满约 1MB 头部后断开。

    token 必须已在 URL query 参数里 (由 civitai_resolver 拼接), 本函数**不**带
    Authorization 头 —— 跟随 307 到 R2 预签名 URL 时带 auth 会触发 S3 双重鉴权 400。

    401 → 抛 ProbeAuthError。
    其它失败 → 抛 ProbeError (附带原因, 仅供日志)。
    成功 → 返回文件头部字节 (长度 <= _PROBE_BYTES)。

    实测 44% 的响应返 200 忽略 Range (返整个文件)。本实现流式读到 _PROBE_BYTES
    即主动 close 连接, 两种响应码都只取头部。
    """
    headers = {"Range": f"bytes=0-{_PROBE_BYTES - 1}"}
    try:
        # stream=True + iter_content 手动累积到上限即 break, 触发 requests
        # 关闭底层连接 (resp.close 在 finally 显式调用)。allow_redirects=True
        # 时 requests 默认不会把 Authorization 头带向跨 host 的重定向, 但我们
        # 压根没设 Authorization, 所以无此风险。
        resp = http_requests.get(
            url, headers=headers, timeout=timeout, stream=True, allow_redirects=True,
        )
    except requests.RequestException as e:
        raise ProbeError(f"探针请求失败: {e}") from e

    try:
        if resp.status_code == 401:
            raise ProbeAuthError("该文件需付费或无权限下载 (401)")
        # 403 也视为鉴权问题 —— Civitai 对 Early Access 付费文件可能返 403。
        # 真正的付费文件在 resolve 阶段已被 availability 检测拦截, 探针遇到
        # 403 多为 token 失效, 落回 MANUAL 让用户重试是更稳妥的行为。
        # 这里不特殊处理 403, 让它走 ProbeError 路径。
        if resp.status_code >= 400:
            raise ProbeError(f"探针 HTTP {resp.status_code}")

        buf = bytearray()
        for chunk in resp.iter_content(chunk_size=64 * 1024):
            if not chunk:
                continue
            buf.extend(chunk)
            if len(buf) >= _PROBE_BYTES:
                break
        return bytes(buf[:_PROBE_BYTES])
    except ProbeAuthError:
        raise
    except ProbeError:
        raise
    except Exception as e:
        raise ProbeError(f"探针读取失败: {e}") from e
    finally:
        resp.close()


# 与 arch_detect.GGUF_DIFFUSION_ARCHS 同源（单一真相源，不再维护独立副本）
_GGUF_IMG_ARCH_LIST = GGUF_DIFFUSION_ARCHS


class GGUFHeaderInfo:
    """GGUF 头解析结果。

    arch: general.architecture 的值 (无则为 None)
    tensor_names: tensor 名集合 (已剥离 model.diffusion_model. 前缀)
    shapes: tensor 形状字典 (可选)
    """

    __slots__ = ("arch", "tensor_names", "shapes")

    def __init__(self, arch, tensor_names, shapes=None):
        self.arch = arch
        self.tensor_names = tensor_names
        self.shapes = shapes or {}


def parse_gguf_header(data: bytes) -> GGUFHeaderInfo | None:
    """复用 arch_detect.parse_gguf_header_bytes 解析 GGUF 字节流。"""
    parsed = parse_gguf_header_bytes(data, max_tensors=500)
    if parsed is None:
        return None
    keys, shapes, arch = parsed
    return GGUFHeaderInfo(arch=arch, tensor_names=keys, shapes=shapes)


def classify_from_probe(
    data: bytes,
    ext: str,
    model_type: str,
) -> str | None:
    """根据探针拉到的文件头字节, 判定目标目录。

    Args:
        data: 探针拉到的文件头部字节 (>=1MB 或更少)
        ext: 文件扩展名 (小写, 含点, 如 ".safetensors" / ".gguf")
        model_type: Civitai 条目级 model_type (用于触发条件判断)

    Returns:
        MODEL_DIRS 的 key, 或 None (解析失败 / 非预期格式 → 落回 MANUAL)。

    判定逻辑:
        safetensors + Checkpoint:
            parse_safetensors_header → keys (排除 __metadata__) + shapes
            detect_packaging(keys, shapes) == 'checkpoint' → 'checkpoints'
                                             == 'split'      → 'diffusion_models'
        gguf:
            parse_gguf_header → arch + tensor_names
            arch ∈ _GGUF_IMG_ARCH_LIST 或 tensor_names 命中扩散锚点 → 'unet_gguf'
            否则 → 'clip_gguf'

    detect_packaging 是现成的且已实测无误判, 直接复用。
    """
    mt = (model_type or "").strip().lower()

    if ext in (".safetensors", ".sft"):
        if mt != "checkpoint":
            return None
        header = parse_safetensors_header(data)
        if not header:
            return None
        keys = set(k for k in header if k != "__metadata__")
        if not keys:
            return None
        shapes = {}
        for k in keys:
            info = header.get(k)
            if isinstance(info, dict) and "shape" in info:
                shapes[k] = tuple(info["shape"])
        packaging = detect_packaging(keys, shapes)
        return "checkpoints" if packaging == "checkpoint" else "diffusion_models"

    if ext == ".gguf":
        info = parse_gguf_header(data)
        if info is None:
            return None
        if is_diffusion_gguf(info.tensor_names, info.shapes, info.arch):
            return "unet_gguf"
        return "clip_gguf"

    return None
