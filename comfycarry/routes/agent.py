"""
ComfyCarry — 内置 AI 助手配置与无缓冲 HTTP/SSE 代理蓝图

职责：
1. 统一维护 `.dashboard_env` 中的 `agent_config`（Python 为唯一写入口，避免双进程写冲突）
2. 提供仅限本机回环 + 内部令牌访问的 `GET /api/agent/internal/config`
3. 代理 `/api/agent/*` 到本机 Node Agent（普通 JSON 原样透传，SSE 零缓冲流式透传）
"""

from __future__ import annotations

from copy import deepcopy
from functools import partial
import json
import logging
import mimetypes
import os
from pathlib import Path
import re
import secrets
import shutil
import threading
from urllib.parse import quote
import uuid

from flask import Blueprint, Response, jsonify, request, send_file
import requests
from requests.adapters import HTTPAdapter

from .. import config as cfg
from ..services import agent_serve
from ..utils import api_err

logger = logging.getLogger(__name__)

bp = Blueprint("agent", __name__)
_err = partial(api_err, "agent")

VALID_MODES = ("default", "bash")
VALID_QUEUE_MODES = frozenset({"steer", "followUp"})
VALID_UI_SEND_KEYS = frozenset({"enter", "ctrl_enter"})
VALID_UI_WINDOW_SIZES = frozenset({"compact", "standard", "wide"})
VALID_UI_FONT_SIZES = frozenset({"sm", "md", "lg"})
_THINKING_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$")
VALID_CUSTOM_APIS = frozenset({
    "openai-completions",
    "openai-responses",
    "anthropic-messages",
    "google-generative-ai",
})
EXTRA_SECRET_KEYS = frozenset({"AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN"})
_LOOPBACK_ADDRS = frozenset({"127.0.0.1", "::1", "::ffff:127.0.0.1"})

_config_lock = threading.RLock()


def _build_loopback_session() -> requests.Session:
    session = requests.Session()
    # 回环代理不走环境变量代理，避免 HTTP_PROXY/ALL_PROXY 劫持或泄露内部令牌
    session.trust_env = False
    adapter = HTTPAdapter(pool_connections=16, pool_maxsize=32)
    session.mount("http://", adapter)
    session.mount("https://", adapter)
    return session


_loopback_session = _build_loopback_session()


def _is_valid_thinking(value: str) -> bool:
    return value == "" or bool(_THINKING_PATTERN.fullmatch(value))

DEFAULT_AGENT_UI: dict = {
    "send_key": "enter",
    "sound_enabled": True,
    "notify_enabled": False,
    "window_size": "standard",
    "font_size": "md",
}

DEFAULT_AGENT_CONFIG: dict = {
    "providers": {},
    "custom_endpoints": [],
    "default_provider": "",
    "default_model": "",
    "default_thinking": "auto",
    "default_mode": "default",
    "bash_confirm": True,
    "queue_mode": "steer",
    "auto_compaction": True,
    "ui": deepcopy(DEFAULT_AGENT_UI),
    "prompts": {"native": "", "bash": ""},
    "tools": {"native": {}, "bash": {}},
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
        "reasoning": bool(raw.get("reasoning", False)),
        "vision": bool(raw.get("vision", False)),
        "tool_call": bool(raw.get("tool_call", True)),
        "enabled": True if raw.get("enabled") is None else bool(raw.get("enabled")),
    }
    for num_key in ("context_window", "max_tokens"):
        val = raw.get(num_key)
        if val is not None and val != "":
            try:
                ival = int(val)
                if ival > 0:
                    item[num_key] = ival
            except (TypeError, ValueError):
                pass
    raw_levels = raw.get("thinking_levels")
    if isinstance(raw_levels, list):
        levels: list[str] = []
        seen_levels: set[str] = set()
        for lv in raw_levels:
            if not isinstance(lv, str):
                continue
            s = lv.strip()
            if not s or not _THINKING_PATTERN.fullmatch(s):
                continue
            key = s.lower()
            if key in seen_levels:
                continue
            seen_levels.add(key)
            levels.append(s)
        item["thinking_levels"] = levels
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


def _normalize_mode(raw, *, fallback: str | None = "default") -> str | None:
    if not isinstance(raw, str):
        return fallback
    mode = raw.strip()
    if mode == "native":
        return "default"
    if mode == "full":
        return "bash"
    return mode if mode in VALID_MODES else fallback


