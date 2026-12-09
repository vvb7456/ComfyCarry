"""
ComfyCarry — 内置 Node Agent 子进程守护

随 Flask dashboard 进程生命周期启停，仅监听 127.0.0.1 内部回环端口：
- 内存生成一次性 AGENT_INTERNAL_TOKEN，用于 Flask ↔ Node 双向认证（用户重置面板
  API Key 不影响内置 Agent 回调 5000）
- 优先使用 AGENT_PORT（默认 15001），端口冲突时自动选取空闲回环端口
- 后台 watchdog 守护线程：子进程异常退出时指数退避（1s → 2s → 5s）自动拉起
- 注册 atexit 及 SIGTERM/SIGINT 钩子，避免 PM2 重启 dashboard 时残留孤儿 Node 进程
"""

from __future__ import annotations

import atexit
import logging
import os
from pathlib import Path
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time

import requests

from .. import config as cfg
from .log_service import clean_pm2_env

log = logging.getLogger(__name__)

DEFAULT_AGENT_PORT = 15001
BUNDLE_PATH = Path(__file__).resolve().parent.parent / "agent" / "server.mjs"
_BACKOFF_SCHEDULE = (1.0, 2.0, 5.0)
_STABLE_UPTIME_SECONDS = 30.0
_WATCHDOG_POLL_INTERVAL = 0.5
_TERMINATE_TIMEOUT = 1.5
_KILL_WAIT_TIMEOUT = 1.0
_READY_TIMEOUT = 3.0
_READY_POLL_INTERVAL = 0.1
_MAX_CONSECUTIVE_SPAWN_FAILURES = 5

_lifecycle_lock = threading.RLock()
_lock = threading.RLock()
_proc: subprocess.Popen | None = None
_log_handle = None
_log_path: Path | None = None
_port: int = DEFAULT_AGENT_PORT
_flask_port: int | None = None
_internal_token: str = ""
_stopping: bool = False
_manual_stopped: bool = False
_started_at: float = 0.0
_started_mono: float = 0.0
_restart_count: int = 0
_last_reason: str = ""
_watchdog_thread: threading.Thread | None = None
_stop_event = threading.Event()
_stop_waiters: int = 0
_hooks_registered: bool = False
_prev_sigterm = None
_prev_sigint = None
_proc_metrics_key: tuple[int, float] | None = None
_proc_metrics_obj = None

_loopback_session = requests.Session()
# 本机回环通信禁用环境变量代理，防止 HTTP_PROXY/ALL_PROXY 劫持或泄露内部令牌
_loopback_session.trust_env = False


def _is_port_available(port: int) -> bool:
    if port <= 0 or port > 65535:
        return False
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.bind(("127.0.0.1", port))
            return True
        except OSError:
            return False


def _pick_free_port(preferred: int) -> int:
    if _is_port_available(preferred):
        return preferred
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _preferred_port() -> int:
    raw = os.environ.get("AGENT_PORT", "")
    if raw:
        try:
            val = int(raw)
            if 1 <= val <= 65535:
                return val
        except ValueError:
            pass
    return DEFAULT_AGENT_PORT


def _open_log_file():
    candidates = [
        cfg.WORKSPACE_ROOT / "agent.log",
        Path(tempfile.gettempdir()) / "comfycarry-agent.log",
    ]
    for path in candidates:
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            return open(path, "ab"), path
        except OSError:
            continue
    return None, None


def get_log_path() -> Path:
    with _lock:
        if _log_path is not None:
            return _log_path
    return cfg.WORKSPACE_ROOT / "agent.log"


def _close_log_handle() -> None:
    global _log_handle
    if _log_handle is not None:
        try:
            _log_handle.close()
        except OSError:
            pass
        _log_handle = None


def get_internal_token() -> str:
    global _internal_token
    with _lock:
        if not _internal_token:
            _internal_token = secrets.token_hex(32)
        return _internal_token


def verify_internal_token(candidate: str | None) -> bool:
    if not candidate:
        return False
    with _lock:
        token = _internal_token
    if not token:
        return False
    return secrets.compare_digest(str(candidate).encode("utf-8"), token.encode("utf-8"))


