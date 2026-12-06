"""Utilities for detecting and converting FLUX LoRAs in OneTrainer BFL format.

This format is produced by newer versions of OneTrainer and uses BFL internal key names
(double_blocks, single_blocks, img_attn, etc.) with a 'transformer.' prefix and
InvokeAI-native LoRA suffixes (lora_down.weight, lora_up.weight, alpha).

Unlike the standard BFL PEFT format (which uses 'diffusion_model.' prefix and lora_A/lora_B),
this format also has split QKV projections:
  - double_blocks.{i}.img_attn.qkv.{0,1,2} (Q, K, V separate)
  - double_blocks.{i}.txt_attn.qkv.{0,1,2} (Q, K, V separate)
  - single_blocks.{i}.linear1.{0,1,2,3} (Q, K, V, MLP separate)

Example keys:
    transformer.double_blocks.0.img_attn.qkv.0.lora_down.weight
    transformer.double_blocks.0.img_attn.qkv.0.lora_up.weight
    transformer.double_blocks.0.img_attn.qkv.0.alpha
    transformer.single_blocks.0.linear1.3.lora_down.weight
    transformer.double_blocks.0.img_mlp.0.lora_down.weight
"""

import re

from typing import Any, Dict

from .flux_lora_constants import FLUX_LORA_TRANSFORMER_PREFIX

_TRANSFORMER_PREFIX = "transformer."

_LORA_SUFFIXES = ("lora_down.weight", "lora_up.weight", "alpha")

_SPLIT_QKV_RE = re.compile(r"^(double_blocks\.\d+\.(img_attn|txt_attn)\.qkv)\.\d+$")

_SPLIT_LINEAR1_RE = re.compile(r"^(single_blocks\.\d+\.linear1)\.\d+$")

def is_state_dict_likely_in_flux_onetrainer_bfl_format(
    state_dict: dict[str | int, Any],
    metadata: dict[str, Any] | None = None,
) -> bool:
    """Checks if the provided state dict is likely in the OneTrainer BFL FLUX LoRA format.

    This format uses BFL internal key names with 'transformer.' prefix and split QKV projections.
    """
    str_keys = [k for k in state_dict.keys() if isinstance(k, str)]
    if not str_keys:
        return False

    # All keys must start with 'transformer.'
    if not all(k.startswith(_TRANSFORMER_PREFIX) for k in str_keys):
        return False

    # All keys must end with recognized LoRA suffixes.
    if not all(k.endswith(_LORA_SUFFIXES) for k in str_keys):
        return False

    # Must have BFL block structure (double_blocks or single_blocks) under transformer prefix.
    has_bfl_blocks = any(
        k.startswith("transformer.double_blocks.") or k.startswith("transformer.single_blocks.") for k in str_keys
    )
    if not has_bfl_blocks:
        return False

    # Must have split QKV pattern (qkv.0, qkv.1, qkv.2) to distinguish from other formats
    # that might use transformer. prefix in the future.
    has_split_qkv = any(".qkv.0." in k or ".qkv.1." in k or ".qkv.2." in k or ".linear1.0." in k for k in str_keys)
    if not has_split_qkv:
        return False

    return True
