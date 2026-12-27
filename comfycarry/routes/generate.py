"""
ComfyCarry — Generate 路由

输出图片查看复用现有端点:
  GET /api/comfyui/history?prompt_id=<id>  — 获取特定 prompt 的输出图片信息
  GET /api/comfyui/view                    — 图片文件代理

支持的 model_type:
  sdxl   — SDXL 基础 T2I + 可选 LoRA  (Phase 1)
  sd15   — Stable Diffusion 1.5 基础 T2I + 可选 LoRA
  (flux, zimage, ... — Phase 2+)
"""

from functools import partial
import json
import logging
import os
import re
import time

import requests
from flask import Blueprint, jsonify, request

from ..config import COMFYUI_DIR, COMFYUI_URL, get_comfyui_output_dir
from ..utils import api_err
from ..services.comfyui_bridge import get_bridge
from ..services.prompt_expander import get_expander
from ..services.generate_service import submit_generation
from ..services import generate_state_store
from ..services.video_thumb import probe_video_file
from ..services.workflow_builder import (
    build_sdxl_workflow,
    build_anima_workflow,
    build_krea2_workflow,
    build_qwen_image21_workflow,
    build_minimax_h3_image_workflow,
    build_zimage_workflow,
    build_flux1_workflow,
    build_chroma_workflow,
    build_flux2_workflow,
    build_wan22_workflow,
    build_minimax_h3_workflow,
    build_minimax_h3_ref_workflow,
    build_ltx25_workflow,
    build_preprocess_workflow,
    build_tag_workflow,
)

logger = logging.getLogger(__name__)

bp = Blueprint("generate", __name__)


# 与 sync 路由同契约: 回传 error_key + error_params, 前端按 `generate.err.<key>`
# 翻译; str(e) 异常透传放进 params.detail, 不翻译。
_err = partial(api_err, "generate")

_options_cache: dict | None = None
_options_cache_time: float = 0.0
_combo_cache: dict = {}


def _metadata_preview(row: dict | None) -> str | None:
    if not row or not row.get("preview_url"):
        return None
    return row["preview_url"]


def _generate_info(row: dict | None) -> dict:
    """把数据库规范字段适配为生成页现有的紧凑展示结构。"""
    if not row:
        return {}
    images = []
    for image in (row.get("images") or [])[:6]:
        meta = image.get("meta") or {}
        images.append({
            "url": image.get("url", ""),
            "type": image.get("type", "image"),
            "seed": meta.get("seed"),
            "steps": meta.get("steps"),
            "cfg": meta.get("cfg_scale"),
            "sampler": meta.get("sampler"),
            "model": meta.get("model"),
            "positive": meta.get("prompt", ""),
            "negative": meta.get("negative_prompt", ""),
        })
    return {
        "local_model_id": row.get("id"),
        "name": row.get("display_name") or row.get("filename", ""),
        "trainedWords": row.get("trigger_words") or [],
        "baseModel": row.get("base_model", ""),
        "civitai_id": row.get("source_model_id", ""),
        "versionId": row.get("source_version_id", ""),
        "versionName": row.get("source_version_name", ""),
        "sha256": row.get("sha256", ""),
        "images": images,
    }


def _classify_controlnet_models(names: list[str], cn_meta: dict[str, dict] | None = None) -> dict:
    import re
    result = {"pose": [], "canny": [], "depth": [], "lineart": [], "tile": [], "other": []}
    meta_map = cn_meta or {}
    for name in names:
        lower = name.lower()
        meta = meta_map.get(name) or {}
        # 优先使用文件头探测出的 is_union 标记，未探测时再兼容文件名中的 union/promax
        is_union = bool(meta.get("is_union")) or ("union" in lower or "promax" in lower)
        if is_union and not ("tile" in lower and meta.get("loader_type") == "model_patch"):
            result["pose"].append(name)
            result["canny"].append(name)
            result["depth"].append(name)
            result["lineart"].append(name)
            if meta.get("arch") == "sdxl" or "sdxl" in lower or "promax" in lower:
                result["tile"].append(name)
            continue
        matched = False
        if re.search(r"pose|openpose|dwpose", lower):
            result["pose"].append(name)
            matched = True
        if re.search(r"canny|edge|any-test-like", lower):
            result["canny"].append(name)
            matched = True
        if re.search(r"depth", lower):
            result["depth"].append(name)
            matched = True
        if re.search(r"line.?art|mistoline|any-test-like", lower):
            result["lineart"].append(name)
            matched = True
        if "tile" in lower or "jasper-flux-dev-upscaler" in lower:
            result["tile"].append(name)
            matched = True
        if not matched:
            result["other"].append(name)
    return result


def invalidate_options_cache() -> None:
    """
    立即失效下拉选项缓存 (两级: 汇总结果 + ComfyUI object_info 快照)。

    由下载引擎的完成回调调用 (见 routes/downloads.py) —— 文件落盘那一刻即失效,
    使得随后任意一次 /api/generate/options (无论是否带 refresh=1) 都能看到新文件。
    这是"下载完成后 CLIP/VAE 下拉立即出现新组件"的后端保证。
    """
    global _options_cache, _options_cache_time
    _options_cache = None
    _options_cache_time = 0.0
    _combo_cache.clear()


