import re

from typing import Any, Dict


from .flux_kohya_lora_conversion_utils import (
    FLUX_KOHYA_CLIP_KEY_REGEX,
    FLUX_KOHYA_T5_KEY_REGEX,
)

from .flux_lora_constants import (
    FLUX_LORA_CLIP_PREFIX,
    FLUX_LORA_T5_PREFIX,
)

from .kohya_key_utils import (
    INDEX_PLACEHOLDER,
    ParsingTree,
    insert_periods_into_kohya_key,
)

FLUX_ONETRAINER_TRANSFORMER_KEY_REGEX = (
    r"lora_transformer_(single_transformer_blocks|transformer_blocks)_(\d+)_(\w+)\.(.*)"
)

FLUX_ONETRAINER_NON_BLOCK_KEY_REGEX = (
    r"lora_transformer_(x_embedder|context_embedder|norm_out_linear|proj_out"
    r"|time_text_embed_(timestep|text|guidance)_embedder_linear_[12])\..*"
)

flux_transformer_kohya_parsing_tree: ParsingTree = {
    "transformer": {
        "x_embedder": {},
        "context_embedder": {},
        "norm_out": {"linear": {}},
        "proj_out": {},
        "time_text_embed": {
            "timestep_embedder": {"linear_1": {}, "linear_2": {}},
            "text_embedder": {"linear_1": {}, "linear_2": {}},
            "guidance_embedder": {"linear_1": {}, "linear_2": {}},
        },
        "single_transformer_blocks": {
            INDEX_PLACEHOLDER: {
                "attn": {"to_k": {}, "to_q": {}, "to_v": {}},
                "norm": {"linear": {}},
                "proj_mlp": {},
                "proj_out": {},
            }
        },
        "transformer_blocks": {
            INDEX_PLACEHOLDER: {
                "attn": {
                    "add_k_proj": {},
                    "add_q_proj": {},
                    "add_v_proj": {},
                    "to_add_out": {},
                    "to_k": {},
                    "to_out": {INDEX_PLACEHOLDER: {}},
                    "to_q": {},
                    "to_v": {},
                },
                "ff": {"net": {INDEX_PLACEHOLDER: {"proj": {}}}},
                "ff_context": {"net": {INDEX_PLACEHOLDER: {"proj": {}}}},
                "norm1": {"linear": {}},
                "norm1_context": {"linear": {}},
            }
        },
    }
}


def _is_convertible_onetrainer_block_key(key: str) -> bool:
    """True for a block key whose module the converter's parsing tree can split. FLUX.2's block names
    (`to_qkv_mlp_proj`, `ff_linear_in`, ...) and other families' do not split, and would fail at conversion."""
    if not re.match(FLUX_ONETRAINER_TRANSFORMER_KEY_REGEX, key):
        return False
    module = key.split(".", 1)[0].removeprefix("lora_")
    try:
        insert_periods_into_kohya_key(module, flux_transformer_kohya_parsing_tree)
    except ValueError:
        return False
    return True

def is_state_dict_likely_in_flux_onetrainer_format(state_dict: dict[str | int, Any]) -> bool:
    """Checks if the provided state dict is likely in the OneTrainer FLUX LoRA format.

    This is intended to be a high-precision detector, but it is not guaranteed to have perfect precision. (A
    perfect-precision detector would require checking all keys against a whitelist and verifying tensor shapes.)

    Note that OneTrainer matches the Kohya format for the CLIP and T5 models.

    The layers outside the blocks (`x_embedder`, `context_embedder`, ...) are accepted, but a state dict needs at least
    one block or T5 key as well, and a single-block key: Qwen-Image and SD3 share those module names and the
    double-block names, but have no single blocks.
    """
    anchored = False
    has_non_block = False
    has_single_block = False
    for k in state_dict.keys():
        if not isinstance(k, str):
            continue
        if (
            _is_convertible_onetrainer_block_key(k)
            or re.match(FLUX_KOHYA_T5_KEY_REGEX, k)
        ):
            anchored = True
            has_single_block = has_single_block or k.startswith("lora_transformer_single_transformer_blocks_")
        elif re.match(FLUX_KOHYA_CLIP_KEY_REGEX, k):
            continue
        elif re.fullmatch(FLUX_ONETRAINER_NON_BLOCK_KEY_REGEX, k):
            has_non_block = True
        else:
            return False
    # SD3 and Qwen-Image share FLUX's double-block names and the top-level names above, so those alone cannot tell them
    # apart. Only FLUX has single blocks, and OneTrainer's full layer filter always trains them.
    return anchored and (has_single_block or not has_non_block)