def get_base_url() -> str:
    with _lock:
        return f"http://127.0.0.1:{_port}"


def _merge_no_proxy(existing: str | None) -> str:
    required = ("127.0.0.1", "localhost", "::1")
    parts = [p.strip() for p in (existing or "").split(",") if p.strip()]
    lower = {p.lower() for p in parts}
    for host in required:
        if host not in lower:
            parts.append(host)
            lower.add(host)
    return ",".join(parts)


def _build_env(port: int, token: str, flask_port: int) -> dict[str, str]:
    env = clean_pm2_env()
    ws = str(cfg.WORKSPACE_ROOT)
    env["AGENT_HOST"] = "127.0.0.1"
    env["AGENT_PORT"] = str(port)
    env["AGENT_INTERNAL_TOKEN"] = token
    env["FLASK_BASE_URL"] = f"http://127.0.0.1:{flask_port}"
    env["AGENT_DATA_DIR"] = str(cfg.get_agent_data_dir())
    env["WORKSPACE_ROOT"] = ws
    try:
        from .managed_tunnel import is_managed
        if is_managed():
            env["COMFYCARRY_MANAGED"] = "1"
        else:
            env.pop("COMFYCARRY_MANAGED", None)
    except Exception:
        env.pop("COMFYCARRY_MANAGED", None)
    # Node.js fetch/http 默认忽略环境变量代理；开启后对齐 curl/Python 行为，同时确保本机回环直连
    env.setdefault("NODE_USE_ENV_PROXY", "1")
    merged_no_proxy = _merge_no_proxy(env.get("NO_PROXY") or env.get("no_proxy"))
    env["NO_PROXY"] = merged_no_proxy
    env["no_proxy"] = merged_no_proxy
    return env


def _prime_proc_metrics_locked(pid: int) -> None:
    global _proc_metrics_key, _proc_metrics_obj
    try:
        import psutil
        proc = psutil.Process(int(pid))
        ct = proc.create_time()
        # 首次采样预热基线，避免 /api/overview 首次调用 cpu_percent(interval=None) 恒返 0.0
        proc.cpu_percent(interval=None)
        _proc_metrics_key = (int(pid), ct)
        _proc_metrics_obj = proc
    except Exception:
        _proc_metrics_key = None
        _proc_metrics_obj = None


def get_process_metrics(pid: int | None = None) -> tuple[float, int]:
    """返回指定或当前 Agent 进程的 (cpu_percent, memory_rss)，按 (pid, create_time) 复用 psutil.Process。"""
    global _proc_metrics_key, _proc_metrics_obj
    with _lock:
        target_pid = (
            int(pid)
            if pid is not None
            else (_proc.pid if (_proc and _proc.poll() is None) else None)
        )
        if not target_pid:
            if pid is None:
                _proc_metrics_key = None
                _proc_metrics_obj = None
            return 0.0, 0
        try:
            import psutil
            cached = _proc_metrics_obj
            cached_key = _proc_metrics_key
            if cached is not None and cached_key is not None and cached_key[0] == target_pid:
                try:
                    # psutil.Process.create_time() 在实例内有缓存，需通过 is_running() 校验 PID 未被复用
                    if cached.is_running() and cached.create_time() == cached_key[1]:
                        mem = int(cached.memory_info().rss)
                        cpu = round(float(cached.cpu_percent(interval=None)), 1)
                        return cpu, mem
                except Exception:
                    pass
            proc = psutil.Process(target_pid)
            ct = proc.create_time()
            mem = int(proc.memory_info().rss)
            cpu = round(float(proc.cpu_percent(interval=None)), 1)
            _proc_metrics_key = (target_pid, ct)
            _proc_metrics_obj = proc
            return cpu, mem
        except Exception:
            if _proc_metrics_key is None or _proc_metrics_key[0] == target_pid:
                _proc_metrics_key = None
                _proc_metrics_obj = None
            return 0.0, 0


