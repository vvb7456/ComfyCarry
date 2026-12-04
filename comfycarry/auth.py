from functools import partial
import logging
import os
import secrets

from flask import Blueprint, request, jsonify, redirect, session
from flask.sessions import SecureCookieSessionInterface, SecureCookieSession
from itsdangerous import BadSignature

from . import config
from .utils import api_err

auth_bp = Blueprint("auth", __name__)
_auth_log = logging.getLogger("comfycarry.auth")


_err = partial(api_err, "auth")


# ── 自定义 Session Interface ─────────────────────────────────
# 容忍 NTP 时钟回调导致的 "future timestamp" (Signature age < 0)
class DebugSessionInterface(SecureCookieSessionInterface):
    def open_session(self, app, req):
        s = self.get_signing_serializer(app)
        if s is None:
            return None
        val = req.cookies.get(self.get_cookie_name(app))
        if not val:
            return self.session_class()
        max_age = int(app.permanent_session_lifetime.total_seconds())
        try:
            data = s.loads(val, max_age=max_age)
            return self.session_class(data)
        except BadSignature as e:
            # NTP clock skew: cookie signed slightly in the future
            # HMAC is valid, only the timestamp check fails — safe to accept
            if "< 0 seconds" in str(e):
                try:
                    data = s.loads(val)  # skip age check
                    _auth_log.info("session accepted despite clock skew: %s", e)
                    return self.session_class(data)
                except BadSignature:
                    pass
            _auth_log.warning(
                "session BadSignature on %s %s | error=%s cookie_len=%d cookie_prefix=%s",
                req.method, req.path, e, len(val), val[:32],
            )
            return self.session_class()


@auth_bp.route("/login", methods=["POST"])
def login():
    pw = (request.get_json(silent=True) or {}).get("password", "")
    if pw == config.DASHBOARD_PASSWORD:
        session.permanent = True
        session["authed"] = True
        return jsonify(ok=True)
    return _err("invalid_password", 401)


@auth_bp.route("/logout", methods=["POST"])
def logout():
    session.clear()
    return jsonify(ok=True)


def register_auth_middleware(app):
    # Setup 阶段额外放行的精确路由 (集中维护)
    _SETUP_OPEN_ROUTES = {
        "/api/settings/import-config",     # 配置导入
        "/api/tunnel/validate",            # Tunnel 验证 (Wizard Step 2)
        "/api/tunnel/public/status",       # 公共节点容量 (Wizard Step 2)
        "/api/agent/models",               # AI 助手模型目录 (Wizard Step 6)
        "/api/agent/custom-models",        # AI 助手自定义端点拉取模型 (Wizard Step 6)
        "/api/agent/test",                 # AI 助手连通性测试 (Wizard Step 6)
        "/api/agent/config",               # AI 助手配置读写 (Wizard Step 6)
        "/api/agent/health",               # AI 助手健康状态 (Wizard Step 6)
        "/api/sync/remotes/oauth/start",   # OAuth authorize 启动 (Wizard Step 4)
        "/api/sync/remotes/oauth/status",  # OAuth 状态轮询
        "/api/sync/remotes/oauth/paste",   # OAuth 回调 URL 提交
        "/api/sync/remotes/oauth/cancel",  # OAuth 取消
        "/api/sync/remotes/oauth/drives",  # OAuth 驱动器发现
        "/api/sync/remotes/browse",        # 远程目录浏览 (Wizard Step 4 目录选择器, staged)
        "/api/sync/remotes/mkdir",         # 远程目录新建 (同上)
    }

    # 部署完成后**不再**免鉴权的 setup 路由 —— deploy/remotes 会改写
    # 向导状态、拉起部署或代面板发外部请求; state/logs/stream 虽只读, 但 state
    # 响应含部署计划里的密码与各项 API 凭据, logs/stream 会流出部署日志, 而
    # wizard 前端只在 setup 未完成时才会加载 (frontend.index 那之后不再下发
    # wizard.html), 部署完成后没有合法消费方。
    # 部署完成的瞬间已建立的 logs/stream SSE 不受影响 (中间件只在请求建立时
    # 校验), done 事件送达后前端即 close()。
    # 正常的重新部署路径是先调 /api/settings/reinitialize (需鉴权) 删掉
    # setup state 和 ComfyUI 目录, 那之后 _is_setup_complete() 为假, 这里
    # 自然重新放行。
    _SETUP_PRIVILEGED_ROUTES = {
        "/api/setup/state",
        "/api/setup/remotes",
        "/api/setup/deploy",
        "/api/setup/logs/stream",
    }
    _SETUP_PRIVILEGED_PREFIXES = (
        "/api/setup/remotes/",
    )

    _LOOPBACK_ADDRS = frozenset({"127.0.0.1", "::1", "::ffff:127.0.0.1"})

    @app.before_request
    def check_auth():
        # 内置 Node Agent 仅限本机回环 + 内存内部令牌放行 (独立于面板 API Key,
        # 面板重置 API Key 或向导未完成阶段均不影响内置 Agent 调回 5000)
        internal_token = request.headers.get("X-Agent-Internal-Token") or ""
        if internal_token and (request.remote_addr or "") in _LOOPBACK_ADDRS:
            from .services import agent_serve
            if agent_serve.verify_internal_token(internal_token):
                return
        # 托管开通交付验收探针: 无面板会话凭据的外网 GET, 与 /api/version
        # 同级豁免; 仅精确路径 + GET, POST/子路径/其他方法一律走正常鉴权。
        # 放在 setup 判断之前, 部署前后均可达 (不受 setup 503/重定向影响)。
        if request.method == "GET" and request.path == "/api/provisioning/readiness":
            return
        # Setup 相关路由: 部署未完成时全部放行 (此时还没有密码);
        # 已完成则把写/触发类路由交回正常鉴权, 只读的继续放行。
        if request.path.startswith("/api/setup/") or request.path == "/setup":
            if not (config._is_setup_complete() and (
                request.path in _SETUP_PRIVILEGED_ROUTES
                or request.path.startswith(_SETUP_PRIVILEGED_PREFIXES)
            )):
                return
        # Setup 阶段额外放行的路由
        if not config._is_setup_complete() and (
            request.path in _SETUP_OPEN_ROUTES
            or request.path == "/api/settings/cloud-backups"
            or request.path.startswith("/api/settings/cloud-backups/")
        ):
            return
        if request.path in ("/login", "/favicon.ico", "/api/version"):
            return
        # Companion 客户端连接: 仅凭面板密码换 API Key, 自身做密码校验,
        # 在鉴权前放行 (此时客户端无任何凭据)。仅放行该单一 POST 端点。
        if request.method == "POST" and request.path == "/api/companion/connect":
            return
        if (
            request.path.startswith("/static/")
            or request.path.startswith("/assets/")
            or request.path.startswith("/fonts/")
            or request.path in (
                "/apple-touch-icon.png",
                "/logo-mark.svg", "/logo-tile.svg",
            )
        ):
            return
        # 如果尚未完成部署向导, 重定向到向导页
        if not config._is_setup_complete():
            if request.path.startswith("/api/"):
                return _err("setup_required", 503, _extra={"setup_required": True})
            if request.path != "/":
                return redirect("/")
            return  # 让 index() 处理向导页渲染
        # 正常鉴权
        if not config.DASHBOARD_PASSWORD:
            return
        if session.get("authed"):
            return
        # API Key 认证 (X-API-Key header 或 Authorization: Bearer)
        api_key = request.headers.get("X-API-Key") or ""
        if not api_key:
            auth_header = request.headers.get("Authorization", "")
            if auth_header.startswith("Bearer "):
                api_key = auth_header[7:]
        if api_key and any(key and secrets.compare_digest(api_key.encode(), key.encode())
                           for key in (config.API_KEY, os.environ.get("MANAGEMENT_API_KEY", ""))):
            return
        if request.path.startswith("/api/"):
            cookie_name = app.config.get("SESSION_COOKIE_NAME", "")
            _auth_log.warning(
                "401 %s | cookie_present=%s",
                request.path,
                cookie_name in request.cookies,
            )
            return _err("unauthorized", 401)
        return redirect("/login")
