"""
创建并配置 Flask app, 注册所有 Blueprint。
"""

import json
import os
import shlex
import subprocess
import sys

from datetime import timedelta

from flask import Flask
from flask_cors import CORS

from . import config as cfg
from .config import (
    CONFIG_FILE, MANAGER_PORT,
    _load_session_secret, _get_config,
)
from .utils import _get_api_key
from .auth import auth_bp, register_auth_middleware, DebugSessionInterface

# Route Blueprints
from .routes import system, tunnel, models, comfyui, plugins, settings, sync, setup, frontend, jupyter, ssh
from .routes import generate, downloads, agent, files, prompt_library, update, favorites, provisioning
from .routes.ssh import restore_ssh_config
from .routes import companion

# Services
from .services.comfyui_bridge import get_bridge
from .services.deploy_engine import _detect_python
from .services.download_engine import shutdown_engine
from .services.sync_engine import (
    _load_sync_rules, start_sync_worker, set_app_logger,
)
from .services import system_monitor


def create_app():
    """Flask app factory"""
    app = Flask(__name__, static_folder=None)
    CORS(app)

    secret = _load_session_secret()
    app.secret_key = secret
    app.session_interface = DebugSessionInterface()
    app.config["SESSION_COOKIE_HTTPONLY"] = True
    app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
    app.config["SESSION_COOKIE_NAME"] = f"cc_{secret[:8]}"
    app.config["PERMANENT_SESSION_LIFETIME"] = timedelta(days=7)

    app.register_blueprint(auth_bp)
    app.register_blueprint(system.bp)
    app.register_blueprint(tunnel.bp)
    app.register_blueprint(models.bp)
    app.register_blueprint(comfyui.bp)
    app.register_blueprint(plugins.bp)
    app.register_blueprint(settings.bp)
    app.register_blueprint(sync.bp)
    app.register_blueprint(companion.bp)
    app.register_blueprint(setup.bp)
    app.register_blueprint(jupyter.bp)
    app.register_blueprint(ssh.bp)
    app.register_blueprint(generate.bp)
    app.register_blueprint(downloads.bp)
    app.register_blueprint(favorites.bp)
    app.register_blueprint(agent.bp)
    app.register_blueprint(files.bp)
    app.register_blueprint(prompt_library.bp)
    app.register_blueprint(update.bp)
    app.register_blueprint(provisioning.bp)
    app.register_blueprint(frontend.bp)

    register_auth_middleware(app)

    set_app_logger(app.logger)

    # 在 Flask 路由/鉴权之前拦截 /api/companion/dav/*, 流式转发到本机
    # rclone serve webdav (127.0.0.1:8688, --baseurl /dav)。
    from .services.dav_proxy import DavProxyMiddleware
    from .config import COMPANION_DAV_PORT
    app.wsgi_app = DavProxyMiddleware(app.wsgi_app, COMPANION_DAV_PORT)

    return app


def _restore_comfyui(log):
    """容器重启后自动恢复 ComfyUI 进程.

    条件: setup 已完成 + ComfyUI 目录存在 + comfy 进程未运行
    """
    setup_state_file = cfg.SETUP_STATE_FILE
    try:
        with open(setup_state_file) as f:
            state = json.load(f)
        if not state.get("deploy_completed"):
            return
    except (FileNotFoundError, json.JSONDecodeError):
        return

    comfy_dir = cfg.COMFYUI_DIR
    if not os.path.isdir(comfy_dir):
        return

    try:
        from .utils import get_pm2_procs
        if any(p.get("name") == "comfy" for p in get_pm2_procs(refresh=True)):
            return
    except Exception:
        pass

    # 获取保存的启动参数 (老实例存的参数里没有 --preview-method, 补上, 否则
    # ComfyUI 按默认的 NoPreviews 起, 生成过程没有任何实时预览)
    from .services.comfyui_params import ensure_preview_method
    saved_args = ensure_preview_method(_get_config("comfyui_args", ""))

    py = _detect_python()
    try:
        # 清掉 pm2 注入的日志路径环境变量, 否则覆盖 --log (见 log_service.clean_pm2_env)
        from .services.log_service import clean_pm2_env
        env = clean_pm2_env()
        cmd = (
            f'cd {shlex.quote(comfy_dir)} && pm2 start {py} --name comfy '
            f'--interpreter none --log {shlex.quote(str(cfg.WORKSPACE_ROOT / "comfy.log"))} --merge-logs --time '
            f'--restart-delay 3000 --max-restarts 10 '
            f'-- main.py {saved_args}'
        )
        subprocess.run(cmd, shell=True, timeout=30, env=env)
        subprocess.run("pm2 save 2>/dev/null || true", shell=True, timeout=5, env=env)
        log.info(f"ComfyUI 已自动恢复 (args: {saved_args})")
    except Exception as e:
        log.warning(f"ComfyUI 自动恢复失败: {e}")


