"""
生成提交服务 — submit_generation

把 routes/generate.py 的 api_generate_submit 主体抽成本函数,
路由与后台 worker 共用。整段里只有原第 699 行碰 request, 其余全是纯
data 处理; 此处入口即 copy.deepcopy(data), 路由和 worker 都受
保护, 防止 wildcard / save_prefix / loras / controlnets 被原地固化。

签名: submit_generation(data: dict) -> tuple[dict, int]
返回: (响应体 dict, HTTP 状态码)。路由包一层 jsonify, worker 直接读。
对外行为与原 api_generate_submit 完全一致 (同入参 → 同响应体/状态码)。
"""

import copy
import logging
import os
import re
from datetime import datetime

import requests

from ..config import COMFYUI_DIR, COMFYUI_URL
from ..services.comfyui_bridge import get_bridge
from ..services.prompt_expander import get_expander
from ..services.workflow_builder import (
    H3_DURATION_RANGE,
    H3_FPS,
    H3_FRAME_GRID,
    H3_FRAME_GRID_OFFSET,
    H3_TURBO_LORAS,
    LTX25_DURATION_RANGE,
    LTX25_FPS,
    LTX25_FRAME_GRID,
    LTX25_FRAME_GRID_OFFSET,
    LTX25_SPATIAL_UPSCALER,
    _lora_basename,
    h3_align_length,
    ltx_align_length,
)

logger = logging.getLogger(__name__)

_IMAGE_REF_LIMITS = {
    "qwen_image21": 16,
    "qwen_image21_turbo": 16,
    "minimax_h3_image": 16,
    "krea2": 2,
    "flux1": 1,
    "flux2": 4,
}

_IMAGE_RESOLUTION_RULES = {
    "minimax_h3_image": {
        "default_w": 1024,
        "default_h": 1024,
        "mod": 32,
        "min_side": 64,
        "max_side": 6272,
    },
}


def _parse_int_field(data: dict, key: str, default: int) -> int | None:
    if key not in data:
        return default
    raw = data[key]
    if raw is None or isinstance(raw, bool):
        return None
    if isinstance(raw, float) and not raw.is_integer():
        return None
    try:
        return int(raw)
    except (TypeError, ValueError):
        return None


def _validate_resolution(
    data: dict,
    *,
    default_w: int,
    default_h: int,
    mod: int,
    min_side: int | None = None,
    max_side: int | None = None,
) -> dict | None:
    width = _parse_int_field(data, "width", default_w)
    if width is None:
        return {"error_key": "generate.err.invalid_width"}
    height = _parse_int_field(data, "height", default_h)
    if height is None:
        return {"error_key": "generate.err.invalid_height"}
    if width <= 0 or height <= 0:
        return {"error_key": "generate.err.invalid_resolution"}
    if (min_side is not None and (width < min_side or height < min_side)) or (
        max_side is not None and (width > max_side or height > max_side)
    ):
        return {
            "error_key": "generate.err.resolution_out_of_range",
            "error_params": {"min": min_side, "max": max_side, "width": width, "height": height},
        }
    if width % mod != 0 or height % mod != 0:
        return {
            "error_key": "generate.err.resolution_not_multiple",
            "error_params": {"mod": mod, "width": width, "height": height},
        }
    data["width"] = width
    data["height"] = height
    return None


def _validate_input_file(name: str, label: str) -> dict | None:
    root = os.path.realpath(os.path.join(COMFYUI_DIR, "input"))
    path = os.path.realpath(os.path.join(root, name))
    if os.path.isabs(name) or not path.startswith(root + os.sep):
        key = f"invalid_{label}_path"
    elif not os.path.isfile(path):
        key = f"{label}_not_found"
    else:
        return None
    return {"error_key": f"generate.err.{key}", "error_params": {"name": name}}