def _fetch_generate_options(*, force_refresh: bool = False) -> dict:
    global _options_cache, _options_cache_time
    if force_refresh:
        invalidate_options_cache()
    if _options_cache is not None and (time.monotonic() - _options_cache_time) < 10:
        return _options_cache

    # Disk is authoritative: models can arrive through Sync, Wizard, Jupyter,
    # or a mounted volume without an in-process download callback.
    try:
        from ..services.model_meta_store import reconcile_model_index
        reconcile_model_index(min_interval=0 if force_refresh else 10)
    except Exception:
        logger.exception("[generate] model index reconcile failed")

    # 走到这里 = 缓存已过期(或从未建立), 本次要真正重算。
    # _combo_cache 保存的是 ComfyUI /object_info 快照(含 checkpoints/unets/clips/vaes 文件列表),
    # 与 _options_cache 同周期清除, 作为"面板外途径放入文件"(Jupyter/SSH) 的兜底;
    # 面板内下载走 invalidate_options_cache() 在完成瞬间失效, 不依赖这个 TTL。
    _combo_cache.clear()

    DEFAULT_SAMPLERS = [
        "euler", "euler_ancestral", "heun", "dpm_2",
        "dpm_2_ancestral", "lms", "dpm_fast", "dpm_adaptive",
        "dpmpp_2s_ancestral", "dpmpp_sde", "dpmpp_sde_gpu",
        "dpmpp_2m", "dpmpp_2m_sde", "dpmpp_2m_sde_gpu",
        "dpmpp_3m_sde", "dpmpp_3m_sde_gpu", "ddpm", "lcm", "ddim",
        "uni_pc", "uni_pc_bh2",
    ]
    DEFAULT_SCHEDULERS = [
        "normal", "karras", "exponential", "sgm_uniform",
        "simple", "ddim_uniform", "beta",
    ]
    DEFAULT = {"samplers": DEFAULT_SAMPLERS, "schedulers": DEFAULT_SCHEDULERS,
               "checkpoints": [], "loras": [],
               "unets": [], "clips": [], "vaes": [],
               "checkpoint_previews": {}, "lora_previews": {}, "lora_triggers": {},
               "lora_trigger_meta": {},
               "lora_info": {}, "checkpoint_info": {},
               "checkpoint_archs": {}, "lora_archs": {},
               "unet_previews": {}, "clip_previews": {}, "vae_previews": {},
               "unet_archs": {}, "unet_info": {},
               "comfyui_dir": COMFYUI_DIR, "controlnet_models": {},
               "controlnet_archs": {}, "controlnet_meta": {},
               "seedvr2_models": [], "aurasr_installed": False,
               "ultralytics_bbox_models": [], "sam_models": [],
               "latent_upscale_models": []}

    def _get_combo_list(node_name: str, field: str) -> list:
        """获取节点的下拉选项（同节点缓存，避免重复 HTTP 请求）

        ComfyUI ≥0.28 将 combo 格式从 [[...options]] 改为
        ['COMBO', {'options': [...]}]，此处兼容两种。
        """
        if node_name not in _combo_cache:
            try:
                r = requests.get(f"{COMFYUI_URL}/object_info/{node_name}", timeout=10)
                r.raise_for_status()
                _combo_cache[node_name] = r.json()
            except Exception as e:
                logger.warning(f"[generate] 获取 {node_name} 失败: {e}")
                _combo_cache[node_name] = {}
        d = _combo_cache.get(node_name, {})
        raw = d.get(node_name, {}).get("input", {}).get("required", {}).get(field, [])
        if not raw:
            return []
        first = raw[0]
        if isinstance(first, list):
            return first
        if isinstance(first, str) and len(raw) > 1 and isinstance(raw[1], dict):
            return raw[1].get("options", [])
        return []

    samplers   = _get_combo_list("KSampler", "sampler_name")
    schedulers = _get_combo_list("KSampler", "scheduler")
    checkpoints = _get_combo_list("CheckpointLoaderSimple", "ckpt_name")
    loras       = _get_combo_list("LoraLoader", "lora_name")
    unets       = _get_combo_list("UNETLoader", "unet_name")
    clips       = _get_combo_list("CLIPLoader", "clip_name")
    vaes        = _get_combo_list("VAELoader", "vae_name")
    latent_upscale_models = _get_combo_list("LatentUpscaleModelLoader", "model_name")

    if not samplers:
        # ComfyUI 未运行，返回默认值但不缓存
        logger.warning("[generate] ComfyUI 未运行，返回内置默认选项")
        return DEFAULT

    from ..services.download_engine import get_active_download_paths, is_incomplete_download
    from ..services.model_meta_store import get_configured_roots_by_category, get_generation_metadata

    active_downloads = get_active_download_paths()
    roots_by_cat = get_configured_roots_by_category()

    def _filter_ready_models(names: list, categories: tuple[str, ...]) -> list[str]:
        if not isinstance(names, list):
            return []
        roots = [root for cat in categories for root in roots_by_cat.get(cat, ())]
        if not roots:
            return list(names)
        ready: list[str] = []
        for name in names:
            if not isinstance(name, str):
                continue
            saw_incomplete = False
            found_complete = False
            for root in roots:
                candidate = root / name
                if is_incomplete_download(candidate, active_paths=active_downloads):
                    saw_incomplete = True
                    continue
                if candidate.is_file():
                    found_complete = True
                    break
            if found_complete or not saw_incomplete:
                ready.append(name)
        return ready

    result = {
        "samplers":    samplers   if isinstance(samplers, list)    else DEFAULT_SAMPLERS,
        "schedulers":  schedulers if isinstance(schedulers, list)  else DEFAULT_SCHEDULERS,
        "checkpoints": _filter_ready_models(checkpoints, ("checkpoints",)),
        "loras":       _filter_ready_models(loras, ("loras",)),
        "unets":       _filter_ready_models(unets, ("diffusion_models", "unet")),
        "clips":       _filter_ready_models(clips, ("text_encoders", "clip")),
        "vaes":        _filter_ready_models(vaes, ("vae",)),
        "latent_upscale_models": _filter_ready_models(latent_upscale_models, ("latent_upscale_models",)),
    }

    ckpt_list = result["checkpoints"]
    lora_list = result["loras"]
    unet_list = result["unets"]
    clip_list = result["clips"]
    vae_list = result["vaes"]
    metadata = get_generation_metadata([
        "checkpoints", "loras", "diffusion_models", "unet", "text_encoders", "clip", "vae",
        "controlnet", "model_patches",
    ])

    def _rows(names: list[str], categories: str | tuple[str, ...]) -> dict[str, dict]:
        cat_list = (categories,) if isinstance(categories, str) else categories
        matched: dict[str, dict] = {}
        for name in names:
            for category in cat_list:
                row = metadata.get((category, name))
                if row is not None:
                    matched[name] = row
                    break
        return matched

    checkpoint_rows = _rows(ckpt_list, "checkpoints")
    lora_rows = _rows(lora_list, "loras")
    unet_rows = _rows(unet_list, ("diffusion_models", "unet"))
    clip_rows = _rows(clip_list, ("text_encoders", "clip"))
    vae_rows = _rows(vae_list, "vae")

    result["checkpoint_previews"] = {
        name: _metadata_preview(checkpoint_rows.get(name)) for name in ckpt_list
    }
    result["lora_previews"] = {
        name: _metadata_preview(lora_rows.get(name)) for name in lora_list
    }
    result["lora_triggers"] = {
        name: ", ".join(row.get("trigger_words") or [])
        for name, row in lora_rows.items()
        if row.get("trigger_words")
    }
    result["lora_trigger_meta"] = {
        name: {
            "words": words,
            "sources": [
                src for src, items in (row.get("trigger_sources") or {}).items()
                if items
            ],
        }
        for name, row in lora_rows.items()
        if (words := row.get("trigger_words") or [])
    }
    result["lora_info"] = {
        name: _generate_info(row) for name, row in lora_rows.items()
    }
    result["checkpoint_info"] = {
        name: _generate_info(row) for name, row in checkpoint_rows.items()
    }
    result["checkpoint_archs"] = {
        name: row.get("architecture", "unknown")
        for name, row in checkpoint_rows.items()
    }
    result["lora_archs"] = {
        name: row.get("architecture", "unknown")
        for name, row in lora_rows.items()
    }
    result["comfyui_dir"] = COMFYUI_DIR

    result["unet_previews"] = {
        name: _metadata_preview(unet_rows.get(name)) for name in unet_list
    }
    result["clip_previews"] = {
        name: _metadata_preview(clip_rows.get(name)) for name in clip_list
    }
    result["vae_previews"] = {
        name: _metadata_preview(vae_rows.get(name)) for name in vae_list
    }
    result["unet_archs"] = {
        name: row.get("architecture", "unknown")
        for name, row in unet_rows.items()
    }
    result["unet_info"] = {
        name: _generate_info(row) for name, row in unet_rows.items()
    }

    cn_loader_list = _filter_ready_models(
        _get_combo_list("ControlNetLoader", "control_net_name"), ("controlnet",),
    )
    mp_raw_list = _filter_ready_models(
        _get_combo_list("ModelPatchLoader", "name"), ("model_patches",),
    )
    mp_loader_list = []
    for name in mp_raw_list:
        row = metadata.get(("model_patches", name)) or {}
        if row.get("cn_loader_type") == "model_patch":
            mp_loader_list.append(name)
        elif not row.get("cn_loader_type") and ("controlnet" in name.lower() or "lllite" in name.lower()):
            mp_loader_list.append(name)

    cn_archs: dict[str, str] = {}
    cn_meta: dict[str, dict] = {}
    for name in cn_loader_list:
        row = metadata.get(("controlnet", name)) or {}
        arch = row.get("architecture") or "unknown"
        cn_archs[name] = arch
        cn_meta[name] = {
            "arch": arch,
            "loader_type": row.get("cn_loader_type") or "controlnet",
            "is_union": bool(row.get("cn_is_union")),
        }
    for name in mp_loader_list:
        row = metadata.get(("model_patches", name)) or {}
        arch = row.get("architecture") or "unknown"
        cn_archs[name] = arch
        cn_meta[name] = {
            "arch": arch,
            "loader_type": row.get("cn_loader_type") or "model_patch",
            "is_union": bool(row.get("cn_is_union")),
        }
    cn_list = cn_loader_list + mp_loader_list
    result["controlnet_models"] = _classify_controlnet_models(cn_list, cn_meta)
    result["controlnet_archs"] = cn_archs
    result["controlnet_meta"] = cn_meta

    # ComfyUI 的 combo 列表返回节点已知的全部变体（含未下载的 GGUF 等），
    # 此处直接扫描 models/SEEDVR2/ 仅返回磁盘上存在的 .safetensors 文件。
    seedvr2_dir = os.path.join(COMFYUI_DIR, "models", "SEEDVR2")
    svr_models: list[str] = []
    if os.path.isdir(seedvr2_dir):
        for fn in sorted(os.listdir(seedvr2_dir)):
            if fn.endswith(".safetensors") and fn != "ema_vae_fp16.safetensors":
                if not is_incomplete_download(os.path.join(seedvr2_dir, fn), active_paths=active_downloads):
                    svr_models.append(fn)
    result["seedvr2_models"] = svr_models

    # ── AuraSR 是否已装 (照 seedvr2_models 成例扫磁盘; 它是固定两文件, 故报布尔)
    # 放大面板据此禁用未安装那一侧的引擎切换。
    aura_dir = os.path.join(COMFYUI_DIR, "models", "Aura-SR")
    aura_model = os.path.join(aura_dir, "model.safetensors")
    aura_config = os.path.join(aura_dir, "config.json")
    result["aurasr_installed"] = (
        os.path.isfile(aura_model)
        and os.path.isfile(aura_config)
        and not is_incomplete_download(aura_model, active_paths=active_downloads)
        and not is_incomplete_download(aura_config, active_paths=active_downloads)
    )

    bbox_dir = os.path.join(COMFYUI_DIR, "models", "ultralytics", "bbox")
    bbox_models: list[str] = []
    if os.path.isdir(bbox_dir):
        for fn in sorted(os.listdir(bbox_dir)):
            if fn.endswith(".pt"):
                if not is_incomplete_download(os.path.join(bbox_dir, fn), active_paths=active_downloads):
                    bbox_models.append(fn)
    result["ultralytics_bbox_models"] = bbox_models

    sams_dir = os.path.join(COMFYUI_DIR, "models", "sams")
    sam_models: list[str] = []
    if os.path.isdir(sams_dir):
        for fn in sorted(os.listdir(sams_dir)):
            if fn.endswith((".pth", ".pt", ".safetensors")):
                if not is_incomplete_download(os.path.join(sams_dir, fn), active_paths=active_downloads):
                    sam_models.append(fn)
    result["sam_models"] = sam_models

    from ..services.arch_detect import get_arch_compat_rules
    result["arch_compat_rules"] = get_arch_compat_rules()

    _options_cache = result
    _options_cache_time = time.monotonic()
    return result


_ARCH_EXTRA_SCHEDULERS: dict[str, tuple[str, ...]] = {
    "qwen_image21": ("qwen_image21_turbo",),
    "qwen_image21_turbo": ("qwen_image21_turbo",),
    "flux2": ("flux2", "flux2_turbo"),
    "flux2dev": ("flux2", "flux2_turbo"),
    "flux2klein4b": ("flux2",),
    "flux2klein4b_distilled": ("flux2",),
    "flux2klein9b": ("flux2",),
    "flux2klein9b_distilled": ("flux2",),
    "ltx25": ("ltxv", "ltx25_distilled"),
    "ltx25_distilled": ("ltxv", "ltx25_distilled"),
}


def _filter_options_by_model_type(options: dict, model_type: str) -> dict:
    """用后端唯一的 check_arch_compatibility 过滤生图选项，保留 compatible 在前、unknown 在后，排除 incompatible。"""
    from ..services.arch_detect import check_arch_compatibility

    mt = model_type.strip()
    if not mt:
        return options

    def _filter_list(names: list, arch_map: dict, category: str) -> tuple[list[str], list[str]]:
        compat: list[str] = []
        unk: list[str] = []
        for n in names:
            state = check_arch_compatibility(arch_map.get(n, "unknown"), mt, category=category)
            if state == "compatible":
                compat.append(n)
            elif state == "unknown":
                unk.append(n)
        return compat + unk, unk

    filtered = dict(options)
    extra_scheds = _ARCH_EXTRA_SCHEDULERS.get(mt.lower())
    if extra_scheds:
        base_scheds = list(options.get("schedulers") or [])
        filtered["schedulers"] = list(dict.fromkeys([*extra_scheds, *base_scheds]))
    ckpts, unk_ckpts = _filter_list(options.get("checkpoints") or [], options.get("checkpoint_archs") or {}, "checkpoints")
    unets, unk_unets = _filter_list(options.get("unets") or [], options.get("unet_archs") or {}, "diffusion_models")
    loras, unk_loras = _filter_list(options.get("loras") or [], options.get("lora_archs") or {}, "loras")

    cn_archs = options.get("controlnet_archs") or {}
    cn_models_raw = options.get("controlnet_models") or {}
    cn_models_filtered: dict[str, list[str]] = {}
    unk_cns: set[str] = set()
    for mode, names in cn_models_raw.items():
        if not isinstance(names, list):
            continue
        kept, unk = _filter_list(names, cn_archs, "controlnet")
        cn_models_filtered[mode] = kept
        unk_cns.update(unk)

    filtered["filtered_model_type"] = mt
    filtered["checkpoints"] = ckpts
    filtered["unets"] = unets
    filtered["loras"] = loras
    filtered["controlnet_models"] = cn_models_filtered
    if unk_ckpts:
        filtered["unknown_checkpoints"] = unk_ckpts
    if unk_unets:
        filtered["unknown_unets"] = unk_unets
    if unk_loras:
        filtered["unknown_loras"] = unk_loras
    if unk_cns:
        filtered["unknown_controlnets"] = sorted(unk_cns)
    return filtered


