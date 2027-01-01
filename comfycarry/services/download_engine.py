"""
ComfyCarry — 通用下载引擎 (aria2c JSON-RPC)

aria2c 以 RPC daemon 模式运行 (127.0.0.1:6800)
download_engine 通过 JSON-RPC 提交/查询/取消下载
每个下载任务有唯一 download_id, 映射到 aria2c 的 GID
"""

import json
import logging
import os
import subprocess
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field, asdict
from enum import Enum
from pathlib import Path
from typing import Callable, Optional

import requests as http_requests  # 避免与 flask.request 冲突

logger = logging.getLogger(__name__)

_RPC_HOST = "127.0.0.1"
_RPC_PORT = 6800
_RPC_URL = f"http://{_RPC_HOST}:{_RPC_PORT}/jsonrpc"
_RPC_SECRET = "comfycarry"  # 内部通信, 不需要高安全性

_ARIA2_CONNECTIONS = 16     # 每个任务的连接数 (-x)
_ARIA2_SPLIT = 16           # 分片数 (-s)
_ARIA2_MAX_CONCURRENT = 5   # 最大并发下载数

# 进度轮询间隔 (秒)
_POLL_INTERVAL = 1.0


class DownloadStatus(str, Enum):
    QUEUED = "queued"
    ACTIVE = "active"
    PAUSED = "paused"
    COMPLETE = "complete"
    FAILED = "failed"
    CANCELLED = "cancelled"


@dataclass
class DownloadTask:
    download_id: str
    url: str
    save_dir: str
    filename: str
    gid: str = ""
    status: DownloadStatus = DownloadStatus.QUEUED
    total_bytes: int = 0
    completed_bytes: int = 0
    speed: int = 0  # bytes/sec
    progress: float = 0.0  # 0-100
    error: str = ""
    created_at: float = field(default_factory=time.time)
    completed_at: float = 0.0
    meta: dict = field(default_factory=dict)
    is_visible: bool = True
    retry: int = 0
    # 在完成工作线程中调用, 签名: callback(task)
    on_complete: Callable | None = field(default=None, repr=False)
    # 下载文件已完成、业务登记尚未提交时锁定用户状态操作。
    completion_in_progress: bool = field(default=False, repr=False)

    def to_dict(self) -> dict:
        d = asdict(self)
        d["status"] = self.status.value
        d.pop("on_complete", None)
        d.pop("completion_in_progress", None)
        return d


