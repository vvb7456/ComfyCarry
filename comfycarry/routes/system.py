from functools import partial
import os
import re
import subprocess
import time

from flask import Blueprint, jsonify, request, Response

import requests as req_lib

from ..config import SCRIPT_DIR, COMFYUI_URL, APP_VERSION, WORKSPACE_ROOT
from ..utils import _run_cmd, get_pm2_procs, api_err
from ..services import system_monitor
from ..services.cf_runtime import active_cf_name

bp = Blueprint("system", __name__)


# ====================================================================
# 响应文案 —— key + params, 由前端翻译 (i18n/locales/*/system.json)
# 契约同 sync.py: error_key=system.err.<key> + error_params; str(e)
# 原文不翻译, 作为 detail 参数透传。
# ====================================================================
_err = partial(api_err, "system")


# 托管模式下由 entrypoint 拉起的平台侧后台守护进程, 不属于用户可管理服务
_INTERNAL_DAEMON_PROCS = frozenset({"management-agent", "usage-collector"})


@bp.route("/api/version")
def api_version():
    return jsonify(get_version())


_build_version_cache: tuple[tuple[str, float | None], dict[str, str]] | None = None


def _get_build_version() -> dict[str, str]:
    global _build_version_cache
    version_file = os.path.join(SCRIPT_DIR, ".version")
    try:
        mtime: float | None = os.path.getmtime(version_file)
    except OSError:
        mtime = None

    cache_key = (SCRIPT_DIR, mtime)
    if _build_version_cache and _build_version_cache[0] == cache_key:
        return dict(_build_version_cache[1])

    info: dict[str, str] = {"version": APP_VERSION, "branch": "", "commit": ""}
    if mtime is not None:
        try:
            with open(version_file, "r", encoding="utf-8") as f:
                for line in f:
                    line = line.strip()
                    if "=" in line:
                        k, v = line.split("=", 1)
                        info[k.strip().lower()] = v.strip()
        except Exception:
            pass
    if not info.get("commit") and os.path.exists(os.path.join(SCRIPT_DIR, ".git")):
        try:
            result = subprocess.run(
                ["git", "rev-parse", "HEAD"], capture_output=True, text=True,
                cwd=SCRIPT_DIR, timeout=3
            )
            if result.returncode == 0:
                info["commit"] = result.stdout.strip()
            result2 = subprocess.run(
                ["git", "rev-parse", "--abbrev-ref", "HEAD"], capture_output=True, text=True,
                cwd=SCRIPT_DIR, timeout=3
            )
            if result2.returncode == 0:
                info["branch"] = result2.stdout.strip()
        except Exception:
            pass

    _build_version_cache = (cache_key, dict(info))
    return info


def get_version():
    from ..services.managed_tunnel import is_managed
    from ..services.cloud_backup import short_gpu_name

    version_info: dict = _get_build_version()
    version_info["managed"] = is_managed()
    version_info["gpu_name"] = short_gpu_name()
    return version_info


@bp.route("/api/system/stats")
def api_system_stats():
    return jsonify(system_monitor.get_stats())


def get_services():
    try:
        return {"services": [{
            "name": s.get("name"), "pm_id": s.get("pm_id"),
            "status": s.get("pm2_env", {}).get("status"),
            "cpu": s.get("monit", {}).get("cpu", 0),
            "memory": s.get("monit", {}).get("memory", 0),
            "restarts": s.get("pm2_env", {}).get("restart_time", 0),
            "uptime": s.get("pm2_env", {}).get("pm_uptime", 0),
            "pid": s.get("pid"),
        } for s in get_pm2_procs() if s.get("name") not in _INTERNAL_DAEMON_PROCS]}
    except Exception as e:
        return {"services": [], "error": str(e)}


@bp.route("/api/services/<name>/<action>", methods=["POST"])
def api_service_action(name, action):
    if action not in ("restart", "stop", "start"):
        return _err("invalid_action")
    if not re.match(r'^[\w\-]+$', name) or name in _INTERNAL_DAEMON_PROCS:
        return _err("invalid_service")
    out = _run_cmd(f"pm2 {action} {name}", timeout=10)
    return jsonify({"ok": True, "output": out})


def _pm2_log_path(name: str) -> str | None:
    """返回进程的合并日志文件路径 /workspace/<name>.log。

    所有 pm2 进程在启动时都带 ``--log /workspace/<name>.log --merge-logs`` (bootstrap
    负责 dashboard/jupyter, app.py 负责 comfy), out+err 合并到这一个文件。
    进程存在性查 jlist (3s 缓存, 不存在则返回 None), 路径用约定而非 jlist 的
    pm_out_log_path (后者在 resurrect 恢复的旧配置下指向默认 ~/.pm2/logs/)。

    注: cf-tunnel 的日志文件是 /workspace/tunnel.log (非 cf-tunnel.log),
    但 tunnel 页走自己的 /api/tunnel/logs 端点, 不经过这里。
    """
    try:
        names = {p.get("name") for p in get_pm2_procs()}
    except Exception:
        return None
    return str(WORKSPACE_ROOT / f"{name}.log") if name in names else None


@bp.route("/api/logs/<name>")
def api_logs(name):
    """获取 PM2 进程日志 history (行号游标分页)。

    - ?lines=N           末尾 N 行 (默认 100)
    - ?before=K&lines=N  第 K 行 (含) 之前的 N 行 (往上滚懒加载)
    返回 {"entries": [{line, text, level}], "total": 文件总行数}。
    """
    if not re.match(r'^[\w\-]+$', name):
        return _err("invalid_service")
    path = _pm2_log_path(name)
    if not path:
        return jsonify({"entries": [], "total": 0})

    try:
        lines = int(request.args.get("lines", "100"))
    except (ValueError, TypeError):
        lines = 100
    before = request.args.get("before")
    before = int(before) if before and before.isdigit() else None

    from ..services.log_service import read_history
    return jsonify(read_history(path, before=before, lines=lines))


