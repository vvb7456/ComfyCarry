"""托管实例的启动入口就绪检查与 Wizard 完成状态。"""

import os
import re
import uuid

from flask import Blueprint, jsonify

from .. import config

bp = Blueprint("provisioning", __name__)

_INSTANCE_ID_ENV = "PROVISIONING_INSTANCE_ID"


def _instance_id() -> str | None:
    raw = (os.environ.get(_INSTANCE_ID_ENV) or "").strip()
    if not raw:
        return None
    try:
        return str(uuid.UUID(raw))
    except ValueError:
        return None


def _reporting_env_complete() -> bool:
    return all(
        (os.environ.get(name) or "").strip()
        for name in ("MANAGED_BACKUP_TOKEN", "MANAGEMENT_API_URL")
    )


def _identity_valid() -> bool:
    return _instance_id() is not None


def _template_usable(name: str) -> bool:
    """实际下发的模板存在且其声明的全部 /assets 引用文件真实存在。

    dist 模板经 Vite 哈希文件名引用 (frontend.py 按文件名直接下发), 任一
    缺失即入口 JS/CSS 无法加载, "启动 UI 可用"不成立。
    """
    from ..routes.frontend import DIST_DIR

    dist = DIST_DIR
    template = dist / name
    if not template.is_file():
        return False
    try:
        html = template.read_text(encoding="utf-8")
    except OSError:
        return False
    refs = re.findall(r'(?:src|href)="(/assets/[^"?]+)"', html)
    if not refs:
        return False
    return all((dist / ref.lstrip("/")).is_file() for ref in refs)


def _entry_ui_usable(setup_complete: bool | None = None) -> bool:
    """启动 UI 可交付 = 当前阶段对应的入口模板及声明的静态资源完整可读。

    部署前下发 wizard.html (向导入口), 部署后下发 index.html (主面板) ——
    wizard_available 的产品含义是"可交付启动 UI 可用"而非"必须仍处于向导"
    (主控场景 D-07: 客户未完成向导不得撤销交付)。
    不在此调用 frontend.index(), 避免就绪探针触发首页元数据注入的外部查询
    (版本 / git / 显卡探测等)。
    """
    if setup_complete is None:
        setup_complete = bool(config._is_setup_complete())
    template = "wizard.html" if not setup_complete else "index.html"
    return _template_usable(template)


def _default_ready_dependency(setup_complete: bool | None = None) -> dict:
    wizard_available = _entry_ui_usable(setup_complete)
    return {
        "ready": _reporting_env_complete() and _identity_valid() and wizard_available,
        "wizard_available": wizard_available,
    }


_ready_dependency = _default_ready_dependency


def set_ready_dependency(fn) -> None:
    """注入就绪依赖: fn() -> {"ready": bool, "wizard_available": bool}。

    测试接点 (protocol-v1 client_targets.readiness_dependency_seam);
    生产路径用默认实现。
    """
    global _ready_dependency
    _ready_dependency = fn


def clear_ready_dependency() -> None:
    global _ready_dependency
    _ready_dependency = _default_ready_dependency


@bp.route("/api/provisioning/readiness", methods=["GET"])
def readiness():
    setup_complete = bool(config._is_setup_complete())
    if _ready_dependency is _default_ready_dependency:
        state = _default_ready_dependency(setup_complete)
    else:
        state = _ready_dependency() or {}
    ready = bool(state.get("ready"))
    wizard_available = bool(state.get("wizard_available"))
    if ready and not wizard_available:
        # 就绪以入口 UI 可用为前提, 不输出依赖注入未保证的自洽组合
        ready = False
    body = {
        "ready": ready,
        "wizard_available": wizard_available,
        "setup_complete": setup_complete,
        "instance_id": _instance_id(),
    }
    return jsonify(body), (200 if ready else 503)
