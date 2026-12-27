"""
模型架构检测与统一兼容性判定模块（纯 stdlib，无 PyTorch / Flask / COMFYUI_DIR 依赖）。

核心原则：宁可漏判（返回 "unknown"），绝不靠宽泛兜底误判成其他架构。

结构分层：
  1. 文件头解析：统一支持 .safetensors / .sft / .gguf（只读文件头，不加载权重）
  2. 角色分流检测（match_arch_from_keys）：
       - ControlNet / ModelPatch：对齐 ComfyUI v0.47.3 controlnet.py & nodes_model_patch.py
       - LoRA / LyCORIS：借鉴 InvokeAI 家族两阶段机制（先认领 → 再维度/反模式验收 → 验收不过直接拒绝为 unknown）
       - 主模型 / 放大模型：对齐 ComfyUI v0.47.3 model_detection.py detect_unet_config()
  3. 安全兜底链（detect_arch）：
       权重张量几何 > 文件内嵌可信元数据 (__metadata__) > GGUF 粗略大类 > 目录名精确兜底
  4. 统一兼容三态（check_arch_compatibility）：
       返回 "compatible" | "unknown" | "incompatible"，供后端选项、Agent 与前端共用。
"""

import io
import json
import os
import re
import struct
from typing import Any

# 规则版本号：算法升级时递增，model_meta_store 会对版本号落后的已有文件自动重读文件头（不重算哈希）
ARCH_DETECT_VERSION = 4

# ── 1. CivitAI baseModel / 白名单字符串 → 架构映射 ─────────────────────────────
# 按特异性降序排列，先匹配先赢。
_BASE_MODEL_RULES: list[tuple[str, tuple[str, ...]]] = [
    ("wan22_animate", ("wan video 2.2 animate", "wan 2.2 animate", "wan22_animate", "wananimate")),
    ("anima", ("anima",)),
    ("krea2", ("krea 2", "krea2")),
    ("sd21", ("sd 2.0", "sd 2.1", "sd2.0", "sd2.1", "sd 2 ", "stable diffusion 2")),
    ("sd15", ("sd 1.4", "sd 1.5", "sd1.5", "sd15", "stable diffusion 1")),
    ("sdxl_refiner", ("sdxl refiner", "xl refiner")),
    ("kolors", ("kolors",)),
    ("sdxl", ("sdxl", "pony", "illustrious", "noobai")),
    ("chroma_radiance", ("chroma radiance", "chroma_radiance")),
    ("chroma", ("chroma",)),
    ("zimage", ("zimage", "z-image", "z image")),
    ("lumina2", ("lumina",)),
    ("flux3", ("flux.3", "flux 3", "flux3")),
    ("flux2_klein4b", ("flux.2 klein 4b", "flux 2 klein 4b", "flux2 klein 4b", "flux2_klein4b", "klein 4b", "klein-4b")),
    ("flux2_klein9b", ("flux.2 klein 9b", "flux 2 klein 9b", "flux2 klein 9b", "flux2_klein9b", "klein 9b", "klein-9b")),
    ("flux2_dev", ("flux.2 dev", "flux 2 dev", "flux2 dev", "flux2_dev", "flux.2 d")),
    ("flux2", ("flux.2", "flux 2", "flux2")),
    ("flux", ("flux",)),
    ("sd3", ("sd 3", "sd3")),
    ("auraflow", ("auraflow",)),
    ("stablecascade", ("stable cascade",)),
    ("pixart", ("pixart",)),
    ("mochi", ("mochi",)),
    ("minimax_music3", ("minimax music",)),
    ("minimax_h3_image", ("minimax h3 image", "minimax-h3-image", "minimax_h3_image")),
    ("minimax_h3", ("minimax h3", "minimax_h3")),
    ("boogu", ("boogu",)),
    ("mage_flow", ("mageflow", "mage flow", "mage-flow", "mage_flow")),
    ("ideogram4", ("ideogram 4", "ideogram4")),
    ("moss_image", ("moss-image", "moss image", "moss_image")),
    ("fibo2", ("fibo 2", "fibo2")),
    ("pan2", ("pan 2", "pan2")),
    ("sensenova", ("sensenova",)),
    ("ming_image", ("ming-image", "ming image", "ming_image")),
    # ── Wan 视频系（高特异性在前） ──
    ("wan22_s2v", ("wan video 2.2 s2v", "wan 2.2 s2v", "wan22_s2v")),
    ("wan22_camera", ("wan video 2.2 camera", "wan 2.2 camera", "wan22_camera")),
    ("wan22_vace", ("wan video 2.2 vace", "wan 2.2 vace", "wan22_vace")),
    ("wan22_i2v", ("wan video 2.2 i2v-a14b", "wan video 2.2 i2v", "wan22_i2v")),
    ("wan22_t2v", ("wan video 2.2 t2v-a14b", "wan video 2.2 t2v", "wan22_t2v")),
    ("wan22_5b", ("wan video 2.2 ti2v-5b", "wan video 2.2 5b", "wan22_5b")),
    ("wan22", ("wan video 2.2", "wan 2.2", "wan22")),
    ("wan", ("wan video 2.5", "wan video 2.7", "wan image 2.7")),
    ("wan21", ("wan video 2.1", "wan video 14b", "wan video 1.3b", "wan video", "wan 2.1", "wan21")),
    ("hunyuan3d", ("hunyuan3d", "hunyuan 3d")),
    ("hunyuan", ("hunyuan video",)),
    ("hunyuanimage", ("hunyuan 1", "hunyuanimage", "hunyuan image")),
    ("ltx25", ("ltxv 2.5", "ltx-2.5", "ltx 2.5", "ltx2.5", "ltx25")),
    ("ltxv", ("ltxv 2.3", "ltxv2", "ltxv", "ltx-2", "ltx 2")),
    ("cogvideox", ("cogvideox",)),
    ("hidream", ("hidream",)),
    ("ernie", ("ernie",)),
    ("qwen35", ("qwen 3.5", "qwen3.5", "qwen35")),
    ("qwen_image21", ("qwen image 2.1", "qwen-image-2.1", "qwen_image_2.1", "qwen_image21")),
    ("qwen", ("qwen",)),
    ("firered", ("firered",)),
    ("ace1.5", ("ace 1.5", "ace-step 1.5", "ace-step-1.5", "ace1.5")),
    ("acestep", ("ace audio", "ace-step", "ace step", "acestep")),
    ("svd", ("svd", "stable video")),
    ("stableaudio", ("stable audio",)),
    ("kandinsky5", ("kandinsky",)),
    ("longcat", ("longcat",)),
    ("pixeldit", ("pixeldit", "pixel dit")),
    ("newbie", ("newbie",)),
    ("ovis", ("ovis",)),
    ("omnigen2", ("omnigen2", "omnigen 2")),
    ("triposplat", ("triposplat",)),
    ("trellis2", ("trellis 2", "trellis2", "pixal3d")),
    ("yue2", ("yue 2", "yue2")),
    ("lotus", ("lotus",)),
    ("rtdetr", ("rt-detr", "rt detr", "rtdetr")),
    ("realesrgan", ("realesrgan", "real-esrgan", "real esrgan")),
    ("esrgan", ("esrgan",)),
    ("sam3", ("sam 3", "sam3")),
    ("sdpose", ("sdpose",)),
    ("lens", ("lens",)),
    ("t5", ("t5",)),
]

# 目录名兜底时对过短的词要求完整词匹配，防止普通文件夹如 "lenses/" 或 "t500/" 误命中
_STRICT_PATH_KEYWORDS = frozenset({"t5", "lens", "svd", "ovis", "pan2", "yue2", "sd 2 ", "anima"})
_WORD_BOUNDARY_KEYWORDS = frozenset({"anima"})


