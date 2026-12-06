import re

from typing import Any, Dict, TypeVar

from .flux_lora_constants import (
    FLUX_LORA_CLIP_PREFIX,
    FLUX_LORA_T5_PREFIX,
    FLUX_LORA_TRANSFORMER_PREFIX,
)

FLUX_KOHYA_TRANSFORMER_KEY_REGEX = (
    r"lora_unet_(double_blocks|single_blocks)_(\d+)_"
    r"(img_attn|img_mlp|img_mod|txt_attn|txt_mlp|txt_mod|linear1|linear2|modulation)_?(.*)"
)

FLUX_KOHYA_NON_BLOCK_LAYERS: dict[str, str] = {
    "img_in": "img_in",
    "txt_in": "txt_in",
    "time_in_in_layer": "time_in.in_layer",
    "time_in_out_layer": "time_in.out_layer",
    "vector_in_in_layer": "vector_in.in_layer",
    "vector_in_out_layer": "vector_in.out_layer",
    "guidance_in_in_layer": "guidance_in.in_layer",
    "guidance_in_out_layer": "guidance_in.out_layer",
    "final_layer_linear": "final_layer.linear",
    "final_layer_adaLN_modulation_1": "final_layer.adaLN_modulation.1",
    "double_stream_modulation_img_lin": "double_stream_modulation_img.lin",
    "double_stream_modulation_txt_lin": "double_stream_modulation_txt.lin",
    "single_stream_modulation_lin": "single_stream_modulation.lin",
}

FLUX_KOHYA_NON_BLOCK_KEY_REGEX = (
    r"lora_unet_(?P<layer>" + "|".join(re.escape(name) for name in FLUX_KOHYA_NON_BLOCK_LAYERS) + r")(?P<suffix>\..*)?"
)

FLUX_KOHYA_CLIP_KEY_REGEX = r"lora_te1_text_model_encoder_layers_(\d+)_(mlp|self_attn)_(\w+)\.?.*"

FLUX_KOHYA_T5_KEY_REGEX = r"lora_te2_encoder_block_(\d+)_layer_(\d+)_(DenseReluDense|SelfAttention)_(\w+)_?(\w+)?\.?.*"

def is_state_dict_likely_in_flux_kohya_format(state_dict: dict[str | int, Any]) -> bool:
    """Checks if the provided state dict is likely in the Kohya FLUX LoRA format.

    This is intended to be a high-precision detector, but it is not guaranteed to have perfect precision. (A
    perfect-precision detector would require checking all keys against a whitelist and verifying tensor shapes.)

    Layers outside the blocks (`img_in`, `txt_in`, ...) are accepted, but do not identify FLUX on their own: Qwen-Image,
    SD3 and others share some of those module names, so at least one block, CLIP or T5 key must be present.
    """
    anchored = False
    for k in state_dict.keys():
        if not isinstance(k, str):
            continue
        if (
            re.match(FLUX_KOHYA_TRANSFORMER_KEY_REGEX, k)
            or re.match(FLUX_KOHYA_T5_KEY_REGEX, k)
        ):
            anchored = True
        elif re.match(FLUX_KOHYA_CLIP_KEY_REGEX, k):
            # SDXL/SD3/FLUX share identical `lora_te1_` CLIP-L keys; allow alongside FLUX keys but never anchor alone.
            continue
        elif not re.fullmatch(FLUX_KOHYA_NON_BLOCK_KEY_REGEX, k):
            return False
    return anchored