@bp.route("/api/generate/options")
def api_generate_options():
    model_type = (request.args.get("model_type") or "").strip()
    if model_type:
        from ..services.arch_detect import is_known_target_arch, list_supported_model_types
        if not is_known_target_arch(model_type):
            return _err(
                "invalid_model_type",
                400,
                model_type=model_type,
                _extra={"supported_model_types": list_supported_model_types()},
            )
    opts = _fetch_generate_options(force_refresh=request.args.get("refresh") == "1")
    if model_type:
        opts = _filter_options_by_model_type(opts, model_type)
    return jsonify(opts)


@bp.route("/api/generate/state")
def api_generate_state_get():
    """工作区状态 (唯一真相源)。

    首次使用返回 state=null 而非 404 —— 前端据此区分「空」与「请求失败」,
    失败时不得开启自动保存 (否则会用默认值覆盖服务端)。
    """
    return jsonify({"state": generate_state_store.load_state()})


@bp.route("/api/generate/model-hashes")
def api_generate_model_hashes():
    """配置引用模型文件的 SHA256 指纹表 (只读)。

    键 "<category>/<relative_path>", 值为大写十六进制。空表返回 {}。
    """
    from ..services import model_hash_store
    return jsonify({"hashes": model_hash_store.load_hashes()})


@bp.route("/api/generate/import-check", methods=["POST"])
def api_generate_import_check():
    from ..services import model_hash_store
    return jsonify({
        "hashes": model_hash_store.load_hashes(),
        "pending": generate_state_store.consume_import_check(),
    })


@bp.route("/api/generate/state", methods=["PATCH"])
def api_generate_state_patch():
    """按架构合并保存生成设置。"""
    payload = request.get_json(silent=True)
    stored, err = generate_state_store.save_state(payload)
    if err:
        key, params = err
        return _err(key, 400, _extra={"state": None}, **params)
    return jsonify({"ok": True, "updated_at": stored["updated_at"]})


ALLOWED_IMAGE_TYPES = {"image/png", "image/jpeg", "image/webp", "image/bmp"}
MAX_IMAGE_SIZE = 20 * 1024 * 1024

_UPLOAD_MEDIA_TYPES = {
    "image": (
        ALLOWED_IMAGE_TYPES,
        {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/bmp": ".bmp"},
        MAX_IMAGE_SIZE,
    ),
    "video": (
        {"video/mp4", "video/webm", "video/quicktime"},
        {"video/mp4": ".mp4", "video/webm": ".webm", "video/quicktime": ".mov"},
        50 * 1024 * 1024,
    ),
    "audio": (
        {"audio/mpeg", "audio/wav", "audio/flac", "audio/ogg", "audio/mp4", "audio/aac"},
        {"audio/mpeg": ".mp3", "audio/wav": ".wav", "audio/flac": ".flac",
         "audio/ogg": ".ogg", "audio/mp4": ".m4a", "audio/aac": ".aac"},
        15 * 1024 * 1024,
    ),
}


@bp.route("/api/generate/upload-image", methods=["POST"])
def api_generate_upload_image():
    """
    上传媒体文件到 ComfyUI input/ 目录。

    支持三类媒体 (供 MiniMax H3 Ref2VA 参考条目 / ControlNet / Img2Img 使用):
        image — png/jpeg/webp/bmp, 最大 20MB
        video — mp4/webm/mov, 最大 50MB
        audio — mp3/wav/flac/ogg/m4a/aac, 最大 15MB

    Form data:
        file      — 媒体文件
        type      — 用途标识 (可选: "pose" / "canny" / "depth" / "i2i" / "ref")
        subfolder — 可选子目录名 (如 "openpose"), 保存到 input/{subfolder}/

    返回: {"filename": "openpose/pose_abc123.png"}  (相对于 input/ 的路径)
    """
    if "file" not in request.files:
        return _err("no_file_uploaded")

    file = request.files["file"]
    if not file or not file.filename:
        return _err("invalid_file")

    content_type = file.content_type or ""
    media_type = None
    allowed = set()
    ext_map: dict = {}
    max_size = 0
    for mt, (allow, exts, msize) in _UPLOAD_MEDIA_TYPES.items():
        if content_type in allow:
            media_type, allowed, ext_map, max_size = mt, allow, exts, msize
            break
    if media_type is None:
        if content_type.startswith("image/"):
            return _err("unsupported_image_format", content_type=content_type)
        return _err("unsupported_media_format", content_type=content_type)

    file.seek(0, 2)
    size = file.tell()
    file.seek(0)
    limit_mb = max_size // (1024 * 1024)
    if size > max_size:
        return _err("file_too_large", size_mb=size // 1024 // 1024, limit_mb=limit_mb)

    import uuid
    usage = request.form.get("type", "ref")
    ext_fallback = {"image": ".png", "video": ".mp4", "audio": ".mp3"}.get(media_type, ".png")
    ext = ext_map.get(content_type, ext_fallback)
    safe_name = f"comfycarry_{usage}_{uuid.uuid4().hex[:8]}{ext}"

    input_dir = os.path.join(COMFYUI_DIR, "input")

    subfolder = request.form.get("subfolder", "").strip()
    if subfolder:
        safe_sub = os.path.basename(subfolder)  # 防止路径遍历
        save_dir = os.path.join(input_dir, safe_sub)
    else:
        save_dir = input_dir
    os.makedirs(save_dir, exist_ok=True)
    dest = os.path.join(save_dir, safe_name)

    file.save(dest)

    rel_name = f"{safe_sub}/{safe_name}" if subfolder else safe_name
    logger.info(f"[generate] 媒体已上传: {rel_name} ({size} bytes, {media_type})")

    result = {"filename": rel_name}

    if media_type == "image":
        try:
            from PIL import Image as PILImage
            with PILImage.open(dest) as img:
                result["width"], result["height"] = img.size
        except Exception:
            pass

    return jsonify(result)


IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}
VIDEO_EXTENSIONS = {".mp4", ".webm", ".mov"}
AUDIO_EXTENSIONS = {".mp3", ".wav", ".flac", ".ogg", ".m4a", ".aac"}


@bp.route("/api/generate/copy-output-image", methods=["POST"])
def api_generate_copy_output_image():
    import shutil
    import uuid
    from pathlib import Path
    from PIL import Image, UnidentifiedImageError

    data = request.get_json(silent=True) or {}
    if not isinstance(data, dict):
        return _err("invalid_file")
    filename = data.get("filename", "")
    subfolder = data.get("subfolder", "")
    img_type = data.get("type", "output")
    if not isinstance(filename, str) or not isinstance(subfolder, str) or img_type not in ("output", "temp"):
        return _err("invalid_file")
    root = get_comfyui_output_dir() if img_type == "output" else (Path(COMFYUI_DIR) / img_type).resolve()
    source = (root / subfolder / filename).resolve()
    if not source.is_relative_to(root):
        return _err("invalid_file")
    if not source.is_file():
        return _err("file_not_found", 404, name=filename)
    ext = source.suffix.lower()
    width = None
    height = None
    if ext in VIDEO_EXTENSIONS:
        info = probe_video_file(source)
        if not info or not info.get("video_codec"):
            return _err("invalid_file")
        width = info.get("width")
        height = info.get("height")
        extension = ext
    elif ext in AUDIO_EXTENSIONS:
        if source.stat().st_size <= 0:
            return _err("invalid_file")
        extension = ext
    else:
        try:
            with Image.open(source) as image:
                if image.format not in ("PNG", "JPEG", "WEBP", "BMP") or getattr(image, "is_animated", False):
                    return _err("invalid_file")
                width, height = image.size
                extension = {"PNG": ".png", "JPEG": ".jpg", "WEBP": ".webp", "BMP": ".bmp"}[image.format]
        except (UnidentifiedImageError, OSError):
            return _err("invalid_file")
    target = Path(COMFYUI_DIR) / "input" / f"comfycarry_input_{uuid.uuid4().hex}{extension}"
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)
    return jsonify({
        "filename": target.name,
        **({"width": width, "height": height} if width and height else {}),
    })