class DownloadEngine:
    def __init__(self):
        self._tasks: dict[str, DownloadTask] = {}
        self._lock = threading.Lock()
        self._lifecycle_lock = threading.Lock()
        self._aria2_proc: subprocess.Popen | None = None
        self._poller_thread: threading.Thread | None = None
        # 完成回调可能需要对数 GB 文件计算 SHA256，或访问远端下载预览图。
        # 单独使用有界线程池，避免阻塞 aria2 状态轮询线程，同时避免每个任务
        # 创建一个无界线程。
        self._completion_executor = ThreadPoolExecutor(
            max_workers=4, thread_name_prefix="dl-completion",
        )
        self._completion_executor_shutdown = False
        self._completion_futures: dict[str, object] = {}
        self._running = False
        self._poller_generation = 0
        self._rpc_id = 0
        # 状态变化回调: callback(task, old_status, new_status)
        self._on_status_change: list[Callable] = []
        # 进度更新回调: callback(task) — 每次 poll 有进度变化时调用
        self._on_progress: list[Callable] = []

    def start(self):
        """启动 aria2c RPC daemon + 状态轮询线程"""
        with self._lifecycle_lock:
            if self._running:
                return
            # ThreadPoolExecutor 一旦 shutdown 后不可复用；stop/start 同一
            # 实例时必须创建新池，否则完成任务会全部转 FAILED。
            if self._completion_executor_shutdown:
                self._completion_executor = ThreadPoolExecutor(
                    max_workers=4, thread_name_prefix="dl-completion",
                )
                self._completion_executor_shutdown = False

            self._start_aria2_daemon()
            self._poller_generation += 1
            generation = self._poller_generation
            self._running = True
            self._poller_thread = threading.Thread(
                target=self._poll_loop,
                args=(generation,),
                daemon=True,
                name="dl-engine-poller",
            )
            self._poller_thread.start()
        logger.info("[download_engine] 引擎已启动")

    def stop(self):
        """关闭引擎"""
        with self._lifecycle_lock:
            self._running = False
            # 使正在 RPC/sleep 中的旧 poller 失效，避免随后的 start 将它
            # 重新变成第二个轮询线程。
            self._poller_generation += 1
            poller = self._poller_thread

            if self._aria2_proc:
                try:
                    self._rpc_call("aria2.shutdown")
                except Exception:
                    pass
                try:
                    self._aria2_proc.terminate()
                    self._aria2_proc.wait(timeout=5)
                except Exception:
                    try:
                        self._aria2_proc.kill()
                    except Exception:
                        pass
                self._aria2_proc = None

            # cancel_futures 不会调用被取消的 worker；为这些任务补终态，
            # 否则 completion_in_progress 会永久锁住任务且 SSE 无终态。
            cancelled: list[tuple[DownloadTask, DownloadStatus]] = []
            with self._lock:
                futures = list(self._completion_futures.items())
            for task_id, future in futures:
                if not future.cancel():
                    continue
                with self._lock:
                    self._completion_futures.pop(task_id, None)
                    task = self._tasks.get(task_id)
                    if (task is None or not task.completion_in_progress
                            or task.status in (
                                DownloadStatus.COMPLETE,
                                DownloadStatus.FAILED,
                                DownloadStatus.CANCELLED,
                            )):
                        continue
                    old_status = task.status
                    task.status = DownloadStatus.FAILED
                    task.speed = 0
                    task.error = "引擎停止时取消完成登记"
                    task.completed_at = time.time()
                    task.completion_in_progress = False
                    cancelled.append((task, old_status))

            executor = self._completion_executor
            self._completion_executor_shutdown = True
            try:
                executor.shutdown(wait=False, cancel_futures=True)
            except TypeError:  # Python < 3.9
                executor.shutdown(wait=False)

            # 在生命周期锁内等待旧 poller 退出，阻止 start() 在此期间
            # 创建新 poller。generation 负责最终退出条件，join 只需等待
            # 当前 RPC 轮询返回。
            if poller and poller is not threading.current_thread():
                poller.join(timeout=6)

        for task, old_status in cancelled:
            self._fire_status_change(task, old_status, DownloadStatus.FAILED)
        logger.info("[download_engine] 引擎已停止")

    def _start_aria2_daemon(self):
        if self._is_rpc_alive():
            logger.info("[download_engine] aria2c RPC 已在运行")
            return

        cmd = [
            "aria2c",
            "--enable-rpc=true",
            f"--rpc-listen-port={_RPC_PORT}",
            f"--rpc-secret={_RPC_SECRET}",
            "--rpc-listen-all=false",
            f"--max-concurrent-downloads={_ARIA2_MAX_CONCURRENT}",
            "--auto-file-renaming=false",
            "--allow-overwrite=false",
            "--console-log-level=warn",
            "--file-allocation=falloc",
            "--continue=true",
            "--enable-http-keep-alive=false",  # 防止跨域重定向复用 TLS 连接导致 403
            "--daemon=false",  # 前台运行, 由我们管理
        ]

        proxy = (
            os.environ.get("HTTP_PROXY") or os.environ.get("http_proxy")
            or os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
            or ""
        )
        if proxy:
            cmd.append(f"--all-proxy={proxy}")

        try:
            self._aria2_proc = subprocess.Popen(
                cmd,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            for _ in range(30):
                time.sleep(0.2)
                if self._is_rpc_alive():
                    logger.info("[download_engine] aria2c RPC daemon 已就绪")
                    return
            logger.error("[download_engine] aria2c RPC 启动超时")
        except FileNotFoundError:
            logger.error("[download_engine] aria2c 未安装")
        except Exception as e:
            logger.error(f"[download_engine] 启动 aria2c 失败: {e}")

    def _is_rpc_alive(self) -> bool:
        try:
            r = self._rpc_call("aria2.getVersion")
            return "version" in r
        except Exception:
            return False

    def _rpc_call(self, method: str, params: list | None = None) -> dict:
        self._rpc_id += 1
        payload = {
            "jsonrpc": "2.0",
            "id": str(self._rpc_id),
            "method": method,
            "params": [f"token:{_RPC_SECRET}"] + (params or []),
        }
        resp = http_requests.post(_RPC_URL, json=payload, timeout=5)
        data = resp.json()
        if "error" in data:
            raise RuntimeError(f"aria2 RPC error: {data['error']}")
        return data.get("result", {})

    def _ensure_aria2_running(self):
        if self._aria2_proc is None or self._aria2_proc.poll() is not None:
            with self._lifecycle_lock:
                if self._aria2_proc is None or self._aria2_proc.poll() is not None:
                    self._start_aria2_daemon()

    def _build_aria2_options(
        self, save_dir: str, filename: str, headers: dict | None = None,
    ) -> dict:
        options = {
            "dir": save_dir,
            "out": filename,
            "max-connection-per-server": str(_ARIA2_CONNECTIONS),
            "split": str(_ARIA2_SPLIT),
            "min-split-size": "4M",
            "file-allocation": "none",
            "auto-file-renaming": "false",
            "allow-overwrite": "false",
        }
        if headers:
            options["header"] = [f"{k}: {v}" for k, v in headers.items()]
        return options

    def submit(
        self,
        url: str,
        save_dir: str,
        filename: str,
        meta: dict | None = None,
        headers: dict | None = None,
        on_complete: Callable | None = None,
    ) -> DownloadTask:
        """
        提交下载任务.

        Args:
            url: 下载 URL
            save_dir: 保存目录 (绝对路径)
            filename: 保存文件名
            meta: 自定义元数据
            headers: 额外 HTTP 请求头 (如 Authorization)
            on_complete: 下载完成后的回调 (签名: callback(task))

        Returns:
            DownloadTask 对象
        """
        from ..config import resolve_file_path
        save_dir = os.path.realpath(resolve_file_path(save_dir))
        if not filename or filename in (".", "..") or "/" in filename:
            raise ValueError("Invalid download filename")
        download_id = f"dl-{uuid.uuid4().hex[:12]}"

        os.makedirs(save_dir, exist_ok=True)
        self._ensure_aria2_running()

        with self._lock:
            # 去重：同 filename+save_dir 的活跃/排队/暂停任务
            for existing in self._tasks.values():
                if (existing.filename == filename
                        and existing.save_dir == save_dir
                        and existing.status in (
                            DownloadStatus.ACTIVE,
                            DownloadStatus.QUEUED,
                            DownloadStatus.PAUSED,
                        )):
                    logger.info(
                        f"[download_engine] 跳过重复下载: {filename} "
                        f"(已有任务 {existing.download_id})"
                    )
                    return existing

            dest = os.path.join(save_dir, filename)
            aria2_ctrl = dest + ".aria2"
            if (os.path.isfile(dest)
                    and os.path.getsize(dest) > 0
                    and not os.path.isfile(aria2_ctrl)):
                task_meta = dict(meta or {})
                task_meta["existed"] = True
                task = DownloadTask(
                    download_id=download_id,
                    url=url,
                    save_dir=save_dir,
                    filename=filename,
                    status=DownloadStatus.COMPLETE,
                    progress=100.0,
                    completed_at=time.time(),
                    meta=task_meta,
                    on_complete=on_complete,
                )
                task.total_bytes = os.path.getsize(dest)
                task.completed_bytes = task.total_bytes
                logger.info(
                    f"[download_engine] 文件已存在, 跳过下载: {filename}"
                )
                # 回调在 lock 外触发 (避免死锁)
                fire_existed = True
                return_task = task
            else:
                fire_existed = False

                if os.path.isfile(dest) and os.path.getsize(dest) == 0:
                    try:
                        os.remove(dest)
                    except OSError:
                        pass

                options = self._build_aria2_options(save_dir, filename, headers)

                task = DownloadTask(
                    download_id=download_id,
                    url=url,
                    save_dir=save_dir,
                    filename=filename,
                    meta=meta or {},
                    on_complete=on_complete,
                )

                try:
                    gid = self._rpc_call("aria2.addUri", [[url], options])
                    task.gid = gid
                    task.status = DownloadStatus.ACTIVE
                except Exception as e:
                    task.status = DownloadStatus.FAILED
                    task.error = str(e)
                    task.completed_at = time.time()
                    logger.error(f"[download_engine] 提交下载失败: {e}")

                self._tasks[download_id] = task
                return_task = task

        # 回调在 lock 外触发
        if fire_existed:
            self._fire_on_complete(return_task)
            with self._lock:
                self._tasks[download_id] = return_task

        if not fire_existed:
            logger.info(
                f"[download_engine] 提交下载 {download_id}: "
                f"{filename} → {save_dir}"
            )
        return return_task

    def retry(
        self,
        download_id: str,
        *,
        url: str | None = None,
        headers: dict | None = None,
    ) -> DownloadTask | None:
        """原地重试失败任务：复用原 download_id 并递增 retry 计数。"""
        self._ensure_aria2_running()

        fire_existed = False
        with self._lock:
            task = self._tasks.get(download_id)
            if not task or task.status != DownloadStatus.FAILED:
                return None

            # 去重：若同路径已有其他活跃/排队/暂停任务，隐藏并移出当前旧失败任务，直接复用活跃任务
            for existing in self._tasks.values():
                if (existing.download_id != download_id
                        and existing.filename == task.filename
                        and existing.save_dir == task.save_dir
                        and existing.status in (
                            DownloadStatus.ACTIVE,
                            DownloadStatus.QUEUED,
                            DownloadStatus.PAUSED,
                        )):
                    task.is_visible = False
                    self._tasks.pop(download_id, None)
                    self._completion_futures.pop(download_id, None)
                    logger.info(
                        f"[download_engine] 重试 {download_id} 跳过重复下载: "
                        f"{task.filename} (隐藏旧失败任务，复用活跃任务 {existing.download_id})"
                    )
                    return existing

            os.makedirs(task.save_dir, exist_ok=True)
            target_url = url if url is not None else task.url
            dest = os.path.join(task.save_dir, task.filename)
            aria2_ctrl = dest + ".aria2"

            task.url = target_url
            task.retry += 1
            task.is_visible = True
            task.gid = ""
            task.error = ""
            task.speed = 0
            task.progress = 0.0
            task.completed_bytes = 0
            task.total_bytes = 0
            task.completed_at = 0.0
            task.meta.pop("existed", None)

            if (os.path.isfile(dest)
                    and os.path.getsize(dest) > 0
                    and not os.path.isfile(aria2_ctrl)):
                task.meta["existed"] = True
                # 完成回调执行完毕前保持 ACTIVE + completion_in_progress，避免外部轮询提前观测到 COMPLETE
                task.status = DownloadStatus.ACTIVE
                task.progress = 100.0
                task.total_bytes = os.path.getsize(dest)
                task.completed_bytes = task.total_bytes
                task.completion_in_progress = True
                fire_existed = True
            else:
                if os.path.isfile(dest) and os.path.getsize(dest) == 0:
                    try:
                        os.remove(dest)
                    except OSError:
                        pass

                options = self._build_aria2_options(task.save_dir, task.filename, headers)
                try:
                    gid = self._rpc_call("aria2.addUri", [[target_url], options])
                    task.gid = gid
                    task.status = DownloadStatus.ACTIVE
                except Exception as e:
                    task.status = DownloadStatus.FAILED
                    task.error = str(e)
                    task.completed_at = time.time()
                    logger.error(f"[download_engine] 重试下载失败 {download_id}: {e}")

        if fire_existed:
            try:
                self._fire_on_complete(task)
            finally:
                with self._lock:
                    if task.status != DownloadStatus.FAILED:
                        task.status = DownloadStatus.COMPLETE
                        task.completed_at = time.time()
                    task.completion_in_progress = False
        logger.info(
            f"[download_engine] 重试下载 {download_id} (retry={task.retry}): "
            f"{task.filename} → {task.save_dir}"
        )
        return task

    def cancel(self, download_id: str) -> bool:
        """取消下载任务 (支持 active / queued / paused 状态)"""
        with self._lock:
            task = self._tasks.get(download_id)
            if not task:
                return False
            if task.completion_in_progress:
                return False
            if task.status not in (
                DownloadStatus.QUEUED,
                DownloadStatus.ACTIVE,
                DownloadStatus.PAUSED,
            ):
                return False
            was_paused = task.status == DownloadStatus.PAUSED
            gid = task.gid

        if gid:
            try:
                if was_paused:
                    try:
                        self._rpc_call("aria2.unpause", [gid])
                    except Exception:
                        pass
                self._rpc_call("aria2.forceRemove", [gid])
            except Exception:
                try:
                    self._rpc_call("aria2.remove", [gid])
                except Exception as e:
                    logger.warning(f"[download_engine] 取消 RPC 调用失败: {e}")
            try:
                self._rpc_call("aria2.removeDownloadResult", [gid])
            except Exception:
                pass

        with self._lock:
            # 仅在任务仍处于可取消状态时标记 — 防止覆盖 poll 线程已设置的终态
            if (not task.completion_in_progress
                    and task.status in (DownloadStatus.QUEUED, DownloadStatus.ACTIVE, DownloadStatus.PAUSED)):
                old_status = task.status
                task.status = DownloadStatus.CANCELLED
                task.speed = 0
                task.completed_at = time.time()
            elif not task.completion_in_progress and task.status == DownloadStatus.CANCELLED:
                # 轮询线程在 forceRemove 返回前已抢先看到 removed 并完成状态更新与清理
                return True
            else:
                return False

        self._cleanup_partial(task)

        self._fire_status_change(task, old_status, DownloadStatus.CANCELLED)

        # 不立即从 _tasks 中移除 — 保留 CANCELLED 状态让 SSE 端读到终态
        # 后续由 clear_completed() 统一清理

        logger.info(f"[download_engine] 已取消 {download_id}")
        return True

    def pause(self, download_id: str) -> bool:
        with self._lock:
            task = self._tasks.get(download_id)
            if not task:
                return False
            if task.completion_in_progress:
                return False
            if task.status not in (DownloadStatus.QUEUED, DownloadStatus.ACTIVE):
                return False

        if task.gid:
            try:
                self._rpc_call("aria2.pause", [task.gid])
            except Exception as e:
                logger.warning(f"[download_engine] 暂停 RPC 调用失败: {e}")
                return False

        with self._lock:
            if not task.completion_in_progress and task.status == DownloadStatus.PAUSED:
                return True
            if (task.completion_in_progress
                    or task.status not in (DownloadStatus.QUEUED, DownloadStatus.ACTIVE)):
                return False
            old_status = task.status
            task.status = DownloadStatus.PAUSED
            task.speed = 0

        self._fire_status_change(task, old_status, DownloadStatus.PAUSED)
        logger.info(f"[download_engine] 已暂停 {download_id}")
        return True

    def resume(self, download_id: str) -> bool:
        with self._lock:
            task = self._tasks.get(download_id)
            if not task:
                return False
            if task.status != DownloadStatus.PAUSED:
                return False

        if task.gid:
            try:
                self._rpc_call("aria2.unpause", [task.gid])
            except Exception as e:
                logger.warning(f"[download_engine] 恢复 RPC 调用失败: {e}")
                return False

        with self._lock:
            if not task.completion_in_progress and task.status == DownloadStatus.ACTIVE:
                return True
            if task.completion_in_progress or task.status != DownloadStatus.PAUSED:
                return False
            old_status = task.status
            task.status = DownloadStatus.ACTIVE

        self._fire_status_change(task, old_status, DownloadStatus.ACTIVE)
        logger.info(f"[download_engine] 已恢复 {download_id}")
        return True

    def get_task(self, download_id: str) -> DownloadTask | None:
        with self._lock:
            return self._tasks.get(download_id)

    def get_live_status_label(self, download_id: str) -> str | None:
        """返回用于状态冲突报错的真实状态，避免收尾或 aria2 已完成时回传过期的 active。"""
        with self._lock:
            task = self._tasks.get(download_id)
            if not task:
                return None
            if task.completion_in_progress:
                return "completing"
            status = task.status
            gid = task.gid

        if gid and status in (DownloadStatus.ACTIVE, DownloadStatus.QUEUED):
            try:
                info = self._rpc_call("aria2.tellStatus", [gid, ["status"]])
                aria_status = (info or {}).get("status")
                if aria_status == "complete":
                    return "completing"
                if aria_status in ("error", "removed", "paused"):
                    return aria_status
            except Exception:
                pass
        return status.value

    def list_tasks(self) -> list[dict]:
        with self._lock:
            return [t.to_dict() for t in self._tasks.values() if t.is_visible]

    def attach_task(self, task: DownloadTask) -> DownloadTask:
        with self._lock:
            existing = self._tasks.get(task.download_id)
            if existing is not None:
                return existing
            self._tasks[task.download_id] = task
            return task

    def hydrate_from_db(self) -> int:
        from . import download_store
        from .download_completion import register_task_file

        rows = download_store.restore_tasks()
        with self._lock:
            for row in rows:
                meta = row["meta"]
                task = DownloadTask(
                    download_id=row["task_id"], url=row["url"], save_dir=row["save_dir"],
                    filename=row["filename"], status=DownloadStatus(row["status"]),
                    total_bytes=row["total_bytes"], completed_bytes=row["completed_bytes"],
                    progress=row["progress"], error=row["error"], created_at=row["created_at"],
                    completed_at=row["completed_at"] or 0, meta=meta,
                    is_visible=bool(row.get("is_visible", True)),
                    retry=int(row.get("retry", 0)),
                    on_complete=register_task_file if meta.get("source") in ("civitai", "whitelist") else None,
                )
                self._tasks[task.download_id] = task
        return len(rows)

    def check_file(self, save_dir: str, filename: str, *, search_subdirs: bool = False) -> dict:
        """
        检查文件是否存在 + 是否有活跃下载.
        Returns: {installed: bool, downloading: bool, download_id: str|None, path?: str}
        """
        from ..config import resolve_file_path
        save_dir = os.path.realpath(resolve_file_path(save_dir))
        dest = os.path.join(save_dir, filename)
        file_exists = os.path.isfile(dest) and os.path.getsize(dest) > 0
        aria2_partial = os.path.isfile(dest + ".aria2")

        downloading = False
        active_id = None
        matched_path = dest
        with self._lock:
            for task in self._tasks.values():
                if (task.save_dir == save_dir and task.filename == filename
                        and task.status in (DownloadStatus.QUEUED, DownloadStatus.ACTIVE, DownloadStatus.PAUSED)):
                    downloading = True
                    active_id = task.download_id
                    break

        # 文件存在 + 无活跃下载 + 无 .aria2 控制文件 = 已安装
        installed = file_exists and not downloading and not aria2_partial

        # CivitAI 等来源常将文件放入 <model_type>/<base_model>/<filename> 子目录:
        # 仅当调用方按分类目录+文件名查询且顶层未命中时，有限深度向下匹配。
        if search_subdirs and not installed and not downloading and os.path.isdir(save_dir):
            prefix = save_dir + os.sep
            with self._lock:
                for task in self._tasks.values():
                    if (task.filename == filename
                            and task.save_dir.startswith(prefix)
                            and task.status in (DownloadStatus.QUEUED, DownloadStatus.ACTIVE, DownloadStatus.PAUSED)):
                        downloading = True
                        active_id = task.download_id
                        matched_path = os.path.join(task.save_dir, filename)
                        break

            if not downloading:
                base_depth = save_dir.rstrip(os.sep).count(os.sep)
                for root, dirs, files in os.walk(save_dir):
                    depth = root.rstrip(os.sep).count(os.sep) - base_depth
                    if depth >= 3:
                        dirs[:] = []
                    if root == save_dir:
                        continue
                    if filename in files:
                        cand = os.path.join(root, filename)
                        if (os.path.isfile(cand)
                                and os.path.getsize(cand) > 0
                                and not os.path.isfile(cand + ".aria2")):
                            installed = True
                            matched_path = os.path.realpath(cand)
                            break

        return {
            "installed": installed,
            "downloading": downloading,
            "download_id": active_id,
            "path": os.path.realpath(matched_path),
        }

    def check_files(self, file_specs: list[dict]) -> list[dict]:
        """
        批量检查多个文件.

        Args:
            file_specs: [{"save_dir": "...", "filename": "..."}, ...]

        Returns:
            [{"installed": bool, "downloading": bool, "download_id": str|None}, ...]
        """
        return [
            self.check_file(spec["save_dir"], spec["filename"])
            for spec in file_specs
        ]

    def clear_completed(self):
        """从内存活跃队列移除已结束任务（数据库记录由调用方软隐藏保留）。"""
        with self._lock:
            to_remove = [
                did for did, t in self._tasks.items()
                if t.status in (
                    DownloadStatus.COMPLETE,
                    DownloadStatus.FAILED,
                    DownloadStatus.CANCELLED,
                )
            ]
            for did in to_remove:
                self._tasks[did].is_visible = False
                del self._tasks[did]
                self._completion_futures.pop(did, None)
        return len(to_remove)

    def clear_task(self, download_id: str):
        with self._lock:
            self._tasks.pop(download_id, None)
            self._completion_futures.pop(download_id, None)

    def _poll_loop(self, generation: int):
        while self._running and generation == self._poller_generation:
            try:
                self._sync_all_tasks()
            except Exception as e:
                logger.debug(f"[download_engine] 轮询异常: {e}")
            time.sleep(_POLL_INTERVAL)

    def _sync_all_tasks(self):
        with self._lock:
            active_tasks = [
                t for t in self._tasks.values()
                if t.status in (DownloadStatus.QUEUED, DownloadStatus.ACTIVE, DownloadStatus.PAUSED)
                and t.gid
            ]

        for task in active_tasks:
            try:
                status = self._rpc_call(
                    "aria2.tellStatus",
                    [task.gid, [
                        "status", "totalLength", "completedLength",
                        "downloadSpeed", "errorCode", "errorMessage",
                    ]],
                )
                self._update_task(task, status)
            except Exception:
                # GID 可能已过期 (下载完成后 aria2c 清理)
                # 检查文件是否已存在, 且大小与已知 total_bytes 匹配
                dest = os.path.join(task.save_dir, task.filename)
                aria2_partial = dest + ".aria2"
                if os.path.isfile(dest) and not os.path.isfile(aria2_partial):
                    file_size = os.path.getsize(dest)
                    if file_size > 0 and (
                        task.total_bytes == 0 or file_size >= task.total_bytes
                    ):
                        with self._lock:
                            if (task.completion_in_progress
                                    or task.status not in (
                                        DownloadStatus.QUEUED,
                                        DownloadStatus.ACTIVE,
                                        DownloadStatus.PAUSED,
                                    )):
                                continue
                            old_status = task.status
                            task.progress = 100.0
                            task.completed_bytes = file_size
                            task.completed_at = time.time()
                            task.completion_in_progress = True
                        self._schedule_completion(task, old_status)

    def _fire_on_complete(self, task: DownloadTask) -> bool:
        if not task.on_complete:
            return True
        callback = task.on_complete
        try:
            callback(task)
            with self._lock:
                # 只清理本次已经执行的回调。若调用方在回调内替换了回调，
                # 不应误删新回调（通常用于失败后重试）。
                if task.on_complete is callback:
                    task.on_complete = None
            return True
        except Exception as e:
            logger.error(f"[download_engine] on_complete 回调异常: {e}")
            with self._lock:
                if task.meta.get("completion_requires_callback"):
                    task.status = DownloadStatus.FAILED
                    task.speed = 0
                    task.error = f"完成下载后的登记失败: {e}"
                    task.completed_at = time.time()
                elif task.on_complete is callback:
                    task.on_complete = None
            return False

    def _schedule_completion(self, task: DownloadTask,
                             old_status: DownloadStatus) -> None:
        """异步执行完成回调，再广播唯一的终态事件。

        ``completion_in_progress`` 已在调用方持锁设置，因此 aria2 的重复
        complete 通知、GID 丢失后的文件探测以及用户操作都不会重复提交回调。
        """
        try:
            # 在任务锁内完成 submit+登记，stop() 不会看到“已置位但尚未
            # 纳入 futures 表”的窄窗口。
            with self._lock:
                future = self._completion_executor.submit(
                    self._complete_task, task, old_status,
                )
                self._completion_futures[task.download_id] = future
        except RuntimeError as e:
            # 引擎停止期间 executor 可能拒绝新任务。不能让任务永远卡在
            # completion_in_progress；将其标记失败并广播终态。
            logger.error(f"[download_engine] 提交完成回调失败: {e}")
            with self._lock:
                task.status = DownloadStatus.FAILED
                task.speed = 0
                task.error = f"完成下载后的登记失败: {e}"
                task.completed_at = time.time()
                task.completion_in_progress = False
                final_status = task.status
            self._fire_status_change(task, old_status, final_status)

    def _complete_task(self, task: DownloadTask,
                       old_status: DownloadStatus) -> None:
        try:
            self._fire_on_complete(task)
        except Exception as e:  # 防御回调实现之外的线程异常
            logger.exception("[download_engine] 完成处理异常")
            with self._lock:
                task.status = DownloadStatus.FAILED
                task.speed = 0
                task.error = f"完成下载后的登记失败: {e}"
                task.completed_at = time.time()

        with self._lock:
            if task.status != DownloadStatus.FAILED:
                task.status = DownloadStatus.COMPLETE
            task.speed = 0
            task.completion_in_progress = False
            final_status = task.status
            self._completion_futures.pop(task.download_id, None)

        # 回调/登记完成后才广播终态，确保监听方收到 COMPLETE 时 DB 已可读。
        if final_status != old_status:
            self._fire_status_change(task, old_status, final_status)

    def _update_task(self, task: DownloadTask, status: dict):
        aria2_status = status.get("status", "")
        total = int(status.get("totalLength", 0))
        completed = int(status.get("completedLength", 0))
        speed = int(status.get("downloadSpeed", 0))
        fire_complete = False
        need_cleanup = False
        old_status = None

        with self._lock:
            if task.status in (
                DownloadStatus.COMPLETE,
                DownloadStatus.FAILED,
                DownloadStatus.CANCELLED,
            ):
                return
            # 完成回调可能正在计算哈希/写入索引；aria2 的迟到状态不应
            # 覆盖“文件已完成”的事实，也不得触发 FAILED 清理文件。
            if task.completion_in_progress:
                return
            old_status = task.status
            task.total_bytes = total
            task.completed_bytes = completed
            task.speed = speed

            if total > 0:
                task.progress = round(completed / total * 100, 1)
            elif completed > 0:
                task.progress = 0  # 未知总大小

            if aria2_status == "active":
                task.status = DownloadStatus.ACTIVE
            elif aria2_status == "waiting":
                task.status = DownloadStatus.QUEUED
                task.speed = 0
            elif aria2_status == "paused":
                task.status = DownloadStatus.PAUSED
                task.speed = 0
            elif aria2_status == "complete":
                if not task.completion_in_progress:
                    task.progress = 100.0
                    task.speed = 0
                    task.completed_at = time.time()
                    task.completion_in_progress = True
                    fire_complete = True
            elif aria2_status == "error":
                task.status = DownloadStatus.FAILED
                task.speed = 0
                error_code = status.get("errorCode", "")
                error_msg = status.get("errorMessage", "")
                task.error = f"[{error_code}] {error_msg}" if error_code else error_msg
                # CivitAI 下载失败 — 追加友好提示
                if task.meta.get("source") == "civitai":
                    if "status=403" in error_msg or error_code == "24":
                        task.error += " — 该模型可能为 Early Access 付费模型，或需要在「模型 → CivitAI → 设置」中配置 CivitAI API Key"
                    elif "status=401" in error_msg:
                        task.error += " — 请在「模型 → CivitAI → 设置」中配置 CivitAI API Key 后重试"
                task.completed_at = time.time()
                need_cleanup = True
            elif aria2_status == "removed":
                if task.status != DownloadStatus.CANCELLED:
                    task.status = DownloadStatus.CANCELLED
                    task.speed = 0
                    task.completed_at = time.time()
                    need_cleanup = True

        # 磁盘清理（含短重试）在 lock 外执行，避免阻塞其他线程查询任务状态
        if need_cleanup:
            self._cleanup_partial(task)

        # 完成回调先登记业务数据，再向监听器广播终态。
        if fire_complete:
            self._schedule_completion(task, old_status)

        # complete 的终态由完成工作线程在业务回调结束后广播；轮询线程此处
        # 只发送进度，避免回调尚未写入 DB 就提前发送 COMPLETE/FAILED，或产生
        # 重复的终态事件。
        if not fire_complete and task.status != old_status:
            self._fire_status_change(task, old_status, task.status)

        self._fire_progress(task)

    def _fire_status_change(self, task: DownloadTask, old: DownloadStatus,
                            new: DownloadStatus):
        for cb in self._on_status_change:
            try:
                cb(task, old, new)
            except Exception as e:
                logger.debug(f"[download_engine] status_change 回调异常: {e}")

    def _fire_progress(self, task: DownloadTask):
        for cb in self._on_progress:
            try:
                cb(task)
            except Exception as e:
                logger.debug(f"[download_engine] progress 回调异常: {e}")

    def _cleanup_partial(self, task: DownloadTask):
        dest = os.path.join(task.save_dir, task.filename)
        aria2_file = dest + ".aria2"
        # aria2 forceRemove 停止写入控制文件存在短暂异步延迟，短重试确保 .aria2 清理干净
        for attempt in range(4):
            removed_any = False
            for f in (dest, aria2_file):
                try:
                    if os.path.isfile(f):
                        os.remove(f)
                        removed_any = True
                        logger.debug(f"[download_engine] 已清理: {f}")
                except OSError:
                    pass
            if not os.path.isfile(dest) and not os.path.isfile(aria2_file):
                if attempt > 0 or not removed_any:
                    break
            time.sleep(0.12)

    def get_incomplete_paths(self) -> frozenset[str]:
        """Return resolved paths of files currently queued, downloading, or paused."""
        with self._lock:
            return frozenset(
                os.path.realpath(os.path.join(t.save_dir, t.filename))
                for t in self._tasks.values()
                if t.status in (
                    DownloadStatus.QUEUED,
                    DownloadStatus.ACTIVE,
                    DownloadStatus.PAUSED,
                )
            )


_engine: DownloadEngine | None = None


def get_active_download_paths() -> frozenset[str]:
    """Snapshot incomplete download target paths without spawning aria2c."""
    return _engine.get_incomplete_paths() if _engine is not None else frozenset()


def is_incomplete_download(
    path: str | os.PathLike,
    *,
    active_paths: set[str] | frozenset[str] | None = None,
) -> bool:
    """True when path has an aria2 control file or belongs to an active/queued/paused download."""
    raw = os.fspath(path)
    if os.path.exists(f"{raw}.aria2"):
        return True
    real = os.path.realpath(raw)
    if real != raw and os.path.exists(f"{real}.aria2"):
        return True
    if active_paths is None:
        active_paths = get_active_download_paths()
    return real in active_paths


def get_engine() -> DownloadEngine:
    global _engine
    if _engine is None:
        _engine = DownloadEngine()
        _engine.start()
    return _engine


def shutdown_engine():
    global _engine
    if _engine:
        _engine.stop()
        _engine = None
