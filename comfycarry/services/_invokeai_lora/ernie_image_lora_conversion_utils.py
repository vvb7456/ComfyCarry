"""Zero-PyTorch port of InvokeAI's ``ernie_image_lora_conversion_utils.py`` validation probe.

Provides ``ernie_image_lora_defect(state_dict)`` for shape, alpha, Tucker core,
mixed layer type, and half-pair checks without importing PyTorch.
"""

from typing import Any

from ._compat import ShapeTensor
from .ernie_image_lora_constants import (
    ERNIE_IMAGE_LORA_KEY_PREFIXES,
    ernie_image_lora_refusal,
    ernie_image_weight_shape,
    split_ernie_image_lora_key,
)
from .flux3_lora_constants import update_shape


def ernie_image_lora_defect(state_dict: dict[str | int, Any]) -> str | None:
    """Why this file cannot be applied, or ``None`` if every layer converts and fits its module."""
    refusal = ernie_image_lora_refusal([k for k in state_dict.keys() if isinstance(k, str)])
    if refusal is not None:
        return refusal
    try:
        for layer_path, values in _group_by_layer(state_dict).items():
            _validate_layer(layer_path, values)
            _check_alpha(layer_path, values)
            _check_update_shape(layer_path, values)
    except ValueError as e:
        return str(e)
    return None


def _validate_layer(layer_path: str, values: dict[str, Any]) -> None:
    kinds = {
        "lora": "lora_A.weight" in values or "lora_down.weight" in values,
        "hada": any(k.startswith("hada_") for k in values),
        "lokr": any(k.startswith("lokr_") for k in values),
    }
    if sum(kinds.values()) > 1:
        raise ValueError(
            f"ERNIE-Image LoRA layer {layer_path!r} mixes layer types (has {sorted(values)}); "
            "only one of low-rank, LoHA or LoKR per module can be applied."
        )
    if sum(kinds.values()) == 0:
        raise ValueError(
            f"ERNIE-Image LoRA layer {layer_path!r} is incomplete or inconsistent (has {sorted(values)})"
        )

    normalized = _normalize_lora_param_names(values)
    if kinds["lora"]:
        down = normalized.get("lora_down.weight")
        up = normalized.get("lora_up.weight")
        if down is None or up is None or down.ndim < 2 or up.ndim < 2 or down.shape[0] != up.shape[1]:
            raise ValueError(
                f"ERNIE-Image LoRA layer {layer_path!r} is incomplete or inconsistent (has {sorted(values)})"
            )
    elif kinds["hada"]:
        required = ("hada_w1_a", "hada_w1_b", "hada_w2_a", "hada_w2_b")
        if not all(k in values for k in required):
            raise ValueError(
                f"ERNIE-Image LoRA layer {layer_path!r} is incomplete or inconsistent (has {sorted(values)})"
            )
        if ("hada_t1" in values) != ("hada_t2" in values):
            raise ValueError(
                f"ERNIE-Image LoRA layer {layer_path!r} has lone Tucker core (has {sorted(values)})"
            )
    elif kinds["lokr"]:
        for operand in ("lokr_w1", "lokr_w2"):
            whole = operand in values
            factored = {f"{operand}_a", f"{operand}_b"} & values.keys()
            if not ((whole and not factored) or (not whole and len(factored) == 2)):
                raise ValueError(
                    f"ERNIE-Image LoRA layer {layer_path!r} has incomplete LoKR operand {operand} "
                    f"(has {sorted(values)})"
                )


def _check_alpha(layer_path: str, values: dict[str, Any]) -> None:
    alpha = values.get("alpha")
    if alpha is not None and alpha.numel() != 1:
        raise ValueError(
            f"ERNIE-Image LoRA layer {layer_path!r} is incomplete or inconsistent: its alpha holds "
            f"{alpha.numel()} values, not one."
        )