@bp.route("/api/generate/preprocess", methods=["POST"])
def api_generate_preprocess():
    """
    上传源图片/视频（或指定 input/ 已有文件）并提交 ControlNet 预处理工作流。

    Form data:
        file       — 源图片文件 (png/jpeg/webp/bmp, 最大 20MB)。与 input_name 二选一
        input_name — input/ 中已有文件的文件名。与 file 二选一
        type       — 预处理类型: "pose" | "canny" | "depth"
        params     — JSON 字符串，预处理器参数 (可选)

    返回: {"prompt_id": "...", "output_filename": "preprocess_pose_xxx.png"}
    """
    from pathlib import Path
    import uuid as _uuid
    import json as _json

    pp_type = request.form.get("type", "").strip()
    if pp_type not in ("pose", "canny", "depth", "lineart"):
        return _err("unsupported_preprocess_type", pp_type=pp_type)

    input_dir = os.path.join(COMFYUI_DIR, "input")
    os.makedirs(input_dir, exist_ok=True)
    uid = _uuid.uuid4().hex[:8]

    input_name = request.form.get("input_name", "").strip()
    if input_name:
        src_path = os.path.realpath(os.path.join(input_dir, input_name))
        if not src_path.startswith(os.path.realpath(input_dir) + os.sep):
            return _err("invalid_file")
        if not os.path.isfile(src_path):
            return _err("file_not_found", 404, name=input_name)
        src_name = input_name
        local_src = src_path
    elif "file" in request.files:
        file = request.files["file"]
        if not file or not file.filename:
            return _err("invalid_file")

        content_type = file.content_type or ""
        media = next((spec for kind, spec in _UPLOAD_MEDIA_TYPES.items()
                      if kind in ("image", "video") and content_type in spec[0]), None)
        if media is None:
            return _err("unsupported_image_format", content_type=content_type)

        file.seek(0, 2)
        size = file.tell()
        file.seek(0)
        if size > media[2]:
            return _err("file_too_large", size_mb=size // 1024 // 1024, limit_mb=media[2] // 1024 // 1024)

        ext = media[1][content_type]
        src_name = f"comfycarry_src_{pp_type}_{uid}{ext}"
        dest = os.path.join(input_dir, src_name)
        file.save(dest)
        local_src = dest
    else:
        return _err("no_image_or_input")

    extra_params = {}
    params_str = request.form.get("params", "")
    if params_str:
        try:
            parsed = _json.loads(params_str)
            if isinstance(parsed, dict):
                extra_params = parsed
        except _json.JSONDecodeError:
            pass

    _SUBFOLDER_MAP = {"pose": "openpose", "canny": "canny", "depth": "depth"}
    subfolder = _SUBFOLDER_MAP.get(pp_type, pp_type)
    output_dir = os.path.join(input_dir, subfolder)
    os.makedirs(output_dir, exist_ok=True)
    output_name = f"preprocess_{pp_type}_{uid}"
    video = os.path.splitext(src_name)[1].lower() in VIDEO_EXTENSIONS
    video_size = None
    if video:
        vinfo = probe_video_file(Path(local_src))
        vw = vinfo.get("width") if vinfo else None
        vh = vinfo.get("height") if vinfo else None
        if isinstance(vw, int) and isinstance(vh, int) and vw > 0 and vh > 0:
            try:
                res_int = int(extra_params.get("resolution", 1024))
            except (TypeError, ValueError):
                res_int = 1024
            eff_res = res_int if res_int >= 64 else 512
            scale = eff_res / min(vw, vh)
            if round(vw * scale) % 2 != 0 or round(vh * scale) % 2 != 0:
                video_size = (
                    max(2, round(vw * scale / 2) * 2),
                    max(2, round(vh * scale / 2) * 2),
                )

    try:
        prompt = build_preprocess_workflow({
            **extra_params,
            "image": src_name,
            "type": pp_type,
            "video": video,
            **({"video_size": video_size} if video_size else {}),
            "save_prefix": output_name,
            "input_dir": output_dir,
        })
    except Exception as e:
        logger.exception("[generate] 构建预处理工作流失败")
        return _err("workflow_build_failed", 500, detail=str(e))

    try:
        bridge = get_bridge()
        payload = {"prompt": prompt, "client_id": bridge.client_id}
        resp = requests.post(f"{COMFYUI_URL}/prompt", json=payload, timeout=30)
        resp.raise_for_status()
        result = resp.json()
    except requests.exceptions.ConnectionError:
        return _err("comfyui_offline", 503)
    except Exception as e:
        logger.exception("[generate] 提交预处理工作流失败")
        return _err("submit_failed", 500, detail=str(e))

    prompt_id = result.get("prompt_id", "")
    bridge.register_task_kind(prompt_id, "preprocess")
    output_filename = f"{output_name}.mp4" if video else f"{output_name}.png"
    output_relpath = f"{subfolder}/{output_filename}"
    if video:
        bridge.register_preprocess_output(prompt_id, output_relpath)
    logger.info(f"[generate] 预处理提交 prompt_id={prompt_id} type={pp_type} output={output_relpath}")

    return jsonify({
        "prompt_id": prompt_id,
        "output_filename": output_relpath,
    })

@bp.route("/api/generate/input-images")
def api_generate_input_images():
    subfolder = request.args.get("subfolder", "").strip()
    input_dir = os.path.join(COMFYUI_DIR, "input")
    if subfolder:
        # 安全校验：不允许路径遍历
        safe_sub = os.path.basename(subfolder)
        scan_dir = os.path.join(input_dir, safe_sub)
    else:
        scan_dir = input_dir
    if not os.path.isdir(scan_dir):
        return jsonify({"images": []})
    images = []
    extensions = VIDEO_EXTENSIONS if request.args.get("media_type") == "video" else IMAGE_EXTENSIONS
    for f in sorted(os.listdir(scan_dir)):
        ext = os.path.splitext(f)[1].lower()
        if ext not in extensions:
            continue
        fpath = os.path.join(scan_dir, f)
        if not os.path.isfile(fpath):
            continue
        rel_name = f"{safe_sub}/{f}" if subfolder else f
        images.append({"name": rel_name, "size": os.path.getsize(fpath)})
    return jsonify({"images": images})


def _resolve_media_root(dir_name: str):
    from pathlib import Path
    if dir_name == "output":
        return get_comfyui_output_dir()
    if dir_name == "input":
        return (Path(COMFYUI_DIR) / "input").resolve()
    if dir_name == "temp":
        return (Path(COMFYUI_DIR) / "temp").resolve()
    if dir_name == "attachment":
        from ..config import get_agent_attachments_dir
        return get_agent_attachments_dir()
    return None


@bp.route("/api/generate/media")
def api_generate_media_list():
    from ..services.media_metadata import list_media_files

    dir_name = (request.args.get("dir") or "output").strip().lower()
    if dir_name not in ("output", "input"):
        return _err("invalid_param", 400, detail=f"Invalid dir: {dir_name} (expected 'output' or 'input')")
    root = _resolve_media_root(dir_name)
    subfolder = (request.args.get("subfolder") or "").strip()
    media_type = (request.args.get("media_type") or "all").strip().lower()
    if media_type not in ("all", "image", "video"):
        return _err("invalid_param", 400, detail=f"Invalid media_type: {media_type} (expected 'all', 'image', or 'video')")
    query = (request.args.get("q") or "").strip()
    try:
        limit = int(request.args.get("limit", 30))
        offset = int(request.args.get("offset", 0))
    except (TypeError, ValueError):
        return _err("invalid_param", 400)

    try:
        data = list_media_files(
            root,
            dir_name=dir_name,
            subfolder=subfolder,
            media_type=media_type,
            query=query,
            limit=limit,
            offset=offset,
        )
    except ValueError:
        return _err("invalid_file", 400)
    return jsonify(data)


@bp.route("/api/generate/media/metadata")
def api_generate_media_metadata():
    from ..services.media_metadata import extract_image_metadata, resolve_safe_path

    source_type = (request.args.get("type") or "output").strip().lower()
    if source_type not in ("output", "input", "temp", "attachment"):
        return _err("invalid_param", 400, detail=f"Invalid type: {source_type} (expected output|input|temp|attachment)")
    filename = (request.args.get("filename") or "").strip()
    subfolder = (request.args.get("subfolder") or "").strip()
    if not filename:
        return _err("missing_param", 400, param="filename")
    rel_path = f"{subfolder.strip('/')}/{filename}" if subfolder and "/" not in filename else filename
    root = _resolve_media_root(source_type)
    if source_type == "attachment":
        from ..services.agent_storage import resolve_attachment_file

        target = resolve_attachment_file(rel_path)
    else:
        target = resolve_safe_path(root, rel_path)
    if target is None or target == root.resolve():
        return _err("invalid_file", 400)
    if not target.is_file():
        return _err("file_not_found", 404, name=rel_path)

    include_workflow = (request.args.get("include_workflow") or "").strip().lower() in ("1", "true", "yes")
    try:
        meta = extract_image_metadata(
            target,
            source_type=source_type,
            rel_path=target.relative_to(root.resolve()).as_posix(),
            include_workflow=include_workflow,
        )
    except ValueError as exc:
        return _err("invalid_param", 400, detail=str(exc))
    return jsonify(meta)


@bp.route("/api/generate/media/batch-delete", methods=["POST"])
def api_generate_media_batch_delete():
    from ..services.media_metadata import delete_media_files

    body = request.get_json(silent=True) or {}
    if not isinstance(body, dict):
        return _err("invalid_param", 400)
    dir_name = str(body.get("dir") or "output").strip().lower()
    if dir_name not in ("output", "input"):
        return _err("invalid_param", 400, detail=f"Invalid dir: {dir_name} (expected 'output' or 'input')")
    paths = body.get("paths")
    if not isinstance(paths, list) or len(paths) == 0:
        return _err("invalid_param", 400, detail="paths must be a non-empty list of relative file paths")
    if len(paths) > 100:
        return _err("invalid_param", 400, detail="At most 100 files can be deleted per request")

    root = _resolve_media_root(dir_name)
    res = delete_media_files(root, paths)
    return jsonify({"ok": len(res["errors"]) == 0, "dir": dir_name, **res})


@bp.route("/api/generate/input-image-preview")
def api_generate_input_image_preview():
    from flask import send_from_directory
    name = request.args.get("name", "")
    if not name:
        return _err("missing_param", 400, param="name")
    if ".." in name:
        return _err("invalid_file", 400)
    input_dir = os.path.join(COMFYUI_DIR, "input")
    fpath = os.path.join(input_dir, name)
    real_input = os.path.realpath(input_dir)
    real_fpath = os.path.realpath(fpath)
    if not real_fpath.startswith(real_input + os.sep):
        return _err("invalid_file", 403)
    if not os.path.isfile(fpath):
        return _err("file_not_found", 404, name=name)
    sub_dir = os.path.dirname(name)
    base_name = os.path.basename(name)
    serve_dir = os.path.join(input_dir, sub_dir) if sub_dir else input_dir
    return send_from_directory(serve_dir, base_name)


_BUILDERS = {
    "sdxl": build_sdxl_workflow,
    # SD 1.5 与 SDXL 共用传统 CheckpointLoaderSimple 工作流，参数校验在
    # generate_service 中与 sdxl 共用；保留独立 model_type 便于前端默认值与模型筛选。
    "sd15": build_sdxl_workflow,
    "anima": build_anima_workflow,    # 分离式架构: UNet + 单 CLIP + VAE
    "krea2": build_krea2_workflow,    # 分离式架构: UNet + 单 CLIP + VAE
    "qwen_image21": build_qwen_image21_workflow,
    "qwen_image21_turbo": lambda params: build_qwen_image21_workflow(params, turbo=True),
    "minimax_h3_image": build_minimax_h3_image_workflow,
    "zimage": build_zimage_workflow,  # 分离式架构: UNet + 单 CLIP (lumina2) + VAE + ModelSamplingAuraFlow
    "flux1": build_flux1_workflow,    # 分离式架构: UNet + 双 CLIP (flux) + VAE
    "chroma": build_chroma_workflow,  # 分离式架构: UNet + 单 CLIP (chroma) + VAE
    "flux2": build_flux2_workflow,    # Flux2 (klein/dev) 独立采样 builder (SamplerCustomAdvanced + Flux2Scheduler)
    # Wan 2.2 视频三 variant (均走 build_wan22_workflow, variant 由 model_type 推导)
    "wan22_i2v": lambda params: build_wan22_workflow(params, "i2v"),
    "wan22_t2v": lambda params: build_wan22_workflow(params, "t2v"),
    "wan22_5b": lambda params: build_wan22_workflow(params, "5b"),
    # MiniMax H3 (FL2VA) 视频 — t2v/i2v 由 params["mode"] 决定 (缺省 i2v)
    "minimax_h3": lambda params: build_minimax_h3_workflow(params, params.get("mode") or "i2v"),
    # MiniMax H3 Ref2VA 参考生成 — refs 承载参考条目 (图/视频/音频)
    "minimax_h3_ref": build_minimax_h3_ref_workflow,
    # LTX-2.5 音视频生成 — t2v/i2v 由 params["mode"] 决定, fast 区分 Distilled 与 Dev
    "ltx25": lambda params: build_ltx25_workflow(params, params.get("mode") or "i2v"),
    "ltx25_distilled": lambda params: build_ltx25_workflow({**params, "fast": True}, params.get("mode") or "i2v"),
}

# 分离式三件套架构集合 (UNet + Text Encoder + VAE), 校验逻辑共用
# flux2 走独立 builder 但校验规则与 split 架构同 (unet/clip/vae 三字段)
_SPLIT_ARCHS = (
    "anima", "krea2", "zimage", "flux1", "chroma", "flux2",
    "qwen_image21", "qwen_image21_turbo", "minimax_h3_image",
)

# 需要 dual CLIP (clip + clip2) 的架构集合 — 在 _SPLIT_ARCHS 分支内额外校验 clip2
_DUAL_CLIP_ARCHS = ("flux1",)

# Wan 2.2 视频架构集合 — 独立校验分支, 不并入 _SPLIT_ARCHS (后者写死单 unet 必填)。
# 三 model_type 均走 build_wan22_workflow, variant 由 model_type 推导。
# 14B (i2v/t2v) 双权重 high/low 必填且互异; 5B 单权重 unet 必填。
# MiniMax H3 (minimax_h3) 走独立校验子分支 (build_minimax_h3_workflow);
# minimax_h3_ref (Ref2VA) 与 minimax_h3 共用通用校验 + 独立 refs 校验。
_VIDEO_ARCHS = ("wan22_i2v", "wan22_t2v", "wan22_5b", "minimax_h3", "minimax_h3_ref", "ltx25", "ltx25_distilled")


@bp.route("/api/generate/submit", methods=["POST"])
def api_generate_submit():
    """
    提交生成请求。

    请求体 (JSON):
        model_type      (str)   — 工作流类型，目前支持 "sdxl" / "sd15"
        checkpoint      (str)   — Checkpoint 文件名
        positive_prompt (str)   — 正向提示词 (必填)
        negative_prompt (str)   — 负向提示词，可为空
        width           (int)   — 宽度 (默认 1024)
        height          (int)   — 高度 (默认 1024)
        batch_size      (int)   — 批量数量 1~16 (默认 1)
        seed            (int)   — 种子，-1 = 随机 (默认 -1)
        steps           (int)   — 步数 (默认 20)
        cfg             (float) — CFG scale (默认 7.0)
        sampler         (str)   — 采样器 (默认 "euler")
        scheduler       (str)   — 调度器 (默认 "normal")
        save_prefix     (str)   — 文件名前缀 (默认 "ComfyCarry")
        loras           (list)  — LoRA 列表: [{name: str, strength: float}, ...]
                                  （也向后兼容旧格式: lora_name + lora_strength）

    响应 (JSON):
        { "prompt_id": "...", "status": "queued" }
    或错误:
        { "error": "..." }
    """
    # 硬闸: 后台 session 运行时拒绝新提交 (服务端保证, 防 GET 返回前窗口期/
    # SSE 断线/前端 bug 让用户点出一次提交)。worker 不走这里 (直接调
    # submit_generation), 故不会自杀。
    from ..services.background_run import is_running
    if is_running():
        return _err("background_running", 409)

    data = request.get_json(silent=True) or {}
    body, status = submit_generation(data)
    return jsonify(body), status


# 四个接口统一返回状态对象 (无 images 字段), 字段名一字不差:
#   {state, iteration, max_iterations, started_at, stop_reason}

@bp.route("/api/generate/background/start", methods=["POST"])
def api_generate_background_start():
    """{payload, policy} → 状态对象; 队列非空 / 已在运行 → 409"""
    from ..services.background_run import start_session, is_queue_busy
    body = request.get_json(silent=True) or {}
    payload = body.get("payload")
    policy = body.get("policy") or {}
    if not isinstance(payload, dict):
        return _err("missing_payload")
    if is_queue_busy():
        return _err("queue_busy", 409)
    try:
        start_session(payload, policy)
    except RuntimeError:
        return _err("background_already_running", 409)
    from ..services.background_run import snapshot_status
    return jsonify(snapshot_status())


@bp.route("/api/generate/background/stop", methods=["POST"])
def api_generate_background_stop():
    """停止 + interrupt + 清残留队列 → 状态对象。幂等"""
    from ..services.background_run import stop_session, snapshot_status
    stopped_comfyui = stop_session()
    return jsonify({**snapshot_status(), "stopped_comfyui": stopped_comfyui})


@bp.route("/api/generate/background", methods=["GET"])
def api_generate_background_status():
    """状态对象"""
    from ..services.background_run import snapshot_status
    return jsonify(snapshot_status())


@bp.route("/api/generate/background/dismiss", methods=["POST"])
def api_generate_background_dismiss():
    """清除 stop_reason → 状态对象。幂等"""
    from ..services.background_run import dismiss_stop_reason
    dismiss_stop_reason()
    from ..services.background_run import snapshot_status
    return jsonify(snapshot_status())


@bp.route("/api/generate/tagger-models", methods=["GET"])
def api_generate_tagger_models():
    models_dir = os.path.join(COMFYUI_DIR, "custom_nodes", "ComfyUI-WD14-Tagger", "models")
    if not os.path.isdir(models_dir):
        return jsonify({"models": []})

    installed = []
    for f in os.listdir(models_dir):
        if not f.endswith(".onnx"):
            continue
        base = os.path.splitext(f)[0]
        csv_path = os.path.join(models_dir, base + ".csv")
        if os.path.exists(csv_path):
            installed.append(base)

    installed.sort()
    return jsonify({"models": installed})


@bp.route("/api/generate/interrogate", methods=["POST"])
def api_generate_interrogate():
    """
    上传图片（或指定 input/ 已有文件）并提交 WD14 反推工作流。

    Form data:
        file       — 图片文件 (png/jpeg/webp/bmp, 最大 20MB)。与 input_name 二选一
        input_name — input/ 中已有文件的文件名。与 file 二选一
        params     — JSON 字符串: {model, threshold, character_threshold, exclude_tags, replace_underscore}

    返回: {"prompt_id": "..."}
    """
    import uuid as _uuid

    input_dir = os.path.join(COMFYUI_DIR, "input")
    os.makedirs(input_dir, exist_ok=True)
    uid = _uuid.uuid4().hex[:8]

    input_name = request.form.get("input_name", "").strip()
    if input_name:
        safe_name = os.path.basename(input_name)
        src_path = os.path.join(input_dir, safe_name)
        if not os.path.isfile(src_path):
            return _err("file_not_found", 404, name=safe_name)
        src_name = safe_name
    elif "file" in request.files:
        file = request.files["file"]
        if not file or not file.filename:
            return _err("invalid_file")

        content_type = file.content_type or ""
        if content_type not in ALLOWED_IMAGE_TYPES:
            return _err("unsupported_image_format", content_type=content_type)

        file.seek(0, 2)
        size = file.tell()
        file.seek(0)
        if size > MAX_IMAGE_SIZE:
            return _err("file_too_large", size_mb=size // 1024 // 1024, limit_mb=20)

        ext_map = {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/bmp": ".bmp"}
        ext = ext_map.get(content_type, ".png")
        src_name = f"comfycarry_tag_src_{uid}{ext}"
        dest = os.path.join(input_dir, src_name)
        file.save(dest)
    else:
        return _err("no_image_or_input")

    extra_params = {}
    params_str = request.form.get("params", "")
    if params_str:
        try:
            extra_params = json.loads(params_str)
        except json.JSONDecodeError:
            pass

    try:
        prompt = build_tag_workflow({
            "image": src_name,
            **extra_params,
        })
    except Exception as e:
        logger.exception("[generate] 构建反推工作流失败")
        return _err("workflow_build_failed", 500, detail=str(e))

    try:
        bridge = get_bridge()
        payload = {"prompt": prompt, "client_id": bridge.client_id}
        resp = requests.post(f"{COMFYUI_URL}/prompt", json=payload, timeout=30)
        resp.raise_for_status()
        result = resp.json()
    except requests.exceptions.ConnectionError:
        return _err("comfyui_offline", 503)
    except Exception as e:
        logger.exception("[generate] 提交反推工作流失败")
        return _err("submit_failed", 500, detail=str(e))

    prompt_id = result.get("prompt_id", "")
    bridge.register_task_kind(prompt_id, "interrogate")
    logger.info(f"[generate] 反推提交 prompt_id={prompt_id}")

    return jsonify({"prompt_id": prompt_id})


@bp.route("/api/generate/interrogate-result")
def api_generate_interrogate_result():
    """
    从 ComfyUI history 获取 WD14 反推结果。

    Query params:
        prompt_id — ComfyUI prompt_id

    返回: {"tags": "1girl, solo, ...", "prompt_id": "..."}
    """
    prompt_id = request.args.get("prompt_id", "").strip()
    if not prompt_id:
        return _err("missing_prompt_id")

    try:
        resp = requests.get(f"{COMFYUI_URL}/history/{prompt_id}", timeout=10)
        resp.raise_for_status()
        data = resp.json()
    except Exception as e:
        logger.exception("[generate] 查询反推结果失败")
        return _err("query_failed", 500, detail=str(e))

    if prompt_id not in data:
        return _err("result_not_found", 404)

    entry = data[prompt_id]
    outputs = entry.get("outputs", {})

    tags = ""
    for node_id, output in outputs.items():
        if "tags" in output:
            tag_list = output["tags"]
            tags = tag_list[0] if tag_list else ""
            break

    return jsonify({"tags": tags, "prompt_id": prompt_id})


@bp.route("/api/generate/embeddings")
def api_generate_embeddings():
    from ..services.download_engine import get_active_download_paths, is_incomplete_download

    active_downloads = get_active_download_paths()
    emb_dir = os.path.join(COMFYUI_DIR, "models", "embeddings")
    embeddings = []
    if os.path.isdir(emb_dir):
        for root, _dirs, files in os.walk(emb_dir):
            for f in sorted(files):
                if f.endswith((".safetensors", ".pt", ".bin", ".ckpt")):
                    fpath = os.path.join(root, f)
                    if is_incomplete_download(fpath, active_paths=active_downloads):
                        continue
                    name = os.path.splitext(f)[0]
                    rel = os.path.relpath(fpath, emb_dir)
                    embeddings.append({
                        "name": name,
                        "filename": f,
                        "path": rel.replace("\\", "/"),
                        "size": os.path.getsize(fpath),
                    })
    return jsonify({"embeddings": embeddings})


@bp.route("/api/generate/wildcards")
def api_generate_wildcards_list():
    expander = get_expander()
    return jsonify({"wildcards": expander.list_wildcards(), "folders": expander.list_folders()})


@bp.route("/api/generate/wildcards/<path:name>")
def api_generate_wildcard_get(name):
    try:
        expander = get_expander()
        content = expander.get_wildcard_content(name)
        return jsonify({"name": name, "content": content})
    except FileNotFoundError:
        return _err("wildcard_not_found", 404, name=name)
    except ValueError as e:
        return _err("invalid_wildcard_name", detail=str(e))


@bp.route("/api/generate/wildcards/<path:name>", methods=["PUT"])
def api_generate_wildcard_save(name):
    data = request.get_json(silent=True) or {}
    content = data.get("content", "")
    try:
        expander = get_expander()
        expander.save_wildcard(name, content)
        return jsonify({"ok": True})
    except ValueError as e:
        return _err("invalid_wildcard_name", detail=str(e))


@bp.route("/api/generate/wildcards/<path:name>", methods=["DELETE"])
def api_generate_wildcard_delete(name):
    try:
        expander = get_expander()
        expander.delete_wildcard(name)
        return jsonify({"ok": True})
    except FileNotFoundError:
        return _err("wildcard_not_found", 404, name=name)
    except ValueError as e:
        return _err("invalid_wildcard_name", detail=str(e))


@bp.route("/api/generate/wildcard-folders/<path:name>", methods=["POST"])
def api_generate_wildcard_folder_create(name):
    try:
        expander = get_expander()
        expander.create_folder(name)
        return jsonify({"ok": True})
    except ValueError as e:
        return _err("invalid_wildcard_name", detail=str(e))


@bp.route("/api/generate/wildcard-folders/<path:name>", methods=["DELETE"])
def api_generate_wildcard_folder_delete(name):
    try:
        expander = get_expander()
        expander.delete_folder(name)
        return jsonify({"ok": True})
    except FileNotFoundError:
        return _err("folder_not_found", 404, name=name)
    except OSError:
        return _err("folder_not_empty", 409, name=name)
    except ValueError as e:
        return _err("invalid_wildcard_name", detail=str(e))


@bp.route("/api/generate/wildcards/<path:name>/rename", methods=["POST"])
def api_generate_wildcard_rename(name):
    data = request.get_json(silent=True) or {}
    new_name = data.get("new_name", "").strip()
    if not new_name:
        return _err("missing_param", param="new_name")
    try:
        expander = get_expander()
        expander.rename_wildcard(name, new_name)
        return jsonify({"ok": True})
    except FileNotFoundError:
        return _err("wildcard_not_found", 404, name=name)
    except ValueError as e:
        return _err("invalid_wildcard_name", detail=str(e))