def _normalize_ui(raw) -> dict:
    out = deepcopy(DEFAULT_AGENT_UI)
    if not isinstance(raw, dict):
        return out
    send_key = raw.get("send_key")
    if isinstance(send_key, str) and send_key.strip() in VALID_UI_SEND_KEYS:
        out["send_key"] = send_key.strip()
    for bool_key in ("sound_enabled", "notify_enabled"):
        val = raw.get(bool_key)
        if isinstance(val, bool):
            out[bool_key] = val
    window_size = raw.get("window_size")
    if isinstance(window_size, str) and window_size.strip() in VALID_UI_WINDOW_SIZES:
        out["window_size"] = window_size.strip()
    font_size = raw.get("font_size")
    if isinstance(font_size, str) and font_size.strip() in VALID_UI_FONT_SIZES:
        out["font_size"] = font_size.strip()
    return out


def _normalize_prompts(raw) -> dict[str, str]:
    out = {"native": "", "bash": ""}
    if not isinstance(raw, dict):
        return out
    for mode in ("native", "bash"):
        val = raw.get(mode)
        if isinstance(val, str) and val.strip():
            out[mode] = val
    return out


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
    out: dict[str, dict[str, bool]] = {"native": {}, "bash": {}}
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
    if (
        entry.get("api_key_set") is True
        or _nonempty_str(entry.get("api_key"))
        or _nonempty_str(entry.get("base_url"))
        or entry.get("service_account_set") is True
    ):
        return True
    if _is_valid_service_account_json(entry.get("service_account_json")):
        return True
    extra = entry.get("extra")
    extra_secret_set = entry.get("extra_secret_set")
    if not isinstance(extra, dict):
        extra = {}
    if not isinstance(extra_secret_set, dict):
        extra_secret_set = {}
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
            if isinstance(api_key, str) and api_key:
                item["api_key"] = api_key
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
            api = str(ep.get("api") or "openai-completions").strip()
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
            if isinstance(api_key, str) and api_key:
                ep_obj["api_key"] = api_key
            endpoints_out.append(ep_obj)
    base["custom_endpoints"] = endpoints_out

    if isinstance(raw.get("default_provider"), str):
        base["default_provider"] = raw["default_provider"].strip()
    if isinstance(raw.get("default_model"), str):
        base["default_model"] = raw["default_model"].strip()
    raw_thinking = raw.get("default_thinking")
    if isinstance(raw_thinking, str):
        thinking = raw_thinking.strip()
        base["default_thinking"] = thinking if _is_valid_thinking(thinking) else "auto"
    else:
        base["default_thinking"] = "auto"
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
    base["prompts"] = _normalize_prompts(raw.get("prompts"))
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
    masked["prompts"] = _normalize_prompts(masked.get("prompts"))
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
            raw_ui = payload["ui"]
            if not isinstance(raw_ui, dict):
                raise AgentConfigError("invalid_config")
            next_ui = _normalize_ui(existing.get("ui"))
            if "send_key" in raw_ui and raw_ui["send_key"] is not None:
                val = raw_ui["send_key"]
                if not isinstance(val, str) or val.strip() not in VALID_UI_SEND_KEYS:
                    raise AgentConfigError("invalid_config")
                next_ui["send_key"] = val.strip()
            for bool_key in ("sound_enabled", "notify_enabled"):
                if bool_key in raw_ui and raw_ui[bool_key] is not None:
                    if not isinstance(raw_ui[bool_key], bool):
                        raise AgentConfigError("invalid_config")
                    next_ui[bool_key] = raw_ui[bool_key]
            if "window_size" in raw_ui and raw_ui["window_size"] is not None:
                val = raw_ui["window_size"]
                if not isinstance(val, str) or val.strip() not in VALID_UI_WINDOW_SIZES:
                    raise AgentConfigError("invalid_config")
                next_ui["window_size"] = val.strip()
            if "font_size" in raw_ui and raw_ui["font_size"] is not None:
                val = raw_ui["font_size"]
                if not isinstance(val, str) or val.strip() not in VALID_UI_FONT_SIZES:
                    raise AgentConfigError("invalid_config")
                next_ui["font_size"] = val.strip()
            merged["ui"] = next_ui

        if "default_thinking" in payload and payload["default_thinking"] is not None:
            thinking = str(payload["default_thinking"]).strip()
            if not _is_valid_thinking(thinking):
                raise AgentConfigError("invalid_thinking", thinking=thinking)
            merged["default_thinking"] = thinking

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

                if "api_key" not in entry or entry["api_key"] is None:
                    prev_key = prev_entry.get("api_key", "")
                    if prev_key:
                        item["api_key"] = prev_key
                else:
                    new_key = str(entry["api_key"]).strip()
                    if new_key:
                        item["api_key"] = new_key

                if "base_url" not in entry or entry["base_url"] is None:
                    prev_url = prev_entry.get("base_url", "")
                    if prev_url:
                        item["base_url"] = prev_url
                else:
                    new_url = str(entry["base_url"]).strip()
                    if new_url:
                        item["base_url"] = new_url

                if "service_account_json" not in entry or entry["service_account_json"] is None:
                    prev_sa = prev_entry.get("service_account_json", "")
                    if prev_sa:
                        item["service_account_json"] = prev_sa
                else:
                    new_sa = _validate_service_account_json(entry["service_account_json"])
                    if new_sa:
                        item["service_account_json"] = new_sa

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
                if "api_key" not in ep or ep["api_key"] is None:
                    prev_key = prev_ep.get("api_key", "")
                    if prev_key:
                        ep_out["api_key"] = prev_key
                else:
                    new_key = str(ep["api_key"]).strip()
                    if new_key:
                        ep_out["api_key"] = new_key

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

        if "prompts" in payload and payload["prompts"] is not None:
            raw_prompts = payload["prompts"]
            if not isinstance(raw_prompts, dict):
                raise AgentConfigError("invalid_prompts")
            next_prompts = _normalize_prompts(existing.get("prompts"))
            for mode in ("native", "bash"):
                if mode in raw_prompts:
                    val = raw_prompts[mode]
                    if val is None:
                        next_prompts[mode] = ""
                    elif isinstance(val, str):
                        next_prompts[mode] = val if val.strip() else ""
                    else:
                        raise AgentConfigError("invalid_prompts")
            merged["prompts"] = next_prompts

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
            next_tools["native"] = {}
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


def _agent_upstream_url(path: str) -> str:
    base = agent_serve.get_base_url().rstrip("/")
    qs = request.query_string.decode("utf-8", errors="ignore")
    return f"{base}{path}?{qs}" if qs else f"{base}{path}"


def _upstream_headers(*, json_override: bool = False) -> dict[str, str]:
    headers = {
        "X-Agent-Internal-Token": agent_serve.get_internal_token(),
    }
    if json_override:
        headers["Content-Type"] = "application/json"
    else:
        ct = request.headers.get("Content-Type")
        if ct:
            headers["Content-Type"] = ct
    accept = request.headers.get("Accept")
    if accept:
        headers["Accept"] = accept
    return headers


def _proxy_request(
    upstream_path: str,
    *,
    method: str | None = None,
    json_body: dict | None = None,
    allow_sse: bool = False,
    timeout: float | tuple[float, float | None] = (5.0, 60.0),
):
    st = agent_serve.status()
    if not st["running"]:
        return _err("unavailable", 503, reason=st.get("reason", "not_running"))

    req_method = method or request.method
    url = _agent_upstream_url(upstream_path)
    headers = _upstream_headers(json_override=(json_body is not None))

    req_kwargs: dict = {
        "headers": headers,
        "stream": allow_sse,
        "timeout": (5.0, None) if allow_sse else timeout,
    }
    if json_body is not None:
        req_kwargs["json"] = json_body
    elif req_method in ("POST", "PUT", "PATCH", "DELETE"):
        raw_body = request.get_data()
        if raw_body:
            req_kwargs["data"] = raw_body

    try:
        resp = _loopback_session.request(req_method, url, **req_kwargs)
    except requests.Timeout:
        return _err("timeout", 504)
    except requests.RequestException as exc:
        logger.warning("[agent] 代理请求失败 (%s %s): %s", req_method, upstream_path, exc)
        return _err("unavailable", 503, detail=str(exc))

    content_type = resp.headers.get("Content-Type", "")
    if allow_sse and content_type.lower().startswith("text/event-stream"):
        def _stream():
            try:
                for chunk in resp.iter_content(chunk_size=None):
                    if chunk:
                        yield chunk
            except GeneratorExit:
                pass
            except Exception as exc:
                logger.debug("[agent] SSE 流中断 (%s): %s", upstream_path, exc)
            finally:
                resp.close()

        flask_resp = Response(
            _stream(),
            status=resp.status_code,
            mimetype="text/event-stream",
            headers={
                "Content-Type": "text/event-stream; charset=utf-8",
                "Cache-Control": "no-cache",
                "X-Accel-Buffering": "no",
            },
        )
        # 防止响应在生成器未启动前被关闭（如 HEAD 或客户端提前断开）导致上游连接泄漏
        flask_resp.call_on_close(resp.close)
        return flask_resp

    try:
        body = resp.content
    finally:
        resp.close()

    out_headers = {}
    if content_type:
        out_headers["Content-Type"] = content_type
    return Response(body, status=resp.status_code, headers=out_headers)


