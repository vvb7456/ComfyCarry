"""
ComfyCarry — 内置 AI 助手配置校验、脱敏、持久化与凭据补齐服务

Python 为 `.dashboard_env` 中 `agent_config` 的唯一写入口，避免双进程写冲突。
"""

from __future__ import annotations

from copy import deepcopy
import json
import re
import secrets
import threading

from .. import config as cfg
from ..contracts import load_contract as _load_contract
from . import agent_serve

_AGENT_CONTRACT = _load_contract("agent_config.json")
_THINKING_CONTRACT = _AGENT_CONTRACT["thinking"]
_MODEL_DEFAULTS = _AGENT_CONTRACT["model_defaults"]
_UI_CONTRACT = _AGENT_CONTRACT["ui"]
_DEFAULT_CUSTOM_API: str = _AGENT_CONTRACT["default_custom_api"]

VALID_MODES = tuple(_AGENT_CONTRACT["modes"])
VALID_QUEUE_MODES = frozenset(_AGENT_CONTRACT["queue_modes"])
VALID_UI_SEND_KEYS = frozenset(_UI_CONTRACT["send_keys"])
VALID_UI_WINDOW_SIZES = frozenset(_UI_CONTRACT["window_sizes"])
VALID_UI_FONT_SIZES = frozenset(_UI_CONTRACT["font_sizes"])
_THINKING_PATTERN = re.compile(_THINKING_CONTRACT["pattern"])
_ORDERED_THINKING_RANK = {
    lvl.lower(): idx for idx, lvl in enumerate(_THINKING_CONTRACT["ordered_levels"])
}
_EXCLUDED_ACTIVE_THINKING_LEVELS = frozenset(
    lvl.lower() for lvl in _THINKING_CONTRACT["excluded_active_levels"]
)
VALID_CUSTOM_APIS = frozenset(_AGENT_CONTRACT["custom_apis"])
EXTRA_SECRET_KEYS = frozenset(_AGENT_CONTRACT["extra_secret_keys"])

_config_lock = threading.RLock()


def _is_valid_thinking(value: str) -> bool:
    return value == "" or bool(_THINKING_PATTERN.fullmatch(value))


def _normalize_default_thinking_value(value: str) -> str:
    if value.lower() == "auto":
        return "auto"
    return value


DEFAULT_AGENT_UI: dict = deepcopy(_UI_CONTRACT["defaults"])

DEFAULT_AGENT_CONFIG: dict = {
    **deepcopy(_AGENT_CONTRACT["defaults"]),
    "ui": deepcopy(DEFAULT_AGENT_UI),
    "configured": False,
}


class AgentConfigError(ValueError):
    def __init__(self, key: str, **params):
        super().__init__(key)
        self.key = key
        self.params = params


def mask_api_key(key: str) -> str:
    if not key:
        return ""
    if len(key) <= 8:
        return "****"
    return f"{key[:4]}...{key[-4:]}"


def _normalize_custom_model(raw: dict) -> dict | None:
    if not isinstance(raw, dict):
        return None
    model_id = str(raw.get("id") or "").strip()
    if not model_id:
        return None
    item: dict = {
        "id": model_id,
        "name": str(raw.get("name") or model_id).strip() or model_id,
        "reasoning": bool(raw.get("reasoning", _MODEL_DEFAULTS["reasoning"])),
        "vision": bool(raw.get("vision", _MODEL_DEFAULTS["vision"])),
        "tool_call": bool(raw.get("tool_call", _MODEL_DEFAULTS["tool_call"])),
        "enabled": _MODEL_DEFAULTS["enabled"] if raw.get("enabled") is None else bool(raw.get("enabled")),
    }
    for num_key in ("context_window", "max_tokens"):
        val = raw.get(num_key)
        if val is not None and val != "" and not isinstance(val, bool):
            try:
                ival = int(val)
                if ival > 0:
                    item[num_key] = ival
            except (TypeError, ValueError):
                pass
    raw_levels = raw.get("thinking_levels")
    if isinstance(raw_levels, list):
        collected: list[tuple[int, str]] = []
        seen_levels: set[str] = set()
        for idx, lv in enumerate(raw_levels):
            if not isinstance(lv, str):
                continue
            s = lv.strip()
            key = s.lower()
            if not s or key in _EXCLUDED_ACTIVE_THINKING_LEVELS or not _THINKING_PATTERN.fullmatch(s):
                continue
            if key in seen_levels:
                continue
            seen_levels.add(key)
            rank = _ORDERED_THINKING_RANK.get(key, 1000 + idx)
            collected.append((rank, s))
        collected.sort(key=lambda pair: pair[0])
        item["thinking_levels"] = [s for _, s in collected]
    raw_can_disable = raw.get("thinking_can_disable")
    if isinstance(raw_can_disable, bool):
        item["thinking_can_disable"] = raw_can_disable
    return item