def _spawn_locked() -> bool:
    global _proc, _log_handle, _log_path, _port, _started_at, _started_mono, _last_reason, _proc_metrics_key, _proc_metrics_obj

    bundle = Path(BUNDLE_PATH)
    if not bundle.is_file():
        _last_reason = "bundle_missing"
        log.warning("[agent_serve] 构建产物缺失，跳过启动: %s", bundle)
        return False

    node_bin = shutil.which("node")
    if not node_bin:
        _last_reason = "node_missing"
        log.warning("[agent_serve] 未找到 node 可执行文件，Agent 未启动")
        return False

    port = _pick_free_port(_preferred_port())
    token = get_internal_token()
    flask_port = _flask_port if _flask_port is not None else cfg.MANAGER_PORT
    env = _build_env(port, token, flask_port)

    _close_log_handle()
    handle, opened_path = _open_log_file()
    _log_handle = handle
    if opened_path is not None:
        _log_path = opened_path
    target_out = handle if handle is not None else subprocess.DEVNULL

    try:
        _proc = subprocess.Popen(
            [node_bin, str(bundle)],
            stdout=target_out,
            stderr=subprocess.STDOUT if handle is not None else subprocess.DEVNULL,
            env=env,
            cwd=str(cfg.WORKSPACE_ROOT) if cfg.WORKSPACE_ROOT.is_dir() else None,
        )
        _port = port
        _started_at = time.time()
        _started_mono = time.monotonic()
        _last_reason = ""
        _prime_proc_metrics_locked(_proc.pid)
        log.info(
            "[agent_serve] Node Agent 已启动 (pid=%s, port=%s, bundle=%s)",
            _proc.pid, port, bundle,
        )
        return True
    except Exception as exc:
        _proc = None
        _started_at = 0.0
        _started_mono = 0.0
        _proc_metrics_key = None
        _proc_metrics_obj = None
        _close_log_handle()
        _last_reason = f"spawn_failed: {exc}"
        log.warning("[agent_serve] 启动 Node Agent 失败: %s", exc)
        return False


def _terminate_proc(proc: subprocess.Popen | None) -> None:
    if not proc:
        return
    if proc.poll() is None:
        try:
            proc.terminate()
            proc.wait(timeout=_TERMINATE_TIMEOUT)
        except subprocess.TimeoutExpired:
            try:
                proc.kill()
                proc.wait(timeout=_KILL_WAIT_TIMEOUT)
            except (subprocess.TimeoutExpired, OSError):
                pass
        except OSError:
            pass


def _wait_for_ready(proc: subprocess.Popen, port: int, *, timeout: float | None = None) -> bool:
    limit = _READY_TIMEOUT if timeout is None else float(timeout)
    if limit <= 0:
        return proc.poll() is None
    deadline = time.monotonic() + limit
    url = f"http://127.0.0.1:{port}/health"
    while time.monotonic() < deadline:
        if _stop_event.is_set() or proc.poll() is not None:
            return False
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        try:
            with _loopback_session.get(url, timeout=min(0.5, max(0.05, remaining))) as resp:
                if resp.ok:
                    return True
        except requests.RequestException:
            if proc.poll() is not None:
                return False
        wait_s = min(_READY_POLL_INTERVAL, max(0.0, deadline - time.monotonic()))
        if wait_s > 0 and _stop_event.wait(wait_s):
            return False
    return False


