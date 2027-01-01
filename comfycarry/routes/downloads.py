from functools import partial
import json
import logging
import os
import queue
import time

from flask import Blueprint, Response, jsonify, request

from ..config import COMFYUI_DIR, MODEL_DIRS, resolve_file_path, resolve_workspace_path, FilePathError
from ..utils import api_err
from ..services.download_engine import get_engine, DownloadStatus
from ..services import download_events
from ..services.download_completion import register_task_file

logger = logging.getLogger(__name__)

bp = Blueprint("downloads", __name__)


_err = partial(api_err, "models")


def _resolve_check_save_dir(spec: dict) -> str | None:
    try:
        if spec.get("path"):
            return str(resolve_file_path(spec["path"]).parent)
        return str(resolve_file_path(spec.get("save_dir")))
    except FilePathError:
        return None


def _check_file_spec(engine, spec: dict) -> dict:
    try:
        filename = resolve_file_path(spec["path"]).name if spec.get("path") else (spec.get("filename") or "").strip()
    except FilePathError:
        filename = ""
    if not filename or filename in (".", "..") or "/" in filename:
        return {"installed": False, "downloading": False, "download_id": None}
    save_dir = _resolve_check_save_dir(spec)
    if not save_dir:
        return {"installed": False, "downloading": False, "download_id": None}
    models_root = os.path.realpath(os.path.join(COMFYUI_DIR, "models"))
    real_save_dir = os.path.realpath(save_dir)
    search_subdirs = (
        not spec.get("path")
        and (real_save_dir == models_root or real_save_dir.startswith(models_root + os.sep))
    )
    res = engine.check_file(save_dir, filename, search_subdirs=search_subdirs)
    res.setdefault("path", os.path.realpath(os.path.join(save_dir, filename)))
    return res


_events_wired = False


def _persist_task(task) -> None:
    try:
        from ..services import download_store as store
        meta = task.meta or {}
        source = meta.get("source", "")
        model_id = meta.get("model_id", "")
        version_id = meta.get("version_id", "")
        resource_key = f"{source}:{model_id}:{version_id}" if source else ""
        store.upsert_task(
            task_id=task.download_id,
            resource_key=resource_key,
            url=task.url,
            save_dir=task.save_dir,
            filename=task.filename,
            status=task.status.value,
            total_bytes=task.total_bytes,
            completed_bytes=task.completed_bytes,
            speed=task.speed,
            progress=task.progress,
            error=task.error,
            meta=meta,
            is_visible=task.is_visible,
            retry=task.retry,
            completed_at=task.completed_at if task.completed_at else None,
        )
    except Exception as e:
        logger.debug(f"[downloads] task persist failed: {e}")


def _publish_task(task) -> None:
    if task.status == DownloadStatus.COMPLETE:
        from .generate import invalidate_options_cache
        invalidate_options_cache()
    _persist_task(task)
    download_events.emit_task_event("task.updated", task.to_dict())