def _validate_h3_common(data: dict, opts: dict) -> tuple[dict | None, int]:
    """
    MiniMax H3 家族 (FL2VA) 通用校验 — minimax_h3 / minimax_h3_ref 共用。

    校验并归一化 (顺序与 P1 minimax_h3 分支逐字一致):
      - unet / clip / vae / audio_vae 必填 + 文件列表校验
      - 分辨率: 64–4096, %32 整除
      - 时长: 整数秒钳 [4,15], length = h3_align_length(duration×24) 写回
      - batch_size=1; pop cfg/negative_prompt/speed
    起始画面 / refs 校验不在本函数 (由各分支单独处理)。

    返回: (错误响应 dict | None, HTTP 状态码); None 表示校验通过。
    """
    unet = str(data.get("unet", "")).strip()
    if not unet:
        return {"error_key": "generate.err.minimax_h3_unet_required"}, 400
    unet_list = opts.get("unets", [])
    if unet_list and unet not in unet_list:
        return {
            "error_key": "generate.err.model_file_not_found",
            "error_params": {"label": "UNet", "name": unet},
        }, 400
    data["unet"] = unet

    clip = str(data.get("clip", "")).strip()
    vae = str(data.get("vae", "")).strip()
    audio_vae = str(data.get("audio_vae", "")).strip()
    if not clip or not vae or not audio_vae:
        return {"error_key": "generate.err.minimax_h3_te_vae_required"}, 400
    for key, fname, listkey, label in (
        ("clip", clip, "clips", "Text Encoder"),
        ("vae", vae, "vaes", "VAE"),
        ("audio_vae", audio_vae, "vaes", "Audio VAE"),
    ):
        file_list = opts.get(listkey, [])
        if file_list and fname not in file_list:
            return {
                "error_key": "generate.err.model_file_not_found",
                "error_params": {"label": label, "name": fname},
            }, 400
        data[key] = fname

    if err := _validate_resolution(
        data, default_w=1344, default_h=768, mod=32, min_side=64, max_side=4096,
    ):
        return err, 400

    h3_min, h3_max = H3_DURATION_RANGE
    h3_max_length = h3_align_length(h3_max * H3_FPS)
    raw_length = data.get("length")
    if raw_length is not None and raw_length != "":
        length = _parse_int_field(data, "length", 0)
        if (
            length is None
            or length < H3_FRAME_GRID_OFFSET
            or length > h3_max_length
            or (length - H3_FRAME_GRID_OFFSET) % H3_FRAME_GRID != 0
        ):
            return {
                "error_key": "generate.err.invalid_param",
                "error_params": {
                    "field": "length",
                    "min": H3_FRAME_GRID_OFFSET,
                    "max": h3_max_length,
                    "step": H3_FRAME_GRID,
                },
            }, 400
        data["length"] = length
    else:
        try:
            duration = int(float(data.get("duration_s", 5)))
        except (TypeError, ValueError):
            return {"error_key": "generate.err.invalid_duration"}, 400
        if duration < h3_min or duration > h3_max:
            return {
                "error_key": "generate.err.invalid_duration",
                "error_params": {"min": h3_min, "max": h3_max, "current": duration},
            }, 400
        data["duration_s"] = duration
        data["length"] = h3_align_length(duration * H3_FPS)

    data["batch_size"] = 1
    for k in ("cfg", "negative_prompt", "speed"):
        data.pop(k, None)
    return None, 200


