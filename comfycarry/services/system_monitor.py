"""
SystemMonitor — 后台 daemon 线程采集系统指标，写入模块级缓存。

所有 API 读缓存即时返回，不再在请求路径上执行 subprocess / pynvml。
采集项: GPU (pynvml) + CPU / Memory / Disk / Network (psutil)。
"""

import logging
import os
import threading
import time
from typing import Any

log = logging.getLogger(__name__)
WORKSPACE_DIR = os.path.abspath(os.environ.get("WORKSPACE_DIR") or "/workspace")

_cache: dict[str, Any] = {}
_cache_lock = threading.Lock()
_started = False

POLL_INTERVAL = 2


def _collect_gpu() -> list[dict]:
    gpus: list[dict] = []
    try:
        import pynvml
        pynvml.nvmlInit()
        count = pynvml.nvmlDeviceGetCount()
        for i in range(count):
            h = pynvml.nvmlDeviceGetHandleByIndex(i)
            try:
                mem = pynvml.nvmlDeviceGetMemoryInfo(h)
                mem_total, mem_used, mem_free = mem.total, mem.used, mem.free
            except pynvml.NVMLError_NotSupported:
                # GB10 共享系统内存，NVML 不提供独立显存读数。
                import psutil
                mem = psutil.virtual_memory()
                mem_total, mem_free = mem.total, mem.available
                mem_used = mem_total - mem_free
            util = pynvml.nvmlDeviceGetUtilizationRates(h)
            temp = pynvml.nvmlDeviceGetTemperature(h, 0)
            try:
                power = pynvml.nvmlDeviceGetPowerUsage(h) / 1000
            except Exception:
                power = 0
            try:
                power_limit = pynvml.nvmlDeviceGetPowerManagementLimit(h) / 1000
            except Exception:
                power_limit = 0
            # SM 核心频率 (MHz)；0 是有效读数，读取失败/不支持为 None
            try:
                clock_sm = pynvml.nvmlDeviceGetClockInfo(
                    h, getattr(pynvml, "NVML_CLOCK_SM", None))
            except Exception:
                clock_sm = None
            # 风扇转速 (%)；0 是有效读数，读取失败/不支持为 None
            try:
                fan = pynvml.nvmlDeviceGetFanSpeed(h)
            except Exception:
                fan = None
            # 温度降频阈值 (°C)；读取失败/不支持为 None
            try:
                temp_limit = pynvml.nvmlDeviceGetTemperatureThreshold(
                    h, getattr(pynvml, "NVML_TEMPERATURE_THRESHOLD_SLOWDOWN", None))
            except Exception:
                temp_limit = None
            name = pynvml.nvmlDeviceGetName(h)
            if isinstance(name, bytes):
                name = name.decode("utf-8", errors="replace")
            gpus.append({
                "index": i,
                "name": name,
                "mem_total": mem_total // 1048576,
                "mem_used": mem_used // 1048576,
                "mem_free": mem_free // 1048576,
                "util": util.gpu,
                "temp": temp,
                "power": round(power, 1),
                "power_limit": round(power_limit, 1),
                "clock_sm": clock_sm,
                "fan": fan,
                "temp_limit": temp_limit,
            })
        pynvml.nvmlShutdown()
    except Exception:
        log.exception("GPU 指标采集失败")
    return gpus


# ====================================================================
# CPU / Memory / Disk / Network — psutil (~0.03ms total)
# ====================================================================
def _collect_system() -> dict:
    data: dict[str, Any] = {}
    try:
        import psutil

        data["cpu"] = {
            "percent": psutil.cpu_percent(interval=None),
            "cores": psutil.cpu_count(),
        }
        freq = psutil.cpu_freq()
        data["cpu"]["freq"] = freq._asdict() if freq else {}
        load = os.getloadavg()
        data["cpu"]["load"] = {"1m": load[0], "5m": load[1], "15m": load[2]}

        mem = psutil.virtual_memory()
        data["memory"] = {
            "total": mem.total,
            "used": mem.used,
            "available": mem.available,
            "percent": mem.percent,
        }

        try:
            swap = psutil.swap_memory()
            data["swap"] = {
                "total": swap.total,
                "used": swap.used,
                "free": swap.free,
                "percent": swap.percent,
            }
        except Exception:
            data["swap"] = {"total": 0, "used": 0, "free": 0, "percent": 0.0}

        path = WORKSPACE_DIR if os.path.exists(WORKSPACE_DIR) else "/"
        disk = psutil.disk_usage(path)
        data["disk"] = {
            "total": disk.total,
            "used": disk.used,
            "free": disk.free,
            "percent": disk.percent,
            "path": path,
        }

        net = psutil.net_io_counters()
        data["network"] = {
            "bytes_sent": net.bytes_sent,
            "bytes_recv": net.bytes_recv,
            "packets_sent": net.packets_sent,
            "packets_recv": net.packets_recv,
        }
    except Exception:
        log.exception("系统指标采集失败")

    try:
        import subprocess
        data["uptime"] = subprocess.check_output(
            ["uptime", "-p"], timeout=3, text=True
        ).strip()
    except Exception:
        data["uptime"] = ""

    return data


def _collect_all() -> dict:
    snapshot: dict[str, Any] = {"ts": time.time()}
    snapshot["gpu"] = _collect_gpu()
    snapshot.update(_collect_system())
    return snapshot


def _worker():
    while True:
        try:
            snapshot = _collect_all()
            with _cache_lock:
                _cache.update(snapshot)
        except Exception:
            pass
        time.sleep(POLL_INTERVAL)


def start():
    global _started
    if _started:
        return
    _started = True
    # psutil cpu_percent 首次调用返回 0%, 需要预热
    try:
        import psutil
        psutil.cpu_percent()
    except Exception:
        pass
    # 立即采集一次，确保 API 可用时有数据
    try:
        snapshot = _collect_all()
        with _cache_lock:
            _cache.update(snapshot)
    except Exception:
        pass
    t = threading.Thread(target=_worker, daemon=True, name="system-monitor")
    t.start()


def get_stats() -> dict:
    with _cache_lock:
        return dict(_cache)
