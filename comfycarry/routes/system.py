from functools import partial
import os
from pathlib import Path
import re
import subprocess
import threading
import time

from flask import Blueprint, jsonify, request, Response

import requests as req_lib

from .. import config as cfg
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
# 内置 Node Agent 由 agent_serve 子进程守护管理（非 PM2 进程），在 overview / services / logs 统一分流
_AGENT_SERVICE_NAME = "agent"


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
    from ..config import is_colab_runtime
    from ..services.managed_tunnel import is_managed
    from ..services.cloud_backup import short_gpu_name

    version_info: dict = _get_build_version()
    version_info["managed"] = is_managed()
    version_info["gpu_name"] = short_gpu_name()
    version_info["runtime"] = "colab" if is_colab_runtime() else "docker"
    return version_info


@bp.route("/api/system/stats")
def api_system_stats():
    return jsonify(system_monitor.get_stats())


_VIRTUAL_FSTYPES = frozenset({
    "proc", "sysfs", "tmpfs", "devtmpfs", "devpts", "cgroup", "cgroup2",
    "mqueue", "hugetlbfs", "debugfs", "tracefs", "securityfs", "pstore",
    "autofs", "configfs", "efivarfs", "squashfs", "nsfs", "ramfs",
    "rpc_pipefs", "binfmt_misc", "fusectl", "bpf", "shm", "sockfs",
    "pipefs", "anon_inodefs", "selinuxfs", "cpuset", "devfs",
    "lxcfs", "fuse.lxcfs", "fuse.portal", "fuse.gvfsd-fuse", "fuse.snapfuse",
})
_SKIP_MOUNT_EXACT = frozenset({"/proc", "/sys", "/dev", "/run", "/etc", "/snap"})
_SKIP_MOUNT_PREFIXES = ("/proc/", "/sys/", "/dev/", "/run/", "/etc/", "/snap/")
_STORAGE_CACHE_TTL = 30.0
_DIR_SCAN_BUDGET_SECONDS = 1.5
_storage_dir_cache: dict[tuple[str, str], tuple[float, dict]] = {}
_storage_dir_cache_lock = threading.Lock()


def _mount_priority(mp_norm: str, workspace_str: str) -> tuple[int, int, str]:
    if mp_norm == "/":
        rank = 0
    elif mp_norm == workspace_str:
        rank = 1
    elif workspace_str.startswith(mp_norm + "/"):
        rank = 2
    else:
        rank = 3
    return (rank, len(mp_norm), mp_norm)


def _collect_disk_mounts() -> list[dict]:
    import psutil

    try:
        # all=False 会排除 Linux nodev 文件系统，导致 Docker/WSL 容器内
        # overlay、9p、nfs、virtiofs、fuse.* 等真实挂载点全部丢失。
        partitions = psutil.disk_partitions(all=True)
    except Exception:
        return []

    workspace_str = str(cfg.WORKSPACE_ROOT).rstrip("/") or "/"
    candidates: list[dict] = []
    seen_mountpoints: set[str] = set()

    for part in partitions:
        fstype = (part.fstype or "").lower()
        mp = part.mountpoint or ""
        if not mp:
            continue
        mp_norm = mp.rstrip("/") or "/"
        if mp_norm in seen_mountpoints:
            continue
        if fstype in _VIRTUAL_FSTYPES:
            continue
        if mp_norm in _SKIP_MOUNT_EXACT or mp_norm.startswith(_SKIP_MOUNT_PREFIXES):
            continue
        # 跳过 docker bind-mount 单文件（如 /etc/hosts, /usr/bin/nvidia-smi）
        if not os.path.isdir(mp):
            continue
        try:
            usage = psutil.disk_usage(mp)
        except OSError:
            continue
        if usage.total <= 0:
            continue
        try:
            st_dev: int | None = os.stat(mp).st_dev
        except OSError:
            st_dev = None

        seen_mountpoints.add(mp_norm)
        candidates.append({
            "mountpoint": mp,
            "mp_norm": mp_norm,
            "device": part.device or "",
            "fstype": part.fstype or "",
            "total": usage.total,
            "used": usage.used,
            "free": usage.free,
            "percent": usage.percent,
            "st_dev": st_dev,
        })

    # 优先保留 `/` 与 WORKSPACE_DIR 所在挂载点，其次保留最短路径，避免同一设备的重复 bind mount
    candidates.sort(key=lambda c: _mount_priority(c["mp_norm"], workspace_str))

    mounts: list[dict] = []
    seen_devices: set[tuple[str, int]] = set()
    seen_st_devs: dict[int, str] = {}

    for item in candidates:
        device = item["device"]
        dev_key = (device, int(item["total"]))
        st_dev = item["st_dev"]

        if device and dev_key in seen_devices:
            continue
        if st_dev is not None and st_dev in seen_st_devs:
            prev_dev = seen_st_devs[st_dev]
            if not device or not prev_dev or device == prev_dev:
                continue

        if device:
            seen_devices.add(dev_key)
        if st_dev is not None:
            seen_st_devs.setdefault(st_dev, device)

        mounts.append({
            "mountpoint": item["mountpoint"],
            "device": device,
            "fstype": item["fstype"],
            "total": item["total"],
            "used": item["used"],
            "free": item["free"],
            "percent": item["percent"],
        })

    return mounts


