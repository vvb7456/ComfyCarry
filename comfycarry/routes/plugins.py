from functools import partial
import time

import requests
from flask import Blueprint, jsonify, request

from ..config import COMFYUI_URL
from ..utils import api_err

bp = Blueprint("plugins", __name__)


def _safe_upstream_code(code: int) -> int:
    """上游 status code → 安全的 Dashboard 响应码 (避免 401/403 被前端误判为 session 过期)"""
    if 200 <= code < 300:
        return code
    return 502


def _cm_get(path, params=None, timeout=30):
    try:
        r = requests.get(f"{COMFYUI_URL}{path}", params=params, timeout=timeout)
        return r
    except requests.exceptions.ConnectionError:
        return None
    except Exception:
        return None


def _cm_post(path, json_data=None, text_data=None, timeout=30):
    try:
        if text_data is not None:
            r = requests.post(f"{COMFYUI_URL}{path}", data=text_data,
                              headers={"Content-Type": "text/plain"}, timeout=timeout)
        else:
            r = requests.post(
                f"{COMFYUI_URL}{path}",
                json={} if json_data is None else json_data,
                timeout=timeout,
            )
        return r
    except requests.exceptions.ConnectionError:
        return None
    except Exception:
        return None


def _start_plugin_queue():
    r = _cm_post("/manager/queue/start")
    if r is None:
        return _err("no_comfyui", 502)
    if r.status_code not in (200, 201):
        return _err("action_failed", _safe_upstream_code(r.status_code), code=r.status_code)
    return None


def _ensure_manager_node_index():
    """Populate ComfyUI-Manager's in-memory active_nodes from local cache before queue ops.

    On boot, Manager's startup task wipes active_nodes before awaiting a slow remote
    ComfyRegistry fetch (1-3 min); uninstall/update/disable/enable during that window
    silently skip unless reload('cache') has run.
    """
    _cm_get("/customnode/getlist", params={"mode": "cache"}, timeout=15)


# 响应文案 —— 一律 key + params, 由前端翻译 (i18n/locales/*/plugins.json)
#
# /api/plugins/* 的唯一消费方是面板前端, 错误回传 error_key + error_params,
# 前端按 plugins.err.<key> 翻译; 未接 i18n 的端点继续回传 error 原文,
# apiErrorText() 对两种后端都安全。成功响应只回传 ok, 前端不消费成功文案。
_err = partial(api_err, "plugins")


def _ok(**extra):
    body = {"ok": True}
    body.update(extra)
    return jsonify(body)


@bp.route("/api/plugins/installed")
def api_plugins_installed():
    r = _cm_get("/customnode/installed", params={"mode": "default"})
    if r is None:
        return _err("no_comfyui", 502)
    if r.status_code != 200:
        return _err("upstream_error", _safe_upstream_code(r.status_code), code=r.status_code)
    try:
        return jsonify(r.json())
    except Exception:
        return _err("parse_failed", 500)


@bp.route("/api/plugins/available")
def api_plugins_available():
    r = _cm_get("/customnode/getlist",
                params={"mode": "remote", "skip_update": "true"}, timeout=60)
    if r is None:
        return _err("no_comfyui", 502)
    if r.status_code != 200:
        return _err("upstream_error", _safe_upstream_code(r.status_code), code=r.status_code)
    try:
        return jsonify(r.json())
    except Exception:
        return _err("parse_failed", 500)


@bp.route("/api/plugins/versions/<path:node_name>")
def api_plugins_versions(node_name):
    r = _cm_get(f"/customnode/versions/{node_name}")
    if r is None:
        return _err("no_comfyui", 502)
    if r.status_code != 200:
        return _err("upstream_error", _safe_upstream_code(r.status_code), code=r.status_code)
    try:
        return jsonify(r.json())
    except Exception:
        return _err("parse_failed", 500)


@bp.route("/api/plugins/fetch-updates")
def api_plugins_fetch_updates():
    r = _cm_get("/customnode/fetch_updates",
                params={"mode": "remote"}, timeout=120)
    if r is None:
        return _err("no_comfyui", 502)
    if r.status_code >= 400:
        return _err("upstream_error", _safe_upstream_code(r.status_code), code=r.status_code)
    return jsonify({"has_updates": r.status_code == 201,
                    "status_code": r.status_code})