def arch_from_base_model(base_model: str, *, strict_short: bool = False) -> str:
    """将 CivitAI baseModel 或目录名映射为标准架构标识，无法匹配返回 'unknown'。"""
    bm = (base_model or "").strip().lower()
    if not bm:
        return "unknown"
    for arch, keywords in _BASE_MODEL_RULES:
        for k in keywords:
            if k in _WORD_BOUNDARY_KEYWORDS or (strict_short and k in _STRICT_PATH_KEYWORDS):
                if bm == k.strip() or re.search(rf"(?:^|[\s_\-/]){re.escape(k.strip())}(?:$|[\s_\-/])", bm):
                    return arch
            elif k in bm:
                return arch
    return "unknown"


def _detect_arch_from_path(name: str) -> str:
    """从相对路径的各级目录名由内向外匹配架构（兼容多级整理目录，如 '社区/SDXL 1.0/a.safetensors'）。"""
    parts = [p for p in name.replace("\\", "/").split("/") if p]
    if len(parts) < 2:
        return "unknown"
    for folder in reversed(parts[:-1]):
        arch = arch_from_base_model(folder, strict_short=True)
        if arch != "unknown":
            return arch
    return "unknown"


# ── 2. 文件头解析（safetensors / sft / gguf） ─────────────────────────────────

_GGUF_MAGIC = 0x46554747  # "GGUF" little-endian

# GGUF general.architecture 元数据值 → 大类架构（与 city96 ComfyUI-GGUF IMG_ARCH_LIST 同源，
# 供本地文件头识别降级兜底与 header_probe 下载前探针共用）
_GGUF_ARCH_MAP = {
    "flux": "flux", "sd1": "sd15", "sdxl": "sdxl", "sd3": "sd3",
    "aura": "auraflow", "hidream": "hidream", "cosmos": "cosmos",
    "ltxv": "ltxv", "hyvid": "hunyuan", "wan": "wan",
    "lumina2": "lumina2", "qwen_image": "qwen",
}
GGUF_DIFFUSION_ARCHS = frozenset(_GGUF_ARCH_MAP.keys())

# 与 city96 ComfyUI-GGUF loader.py TXT_ARCH_LIST 同源，供 header_probe 正向判定 clip_gguf
GGUF_TEXT_ENCODER_ARCHS = frozenset({
    "t5", "t5encoder", "llama", "qwen2vl", "qwen3", "qwen3vl", "gemma3",
})

# 1MB 下载前探针在张量列表被截断时仍可作为扩散主干正向判据的 DiT 特异前缀
_GGUF_DIFFUSION_TENSOR_MARKERS = (
    "double_blocks",
    "single_blocks",
    "img_in",
    "joint_blocks",
)


def _read_safetensors_header(filepath: str) -> tuple[set[str], dict[str, tuple[int, ...]], dict[str, Any]] | None:
    try:
        file_size = os.path.getsize(filepath)
        with open(filepath, "rb") as f:
            raw_len = f.read(8)
            if len(raw_len) < 8:
                return None
            header_len = struct.unpack("<Q", raw_len)[0]
            if header_len <= 0 or header_len > 10_000_000 or header_len > file_size - 8:
                return None
            raw = f.read(header_len)
        header = json.loads(raw)
        if not isinstance(header, dict):
            return None
        meta_raw = header.get("__metadata__")
        metadata = meta_raw if isinstance(meta_raw, dict) else {}
        keys: set[str] = set()
        shapes: dict[str, tuple[int, ...]] = {}
        for k, info in header.items():
            if k == "__metadata__":
                continue
            keys.add(k)
            if isinstance(info, dict) and isinstance(info.get("shape"), list):
                shapes[k] = tuple(info["shape"])
        return keys, shapes, metadata
    except Exception:
        return None


def _gguf_read_exact(f, n: int) -> bytes:
    raw = f.read(n)
    if len(raw) < n:
        raise ValueError("GGUF stream truncated")
    return raw


def _gguf_read_string(f) -> str:
    length = struct.unpack("<Q", _gguf_read_exact(f, 8))[0]
    if length > 1_000_000:
        raise ValueError("GGUF string too long")
    return _gguf_read_exact(f, length).decode("utf-8", errors="replace")


def _gguf_skip_value(f, vtype: int):
    fixed = {0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8}
    if vtype in fixed:
        _gguf_read_exact(f, fixed[vtype])
    elif vtype == 8:
        _gguf_read_string(f)
    elif vtype == 9:
        arr_type = struct.unpack("<I", _gguf_read_exact(f, 4))[0]
        arr_len = struct.unpack("<Q", _gguf_read_exact(f, 8))[0]
        for _ in range(arr_len):
            _gguf_skip_value(f, arr_type)
    else:
        raise ValueError(f"Unknown GGUF value type: {vtype}")


def _gguf_scan_metadata(f, kv_count: int) -> tuple[str | None, dict[str, tuple[int, ...]]]:
    arch = None
    orig_shapes: dict[str, tuple[int, ...]] = {}
    prefix = "comfy.gguf.orig_shape."
    for _ in range(kv_count):
        key = _gguf_read_string(f)
        vtype = struct.unpack("<I", _gguf_read_exact(f, 4))[0]
        if key == "general.architecture" and vtype == 8:
            arch = _gguf_read_string(f)
            continue
        if key.startswith(prefix) and vtype == 9:
            arr_type = struct.unpack("<I", _gguf_read_exact(f, 4))[0]
            arr_len = struct.unpack("<Q", _gguf_read_exact(f, 8))[0]
            if arr_type == 5:  # INT32
                dims = [struct.unpack("<I", _gguf_read_exact(f, 4))[0] for _ in range(arr_len)]
                orig_shapes[key[len(prefix):]] = tuple(reversed(dims))
            else:
                for _ in range(arr_len):
                    _gguf_skip_value(f, arr_type)
            continue
        _gguf_skip_value(f, vtype)
    return arch, orig_shapes


def parse_gguf_header_stream(
    f,
    *,
    max_tensors: int = 5000,
    allow_truncated_tensors: bool = False,
) -> tuple[set[str], dict[str, tuple[int, ...]], str | None] | None:
    """统一 GGUF 二进制头解析（本地文件与下载前 1MB 内存探针共用）。"""
    try:
        magic = struct.unpack("<I", _gguf_read_exact(f, 4))[0]
        if magic != _GGUF_MAGIC:
            return None
        _version = struct.unpack("<I", _gguf_read_exact(f, 4))[0]
        tensor_count = struct.unpack("<Q", _gguf_read_exact(f, 8))[0]
        kv_count = struct.unpack("<Q", _gguf_read_exact(f, 8))[0]
        arch_meta, orig_shapes = _gguf_scan_metadata(f, kv_count)
        keys: set[str] = set()
        shapes: dict[str, tuple[int, ...]] = {}
        for _ in range(min(tensor_count, max_tensors)):
            try:
                name = _gguf_read_string(f)
                n_dims = struct.unpack("<I", _gguf_read_exact(f, 4))[0]
                if n_dims > 8:
                    raise ValueError(f"GGUF tensor n_dims too large: {n_dims}")
                dims = [struct.unpack("<Q", _gguf_read_exact(f, 8))[0] for _ in range(n_dims)]
                _type = struct.unpack("<I", _gguf_read_exact(f, 4))[0]
                _offset = struct.unpack("<Q", _gguf_read_exact(f, 8))[0]
            except (ValueError, struct.error):
                if allow_truncated_tensors:
                    break
                raise
            short = name[len("model.diffusion_model."):] if name.startswith("model.diffusion_model.") else name
            keys.add(short)
            shape = orig_shapes.get(name) or orig_shapes.get(short) or tuple(reversed(dims))
            if shape:
                shapes[short] = shape
        return keys, shapes, arch_meta
    except Exception:
        return None


