import json
import logging
import time

from ..db import db

log = logging.getLogger(__name__)


def list_favorites() -> list[dict]:
    rows = db.fetch_all(
        "SELECT * FROM civitai_favorites ORDER BY created_at DESC"
    )
    return [_row_to_dict(r) for r in rows]


def upsert_favorite(fav: dict) -> str:
    """created_at 保留首次值 (存在时不覆盖)，并返回最终生效的 fav_key。

    fav 必填字段: model_id。可选: version_id, name, model_type, image_url,
    version_name, base_model, all_versions (list[dict])。
    若 fav_key 缺失则按 model_id / version_id 计算。
    """
    fav_key = _compute_fav_key(fav)
    fav["fav_key"] = fav_key
    av = fav.get("all_versions")
    if not isinstance(av, list):
        av = []
    all_versions_json = json.dumps(av, ensure_ascii=False)
    now = time.time()
    db.execute(
        """INSERT INTO civitai_favorites
               (fav_key, model_id, version_id, name, model_type,
                image_url, version_name, base_model, all_versions_json,
                created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(fav_key) DO UPDATE SET
                model_id            = excluded.model_id,
                version_id          = excluded.version_id,
                name                = excluded.name,
                model_type          = excluded.model_type,
                image_url           = excluded.image_url,
                version_name        = excluded.version_name,
                base_model          = excluded.base_model,
                all_versions_json   = excluded.all_versions_json,
                created_at          = civitai_favorites.created_at
        """,
        (fav_key,
         str(fav.get("model_id", "")),
         str(fav.get("version_id", "") or ""),
         str(fav.get("name", "") or ""),
         str(fav.get("model_type", "") or ""),
         str(fav.get("image_url", "") or ""),
         str(fav.get("version_name", "") or ""),
         str(fav.get("base_model", "") or ""),
         all_versions_json,
         now),
    )
    return fav_key


def remove_favorite(fav_key: str) -> bool:
    cursor = db.execute(
        "DELETE FROM civitai_favorites WHERE fav_key = ?",
        (fav_key,),
    )
    return cursor.rowcount > 0


def remove_by_model(model_id: str) -> int:
    """删除某 model 的全部收藏 (前端 toggleCart 按 model 整体移除语义), 返回删除数。"""
    cursor = db.execute(
        "DELETE FROM civitai_favorites WHERE model_id = ?",
        (str(model_id),),
    )
    return cursor.rowcount


def clear_favorites() -> int:
    cursor = db.execute("DELETE FROM civitai_favorites")
    return cursor.rowcount


def replace_favorites(favs: list[dict]) -> int:
    """整体覆盖收藏 (导入语义即覆盖), 保留 created_at, 返回写入条数。"""
    db.execute("DELETE FROM civitai_favorites")
    count = 0
    for fav in favs:
        if not isinstance(fav, dict):
            continue
        try:
            fav_key = _compute_fav_key(fav)
            if not str(fav.get("model_id", "")):
                continue
            av = fav.get("all_versions")
            if not isinstance(av, list):
                av = []
            created_at = fav.get("created_at")
            try:
                created_at = float(created_at)
            except (TypeError, ValueError):
                created_at = time.time()
            db.execute(
                """INSERT INTO civitai_favorites
                       (fav_key, model_id, version_id, name, model_type,
                        image_url, version_name, base_model, all_versions_json,
                        created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (fav_key,
                 str(fav.get("model_id", "")),
                 str(fav.get("version_id", "") or ""),
                 str(fav.get("name", "") or ""),
                 str(fav.get("model_type", "") or ""),
                 str(fav.get("image_url", "") or ""),
                 str(fav.get("version_name", "") or ""),
                 str(fav.get("base_model", "") or ""),
                 json.dumps(av, ensure_ascii=False),
                 created_at),
            )
            count += 1
        except Exception as e:
            log.warning("[favorites] replace_favorites 跳过条目: %s", e)
    return count


def bulk_upsert(favs: list[dict]) -> int:
    """批量 upsert, 供前端 localStorage 迁移一次性导入, 返回处理条数。"""
    count = 0
    for fav in favs:
        try:
            upsert_favorite(fav)
            count += 1
        except Exception as e:
            log.warning("[favorites] bulk_upsert 跳过条目: %s", e)
    return count


def _compute_fav_key(fav: dict) -> str:
    """计算 fav_key — "modelId" 或 "modelId:versionId" (同前端 cartKey)。"""
    key = fav.get("fav_key")
    if key:
        return str(key)
    model_id = str(fav.get("model_id", ""))
    version_id = fav.get("version_id", "")
    if version_id:
        return f"{model_id}:{version_id}"
    return model_id


def _row_to_dict(row) -> dict:
    d = dict(row)
    raw = d.pop("all_versions_json", "[]")
    try:
        d["all_versions"] = json.loads(raw)
    except (json.JSONDecodeError, TypeError):
        d["all_versions"] = []
    return d