@bp.route("/api/plugins/pending-restart")
def api_plugins_pending_restart():
    """待重启变更集: diff ComfyUI 启动快照与当前磁盘状态。

    Manager 的 /customnode/installed?mode=imported 返回 manager_server 模块加载时
    (= ComfyUI 进程启动时) 的磁盘快照; mode=default 是实时磁盘扫描。两者之差即
    "自启动以来发生过的插件变更" (装/卸/更新/停用, 含面板外手工改动), 重启后
    快照重拍, 差集自动归零 —— 这是"是否需要重启"的唯一事实来源, 不依赖任何
    前端内存态或事件流。
    """
    r_now = _cm_get("/customnode/installed", params={"mode": "default"})
    r_snap = _cm_get("/customnode/installed", params={"mode": "imported"})
    if r_now is None or r_snap is None:
        return _err("no_comfyui", 502)
    if r_now.status_code != 200 or r_snap.status_code != 200:
        code = r_now.status_code if r_now.status_code != 200 else r_snap.status_code
        return _err("upstream_error", _safe_upstream_code(code), code=code)
    try:
        now = r_now.json()
        snap = r_snap.json()
    except Exception:
        return _err("parse_failed", 500)
    if not isinstance(now, dict) or not isinstance(snap, dict):
        return _err("parse_failed", 500)

    packs = []
    for pid in sorted(set(now) | set(snap)):
        cur, old = now.get(pid), snap.get(pid)
        if cur and not old:
            change = "added"
        elif old and not cur:
            change = "removed"
        elif (cur.get("ver"), cur.get("enabled")) != (old.get("ver"), old.get("enabled")):
            change = "changed"
        else:
            continue
        entry = {"id": pid, "change": change}
        # cnr_id/aux_id 供前端映射显示名 (卸载条目只在快照里有)
        for k in ("cnr_id", "aux_id"):
            v = (cur or {}).get(k) or (old or {}).get(k)
            if v:
                entry[k] = v
        packs.append(entry)

    return jsonify({"needs_restart": bool(packs), "packs": packs})


@bp.route("/api/plugins/install", methods=["POST"])
def api_plugins_install():
    """安装插件。

    前端需传入 version 字段 (来自 CM getlist):
    - version != "unknown" → CM 走 CNR 路径 (zip 下载, 安全)
    - version == "unknown" → CM 走 Git Clone 路径 (需要 files 字段)

    ui_id 由前端生成传入 (uuid), Manager 队列事件的 target 即该值,
    用于把 cm-queue-status 事件映射回具体插件行。
    """
    data = request.get_json(force=True) or {}
    plugin_id = data.get("id", "").strip()
    if not plugin_id:
        return _err("missing_id", 400)
    version = data.get("version", "unknown")
    payload = {
        "id": plugin_id,
        "version": version,
        "selected_version": data.get("selected_version", "latest"),
        "channel": "default",
        "mode": "remote",
        "ui_id": data.get("ui_id") or f"dash-{int(time.time())}",
        "skip_post_install": False,
    }
    if data.get("repository"):
        payload["repository"] = data["repository"]
    # Git Clone 路径必须有 files; CNR 路径不需要但带上无害
    if data.get("files"):
        payload["files"] = data["files"]
    elif version == "unknown":
        return _err("unknown_needs_files", 400)
    _ensure_manager_node_index()
    r = _cm_post("/manager/queue/install", json_data=payload)
    if r is None:
        return _err("no_comfyui", 502)
    if r.status_code not in (200, 201):
        detail = (r.text or "").strip()[:300]
        return _err(
            "install_failed",
            _safe_upstream_code(r.status_code),
            _extra={"detail": detail} if detail else None,
            code=r.status_code,
        )
    start_err = _start_plugin_queue()
    if start_err is not None:
        return start_err
    from ..services.cloud_backup import record_plugin_repo
    record_plugin_repo(plugin_id=plugin_id, repo_url=data.get("repository", ""), files=data.get("files"))
    return _ok()


@bp.route("/api/plugins/uninstall", methods=["POST"])
def api_plugins_uninstall():
    data = request.get_json(force=True) or {}
    plugin_id = data.get("id", "").strip()
    if not plugin_id:
        return _err("missing_id", 400)
    payload = {
        "id": plugin_id,
        "version": data.get("version", "unknown"),
        "ui_id": data.get("ui_id") or f"dash-{int(time.time())}",
    }
    if data.get("files"):
        payload["files"] = data["files"]
    _ensure_manager_node_index()
    r = _cm_post("/manager/queue/uninstall", json_data=payload)
    if r is None:
        return _err("no_comfyui", 502)
    if r.status_code not in (200, 201):
        return _err("uninstall_failed", _safe_upstream_code(r.status_code), code=r.status_code)
    start_err = _start_plugin_queue()
    if start_err is not None:
        return start_err
    from ..services.cloud_backup import remove_plugin_record
    remove_plugin_record(plugin_id=plugin_id, files=data.get("files"))
    return _ok()


@bp.route("/api/plugins/update", methods=["POST"])
def api_plugins_update():
    data = request.get_json(force=True) or {}
    plugin_id = data.get("id", "").strip()
    if not plugin_id:
        return _err("missing_id", 400)
    version = data.get("version", "unknown")
    payload = {
        "id": plugin_id,
        "version": version,
        "ui_id": data.get("ui_id") or f"dash-{int(time.time())}",
    }
    # Manager 的 update 处理器在 version=="unknown" 时同样依赖 files[0] 推导目录名
    if data.get("files"):
        payload["files"] = data["files"]
    elif version == "unknown":
        return _err("unknown_needs_files", 400)
    _ensure_manager_node_index()
    r = _cm_post("/manager/queue/update", json_data=payload)
    if r is None:
        return _err("no_comfyui", 502)
    if r.status_code not in (200, 201):
        return _err("update_failed", _safe_upstream_code(r.status_code), code=r.status_code)
    start_err = _start_plugin_queue()
    if start_err is not None:
        return start_err
    return _ok()