def parse_gguf_header_bytes(
    data: bytes,
    *,
    max_tensors: int = 500,
) -> tuple[set[str], dict[str, tuple[int, ...]], str | None] | None:
    """从字节流解析 GGUF 头部，允许在张量列表阶段因 1MB 探针上限截断。"""
    if len(data) < 4:
        return None
    return parse_gguf_header_stream(
        io.BytesIO(data),
        max_tensors=max_tensors,
        allow_truncated_tensors=True,
    )


def _read_gguf_header(filepath: str) -> tuple[set[str], dict[str, tuple[int, ...]], str | None] | None:
    try:
        with open(filepath, "rb") as f:
            return parse_gguf_header_stream(f, max_tensors=5000, allow_truncated_tensors=False)
    except Exception:
        return None


def is_diffusion_gguf(
    keys: set[str],
    shapes: dict[str, tuple[int, ...]] | None,
    arch_meta: str | None,
) -> bool:
    """判断 GGUF 文件是否属于扩散生图/视频主模型（用于区分 unet_gguf vs clip_gguf）。"""
    arch_norm = arch_meta.strip().lower() if isinstance(arch_meta, str) else ""
    if arch_norm and arch_norm in GGUF_DIFFUSION_ARCHS:
        return True
    if keys:
        detected = match_arch_from_keys(keys, shapes)
        if detected != "unknown":
            return True
        if any(m in t for m in _GGUF_DIFFUSION_TENSOR_MARKERS for t in keys):
            return True
    return False


def is_text_encoder_gguf(arch_meta: str | None) -> bool:
    """判断 GGUF 文件是否命中上游 ComfyUI-GGUF TXT_ARCH_LIST 文本编码器白名单。"""
    arch_norm = arch_meta.strip().lower() if isinstance(arch_meta, str) else ""
    return bool(arch_norm and arch_norm in GGUF_TEXT_ENCODER_ARCHS)


# ── 3. 通用键名与张量形状工具 ──────────────────────────────────────────────────

def _has_prefix(keys: set[str], prefix: str) -> bool:
    return any(k.startswith(prefix) for k in keys)


def _has_sub(keys: set[str], sub: str) -> bool:
    return any(sub in k for k in keys)


def _has_key_or_dotted(keys: set[str], target: str) -> bool:
    """精确匹配裸键或任意前缀下的 '.<target>'（如 model.diffusion_model.<target>）。"""
    if target in keys:
        return True
    suffix = "." + target
    return any(k.endswith(suffix) for k in keys)


def _has_suffix(keys: set[str], key: str, suffixes: tuple[str, ...] = ("weight", "scale")) -> bool:
    return any(_has_key_or_dotted(keys, f"{key}{s}") for s in suffixes)


def _shape_of(shapes: dict[str, tuple[int, ...]] | None, key: str) -> tuple[int, ...] | None:
    if not shapes:
        return None
    if key in shapes:
        return shapes[key]
    suffix = "." + key
    for k, v in shapes.items():
        if k.endswith(suffix):
            return v
    return None


def _is_wan_model(keys: set[str]) -> bool:
    return _has_key_or_dotted(keys, "head.modulation")


def _extract_sd_context_dim(keys: set[str], shapes: dict[str, tuple[int, ...]] | None, strip_prefix: str = "") -> int | None:
    """从 SD 1.5 / 2.1 / XL / Refiner 的 UNet 或 ControlNet 权重中提取交叉注意力输入维度。"""
    if not shapes:
        return None
    for k, sh in shapes.items():
        if len(sh) < 2:
            continue
        kk = k[len(strip_prefix):] if strip_prefix and k.startswith(strip_prefix) else k
        if (kk.endswith(".attn2.to_k.weight") or kk.endswith(".attn2.to_v.weight")) and (
            "input_blocks." in kk or "down_blocks." in kk or "middle_block." in kk or "mid_block." in kk or "output_blocks." in kk or "up_blocks." in kk
        ):
            return int(sh[1])
    return None


def _sd_arch_from_dims(label_emb_in: int | None, context_dim: int | None) -> str | None:
    """按 ComfyUI 几何维精确判定 SD 系架构，无法确认返回 None。"""
    if label_emb_in == 2816:
        return "sdxl"
    if label_emb_in == 2560:
        return "sdxl_refiner"
    if label_emb_in == 5632:
        return "kolors"
    if context_dim == 2048:
        return "sdxl"
    if context_dim == 1280:
        return "sdxl_refiner"
    if context_dim == 1024:
        return "sd21"
    if context_dim == 768:
        return "sd15"
    return None


# ── 4. 分支一：ControlNet / ModelPatch 精确识别（对齐 ComfyUI v0.47.3） ────────