def _validate_ltx25(data: dict, opts: dict, model_type: str) -> tuple[dict | None, int]:
    mode = str(data.get("mode", "i2v")).strip().lower()
    if mode not in ("t2v", "i2v"):
        mode = "i2v"
    data["mode"] = mode

    unet = str(data.get("unet", "")).strip()
    if not unet:
        return {"error_key": "generate.err.ltx25_unet_required"}, 400
    unet_list = opts.get("unets", [])
    if unet_list and unet not in unet_list:
        return {
            "error_key": "generate.err.model_file_not_found",
            "error_params": {"label": "UNet", "name": unet},
        }, 400
    data["unet"] = unet

    clip = str(data.get("clip", "")).strip()
    vae = str(data.get("vae", "")).strip()
    audio_vae = str(data.get("audio_vae", "")).strip()
    if not clip or not vae or not audio_vae:
        return {"error_key": "generate.err.ltx25_components_required"}, 400
    for key, fname, listkey, label in (
        ("clip", clip, "clips", "Text Encoder"),
        ("vae", vae, "vaes", "VAE"),
        ("audio_vae", audio_vae, "vaes", "Audio VAE"),
    ):
        file_list = opts.get(listkey, [])
        if file_list and fname not in file_list:
            return {
                "error_key": "generate.err.model_file_not_found",
                "error_params": {"label": label, "name": fname},
            }, 400
        data[key] = fname

    start_image = str(data.get("start_image", "")).strip()
    last_image = str(data.get("last_image", "")).strip()
    if mode == "i2v":
        if not start_image:
            return {"error_key": "generate.err.no_start_frame"}, 400
        if err := _validate_input_file(start_image, "start_frame"):
            return err, 400
        data["start_image"] = start_image
        if last_image:
            if err := _validate_input_file(last_image, "last_frame"):
                return err, 400
            data["last_image"] = last_image
        else:
            data["last_image"] = ""
    else:
        data["start_image"] = ""
        data["last_image"] = ""

    fast = bool(data.get("fast")) or model_type == "ltx25_distilled"
    data["fast"] = fast
    if fast:
        data["cfg"] = 1.0
        data["negative_prompt"] = ""

    is_flf2v = bool(data["start_image"] and data["last_image"])
    if fast and not is_flf2v:
        upscaler = str(data.get("latent_upscaler") or LTX25_SPATIAL_UPSCALER).strip()
        if "latent_upscale_models" in opts:
            up_list = opts.get("latent_upscale_models") or []
            if upscaler not in up_list:
                base = _lora_basename(upscaler)
                matched = next((item for item in up_list if _lora_basename(item) == base), None)
                if matched:
                    upscaler = matched
                else:
                    return {
                        "error_key": "generate.err.model_file_not_found",
                        "error_params": {"label": "Spatial Upscaler", "name": upscaler},
                    }, 400
        data["latent_upscaler"] = upscaler

    if err := _validate_resolution(
        data, default_w=1280, default_h=704, mod=64 if fast else 32, min_side=64, max_side=4096,
    ):
        return err, 400

    ltx_min, ltx_max = LTX25_DURATION_RANGE
    ltx_max_length = ltx_align_length(ltx_max * LTX25_FPS)
    raw_length = data.get("length")
    if raw_length is not None and raw_length != "":
        length = _parse_int_field(data, "length", 0)
        if (
            length is None
            or length < LTX25_FRAME_GRID_OFFSET
            or length > ltx_max_length
            or (length - LTX25_FRAME_GRID_OFFSET) % LTX25_FRAME_GRID != 0
        ):
            return {
                "error_key": "generate.err.invalid_param",
                "error_params": {
                    "field": "length",
                    "min": LTX25_FRAME_GRID_OFFSET,
                    "max": ltx_max_length,
                    "step": LTX25_FRAME_GRID,
                },
            }, 400
        data["length"] = length
    else:
        try:
            duration = int(float(data.get("duration_s", 5)))
        except (TypeError, ValueError):
            return {"error_key": "generate.err.invalid_duration"}, 400
        if duration < ltx_min or duration > ltx_max:
            return {
                "error_key": "generate.err.invalid_duration",
                "error_params": {"min": ltx_min, "max": ltx_max, "current": duration},
            }, 400
        data["duration_s"] = duration
        data["length"] = ltx_align_length(duration * LTX25_FPS)

    data["batch_size"] = 1
    return None, 200


def _extract_comfyui_error_detail(resp: requests.Response, fallback: Exception) -> str:
    """从 ComfyUI /prompt 错误响应中提取可读的顶层原因与节点字段校验明细。"""
    try:
        err_body = resp.json()
    except Exception:
        return str(fallback)
    if not isinstance(err_body, dict):
        return str(fallback)

    err_obj = err_body.get("error") if isinstance(err_body.get("error"), dict) else {}
    top_msg = str(err_obj.get("message") or "").strip()
    top_details = str(err_obj.get("details") or "").strip()

    node_msgs: list[str] = []
    node_errors = err_body.get("node_errors")
    if isinstance(node_errors, dict):
        for node_id, node_err in node_errors.items():
            if not isinstance(node_err, dict):
                continue
            cls = str(node_err.get("class_type") or f"node {node_id}").strip()
            errs = node_err.get("errors")
            if not isinstance(errs, list):
                continue
            for item in errs:
                if not isinstance(item, dict):
                    continue
                detail = str(item.get("details") or item.get("message") or "").strip()
                if not detail:
                    continue
                if len(detail) > 220:
                    detail = detail[:217] + "..."
                entry = f"{cls}: {detail}"
                if entry not in node_msgs:
                    node_msgs.append(entry)
                if len(node_msgs) >= 3:
                    break
            if len(node_msgs) >= 3:
                break

    if node_msgs:
        joined = "; ".join(node_msgs)
        return f"{top_msg}: {joined}" if top_msg else joined
    if top_msg and top_details:
        return f"{top_msg}: {top_details}"
    return top_msg or top_details or str(fallback)