@bp.route("/api/plugins/disable", methods=["POST"])
def api_plugins_disable():
    data = request.get_json(force=True) or {}
    plugin_id = data.get("id", "").strip()
    if not plugin_id:
        return _err("missing_id", 400)
    version = data.get("version", "unknown")
    payload = {
        "id": plugin_id,
        "version": version,
        "ui_id": data.get("ui_id") or f"dash-{int(time.time())}",
    }
    # Manager 的 disable 处理器在 version==unknown 时用 files[0] 推导目录名,
    # 缺 files 会 KeyError 500 (与 uninstall 同款问题)
    if data.get("files"):
        payload["files"] = data["files"]
    elif version == "unknown":
        return _err("unknown_needs_files", 400)
    _ensure_manager_node_index()
    r = _cm_post("/manager/queue/disable", json_data=payload)
    if r is None:
        return _err("no_comfyui", 502)
    if r.status_code not in (200, 201):
        return _err("action_failed", _safe_upstream_code(r.status_code), code=r.status_code)
    start_err = _start_plugin_queue()
    if start_err is not None:
        return start_err
    return _ok()


@bp.route("/api/plugins/enable", methods=["POST"])
def api_plugins_enable():
    """启用插件。

    Manager 没有 enable 端点。官方 UI 的实现是走 install + skip_post_install:true:
    install 处理器检测到包在 inactive 列表时同步执行 unified_enable 并直接返回,
    不触发真正的安装流程。
    """
    data = request.get_json(force=True) or {}
    plugin_id = data.get("id", "").strip()
    if not plugin_id:
        return _err("missing_id", 400)
    version = data.get("version", "unknown")
    default_selected = "unknown" if version == "unknown" else ("nightly" if version == "nightly" else "latest")
    payload = {
        "id": plugin_id,
        "version": version,
        "selected_version": data.get("selected_version") or default_selected,
        "channel": "default",
        "mode": "remote",
        "ui_id": data.get("ui_id") or f"dash-{int(time.time())}",
        "skip_post_install": True,
    }
    if data.get("repository"):
        payload["repository"] = data["repository"]
    if data.get("files"):
        payload["files"] = data["files"]
    elif version == "unknown":
        return _err("unknown_needs_files", 400)
    _ensure_manager_node_index()
    r = _cm_post("/manager/queue/install", json_data=payload)
    if r is None:
        return _err("no_comfyui", 502)
    if r.status_code not in (200, 201):
        return _err("action_failed", _safe_upstream_code(r.status_code), code=r.status_code)
    start_err = _start_plugin_queue()
    if start_err is not None:
        return start_err
    return _ok()


@bp.route("/api/plugins/install-git", methods=["POST"])
def api_plugins_install_git():
    """通过 Git URL 安装插件。

    使用 queue/install 的 unknown 路径 (而非 /customnode/install/git_url,
    后者在默认安全级别 normal 下会 403)。
    """
    data = request.get_json(force=True) or {}
    url = data.get("url", "").strip()
    if not url:
        return _err("url_required", 400)
    payload = {
        "id": "",
        "version": "unknown",
        "selected_version": "unknown",
        "channel": "default",
        "mode": "remote",
        "files": [url],
        "ui_id": data.get("ui_id") or f"dash-{int(time.time())}",
        "skip_post_install": False,
    }
    r = _cm_post("/manager/queue/install", json_data=payload, timeout=30)
    if r is None:
        return _err("no_comfyui", 502)
    if r.status_code not in (200, 201):
        detail = (r.text or "").strip()[:300]
        return _err(
            "install_failed",
            _safe_upstream_code(r.status_code),
            _extra={"detail": detail} if detail else None,
            code=r.status_code,
        )
    start_err = _start_plugin_queue()
    if start_err is not None:
        return start_err
    from ..services.cloud_backup import record_plugin_repo
    record_plugin_repo(repo_url=url, files=[url])
    return _ok()


@bp.route("/api/plugins/queue-status")
def api_plugins_queue_status():
    r = _cm_get("/manager/queue/status")
    if r is None:
        return _err("no_comfyui", 502)
    try:
        return jsonify(r.json())
    except Exception:
        return jsonify({"total_count": 0, "done_count": 0,
                        "in_progress_count": 0, "is_processing": False})


@bp.route("/api/plugins/manager-version")
def api_plugins_manager_version():
    r = _cm_get("/manager/version")
    if r is None:
        return _err("no_comfyui", 502)
    if r.status_code >= 400:
        return _err("upstream_error", _safe_upstream_code(r.status_code), code=r.status_code)
    return jsonify({"version": r.text.strip()})