def _normalize_model_id_list(raw_models) -> list[str]:
    if not isinstance(raw_models, list):
        return []
    out: list[str] = []
    seen: set[str] = set()
    for raw in raw_models:
        if not isinstance(raw, str):
            continue
        model_id = raw.strip()
        if not model_id or model_id in seen:
            continue
        seen.add(model_id)
        out.append(model_id)
    return out


def _normalize_mode(raw, *, fallback: str | None = "native") -> str | None:
    if not isinstance(raw, str):
        return fallback
    mode = raw.strip()
    return mode if mode in VALID_MODES else fallback


_UI_ENUM_FIELDS = (
    ("send_key", VALID_UI_SEND_KEYS),
    ("window_size", VALID_UI_WINDOW_SIZES),
    ("font_size", VALID_UI_FONT_SIZES),
)
_UI_BOOL_FIELDS = ("sound_enabled", "notify_enabled")


def _normalize_ui(raw) -> dict:
    out = deepcopy(DEFAULT_AGENT_UI)
    if not isinstance(raw, dict):
        return out
    for key, valid_values in _UI_ENUM_FIELDS:
        val = raw.get(key)
        if isinstance(val, str) and val.strip() in valid_values:
            out[key] = val.strip()
    for bool_key in _UI_BOOL_FIELDS:
        val = raw.get(bool_key)
        if isinstance(val, bool):
            out[bool_key] = val
    return out


def _merge_ui_config(raw_ui, existing_ui) -> dict:
    if not isinstance(raw_ui, dict):
        raise AgentConfigError("invalid_config")
    next_ui = _normalize_ui(existing_ui)
    for key, valid_values in _UI_ENUM_FIELDS:
        if key in raw_ui and raw_ui[key] is not None:
            val = raw_ui[key]
            if not isinstance(val, str) or val.strip() not in valid_values:
                raise AgentConfigError("invalid_config")
            next_ui[key] = val.strip()
    for bool_key in _UI_BOOL_FIELDS:
        if bool_key in raw_ui and raw_ui[bool_key] is not None:
            if not isinstance(raw_ui[bool_key], bool):
                raise AgentConfigError("invalid_config")
            next_ui[bool_key] = raw_ui[bool_key]
    return next_ui


def _merge_optional_str_field(
    target: dict,
    incoming: dict,
    prev: dict,
    key: str,
    *,
    validator=None,
) -> None:
    """字段缺失或为 None 时保留 prev 旧值；传入非空值时更新，传入空串时清空。"""
    if key not in incoming or incoming[key] is None:
        prev_val = prev.get(key, "")
        if prev_val:
            target[key] = prev_val
        return
    new_val = validator(incoming[key]) if validator else str(incoming[key]).strip()
    if new_val:
        target[key] = new_val


def _normalize_tool_overrides(raw) -> dict[str, bool]:
    if not isinstance(raw, dict):
        return {}
    out: dict[str, bool] = {}
    for k, v in raw.items():
        name = str(k or "").strip()
        if not name or not isinstance(v, bool):
            continue
        out[name] = v
    return out


def _normalize_tools(raw) -> dict[str, dict[str, bool]]:
    out: dict[str, dict[str, bool]] = {"bash": {}}
    if not isinstance(raw, dict):
        return out
    out["bash"] = _normalize_tool_overrides(raw.get("bash"))
    return out


def _generate_custom_endpoint_id(used_ids: set[str]) -> str:
    while True:
        candidate = f"custom-{secrets.token_hex(4)}"
        if candidate not in used_ids:
            return candidate