def submit_generation(data: dict) -> tuple[dict, int]:
    """
    构建工作流并提交到 ComfyUI。

    参数 data 即原路由从 request.get_json() 拿到的字典, 会在此函数内被
    deepcopy 后原地改写 (positive_prompt / save_prefix / loras / controlnets
    等归一化写回), 调用方传入的 dict 不受影响。

    返回 (响应体, HTTP 状态码):
      成功: ({"prompt_id": "...", "status": "queued"}, 200)
      失败: ({"error_key": "generate.err.<key>", "error_params": {...}}, 400/500/502/503)
    """
    data = copy.deepcopy(data)

    # _BUILDERS / _SPLIT_ARCHS / _DUAL_CLIP_ARCHS / _fetch_generate_options
    # 定义在 routes/generate.py (与一堆 _scan_* 辅助函数 / 模块级缓存同处),
    # 此处延迟 import 避免循环依赖 (worker → service → route)。
    from ..routes.generate import (
        _BUILDERS, _SPLIT_ARCHS, _DUAL_CLIP_ARCHS, _VIDEO_ARCHS,
        _fetch_generate_options,
    )

    # ── 基础参数校验 ────────────────────────────────────────────────────────
    model_type = data.get("model_type", "sdxl").strip().lower()
    if model_type not in _BUILDERS:
        return {"error_key": "generate.err.unsupported_model_type",
                "error_params": {"model_type": model_type}}, 400

    positive_prompt = data.get("positive_prompt", "").strip()
    if not positive_prompt:
        return {"error_key": "generate.err.empty_prompt"}, 400

    batch_size = 1 if model_type == "minimax_h3_image" else max(1, min(int(data.get("batch_size", 1) or 1), 16))
    data["batch_size"] = batch_size

    # ── 模型文件存在性校验 ──────────────────────────────────────────────────
    try:
        opts = _fetch_generate_options()
    except requests.exceptions.ConnectionError:
        return {"error_key": "generate.err.comfyui_not_running"}, 503
    except Exception as e:
        logger.warning(f"[generate] 获取 options 失败 (非致命，跳过校验): {e}")
        opts = {}

    if model_type in ("sdxl", "sd15"):
        checkpoint = data.get("checkpoint", "").strip()
        if not checkpoint:
            return {"error_key": "generate.err.no_checkpoint"}, 400
        ckpt_list = opts.get("checkpoints", [])
        if ckpt_list and checkpoint not in ckpt_list:
            return {
                "error_key": "generate.err.checkpoint_not_found",
                "error_params": {"name": checkpoint},
            }, 400
        # clip_skip 钳制 1..4 (缺省 1, 不传则 builder 走默认行为 = 无 CLIPSetLastLayer)
        try:
            clip_skip = int(data.get("clip_skip", 1) or 1)
        except (TypeError, ValueError):
            clip_skip = 1
        data["clip_skip"] = max(1, min(clip_skip, 4))
        vae_override = str(data.get("vae", "") or "").strip()
        if vae_override:
            vae_list = opts.get("vaes", [])
            if vae_list and vae_override not in vae_list:
                return {
                    "error_key": "generate.err.vae_not_found",
                    "error_params": {"name": vae_override},
                }, 400
            data["vae"] = vae_override
        else:
            data["vae"] = ""
    elif model_type in _SPLIT_ARCHS:
        packaging = str(data.get("packaging", "split"))
        if packaging not in ("checkpoint", "split"):
            packaging = "split"
        data["packaging"] = packaging

        if packaging == "checkpoint":
            checkpoint = data.get("checkpoint", "").strip()
            if not checkpoint:
                return {
                    "error_key": "generate.err.split_checkpoint_required",
                    "error_params": {"model_type": model_type},
                }, 400
            ckpt_list = opts.get("checkpoints", [])
            # 整合包可能落在 diffusion_models/ (旧下载归位 bug) 也可能在 checkpoints/
            unet_list = opts.get("unets", [])
            if ckpt_list and checkpoint not in ckpt_list and unet_list and checkpoint not in unet_list:
                return {
                    "error_key": "generate.err.checkpoint_not_found",
                    "error_params": {"name": checkpoint},
                }, 400
            data["checkpoint"] = checkpoint
            # clip_skip / vae 覆盖接收+钳制是死代码:
            # _build_split_arch_workflow 的 checkpoint 分支 vae_ref = ckpt, 不读 params["vae"];
            # 全项目唯一消费 clip_skip 的是 build_sdxl_workflow (sdxl/sd15 分支单独校验)。
            # DiT 整合包选中时前端不再发这俩字段。
        else:
            unet = data.get("unet", "").strip()
            clip = data.get("clip", "").strip()
            vae = data.get("vae", "").strip()
            if not unet or not clip or not vae:
                return {
                    "error_key": "generate.err.split_models_required",
                    "error_params": {"model_type": model_type},
                }, 400
            for key, fname, listkey, label in (
                ("unet", unet, "unets", "UNet"),
                ("clip", clip, "clips", "Text Encoder"),
                ("vae", vae, "vaes", "VAE"),
            ):
                file_list = opts.get(listkey, [])
                if file_list and fname not in file_list:
                    return {
                        "error_key": "generate.err.model_file_not_found",
                        "error_params": {"label": label, "name": fname},
                    }, 400
                data[key] = fname
            if model_type in _DUAL_CLIP_ARCHS:
                clip2 = data.get("clip2", "").strip()
                if not clip2:
                    return {
                        "error_key": "generate.err.dual_clip_required",
                    }, 400
                clip_list = opts.get("clips", [])
                if clip_list and clip2 not in clip_list:
                    return {
                        "error_key": "generate.err.model_file_not_found",
                        "error_params": {"label": "Text Encoder", "name": clip2},
                    }, 400
                data["clip2"] = clip2

    # variant 由 model_type 推导:
    #   wan22_i2v → "i2v" (14B 双权重), wan22_t2v → "t2v" (14B 双权重),
    #   wan22_5b → "5b" (单权重, 条目内 t2v/i2v 模式开关)。
    if model_type in _VIDEO_ARCHS:
        if model_type == "minimax_h3":
            # CFG-distilled: 无 negative / cfg; 单 UNETLoader + 单 CLIPLoader + 双 VAELoader
            # (视频 VAE + 音频 VAE)。length 满足 17k+5, 由 duration_s×24 对齐。
            mode = str(data.get("mode", "i2v")).strip().lower()
            if mode not in ("t2v", "i2v"):
                mode = "i2v"
            data["mode"] = mode

            err, status = _validate_h3_common(data, opts)
            if err is not None:
                return err, status

            start_image = str(data.get("start_image", "")).strip()
            if mode == "i2v":
                if not start_image and not data.get("controlnets"):
                    return {"error_key": "generate.err.no_start_frame"}, 400
                if start_image and (err := _validate_input_file(start_image, "start_frame")):
                    return err, 400
                data["start_image"] = start_image
            else:
                data["start_image"] = ""

            # ── 尾帧 (可选): 提供则走同样路径三段校验, 缺省清空 ──
            last_image = str(data.get("last_image", "")).strip()
            if last_image:
                if err := _validate_input_file(last_image, "last_frame"):
                    return err, 400
                data["last_image"] = last_image
            else:
                data["last_image"] = ""
            if mode == "t2v":
                data["last_image"] = ""

        elif model_type == "minimax_h3_ref":
            # 通用校验 (与 FL2VA 同) + refs 结构/计数/路径三段校验, 归一化后
            # 落入下方通用提交链路。起始画面不适用 (参考条目标识由 refs 承载)。
            err, status = _validate_h3_common(data, opts)
            if err is not None:
                return err, status

            refs_raw = data.get("refs")
            if not isinstance(refs_raw, list) or not refs_raw:
                return {"error_key": "generate.err.minimax_h3_refs_required"}, 400
            refs: list[dict] = []
            n_img = n_vid = n_aud = 0
            for item in refs_raw:
                if not isinstance(item, dict):
                    return {"error_key": "generate.err.minimax_h3_refs_invalid"}, 400
                rtype = item.get("type")
                name = item.get("name")
                if rtype not in ("image", "video", "audio") \
                        or not isinstance(name, str) or not name.strip():
                    return {"error_key": "generate.err.minimax_h3_refs_invalid"}, 400
                name = name.strip()
                if rtype == "image":
                    n_img += 1
                elif rtype == "video":
                    n_vid += 1
                else:
                    n_aud += 1
                refs.append({"type": rtype, "name": name})

            if n_img > 9:
                return {
                    "error_key": "generate.err.minimax_h3_refs_images_too_many",
                    "error_params": {"limit": 9, "current": n_img},
                }, 400
            if n_vid > 3:
                return {
                    "error_key": "generate.err.minimax_h3_refs_videos_too_many",
                    "error_params": {"limit": 3, "current": n_vid},
                }, 400
            if n_aud > 3:
                return {
                    "error_key": "generate.err.minimax_h3_refs_audios_too_many",
                    "error_params": {"limit": 3, "current": n_aud},
                }, 400
            if len(refs) > 12:
                return {
                    "error_key": "generate.err.minimax_h3_refs_total_too_many",
                    "error_params": {"limit": 12, "current": len(refs)},
                }, 400

            # ── 音频不能作为唯一参考 (官方约束): 须搭配图片或视频 ──
            if n_img == 0 and n_vid == 0 and n_aud > 0:
                return {
                    "error_key": "generate.err.minimax_h3_refs_audio_requires_visual",
                }, 400

            for ref in refs:
                if err := _validate_input_file(ref["name"], "ref"):
                    return err, 400

            data["refs"] = refs
            data["start_image"] = ""
            data["last_image"] = ""
            data.pop("mode", None)
        elif model_type in ("ltx25", "ltx25_distilled"):
            err, status = _validate_ltx25(data, opts, model_type)
            if err is not None:
                return err, status
        else:

            variant = {"wan22_i2v": "i2v", "wan22_t2v": "t2v", "wan22_5b": "5b"}[model_type]
            is_14b = variant in ("t2v", "i2v")
            fps = 16 if is_14b else 24

            if is_14b:
                unet_high = str(data.get("unet_high", "")).strip()
                unet_low = str(data.get("unet_low", "")).strip()
                if not unet_high or not unet_low:
                    return {"error_key": "generate.err.wan22_dual_unet_required"}, 400
                if unet_high == unet_low:
                    return {"error_key": "generate.err.wan22_same_unet"}, 400
                unet_list = opts.get("unets", [])
                for key, fname, label in (
                    ("unet_high", unet_high, "高噪 UNet"),
                    ("unet_low", unet_low, "低噪 UNet"),
                ):
                    if unet_list and fname not in unet_list:
                        return {
                            "error_key": "generate.err.model_file_not_found",
                            "error_params": {"label": label, "name": fname},
                        }, 400
                    data[key] = fname
            else:
                unet = str(data.get("unet", "")).strip()
                if not unet:
                    return {"error_key": "generate.err.wan22_unet_required"}, 400
                unet_list = opts.get("unets", [])
                if unet_list and unet not in unet_list:
                    return {
                        "error_key": "generate.err.model_file_not_found",
                        "error_params": {"label": "UNet", "name": unet},
                    }, 400
                data["unet"] = unet

            clip = str(data.get("clip", "")).strip()
            vae = str(data.get("vae", "")).strip()
            if not clip or not vae:
                return {"error_key": "generate.err.wan22_te_vae_required"}, 400
            for key, fname, listkey, label in (
                ("clip", clip, "clips", "Text Encoder"),
                ("vae", vae, "vaes", "VAE"),
            ):
                file_list = opts.get(listkey, [])
                if file_list and fname not in file_list:
                    return {
                        "error_key": "generate.err.model_file_not_found",
                        "error_params": {"label": label, "name": fname},
                    }, 400
                data[key] = fname

            start_image = str(data.get("start_image", "")).strip()
            need_start = variant == "i2v"
            if variant == "5b":
                mode = str(data.get("mode", "")).strip().lower()
                need_start = mode == "i2v"
            if need_start:
                if not start_image:
                    return {"error_key": "generate.err.no_start_frame"}, 400
                if err := _validate_input_file(start_image, "start_frame"):
                    return err, 400
                data["start_image"] = start_image
            else:
                data["start_image"] = ""

            if err := _validate_resolution(
                data,
                default_w=640 if is_14b else 1280,
                default_h=640 if is_14b else 704,
                mod=16 if is_14b else 32,
                min_side=64,
                max_side=4096,
            ):
                return err, 400

            max_duration = 7 if is_14b else 5
            try:
                duration = float(data.get("duration_s", 5))
            except (TypeError, ValueError):
                return {"error_key": "generate.err.invalid_duration"}, 400
            if duration <= 0:
                return {"error_key": "generate.err.duration_not_positive"}, 400
            # 0.5s 步进: 容忍浮点误差, 四舍五入到 0.5 的倍数
            duration = round(duration * 2) / 2
            if duration > max_duration:
                return {
                    "error_key": "generate.err.duration_too_long",
                    "error_params": {"max": max_duration, "current": duration},
                }, 400
            data["duration_s"] = duration
            length = max(1, int(fps * duration) + 1)
            data["length"] = length

            data["batch_size"] = 1

            if is_14b:
                raw_speed = data.get("speed")
                if raw_speed is None or raw_speed == "":
                    data["speed"] = "standard"
                elif isinstance(raw_speed, str) and raw_speed.strip().lower() in ("standard", "fast"):
                    data["speed"] = raw_speed.strip().lower()
                else:
                    return {"error_key": "generate.err.invalid_param"}, 400
            else:
                data.pop("speed", None)
                data.pop("fast", None)

    # ── LoRA 文件存在性校验 (支持数组格式) ─────────────────────────────────
    loras = list(data.get("loras") or [])

    raw_lora_list = opts.get("loras")
    has_lora_opts = isinstance(raw_lora_list, list)
    lora_list = raw_lora_list if has_lora_opts else []
    if model_type in H3_TURBO_LORAS and data.get("fast") and has_lora_opts:
        turbo_lora = H3_TURBO_LORAS[model_type]
        turbo_base = _lora_basename(turbo_lora)
        matched = (
            turbo_lora
            if turbo_lora in lora_list
            else next((item for item in lora_list if _lora_basename(item) == turbo_base), None)
        )
        turbo_entries = [
            entry for entry in loras
            if isinstance(entry, dict) and _lora_basename(str(entry.get("name", ""))) == turbo_base
        ]
        if not turbo_entries:
            if not matched:
                return {
                    "error_key": "generate.err.lora_not_found",
                    "error_params": {"name": turbo_lora},
                }, 400
            loras.insert(0, {"name": matched, "strength": 1.0})
        elif matched:
            for entry in turbo_entries:
                name = str(entry.get("name", "")).strip()
                if name and name not in lora_list and name == turbo_base:
                    entry["name"] = matched

    for lora_entry in loras:
        lora_name = str(lora_entry.get("name", "")).strip()
        if lora_name and has_lora_opts and lora_name not in lora_list:
            return {
                "error_key": "generate.err.lora_not_found",
                "error_params": {"name": lora_name},
            }, 400

    data["loras"] = loras

    # ── ControlNet 参数校验 ─────────────────────────────────────────────────
    controlnets = data.get("controlnets") or []
    cn_meta_map = opts.get("controlnet_meta") or {}
    validated_cns = []
    for cn in controlnets:
        cn_model = str(cn.get("model", "")).strip()
        cn_image = str(cn.get("image", "")).strip()
        if not cn_model or not cn_image:
            continue
        cn_type = str(cn.get("type", ""))
        if cn_type not in ("pose", "canny", "depth", "lineart", "tile"):
            return {"error_key": "generate.err.unsupported_preprocess_type", "error_params": {"pp_type": cn_type}}, 400
        if err := _validate_input_file(cn_image, "cn_image"):
            return err, 400
        entry = {
            "type": cn_type,
            "model": cn_model,
            "image": cn_image,
            "strength": float(cn.get("strength", 1.0)),
            "start_percent": float(cn.get("start_percent", 0.0)),
            "end_percent": float(cn.get("end_percent", 1.0)),
        }
        meta = cn_meta_map.get(cn_model)
        if isinstance(meta, dict) and "is_union" in meta:
            entry["is_union"] = bool(meta["is_union"])
        validated_cns.append(entry)
    data["controlnets"] = validated_cns

    if model_type not in _VIDEO_ARCHS:
        if res_rule := _IMAGE_RESOLUTION_RULES.get(model_type):
            if err := _validate_resolution(data, **res_rule):
                return err, 400
        raw_image_refs = data.get("refs")
        if raw_image_refs is None:
            raw_image_refs = []
        if not isinstance(raw_image_refs, list):
            return {"error_key": "generate.err.minimax_h3_refs_invalid"}, 400
        validated_image_refs = []
        for ref in raw_image_refs:
            if not isinstance(ref, dict):
                return {"error_key": "generate.err.minimax_h3_refs_invalid"}, 400
            name = ref.get("name")
            if not isinstance(name, str) or not name.strip():
                return {"error_key": "generate.err.minimax_h3_refs_invalid"}, 400
            validated_image_refs.append({**ref, "name": name.strip()})
        ref_limit = _IMAGE_REF_LIMITS.get(model_type)
        if ref_limit is not None and len(validated_image_refs) > ref_limit:
            return {
                "error_key": "generate.err.minimax_h3_refs_images_too_many",
                "error_params": {"limit": ref_limit, "current": len(validated_image_refs)},
            }, 400
        for ref in validated_image_refs:
            if err := _validate_input_file(ref["name"], "ref"):
                return err, 400
        data["refs"] = validated_image_refs

    for field in ("i2i_image", "inpaint_image", "inpaint_mask", "last_image"):
        name = str(data.get(field, "")).strip()
        if name and (err := _validate_input_file(name, "i2i_image")):
            return err, 400
        data[field] = name

    # ── 面部重绘参数校验 ────────────────────────────────────────────────────
    if bool(data.get("face_detailer_enabled", False)):
        fd_model = str(data["face_detailer_model"]).strip()
        fd_model = fd_model.replace("\\", "/").split("/")[-1] or "face_yolov8m.pt"
        fd_path = os.path.join(COMFYUI_DIR, "models", "ultralytics", "bbox", fd_model)
        if not os.path.isfile(fd_path):
            return {
                "error_key": "generate.err.face_model_not_found",
                "error_params": {"name": fd_model},
            }, 400
        data["face_detailer_model"] = fd_model
        if bool(data["face_detailer_use_sam"]):
            sam_path = os.path.join(COMFYUI_DIR, "models", "sams", "sam_vit_b_01ec64.pth")
            if not os.path.isfile(sam_path):
                # SAM 缺失不阻塞生成: 降级为 bbox 矩形掩码
                logger.warning("[generate] SAM 权重缺失, 面部重绘降级为 bbox 掩码")
                data["face_detailer_use_sam"] = False

    # 支持 WAS Image Save 标准格式: [time(%Y-%m-%d)], [time(%H%M%S)] 等
    now = datetime.now()
    save_prefix = str(data.get("save_prefix", "[time(%Y-%m-%d)]/ComfyCarry_[time(%H%M%S)]") or "[time(%Y-%m-%d)]/ComfyCarry_[time(%H%M%S)]")

    if '..' in save_prefix or save_prefix.startswith('/'):
        save_prefix = "[time(%Y-%m-%d)]/ComfyCarry_[time(%H%M%S)]"

    save_prefix = re.sub(
        r'\[time\(([^)]+)\)\]',
        lambda m: now.strftime(m.group(1)),
        save_prefix
    )
    data["save_prefix"] = save_prefix

    output_format = str(data.get("output_format", "png")).lower()
    if output_format not in ("png", "jpg", "jpeg", "webp", "tiff", "bmp", "gif"):
        output_format = "png"
    data["output_format"] = output_format

    original_positive = positive_prompt
    original_negative = data.get("negative_prompt", "")

    try:
        expander = get_expander()
        seed_val = int(data.get("seed", -1))
        pos_result = expander.expand(positive_prompt, seed=seed_val)
        neg_result = expander.expand(
            data.get("negative_prompt", ""),
            seed=(seed_val + 1) if seed_val >= 0 else -1,
        )
        data["positive_prompt"] = pos_result["text"]
        data["negative_prompt"] = neg_result["text"]
    except Exception as e:
        logger.warning(f"[generate] 提示词展开失败 (使用原文): {e}")

    # ── 构建工作流 ──────────────────────────────────────────────────────────
    try:
        prompt = _BUILDERS[model_type](data)
    except Exception as e:
        logger.exception("[generate] 构建工作流失败")
        return {"error_key": "generate.err.workflow_build_failed",
                "error_params": {"detail": str(e)}}, 500

    # ── 提交到 ComfyUI ───────────────────────────────────────────────────────
    try:
        # 带上 bridge 的 client_id，ComfyUI 才会向我们的 WS 连接发送执行事件
        bridge = get_bridge()
        payload = {"prompt": prompt, "client_id": bridge.client_id}
        resp = requests.post(
            f"{COMFYUI_URL}/prompt",
            json=payload,
            timeout=30,
        )
        resp.raise_for_status()
        result = resp.json()
    except requests.exceptions.ConnectionError:
        return {"error_key": "generate.err.comfyui_not_running"}, 503
    except requests.exceptions.HTTPError as e:
        # 透传 ComfyUI 的错误信息；4xx 参数校验错误按 400 返回，避免反代或前端把 502 吞成"服务暂不可用"
        err_msg = _extract_comfyui_error_detail(resp, e)
        status_code = getattr(resp, "status_code", 0) or 0
        http_status = 400 if 400 <= status_code < 500 else 502
        logger.error(f"[generate] ComfyUI 拒绝 prompt (HTTP {status_code}): {err_msg}")
        return {"error_key": "generate.err.comfyui_error",
                "error_params": {"detail": err_msg}}, http_status
    except Exception as e:
        logger.exception("[generate] 提交到 ComfyUI 失败")
        return {"error_key": "generate.err.submit_failed",
                "error_params": {"detail": str(e)}}, 500

    prompt_id = result.get("prompt_id", "")
    logger.info(f"[generate] 提交成功 prompt_id={prompt_id} model={model_type} batch={batch_size}")

    try:
        from ..services import prompt_library as pl
        pl.add_history(original_positive, original_negative)
    except Exception as e:
        logger.warning(f"[generate] 录入历史失败 (非致命): {e}")

    return {"prompt_id": prompt_id, "status": "queued"}, 200
