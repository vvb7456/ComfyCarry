"""Lightweight zero-PyTorch compatibility shim for the vendored InvokeAI LoRA recognizer.

All InvokeAI LoRA recognition functions read only state_dict keys, tensor `.shape`
(plus `.dim()` / `.ndim` / `.numel()`), and safetensors `__metadata__`.
"""

from __future__ import annotations

from enum import Enum
from typing import Any, Optional


class ShapeTensor:
    """Minimal duck-typed stand-in for a PyTorch meta tensor carrying only shape."""

    __slots__ = ("shape",)

    def __init__(self, shape: tuple[int, ...] | list[int]):
        self.shape = tuple(int(x) for x in shape)

    @property
    def ndim(self) -> int:
        return len(self.shape)

    def dim(self) -> int:
        return len(self.shape)

    def numel(self) -> int:
        n = 1
        for d in self.shape:
            n *= d
        return n


class BaseModelType(str, Enum):
    StableDiffusion1 = "sd-1"
    StableDiffusion2 = "sd-2"
    StableDiffusionXL = "sdxl"
    StableDiffusion3 = "sd-3"
    Flux = "flux"
    Flux2 = "flux2"
    Flux3 = "flux3"
    Anima = "anima"
    Wan = "wan"
    ZImage = "z-image"
    QwenImage = "qwen-image"
    QwenImage21 = "qwen-image-2.1"
    Krea2 = "krea-2"
    MiniMaxH3 = "minimax-h3"
    LTX2 = "ltx-2"
    ErnieImage = "ernie-image"
    MossImage = "moss-image"
    Ideogram4 = "ideogram-4"


class ModelType(str, Enum):
    LoRA = "lora"
    ControlLoRa = "control_lora"


class ModelFormat(str, Enum):
    LyCORIS = "lycoris"
    Diffusers = "diffusers"
    OMI = "omi"


class FluxLoRAFormat(str, Enum):
    Kohya = "kohya"
    OneTrainer = "onetrainer"
    OneTrainerBfl = "onetrainer_bfl"
    Diffusers = "diffusers"
    Control = "control"
    AIToolkit = "aitoolkit"
    XLabs = "xlabs"
    BflPeft = "bfl_peft"


class Flux2VariantType(str, Enum):
    Klein4B = "klein_4b"
    Klein4BBase = "klein_4b_base"
    Klein9B = "klein_9b"
    Klein9BBase = "klein_9b_base"
    Dev = "dev"


class WanLoRAVariantType(str, Enum):
    A14B = "a14b"
    Wan5B = "5b"


class SD3VariantType(str, Enum):
    SD3Medium = "sd3_medium"
    SD3Large = "sd3_large"
    SD35Medium = "sd3.5_medium"
    SD35Large = "sd3.5_large"


class DoRALayer:
    """Verbatim `_dora_scale_is_out_dim` from InvokeAI dora_layer.py."""

    @staticmethod
    def _dora_scale_is_out_dim(dora_scale: ShapeTensor, out_features: int, in_features: int) -> bool:
        if dora_scale.dim() == 1:
            return dora_scale.shape[0] == out_features != in_features
        return (
            dora_scale.dim() >= 2
            and dora_scale.shape[0] == out_features
            and all(size == 1 for size in dora_scale.shape[1:])
        )


# Verbatim from invokeai/backend/flux3/conversion.py
_FLUX3_NATIVE_FLOW_MAP_KEY = "ref_time_in.in_layer.weight"
_FLUX3_ADALN_KEY = "final_layer.image.adaLN_modulation.1.weight"
_FLUX3_BLOCK_KEY_MAP = {
    "q_proj.weight": "attn.to_q.weight",
    "k_proj.weight": "attn.to_k.weight",
    "v_proj.weight": "attn.to_v.weight",
    "attn_out.weight": "attn.to_out.0.weight",
    "norm.query_norm.scale": "attn.norm_q.weight",
    "norm.key_norm.scale": "attn.norm_k.weight",
    "mlp_in.weight": "ff.linear_in.weight",
    "mlp_out.weight": "ff.linear_out.weight",
}
_FLUX3_PREFIX_MAP = {
    "emb_in.": "x_embedders.",
    "txt_in.": "context_embedder.",
    "content_mode_blocks.": "mode_blocks.",
    "single_blocks.": "single_transformer_blocks.",
}
_FLUX3_KEY_RENAMES = {
    "time_in.in_layer.weight": "timestep_embedder.linear_1.weight",
    "time_in.out_layer.weight": "timestep_embedder.linear_2.weight",
    _FLUX3_NATIVE_FLOW_MAP_KEY: "target_timestep_embedder.linear_1.weight",
    "ref_time_in.out_layer.weight": "target_timestep_embedder.linear_2.weight",
    "final_layer.image.linear.weight": "proj_out.weight",
    _FLUX3_ADALN_KEY: "norm_out.linear.weight",
}