def _watchdog_loop() -> None:
    global _restart_count, _last_reason
    backoff_idx = 0
    consecutive_failures = 0
    while not _stop_event.is_set():
        _stop_event.wait(_WATCHDOG_POLL_INTERVAL)
        if _stop_event.is_set():
            break

        with _lock:
            if _stopping or _manual_stopped:
                break
            proc = _proc
            if proc is None:
                if _last_reason in ("bundle_missing", "node_missing"):
                    break
                if consecutive_failures >= _MAX_CONSECUTIVE_SPAWN_FAILURES:
                    log.error(
                        "[agent_serve] Node Agent 连续启动失败 %s 次，停止自动拉起 (%s)",
                        consecutive_failures, _last_reason,
                    )
                    break
                delay = _BACKOFF_SCHEDULE[min(backoff_idx, len(_BACKOFF_SCHEDULE) - 1)]
                backoff_idx = min(backoff_idx + 1, len(_BACKOFF_SCHEDULE) - 1)
                log.warning(
                    "[agent_serve] Node Agent 启动失败 (%s)，%.1fs 后重试 (%s/%s)",
                    _last_reason, delay, consecutive_failures + 1, _MAX_CONSECUTIVE_SPAWN_FAILURES,
                )
            else:
                code = proc.poll()
                if code is None:
                    if _started_mono and (time.monotonic() - _started_mono) >= _STABLE_UPTIME_SECONDS:
                        backoff_idx = 0
                        consecutive_failures = 0
                    continue

                uptime = (time.monotonic() - _started_mono) if _started_mono else 0.0
                if uptime >= _STABLE_UPTIME_SECONDS:
                    backoff_idx = 0
                    consecutive_failures = 0
                else:
                    consecutive_failures += 1
                    if consecutive_failures >= _MAX_CONSECUTIVE_SPAWN_FAILURES:
                        _last_reason = f"crash_loop:exited:{code}"
                        log.error(
                            "[agent_serve] Node Agent 连续短命崩溃 %s 次 (code=%s, uptime=%.1fs)，停止自动拉起",
                            consecutive_failures, code, uptime,
                        )
                        break

                delay = _BACKOFF_SCHEDULE[min(backoff_idx, len(_BACKOFF_SCHEDULE) - 1)]
                backoff_idx = min(backoff_idx + 1, len(_BACKOFF_SCHEDULE) - 1)
                _last_reason = f"exited:{code}"
                log.warning(
                    "[agent_serve] Node Agent 异常退出 (code=%s, uptime=%.1fs)，%.1fs 后自动拉起",
                    code, uptime, delay,
                )

        if _stop_event.wait(delay):
            break

        with _lock:
            if _stopping or _manual_stopped:
                break
            if _proc is not None and _proc.poll() is None:
                if _started_mono and (time.monotonic() - _started_mono) >= _STABLE_UPTIME_SECONDS:
                    backoff_idx = 0
                    consecutive_failures = 0
                continue
            if _spawn_locked():
                _restart_count += 1
            else:
                if _last_reason in ("bundle_missing", "node_missing"):
                    break
                consecutive_failures += 1
                if consecutive_failures >= _MAX_CONSECUTIVE_SPAWN_FAILURES:
                    log.error(
                        "[agent_serve] Node Agent 连续启动失败 %s 次，停止自动拉起 (%s)",
                        consecutive_failures, _last_reason,
                    )
                    break


def _handle_signal(signum, frame) -> None:
    try:
        stop()
    except Exception:
        pass
    prev = _prev_sigterm if signum == signal.SIGTERM else _prev_sigint
    if callable(prev):
        prev(signum, frame)
    elif prev == signal.SIG_DFL:
        # 触发标准退出让 atexit 等继续走完
        sys.exit(0)


def _register_shutdown_hooks() -> None:
    global _hooks_registered, _prev_sigterm, _prev_sigint
    if _hooks_registered:
        return
    _hooks_registered = True
    atexit.register(stop)
    if threading.current_thread() is threading.main_thread():
        try:
            _prev_sigterm = signal.getsignal(signal.SIGTERM)
            signal.signal(signal.SIGTERM, _handle_signal)
        except (ValueError, OSError):
            pass
        try:
            _prev_sigint = signal.getsignal(signal.SIGINT)
            signal.signal(signal.SIGINT, _handle_signal)
        except (ValueError, OSError):
            pass