def _first_enabled_custom_model(config: dict) -> tuple[str, str] | None:
    for ep in (config.get("custom_endpoints") or []):
        if not isinstance(ep, dict):
            continue
        ep_id = str(ep.get("id") or "").strip()
        if not ep_id:
            continue
        for m in (ep.get("models") or []):
            if isinstance(m, dict) and m.get("enabled", True) is not False:
                mid = str(m.get("id") or "").strip()
                if mid:
                    return (ep_id, mid)
    return None


def _converge_default_model(config: dict) -> None:
    cur_provider = str(config.get("default_provider") or "").strip()
    cur_model = str(config.get("default_model") or "").strip()

    providers = config.get("providers") or {}
    if cur_provider and cur_model and cur_provider in providers:
        entry = providers[cur_provider]
        disabled = set(_normalize_model_id_list(entry.get("disabled_models"))) if isinstance(entry, dict) else set()
        if cur_model not in disabled:
            config["default_provider"] = cur_provider
            config["default_model"] = cur_model
            return

    if cur_provider and cur_model:
        for ep in (config.get("custom_endpoints") or []):
            if not isinstance(ep, dict) or str(ep.get("id") or "").strip() != cur_provider:
                continue
            for m in (ep.get("models") or []):
                if (
                    isinstance(m, dict)
                    and str(m.get("id") or "").strip() == cur_model
                    and m.get("enabled", True) is not False
                ):
                    config["default_provider"] = cur_provider
                    config["default_model"] = cur_model
                    return

    first_custom = _first_enabled_custom_model(config)
    if first_custom:
        config["default_provider"], config["default_model"] = first_custom
    else:
        config["default_provider"] = ""
        config["default_model"] = ""


def _is_valid_service_account_json(raw) -> bool:
    if not isinstance(raw, str):
        return False
    text = raw.strip()
    if not text:
        return False
    try:
        parsed = json.loads(text)
    except (ValueError, TypeError):
        return False
    return isinstance(parsed, dict) and parsed.get("type") == "service_account"


def _validate_service_account_json(raw) -> str:
    if not isinstance(raw, str):
        raise AgentConfigError("invalid_service_account")
    text = raw.strip()
    if not text:
        return ""
    try:
        parsed = json.loads(text)
    except (ValueError, TypeError):
        raise AgentConfigError("invalid_service_account")
    if not isinstance(parsed, dict) or parsed.get("type") != "service_account":
        raise AgentConfigError("invalid_service_account")
    return text


def _extract_service_account_project(sa_json: str) -> str:
    if not sa_json:
        return ""
    try:
        parsed = json.loads(sa_json)
    except (ValueError, TypeError):
        return ""
    if isinstance(parsed, dict):
        project_id = parsed.get("project_id")
        if isinstance(project_id, str):
            return project_id.strip()
    return ""


def _normalize_extra(raw) -> dict[str, str]:
    if not isinstance(raw, dict):
        return {}
    out: dict[str, str] = {}
    for k, v in raw.items():
        if not isinstance(k, str) or not isinstance(v, str):
            continue
        k_str = k.strip()
        v_str = v.strip()
        if k_str and v_str:
            out[k_str] = v_str
    return out


def _merge_provider_extra(raw_extra, prev_extra: dict[str, str]) -> dict[str, str]:
    if raw_extra is None:
        return dict(prev_extra)
    if not isinstance(raw_extra, dict):
        raise AgentConfigError("invalid_providers")
    out: dict[str, str] = {}
    seen_keys: set[str] = set()
    for k, v in raw_extra.items():
        if not isinstance(k, str):
            raise AgentConfigError("invalid_providers")
        k_str = k.strip()
        if not k_str:
            continue
        seen_keys.add(k_str)
        if v is None:
            if k_str in EXTRA_SECRET_KEYS and prev_extra.get(k_str):
                out[k_str] = prev_extra[k_str]
        elif isinstance(v, str):
            v_str = v.strip()
            if v_str:
                out[k_str] = v_str
        else:
            raise AgentConfigError("invalid_providers")
    for secret_key in EXTRA_SECRET_KEYS:
        if secret_key not in seen_keys and prev_extra.get(secret_key):
            out[secret_key] = prev_extra[secret_key]
    return out


def _nonempty_str(val) -> bool:
    return isinstance(val, str) and bool(val.strip())