def _wire_events():
    global _events_wired
    if _events_wired:
        return
    _events_wired = True

    engine = get_engine()

    _progress_thresholds: dict[str, int] = {}

    def _on_status_change(task, old_status, new_status):
        _publish_task(task)

    def _on_progress(task):
        download_events.emit_task_event("task.progress", task.to_dict())

        bucket = int(task.progress // 10)
        last = _progress_thresholds.get(task.download_id, -1)
        if bucket != last:
            _progress_thresholds[task.download_id] = bucket
            _persist_task(task)

    engine._on_status_change.append(_on_status_change)
    engine._on_progress.append(_on_progress)
    logger.info("[downloads] 下载事件广播已连接")


@bp.route("/api/downloads/check", methods=["POST"])
def api_downloads_check():
    """
    检查文件是否已安装 + 是否有活跃下载.

    请求体:
      单文件: {"path": "{ComfyUI}/models/text_encoders/model.safetensors"}
              或 {"save_dir": "{ComfyUI}/models/text_encoders", "filename": "model.safetensors"}
      批量:   {"files": [{"path": "..."}, ...]}

    响应:
      单文件: {"installed": bool, "downloading": bool, "download_id": str|null}
      批量:   {"results": [{...}, ...]}
    """
    data = request.get_json(force=True) or {}
    engine = get_engine()

    if "files" in data:
        results = [_check_file_spec(engine, spec) for spec in data["files"]]
        return jsonify({"results": results})

    result = _check_file_spec(engine, data)
    if not (data.get("path", "").strip() or data.get("save_dir", "").strip()
            or data.get("filename", "").strip()):
        return _err("dl_missing_dir_or_filename")
    return jsonify(result)


@bp.route("/api/downloads", methods=["POST"])
def api_downloads_submit():
    """
    提交下载任务.

    请求体:
      {
        "url": "https://...",
        "save_dir": "/path/to/save",          // 绝对路径, 或
        "model_type": "checkpoints",           // 使用 MODEL_DIRS 解析 (与 save_dir 二选一)
        "filename": "model.safetensors",
        "headers": {"Authorization": "Bearer xxx"},   // 可选
        "meta": {"source": "huggingface", ...}         // 可选
      }

    响应:
      {"download_id": "dl-abc123", "status": "active", ...}
    """
    data = request.get_json(force=True) or {}
    if data.get("source") == "civitai":
        return _handle_civitai_source(data)
    # 白名单不按发布平台分流，直接使用登记的 URL 和目标路径。
    if data.get("source") == "whitelist":
        return _handle_whitelist_source(data)

    url = data.get("url", "").strip()
    save_dir = data.get("save_dir", "").strip()
    filename = data.get("filename", "").strip()
    model_type = data.get("model_type", "").strip()

    if not url:
        return _err("dl_url_required")
    if not filename:
        return _err("dl_filename_required")

    if not save_dir and model_type:
        rel_dir = MODEL_DIRS.get(model_type)
        if not rel_dir:
            rel_dir = f"models/{model_type}" if model_type else "models/other"
        save_dir = os.path.join(COMFYUI_DIR, rel_dir)

    if not save_dir:
        return _err("dl_save_dir_or_model_type_required")

    target_dir, path_err = resolve_workspace_path(save_dir, allow_root=True)
    if path_err:
        err_key, err_params = path_err
        return _err(err_key, **err_params)
    save_dir = str(target_dir)
    if filename in (".", "..") or "/" in filename:
        return _err("dl_filename_required")

    _wire_events()
    engine = get_engine()
    headers = data.get("headers")
    meta = data.get("meta")

    task = engine.submit(
        url=url,
        save_dir=save_dir,
        filename=filename,
        meta=meta,
        headers=headers,
    )

    _publish_task(task)

    if task.status == DownloadStatus.FAILED:
        return jsonify({
            **task.to_dict(),
            "error_key": "models.err.dl_submit_failed",
            "error_params": {"name": filename, "detail": task.error or ""},
        }), 502

    resp = task.to_dict()
    if task.meta.get("existed"):
        resp["existed"] = True
        resp["message_key"] = "models.msg.dl_already_exists"
        resp["message_params"] = {"filename": filename}

    return jsonify(resp), 201 if task.status == DownloadStatus.ACTIVE else 200


def _resolve_tasks_by_ids(engine, ids: list[str]) -> list[dict]:
    """按 download_id 确定性查询：内存活跃态优先，缺失则回落数据库真实终态（含已隐藏项）。"""
    found: dict[str, dict] = {}
    missing_in_mem: list[str] = []
    for did in ids:
        task = engine.get_task(did)
        if task is not None:
            found[did] = task.to_dict()
        else:
            missing_in_mem.append(did)
    if missing_in_mem:
        from ..services import download_store as store
        found.update(store.get_tasks_by_ids(missing_in_mem))
    return [found[did] for did in ids if did in found]


@bp.route("/api/downloads", methods=["GET"])
def api_downloads_list():
    _wire_events()
    engine = get_engine()
    raw_ids = (request.args.get("ids") or "").strip()
    if raw_ids:
        ids = list(dict.fromkeys(part.strip() for part in raw_ids.split(",") if part.strip()))
        return jsonify({"tasks": _resolve_tasks_by_ids(engine, ids)})
    tasks = engine.list_tasks()
    return jsonify({"tasks": tasks})


@bp.route("/api/downloads/<download_id>", methods=["GET"])
def api_downloads_get(download_id: str):
    engine = get_engine()
    tasks = _resolve_tasks_by_ids(engine, [download_id])
    if not tasks:
        return _err("dl_task_not_found", 404)
    return jsonify(tasks[0])


def _resolve_live_status_label(engine, download_id: str) -> str | None:
    label = engine.get_live_status_label(download_id)
    if label is not None:
        return label
    from ..services import download_store as store
    row = store.get_task(download_id)
    return row["status"] if row else None


@bp.route("/api/downloads/<download_id>/cancel", methods=["POST"])
def api_downloads_cancel(download_id: str):
    engine = get_engine()
    ok = engine.cancel(download_id)
    if not ok:
        status_label = _resolve_live_status_label(engine, download_id)
        if status_label is None:
            return _err("dl_task_not_found", 404)
        return _err("dl_cannot_cancel", 409, status=status_label)
    return jsonify({"ok": True, "download_id": download_id})


@bp.route("/api/downloads/<download_id>/pause", methods=["POST"])
def api_downloads_pause(download_id: str):
    engine = get_engine()
    ok = engine.pause(download_id)
    if not ok:
        status_label = _resolve_live_status_label(engine, download_id)
        if status_label is None:
            return _err("dl_task_not_found", 404)
        return _err("dl_cannot_pause", 409, status=status_label)
    return jsonify({"ok": True, "download_id": download_id})


@bp.route("/api/downloads/<download_id>/resume", methods=["POST"])
def api_downloads_resume(download_id: str):
    engine = get_engine()
    ok = engine.resume(download_id)
    if not ok:
        status_label = _resolve_live_status_label(engine, download_id)
        if status_label is None:
            return _err("dl_task_not_found", 404)
        return _err("dl_cannot_resume", 409, status=status_label)
    return jsonify({"ok": True, "download_id": download_id})


@bp.route("/api/downloads/<download_id>/retry", methods=["POST"])
def api_downloads_retry(download_id: str):
    engine = get_engine()
    old_task = engine.get_task(download_id)
    if not old_task:
        from ..services import download_store as store
        from ..services.download_engine import DownloadTask
        row = store.get_task(download_id)
        if not row:
            return _err("dl_task_not_found", 404)
        if row["status"] != DownloadStatus.FAILED.value:
            return _err("dl_no_retry_needed", 409, status=row["status"])
        meta = row.get("meta") or {}
        old_task = engine.attach_task(
            DownloadTask(
                download_id=row["task_id"],
                url=row["url"],
                save_dir=row["save_dir"],
                filename=row["filename"],
                status=DownloadStatus(row["status"]),
                total_bytes=row["total_bytes"],
                completed_bytes=row["completed_bytes"],
                progress=row["progress"],
                error=row["error"],
                created_at=row["created_at"],
                completed_at=row["completed_at"] or 0.0,
                meta=meta,
                is_visible=bool(row.get("is_visible", True)),
                retry=int(row.get("retry", 0)),
                on_complete=register_task_file if meta.get("source") in ("civitai", "whitelist") else None,
            )
        )
    if old_task.status != DownloadStatus.FAILED:
        return _err("dl_no_retry_needed", 409, status=old_task.status.value)

    url = old_task.url

    # CivitAI 下载重试时重新注入当前 API Key
    if old_task.meta.get("source") == "civitai":
        from ..utils import _get_api_key
        from urllib.parse import urlparse, parse_qs, urlencode, urlunparse
        api_key = _get_api_key()
        parsed = urlparse(url)
        params = parse_qs(parsed.query, keep_blank_values=True)
        params.pop("token", None)
        new_query = urlencode(params, doseq=True)
        url = urlunparse(parsed._replace(query=new_query))
        if api_key and api_key.strip():
            sep = "&" if "?" in url and url.split("?")[1] else "?"
            url += f"{sep}token={api_key}"

    _wire_events()
    retried = engine.retry(download_id, url=url)
    if retried is None:
        status_label = _resolve_live_status_label(engine, download_id)
        if status_label is None:
            return _err("dl_task_not_found", 404)
        return _err("dl_no_retry_needed", 409, status=status_label)

    # 若命中同路径活跃任务去重，旧失败任务已被隐藏，同步落盘 is_visible=False 保留其真实失败记录
    if retried.download_id != download_id:
        _persist_task(old_task)
    _publish_task(retried)

    if retried.status == DownloadStatus.FAILED:
        return jsonify({
            **retried.to_dict(),
            "error_key": "models.err.dl_retry_failed",
            # aria2 原文进 {detail} —— 之前只回通用文案, 用户看不到真实原因
            "error_params": {"detail": retried.error or ""},
        }), 502

    status = 201 if retried.status == DownloadStatus.ACTIVE else 200
    return jsonify({**retried.to_dict(), "message_key": "models.msg.dl_resubmitted"}), status


@bp.route("/api/downloads/clear", methods=["POST"])
def api_downloads_clear():
    engine = get_engine()
    count = engine.clear_completed()
    try:
        from ..services import download_store as store
        hidden = store.hide_terminal_tasks()
        count = max(count, hidden)
    except Exception as e:
        logger.debug(f"[downloads] DB hide failed: {e}")
    return jsonify({"ok": True, "cleared": count})


def _handle_civitai_source(data: dict):
    """
    处理 CivitAI 来源 (source == 'civitai') 的下载 — 原 /api/downloads/civitai 逻辑。

    请求体:
      {
        "source": "civitai",
        "model_id": "12345" 或 CivitAI URL,
        "model_type": "checkpoint",
        "version_id": 67890,
        "custom_filename": "my_model.safetensors",
        "api_key": "...",
        "dir_keys": {"<filename>": "<MODEL_DIRS key>"}   // 用户裁决 (二次提交)
      }

    响应:
      {"download_id": "dl-xxx", "status": "active", "message": "...", ...}

      判不出目录时**不提交下载**, 返回 409 + needs_classification, 前端弹目录
      选择, 用户选完带 dir_keys 重新调本端点。契约见
      docs/DOWNLOAD_CLASSIFICATION_SPEC.md §5-B。
    """
    from ..services.civitai_resolver import (
        resolve_civitai_download, NoDownloadableFiles,
    )
    from ..services.header_probe import ProbeAuthError
    from ..utils import _get_api_key

    model_input = str(data.get("model_id", "")).strip()
    if not model_input:
        return _err("dl_model_id_required")

    # CivitAI 下载强制要求 API Key (与前端 gate 同一语义)
    api_key = _get_api_key()
    if not api_key:
        return _err("dl_civitai_key_required", 403)
    model_type = data.get("model_type", "")
    version_id = data.get("version_id")
    if version_id:
        try:
            version_id = int(version_id)
        except (ValueError, TypeError):
            version_id = None
    custom_filename = data.get("custom_filename", "")

    # 用户在目录选择 modal 里的裁决 (二次提交时带回)。只接受 MODEL_DIRS 里的 key,
    # 防止前端传任意路径造成目录穿越。
    dir_keys = {}
    raw_dir_keys = data.get("dir_keys") or {}
    if isinstance(raw_dir_keys, dict):
        for fname, key in raw_dir_keys.items():
            key = str(key or "").strip()
            if key and key in MODEL_DIRS:
                dir_keys[str(fname)] = key

    target_path = str(data.get("target_path", "") or "").strip()
    if target_path:
        resolved_target, path_err = resolve_workspace_path(target_path, allow_root=False)
        if path_err:
            err_key, err_params = path_err
            return _err(err_key, **err_params)
        target_path = str(resolved_target)

    try:
        resolved = resolve_civitai_download(
            input_str=model_input,
            model_type=model_type,
            version_id=version_id,
            api_key=api_key,
            custom_filename=custom_filename,
            dir_keys=dir_keys or None,
            target_path=target_path,
        )
    except ValueError as e:
        return _err("dl_civitai_invalid", 400, detail=str(e))
    except ProbeAuthError:
        # T1 探针收到 401 —— 文件需付费或无权限下载。
        # 不创建下载任务 (探针是 preflight, 在建任务前拦住)。
        # 返回 403 + probe_auth 标记, 前端据此 toast 且不进 409 弹窗流程。
        return _err("dl_probe_auth", 403, _extra={"probe_auth": True})
    except NoDownloadableFiles as e:
        # 422 而非 502 —— 是这个 version 的内容本身没有权重, 重试无用。
        return _err("dl_no_downloadable", 422, detail=str(e))
    except RuntimeError as e:
        return _err("dl_civitai_runtime", 502, detail=str(e))

    # 有文件判不出目录 → 不提交下载, 让前端弹目录选择。
    # 用 409 而非 200: 这是一次**未完成**的提交, 前端必须处理后重试。
    if resolved.get("needs_classification"):
        return jsonify({
            "needs_classification": True,
            "pending_files": resolved["pending_files"],
            "civitai_url": resolved.get("civitai_url", ""),
            "display_name": resolved.get("display_name", ""),
            "model_id": model_input,
            "version_id": version_id,
            # 可选目录全集随响应下发, 前端不再复制一份 MODEL_DIRS (单一事实源)
            "dir_options": [
                {"key": k, "path": v} for k, v in sorted(MODEL_DIRS.items())
            ],
        }), 409

    info = resolved["info"]
    if info.get("availability") == "EarlyAccess":
        ea = info.get("early_access_config") or {}
        if ea.get("chargeForDownload"):
            price = ea.get("downloadPrice", "?")
            return _err("dl_early_access", 403, price=price, _extra={"early_access": True})
    engine = get_engine()
    _wire_events()

    res_model_id = str(info.get("model_id", ""))
    res_version_id = str(info.get("version_id", ""))

    task = engine.submit(
        url=resolved["url"],
        save_dir=resolved["save_dir"],
        filename=resolved["filename"],
        on_complete=register_task_file,
        meta={
            "source": "civitai",
            "category": resolved["model_type"],
            "source_data": {key: info[key] for key in (
                "source", "model_id", "version_id", "model_name", "version_name",
                "model_type", "base_model", "images", "trained_words",
            ) if key in info},
            "model_id": res_model_id,
            "version_id": res_version_id,
            "model_name": info.get("model_name", ""),
            "version_name": info.get("version_name", ""),
            "model_type": info.get("model_type", ""),
            "base_model": info.get("base_model", ""),
            "image_url": (info.get("images") or [{}])[0].get("url", ""),
            "completion_requires_callback": True,
        },
    )

    _publish_task(task)

    existed = task.meta.get("existed", False)

    # 提交失败 (aria2 RPC error) — 502 + 保留 task 快照与 error_key 供 stores/downloads.ts 同步
    if task.status == DownloadStatus.FAILED:
        return jsonify({
            **task.to_dict(),
            "error_key": "models.err.dl_submit_failed",
            "error_params": {"name": resolved['display_name'],
                             "detail": task.error or ""},
        }), 502

    if existed:
        msg_key = "models.msg.dl_model_exists"
        msg_params = {"name": resolved['display_name']}
    else:
        msg_key = "models.msg.dl_submitted"
        msg_params = {"name": resolved['display_name']}

    return jsonify({
        **task.to_dict(),
        "message_key": msg_key,
        "message_params": msg_params,
        "existed": existed,
    }), 201 if task.status == DownloadStatus.ACTIVE else 200


def _handle_whitelist_source(data: dict):
    """下载并登记白名单文件，辅助文件不进入模型列表。"""

    url = data.get("url", "").strip()
    filename = data.get("filename", "").strip()
    model_type = data.get("model_type", "").strip()
    meta = data.get("meta") or {}
    if not isinstance(meta, dict):
        meta = {}

    if not url:
        return _err("dl_url_required")
    if not filename:
        return _err("dl_filename_required")

    target_path = data.get("target_path", "")
    if target_path:
        resolved_target, path_err = resolve_workspace_path(target_path, allow_root=False)
        if path_err:
            err_key, err_params = path_err
            return _err(err_key, **err_params)
        save_dir, filename = os.path.split(str(resolved_target))
    else:
        rel_dir = MODEL_DIRS.get(model_type) or f"models/{model_type or 'other'}"
        resolved_dir, path_err = resolve_workspace_path(os.path.join(COMFYUI_DIR, rel_dir), allow_root=True)
        if path_err:
            err_key, err_params = path_err
            return _err(err_key, **err_params)
        save_dir = str(resolved_dir)

    if not filename or filename in (".", "..") or "/" in filename:
        return _err("dl_filename_required")

    # 任务 meta: 白名单字段 + 强制完成登记回调 (前端已传则尊重, 缺省补 true)
    task_meta = dict(meta)
    task_meta["source"] = "whitelist"
    task_meta.setdefault("category", model_type)
    task_meta.setdefault("completion_requires_callback", True)

    _wire_events()
    engine = get_engine()

    task = engine.submit(
        url=url,
        save_dir=save_dir,
        filename=filename,
        meta=task_meta,
        headers=data.get("headers"),
        on_complete=register_task_file,
    )

    _publish_task(task)

    if task.status == DownloadStatus.FAILED:
        display_name = task_meta.get("model_name") or filename
        return jsonify({
            **task.to_dict(),
            "error_key": "models.err.dl_submit_failed",
            "error_params": {"name": display_name, "detail": task.error or ""},
        }), 502

    existed = task.meta.get("existed", False)

    resp = task.to_dict()
    if existed:
        resp["existed"] = True
        resp["message_key"] = "models.msg.dl_already_exists"
        resp["message_params"] = {"filename": filename}

    return jsonify(resp), 201 if task.status == DownloadStatus.ACTIVE else 200


@bp.route("/api/downloads/snapshot", methods=["GET"])
def api_downloads_snapshot():
    """
    返回资源+任务完整快照.

    响应:
      {
        "tasks": [...],
        "resources": [...],
        "version": 42,
        "server_time": 1710000000.0
      }
    """
    _wire_events()
    return jsonify(download_events.get_snapshot())


@bp.route("/api/downloads/stream", methods=["GET"])
def api_downloads_stream():
    """
    全局 SSE 事件流 — 所有任务+资源状态变化.

    事件格式:
      data: {"type": "resource.updated", "data": {...}, "time": 1710000000.0}
      data: {"type": "task.updated", "data": {...}, "time": 1710000000.0}
      data: {"type": "task.progress", "data": {...}, "time": 1710000000.0}
    """
    _wire_events()
    event_queue: queue.Queue = queue.Queue(maxsize=100)

    def _listener(event):
        try:
            event_queue.put_nowait(event)
        except queue.Full:
            pass  # 丢弃旧事件, 防止阻塞

    download_events.add_listener(_listener)

    def _sse_generator():
        heartbeat_counter = 0
        try:
            yield ": connected\n\n"
            while True:
                try:
                    event = event_queue.get(timeout=1.0)
                    yield f"data: {json.dumps(event)}\n\n"
                    heartbeat_counter = 0
                except queue.Empty:
                    heartbeat_counter += 1
                    if heartbeat_counter >= 12:  # ~12s
                        yield ": heartbeat\n\n"
                        heartbeat_counter = 0
        finally:
            download_events.remove_listener(_listener)

    return Response(
        _sse_generator(),
        mimetype="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )
