"""
ComfyCarry — 内置 AI 助手配置与无缓冲 HTTP/SSE 代理蓝图

职责：
1. 提供仅限本机回环 + 内部令牌访问的 `GET /api/agent/internal/config`
2. 代理 `/api/agent/*` 到本机 Node Agent（普通 JSON 原样透传，SSE 零缓冲流式透传）
3. 暴露配置、服务控制与聊天附件 HTTP 路由（业务逻辑下沉至 services/agent_config.py 与 services/agent_storage.py）
"""

from __future__ import annotations

from functools import partial
import logging
import re
from urllib.parse import quote

from flask import Blueprint, Response, jsonify, request, send_file
import requests
from requests.adapters import HTTPAdapter

from ..services import agent_serve
from ..services.agent_config import (
    AgentConfigError,
    DEFAULT_AGENT_CONFIG,
    DEFAULT_AGENT_UI,
    EXTRA_SECRET_KEYS,
    VALID_CUSTOM_APIS,
    VALID_MODES,
    VALID_QUEUE_MODES,
    VALID_UI_FONT_SIZES,
    VALID_UI_SEND_KEYS,
    VALID_UI_WINDOW_SIZES,
    _normalize_mode,
    _resolve_custom_models_payload,
    _resolve_test_payload,
    get_agent_config,
    is_agent_configured,
    mask_api_key,
    save_agent_config,
)
from ..services.agent_storage import (
    ATTACHMENT_MAX_BYTES,
    AgentAttachmentError,
    copy_attachment_to_comfy_input,
    export_user_agent_skills,
    import_user_agent_skills,
    read_user_agents_md,
    resolve_attachment_file,
    save_uploaded_attachment,
    should_force_download_attachment,
    write_user_agents_md,
)
from ..utils import api_err

logger = logging.getLogger(__name__)

bp = Blueprint("agent", __name__)
_err = partial(api_err, "agent")

_LOOPBACK_ADDRS = frozenset({"127.0.0.1", "::1", "::ffff:127.0.0.1"})

def _build_loopback_session() -> requests.Session:
    session = requests.Session()
    # 回环代理不走环境变量代理，避免 HTTP_PROXY/ALL_PROXY 劫持或泄露内部令牌
    session.trust_env = False
    adapter = HTTPAdapter(pool_connections=16, pool_maxsize=32)
    session.mount("http://", adapter)
    session.mount("https://", adapter)
    return session


_loopback_session = _build_loopback_session()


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
                "Cache-Control": "no-cache, no-transform",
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
    from ..services.log_service import parse_log_query, read_history
    lines, before = parse_log_query(request.args, default_lines=200)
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


# ── 模型目录、提示词/工具元数据、会话、树形分叉、事件流、桥接回执与确认代理 ──

@bp.route("/api/agent/custom-models/fetch", methods=["POST"])
def api_agent_custom_models_fetch():
    data = request.get_json(silent=True)
    if data is None:
        data = {}
    if not isinstance(data, dict):
        return _err("invalid_config", 400)
    resolved = _resolve_custom_models_payload(data)
    return _proxy_request("/custom-models/fetch", method="POST", json_body=resolved, timeout=(5.0, 20.0))


_PROXY_PATH_PARAM_RE = re.compile(r"<(\w+)>")


def _register_proxy_route(
    endpoint: str,
    upstream_rule: str,
    methods: tuple[str, ...],
    *,
    allow_sse: bool = False,
    timeout: float | tuple[float, float | None] = (5.0, 60.0),
) -> None:
    fixed_method = methods[0] if len(methods) == 1 else None
    upstream_tpl = _PROXY_PATH_PARAM_RE.sub(r"{\1}", upstream_rule)

    def _view(**path_params):
        quoted = {k: quote(str(v), safe="") for k, v in path_params.items()}
        upstream_path = upstream_tpl.format(**quoted) if quoted else upstream_tpl
        return _proxy_request(
            upstream_path,
            method=fixed_method,
            allow_sse=allow_sse,
            timeout=timeout,
        )

    _view.__name__ = endpoint
    bp.add_url_rule(
        f"/api/agent{upstream_rule}",
        endpoint=endpoint,
        view_func=_view,
        methods=list(methods),
    )