def _has_provider_credential(provider_id: str, entry: dict) -> bool:
    if not isinstance(entry, dict):
        return False
    extra = entry.get("extra")
    extra_secret_set = entry.get("extra_secret_set")
    if not isinstance(extra, dict):
        extra = {}
    if not isinstance(extra_secret_set, dict):
        extra_secret_set = {}
    # Bedrock 显式处于 IAM 模式时，忽略残留 api_key/base_url，与 Node credentials.ts 保持一致
    if provider_id == "amazon-bedrock" and extra.get("auth_mode") == "iam":
        aws_ak = _nonempty_str(extra.get("AWS_ACCESS_KEY_ID"))
        aws_sk = _nonempty_str(extra.get("AWS_SECRET_ACCESS_KEY")) or (
            extra_secret_set.get("AWS_SECRET_ACCESS_KEY") is True
        )
        aws_profile = _nonempty_str(extra.get("AWS_PROFILE"))
        return bool((aws_ak and aws_sk) or aws_profile)
    if (
        entry.get("api_key_set") is True
        or _nonempty_str(entry.get("api_key"))
        or _nonempty_str(entry.get("base_url"))
        or entry.get("service_account_set") is True
    ):
        return True
    if _is_valid_service_account_json(entry.get("service_account_json")):
        return True
    if provider_id == "amazon-bedrock":
        aws_ak = _nonempty_str(extra.get("AWS_ACCESS_KEY_ID"))
        aws_sk = _nonempty_str(extra.get("AWS_SECRET_ACCESS_KEY")) or (
            extra_secret_set.get("AWS_SECRET_ACCESS_KEY") is True
        )
        aws_profile = _nonempty_str(extra.get("AWS_PROFILE"))
        return bool((aws_ak and aws_sk) or aws_profile)
    if provider_id == "google-vertex":
        gac = _nonempty_str(extra.get("GOOGLE_APPLICATION_CREDENTIALS"))
        proj = _nonempty_str(extra.get("GOOGLE_CLOUD_PROJECT"))
        loc = _nonempty_str(extra.get("GOOGLE_CLOUD_LOCATION"))
        return bool(gac and proj and loc)
    return False


def _has_enabled_custom_model(ep: dict) -> bool:
    if not isinstance(ep, dict):
        return False
    if not _nonempty_str(ep.get("base_url")):
        return False
    for m in (ep.get("models") or []):
        if isinstance(m, dict) and m.get("enabled", True) is not False and _nonempty_str(m.get("id")):
            return True
    return False


def is_agent_configured(config: dict) -> bool:
    if not isinstance(config, dict):
        return False
    for pid, entry in (config.get("providers") or {}).items():
        if _has_provider_credential(str(pid or "").strip(), entry):
            return True
    for ep in (config.get("custom_endpoints") or []):
        if _has_enabled_custom_model(ep):
            return True
    return False


