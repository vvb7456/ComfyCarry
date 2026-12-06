"""Faithful zero-PyTorch port of InvokeAI's `lora_families.py` recognition pipeline.

Upstream source: invoke-ai/InvokeAI (main) `invokeai/backend/patches/lora_conversions/lora_families.py`
and its family `*_lora_constants.py` / `formats.py` probes.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from dataclasses import dataclass, field
from functools import cached_property
from typing import Any

from ._compat import (
    BaseModelType,
    Flux2VariantType,
    FluxLoRAFormat,
    ModelType,
    ShapeTensor,
    WanLoRAVariantType,
    lora_token_vector_length,
)
from .anima_lora_constants import (
    anima_width_violation,
    has_cosmos_dit_kohya_keys,
    has_cosmos_dit_kohya_keys_strict,
    has_cosmos_dit_peft_keys,
    has_cosmos_dit_peft_keys_strict,
)
from .ernie_image_lora_constants import (
    has_ernie_image_markers,
    is_ernie_image_lora,
    split_ernie_image_lora_key,
)
from .ernie_image_lora_conversion_utils import ernie_image_lora_defect
from .flux2_lora_constants import flux2_lora_variant, is_flux2_lora_state_dict
from .flux3_lora_constants import (
    describe_refusal as describe_flux3_lora_refusal,
    has_flux3_lora_keys,
    misshapen_flux3_layers,
    read_flux3_lora_keys,
)
from .flux_control_lora_utils import is_state_dict_likely_flux_control
from .formats import flux_format_from_state_dict
from .ideogram4_lora_constants import (
    has_ideogram4_lora_keys,
    ideogram4_lora_refusal,
    patches_ideogram4_width,
    split_ideogram4_lora_key,
)
from .krea2_lora_constants import (
    has_complete_lokr_layer,
    has_complete_lora_pair,
    has_krea2_lora_keys,
    is_krea2_control_lora_state_dict,
    lokr_layers_are_all_complete,
    lora_weight_keys_are_all_paired,
)
from .ltx2_lora_constants import (
    has_ltx2_lora_keys,
    has_non_ltx2_architecture_keys,
    has_unsupported_ltx2_lora_variant_keys,
)
from .lycoris_flat_lora_constants import LycorisFlatFamily, lycoris_flat_family
from .minimax_h3_lora_constants import (
    find_minimax_h3_lora_defect,
    has_minimax_h3_lora_keys,
    has_non_minimax_h3_architecture_keys,
    has_unsupported_minimax_h3_lora_variant_keys,
)
from .moss_image_lora_constants import (
    describe_refusal as describe_moss_image_lora_refusal,
    has_moss_image_lora_keys,
    unsupported_keys as moss_image_unsupported_lora_keys,
)
from .peft_adapter_utils import peft_scale
from .qwen_image_2_1_lora_constants import (
    has_qwen_image21_lora_keys,
    unsupported_keys as qwen_image_21_unsupported_lora_keys,
)
from .qwen_image_lora_constants import (
    NON_QWEN_IMAGE_BLOCK_PREFIXES,
    QWEN_IMAGE_LORA_KEY_PREFIXES,
    QWEN_IMAGE_LYCORIS_ONLY_SUFFIXES,
    QWEN_IMAGE_ONLY_MODULE_RE,
    has_attn1_keys,
    has_flattened_qwen_image_lora_keys,
    has_prefixed_qwen_image_lora_keys,
    is_not_a_qwen_image_lora,
)
from .sd3_lora_constants import (
    is_sd3_lora,
    is_sd3_named_without_width,
    sd3_lora_refusal,
)
from .sd_lora_constants import (
    SD_LORA_KEY_PREFIXES,
    SD_LORA_KEY_SUFFIXES,
    state_dict_looks_like_sdxl_unet_lora,
)
from .wan_lora_constants import (
    detect_wan_lora_variant,
    has_non_wan_architecture_keys,
    has_wan_kohya_keys,
    has_wan_peft_keys,
)
from .z_image_lora_constants import Z_IMAGE_LORA_KEY_PREFIXES
from .z_image_lora_conversion_utils import is_state_dict_likely_z_image_kohya_lora

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class LoRARefusal:
    reason: str
    final: bool = False


class LoRAProbe:
    def __init__(self, state_dict: dict[str | int, Any], metadata: dict[str, Any]):
        self.state_dict = state_dict
        self.metadata = metadata

    @cached_property
    def keys(self) -> list[str]:
        return [k for k in self.state_dict.keys() if isinstance(k, str)]

    def has_key_starting_with(self, prefixes: tuple[str, ...]) -> bool:
        return any(k.startswith(prefixes) for k in self.keys)

    def has_key_ending_with(self, suffixes: tuple[str, ...]) -> bool:
        return any(k.endswith(suffixes) for k in self.keys)

    @cached_property
    def flux_format(self) -> FluxLoRAFormat | None:
        return flux_format_from_state_dict(self.state_dict, self.metadata)

    @cached_property
    def flat_family(self) -> LycorisFlatFamily | None:
        return lycoris_flat_family(self.state_dict)


@dataclass(frozen=True)
class LoRAFamily:
    name: str
    type: ModelType
    bases: tuple[BaseModelType, ...]
    owns: Callable[[LoRAProbe], bool]
    judge: Callable[[LoRAProbe], BaseModelType | LoRARefusal]


@dataclass
class LoRARecognition:
    family: LoRAFamily
    _probe: LoRAProbe = field(repr=False)

    @cached_property
    def verdict(self) -> BaseModelType | LoRARefusal:
        return self.family.judge(self._probe)


_LOW_RANK_SUFFIXES = ("lora_A.weight", "lora_B.weight", "lora_down.weight", "lora_up.weight")
_LOW_RANK_OR_DORA_SUFFIXES = (*_LOW_RANK_SUFFIXES, "dora_scale")


def _accept(base: BaseModelType) -> Callable[[LoRAProbe], BaseModelType]:
    return lambda _probe: base


def _peft_scale_refusal(metadata: dict[str, Any], family: str) -> LoRARefusal | None:
    try:
        peft_scale(metadata, family=family)
    except ValueError as e:
        return LoRARefusal(str(e), final=True)
    return None


def _judge_flux3(p: LoRAProbe) -> BaseModelType | LoRARefusal:
    keys = read_flux3_lora_keys(p.state_dict)
    refused = {**keys.refused, **misshapen_flux3_layers(p.state_dict, keys)}
    if refused:
        return LoRARefusal(describe_flux3_lora_refusal(refused), final=True)
    return _peft_scale_refusal(p.metadata, "FLUX.3") or BaseModelType.Flux3


def _owns_flux(p: LoRAProbe) -> bool:
    return p.flux_format is not None or p.flat_family in ("flux1", "flux2")


def _judge_flux(p: LoRAProbe) -> BaseModelType:
    if p.flux_format is not None:
        return BaseModelType.Flux2 if is_flux2_lora_state_dict(p.state_dict) else BaseModelType.Flux
    return BaseModelType.Flux2 if p.flat_family == "flux2" else BaseModelType.Flux


def _judge_moss_image(p: LoRAProbe) -> BaseModelType | LoRARefusal:
    refused = moss_image_unsupported_lora_keys(p.state_dict)
    if refused:
        return LoRARefusal(describe_moss_image_lora_refusal(refused), final=True)
    return _peft_scale_refusal(p.metadata, "MOSS-Image") or BaseModelType.MossImage


def _judge_ernie_image(p: LoRAProbe) -> BaseModelType | LoRARefusal:
    if not is_ernie_image_lora(p.keys):
        return LoRARefusal("model does not match ERNIE-Image LoRA heuristics")
    if not any(split_ernie_image_lora_key(k) is not None for k in p.keys):
        return LoRARefusal("model has ERNIE-Image module names but no LoRA tensors")
    refusal = ernie_image_lora_defect(p.state_dict)
    if refusal is not None:
        return LoRARefusal(f"ERNIE-Image LoRA cannot be applied: {refusal}", final=True)
    return BaseModelType.ErnieImage


def _judge_ideogram4(p: LoRAProbe) -> BaseModelType | LoRARefusal:
    if not has_ideogram4_lora_keys(p.state_dict):
        return LoRARefusal("model does not match Ideogram 4 LoRA heuristics")
    if not any(split_ideogram4_lora_key(k) is not None for k in p.keys):
        return LoRARefusal("model has Ideogram 4 module names but no LoRA tensors")
    refusal = ideogram4_lora_refusal(p.state_dict)
    if refusal is not None:
        return LoRARefusal(f"Ideogram 4 LoRA cannot be applied: {refusal}", final=True)
    return BaseModelType.Ideogram4


def _judge_sd3(p: LoRAProbe) -> BaseModelType | LoRARefusal:
    if not is_sd3_lora(p.state_dict):
        return LoRARefusal("SD 3 LoRA lacks complete layer widths", final=True)
    refusal = sd3_lora_refusal(p.state_dict)
    if refusal is not None:
        return LoRARefusal(f"SD 3 LoRA cannot be applied: {refusal}", final=True)
    return BaseModelType.StableDiffusion3


def _judge_ltx2(p: LoRAProbe) -> BaseModelType | LoRARefusal:
    if has_unsupported_ltx2_lora_variant_keys(p.keys):
        return LoRARefusal("LTX-2 unsupported LoRA variant")
    if not p.has_key_ending_with(_LOW_RANK_SUFFIXES) or has_non_ltx2_architecture_keys(p.keys):
        return LoRARefusal("model does not match LTX-2 LoRA heuristics")
    return BaseModelType.LTX2


def _judge_minimax_h3(p: LoRAProbe) -> BaseModelType | LoRARefusal:
    if has_non_minimax_h3_architecture_keys(p.keys):
        return LoRARefusal("model does not match MiniMax H3 LoRA heuristics")
    if has_unsupported_minimax_h3_lora_variant_keys(p.keys):
        return LoRARefusal("MiniMax H3 unsupported LoRA variant")
    defect = find_minimax_h3_lora_defect(p.keys)
    if defect is not None:
        return LoRARefusal(f"malformed MiniMax H3 LoRA: {defect}")
    return BaseModelType.MiniMaxH3


def _judge_krea2(p: LoRAProbe) -> BaseModelType | LoRARefusal:
    if not (has_complete_lora_pair(p.state_dict) or has_complete_lokr_layer(p.state_dict)):
        return LoRARefusal("model does not match Krea-2 LoRA heuristics")
    if not lora_weight_keys_are_all_paired(p.state_dict):
        return LoRARefusal("Krea-2 LoRA has incomplete lora_A/B pair")
    if not lokr_layers_are_all_complete(p.state_dict):
        return LoRARefusal("Krea-2 LoRA has incomplete LoKr module")
    return BaseModelType.Krea2


def _judge_qwen_image21(p: LoRAProbe) -> BaseModelType | LoRARefusal:
    if qwen_image_21_unsupported_lora_keys(p.state_dict):
        return LoRARefusal("model does not match Qwen-Image-2.1 LoRA heuristics")
    return BaseModelType.QwenImage21


def _owns_anima(p: LoRAProbe) -> bool:
    return has_cosmos_dit_kohya_keys_strict(p.keys) or has_cosmos_dit_peft_keys_strict(p.keys)


def _judge_anima(p: LoRAProbe) -> BaseModelType | LoRARefusal:
    if not p.has_key_ending_with((*_LOW_RANK_OR_DORA_SUFFIXES, ".lokr_w1", ".lokr_w2")):
        return LoRARefusal("model does not match Anima LoRA heuristics")
    if violation := anima_width_violation(p.state_dict):
        return LoRARefusal(f"model does not match Anima LoRA heuristics: {violation}")
    return BaseModelType.Anima


def _owns_wan(p: LoRAProbe) -> bool:
    return has_wan_kohya_keys(p.keys) or has_wan_peft_keys(p.keys) or p.flat_family == "wan"


def _judge_wan(p: LoRAProbe) -> BaseModelType | LoRARefusal:
    if not p.has_key_ending_with((*_LOW_RANK_OR_DORA_SUFFIXES, ".lokr_w1", ".lokr_w2")):
        return LoRARefusal("model does not match Wan LoRA heuristics")
    if has_non_wan_architecture_keys(p.keys):
        return LoRARefusal("model does not match Wan LoRA heuristics")
    return BaseModelType.Wan


def _z_image_by_name(p: LoRAProbe) -> bool:
    return is_state_dict_likely_z_image_kohya_lora(p.state_dict) or p.flat_family == "z_image"


def _owns_z_image(p: LoRAProbe) -> bool:
    return _z_image_by_name(p) or p.has_key_starting_with(Z_IMAGE_LORA_KEY_PREFIXES)


def _judge_z_image(p: LoRAProbe) -> BaseModelType | LoRARefusal:
    if _z_image_by_name(p) or p.has_key_ending_with(_LOW_RANK_OR_DORA_SUFFIXES):
        return BaseModelType.ZImage
    return LoRARefusal("model does not match Z-Image LoRA heuristics")


def _owns_qwen_image(p: LoRAProbe) -> bool:
    return (
        p.has_key_starting_with(QWEN_IMAGE_LORA_KEY_PREFIXES)
        or has_prefixed_qwen_image_lora_keys(p.state_dict)
        or has_flattened_qwen_image_lora_keys(p.state_dict)
    )


def _judge_qwen_image(p: LoRAProbe) -> BaseModelType | LoRARefusal:
    has_lora_suffix = p.has_key_ending_with((*_LOW_RANK_OR_DORA_SUFFIXES, "lokr_w1", "lokr_w2")) or (
        p.has_key_ending_with(QWEN_IMAGE_LYCORIS_ONLY_SUFFIXES)
        and any(QWEN_IMAGE_ONLY_MODULE_RE.search(key) for key in p.keys)
    )
    if not has_lora_suffix:
        return LoRARefusal("model does not match Qwen-Image LoRA heuristics")
    if has_attn1_keys(p.state_dict):
        return LoRARefusal("model names `attn1`, which Qwen-Image does not have")
    if (not_qwen := is_not_a_qwen_image_lora(p.state_dict)) is not None:
        return LoRARefusal(f"model is not a Qwen-Image LoRA: {not_qwen}")
    if p.has_key_starting_with(NON_QWEN_IMAGE_BLOCK_PREFIXES):
        return LoRARefusal("model has non-Qwen-Image block prefixes")
    # Flux.1 and Qwen-Image share identical 3072-wide `transformer_blocks.N.attn.*` keys;
    # require at least one Qwen-Image-only module (img_mod/txt_mod/img_mlp/txt_mlp) to avoid
    # misclassifying Flux.1 attention-only diffusers LoRAs as Qwen-Image.
    if not any(QWEN_IMAGE_ONLY_MODULE_RE.search(key) for key in p.keys):
        return LoRARefusal("no Qwen-Image-exclusive module (ambiguous with 3072-wide Flux.1 attention LoRA)")
    return BaseModelType.QwenImage


def _owns_stable_diffusion(p: LoRAProbe) -> bool:
    return p.has_key_starting_with(SD_LORA_KEY_PREFIXES) or p.has_key_ending_with(SD_LORA_KEY_SUFFIXES)


def _judge_stable_diffusion(p: LoRAProbe) -> BaseModelType | LoRARefusal:
    if has_cosmos_dit_kohya_keys(p.keys) or has_cosmos_dit_peft_keys(p.keys):
        return LoRARefusal("model names Cosmos DiT blocks, which Stable Diffusion does not have")
    if p.flat_family == "sdxl":
        return BaseModelType.StableDiffusionXL
    token_vector_length = lora_token_vector_length(p.state_dict)
    if token_vector_length == 768:
        return BaseModelType.StableDiffusion1
    if token_vector_length == 1024:
        return BaseModelType.StableDiffusion2
    if token_vector_length in (1280, 2048):
        return BaseModelType.StableDiffusionXL
    if state_dict_looks_like_sdxl_unet_lora(p.state_dict):
        return BaseModelType.StableDiffusionXL
    return LoRARefusal(f"unrecognized token vector length {token_vector_length}")


# Exact InvokeAI family precedence table
LORA_FAMILIES: tuple[LoRAFamily, ...] = (
    LoRAFamily("FLUX Control", ModelType.ControlLoRa, (BaseModelType.Flux,),
               owns=lambda p: is_state_dict_likely_flux_control(p.state_dict), judge=_accept(BaseModelType.Flux)),
    LoRAFamily("Krea-2 Control", ModelType.ControlLoRa, (BaseModelType.Krea2,),
               owns=lambda p: is_krea2_control_lora_state_dict(p.state_dict), judge=_accept(BaseModelType.Krea2)),
    LoRAFamily("FLUX.3", ModelType.LoRA, (BaseModelType.Flux3,),
               owns=lambda p: has_flux3_lora_keys(p.state_dict), judge=_judge_flux3),
    LoRAFamily("FLUX", ModelType.LoRA, (BaseModelType.Flux, BaseModelType.Flux2),
               owns=_owns_flux, judge=_judge_flux),
    LoRAFamily("MOSS-Image", ModelType.LoRA, (BaseModelType.MossImage,),
               owns=lambda p: has_moss_image_lora_keys(p.state_dict), judge=_judge_moss_image),
    LoRAFamily("ERNIE-Image", ModelType.LoRA, (BaseModelType.ErnieImage,),
               owns=lambda p: has_ernie_image_markers(p.keys), judge=_judge_ernie_image),
    LoRAFamily("Ideogram 4", ModelType.LoRA, (BaseModelType.Ideogram4,),
               owns=lambda p: patches_ideogram4_width(p.state_dict), judge=_judge_ideogram4),
    LoRAFamily("SD 3", ModelType.LoRA, (BaseModelType.StableDiffusion3,),
               owns=lambda p: is_sd3_lora(p.state_dict) or is_sd3_named_without_width(p.state_dict), judge=_judge_sd3),
    LoRAFamily("LTX-2", ModelType.LoRA, (BaseModelType.LTX2,),
               owns=lambda p: has_ltx2_lora_keys(p.keys), judge=_judge_ltx2),
    LoRAFamily("MiniMax H3", ModelType.LoRA, (BaseModelType.MiniMaxH3,),
               owns=lambda p: has_minimax_h3_lora_keys(p.keys), judge=_judge_minimax_h3),
    LoRAFamily("Krea-2", ModelType.LoRA, (BaseModelType.Krea2,),
               owns=lambda p: has_krea2_lora_keys(p.state_dict), judge=_judge_krea2),
    LoRAFamily("Qwen-Image-2.1", ModelType.LoRA, (BaseModelType.QwenImage21,),
               owns=lambda p: has_qwen_image21_lora_keys(p.state_dict), judge=_judge_qwen_image21),
    LoRAFamily("Anima", ModelType.LoRA, (BaseModelType.Anima,),
               owns=_owns_anima, judge=_judge_anima),
    LoRAFamily("Wan", ModelType.LoRA, (BaseModelType.Wan,),
               owns=_owns_wan, judge=_judge_wan),
    LoRAFamily("Z-Image", ModelType.LoRA, (BaseModelType.ZImage,),
               owns=_owns_z_image, judge=_judge_z_image),
    LoRAFamily("Qwen-Image", ModelType.LoRA, (BaseModelType.QwenImage,),
               owns=_owns_qwen_image, judge=_judge_qwen_image),
    LoRAFamily("Stable Diffusion", ModelType.LoRA,
               (BaseModelType.StableDiffusion1, BaseModelType.StableDiffusion2, BaseModelType.StableDiffusionXL),
               owns=_owns_stable_diffusion, judge=_judge_stable_diffusion),
)


def recognize_lora(state_dict: dict[str | int, Any], metadata: dict[str, Any]) -> LoRARecognition | None:
    probe = LoRAProbe(state_dict, metadata)
    for family in LORA_FAMILIES:
        try:
            owns = family.owns(probe)
        except Exception as e:
            logger.debug("LoRA fingerprint check failed for %s: %s", family.name, e)
            return None
        if owns:
            return LoRARecognition(family, probe)
    return None


_BASE_TO_CC_ARCH: dict[BaseModelType, str] = {
    BaseModelType.StableDiffusion1: "sd15",
    BaseModelType.StableDiffusion2: "sd21",
    BaseModelType.StableDiffusionXL: "sdxl",
    BaseModelType.StableDiffusion3: "sd3",
    BaseModelType.Flux: "flux",
    BaseModelType.Flux2: "flux2",
    BaseModelType.Flux3: "flux3",
    BaseModelType.Anima: "anima",
    BaseModelType.Wan: "wan",
    BaseModelType.ZImage: "zimage",
    BaseModelType.QwenImage: "qwen",
    BaseModelType.QwenImage21: "qwen_image21",
    BaseModelType.Krea2: "krea2",
    BaseModelType.MiniMaxH3: "minimax_h3",
    BaseModelType.LTX2: "ltxv",
    BaseModelType.ErnieImage: "ernie",
    BaseModelType.MossImage: "moss_image",
    BaseModelType.Ideogram4: "ideogram4",
}

_FLUX2_VARIANT_TO_CC_ARCH: dict[Flux2VariantType, str] = {
    Flux2VariantType.Klein4B: "flux2_klein4b",
    Flux2VariantType.Klein4BBase: "flux2_klein4b",
    Flux2VariantType.Klein9B: "flux2_klein9b",
    Flux2VariantType.Klein9BBase: "flux2_klein9b",
    Flux2VariantType.Dev: "flux2_dev",
}


def _detect_zimage_vs_lumina2_width(state_dict: dict[str | int, Any]) -> int | None:
    """InvokeAI does not support Lumina2; check attention input width (3840 vs 2304) to avoid
    misclassifying Lumina2 LoRAs as Z-Image."""
    for key, tensor in state_dict.items():
        if not isinstance(key, str):
            continue
        if not ("layers." in key or "layers_" in key):
            continue
        if not any(tok in key for tok in ("attention.qkv", "attention.out", "attention.to_q", "attention.to_out", "attention_qkv", "attention_out", "attention_to_q")):
            continue
        shape = getattr(tensor, "shape", ())
        if len(shape) != 2:
            continue
        if key.endswith((".lora_A.weight", ".lora_down.weight", ".hada_w1_b", ".hada_w2_b")):
            return int(shape[1])
    return None


def detect_lora_arch(
    keys: set[str],
    shapes: dict[str, tuple[int, ...]] | None = None,
    metadata: dict[str, Any] | None = None,
) -> str:
    """Run InvokeAI's LoRA family recognizer over shape-only state_dict and map to ComfyCarry arch."""
    shape_map = shapes or {}
    state_dict: dict[str | int, Any] = {
        k: ShapeTensor(shape_map.get(k, ()))
        for k in keys
    }
    meta = dict(metadata) if isinstance(metadata, dict) else {}

    rec = recognize_lora(state_dict, meta)
    if rec is None:
        return "unknown"
    verdict = rec.verdict
    if isinstance(verdict, LoRARefusal):
        return "unknown"

    if verdict == BaseModelType.Flux2:
        variant = flux2_lora_variant(state_dict)
        if variant is not None and variant in _FLUX2_VARIANT_TO_CC_ARCH:
            return _FLUX2_VARIANT_TO_CC_ARCH[variant]
        return "flux2"

    if verdict == BaseModelType.Wan:
        variant = detect_wan_lora_variant(state_dict)
        if variant == WanLoRAVariantType.Wan5B:
            return "wan22_5b"
        return "wan"

    if verdict == BaseModelType.ZImage:
        # Distinguish Z-Image (3840) vs Lumina2 (2304); refuse unknown custom layers.* with non-Z-Image modules
        width = _detect_zimage_vs_lumina2_width(state_dict)
        if width == 2304:
            return "lumina2"
        if width == 3840:
            return "zimage"
        # Require at least one genuine S3-DiT module name (attention / feed_forward / adaLN_modulation / refiner)
        if not any(
            tok in k
            for k in keys
            for tok in ("attention", "feed_forward", "adaLN_modulation", "noise_refiner", "context_refiner")
        ):
            return "unknown"
        return "zimage"

    if verdict == BaseModelType.MiniMaxH3:
        # ComfyCarry distinguishes video (minimax_h3) vs image (minimax_h3_image).
        # Only lock to video when audio keys are present; otherwise leave unknown for whitelist/metadata/path.
        if any("audio_" in k or "audio_out" in k for k in keys):
            return "minimax_h3"
        return "unknown"

    return _BASE_TO_CC_ARCH.get(verdict, "unknown")