def _tucker_update_shape(layer_path: str, values: dict[str, Any]) -> tuple[int, ...] | None:
    is_loha = "hada_t1" in values
    is_lokr = "lokr_t2" in values and "lokr_w2" not in values
    if not is_loha and not is_lokr:
        return None

    def refuse(why: str) -> ValueError:
        return ValueError(f"ERNIE-Image LoRA layer {layer_path!r} has inconsistent Tucker factors: {why}.")

    def core_product(core: Any, a: Any, b: Any) -> tuple[int, ...]:
        if core.ndim != 4 or a.ndim != 2 or b.ndim != 2:
            raise refuse(
                f"expected a 4-D core and two matrices, got {tuple(core.shape)}, {tuple(a.shape)}, {tuple(b.shape)}"
            )
        if a.shape[0] != core.shape[0] or b.shape[0] != core.shape[1]:
            raise refuse(f"core {tuple(core.shape)} does not fit factors {tuple(a.shape)} and {tuple(b.shape)}")
        if core.shape[2] * core.shape[3] != 1:
            raise refuse(f"a {core.shape[2]}x{core.shape[3]} kernel cannot patch a Linear weight")
        return a.shape[1], b.shape[1]

    if is_loha:
        first = core_product(values["hada_t1"], values["hada_w1_a"], values["hada_w1_b"])
        second = core_product(values["hada_t2"], values["hada_w2_a"], values["hada_w2_b"])
        if first != second:
            raise refuse(f"the two products have shapes {first} and {second}")
        return first

    w2 = core_product(values["lokr_t2"], values["lokr_w2_a"], values["lokr_w2_b"])
    layer = {k: v for k, v in values.items() if k.startswith("lokr_w1")}
    layer["lokr_w2"] = ShapeTensor(w2)
    return update_shape(layer)


def _check_update_shape(layer_path: str, values: dict[str, Any]) -> None:
    weight_shape = ernie_image_weight_shape(layer_path)
    if weight_shape is None:
        return
    shape = _tucker_update_shape(layer_path, values)
    if shape is None:
        shape = update_shape(_normalize_lora_param_names(values))
    if shape != weight_shape:
        raise ValueError(
            f"ERNIE-Image LoRA layer {layer_path!r} updates a weight of shape {shape}, "
            f"but the module's weight is {weight_shape}."
        )


def _strip_prefix(layer_path: str) -> str:
    for prefix in ERNIE_IMAGE_LORA_KEY_PREFIXES:
        if layer_path.startswith(prefix):
            return layer_path[len(prefix) :]
    return layer_path


def _group_by_layer(state_dict: dict[str | int, Any]) -> dict[str, dict[str, Any]]:
    grouped: dict[str, dict[str, Any]] = {}
    for key, value in state_dict.items():
        if not isinstance(key, str):
            continue
        split = split_ernie_image_lora_key(key)
        if split is None:
            raise ValueError(f"unsupported ERNIE-Image LoRA key: {key!r}")
        layer_path, param_name = split
        grouped.setdefault(_strip_prefix(layer_path), {})[param_name] = value

    for layer_path, values in grouped.items():
        has_down = bool({"lora_A.weight", "lora_down.weight"} & values.keys())
        has_up = bool({"lora_B.weight", "lora_up.weight"} & values.keys())
        if has_down != has_up:
            raise ValueError(
                f"ERNIE-Image LoRA layer {layer_path!r} is missing one half of its low-rank pair "
                f"(has {sorted(values)}). The file is truncated or was edited."
            )
    return grouped


def _normalize_lora_param_names(values: dict[str, Any]) -> dict[str, Any]:
    if "lora_A.weight" not in values:
        return values
    normalized = {k: v for k, v in values.items() if k not in ("lora_A.weight", "lora_B.weight")}
    normalized["lora_down.weight"] = values["lora_A.weight"]
    normalized["lora_up.weight"] = values["lora_B.weight"]
    return normalized
