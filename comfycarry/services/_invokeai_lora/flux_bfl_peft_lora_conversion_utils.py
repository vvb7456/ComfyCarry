from ._compat import ShapeTensor as _ShapeTensor
"""Utilities for detecting and converting FLUX LoRAs in BFL PEFT format.

This format uses BFL internal key names (double_blocks, single_blocks, etc.) with a
'diffusion_model.' prefix and PEFT-style LoRA suffixes (lora_A.weight, lora_B.weight).
LyCORIS variants (LoKR, LoHA, etc.) are also supported, using their respective weight key
suffixes (lokr_w1, lokr_w2, hada_w1_a, etc.) in place of the PEFT suffixes.

Example keys (LoRA PEFT):
    diffusion_model.double_blocks.0.img_attn.proj.lora_A.weight
    diffusion_model.double_blocks.0.img_attn.qkv.lora_B.weight
    diffusion_model.single_blocks.0.linear1.lora_A.weight

Example keys (LoKR):
    diffusion_model.double_blocks.0.img_attn.proj.lokr_w1
    diffusion_model.double_blocks.0.img_attn.proj.lokr_w2
    diffusion_model.single_blocks.0.linear1.lokr_w1

This format is used by some training tools (e.g. SimpleTuner, ComfyUI-based trainers)
and is common for FLUX.2 Klein LoRAs.
"""

import re


from typing import Dict

from .dora_magnitude_keys import DORA_MAGNITUDE_SUFFIX_TO_VALUE_KEY

from .flux_lora_constants import FLUX_LORA_TRANSFORMER_PREFIX

_BFL_PEFT_PREFIX = "diffusion_model."

_PEFT_BASE_MODEL_PREFIX = "base_model.model."

_BFL_PEFT_PREFIXES = (_BFL_PEFT_PREFIX, _PEFT_BASE_MODEL_PREFIX)

_BFL_FLUX_BLOCK_PREFIXES = (
    f"{_BFL_PEFT_PREFIX}double_blocks.",
    f"{_BFL_PEFT_PREFIX}single_blocks.",
    f"{_PEFT_BASE_MODEL_PREFIX}double_blocks.",
    f"{_PEFT_BASE_MODEL_PREFIX}single_blocks.",
)

_DOUBLE_BLOCK_RE = re.compile(r"^double_blocks\.(\d+)\.(.+)$")

_SINGLE_BLOCK_RE = re.compile(r"^single_blocks\.(\d+)\.(.+)$")

_BFL_PEFT_LORA_SUFFIXES = ("lora_A.weight", "lora_B.weight") + tuple(
    suffix.removeprefix(".") for suffix in DORA_MAGNITUDE_SUFFIX_TO_VALUE_KEY if suffix != ".dora_scale"
)

_BFL_LYCORIS_WEIGHT_SUFFIXES = (
    # LoKR
    "lokr_w1",
    "lokr_w2",
    "lokr_w1_a",
    "lokr_w1_b",
    "lokr_w2_a",
    "lokr_w2_b",
    "lokr_t2",
    # LoHA
    "hada_w1_a",
    "hada_w1_b",
    "hada_w2_a",
    "hada_w2_b",
    "hada_t1",
    "hada_t2",
    # Common to all LyCORIS algorithms
    "alpha",
    "dora_scale",
    "bias_indices",
    "bias_values",
    "bias_size",
    # Full/Diff
    "diff",
)

_BFL_ALL_WEIGHT_SUFFIXES = _BFL_PEFT_LORA_SUFFIXES + _BFL_LYCORIS_WEIGHT_SUFFIXES

_DOUBLE_BLOCK_RENAMES: dict[str, str] = {
    "img_attn.proj": "attn.to_out.0",
    "txt_attn.proj": "attn.to_add_out",
    "img_mlp.0": "ff.linear_in",
    "img_mlp.2": "ff.linear_out",
    "txt_mlp.0": "ff_context.linear_in",
    "txt_mlp.2": "ff_context.linear_out",
}

_SINGLE_BLOCK_RENAMES: dict[str, str] = {
    "linear1": "attn.to_qkv_mlp_proj",
    "linear2": "attn.to_out",
}

_NON_BLOCK_RENAMES: dict[str, str] = {
    "img_in": "x_embedder",
    "txt_in": "context_embedder",
    "double_stream_modulation_img.lin": "double_stream_modulation_img.linear",
    "double_stream_modulation_txt.lin": "double_stream_modulation_txt.linear",
    "single_stream_modulation.lin": "single_stream_modulation.linear",
    "final_layer.linear": "proj_out",
    "time_in.in_layer": "time_guidance_embed.timestep_embedder.linear_1",
    "time_in.out_layer": "time_guidance_embed.timestep_embedder.linear_2",
    # Only FLUX.2 [dev] has a guidance embedder.
    "guidance_in.in_layer": "time_guidance_embed.guidance_embedder.linear_1",
    "guidance_in.out_layer": "time_guidance_embed.guidance_embedder.linear_2",
}

_BFL_FINAL_MODULATION_KEY = "final_layer.adaLN_modulation.1"

_DIFFUSERS_FINAL_MODULATION_KEY = "norm_out.linear"

def is_state_dict_likely_in_flux_bfl_peft_format(state_dict: dict[str | int, _ShapeTensor]) -> bool:
    """Checks if the provided state dict is likely in the BFL PEFT FLUX LoRA/LyCORIS format.

    This format uses BFL key names (double_blocks, single_blocks, img_attn, etc.) with either
    PEFT LoRA suffixes (lora_A.weight, lora_B.weight) or LyCORIS algorithm suffixes (lokr_w1,
    lokr_w2, hada_w1_a, etc.). The keys may be prefixed with either 'diffusion_model.'
    (common for ComfyUI/SimpleTuner) or 'base_model.model.' (PEFT-wrapped variant).
    """
    str_keys = [k for k in state_dict.keys() if isinstance(k, str)]
    if not str_keys:
        return False

    # All keys must use recognized weight suffixes (PEFT LoRA or LyCORIS).
    all_valid_suffixes = all(k.endswith(_BFL_ALL_WEIGHT_SUFFIXES) for k in str_keys)
    if not all_valid_suffixes:
        return False

    # Must have at least some keys with FLUX block structure (double_blocks/single_blocks)
    has_flux_blocks = any(k.startswith(_BFL_FLUX_BLOCK_PREFIXES) for k in str_keys)
    if not has_flux_blocks:
        return False

    # All keys should share the same recognized prefix
    all_have_prefix = all(k.startswith(_BFL_PEFT_PREFIXES) for k in str_keys)

    return all_have_prefix