@bp.route("/api/agent/confirmations/<call_id>", methods=["POST"])
def api_agent_confirmations(call_id: str):
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        body = {}
    resp = _proxy_request(
        f"/confirmations/{quote(str(call_id), safe='')}",
        method="POST",
        json_body=body,
    )
    status_code = resp[1] if isinstance(resp, tuple) else getattr(resp, "status_code", 500)
    if body.get("decision") == "allow_always" and status_code == 200:
        try:
            save_agent_config({"bash_confirm": False}, notify=False)
        except Exception as exc:
            logger.warning("[agent] 持久化 bash_confirm=false 失败: %s", exc)
    return resp


_AGENT_PROXY_ROUTES: tuple[tuple[str, str, tuple[str, ...], dict], ...] = (
    ("api_agent_models", "/models", ("GET",), {"timeout": (5.0, 30.0)}),
    ("api_agent_prompts", "/prompts", ("GET",), {"timeout": (5.0, 15.0)}),
    ("api_agent_agents_md", "/agents-md", ("GET", "PUT"), {"timeout": (5.0, 15.0)}),
    ("api_agent_tools", "/tools", ("GET",), {"timeout": (5.0, 15.0)}),
    ("api_agent_sessions", "/sessions", ("GET", "POST"), {}),
    ("api_agent_session_detail", "/sessions/<session_id>", ("GET", "PATCH", "DELETE"), {}),
    ("api_agent_session_tree", "/sessions/<session_id>/tree", ("GET",), {}),
    ("api_agent_session_navigate", "/sessions/<session_id>/navigate", ("POST",), {}),
    ("api_agent_global_events", "/events", ("GET",), {"allow_sse": True}),
    ("api_agent_session_messages", "/sessions/<session_id>/messages", ("POST",), {}),
    ("api_agent_session_attach", "/sessions/<session_id>/attach", ("POST",), {"timeout": (5.0, 15.0)}),
    ("api_agent_session_abort", "/sessions/<session_id>/abort", ("POST",), {}),
    ("api_agent_session_compact", "/sessions/<session_id>/compact", ("POST",), {"timeout": (5.0, 15.0)}),
    ("api_agent_session_queue_clear", "/sessions/<session_id>/queue", ("DELETE",), {"timeout": (5.0, 15.0)}),
    ("api_agent_session_queue_remove", "/sessions/<session_id>/queue/<item_id>", ("DELETE",), {"timeout": (5.0, 15.0)}),
    ("api_agent_session_queue_promote", "/sessions/<session_id>/queue/<item_id>/promote", ("POST",), {"timeout": (5.0, 15.0)}),
    ("api_agent_session_tasks", "/sessions/<session_id>/tasks", ("GET",), {"timeout": (5.0, 15.0)}),
    ("api_agent_task_detail", "/tasks/<task_id>", ("GET",), {"timeout": (5.0, 15.0)}),
    ("api_agent_task_cancel", "/tasks/<task_id>/cancel", ("POST",), {"timeout": (5.0, 20.0)}),
    ("api_agent_tool_results", "/tool-results/<call_id>", ("POST",), {}),
    ("api_agent_questions", "/questions/<call_id>", ("POST",), {}),
)

for _ep, _rule, _methods, _opts in _AGENT_PROXY_ROUTES:
    _register_proxy_route(_ep, _rule, _methods, **_opts)



# ── Agent 独立聊天附件 HTTP 路由 ─────────────────────────────────────

@bp.route("/api/agent/attachments", methods=["POST"])
def api_agent_attachments_upload():
    # 先于 multipart 解析拦截明显超限请求，避免超大上传占满内存/临时盘
    if request.content_length and request.content_length > ATTACHMENT_MAX_BYTES + 1024 * 1024:
        return _err("attachment_too_large", 413)
    session_id = (request.form.get("session_id") or "").strip()
    try:
        result = save_uploaded_attachment(request.files.get("file"), session_id)
    except AgentAttachmentError as exc:
        return _err(exc.key, exc.status_code)
    return jsonify(ok=True, **result), 201


@bp.route("/api/agent/attachments/<path:filename>", methods=["GET"])
def api_agent_attachments_get(filename: str):
    target = resolve_attachment_file(filename)
    if target is None or not target.is_file():
        return _err("attachment_not_found", 404)
    as_att = should_force_download_attachment(target)
    resp = send_file(target, max_age=86400, as_attachment=as_att)
    resp.headers["X-Content-Type-Options"] = "nosniff"
    return resp


@bp.route("/api/agent/attachments/<path:filename>/copy-to-input", methods=["POST"])
def api_agent_attachments_copy_to_input(filename: str):
    try:
        result = copy_attachment_to_comfy_input(filename)
    except AgentAttachmentError as exc:
        return _err(exc.key, exc.status_code)
    return jsonify(ok=True, **result)