def _scan_dir_bytes(root: Path, budget_seconds: float = _DIR_SCAN_BUDGET_SECONDS) -> tuple[int, bool]:
    """统计目录总字节数，带时间预算防止 FUSE/网络挂载阻塞。"""
    if not root.exists() or not root.is_dir():
        return 0, False
    deadline = time.monotonic() + budget_seconds
    total = 0
    truncated = False
    stack = [str(root)]
    while stack:
        if time.monotonic() >= deadline:
            truncated = True
            break
        cur = stack.pop()
        try:
            with os.scandir(cur) as it:
                for entry in it:
                    if time.monotonic() >= deadline:
                        truncated = True
                        break
                    try:
                        if entry.is_symlink():
                            continue
                        if entry.is_file(follow_symlinks=False):
                            total += entry.stat(follow_symlinks=False).st_size
                        elif entry.is_dir(follow_symlinks=False):
                            stack.append(entry.path)
                    except OSError:
                        continue
        except OSError:
            continue
    return total, truncated


def _query_models_by_category() -> dict[str, dict]:
    try:
        from ..db import db
        rows = db.fetch_all(
            "SELECT category, COUNT(*) AS cnt, COALESCE(SUM(size_bytes), 0) AS total_bytes "
            "FROM models GROUP BY category ORDER BY total_bytes DESC"
        )
        return {
            str(r["category"]): {
                "count": int(r["cnt"] or 0),
                "size_bytes": int(r["total_bytes"] or 0),
            }
            for r in rows
            if r["category"]
        }
    except Exception:
        return {}


def _get_workspace_dir_sizes(*, force_refresh: bool = False) -> dict:
    workspace_dir = str(cfg.WORKSPACE_ROOT)
    comfy_dir = str(cfg.COMFYUI_DIR)
    cache_key = (workspace_dir, comfy_dir)
    now = time.monotonic()
    if not force_refresh:
        with _storage_dir_cache_lock:
            cached = _storage_dir_cache.get(cache_key)
            if cached and (now - cached[0]) < _STORAGE_CACHE_TTL:
                return dict(cached[1])

    try:
        output_dir = cfg.get_comfyui_output_dir()
    except Exception:
        output_dir = Path(comfy_dir) / "output"
    input_dir = Path(comfy_dir) / "input"
    custom_nodes_dir = Path(comfy_dir) / "custom_nodes"

    output_bytes, output_trunc = _scan_dir_bytes(output_dir)
    input_bytes, input_trunc = _scan_dir_bytes(input_dir)
    custom_nodes_bytes, nodes_trunc = _scan_dir_bytes(custom_nodes_dir)

    payload = {
        "output_bytes": output_bytes,
        "input_bytes": input_bytes,
        "custom_nodes_bytes": custom_nodes_bytes,
        "scan_truncated": bool(output_trunc or input_trunc or nodes_trunc),
    }
    with _storage_dir_cache_lock:
        _storage_dir_cache[cache_key] = (now, payload)
    return dict(payload)


@bp.route("/api/system/storage")
def api_system_storage():
    import psutil

    force_refresh = request.args.get("refresh") == "1"
    mounts = _collect_disk_mounts()

    ws_path = str(cfg.WORKSPACE_ROOT)
    usage_path = ws_path if os.path.exists(ws_path) else "/"
    try:
        ws_disk = psutil.disk_usage(usage_path)
        disk_total, disk_used, disk_free, disk_percent = (
            ws_disk.total, ws_disk.used, ws_disk.free, ws_disk.percent,
        )
    except OSError:
        disk_total = disk_used = disk_free = 0
        disk_percent = 0.0

    models_by_category = _query_models_by_category()
    models_total_bytes = sum(v["size_bytes"] for v in models_by_category.values())
    models_total_count = sum(v["count"] for v in models_by_category.values())
    dir_sizes = _get_workspace_dir_sizes(force_refresh=force_refresh)

    return jsonify({
        "mounts": mounts,
        "workspace": {
            "path": ws_path,
            "disk_total": disk_total,
            "disk_used": disk_used,
            "disk_free": disk_free,
            "disk_percent": disk_percent,
            "models_by_category": models_by_category,
            "models_total_bytes": models_total_bytes,
            "models_total_count": models_total_count,
            **dir_sizes,
        },
    })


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


