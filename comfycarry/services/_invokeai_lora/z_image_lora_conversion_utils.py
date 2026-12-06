from ._compat import ShapeTensor as _ShapeTensor
"""Z-Image LoRA conversion utilities.

Z-Image uses S3-DiT transformer architecture with Qwen3 text encoder.
LoRAs for Z-Image typically follow the diffusers PEFT format or Kohya format.
"""

import re

from typing import Any, Dict

from .dora_magnitude_keys import (
    DORA_MAGNITUDE_SUFFIX_TO_VALUE_KEY,
    DORA_MAGNITUDE_VALUE_KEYS,
)

from .z_image_lora_constants import (
    Z_IMAGE_LORA_QWEN3_PREFIX,
    Z_IMAGE_LORA_TRANSFORMER_PREFIX,
)

Z_IMAGE_KOHYA_TRANSFORMER_KEY_REGEX = (
    r"lora_unet__(layers|context_refiner|noise_refiner)_(\d+)_(attention|feed_forward)_(to_k|to_q|to_v|w1|w2|w3)"
)

def is_state_dict_likely_z_image_kohya_lora(state_dict: dict[str | int, Any]) -> bool:
    """Checks if the provided state dict is likely a Z-Image LoRA in Kohya format.

    Kohya Z-Image LoRAs have keys like:
    - lora_unet__layers_0_attention_to_k.lora_down.weight
    - lora_unet__context_refiner_0_feed_forward_w1.alpha
    - lora_unet__noise_refiner_1_attention_to_v.lora_up.weight
    """
    return any(
        isinstance(k, str) and re.match(Z_IMAGE_KOHYA_TRANSFORMER_KEY_REGEX, k.split(".")[0]) for k in state_dict.keys()
    )

def is_state_dict_likely_z_image_lora(state_dict: dict[str | int, _ShapeTensor]) -> bool:
    """Checks if the provided state dict is likely a Z-Image LoRA.

    Z-Image LoRAs can have keys for transformer and/or Qwen3 text encoder.
    They may use various prefixes depending on the training framework.
    """
    if is_state_dict_likely_z_image_kohya_lora(state_dict):
        return True

    str_keys = [k for k in state_dict.keys() if isinstance(k, str)]

    # Check for Z-Image transformer keys (S3-DiT architecture)
    # Various training frameworks use different prefixes
    has_transformer_keys = any(
        k.startswith(
            (
                "transformer.",
                "base_model.model.transformer.",
                "diffusion_model.",
            )
        )
        for k in str_keys
    )

    # Check for Qwen3 text encoder keys
    has_qwen3_keys = any(k.startswith(("text_encoder.", "base_model.model.text_encoder.")) for k in str_keys)

    return has_transformer_keys or has_qwen3_keys