def _normalize_stored_config(raw) -> dict:
    base = deepcopy(DEFAULT_AGENT_CONFIG)
    if not isinstance(raw, dict):
        return base

    providers_out: dict[str, dict] = {}
    raw_providers = raw.get("providers")
    if isinstance(raw_providers, dict):
        for pid, entry in raw_providers.items():
            pid_str = str(pid or "").strip()
            if not pid_str or not isinstance(entry, dict):
                continue
            item: dict = {}
            api_key = entry.get("api_key")
            if isinstance(api_key, str) and api_key.strip():
                item["api_key"] = api_key.strip()
            base_url = entry.get("base_url")
            if isinstance(base_url, str) and base_url.strip():
                item["base_url"] = base_url.strip()
            sa_json = entry.get("service_account_json")
            if isinstance(sa_json, str) and _is_valid_service_account_json(sa_json):
                item["service_account_json"] = sa_json.strip()
            extra = _normalize_extra(entry.get("extra"))
            if extra:
                item["extra"] = extra
            disabled_models = _normalize_model_id_list(entry.get("disabled_models"))
            if _has_provider_credential(pid_str, item):
                item["disabled_models"] = disabled_models
                providers_out[pid_str] = item
    base["providers"] = providers_out

    endpoints_out: list[dict] = []
    raw_endpoints = raw.get("custom_endpoints")
    if isinstance(raw_endpoints, list):
        seen_ep_ids: set[str] = set()
        for idx, ep in enumerate(raw_endpoints):
            if not isinstance(ep, dict):
                continue
            api = str(ep.get("api") or _DEFAULT_CUSTOM_API).strip()
            base_url = str(ep.get("base_url") or "").strip()
            if api not in VALID_CUSTOM_APIS or not base_url:
                continue
            ep_id = str(ep.get("id") or "").strip()
            if not ep_id:
                ep_id = f"custom-{idx + 1}"
                while ep_id in seen_ep_ids:
                    ep_id = f"{ep_id}-x"
            if ep_id in seen_ep_ids:
                continue
            seen_ep_ids.add(ep_id)
            models_out = []
            seen_mids: set[str] = set()
            for m in (ep.get("models") or []):
                norm_m = _normalize_custom_model(m)
                if norm_m and norm_m["id"] not in seen_mids:
                    seen_mids.add(norm_m["id"])
                    models_out.append(norm_m)
            ep_obj: dict = {
                "id": ep_id,
                "name": str(ep.get("name") or ep_id).strip() or ep_id,
                "api": api,
                "base_url": base_url,
                "models": models_out,
            }
            api_key = ep.get("api_key")
            if isinstance(api_key, str) and api_key.strip():
                ep_obj["api_key"] = api_key.strip()
            endpoints_out.append(ep_obj)
    base["custom_endpoints"] = endpoints_out

    if isinstance(raw.get("default_provider"), str):
        base["default_provider"] = raw["default_provider"].strip()
    if isinstance(raw.get("default_model"), str):
        base["default_model"] = raw["default_model"].strip()
    raw_thinking = raw.get("default_thinking")
    if isinstance(raw_thinking, str):
        thinking = raw_thinking.strip()
        base["default_thinking"] = (
            _normalize_default_thinking_value(thinking)
            if _is_valid_thinking(thinking)
            else DEFAULT_AGENT_CONFIG["default_thinking"]
        )
    else:
        base["default_thinking"] = DEFAULT_AGENT_CONFIG["default_thinking"]
    base["default_mode"] = _normalize_mode(raw.get("default_mode"))
    raw_bash_confirm = raw.get("bash_confirm")
    if isinstance(raw_bash_confirm, bool):
        base["bash_confirm"] = raw_bash_confirm
    raw_queue_mode = raw.get("queue_mode")
    if isinstance(raw_queue_mode, str) and raw_queue_mode.strip() in VALID_QUEUE_MODES:
        base["queue_mode"] = raw_queue_mode.strip()
    raw_auto_compaction = raw.get("auto_compaction")
    if isinstance(raw_auto_compaction, bool):
        base["auto_compaction"] = raw_auto_compaction
    base["ui"] = _normalize_ui(raw.get("ui"))
    base["tools"] = _normalize_tools(raw.get("tools"))

    _converge_default_model(base)
    base["configured"] = is_agent_configured(base)
    return base


def _mask_config(config: dict) -> dict:
    masked = deepcopy(config)
    masked_providers: dict[str, dict] = {}
    for pid, entry in (masked.get("providers") or {}).items():
        raw_key = str(entry.get("api_key") or "")
        raw_sa = str(entry.get("service_account_json") or "").strip()
        raw_extra = _normalize_extra(entry.get("extra"))
        masked_extra: dict[str, str] = {}
        extra_secret_set: dict[str, bool] = {}
        for k, v in raw_extra.items():
            if k in EXTRA_SECRET_KEYS:
                extra_secret_set[k] = True
            else:
                masked_extra[k] = v
        item = {
            "api_key_set": bool(raw_key),
            "api_key_masked": mask_api_key(raw_key),
            "base_url": str(entry.get("base_url") or ""),
            "disabled_models": _normalize_model_id_list(entry.get("disabled_models")),
            "service_account_set": bool(raw_sa),
            "service_account_project": _extract_service_account_project(raw_sa),
            "extra": masked_extra,
            "extra_secret_set": extra_secret_set,
        }
        masked_providers[pid] = item
    masked["providers"] = masked_providers

    masked_endpoints: list[dict] = []
    for ep in (masked.get("custom_endpoints") or []):
        raw_key = str(ep.pop("api_key", "") or "")
        ep["api_key_set"] = bool(raw_key)
        ep["api_key_masked"] = mask_api_key(raw_key)
        masked_endpoints.append(ep)
    masked["custom_endpoints"] = masked_endpoints
    masked["ui"] = _normalize_ui(masked.get("ui"))
    masked["tools"] = _normalize_tools(masked.get("tools"))
    masked["configured"] = is_agent_configured(config)
    return masked


