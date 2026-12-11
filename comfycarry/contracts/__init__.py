"""三端共享静态 JSON 契约加载入口（Python 后端 / Node Agent / 前端共用）。"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

_CONTRACTS_DIR = Path(__file__).resolve().parent


def load_contract(filename: str) -> dict[str, Any]:
    return json.loads((_CONTRACTS_DIR / filename).read_text(encoding="utf-8"))