def flux3_native_key_to_diffusers(key: str) -> str:
    if key in _FLUX3_KEY_RENAMES:
        return _FLUX3_KEY_RENAMES[key]
    new_key = key
    for old_prefix, new_prefix in _FLUX3_PREFIX_MAP.items():
        if new_key.startswith(old_prefix):
            new_key = new_prefix + new_key[len(old_prefix) :]
            break
    new_key = new_key.replace(".lin.weight", ".linear.weight")
    for old_suffix, new_suffix in _FLUX3_BLOCK_KEY_MAP.items():
        if new_key.endswith(old_suffix):
            return new_key[: -len(old_suffix)] + new_suffix
    return new_key


# Verbatim from invokeai/backend/model_manager/util/model_util.py
def lora_token_vector_length(checkpoint: dict[str | int, Any]) -> Optional[int]:
    """Given a checkpoint in memory, return the lora token vector length."""

    def _get_shape_1(key: str, tensor: Any, ckpt: dict[str | int, Any]) -> Optional[int]:
        length = None
        if "." not in key:
            return length
        model_key, lora_key = key.split(".", 1)
        shape = getattr(tensor, "shape", ())
        if len(shape) < 2 and lora_key != "weight":
            return None

        if lora_key == "lora_down.weight":
            length = shape[1]
        elif lora_key in ["hada_w1_b", "hada_w2_b"]:
            length = shape[1]
        elif "lokr_" in lora_key:
            if model_key + ".lokr_w1" in ckpt:
                _lokr_w1 = ckpt[model_key + ".lokr_w1"]
            elif model_key + ".lokr_w1_b" in ckpt:
                _lokr_w1 = ckpt[model_key + ".lokr_w1_b"]
            else:
                return length

            if model_key + ".lokr_w2" in ckpt:
                _lokr_w2 = ckpt[model_key + ".lokr_w2"]
            elif model_key + ".lokr_w2_b" in ckpt:
                _lokr_w2 = ckpt[model_key + ".lokr_w2_b"]
            else:
                return length

            w1_s = getattr(_lokr_w1, "shape", ())
            w2_s = getattr(_lokr_w2, "shape", ())
            if len(w1_s) < 2 or len(w2_s) < 2:
                return None
            length = w1_s[1] * w2_s[1]
        elif lora_key == "diff":
            length = shape[1]
        elif lora_key == "weight" and "lora_unet_" not in model_key and len(shape) >= 1:
            length = shape[0]

        return length

    token_len = None
    lora_te1_length = None
    lora_te2_length = None
    for key, tensor in checkpoint.items():
        if not isinstance(key, str):
            continue
        if key.startswith("lora_unet_") and ("_attn2_to_k." in key or "_attn2_to_v." in key):
            token_len = _get_shape_1(key, tensor, checkpoint)
        elif key.startswith("lora_unet_") and ("time_emb_proj.lora_down" in key):
            # Recognizes ResNet time_emb_proj-only SDXL LoRAs (e.g. CivitAI 224641)
            token_len = _get_shape_1(key, tensor, checkpoint)
        elif key.startswith("lora_te") and "_self_attn_" in key:
            tmp_length = _get_shape_1(key, tensor, checkpoint)
            if key.startswith("lora_te_"):
                token_len = tmp_length
            elif key.startswith("lora_te1_"):
                lora_te1_length = tmp_length
            elif key.startswith("lora_te2_"):
                lora_te2_length = tmp_length

        if lora_te1_length is not None and lora_te2_length is not None:
            token_len = lora_te1_length + lora_te2_length

        if token_len is not None:
            break

    return token_len