def start(*, flask_port: int | None = None, register_hooks: bool = True) -> bool:
    global _stopping, _manual_stopped, _watchdog_thread, _flask_port, _last_reason
    with _lifecycle_lock:
        with _lock:
            if flask_port is not None:
                _flask_port = int(flask_port)
            if _stop_waiters > 0:
                _last_reason = "manual_stopped"
                return False
            _manual_stopped = False
            if _proc and _proc.poll() is None:
                return True
            _stopping = False
            _stop_event.clear()
            if register_hooks:
                _register_shutdown_hooks()
            ok = _spawn_locked()
            proc = _proc
            port = _port
            if ok and (_watchdog_thread is None or not _watchdog_thread.is_alive()):
                _watchdog_thread = threading.Thread(
                    target=_watchdog_loop,
                    daemon=True,
                    name="agent-serve-watchdog",
                )
                _watchdog_thread.start()
        if ok and proc is not None:
            _wait_for_ready(proc, port, timeout=_READY_TIMEOUT)
            with _lock:
                if _stopping or _manual_stopped or _stop_event.is_set() or _stop_waiters > 0:
                    if not _last_reason:
                        _last_reason = "manual_stopped"
                    return False
                code = proc.poll()
                if code is not None:
                    if not _last_reason:
                        _last_reason = f"exited:{code}"
                    return False
        return ok


def stop() -> bool:
    global _proc, _stopping, _manual_stopped, _started_at, _started_mono, _last_reason, _watchdog_thread, _proc_metrics_key, _proc_metrics_obj, _stop_waiters
    # 先置 _stop_event 再等 _lifecycle_lock，防止 SIGTERM/stop 被 start() 的就绪探活阻塞而超过 PM2 kill_timeout
    with _lock:
        _stop_waiters += 1
        _stop_event.set()
    try:
        with _lifecycle_lock:
            with _lock:
                _stopping = True
                _manual_stopped = True
                _stop_event.set()
                _started_at = 0.0
                _started_mono = 0.0
                _last_reason = "manual_stopped"
                _proc_metrics_key = None
                _proc_metrics_obj = None
                proc = _proc
                _proc = None
                t = _watchdog_thread
                _watchdog_thread = None
            _terminate_proc(proc)
            if t and t.is_alive() and t is not threading.current_thread():
                t.join(timeout=1.5)
            with _lock:
                _close_log_handle()
            return True
    finally:
        with _lock:
            _stop_waiters = max(0, _stop_waiters - 1)


def restart(*, flask_port: int | None = None, register_hooks: bool = True) -> bool:
    with _lifecycle_lock:
        stop()
        return start(flask_port=flask_port, register_hooks=register_hooks)


def status() -> dict:
    with _lock:
        running = bool(_proc and _proc.poll() is None)
        started_at = _started_at if (running and _started_at > 0) else None
        uptime_s = (
            round(max(0.0, time.time() - _started_at), 1)
            if (running and _started_at > 0)
            else 0.0
        )
        log_path = _log_path if _log_path is not None else (cfg.WORKSPACE_ROOT / "agent.log")
        data = {
            "running": running,
            "host": "127.0.0.1",
            "port": _port,
            "base_url": f"http://127.0.0.1:{_port}",
            "bundle": str(BUNDLE_PATH),
            "restarts": _restart_count,
            "started_at": started_at,
            "uptime_s": uptime_s,
            "manual_stopped": _manual_stopped,
            "log_path": str(log_path),
        }
        if running and _proc is not None:
            data["pid"] = _proc.pid
        else:
            if _last_reason:
                data["reason"] = _last_reason
            elif _manual_stopped:
                data["reason"] = "manual_stopped"
            elif not Path(BUNDLE_PATH).is_file():
                data["reason"] = "bundle_missing"
            else:
                data["reason"] = "not_started"
        return data


def notify_config_reload(config_dict: dict, *, timeout: float = 5.0) -> bool:
    st = status()
    if not st["running"]:
        return False
    url = f"{st['base_url']}/internal/config/reload"
    headers = {
        "Content-Type": "application/json",
        "X-Agent-Internal-Token": get_internal_token(),
    }
    try:
        with _loopback_session.post(url, json=config_dict, headers=headers, timeout=timeout) as resp:
            if not resp.ok:
                log.warning(
                    "[agent_serve] 配置热重载返回非 2xx (%s): %s",
                    resp.status_code, resp.text[:200],
                )
                return False
            return True
    except requests.RequestException as exc:
        log.warning("[agent_serve] 通知 Node Agent 热重载配置失败: %s", exc)
        return False