# ── 内部接口 (仅限本机回环 + 内部令牌) ─────────────────────────────

@bp.route("/api/agent/internal/config", methods=["GET"])
def api_agent_internal_config():
    remote = request.remote_addr or ""
    token = request.headers.get("X-Agent-Internal-Token") or ""
    if remote not in _LOOPBACK_ADDRS or not agent_serve.verify_internal_token(token):
        return _err("forbidden", 403)
    return jsonify(get_agent_config(mask_secrets=False))


# ── 健康检查、服务控制、运行日志与配置管理 ───────────────────────────

def _agent_status_fields(st: dict) -> dict:
    configured = get_agent_config(mask_secrets=False)["configured"]
    payload: dict = {
        "running": bool(st.get("running")),
        "port": st.get("port"),
        "restarts": st.get("restarts", 0),
        "started_at": st.get("started_at"),
        "uptime_s": st.get("uptime_s", 0.0),
        "manual_stopped": bool(st.get("manual_stopped", False)),
        "configured": configured,
    }
    if payload["running"] and st.get("pid") is not None:
        payload["pid"] = st.get("pid")
    elif not payload["running"]:
        payload["reason"] = st.get("reason", "not_started")
    return payload


@bp.route("/api/agent/status", methods=["GET"])
def api_agent_status():
    st = agent_serve.status()
    base = _agent_status_fields(st)
    if not base["running"]:
        return jsonify({"ok": False, **base})

    try:
        with _loopback_session.get(
            f"{st['base_url']}/health",
            headers={"X-Agent-Internal-Token": agent_serve.get_internal_token()},
            timeout=2.0,
        ) as resp:
            upstream = resp.json() if resp.headers.get("Content-Type", "").startswith("application/json") else {}
            return jsonify({
                "ok": bool(resp.ok),
                **base,
                "agent": upstream,
            })
    except requests.RequestException as exc:
        return jsonify({
            "ok": False,
            **base,
            "reason": "unreachable",
            "detail": str(exc),
        })


@bp.route("/api/agent/start", methods=["POST"])
def api_agent_start():
    started = agent_serve.start()
    st = agent_serve.status()
    base = _agent_status_fields(st)
    if not started:
        return _err(
            "start_failed",
            500,
            reason=base.get("reason", "start_failed"),
            _extra={"ok": False, **base},
        )
    return jsonify({"ok": True, **base})


@bp.route("/api/agent/stop", methods=["POST"])
def api_agent_stop():
    agent_serve.stop()
    st = agent_serve.status()
    return jsonify({"ok": True, **_agent_status_fields(st)})


@bp.route("/api/agent/restart", methods=["POST"])
def api_agent_restart():
    restarted = agent_serve.restart()
    st = agent_serve.status()
    base = _agent_status_fields(st)
    if not restarted:
        return _err(
            "restart_failed",
            500,
            reason=base.get("reason", "restart_failed"),
            _extra={"ok": False, **base},
        )
    return jsonify({"ok": True, **base})


@bp.route("/api/agent/logs", methods=["GET"])
def api_agent_logs():
    from ..services.log_service import read_history
    try:
        lines = int(request.args.get("lines", "200"))
    except (ValueError, TypeError):
        lines = 200
    before = request.args.get("before")
    before = int(before) if before and before.isdigit() else None
    return jsonify(read_history(str(agent_serve.get_log_path()), before=before, lines=lines))


