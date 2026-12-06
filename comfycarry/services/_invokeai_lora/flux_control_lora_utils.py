import re

from typing import Any, Dict

from .flux_lora_constants import FLUX_LORA_TRANSFORMER_PREFIX

FLUX_CONTROL_TRANSFORMER_KEY_REGEX = r"(\w+\.)+(lora_A\.weight|lora_B\.weight|lora_B\.bias|scale)"

def is_state_dict_likely_flux_control(state_dict: dict[str | int, Any]) -> bool:
    """Checks if the provided state dict is likely in the FLUX Control LoRA format.

    This is intended to be a high-precision detector, but it is not guaranteed to have perfect precision. (A
    perfect-precision detector would require checking all keys against a whitelist and verifying tensor shapes.)
    """

    all_keys_match = all(
        re.match(FLUX_CONTROL_TRANSFORMER_KEY_REGEX, k) for k in state_dict.keys() if isinstance(k, str)
    )

    # Check the shape of the img_in weight, because this layer shape is modified by FLUX control LoRAs.
    lora_a_weight = state_dict.get("img_in.lora_A.weight", None)
    lora_b_bias = state_dict.get("img_in.lora_B.bias", None)
    lora_b_weight = state_dict.get("img_in.lora_B.weight", None)

    return (
        all_keys_match
        and lora_a_weight is not None
        and lora_b_bias is not None
        and lora_b_weight is not None
        and lora_a_weight.shape[1] == 128
        and lora_b_weight.shape[0] == 3072
        and lora_b_bias.shape[0] == 3072
    )