def _dispatch_agent_service_action(action: str):
    from ..services import agent_serve

    handlers = {
        "start": agent_serve.start,
        "stop": agent_serve.stop,
        "restart": agent_serve.restart,
    }
    ok = bool(handlers[action]())
    if ok:
        return jsonify({"ok": True, "output": f"agent {action}"})
    st = agent_serve.status()
    reason = st.get("reason") or f"{action}_failed"
    return _err("service_action_failed", 500, detail=reason, _extra={"ok": False, "output": reason})


@bp.route("/api/services/<name>/<action>", methods=["POST"])
def api_service_action(name, action):
    if action not in ("restart", "stop", "start"):
        return _err("invalid_action")
    if not re.match(r'^[\w\-]+$', name) or name in _INTERNAL_DAEMON_PROCS:
        return _err("invalid_service")
    if name == _AGENT_SERVICE_NAME:
        return _dispatch_agent_service_action(action)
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


def _service_log_path(name: str) -> str | None:
    """解析服务日志路径：内置 agent 走 agent_serve，其余服务走 PM2 约定路径。"""
    if name == _AGENT_SERVICE_NAME:
        from ..services import agent_serve
        return str(agent_serve.get_log_path())
    return _pm2_log_path(name)


@bp.route("/api/logs/<name>")
def api_logs(name):
    """获取服务日志 history (行号游标分页)。

    - ?lines=N           末尾 N 行 (默认 100)
    - ?before=K&lines=N  第 K 行 (含) 之前的 N 行 (往上滚懒加载)
    返回 {"entries": [{line, text, level}], "total": 文件总行数}。
    """
    if not re.match(r'^[\w\-]+$', name):
        return _err("invalid_service")
    path = _service_log_path(name)
    if not path:
        return jsonify({"entries": [], "total": 0})

    from ..services.log_service import parse_log_query, read_history
    lines, before = parse_log_query(request.args, default_lines=100)
    return jsonify(read_history(path, before=before, lines=lines))


@bp.route("/api/logs/<name>/stream")
def api_logs_stream(name):
    """SSE - 服务日志实时流 (tail -f 日志文件)。

    服务没跑时文件仍在磁盘, tail -f 照常打开 -> onopen 触发, 不卡 loading。
    """
    if not re.match(r'^[\w\-]+$', name):
        return _err("invalid_service")
    path = _service_log_path(name)
    if not path:
        # 进程不存在: 保持 SSE 挂起 (定期心跳), 每轮检查进程是否出现,
        # 出现则结束心跳让 EventSource 重连到真正的 tail -f。
        def heartbeat():
            import time as _time
            while True:
                yield ": heartbeat\n\n"
                _time.sleep(15)
                if _service_log_path(name):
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
    try:
        from ..services import agent_serve
        agent_st = agent_serve.status()
        agent_running = bool(agent_st.get("running"))
        agent_started_at = agent_st.get("started_at")
        agent_uptime_ms = int(agent_started_at * 1000) if (agent_running and agent_started_at) else 0
        agent_pid = agent_st.get("pid") if agent_running else None
        agent_cpu = 0.0
        agent_mem = 0
        if agent_running and agent_pid:
            agent_cpu, agent_mem = agent_serve.get_process_metrics(int(agent_pid))
        services_list = result["services"].setdefault("services", [])
        if not any(s.get("name") == _AGENT_SERVICE_NAME for s in services_list):
            services_list.append({
                "name": _AGENT_SERVICE_NAME,
                "status": "online" if agent_running else "stopped",
                "pid": agent_pid,
                "uptime": agent_uptime_ms,
                "restarts": int(agent_st.get("restarts") or 0),
                "cpu": agent_cpu,
                "memory": agent_mem,
            })
    except Exception:
        pass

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

    from ..config import is_colab_runtime
    if not is_colab_runtime():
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

    from ..config import is_colab_runtime
    if not is_colab_runtime():
        sync_status = {"worker_running": sync_engine.is_worker_running()}
        log_buf = sync_engine.get_sync_log_buffer()
        if log_buf:
            sync_status["last_log_lines"] = list(log_buf)[-5:]
        else:
            sync_status["last_log_lines"] = []
        result["sync"] = sync_status

    return jsonify(result)