@bp.route("/api/agent/logs/stream", methods=["GET"])
def api_agent_logs_stream():
    from ..services.log_service import stream_tail
    return Response(
        stream_tail(str(agent_serve.get_log_path())),
        mimetype="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@bp.route("/api/agent/config", methods=["GET"])
def api_agent_config_get():
    return jsonify(ok=True, data=get_agent_config(mask_secrets=True))


@bp.route("/api/agent/config", methods=["PATCH"])
def api_agent_config_patch():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _err("invalid_config", 400)
    try:
        save_agent_config(data, notify=True)
    except AgentConfigError as exc:
        return _err(exc.key, 400, **exc.params)
    return jsonify(ok=True, data=get_agent_config(mask_secrets=True))


@bp.route("/api/agent/test", methods=["POST"])
def api_agent_test():
    data = request.get_json(silent=True) or {}
    if not isinstance(data, dict):
        return _err("invalid_config", 400)
    resolved = _resolve_test_payload(data)
    return _proxy_request("/test", method="POST", json_body=resolved, timeout=(5.0, 60.0))


# ── 模型目录、提示词/工具元数据、会话、树形分叉、流式运行、桥接回执与确认代理 ──

@bp.route("/api/agent/models", methods=["GET"])
def api_agent_models():
    return _proxy_request("/models", method="GET", timeout=(5.0, 30.0))


@bp.route("/api/agent/prompts", methods=["GET"])
def api_agent_prompts():
    return _proxy_request("/prompts", method="GET", timeout=(5.0, 15.0))


@bp.route("/api/agent/agents-md", methods=["GET", "PUT"])
def api_agent_agents_md():
    return _proxy_request("/agents-md", timeout=(5.0, 15.0))


@bp.route("/api/agent/tools", methods=["GET"])
def api_agent_tools():
    return _proxy_request("/tools", method="GET", timeout=(5.0, 15.0))


@bp.route("/api/agent/custom-models/fetch", methods=["POST"])
def api_agent_custom_models_fetch():
    data = request.get_json(silent=True)
    if data is None:
        data = {}
    if not isinstance(data, dict):
        return _err("invalid_config", 400)
    resolved = _resolve_custom_models_payload(data)
    return _proxy_request("/custom-models/fetch", method="POST", json_body=resolved, timeout=(5.0, 20.0))


@bp.route("/api/agent/sessions", methods=["GET", "POST"])
def api_agent_sessions():
    return _proxy_request("/sessions")


@bp.route("/api/agent/sessions/<session_id>", methods=["GET", "PATCH", "DELETE"])
def api_agent_session_detail(session_id: str):
    return _proxy_request(f"/sessions/{quote(session_id, safe='')}")


@bp.route("/api/agent/sessions/<session_id>/tree", methods=["GET"])
def api_agent_session_tree(session_id: str):
    return _proxy_request(f"/sessions/{quote(session_id, safe='')}/tree", method="GET")


@bp.route("/api/agent/sessions/<session_id>/navigate", methods=["POST"])
def api_agent_session_navigate(session_id: str):
    return _proxy_request(f"/sessions/{quote(session_id, safe='')}/navigate", method="POST")


@bp.route("/api/agent/sessions/<session_id>/runs", methods=["POST"])
def api_agent_session_runs(session_id: str):
    return _proxy_request(
        f"/sessions/{quote(session_id, safe='')}/runs",
        method="POST",
        allow_sse=True,
    )


@bp.route("/api/agent/events", methods=["GET"])
def api_agent_global_events():
    return _proxy_request("/events", method="GET", allow_sse=True)


@bp.route("/api/agent/sessions/<session_id>/events", methods=["GET"])
def api_agent_session_events(session_id: str):
    return _proxy_request(
        f"/sessions/{quote(session_id, safe='')}/events",
        method="GET",
        allow_sse=True,
    )


@bp.route("/api/agent/sessions/<session_id>/steer", methods=["POST"])
def api_agent_session_steer(session_id: str):
    return _proxy_request(f"/sessions/{quote(session_id, safe='')}/steer", method="POST")


@bp.route("/api/agent/sessions/<session_id>/abort", methods=["POST"])
def api_agent_session_abort(session_id: str):
    return _proxy_request(f"/sessions/{quote(session_id, safe='')}/abort", method="POST")


@bp.route("/api/agent/sessions/<session_id>/compact", methods=["POST"])
def api_agent_session_compact(session_id: str):
    return _proxy_request(
        f"/sessions/{quote(session_id, safe='')}/compact",
        method="POST",
        timeout=(5.0, 120.0),
    )


@bp.route("/api/agent/sessions/<session_id>/queue", methods=["DELETE"])
def api_agent_session_queue_clear(session_id: str):
    return _proxy_request(
        f"/sessions/{quote(session_id, safe='')}/queue",
        method="DELETE",
        timeout=(5.0, 15.0),
    )


@bp.route("/api/agent/sessions/<session_id>/queue/<item_id>", methods=["DELETE"])
def api_agent_session_queue_remove(session_id: str, item_id: str):
    return _proxy_request(
        f"/sessions/{quote(session_id, safe='')}/queue/{quote(item_id, safe='')}",
        method="DELETE",
        timeout=(5.0, 15.0),
    )


@bp.route("/api/agent/sessions/<session_id>/queue/<item_id>/promote", methods=["POST"])
def api_agent_session_queue_promote(session_id: str, item_id: str):
    return _proxy_request(
        f"/sessions/{quote(session_id, safe='')}/queue/{quote(item_id, safe='')}/promote",
        method="POST",
        timeout=(5.0, 15.0),
    )


@bp.route("/api/agent/sessions/<session_id>/tasks", methods=["GET"])
def api_agent_session_tasks(session_id: str):
    return _proxy_request(
        f"/sessions/{quote(session_id, safe='')}/tasks",
        method="GET",
        timeout=(5.0, 15.0),
    )


@bp.route("/api/agent/tasks/<task_id>", methods=["GET"])
def api_agent_task_detail(task_id: str):
    return _proxy_request(
        f"/tasks/{quote(task_id, safe='')}",
        method="GET",
        timeout=(5.0, 15.0),
    )


@bp.route("/api/agent/tasks/<task_id>/cancel", methods=["POST"])
def api_agent_task_cancel(task_id: str):
    return _proxy_request(
        f"/tasks/{quote(task_id, safe='')}/cancel",
        method="POST",
        timeout=(5.0, 20.0),
    )


@bp.route("/api/agent/tool-results/<call_id>", methods=["POST"])
def api_agent_tool_results(call_id: str):
    return _proxy_request(f"/tool-results/{quote(call_id, safe='')}", method="POST")


@bp.route("/api/agent/confirmations/<call_id>", methods=["POST"])
def api_agent_confirmations(call_id: str):
    return _proxy_request(f"/confirmations/{quote(call_id, safe='')}", method="POST")


@bp.route("/api/agent/questions/<call_id>", methods=["POST"])
def api_agent_questions(call_id: str):
    return _proxy_request(f"/questions/{quote(call_id, safe='')}", method="POST")


# ── Agent 独立聊天附件目录（.Pi_Agent/attachments，避免污染 ComfyUI input/） ──

_ATTACHMENT_IMAGE_MIME = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
    "image/bmp": ".bmp",
    "image/gif": ".gif",
}
_ATTACHMENT_MAX_BYTES = 50 * 1024 * 1024
_ATTACHMENT_NAME_RE = re.compile(r"^[A-Za-z0-9._-]{1,128}$")
_ATTACHMENT_SAFE_EXT_RE = re.compile(r"^\.[a-z0-9]{1,12}$")
_ATTACHMENT_FORCE_DOWNLOAD_EXTS = {".html", ".htm", ".xhtml", ".svg"}


_AGENT_MD_MAX_BYTES = 16 * 1024
_USER_SKILL_FILE_MAX_BYTES = 64 * 1024
_USER_SKILLS_TOTAL_MAX_BYTES = 512 * 1024
_USER_SKILL_KEY_RE = re.compile(
    r"^(?:[A-Za-z0-9][A-Za-z0-9._-]{0,63}\.md|[A-Za-z0-9][A-Za-z0-9._-]{0,63}/SKILL\.md)$"
)


def _agent_data_dir() -> Path:
    return (cfg.WORKSPACE_ROOT / ".Pi_Agent").resolve()


def read_user_agents_md() -> str:
    """读取用户级 .Pi_Agent/AGENTS.md（与 agent/src/agents-md.ts 保持一致）。"""
    target = _agent_data_dir() / "AGENTS.md"
    if not target.is_file():
        return ""
    try:
        raw = target.read_bytes()
        if len(raw) > _AGENT_MD_MAX_BYTES:
            return ""
        return raw.decode("utf-8", errors="replace").replace("\r\n", "\n")
    except OSError:
        return ""


def write_user_agents_md(content: str) -> None:
    """原子写入或清空用户级 .Pi_Agent/AGENTS.md。"""
    if not isinstance(content, str):
        raise ValueError("AGENTS.md content must be a string")
    normalized = content.replace("\r\n", "\n")
    encoded = normalized.encode("utf-8")
    if len(encoded) > _AGENT_MD_MAX_BYTES:
        raise ValueError(f"AGENTS.md exceeds {_AGENT_MD_MAX_BYTES // 1024} KB limit")
    data_dir = _agent_data_dir()
    target = data_dir / "AGENTS.md"
    if not normalized.strip():
        if target.exists():
            target.unlink()
        return
    data_dir.mkdir(parents=True, exist_ok=True)
    tmp = data_dir / f".AGENTS.md.{uuid.uuid4().hex[:8]}.tmp"
    tmp.write_bytes(encoded)
    os.replace(tmp, target)