def get_agent_config(*, mask_secrets: bool = True) -> dict:
    raw = cfg.get_config("agent_config", {})
    normalized = _normalize_stored_config(raw)
    return _mask_config(normalized) if mask_secrets else normalized


def save_agent_config(payload: dict, *, notify: bool = True, replace: bool = False) -> dict:
    if not isinstance(payload, dict):
        raise AgentConfigError("invalid_config")

    with _config_lock:
        existing = deepcopy(DEFAULT_AGENT_CONFIG) if replace else get_agent_config(mask_secrets=False)
        merged = deepcopy(existing)

        if "default_mode" in payload and payload["default_mode"] is not None:
            raw_mode = payload["default_mode"]
            if not isinstance(raw_mode, str):
                raise AgentConfigError("invalid_mode", mode=str(raw_mode))
            mode = _normalize_mode(raw_mode, fallback=None)
            if mode is None:
                raise AgentConfigError("invalid_mode", mode=raw_mode.strip())
            merged["default_mode"] = mode

        if "bash_confirm" in payload and payload["bash_confirm"] is not None:
            if not isinstance(payload["bash_confirm"], bool):
                raise AgentConfigError("invalid_config")
            merged["bash_confirm"] = payload["bash_confirm"]

        if "queue_mode" in payload and payload["queue_mode"] is not None:
            raw_queue_mode = payload["queue_mode"]
            if not isinstance(raw_queue_mode, str) or raw_queue_mode.strip() not in VALID_QUEUE_MODES:
                raise AgentConfigError("invalid_config")
            merged["queue_mode"] = raw_queue_mode.strip()

        if "auto_compaction" in payload and payload["auto_compaction"] is not None:
            if not isinstance(payload["auto_compaction"], bool):
                raise AgentConfigError("invalid_config")
            merged["auto_compaction"] = payload["auto_compaction"]

        if "ui" in payload and payload["ui"] is not None:
            merged["ui"] = _merge_ui_config(payload["ui"], existing.get("ui"))

        if "default_thinking" in payload and payload["default_thinking"] is not None:
            thinking = str(payload["default_thinking"]).strip()
            if not _is_valid_thinking(thinking):
                raise AgentConfigError("invalid_thinking", thinking=thinking)
            merged["default_thinking"] = _normalize_default_thinking_value(thinking)

        if "default_provider" in payload and payload["default_provider"] is not None:
            merged["default_provider"] = str(payload["default_provider"]).strip()

        if "default_model" in payload and payload["default_model"] is not None:
            merged["default_model"] = str(payload["default_model"]).strip()

        if "providers" in payload and payload["providers"] is not None:
            raw_providers = payload["providers"]
            if not isinstance(raw_providers, dict):
                raise AgentConfigError("invalid_providers")
            prev_providers = existing.get("providers") or {}
            next_providers: dict[str, dict] = {}
            for pid, entry in raw_providers.items():
                pid_str = str(pid or "").strip()
                if not pid_str:
                    continue
                if not isinstance(entry, dict):
                    raise AgentConfigError("invalid_providers")
                prev_entry = prev_providers.get(pid_str) or {}
                item: dict = {}

                _merge_optional_str_field(item, entry, prev_entry, "api_key")
                _merge_optional_str_field(item, entry, prev_entry, "base_url")
                _merge_optional_str_field(
                    item,
                    entry,
                    prev_entry,
                    "service_account_json",
                    validator=_validate_service_account_json,
                )

                prev_extra = _normalize_extra(prev_entry.get("extra"))
                if "extra" not in entry or entry["extra"] is None:
                    next_extra = prev_extra
                else:
                    next_extra = _merge_provider_extra(entry["extra"], prev_extra)
                if next_extra:
                    item["extra"] = next_extra

                if "disabled_models" not in entry or entry["disabled_models"] is None:
                    disabled_models = _normalize_model_id_list(prev_entry.get("disabled_models"))
                else:
                    if not isinstance(entry["disabled_models"], list):
                        raise AgentConfigError("invalid_providers")
                    disabled_models = _normalize_model_id_list(entry["disabled_models"])

                # 仅保留仍具备有效凭据或 base_url 的供应商，避免残余默认 extra 形成僵尸条目锁死 default_provider
                if _has_provider_credential(pid_str, item):
                    item["disabled_models"] = disabled_models
                    next_providers[pid_str] = item
            merged["providers"] = next_providers

        if "custom_endpoints" in payload and payload["custom_endpoints"] is not None:
            raw_endpoints = payload["custom_endpoints"]
            if not isinstance(raw_endpoints, list):
                raise AgentConfigError("invalid_custom_endpoints")
            prev_by_id = {
                ep["id"]: ep for ep in (existing.get("custom_endpoints") or [])
                if isinstance(ep, dict) and ep.get("id")
            }
            reserved_ids = set(prev_by_id.keys()) | {
                str(ep.get("id") or "").strip()
                for ep in raw_endpoints
                if isinstance(ep, dict) and str(ep.get("id") or "").strip()
            }
            seen_ids: set[str] = set()
            next_endpoints: list[dict] = []
            for ep in raw_endpoints:
                if not isinstance(ep, dict):
                    raise AgentConfigError("invalid_custom_endpoints")
                ep_id = str(ep.get("id") or "").strip()
                if not ep_id:
                    ep_id = _generate_custom_endpoint_id(seen_ids | reserved_ids)
                elif ep_id in seen_ids:
                    raise AgentConfigError("invalid_custom_endpoint_id")
                api = str(ep.get("api") or "").strip()
                if api not in VALID_CUSTOM_APIS:
                    raise AgentConfigError("invalid_custom_endpoint_api", api=api)
                base_url = str(ep.get("base_url") or "").strip()
                if not base_url:
                    raise AgentConfigError("custom_endpoint_base_url_required")
                seen_ids.add(ep_id)

                prev_ep = prev_by_id.get(ep_id) or {}
                ep_out: dict = {
                    "id": ep_id,
                    "name": str(ep.get("name") or ep_id).strip() or ep_id,
                    "api": api,
                    "base_url": base_url,
                    "models": [],
                }
                _merge_optional_str_field(ep_out, ep, prev_ep, "api_key")

                raw_models = ep.get("models")
                if isinstance(raw_models, list):
                    seen_mids: set[str] = set()
                    for m in raw_models:
                        norm_m = _normalize_custom_model(m)
                        if norm_m and norm_m["id"] not in seen_mids:
                            seen_mids.add(norm_m["id"])
                            ep_out["models"].append(norm_m)
                next_endpoints.append(ep_out)
            merged["custom_endpoints"] = next_endpoints

        if "tools" in payload and payload["tools"] is not None:
            raw_tools = payload["tools"]
            if not isinstance(raw_tools, dict):
                raise AgentConfigError("invalid_tools")
            next_tools = _normalize_tools(existing.get("tools"))
            if "bash" in raw_tools:
                mode_map = raw_tools["bash"]
                if mode_map is None:
                    next_tools["bash"] = {}
                elif isinstance(mode_map, dict):
                    cleaned: dict[str, bool] = {}
                    for k, v in mode_map.items():
                        name = str(k or "").strip()
                        if not name:
                            continue
                        if not isinstance(v, bool):
                            raise AgentConfigError("invalid_tools")
                        cleaned[name] = v
                    next_tools["bash"] = cleaned
                else:
                    raise AgentConfigError("invalid_tools")
            merged["tools"] = next_tools

        _converge_default_model(merged)
        merged["configured"] = is_agent_configured(merged)

        to_store = {k: v for k, v in merged.items() if k != "configured"}
        cfg.set_config("agent_config", to_store)
        if notify:
            agent_serve.notify_config_reload(merged)
        return merged


