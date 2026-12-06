from ._compat import ShapeTensor as _ShapeTensor
from typing import Dict

from .flux_lora_constants import (
    FLUX_LORA_CLIP_PREFIX,
    FLUX_LORA_T5_PREFIX,
    FLUX_LORA_TRANSFORMER_PREFIX,
)

def is_state_dict_likely_in_flux_diffusers_format(state_dict: dict[str | int, _ShapeTensor]) -> bool:
    """Checks if the provided state dict is likely in the Diffusers FLUX LoRA format.

    This detects both Flux.1 diffusers format (separate to_q/to_k/to_v, ff.net.0.proj) and
    Flux2 Klein diffusers format (fused to_qkv_mlp_proj, ff.linear_in).

    This is intended to be a reasonably high-precision detector, but it is not guaranteed to have perfect precision. (A
    perfect-precision detector would require checking all keys against a whitelist and verifying tensor shapes.)
    """
    # Check that all keys are LoRA weight keys (either PEFT or standard format).
    # Some LoRAs use a mix of formats (PEFT for some layers, standard for others).
    _LORA_SUFFIXES = ("lora_A.weight", "lora_B.weight", "lora.down.weight", "lora.up.weight")
    all_keys_are_lora = all(k.endswith(_LORA_SUFFIXES) for k in state_dict.keys() if isinstance(k, str))
    if not all_keys_are_lora:
        return False

    # --- Flux.1 diffusers key patterns (separate Q/K/V, ff.net.0.proj) ---
    # Check if keys use transformer prefix
    flux1_transformer_keys = [
        "transformer.single_transformer_blocks.0.attn.to_q.lora_A.weight",
        "transformer.single_transformer_blocks.0.attn.to_q.lora_B.weight",
        "transformer.transformer_blocks.0.attn.add_q_proj.lora_A.weight",
        "transformer.transformer_blocks.0.attn.add_q_proj.lora_B.weight",
    ]
    flux1_transformer_present = all(k in state_dict for k in flux1_transformer_keys)

    # Check if keys use base_model.model prefix
    flux1_base_model_keys = [
        "base_model.model.single_transformer_blocks.0.attn.to_q.lora_A.weight",
        "base_model.model.single_transformer_blocks.0.attn.to_q.lora_B.weight",
        "base_model.model.transformer_blocks.0.attn.add_q_proj.lora_A.weight",
        "base_model.model.transformer_blocks.0.attn.add_q_proj.lora_B.weight",
    ]
    flux1_base_model_present = all(k in state_dict for k in flux1_base_model_keys)

    if flux1_transformer_present or flux1_base_model_present:
        return True

    # --- Flux2 Klein diffusers key patterns (fused QKV+MLP, ff.linear_in) ---
    # These use Flux2Transformer2DModel naming which differs from Flux.1.
    # An empty prefix is supported because some trainers (e.g. PEFT-style LoRAs from
    # Modelscope/MuseAI Klein 9B finetunes) save keys at the top level without any
    # `transformer.` or `base_model.model.` wrapper.
    for prefix in ["transformer.", "base_model.model.", ""]:
        has_single = any(
            k.startswith(f"{prefix}single_transformer_blocks.") and "to_qkv_mlp_proj" in k for k in state_dict
        )
        has_double = any(k.startswith(f"{prefix}transformer_blocks.") for k in state_dict if isinstance(k, str))
        if has_single or has_double:
            # Verify it's actually Flux2 naming by checking for a Flux2-specific key pattern.
            # Flux2 uses ff.linear_in (not ff.net.0.proj) and attn.to_add_out (not attn.to_add_out in Flux.1 too,
            # but fused to_qkv_mlp_proj is unique to Flux2).
            has_flux2_keys = any(
                ("to_qkv_mlp_proj" in k or "ff.linear_in" in k or "ff_context.linear_in" in k)
                for k in state_dict
                if isinstance(k, str)
            )
            if has_flux2_keys:
                return True

    return False

def is_state_dict_flux2_diffusers_format(state_dict: dict[str | int, _ShapeTensor]) -> bool:
    """Checks if the state dict uses Flux2 Klein native diffusers naming (not Flux.1 diffusers naming).

    Returns True only for Flux2 Klein diffusers format (to_qkv_mlp_proj, ff.linear_in, etc.),
    NOT for Flux.1 diffusers format (to_q/to_k/to_v, ff.net.0.proj).
    """
    str_keys = [k for k in state_dict.keys() if isinstance(k, str)]
    return any("to_qkv_mlp_proj" in k or "ff.linear_in" in k or "ff_context.linear_in" in k for k in str_keys)
