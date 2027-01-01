"""下载任务持久化。"""

import json
import logging
import time

from ..db import db

log = logging.getLogger(__name__)


def upsert_task(task_id: str, *, resource_key: str = "",
                url: str = "", save_dir: str = "", filename: str = "",
                status: str = "queued",
                total_bytes: int = 0, completed_bytes: int = 0,
                speed: int = 0, progress: float = 0,
                error: str = "", meta: dict | None = None,
                is_visible: bool = True, retry: int = 0,
                completed_at: float | None = None) -> None:
    now = time.time()
    meta_json = json.dumps(meta or {}, ensure_ascii=False)
    db.execute(
        """INSERT INTO download_tasks
               (task_id, resource_key, url, save_dir, filename, status,
                total_bytes, completed_bytes, speed, progress,
                error, meta_json, is_visible, retry, created_at, updated_at, completed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(task_id) DO UPDATE SET
               url = excluded.url,
               status = excluded.status,
               total_bytes = excluded.total_bytes,
               completed_bytes = excluded.completed_bytes,
               speed = excluded.speed,
               progress = excluded.progress,
               error = excluded.error,
               meta_json = excluded.meta_json,
               is_visible = excluded.is_visible,
               retry = excluded.retry,
               updated_at = excluded.updated_at,
               completed_at = excluded.completed_at
        """,
        (task_id, resource_key, url, save_dir, filename, status,
         total_bytes, completed_bytes, speed, progress,
         error, meta_json, int(bool(is_visible)), int(retry), now, now, completed_at),
    )


def get_task(task_id: str) -> dict | None:
    row = db.fetch_one(
        "SELECT * FROM download_tasks WHERE task_id = ?",
        (task_id,),
    )
    return _row_to_dict(row) if row else None


def get_tasks_by_ids(task_ids: list[str]) -> dict[str, dict]:
    if not task_ids:
        return {}
    placeholders = ",".join("?" for _ in task_ids)
    rows = db.fetch_all(
        f"SELECT * FROM download_tasks WHERE task_id IN ({placeholders})",
        tuple(task_ids),
    )
    return {r["task_id"]: row_to_task_dict(_row_to_dict(r)) for r in rows}


def row_to_task_dict(row: dict) -> dict:
    return {
        "download_id": row["task_id"],
        "url": row["url"],
        "save_dir": row["save_dir"],
        "filename": row["filename"],
        "gid": "",
        "status": row["status"],
        "total_bytes": row["total_bytes"],
        "completed_bytes": row["completed_bytes"],
        "speed": row["speed"],
        "progress": row["progress"],
        "error": row["error"],
        "created_at": row["created_at"],
        "completed_at": row["completed_at"] or 0.0,
        "meta": row.get("meta") or {},
        "is_visible": bool(row.get("is_visible", True)),
        "retry": int(row.get("retry", 0)),
    }


def get_recent_tasks(limit: int = 100) -> list[dict]:
    rows = db.fetch_all(
        "SELECT * FROM download_tasks ORDER BY created_at DESC LIMIT ?",
        (limit,),
    )
    return [_row_to_dict(r) for r in rows]


def restore_tasks() -> list[dict]:
    now = time.time()
    db.execute("UPDATE download_tasks SET status = 'failed', error = ?, speed = 0, "
               "completed_at = ?, updated_at = ? WHERE status IN ('queued', 'active', 'paused')",
               ("models.err.dl_interrupted", now, now))
    return [
        _row_to_dict(row)
        for row in db.fetch_all(
            "SELECT * FROM download_tasks WHERE is_visible = 1 ORDER BY created_at"
        )
    ]


def get_tasks_by_resource(resource_key: str) -> list[dict]:
    rows = db.fetch_all(
        "SELECT * FROM download_tasks WHERE resource_key = ? "
        "ORDER BY created_at DESC",
        (resource_key,),
    )
    return [_row_to_dict(r) for r in rows]


def delete_task(task_id: str) -> None:
    db.execute("DELETE FROM download_tasks WHERE task_id = ?", (task_id,))


def hide_terminal_tasks() -> int:
    """将终态任务从界面队列隐藏，但保留数据库中的真实历史记录。"""
    now = time.time()
    cursor = db.execute(
        "UPDATE download_tasks SET is_visible = 0, updated_at = ? "
        "WHERE is_visible = 1 AND status IN ('complete', 'failed', 'cancelled')",
        (now,),
    )
    return cursor.rowcount


def _row_to_dict(row) -> dict:
    d = dict(row)
    for key in list(d.keys()):
        if key.endswith("_json"):
            try:
                d[key.removesuffix("_json")] = json.loads(d[key])
            except (json.JSONDecodeError, TypeError):
                d[key.removesuffix("_json")] = {}
            del d[key]
    if "is_visible" in d:
        d["is_visible"] = bool(d["is_visible"])
    if "retry" in d:
        d["retry"] = int(d["retry"] or 0)
    return d