@bp.route("/api/logs/<name>/stream")
def api_logs_stream(name):
    """SSE - PM2 进程日志实时流 (tail -f 日志文件)。

    服务没跑时文件仍在磁盘, tail -f 照常打开 -> onopen 触发, 不卡 loading。
    """
    if not re.match(r'^[\w\-]+$', name):
        return _err("invalid_service")
    path = _pm2_log_path(name)
    if not path:
        # 进程不存在: 保持 SSE 挂起 (定期心跳), 每轮检查进程是否出现,
        # 出现则结束心跳让 EventSource 重连到真正的 tail -f。
        def heartbeat():
            import time as _time
            while True:
                yield ": heartbeat\n\n"
                _time.sleep(15)
                if _pm2_log_path(name):
                    return
        return Response(heartbeat(), mimetype="text/event-stream",
                        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

    from ..services.log_service import stream_tail
    return Response(stream_tail(path), mimetype="text/event-stream",
                    headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@bp.route("/api/overview")
def api_overview():
    from . import tunnel as tunnel_mod, jupyter as jupyter_mod, comfyui as comfyui_mod
    from ..services import sync_engine, comfyui_bridge

    result = {}

    result["system"] = system_monitor.get_stats()

    result["services"] = get_services()

    comfyui = {"online": False, "version": "", "pytorch_version": "",
               "python_version": "", "queue_pending": 0, "queue_running": 0,
               "current_prompt_id": None, "progress": None,
               "port": comfyui_mod.comfyui_port()}

    # 先检查 PM2 状态, 避免 ComfyUI 离线时浪费 6s 在 HTTP 超时上
    comfy_pm2_online = False
    for svc in result.get("services", {}).get("services", []):
        if svc.get("name") == "comfy":
            comfyui["pm2_status"] = svc.get("status")
            comfyui["pm2_uptime"] = svc.get("uptime")
            comfyui["pm2_restarts"] = svc.get("restarts", 0)
            comfy_pm2_online = svc.get("status") == "online"
            break

    if comfy_pm2_online:
        try:
            r = req_lib.get(f"{COMFYUI_URL}/system_stats", timeout=2)
            if r.ok:
                d = r.json()
                comfyui["online"] = True
                sys_info = d.get("system", {})
                comfyui["version"] = sys_info.get("comfyui_version", "")
                comfyui["pytorch_version"] = sys_info.get("pytorch_version", "")
                comfyui["python_version"] = sys_info.get("python_version", "")
        except Exception:
            pass
        try:
            r = req_lib.get(f"{COMFYUI_URL}/queue", timeout=2)
            if r.ok:
                q = r.json()
                comfyui["queue_running"] = len(q.get("queue_running", []))
                comfyui["queue_pending"] = len(q.get("queue_pending", []))
        except Exception:
            pass

    # Execution state from WS bridge
    bridge = comfyui_bridge.get_bridge()
    if bridge and bridge._exec_info:
        comfyui["executing"] = True
        comfyui["exec_start_time"] = bridge._exec_info.get("start_time")
        if bridge._last_progress:
            comfyui["progress"] = bridge._last_progress
    else:
        comfyui["executing"] = False

    result["comfyui"] = comfyui

    sync_status = {
        "worker_running": sync_engine.is_worker_running(),
        "rules_count": 0,
        "last_log_lines": [],
    }
    try:
        rules = sync_engine._load_sync_rules()
        sync_status["rules_count"] = len(rules)
        sync_status["active_rules"] = len([r for r in rules if r.get("enabled", True)])
        sync_status["watch_rules"] = len([r for r in rules
                                          if r.get("trigger") == "watch" and r.get("enabled", True)])
    except Exception:
        pass
    log_buf = sync_engine.get_sync_log_buffer()
    if log_buf:
        sync_status["last_log_lines"] = list(log_buf)[-5:]
    result["sync"] = sync_status

    tunnel_info = {"running": False, "urls": {}}
    try:
        tunnel_data = tunnel_mod._build_tunnel_status()
        tunnel_info["configured"] = tunnel_data.get("configured", False)
        tunnel_info["urls"] = tunnel_data.get("urls", {})
        tunnel_info["cloudflared"] = tunnel_data.get("cloudflared", "unknown")
        tunnel_info["domain"] = tunnel_data.get("domain", "")
        tunnel_info["subdomain"] = tunnel_data.get("subdomain", "")
        tunnel_info["effective_status"] = tunnel_data.get("effective_status", "unconfigured")
        tunnel_info["tunnel_mode"] = tunnel_data.get("tunnel_mode", "")
        if tunnel_data.get("public"):
            tunnel_info["public"] = tunnel_data["public"]
        tunnel_status = tunnel_data.get("tunnel", {})
        tunnel_info["status"] = tunnel_status.get("status", "inactive")
        tunnel_info["running"] = tunnel_info["effective_status"] == "online"
    except Exception:
        pass
    cf_name = active_cf_name()
    for svc in result.get("services", {}).get("services", []):
        if svc.get("name") == cf_name:
            tunnel_info["pm2_status"] = svc.get("status")
            break
    result["tunnel"] = tunnel_info

    try:
        result["jupyter"] = jupyter_mod.get_jupyter_status()
    except Exception:
        result["jupyter"] = {"online": False}

    downloads = {"active": [], "active_count": 0, "queue_count": 0}
    try:
        from ..services.download_engine import get_engine as _get_dl_engine
        tasks = _get_dl_engine().list_tasks()
        active = [t for t in tasks if t["status"] == "active"]
        queued = [t for t in tasks if t["status"] == "queued"]
        downloads["active"] = active[:3]
        downloads["active_count"] = len(active)
        downloads["queue_count"] = len(queued)
    except Exception:
        pass
    result["downloads"] = downloads

    result["version"] = get_version()

    return jsonify(result)


@bp.route("/api/activity")
def api_activity():
    from ..services import sync_engine, comfyui_bridge

    result = {}

    comfyui = {"online": False, "queue_running": 0, "queue_pending": 0}
    try:
        r = req_lib.get(f"{COMFYUI_URL}/queue", timeout=2)
        if r.ok:
            comfyui["online"] = True
            q = r.json()
            comfyui["queue_running"] = len(q.get("queue_running", []))
            comfyui["queue_pending"] = len(q.get("queue_pending", []))
    except Exception:
        pass

    # Execution state from WS bridge
    bridge = comfyui_bridge.get_bridge()
    if bridge and bridge._exec_info:
        comfyui["executing"] = True
        comfyui["exec_start_time"] = bridge._exec_info.get("start_time")
        if bridge._last_progress:
            comfyui["progress"] = bridge._last_progress
    else:
        comfyui["executing"] = False
    result["comfyui"] = comfyui

    downloads = {"active": [], "active_count": 0, "queue_count": 0}
    try:
        from ..services.download_engine import get_engine as _get_dl_engine
        tasks = _get_dl_engine().list_tasks()
        active = [t for t in tasks if t["status"] == "active"]
        queued = [t for t in tasks if t["status"] == "queued"]
        downloads["active"] = active[:3]
        downloads["active_count"] = len(active)
        downloads["queue_count"] = len(queued)
    except Exception:
        pass
    result["downloads"] = downloads

    sync_status = {"worker_running": sync_engine.is_worker_running()}
    log_buf = sync_engine.get_sync_log_buffer()
    if log_buf:
        sync_status["last_log_lines"] = list(log_buf)[-5:]
    else:
        sync_status["last_log_lines"] = []
    result["sync"] = sync_status

    return jsonify(result)