def _detect_controlnet_from_keys(
    keys: set[str],
    shapes: dict[str, tuple[int, ...]] | None = None,
    metadata: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    """若文件属于 ControlNet 或 ModelPatch，返回 {'arch', 'loader_type', 'is_union'}；否则返回 None。"""
    # ── A. ModelPatchLoader 入口（comfy_extras/nodes_model_patch.py） ──
    if "lllite_conditioning1.conv1.weight" in keys or _has_prefix(keys, "lllite_dit_blocks_0_"):
        return {"arch": "anima", "loader_type": "model_patch", "is_union": False}
    if "control_all_x_embedder.2-1.weight" in keys or (
        _has_prefix(keys, "control_layers.0.") and _has_prefix(keys, "control_noise_refiner.0.")
    ):
        return {"arch": "zimage", "loader_type": "model_patch", "is_union": True}
    if "control_img_in.weight" in keys and "control_blocks.0.img_mlp.out.weight" in keys:
        return {"arch": "qwen_image21", "loader_type": "model_patch", "is_union": True}
    if (
        "control_proj_in.weight" in keys
        and "control_blocks.0.attn.qkv_proj.weight" in keys
        and "control_blocks.0.after_proj.weight" in keys
    ):
        return {"arch": "minimax_h3", "loader_type": "model_patch", "is_union": True}
    if "controlnet_blocks.0.y_rms.weight" in keys:
        return {"arch": "qwen", "loader_type": "model_patch", "is_union": True}
    if "controlnet_patch_embedding.weight" in keys and _has_prefix(keys, "controlnet_blocks.0."):
        return {"arch": "wan", "loader_type": "model_patch", "is_union": False}

    # ── B. ControlNetLoader 入口（comfy/controlnet.py） ──
    if "after_proj_list.18.bias" in keys:
        return {"arch": "hydit", "loader_type": "controlnet", "is_union": False}
    if "controlnet_blocks.0.linear.weight" in keys:
        return {"arch": "flux", "loader_type": "controlnet", "is_union": False}
    if "controlnet_blocks.0.weight" in keys:
        if "double_blocks.0.img_attn.norm.key_norm.scale" in keys:
            return {"arch": "flux", "loader_type": "controlnet", "is_union": False}
        if "pos_embed_input.proj.weight" in keys:
            return {"arch": "sd3", "loader_type": "controlnet", "is_union": False}
        if "transformer_blocks.0.img_mlp.net.0.proj.weight" in keys:
            return {"arch": "qwen", "loader_type": "controlnet", "is_union": "control_type" in keys or "controlnet_mode_embedder.weight" in keys}
        if "controlnet_x_embedder.weight" in keys:
            is_union = "controlnet_mode_embedder.weight" in keys or "union_controlnet_num_control_type" in keys
            return {"arch": "flux", "loader_type": "controlnet", "is_union": is_union}
        # 未知 DiT ControlNet，绝不盲猜
        return {"arch": "unknown", "loader_type": "controlnet", "is_union": False}
    if (
        "control_blocks.0.after_proj.weight" in keys
        and "control_blocks.0.img_mod.1.weight" in keys
        and "control_img_in.weight" in keys
    ):
        return {"arch": "qwen", "loader_type": "controlnet", "is_union": True}

    # ── C. 经典 LDM / Diffusers / Control-LoRA（SD 1.5 / SD 2.1 / SDXL） ──
    is_ldm_cn = (
        "control_model.zero_convs.0.0.weight" in keys
        or "zero_convs.0.0.weight" in keys
        or "controlnet_cond_embedding.conv_in.weight" in keys
        or "controlnet_down_blocks.0.weight" in keys
        or "lora_controlnet" in keys
    )
    if is_ldm_cn:
        is_union = (
            "control_add_embedding.linear_1.bias" in keys
            or "task_embedding" in keys
            or "control_add_embedding.linear_1.weight" in keys
        )
        prefix = "control_model." if "control_model.zero_convs.0.0.weight" in keys else ""
        label_sh = (
            _shape_of(shapes, f"{prefix}label_emb.0.0.weight")
            or _shape_of(shapes, "add_embedding.linear_1.weight")
        )
        label_in = int(label_sh[1]) if label_sh and len(label_sh) >= 2 else None
        ctx_dim = _extract_sd_context_dim(keys, shapes, strip_prefix=prefix)
        arch = _sd_arch_from_dims(label_in, ctx_dim)
        if arch is None and metadata:
            arch = _detect_arch_from_metadata(metadata)
            if arch == "unknown":
                arch = None
        return {"arch": arch or "unknown", "loader_type": "controlnet", "is_union": is_union}

    return None


# ── 5. 分支二：LoRA / LyCORIS 两阶段家族验收（借鉴 InvokeAI lora_families.py） ──

_LORA_KEY_SUFFIXES = (
    ".lora_down.weight",
    ".lora_up.weight",
    ".lora_A.weight",
    ".lora_B.weight",
    ".lora_A.default.weight",
    ".lora_B.default.weight",
    ".lora.up.weight",
    ".lora.down.weight",
    "_lora.up.weight",
    "_lora.down.weight",
    ".hada_w1_a",
    ".hada_w1_b",
    ".hada_w2_a",
    ".hada_w2_b",
    ".lokr_w1",
    ".lokr_w2",
    ".lokr_w1_a",
    ".lokr_w1_b",
    ".lokr_w2_a",
    ".lokr_w2_b",
    ".oft_blocks",
    ".oft_diag",
    ".boft_blocks",
    ".dora_scale",
)

_LORA_KEY_PREFIXES = (
    "lora_unet_",
    "lora_te_",
    "lora_te1_",
    "lora_te2_",
    "lora_transformer_",
    "lycoris_",
)

# 主模型骨干标志：防止合并过 LoRA 残余键的全量 checkpoint 被误判成 LoRA
_MAIN_BACKBONE_MARKERS = (
    "input_blocks.0.0.weight",
    "down_blocks.0.resnets.0.conv1.weight",
    "double_blocks.0.img_attn.qkv.weight",
    "joint_blocks.0.context_block.attn.qkv.weight",
    "patch_embedding.weight",
    "cap_embedder.1.weight",
    "blocks.0.mlp.layer1.weight",
    "txtfusion.projector.weight",
    "video_patch_proj.weight",
    "content_mode_blocks.image.0.attn_out.weight",
)


def _is_lora_state_dict(keys: set[str]) -> bool:
    if not keys:
        return False
    # 若存在主模型骨干权重，则不是纯 LoRA 文件
    if any(_has_key_or_dotted(keys, m) for m in _MAIN_BACKBONE_MARKERS):
        return False
    return any(k.endswith(_LORA_KEY_SUFFIXES) or k.startswith(_LORA_KEY_PREFIXES) for k in keys)


def _detect_lora_from_keys(
    keys: set[str],
    shapes: dict[str, tuple[int, ...]] | None,
    metadata: dict[str, Any] | None = None,
) -> str:
    """委托给完整忠实移植自 InvokeAI 的 LoRA 家族识别引擎（_invokeai_lora）。"""
    from ._invokeai_lora import detect_lora_arch

    return detect_lora_arch(keys, shapes, metadata)


# ── 6. 分支三：主模型 / 放大模型检测（对齐 ComfyUI v0.47.3 detect_unet_config） ──

def _detect_wan_main_model(keys: set[str], shapes: dict[str, tuple[int, ...]] | None) -> str:
    """对齐 ComfyUI v0.47.3 Wan 家族分支，先排除衍生架构再按维度细分。"""
    if _has_key_or_dotted(keys, "vace_patch_embedding.weight"):
        return "wan22_vace"
    if _has_key_or_dotted(keys, "control_adapter.conv.weight"):
        return "wan21" if _has_sub(keys, "img_emb.proj.0") else "wan22_camera"
    if _has_key_or_dotted(keys, "casual_audio_encoder.encoder.final_linear.weight"):
        return "wan22_s2v"
    if _has_key_or_dotted(keys, "audio_proj.audio_proj_glob_1.layer.bias"):
        return "wan21"
    if _has_key_or_dotted(keys, "face_adapter.fuser_blocks.0.k_norm.weight"):
        return "wan22_animate"
    if (
        _has_key_or_dotted(keys, "patch_embedding_mask.weight")
        or _has_key_or_dotted(keys, "patch_embedding_pose.weight")
        or _has_key_or_dotted(keys, "patch_embedding_global.weight")
        or _has_key_or_dotted(keys, "lq_proj_in.conv1.weight")
    ):
        return "wan"

    pe_sh = _shape_of(shapes, "patch_embedding.weight")
    mod_sh = _shape_of(shapes, "head.modulation")
    has_img_emb = _has_sub(keys, "img_emb.proj.0")
    dim = int(pe_sh[0]) if pe_sh and len(pe_sh) >= 2 else (int(mod_sh[-1]) if mod_sh else None)
    in_dim = int(pe_sh[1]) if pe_sh and len(pe_sh) >= 2 else None

    if in_dim is not None and in_dim >= 40:
        if dim == 3072:
            return "wan22_5b"
        # 14B Fun Control (dim=5120, in_dim=52) 属于 14B 控制变体，绝不能误判成 5B
        if dim == 5120:
            return "wan21" if has_img_emb else "wan22_i2v"
        return "wan"
    if dim == 1536:
        return "wan21"
    if in_dim == 36:
        # 关键事实：Wan 2.1 I2V 带 CLIP Vision (img_emb.proj.0)；Wan 2.2 I2V 去掉了 img_emb
        return "wan21" if has_img_emb else "wan22_i2v"
    if in_dim == 16:
        # Wan 2.1 14B T2V 与 Wan 2.2 14B T2V 权重几何完全相同，保守归共享大类 wan，
        # 由白名单 / CivitAI / 目录名细分为 wan22_t2v 或 wan21
        return "wan"
    if has_img_emb:
        return "wan21"
    return "wan"


def _detect_flux_main_model(keys: set[str], shapes: dict[str, tuple[int, ...]] | None) -> str:
    """对齐 ComfyUI v0.47.3 Flux / Flux.2 / Chroma / Ovis / LongCat 家族分支。"""
    if _has_sub(keys, "double_stream_modulation_img.lin.weight"):
        txt_sh = _shape_of(shapes, "txt_in.weight")
        img_sh = _shape_of(shapes, "img_in.weight")
        ctx_in = int(txt_sh[1]) if txt_sh and len(txt_sh) >= 2 else None
        hidden = int(img_sh[0]) if img_sh and len(img_sh) >= 2 else (int(txt_sh[0]) if txt_sh and len(txt_sh) >= 2 else None)
        if ctx_in == 7680 or hidden == 3072:
            return "flux2_klein4b"
        if ctx_in == 12288 or hidden == 4096:
            return "flux2_klein9b"
        if ctx_in == 15360 or hidden == 6144:
            return "flux2_dev"
        return "flux2"

    if _has_suffix(keys, "distilled_guidance_layer.0.norms.0.") or _has_suffix(keys, "distilled_guidance_layer.norms.0."):
        if _has_suffix(keys, "nerf_blocks.0.norm."):
            return "chroma_radiance"
        return "chroma"

    if _has_sub(keys, "img_mlp.gate_proj"):
        return "ovis"

    txt_sh = _shape_of(shapes, "txt_in.weight")
    if txt_sh and len(txt_sh) >= 2 and int(txt_sh[1]) == 3584:
        return "longcat"

    if _has_key_or_dotted(keys, "img_in.weight"):
        return "flux"
    return "unknown"


def _detect_main_model_from_keys(keys: set[str], shapes: dict[str, tuple[int, ...]] | None) -> str:
    """严格对齐 ComfyUI v0.47.3 detect_unet_config() 顺序，无宽泛前缀兜底。"""
    # Wan 视频系前置（防止打包件附带 cond_stage_model 被误干扰）
    if _is_wan_model(keys):
        return _detect_wan_main_model(keys, shapes)

    # MiniMax Music 3 (v0.47.3 L47)
    if _has_key_or_dotted(keys, "cond_layer_logits") and _has_key_or_dotted(keys, "latent_conditioners.0.weight"):
        return "minimax_music3"

    # SD3 / MMDiT (L54)
    if _has_key_or_dotted(keys, "joint_blocks.0.context_block.attn.qkv.weight"):
        return "sd3"

    # Stable Cascade (L95)
    if _has_key_or_dotted(keys, "clf.1.weight"):
        return "stablecascade"

    # Pixal3D / TRELLIS 2 (v0.47.3 L125)
    if _has_key_or_dotted(keys, "shape_slat_flow_model.input_layer.weight") or _has_key_or_dotted(keys, "tex_slat_flow_model.input_layer.weight"):
        return "trellis2"

    # Stable Audio (L144)
    if _has_key_or_dotted(keys, "transformer.rotary_pos_emb.inv_freq"):
        return "stableaudio"

    # AuraFlow (L188)
    if _has_key_or_dotted(keys, "double_layers.0.attn.w1q.weight"):
        return "auraflow"

    # Hunyuan DiT 图像 (L198)
    if _has_key_or_dotted(keys, "mlp_t5.0.weight"):
        return "hydit"

    # HunyuanVideo (L211)
    if _has_key_or_dotted(keys, "txt_in.individual_token_refiner.blocks.0.norm1.weight"):
        return "hunyuan"

    # FLUX.3 (v0.47.3 L263)
    if _has_key_or_dotted(keys, "content_mode_blocks.image.0.attn_out.weight") and _has_key_or_dotted(keys, "single_stream_modulations.txt.lin.weight"):
        return "flux3"

    # FLUX / FLUX.2 / Chroma / Ovis / LongCat (L274)
    if _has_suffix(keys, "double_blocks.0.img_attn.norm.key_norm.") and (
        _has_key_or_dotted(keys, "img_in.weight") or _has_suffix(keys, "distilled_guidance_layer.norms.0.") or _has_suffix(keys, "distilled_guidance_layer.0.norms.0.")
    ):
        return _detect_flux_main_model(keys, shapes)
    if _has_sub(keys, "double_blocks.") and _has_sub(keys, "img_mlp.gate_proj"):
        return "ovis"

    # Mochi (L370)
    if _has_key_or_dotted(keys, "t5_yproj.weight"):
        return "mochi"

    # MiniMax H3 Video / Image (v0.47.3 L401)
    if _has_key_or_dotted(keys, "video_patch_proj.weight") and _has_key_or_dotted(keys, "condition_proj.weight"):
        return "minimax_h3" if _has_key_or_dotted(keys, "audio_patch_proj.weight") else "minimax_h3_image"

    # LTXV / LTX-2.5 (对齐 ComfyUI model_detection.py: audio_adaln_single 区分音视频双流,
    # keyframes_abs_pos_embedding 仅 LTX-2.5 存在; 排除含 pos_embed.proj.bias 的 PixArt diffusers)
    if _has_key_or_dotted(keys, "adaln_single.emb.timestep_embedder.linear_1.bias") and not _has_key_or_dotted(keys, "pos_embed.proj.bias"):
        if _has_key_or_dotted(keys, "audio_adaln_single.linear.weight") and _has_key_or_dotted(keys, "keyframes_abs_pos_embedding"):
            return "ltx25"
        return "ltxv"

    # ACE 1.5 (v0.47.3 L1110，必须在旧版 ACE-Step 之前，避免被 decoder.layers + scale_shift_table 截胡)
    if _has_key_or_dotted(keys, "encoder.lyric_encoder.layers.0.input_layernorm.weight"):
        return "ace1.5"

    # ACE-Step (L449)
    if _has_key_or_dotted(keys, "genre_embedder.weight") or (_has_prefix(keys, "decoder.layers.") and _has_sub(keys, "scale_shift_table")):
        return "acestep"

    # PixArt (L474)
    if _has_key_or_dotted(keys, "t_block.1.weight"):
        return "pixart"

    # Cosmos (L501)
    if _has_key_or_dotted(keys, "blocks.block0.blocks.0.block.attn.to_q.0.weight"):
        return "cosmos"

    # PiD (L548)
    if _has_key_or_dotted(keys, "lq_proj.latent_proj.0.weight"):
        return "pid"

    # PixelDiT (L591)
    if _has_key_or_dotted(keys, "core.pixel_embedder.proj.weight"):
        return "pixeldit"

    # Lumina2 / Z-Image / NewBie / Ming-Image (v0.47.3 L594)
    if _has_key_or_dotted(keys, "cap_embedder.1.weight") and _has_key_or_dotted(keys, "noise_refiner.0.attention.k_norm.weight"):
        if _has_sub(keys, "clip_text_pooled_proj"):
            return "newbie"
        if _has_key_or_dotted(keys, "dec_net.cond_embed.weight"):
            return "zimage"
        cap_sh = _shape_of(shapes, "cap_embedder.1.weight")
        if cap_sh and len(cap_sh) >= 1:
            if int(cap_sh[0]) == 2304:
                return "lumina2"
            if int(cap_sh[0]) == 3840:
                return "zimage"
            if int(cap_sh[0]) == 2048 and _has_sub(keys, "siglip"):
                return "ming_image"
        return "unknown"

    # CogVideoX (L666)
    if _has_key_or_dotted(keys, "blocks.0.norm1.linear.weight"):
        return "cogvideox"

    # SeedVR2 (L715-741)
    if (
        _has_key_or_dotted(keys, "blocks.35.mlp.vid.proj_out.weight")
        or _has_key_or_dotted(keys, "blocks.35.mlp.all.proj_in_gate.weight")
        or _has_key_or_dotted(keys, "blocks.31.mlp.all.proj_in_gate.weight")
    ):
        return "seedvr2"

    # Hunyuan3D (L814/829)
    if _has_key_or_dotted(keys, "latent_in.weight") or (
        _has_key_or_dotted(keys, "t_embedder.mlp.2.weight") and _has_key_or_dotted(keys, "blocks.0.attn1.k_norm.weight")
    ):
        return "hunyuan3d"

    # TripoSplat (L842)
    if _has_key_or_dotted(keys, "cam_out_layer.weight") and _has_key_or_dotted(keys, "repo_layers.0.final_map.weight"):
        return "triposplat"

    # HiDream-O1 / HiDream (L845/860)
    if _has_key_or_dotted(keys, "t_embedder1.mlp.0.weight") and _has_key_or_dotted(keys, "x_embedder.proj1.weight"):
        return "hidream"
    if (
        _has_key_or_dotted(keys, "caption_projection.0.linear.weight")
        or _has_sub(keys, "t_embedder1.mlp.")
        or _has_prefix(keys, "model.final_layer2.")
        or _has_prefix(keys, "model.t_embedder1.")
    ):
        return "hidream"

    # SenseNova U1.5 (v0.47.3 L851)
    if (
        _has_key_or_dotted(keys, "patch_embed.patch_embedding.weight")
        and _has_key_or_dotted(keys, "layers.0.self_attn.q_proj.weight")
        and _has_key_or_dotted(keys, "head.conv1.weight")
    ):
        return "sensenova"

    # Anima / Cosmos Predict2 (L879)
    if _has_key_or_dotted(keys, "blocks.0.mlp.layer1.weight"):
        if _has_key_or_dotted(keys, "llm_adapter.blocks.0.cross_attn.q_proj.weight"):
            return "anima"
        return "cosmos_predict2"
    if _has_prefix(keys, "net.blocks.") and (
        _has_sub(keys, "adaln_modulation_") or _has_sub(keys, "cross_attn.q_linear") or _has_sub(keys, "cross_attn.q_proj")
    ):
        return "anima"

    # Boogu (L932)
    if _has_key_or_dotted(keys, "double_stream_layers.0.img_instruct_attn.processor.img_to_q.weight"):
        return "boogu"

    # OmniGen2 (L942)
    if _has_key_or_dotted(keys, "time_caption_embed.timestep_embedder.linear_1.bias") or _has_prefix(keys, "ref_image_refiner."):
        return "omnigen2"

    # Lens (L962)
    if _has_key_or_dotted(keys, "transformer_blocks.0.attn.norm_added_q.weight") and _has_key_or_dotted(keys, "transformer_blocks.0.img_mlp.w1.weight"):
        return "lens"

    # Mage-Flow (L986，必须在 Qwen 之前)
    if _has_key_or_dotted(keys, "txt_norm.weight") and _has_key_or_dotted(keys, "proj_out.weight"):
        tn = _shape_of(shapes, "txt_norm.weight")
        po = _shape_of(shapes, "proj_out.weight")
        if tn and po and int(tn[0]) == 2560 and int(po[0]) == 128:
            return "mage_flow"

    # Qwen Image 2.1 (L994，必须在旧版 Qwen 之前)
    if (
        _has_key_or_dotted(keys, "txt_in.text_norm.weight")
        and _has_key_or_dotted(keys, "modulation.1.weight")
        and _has_key_or_dotted(keys, "transformer_blocks.0.attn.norm_q.weight")
        and (_has_key_or_dotted(keys, "transformer_blocks.0.img_mlp.gate_up.weight") or _has_key_or_dotted(keys, "transformer_blocks.0.img_mlp.proj.weight"))
    ):
        return "qwen_image21"

    # Qwen Image 旧版 (L1014)
    if _has_sub(keys, ".img_mod.") and _has_sub(keys, ".txt_mod.") and _has_key_or_dotted(keys, "txt_norm.weight"):
        return "qwen"

    # Ideogram 4 (L1026)
    if _has_key_or_dotted(keys, "embed_image_indicator.weight"):
        return "ideogram4"

    # Fibo 2.0 (v0.47.3 L1033)
    if _has_key_or_dotted(keys, "perceiver.latent_queries") and _has_key_or_dotted(keys, "layers.0.attention.qkv.weight"):
        return "fibo2"

    # MOSS-Image (v0.47.3 L1052)
    if _has_key_or_dotted(keys, "shared_block_modulation.weight") and _has_key_or_dotted(keys, "layers.0.proj.ffn_up_gate.weight"):
        return "moss_image"

    # PAN 2 (v0.47.3 L1062)
    if (
        _has_key_or_dotted(keys, "transformer_blocks.0.scale_shift_table_context")
        and _has_key_or_dotted(keys, "transformer_blocks.0.ff.net.0.proj.weight")
        and _has_key_or_dotted(keys, "transformer_blocks.0.ff_context.net.0.proj.weight")
        and _has_key_or_dotted(keys, "x_embedder.weight")
    ):
        return "pan2"

    # Krea 2 (L1077)
    if _has_key_or_dotted(keys, "txtfusion.projector.weight") or _has_sub(keys, "txtfusion."):
        return "krea2"

    # Kandinsky 5 (L1092)
    if _has_key_or_dotted(keys, "visual_transformer_blocks.0.cross_attention.key_norm.weight") or (
        _has_prefix(keys, "visual_transformer_blocks.") and _has_prefix(keys, "pooled_text_embeddings.")
    ):
        return "kandinsky5"

    # RT-DETR v4 (L1124)
    if _has_key_or_dotted(keys, "encoder.pan_blocks.1.cv4.conv.weight") or _has_prefix(keys, "decoder.dec_bbox_head"):
        return "rtdetr"

    # DepthAnything3 (L1131)
    if _has_key_or_dotted(keys, "backbone.embeddings.patch_embeddings.projection.weight"):
        return "depthanything3"

    # ERNIE-Image (L1219)
    if _has_key_or_dotted(keys, "layers.0.mlp.linear_fc2.weight") or _has_sub(keys, "adaLN_mlp_ln") or _has_sub(keys, "adaLN_sa_ln"):
        return "ernie"

    # SAM 3 (L1224)
    if _has_key_or_dotted(keys, "detector.backbone.vision_backbone.trunk.blocks.0.attn.qkv.weight"):
        return "sam3"

    # JoyImage (L1232)
    if (
        _has_key_or_dotted(keys, "double_blocks.0.attn.img_attn_qkv.weight")
        and _has_key_or_dotted(keys, "double_blocks.0.attn.img_attn_q_norm.weight")
        and _has_key_or_dotted(keys, "condition_embedder.time_embedder.linear_1.weight")
    ):
        return "joyimage"

    # YuE 2 (v0.47.3 L1251)
    if (
        _has_key_or_dotted(keys, "vae2llm.weight")
        and _has_key_or_dotted(keys, "llm2vae.weight")
        and _has_key_or_dotted(keys, "latent_pos_embed.pe")
    ):
        return "yue2"

    # ── 经典 UNet 家族：SVD / SDPose / Lotus / SDXL / Refiner / Kolors / SD 2.1 / SD 1.5 ──
    # 严禁宽泛前缀兜底！必须靠结构或维度硬锚点确认。
    if _has_sub(keys, "input_blocks.1.0.time_stack."):
        return "svd"
    if _has_key_or_dotted(keys, "heatmap_head.conv_layers.0.weight"):
        return "sdpose"
    if _has_prefix(keys, "class_embedding.") and _has_prefix(keys, "down_blocks."):
        return "lotus"

    # 维度锚点（SDXL=2816/2048, Refiner=2560/1280, Kolors=5632, SD2.1=1024, SD1.5=768）
    label_sh = _shape_of(shapes, "label_emb.0.0.weight") or _shape_of(shapes, "add_embedding.linear_1.weight")
    label_in = int(label_sh[1]) if label_sh and len(label_sh) >= 2 else None
    ctx_dim = _extract_sd_context_dim(keys, shapes)
    sd_by_dim = _sd_arch_from_dims(label_in, ctx_dim)
    if sd_by_dim is not None:
        return sd_by_dim

    # 无 shapes 时的严格文本编码器结构锚点（仅识别完整 checkpoint，排除裸 UNet 误判）
    if _has_prefix(keys, "conditioner.embedders.1."):
        return "sdxl"
    if _has_key_or_dotted(keys, "conditioner.embedders.0.model.ln_final.bias"):
        return "sdxl_refiner"
    if _has_key_or_dotted(keys, "cond_stage_model.model.ln_final.bias"):
        return "sd21"
    if (
        _has_key_or_dotted(keys, "cond_stage_model.transformer.text_model.embeddings.position_ids")
        or _has_key_or_dotted(keys, "cond_stage_model.transformer.text_model.embeddings.token_embedding.weight")
        or _has_key_or_dotted(keys, "cond_stage_model.transformer.embeddings.position_ids")
    ) and not _has_key_or_dotted(keys, "cond_stage_model.roberta.embeddings.word_embeddings.weight"):
        return "sd15"

    # ── 放大模型（精确锚点，去掉过宽的 RDB 子串匹配） ──
    if _has_key_or_dotted(keys, "body.0.rdb1.conv1.weight") or (
        _has_key_or_dotted(keys, "conv_first.weight") and _has_key_or_dotted(keys, "conv_last.weight") and _has_sub(keys, "rdb")
    ):
        return "realesrgan"
    if _has_key_or_dotted(keys, "model.0.weight") and _has_prefix(keys, "model.1.sub."):
        return "esrgan"

    return "unknown"


# ── 7. 内嵌元数据精确补充（仅认标准架构字段，不做模糊关键字猜测） ─────────────

_MODELSPEC_EXACT_PREFIXES: list[tuple[str, str]] = [
    ("stable-diffusion-xl-v1-refiner", "sdxl_refiner"),
    ("stable-diffusion-xl", "sdxl"),
    ("stable-diffusion-v3", "sd3"),
    ("stable-diffusion-3", "sd3"),
    ("stable-diffusion-v2", "sd21"),
    ("stable-diffusion-2", "sd21"),
    ("stable-diffusion-v1", "sd15"),
    ("stable-diffusion-1", "sd15"),
    ("flux-3", "flux3"),
    ("flux3", "flux3"),
    ("flux-2-klein-4b", "flux2_klein4b"),
    ("flux-2-klein-9b", "flux2_klein9b"),
    ("flux-2-dev", "flux2_dev"),
    ("flux-2", "flux2"),
    ("flux2", "flux2"),
    ("flux-1", "flux"),
    ("flux1", "flux"),
    ("flux/", "flux"),
    ("anima", "anima"),
    ("z-image", "zimage"),
    ("zimage", "zimage"),
    ("lumina-2", "lumina2"),
    ("lumina2", "lumina2"),
    ("qwen-image-2.1", "qwen_image21"),
    ("qwen_image_2.1", "qwen_image21"),
    ("qwen-image", "qwen"),
    ("krea-2", "krea2"),
    ("krea2", "krea2"),
    ("minimax-h3-image", "minimax_h3_image"),
    ("minimax-h3", "minimax_h3"),
    ("chroma", "chroma"),
    ("kolors", "kolors"),
]

_SS_BASE_VERSION_MAP: list[tuple[str, str]] = [
    ("sdxl", "sdxl"),
    ("sd_v2", "sd21"),
    ("sd2", "sd21"),
    ("sd_v1", "sd15"),
    ("sd1", "sd15"),
    ("sd3", "sd3"),
    ("flux2_klein_4b", "flux2_klein4b"),
    ("flux2_klein_9b", "flux2_klein9b"),
    ("flux2_dev", "flux2_dev"),
    ("flux1", "flux"),
    ("flux", "flux"),
    ("anima", "anima"),
    ("zimage", "zimage"),
    ("z_image", "zimage"),
    ("lumina2", "lumina2"),
    ("qwen_image_2.1", "qwen_image21"),
    ("qwen_image", "qwen"),
    ("wan2.2", "wan22"),
    ("wan2.1", "wan21"),
    ("wan", "wan"),
    ("chroma", "chroma"),
    ("kolors", "kolors"),
]


def _detect_arch_from_metadata(metadata: dict[str, Any] | None) -> str:
    if not metadata or not isinstance(metadata, dict):
        return "unknown"

    spec_arch = str(metadata.get("modelspec.architecture") or "").strip().lower()
    if spec_arch:
        for prefix, arch in _MODELSPEC_EXACT_PREFIXES:
            if spec_arch == prefix or spec_arch.startswith(prefix):
                return arch

    ss_ver = str(metadata.get("ss_base_model_version") or "").strip().lower()
    if ss_ver:
        for token, arch in _SS_BASE_VERSION_MAP:
            if ss_ver == token or ss_ver.startswith(token):
                return arch

    return "unknown"


# ── 8. 对外主入口 ─────────────────────────────────────────────────────────────

def match_arch_from_keys(
    keys: set[str],
    shapes: dict[str, tuple[int, ...]] | None = None,
    metadata: dict[str, Any] | None = None,
) -> str:
    """从 tensor 键名、形状及可选内嵌元数据判定硬架构，无法确定返回 'unknown'。"""
    if not keys:
        return _detect_arch_from_metadata(metadata) if metadata else "unknown"

    # 1. ControlNet / ModelPatch 优先分流
    cn_info = _detect_controlnet_from_keys(keys, shapes, metadata)
    if cn_info is not None:
        return cn_info["arch"]

    # 2. LoRA / LyCORIS 严格家族验收（InvokeAI 原版移植）
    if _is_lora_state_dict(keys):
        arch = _detect_lora_from_keys(keys, shapes, metadata)
        if arch != "unknown":
            return arch
        return _detect_arch_from_metadata(metadata)

    # 3. 主模型 / 放大模型
    arch = _detect_main_model_from_keys(keys, shapes)
    if arch != "unknown":
        return arch

    # 4. 内嵌标准元数据补充
    return _detect_arch_from_metadata(metadata)


def detect_controlnet_info(filepath: str, name: str = "") -> dict[str, Any]:
    """检测 ControlNet / ModelPatch 文件的架构、加载器类型与是否为 Union 多模式。"""
    low = filepath.lower()
    info: dict[str, Any] | None = None
    if low.endswith((".safetensors", ".sft")):
        parsed = _read_safetensors_header(filepath)
        if parsed is not None:
            keys, shapes, metadata = parsed
            info = _detect_controlnet_from_keys(keys, shapes, metadata)
            if info is None:
                arch = match_arch_from_keys(keys, shapes, metadata)
                info = {"arch": arch, "loader_type": None, "is_union": False}
    elif low.endswith(".gguf"):
        parsed = _read_gguf_header(filepath)
        if parsed is not None:
            keys, shapes, arch_meta = parsed
            info = _detect_controlnet_from_keys(keys, shapes, None)
            if info is None:
                arch = match_arch_from_keys(keys, shapes)
                if arch == "unknown" and arch_meta and arch_meta in _GGUF_ARCH_MAP:
                    arch = _GGUF_ARCH_MAP[arch_meta]
                info = {"arch": arch, "loader_type": None, "is_union": False}

    if info is None:
        info = {"arch": "unknown", "loader_type": None, "is_union": False}
    if info["arch"] == "unknown" and name:
        info["arch"] = _detect_arch_from_path(name)
    return info


def detect_arch(filepath: str, name: str = "") -> str:
    """多源检测硬架构：文件头张量几何 > 内嵌标准元数据 > GGUF 大类 > 目录名兜底。"""
    result = "unknown"
    low = filepath.lower()
    if low.endswith((".safetensors", ".sft")):
        parsed = _read_safetensors_header(filepath)
        if parsed is not None:
            keys, shapes, metadata = parsed
            result = match_arch_from_keys(keys, shapes, metadata)
    elif low.endswith(".gguf"):
        parsed = _read_gguf_header(filepath)
        if parsed is not None:
            keys, shapes, arch_meta = parsed
            # 先跑张量几何规则（避免 Z-Image / Flux.2 / Chroma / Qwen 2.1 GGUF 被粗略大类掩盖）
            result = match_arch_from_keys(keys, shapes)
            if result == "unknown" and arch_meta and arch_meta in _GGUF_ARCH_MAP:
                result = _GGUF_ARCH_MAP[arch_meta]
    if result == "unknown" and name:
        result = _detect_arch_from_path(name)
    return result


# ── 9. 打包形态检测（供 header_probe.py 下载前探针复用） ──────────────────────

_TE_MARKERS = (
    "cond_stage_model.",
    "text_encoders.",
    "conditioner.embedders.",
    "text_model.",
    "t5xxl",
    "qwen",
    "mistral",
)

_VAE_MARKERS = (
    "first_stage_model.",
    "vae.",
    "decoder.conv_in",
    "encoder.down",
)


def detect_packaging(keys: set[str]) -> str:
    """含 TE 且含 VAE key → 'checkpoint' (整合包); 否则 → 'split' (拆分/UNet-only)。"""
    if _is_wan_model(keys):
        return "split"
    has_te = any(any(m in k for m in _TE_MARKERS) for k in keys)
    has_vae = any(any(m in k for m in _VAE_MARKERS) for k in keys)
    return "checkpoint" if (has_te and has_vae) else "split"


# ── 10. 后端唯一架构兼容性判定与粗粒度细化（单一真相源，前后端及 Agent 共用） ──

_SDXL_FAMILY = frozenset({"sdxl", "pony", "illustrious", "noobai"})
FLUX2_SUBS = frozenset({"flux2_klein4b", "flux2_klein9b", "flux2_dev"})
WAN22_REFINABLE_SUBS = frozenset({
    "wan22_5b", "wan22_i2v", "wan22_t2v",
    "wan22_s2v", "wan22_animate", "wan22_camera", "wan22_vace",
})


def refine_coarse_arch(coarse: str, fine: str, category: str = "") -> str:
    """若粗粒度外部来源与更精确的子架构同属一族，优先采用子架构（共享 VAE 除外）。"""
    if not fine or fine == "unknown" or category == "vae":
        return coarse
    if coarse == "flux2" and fine in FLUX2_SUBS:
        return fine
    if coarse in ("wan", "wan22") and fine in WAN22_REFINABLE_SUBS:
        return fine
    return coarse


_TARGET_NORMALIZE: dict[str, str] = {
    "sdxl": "sdxl",
    "pony": "sdxl",
    "illustrious": "sdxl",
    "noobai": "sdxl",
    "noobai_vpred": "sdxl",
    "sd15": "sd15",
    "flux1": "flux",
    "flux1_schnell": "flux",
    "flux1_kontext": "flux",
    "flux": "flux",
    "chroma": "chroma",
    "flux2klein4b": "flux2_klein4b",
    "flux2klein4b_distilled": "flux2_klein4b",
    "flux2_klein4b": "flux2_klein4b",
    "flux2klein9b": "flux2_klein9b",
    "flux2klein9b_distilled": "flux2_klein9b",
    "flux2_klein9b": "flux2_klein9b",
    "flux2dev": "flux2_dev",
    "flux2_dev": "flux2_dev",
    "flux2": "flux2",
    "zimage": "zimage",
    "zimage_turbo": "zimage",
    "anima": "anima",
    "krea2": "krea2",
    "krea2_turbo": "krea2",
    "qwen_image21": "qwen_image21",
    "qwen_image21_turbo": "qwen_image21",
    "minimax_h3": "minimax_h3",
    "minimax_h3_ref": "minimax_h3",
    "minimax_h3_image": "minimax_h3_image",
    "wan22_i2v": "wan22_i2v",
    "wan22_t2v": "wan22_t2v",
    "wan22_5b": "wan22_5b",
    "ltx25": "ltx25",
    "ltx25_distilled": "ltx25",
}

# 声明式兼容矩阵（后端 check_arch_compatibility 与前端选项下发共用同一份配置）
_ARCH_COMPAT_MATRIX: dict[str, dict[str, Any]] = {
    "sdxl": {
        "compatible": sorted(_SDXL_FAMILY),
    },
    "flux2": {
        "compatible": ["flux2", *sorted(FLUX2_SUBS)],
    },
    "flux2_klein4b": {
        "compatible": ["flux2_klein4b"],
        "unknown": ["flux2"],
    },
    "flux2_klein9b": {
        "compatible": ["flux2_klein9b"],
        "unknown": ["flux2"],
    },
    "flux2_dev": {
        "compatible": ["flux2_dev"],
        "unknown": ["flux2"],
    },
    "wan22_5b": {
        "compatible": ["wan22_5b"],
    },
    "wan22_i2v": {
        "compatible": ["wan22_i2v"],
        "unknown": ["wan", "wan22"],
        "category_compatible": {
            "loras": ["wan", "wan22"],
        },
    },
    "wan22_t2v": {
        "compatible": ["wan22_t2v", "wan", "wan22"],
    },
    "ltx25": {
        "compatible": ["ltx25"],
        "category_compatible": {
            "loras": ["ltxv"],
        },
    },
}


def get_arch_compat_rules() -> dict[str, Any]:
    """返回可 JSON 序列化的架构兼容规则表，下发给前端确保三端 100% 同源。"""
    return {
        "target_normalize": dict(_TARGET_NORMALIZE),
        "compat_matrix": {
            k: {
                mk: (
                    {ck: list(cv) for ck, cv in mv.items()}
                    if isinstance(mv, dict)
                    else list(mv)
                )
                for mk, mv in v.items()
            }
            for k, v in _ARCH_COMPAT_MATRIX.items()
        },
    }


def normalize_target_arch(target_model_type: str) -> str:
    """将生成页 model_type（含变体名）映射为目标硬架构标识。"""
    key = (target_model_type or "").strip().lower()
    return _TARGET_NORMALIZE.get(key, key)


def is_known_target_arch(target_model_type: str) -> bool:
    """检查目标 model_type 是否在已声明的架构映射表中。"""
    key = (target_model_type or "").strip().lower()
    return bool(key) and key in _TARGET_NORMALIZE


def list_supported_model_types() -> list[str]:
    """返回所有受支持的 model_type 架构键（有序）。"""
    return sorted(_TARGET_NORMALIZE.keys())


def check_arch_compatibility(
    item_arch: str,
    target_model_type: str,
    *,
    category: str = "",
) -> str:
    """统一安全三态兼容判定，返回 'compatible' | 'unknown' | 'incompatible'。"""
    ia = (item_arch or "").strip().lower()
    target = normalize_target_arch(target_model_type)
    if not target or not ia or ia == "unknown":
        return "unknown"

    rule = _ARCH_COMPAT_MATRIX.get(target)
    if rule is None:
        return "compatible" if ia == target else "incompatible"

    cat = (category or "").strip().lower()
    cat_compat = (rule.get("category_compatible") or {}).get(cat)
    if cat_compat and ia in cat_compat:
        return "compatible"
    if ia in (rule.get("compatible") or ()):
        return "compatible"
    if ia in (rule.get("unknown") or ()):
        return "unknown"
    return "incompatible"