def export_user_agent_skills() -> dict[str, str]:
    """按 agent/src/skills.ts 目录约定导出 .Pi_Agent/skills/ 下的用户自定义技能。"""
    skills_dir = _agent_data_dir() / "skills"
    if not skills_dir.is_dir():
        return {}
    exported: dict[str, str] = {}
    total_bytes = 0
    try:
        entries = sorted(skills_dir.iterdir(), key=lambda p: p.name)
    except OSError:
        return {}
    for entry in entries:
        if entry.name.startswith("."):
            continue
        rel_key = ""
        target: Path | None = None
        if entry.is_file() and entry.name.lower().endswith(".md"):
            rel_key = entry.name
            target = entry
        elif entry.is_dir():
            cand = entry / "SKILL.md"
            if cand.is_file():
                rel_key = f"{entry.name}/SKILL.md"
                target = cand
        if not target or not _USER_SKILL_KEY_RE.match(rel_key):
            continue
        try:
            raw = target.read_bytes()
        except OSError:
            continue
        if len(raw) == 0 or len(raw) > _USER_SKILL_FILE_MAX_BYTES:
            continue
        if total_bytes + len(raw) > _USER_SKILLS_TOTAL_MAX_BYTES:
            break
        exported[rel_key] = raw.decode("utf-8", errors="replace").replace("\r\n", "\n")
        total_bytes += len(raw)
    return exported


def import_user_agent_skills(skills_map: dict) -> int:
    """安全校验并原子写入用户自定义技能目录 .Pi_Agent/skills/。"""
    if not isinstance(skills_map, dict):
        raise ValueError("agent_skills must be an object")
    validated: list[tuple[str, bytes]] = []
    total_bytes = 0
    for rel_key, content in skills_map.items():
        if not isinstance(rel_key, str) or not _USER_SKILL_KEY_RE.match(rel_key):
            raise ValueError(f"invalid skill path: {rel_key}")
        if not isinstance(content, str):
            raise ValueError(f"skill content must be a string: {rel_key}")
        encoded = content.replace("\r\n", "\n").encode("utf-8")
        if len(encoded) == 0 or len(encoded) > _USER_SKILL_FILE_MAX_BYTES:
            raise ValueError(f"skill size out of bounds: {rel_key}")
        total_bytes += len(encoded)
        if total_bytes > _USER_SKILLS_TOTAL_MAX_BYTES:
            raise ValueError("agent_skills exceeds total size limit")
        validated.append((rel_key, encoded))

    skills_dir = _agent_data_dir() / "skills"
    skills_dir.mkdir(parents=True, exist_ok=True)
    for rel_key, encoded in validated:
        target = (skills_dir / rel_key).resolve()
        target.relative_to(skills_dir.resolve())
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.parent / f".{target.name}.{uuid.uuid4().hex[:8]}.tmp"
        tmp.write_bytes(encoded)
        os.replace(tmp, target)
    return len(validated)


def _agent_attachments_dir() -> Path:
    d = (_agent_data_dir() / "attachments").resolve()
    d.mkdir(parents=True, exist_ok=True)
    return d


