from ._compat import ShapeTensor as _ShapeTensor
import json

from dataclasses import dataclass, field

from typing import Any


from .flux_lora_constants import FLUX_LORA_TRANSFORMER_PREFIX

def _has_flux_layer_structure(state_dict: dict[str | int, Any]) -> bool:
    """Check if state dict has Flux-specific layer patterns (double_blocks/single_blocks)."""
    return any(
        k.startswith("diffusion_model.double_blocks.") or k.startswith("diffusion_model.single_blocks.")
        for k in state_dict.keys()
        if isinstance(k, str)
    )

def is_state_dict_likely_in_flux_aitoolkit_format(
    state_dict: dict[str | int, Any],
    metadata: dict[str, Any] | None = None,
) -> bool:
    # Always check for Flux-specific layer structure first
    # This prevents misidentifying Z-Image LoRAs (which use diffusion_model.layers.X) as Flux
    if not _has_flux_layer_structure(state_dict):
        return False

    # AIToolkit only produces standard PEFT LoRA (lora_A.weight / lora_B.weight).
    # Exclude LyCORIS algorithm variants (LoKR, LoHA, etc.) which use different weight key suffixes.
    # These are handled by the BFL PEFT converter instead.
    _LYCORIS_SUFFIXES = (
        "lokr_w1",
        "lokr_w2",
        "lokr_w1_a",
        "lokr_w1_b",
        "lokr_w2_a",
        "lokr_w2_b",
        "lokr_t2",
        "hada_w1_a",
        "hada_w1_b",
        "hada_w2_a",
        "hada_w2_b",
        "hada_t1",
        "hada_t2",
        "dora_scale",
    )
    if any(
        k.endswith((*_LYCORIS_SUFFIXES, "lora_magnitude_vector.weight", "lora_magnitude_vector", ".magnitude"))
        for k in state_dict.keys()
        if isinstance(k, str)
    ):
        return False

    if metadata:
        try:
            software = json.loads(metadata.get("software", "{}"))
        except json.JSONDecodeError:
            return False
        return software.get("name") == "ai-toolkit"

    # No metadata - if it has Flux layer structure, assume it's AI Toolkit format
    return True
