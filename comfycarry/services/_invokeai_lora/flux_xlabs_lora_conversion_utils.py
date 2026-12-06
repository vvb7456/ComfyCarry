import re

from typing import Any, Dict

from .flux_lora_constants import FLUX_LORA_TRANSFORMER_PREFIX

FLUX_XLABS_KEY_REGEX = r"double_blocks\.(\d+)\.processor\.(qkv|proj)_lora([12])\.(down|up)\.weight"

def is_state_dict_likely_in_flux_xlabs_format(state_dict: dict[str | int, Any]) -> bool:
    """Checks if the provided state dict is likely in the xlabs FLUX LoRA format.

    The xlabs format is characterized by keys matching the pattern:
    double_blocks.{block_idx}.processor.{qkv|proj}_lora{1|2}.{down|up}.weight

    Where:
    - lora1 corresponds to the image attention stream (img_attn)
    - lora2 corresponds to the text attention stream (txt_attn)
    """
    if not state_dict:
        return False

    # Check that all keys match the xlabs pattern
    for key in state_dict.keys():
        if not isinstance(key, str):
            continue
        if not re.match(FLUX_XLABS_KEY_REGEX, key):
            return False

    # Ensure we have at least some valid keys
    return any(isinstance(k, str) and re.match(FLUX_XLABS_KEY_REGEX, k) for k in state_dict.keys())