def _resolve_attachment_file(filename: str) -> Path | None:
    clean = (filename or "").strip()
    if not clean or "/" in clean or "\\" in clean or ".." in clean or not _ATTACHMENT_NAME_RE.match(clean):
        return None
    root = _agent_attachments_dir()
    target = (root / clean).resolve()
    try:
        target.relative_to(root)
    except ValueError:
        return None
    return target


def _safe_attachment_ext(orig_name: str, mime: str) -> str:
    suffix = Path(orig_name or "").suffix.lower()
    if suffix and _ATTACHMENT_SAFE_EXT_RE.match(suffix):
        return suffix
    guessed = mimetypes.guess_extension(mime) if mime else None
    if guessed and _ATTACHMENT_SAFE_EXT_RE.match(guessed.lower()):
        return guessed.lower()
    return ""


@bp.route("/api/agent/attachments", methods=["POST"])
def api_agent_attachments_upload():
    file = request.files.get("file")
    if file is None or not file.filename:
        return _err("invalid_attachment", 400)
    orig_name = Path(file.filename).name
    raw_mime = (file.mimetype or "").split(";")[0].strip().lower()
    guessed_mime = (mimetypes.guess_type(orig_name)[0] or "").lower()
    mime = raw_mime if raw_mime and raw_mime != "application/octet-stream" else (guessed_mime or raw_mime or "application/octet-stream")

    raw = file.read(_ATTACHMENT_MAX_BYTES + 1)
    if len(raw) == 0:
        return _err("empty_attachment", 400)
    if len(raw) > _ATTACHMENT_MAX_BYTES:
        return _err("attachment_too_large", 413)

    width = None
    height = None
    is_image = mime in _ATTACHMENT_IMAGE_MIME
    if is_image:
        ext = _ATTACHMENT_IMAGE_MIME[mime]
        try:
            from io import BytesIO
            from PIL import Image

            with Image.open(BytesIO(raw)) as im:
                im.verify()
            with Image.open(BytesIO(raw)) as im:
                width, height = im.size
                fmt = (im.format or "").upper()
                if fmt == "PNG":
                    ext, mime = ".png", "image/png"
                elif fmt == "JPEG":
                    ext, mime = ".jpg", "image/jpeg"
                elif fmt == "WEBP":
                    ext, mime = ".webp", "image/webp"
                elif fmt == "BMP":
                    ext, mime = ".bmp", "image/bmp"
                elif fmt == "GIF":
                    ext, mime = ".gif", "image/gif"
        except Exception:
            return _err("invalid_image", 400)
    else:
        ext = _safe_attachment_ext(orig_name, mime)

    out_name = f"att_{uuid.uuid4().hex[:12]}{ext}"
    target = _agent_attachments_dir() / out_name
    tmp = target.with_suffix(target.suffix + ".tmp")
    with open(tmp, "wb") as fh:
        fh.write(raw)
    os.replace(tmp, target)

    return jsonify(
        ok=True,
        filename=out_name,
        path=str(target),
        mime_type=mime,
        size=len(raw),
        **(dict(width=width, height=height) if width and height else {}),
    ), 201


@bp.route("/api/agent/attachments/<path:filename>", methods=["GET"])
def api_agent_attachments_get(filename: str):
    target = _resolve_attachment_file(filename)
    if target is None or not target.is_file():
        return _err("attachment_not_found", 404)
    as_att = target.suffix.lower() in _ATTACHMENT_FORCE_DOWNLOAD_EXTS
    resp = send_file(target, max_age=86400, as_attachment=as_att)
    resp.headers["X-Content-Type-Options"] = "nosniff"
    return resp


@bp.route("/api/agent/attachments/<path:filename>/copy-to-input", methods=["POST"])
def api_agent_attachments_copy_to_input(filename: str):
    src = _resolve_attachment_file(filename)
    if src is None or not src.is_file():
        return _err("attachment_not_found", 404)

    input_dir = Path(cfg.COMFYUI_DIR) / "input"
    input_dir.mkdir(parents=True, exist_ok=True)
    ext = src.suffix.lower() or ".png"
    dst_name = f"comfycarry_agent_{uuid.uuid4().hex[:10]}{ext}"
    dst = input_dir / dst_name
    shutil.copy2(src, dst)

    width = None
    height = None
    try:
        from PIL import Image

        with Image.open(dst) as im:
            width, height = im.size
    except Exception:
        pass

    return jsonify(
        ok=True,
        filename=dst_name,
        **(dict(width=width, height=height) if width and height else {}),
    )