def main():
    """入口函数 — 启动 Flask 应用"""
    import atexit
    app = create_app()

    # 隧道切换不跨后端重启: 启动时清为 idle 并清理中断遗留的进程
    try:
        from .services.tunnel_switch import reset_on_startup
        reset_on_startup()
    except Exception as e:
        app.logger.warning(f"[tunnel] 清理切换状态失败: {e}")

    # 初始化当前数据库结构
    from .db import db
    db.initialize()

    # 当前实例的模型文件与 SQLite 索引在已完成初始化向导的启动阶段异步完成校对
    # (避免 Google Drive FUSE 等慢速挂载在启动时阻塞端口监听, 且避免向导未完成时
    # 在尚未配置 CivitAI Token 的情况下提前扫描/触发自动补全); 运行期由下载、
    # enrich 和删除事件直接维护。
    if cfg._is_setup_complete():
        from .services.model_meta_store import reconcile_model_index_async
        reconcile_model_index_async(
            name="startup-model-reconcile",
            on_done=lambda res: app.logger.info("[models] 启动校对完成: %s", res),
            on_error=lambda err: app.logger.warning("[models] 启动校对失败: %s", err),
        )

    from .services.download_engine import get_engine
    get_engine().hydrate_from_db()

    # 启动对账: 进程重启后把上次残留的 queued/running 本地任务置为 interrupted,
    # 否则会留下永远排队中的脏记录 (且 finished_at 为 NULL, 清理也删不掉)
    try:
        from .services import sync_store as _sync_store
        orphaned = _sync_store.reconcile_orphan_jobs()
        if orphaned:
            app.logger.info(f"[sync] 启动对账: 中断残留任务 {orphaned} 条")
    except Exception as e:
        app.logger.warning(f"[sync] 启动对账失败: {e}")

    # 清理超龄 sync job 记录 (默认保留 7 天) —— 不清的话 sync_jobs /
    # sync_job_events 只增不减
    try:
        from .services import sync_store as _sync_store
        removed = _sync_store.delete_old_jobs()
        if removed:
            app.logger.info(f"[sync] 清理超龄 job 记录 {removed} 条")
    except Exception as e:
        app.logger.warning(f"[sync] 清理超龄 job 失败: {e}")

    # 注册引擎清理
    atexit.register(shutdown_engine)

    port = int(sys.argv[1]) if len(sys.argv) > 1 else MANAGER_PORT

    civitai_token = os.environ.get("CIVITAI_TOKEN", "")
    if civitai_token and not _get_api_key():
        CONFIG_FILE.write_text(json.dumps({"api_key": civitai_token}))
        print(f"  已从环境变量 CIVITAI_TOKEN 导入 API Key")

    # 启动系统指标采集守护线程 (pynvml + psutil, 2s 间隔)
    system_monitor.start()

    from .services.cloud_backup import start_auto_sync_worker
    start_auto_sync_worker()

    get_bridge()

    restore_ssh_config()

    _restore_comfyui(app.logger)

    for sub in ("openpose", "canny", "depth"):
        os.makedirs(os.path.join(cfg.COMFYUI_DIR, "input", sub), exist_ok=True)

    # 恢复公共 Tunnel (如果之前是公共模式)
    # 注意: 首次注册由 bootstrap.sh 完成, Dashboard 只负责 restore
    # 长时间停机后隧道可能已被后端清理回收, restore 内部会自动重新注册
    tunnel_mode = cfg.get_config("tunnel_mode")
    from .services.managed_tunnel import is_managed, ensure_connected
    if is_managed():
        try:
            ensure_connected()
        except Exception as exc:
            app.logger.warning("托管入口连接恢复失败: %s", type(exc).__name__)
    elif tunnel_mode == "public":
        try:
            from .services.public_tunnel import PublicTunnelClient
            client = PublicTunnelClient()
            result = client.restore()
            if result.get("ok"):
                if result.get("recovered"):
                    print(f"  公共 Tunnel 已被后端回收, 自动重新注册成功: "
                          f"{result.get('random_id', '?')}")
                else:
                    print(f"  公共 Tunnel 已恢复: {result.get('random_id', '?')}")
            else:
                # 启动日志走控制台, 不经前端翻译 —— 这里打 key 本身就够定位
                print(f"  公共 Tunnel 恢复失败: "
                      f"{result.get('error_key') or result.get('error', '未知')}")
        except Exception as e:
            print(f"  公共 Tunnel 恢复失败: {e}")

    # 启动 watch worker
    if not cfg.is_colab_runtime():
        rules = _load_sync_rules()
        watch_rules = [r for r in rules
                       if r.get("trigger") == "watch" and r.get("enabled", True)]
        if watch_rules:
            start_sync_worker()
            print(f"  Sync Worker 已启动 ({len(watch_rules)} 条监控规则)")

    # 启动 Companion WebDAV serve (rclone serve webdav, 经 Flask 反代 /api/companion/dav 暴露)
    try:
        from .services import companion_serve
        from .config import COMPANION_DAV_PORT as _dav_port
        if companion_serve.start():
            print(f"  Companion WebDAV serve 已启动 (:{_dav_port}/dav, 反代 /api/companion/dav)")
    except Exception as e:
        print(f"  Companion WebDAV serve 启动失败: {e}")

    # 启动内置 AI 助手 Node Agent 子进程 (仅监听 127.0.0.1 内部端口, 经 /api/agent/* 代理)
    try:
        from .services import agent_serve
        if agent_serve.start(flask_port=port):
            st = agent_serve.status()
            print(f"  内置 AI 助手 Agent 已启动 (127.0.0.1:{st['port']}, 代理 /api/agent/*)")
        else:
            st = agent_serve.status()
            print(f"  内置 AI 助手 Agent 未启动 ({st.get('reason', 'unknown')})")
    except Exception as e:
        print(f"  内置 AI 助手 Agent 启动失败: {e}")

    print(f"\n{'='*50}")
    print(f"  ComfyCarry v2.4 (Modular)")
    print(f"  访问地址: http://localhost:{port}")
    print(f"  ComfyUI:  {cfg.COMFYUI_DIR}")
    print(f"{'='*50}\n")

    try:
        app.run(host="0.0.0.0", port=port, debug=False, threaded=True)
    finally:
        try:
            from .services import agent_serve as _agent_serve
            _agent_serve.stop()
        except Exception:
            pass


if __name__ == "__main__":
    main()