def _resolve_test_payload(data: dict) -> dict:
    """当测试连接请求未带明文凭据时，从已保存配置补齐 api_key、service_account_json 与 extra。"""
    payload = deepcopy(data) if isinstance(data, dict) else {}
    saved = get_agent_config(mask_secrets=False)
    saved_providers = saved.get("providers") or {}
    saved_custom_by_id = {
        ep["id"]: ep for ep in (saved.get("custom_endpoints") or [])
        if isinstance(ep, dict) and ep.get("id")
    }

    custom_ep = payload.get("custom_endpoint")
    if isinstance(custom_ep, dict):
        ep_id = str(custom_ep.get("id") or "").strip()
        prev_ep = saved_custom_by_id.get(ep_id)
        if prev_ep and (custom_ep.get("api_key") is None or custom_ep.get("api_key") == ""):
            if prev_ep.get("api_key"):
                custom_ep["api_key"] = prev_ep["api_key"]
        if not payload.get("api_key") and custom_ep.get("api_key"):
            payload["api_key"] = custom_ep["api_key"]
        return payload

    provider = str(payload.get("provider") or "").strip()
    if not provider:
        return payload

    api_key_missing = payload.get("api_key") is None or payload.get("api_key") == ""
    has_req_api_key = isinstance(payload.get("api_key"), str) and bool(payload["api_key"].strip())

    if provider in saved_providers:
        entry = saved_providers[provider]
        req_extra = payload.get("extra") if isinstance(payload.get("extra"), dict) else None
        req_auth_mode = str((req_extra or {}).get("auth_mode") or "").strip()
        has_req_sa = isinstance(payload.get("service_account_json"), str) and bool(
            payload["service_account_json"].strip()
        )

        if (
            api_key_missing
            and req_auth_mode not in ("service_account", "iam")
            and not has_req_sa
            and entry.get("api_key")
        ):
            payload["api_key"] = entry["api_key"]

        if ("base_url" not in payload or payload["base_url"] is None) and entry.get("base_url"):
            payload["base_url"] = entry["base_url"]

        sa_missing = payload.get("service_account_json") is None or payload.get("service_account_json") == ""
        if (
            sa_missing
            and req_auth_mode != "api_key"
            and not has_req_api_key
            and entry.get("service_account_json")
        ):
            payload["service_account_json"] = entry["service_account_json"]

        saved_extra = _normalize_extra(entry.get("extra"))
        if saved_extra:
            if "extra" not in payload or payload.get("extra") is None:
                payload["extra"] = dict(saved_extra)
            elif isinstance(payload.get("extra"), dict):
                merged_extra: dict[str, str] = {}
                seen_keys: set[str] = set()
                for k, v in payload["extra"].items():
                    if not isinstance(k, str):
                        continue
                    k_str = k.strip()
                    if not k_str:
                        continue
                    seen_keys.add(k_str)
                    if v is None:
                        if k_str in saved_extra:
                            merged_extra[k_str] = saved_extra[k_str]
                    elif isinstance(v, str):
                        v_str = v.strip()
                        if v_str:
                            merged_extra[k_str] = v_str
                for k, v in saved_extra.items():
                    if k not in seen_keys:
                        merged_extra[k] = v
                payload["extra"] = merged_extra
    elif api_key_missing and provider in saved_custom_by_id:
        ep = saved_custom_by_id[provider]
        if ep.get("api_key"):
            payload["api_key"] = ep["api_key"]
        if ("base_url" not in payload or payload["base_url"] is None) and ep.get("base_url"):
            payload["base_url"] = ep["base_url"]
        if not payload.get("api") and ep.get("api"):
            payload["api"] = ep["api"]
        payload.setdefault("custom_endpoint", deepcopy(ep))
    return payload


def _resolve_custom_models_payload(data: dict) -> dict:
    """组装自定义端点拉取模型请求体；编辑态未传明文 api_key 时按 custom_endpoint_id 补齐已保存密钥。"""
    base_url = str(data.get("base_url") or "").strip()
    api = str(data.get("api") or "").strip()
    raw_key = data.get("api_key")
    api_key = raw_key.strip() if isinstance(raw_key, str) else ""
    custom_endpoint_id = str(data.get("custom_endpoint_id") or "").strip()

    if not api_key and custom_endpoint_id:
        saved = get_agent_config(mask_secrets=False)
        for ep in (saved.get("custom_endpoints") or []):
            if isinstance(ep, dict) and ep.get("id") == custom_endpoint_id:
                saved_key = str(ep.get("api_key") or "").strip()
                if saved_key:
                    api_key = saved_key
                break

    return {
        "base_url": base_url,
        "api_key": api_key,
        "api": api,
    }


resolve_test_payload = _resolve_test_payload
resolve_custom_models_payload = _resolve_custom_models_payload
