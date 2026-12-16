import json
import os
import platform
import selectors
import shlex
import shutil
import subprocess
import tempfile
import threading
import time
from datetime import datetime
from pathlib import Path

from ..config import (
    COMFYUI_DIR, WORKSPACE_ROOT, CONFIG_FILE, DEFAULT_PLUGINS,
    SYNC_RULE_TEMPLATES,
    SYNC_RULE_DIRECTIONS, SYNC_RULE_METHODS, SYNC_RULE_TRIGGERS,
    REMOTE_ROOT_DIR_KEY, join_remote_path,
    _load_setup_state, _save_setup_state,
    _save_dashboard_password,
    _RCLONE_TOKEN_RE,
    resolve_workspace_path, normalize_file_path,
)
from .comfyui_params import DEFAULT_COMFYUI_ARGS
from .sync_engine import (
    _load_sync_rules, _save_sync_rules, _run_sync_rule,
    start_sync_worker,
)

DEPLOY_LOG_FILE = str(WORKSPACE_ROOT / "deploy.log")

_deploy_thread = None
_deploy_log_lines = []
_deploy_log_lock = threading.Lock()
_deploy_lock = threading.Lock()


def get_deploy_thread():
    return _deploy_thread


def get_deploy_log_slice(start):
    with _deploy_log_lock:
        return _deploy_log_lines[start:], len(_deploy_log_lines)


def _is_cf_tunnel_online() -> bool:
    from .cf_runtime import active_cf_name
    name = active_cf_name()
    try:
        from ..utils import get_pm2_procs
        for p in get_pm2_procs(refresh=True):
            if p.get("name") == name:
                return p.get("pm2_env", {}).get("status") == "online"
    except Exception:
        pass
    return False


def _detect_image_type():
    if Path("/opt/.comfycarry-prebuilt").exists():
        return "prebuilt"
    return "unsupported"


def _read_prebuilt_info():
    marker = Path("/opt/.comfycarry-prebuilt")
    if marker.exists():
        try:
            import json as _json
            return _json.loads(marker.read_text(encoding="utf-8"))
        except Exception:
            return {"version": "unknown"}
    return None


def _detect_python():
    """动态检测可用的 Python (优先 3.12, wheel 在 3.12 上编译验证)"""
    configured = os.environ.get("COMFYCARRY_PYTHON")
    if configured:
        return configured
    for cmd in ["python3.12", "python3", "python"]:
        if shutil.which(cmd):
            return cmd
    return "python3"


def _detect_gpu_info():
    info = {"name": "", "cuda_cap": "", "vram_gb": 0}
    py = _detect_python()
    try:
        # total_memory (torch >=2.9), 旧版本用 total_mem
        r = subprocess.run(
            f'{py} -c "import torch; d=torch.cuda.get_device_properties(0); '
            'mem=d.total_memory if hasattr(d,\'total_memory\') else d.total_mem; '
            'print(f\\"{d.name}|{d.major}.{d.minor}|{mem / 1073741824:.1f}\\")"',
            shell=True, capture_output=True, text=True, timeout=15
        )
        if r.returncode == 0 and "|" in r.stdout:
            parts = r.stdout.strip().split("|")
            info["name"] = parts[0]
            info["cuda_cap"] = parts[1]
            info["vram_gb"] = float(parts[2])
    except Exception:
        pass
    return info


def gpu_supports_sageattention(cuda_cap) -> bool:
    try:
        return float(cuda_cap) >= 8.0
    except (TypeError, ValueError):
        return False


def supports_attention_accelerators(cuda_cap):
    if not gpu_supports_sageattention(cuda_cap):
        return False
    prebuilt = _read_prebuilt_info()
    if isinstance(prebuilt, dict) and prebuilt.get("sa2") is False:
        return False
    return True


_SA2_PROBE_SCRIPT = (
    "import importlib.util, sys\n"
    "if importlib.util.find_spec('sageattention') is None:\n"
    "    sys.exit(2)\n"
    "import sageattention\n"
)


def check_sageattention_runtime(cuda_cap, python: str | None = None) -> tuple[bool, str, str]:
    """运行期实时判定是否可启用 SageAttention-2（不读预构建静态标记，不做缓存）。

    返回 (ok, reason_code, detail):
      - (True, "", "")
      - (False, "sa2_gpu_unsupported", detail)
      - (False, "sa2_not_installed", detail)
      - (False, "sa2_import_failed", detail)
    """
    if not gpu_supports_sageattention(cuda_cap):
        cap_text = str(cuda_cap or "").strip() or "unknown"
        return (
            False,
            "sa2_gpu_unsupported",
            f"SageAttention requires CUDA compute capability >= 8.0 (detected: {cap_text})",
        )
    py = python or _detect_python()
    try:
        r = subprocess.run(
            [py, "-c", _SA2_PROBE_SCRIPT],
            capture_output=True, text=True, timeout=15,
        )
    except (OSError, subprocess.TimeoutExpired) as e:
        return False, "sa2_import_failed", f"failed to probe sageattention: {e}"
    if r.returncode == 0:
        return True, "", ""
    if r.returncode == 2:
        return False, "sa2_not_installed", "sageattention is not installed in the ComfyUI Python environment"
    err_lines = [line.strip() for line in (r.stderr or "").splitlines() if line.strip()]
    err_tail = err_lines[-1] if err_lines else f"exit code {r.returncode}"
    return False, "sa2_import_failed", f"sageattention import failed: {err_tail}"


def _deploy_log(msg, level="info"):
    now_str = datetime.now().strftime("%H:%M:%S")
    entry = {"type": "log", "level": level, "msg": msg,
             "time": now_str}
    with _deploy_log_lock:
        _deploy_log_lines.append(entry)
        
    try:
        with open(DEPLOY_LOG_FILE, "a", encoding="utf-8") as f:
            f.write(f"[{now_str}] [{level.upper()}] {msg}\n")
    except Exception:
        pass


def _is_colab_runtime() -> bool:
    if os.environ.get("COMFYCARRY_RUNTIME") == "colab":
        return True
    prebuilt = _read_prebuilt_info()
    return isinstance(prebuilt, dict) and prebuilt.get("runtime") == "colab"


def _wants_sageattention(config) -> bool:
    if not isinstance(config, dict):
        return False
    imported = str(config.get("comfyui_args") or "").strip()
    if imported:
        try:
            return "--use-sage-attention" in shlex.split(imported)
        except ValueError:
            return "--use-sage-attention" in imported.split()
    return config.get("attention") == "sage"


def _read_total_mem_gb() -> float:
    try:
        for line in Path("/proc/meminfo").read_text(encoding="utf-8").splitlines():
            if line.startswith("MemTotal:"):
                kb = int(line.split()[1])
                return kb / (1024 * 1024)
    except Exception:
        pass
    return 0.0


def _parse_pos_int_env(name: str) -> int | None:
    raw = (os.environ.get(name) or "").strip()
    if not raw:
        return None
    try:
        val = int(raw)
        return val if val > 0 else None
    except ValueError:
        return None


def _compute_sa2_build_parallelism() -> tuple[int, int, int]:
    """按当前机器 CPU 核数与系统内存动态计算 SA2 源码编译并发度。

    Colab Ampere+ 实例最低为 L4 (12 vCPU / 53 GB RAM)，A100/H100 更高；
    按每个 nvcc 进程约占 3 GB 内存估算并发上限，既跑满高配实例又防止小内存 OOM。
    """
    cpu_count = max(1, os.cpu_count() or 2)
    mem_gb = _read_total_mem_gb()
    if mem_gb > 0:
        mem_cap = max(1, int(mem_gb // 3))
        default_jobs = max(1, min(cpu_count, mem_cap, 8))
    else:
        default_jobs = max(1, min(cpu_count, 4))
    max_jobs = _parse_pos_int_env("MAX_JOBS") or default_jobs
    default_nvcc = 4 if (mem_gb >= 32 and cpu_count >= 8) else 2
    nvcc_threads = _parse_pos_int_env("NVCC_THREADS") or default_nvcc
    ext_parallel = _parse_pos_int_env("EXT_PARALLEL") or min(2, max_jobs)
    return max_jobs, nvcc_threads, ext_parallel


_SA2_REPO_URL = "https://github.com/thu-ml/SageAttention.git"
_SA2_VERSION_TAG = "v2.2.0"


def _patch_sa2_source(src_dir: Path, nvcc_threads: int) -> None:
    setup_py = src_dir / "setup.py"
    if setup_py.is_file():
        text = setup_py.read_text(encoding="utf-8")
        text = text.replace('"--threads=8",', f'"--threads={nvcc_threads}",')
        if 'elif capability.startswith("10.0"):' not in text:
            text = text.replace(
                'elif capability.startswith("12.0"):',
                'elif capability.startswith("10.0"):\n            HAS_SM120 = True\n            num = "100"\n        elif capability.startswith("12.0"):',
            )
        setup_py.write_text(text, encoding="utf-8")
    core_py = src_dir / "sageattention" / "core.py"
    if core_py.is_file():
        text = core_py.read_text(encoding="utf-8")
        text = text.replace('elif arch == "sm120":', 'elif arch in ("sm100", "sm120", "sm121"):')
        core_py.write_text(text, encoding="utf-8")


def _build_sa2_from_source(py: str, cuda_cap: str) -> bool:
    arch_tag = f"sm{str(cuda_cap).replace('.', '')}"
    max_jobs, nvcc_threads, ext_parallel = _compute_sa2_build_parallelism()
    _deploy_log(
        f"从源码编译安装 SageAttention-2 ({_SA2_VERSION_TAG}, {arch_tag}, "
        f"MAX_JOBS={max_jobs}, NVCC_THREADS={nvcc_threads}, EXT_PARALLEL={ext_parallel})..."
    )
    tmp_dir = Path(tempfile.mkdtemp(prefix="sa2-build-"))
    src_dir = tmp_dir / "SageAttention"
    try:
        cloned = _deploy_exec(
            ["git", "clone", "--depth", "1", "--branch", _SA2_VERSION_TAG, _SA2_REPO_URL, str(src_dir)],
            timeout=180,
            label="git clone SageAttention",
        )
        if not cloned:
            _deploy_log("SageAttention-2 源码克隆失败", "error")
            return False

        _patch_sa2_source(src_dir, nvcc_threads)

        cuda_home = os.environ.get("CUDA_HOME") or "/usr/local/cuda"
        build_env = os.environ.copy()
        build_env["CUDA_HOME"] = cuda_home
        build_env["TORCH_CUDA_ARCH_LIST"] = str(cuda_cap)
        build_env["MAX_JOBS"] = str(max_jobs)
        build_env["NVCC_THREADS"] = str(nvcc_threads)
        build_env["EXT_PARALLEL"] = str(ext_parallel)
        stubs_dir = f"{cuda_home}/lib64/stubs"
        prev_lib = build_env.get("LIBRARY_PATH", "")
        build_env["LIBRARY_PATH"] = f"{stubs_dir}:{prev_lib}" if prev_lib else stubs_dir
        prev_path = build_env.get("PATH", "")
        cuda_bin = f"{cuda_home}/bin"
        if cuda_bin not in prev_path.split(":"):
            build_env["PATH"] = f"{cuda_bin}:{prev_path}" if prev_path else cuda_bin

        installed = _deploy_exec(
            [py, "-m", "pip", "install", str(src_dir), "--no-deps", "--no-build-isolation", "--no-cache-dir"],
            timeout=900,
            label=f"build SA2 ({arch_tag})",
            env=build_env,
        )
        if installed:
            _deploy_log(f"SageAttention-2 ({arch_tag}) 编译安装完成", "success")
        else:
            _deploy_log(f"SageAttention-2 ({arch_tag}) 编译安装失败", "error")
        return bool(installed)
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


def _install_sa2(py, cuda_cap, *, build_from_source: bool = False):
    if subprocess.run([py, "-c", "import sageattention"], capture_output=True).returncode == 0:
        _deploy_log("SageAttention-2 已安装，跳过安装", "success")
        return True

    wheel_map = {
        "8.0": "sm80", "8.6": "sm86", "8.9": "sm89",
        "9.0": "sm90", "10.0": "sm100", "12.0": "sm120", "12.1": "sm120",
    }
    wheel_suffix = wheel_map.get(cuda_cap)
    whl_src = None
    wheel_tag = ""
    if wheel_suffix:
        python_tag = subprocess.check_output(
            [py, "-c", "import sys; print(f'cp{sys.version_info.major}{sys.version_info.minor}')"],
            text=True,
        ).strip()
        wheel_tag = f"{python_tag}-{python_tag}-linux_{platform.machine()}"
        wheel_pattern = f"sageattention-*.{wheel_suffix}-{wheel_tag}.whl"
        whl_src = next(Path("/opt/wheels/sa2").glob(wheel_pattern), None)

    if whl_src is not None:
        _deploy_log(f"安装 SA2 ({wheel_suffix})...")
        installed = _deploy_exec(
            [py, "-m", "pip", "install", str(whl_src), "--no-deps", "--no-cache-dir"],
            label=f"pip install SA2-{wheel_suffix}",
        )
        if installed:
            _deploy_log(f"SageAttention-2 ({wheel_suffix}) 安装完成", "success")
        else:
            _deploy_log(f"SageAttention-2 ({wheel_suffix}) 安装失败", "error")
        return bool(installed)

    if build_from_source:
        return _build_sa2_from_source(py, cuda_cap)

    if not wheel_suffix:
        _deploy_log(f"未知 GPU 架构 {cuda_cap}, 跳过 SA2", "warn")
    else:
        _deploy_log(f"未找到匹配的 SA2 wheel: {wheel_tag}, {wheel_suffix}", "warn")
    return False


def _deploy_step(name):
    entry = {"type": "step", "name": name,
             "time": datetime.now().strftime("%H:%M:%S")}
    with _deploy_log_lock:
        _deploy_log_lines.append(entry)


def _deploy_exec(cmd, timeout=600, label="", env=None):
    """执行命令, 实时推送输出 (带真正的超时保护)。

    cmd 传 str 走 shell, 传 list 直接 execve —— 含用户输入的命令请传 list,
    shell 拼接下参数里的引号/分号会逃逸成命令注入。
    """
    if label:
        _deploy_log(f"$ {label}")
    proc = None
    try:
        proc = subprocess.Popen(
            cmd, shell=isinstance(cmd, str), stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT, text=True, bufsize=1, env=env,
        )
        deadline = time.time() + timeout
        sel = selectors.DefaultSelector()
        sel.register(proc.stdout, selectors.EVENT_READ)
        timed_out = False
        while True:
            remaining = deadline - time.time()
            if remaining <= 0:
                timed_out = True
                break
            events = sel.select(timeout=min(remaining, 2.0))
            if events:
                line = proc.stdout.readline()
                if not line:
                    break
                line = line.rstrip()
                if line:
                    _deploy_log(line, "output")
            if proc.poll() is not None:
                for line in proc.stdout:
                    line = line.rstrip()
                    if line:
                        _deploy_log(line, "output")
                break
        sel.close()
        if timed_out:
            _deploy_log(f"命令超时 ({timeout}s), 强制终止", "warn")
            proc.kill()
            proc.stdout.close()
            proc.wait(timeout=5)
            return False
        proc.wait(timeout=10)
        if proc.returncode != 0:
            _deploy_log(f"命令退出码: {proc.returncode}", "warn")
        return proc.returncode == 0
    except Exception as e:
        _deploy_log(f"执行失败: {e}", "error")
        if proc:
            try:
                proc.kill()
                proc.stdout.close()
                proc.wait(timeout=5)
            except Exception:
                pass
        return False


def _step_done(step_key):
    state = _load_setup_state()
    return step_key in state.get("deploy_steps_completed", [])


def _mark_step_done(step_key):
    state = _load_setup_state()
    completed = state.get("deploy_steps_completed", [])
    if step_key not in completed:
        completed.append(step_key)
    state["deploy_steps_completed"] = completed
    _save_setup_state(state)


def start_deploy(state_dict):
    global _deploy_thread
    with _deploy_lock:
        if _deploy_thread and _deploy_thread.is_alive():
            return False, "部署已在进行中"

        with _deploy_log_lock:
            _deploy_log_lines.clear()

        _deploy_thread = threading.Thread(
            target=_run_deploy, args=(dict(state_dict),), daemon=True
        )
        _deploy_thread.start()
    return True, "部署已启动"


def _run_deploy(config):
    from .. import config as cfg

    PY = _detect_python()
    _deploy_log(f"使用 Python: {PY}")

    try:
        try:
            with open(DEPLOY_LOG_FILE, "w", encoding="utf-8") as f:
                f.write(f"=== ComfyUI Deploy Process Started at {datetime.now().strftime('%Y-%m-%d %H:%M:%S')} ===\n")
        except Exception:
            pass

        _step_system_deps(config, PY)
        _step_tunnel(config)
        _step_rclone(config)
        _step_ssh(config)
        _step_check_pytorch(PY)
        _step_install_comfyui(PY)
        _step_accelerators(PY, config)
        _step_plugins(config, PY)
        _step_sync_assets(config)
        _step_start_services(config, cfg, PY)
        from .model_meta_store import reconcile_model_index_async
        reconcile_model_index_async(name="post-deploy-model-reconcile")

    except Exception as e:
        _deploy_log(f"部署失败: {e}", "error")
        import traceback
        _deploy_log(traceback.format_exc(), "error")
        try:
            state = _load_setup_state()
            state["deploy_error"] = str(e)
            # deploy_started 必须保持 True —— 它是失败会话可恢复的标记:
            # wizard_draft 懒恢复 / setup.state 的失败判定都依赖它;
            # 置 False 会让快照凭据在重试时被空草稿覆盖 (凭据丢失)
            _save_setup_state(state)
        except Exception:
            pass


def _step_system_deps(config, PY):
    PIP = f"{PY} -m pip"
    if _step_done("system_deps"):
        _deploy_step("install_deps_skip")
    else:
        _deploy_step("install_deps")
        _deploy_log("正在安装系统依赖包...")
        _deploy_exec(
            "apt-get update -qq && "
            "apt-get install -y --no-install-recommends "
            "git git-lfs aria2 jq curl ffmpeg libgl1 "
            "libglib2.0-0 libsm6 libxext6 build-essential",
            timeout=300, label="apt-get install"
        )
        if os.environ.get("COMFYCARRY_RUNTIME") != "colab":
            py_bin = shutil.which(PY) or ""
            if py_bin and not os.environ.get("VIRTUAL_ENV"):
                _deploy_exec(f'ln -sf "{py_bin}" /usr/local/bin/python && '
                             f'ln -sf "{py_bin}" /usr/bin/python || true')
            _deploy_exec(f'{PIP} install --upgrade pip setuptools packaging ninja -q',
                         label="pip upgrade")
        _mark_step_done("system_deps")


def _step_tunnel(config):
    import base64 as _b64
    tunnel_mode = config.get("tunnel_mode", "")
    cf_api_token = config.get("cf_api_token", "")
    cf_domain = config.get("cf_domain", "")

    if tunnel_mode == "public":
        _deploy_step("setup_public_tunnel")
        # 已由 bootstrap 或之前部署启用时跳过
        from comfycarry.config import get_config as _gc_rt
        if _gc_rt("tunnel_mode", "") == "public":
            _deploy_log("公共 Tunnel 已通过环境变量启用，跳过重复配置", "success")
            return
        try:
            from comfycarry.services.public_tunnel import PublicTunnelClient, PublicTunnelError
            from comfycarry.config import set_config as _sc
            # 保存自定义子域名 (register() 会读取)
            pub_subdomain = config.get("public_tunnel_subdomain", "")
            if pub_subdomain:
                _sc("public_tunnel_subdomain", pub_subdomain)
            client = PublicTunnelClient()
            result = client.register()
            from comfycarry.routes.tunnel import _invalidate_tunnel_cache
            _invalidate_tunnel_cache()
            _deploy_log(f"公共 Tunnel 已启用: {result.get('random_id', '?')}", "success")
            urls = result.get("urls", {})
            for name, url in urls.items():
                _deploy_log(f"  {name}: {url}")
        except PublicTunnelError as e:
            _deploy_log(f"公共 Tunnel 启用失败: {e}", "warn")
        except Exception as e:
            _deploy_log(f"公共 Tunnel 异常: {e}", "warn")
    elif cf_api_token and cf_domain:
        _deploy_step("setup_cf_tunnel")
        from comfycarry.services.tunnel_manager import TunnelManager, CFAPIError, get_effective_services
        from comfycarry.config import set_config as _sc, get_config as _gc

        cf_subdomain = config.get("cf_subdomain", "") or _gc("cf_subdomain", "")
        if not cf_subdomain:
            _deploy_log("自定义隧道需要子域名 (CF_SUBDOMAIN)，已跳过隧道配置", "error")
            return
        mgr = TunnelManager(cf_api_token, cf_domain, cf_subdomain)

        try:
            ok, info = mgr.validate_token()
            if not ok:
                _deploy_log(f"CF Token 问题: {info['message']}", "warn")
            else:
                _deploy_log(f"CF 账户: {info.get('account_name', '?')}")

                services = get_effective_services()

                result = mgr.ensure(services)
                _deploy_log(f"Tunnel 已就绪: {mgr.subdomain}.{cf_domain}", "success")
                for name, url in result["urls"].items():
                    _deploy_log(f"  {name}: {url}")

                _sc("cf_api_token", cf_api_token)
                _sc("cf_domain", cf_domain)
                _sc("cf_subdomain", mgr.subdomain)
                from comfycarry.routes.tunnel import _invalidate_tunnel_cache
                _invalidate_tunnel_cache()

                # 启动 cloudflared (如已在运行则跳过, 避免断开 SSE)
                if _is_cf_tunnel_online():
                    _deploy_log("cloudflared 已在运行，跳过重启 (ingress 已通过 API 更新)", "success")
                elif mgr.start_cloudflared(result["tunnel_token"]):
                    _deploy_log("cloudflared 已启动", "success")
                else:
                    _deploy_log("cloudflared 启动失败", "warn")

        except CFAPIError as e:
            _deploy_log(f"Tunnel 配置失败: {e}", "warn")
        except Exception as e:
            _deploy_log(f"Tunnel 异常: {e}", "warn")
    else:
        _deploy_step("setup_tunnel_skip")


def _step_rclone(config):
    """STEP 3: Rclone conf 落地 (仅导入链路: method='base64', conf 内容来自
    导入 JSON 配置 / 设置页导入; wizard 的凭据走 wizard_remotes, 见 _step_sync_assets)"""
    if _is_colab_runtime():
        return
    import base64 as _b64
    rclone_method = config.get("rclone_config_method", "skip")
    rclone_value = config.get("rclone_config_value", "")
    if rclone_method != "base64" or not rclone_value:
        return
    _deploy_step("setup_rclone")
    _deploy_exec("mkdir -p ~/.config/rclone")
    _deploy_log("从 Base64 解码 rclone.conf...")
    try:
        conf_text = _b64.b64decode(rclone_value).decode("utf-8")
        Path.home().joinpath(".config/rclone/rclone.conf").write_text(
            conf_text, encoding="utf-8"
        )
    except Exception as e:
        _deploy_log(f"Base64 解码失败: {e}", "error")
    _deploy_exec("chmod 600 ~/.config/rclone/rclone.conf")
    _deploy_exec("rclone listremotes", label="检测 remotes")


def _step_ssh(config):
    """STEP 3.5: SSH 配置 (密码跟随 + 公钥)"""
    ssh_pw_follow = bool(config.get("ssh_pw_follow", False))
    ssh_keys = config.get("ssh_keys", [])
    if not ssh_pw_follow and not ssh_keys:
        return
    _deploy_step("setup_ssh")
    from comfycarry.config import set_config as _sc2

    # 跟随开启: 复用 ssh 路由的应用逻辑 (chpasswd + 开密码认证 + 重启 sshd
    # + 落 ssh_pw_follow 标志)。注意面板密码在 _step_start_services 末尾才
    # 写入 cfg.DASHBOARD_PASSWORD, 此时必须把向导收集的密码显式传入。
    sshd_restarted = False
    if ssh_pw_follow:
        from ..routes.ssh import _apply_password_follow
        ok, err, extra = _apply_password_follow(
            True, password=config.get("password") or None
        )
        if ok:
            # 重启结果以 helper 实际返回为准, 失败时末尾统一补一次重启
            sshd_restarted = bool(extra and extra.get("sshd_restarted"))
            _deploy_log("SSH Root 密码已同步面板密码", "success")
        else:
            _deploy_log(f"SSH 密码跟随设置失败 ({err['error_key']})", "warn")

    if ssh_keys and isinstance(ssh_keys, list):
        ak_file = os.path.expanduser("~/.ssh/authorized_keys")
        os.makedirs(os.path.dirname(ak_file), exist_ok=True)
        existing = set()
        try:
            with open(ak_file, "r") as f:
                existing = {l.strip() for l in f if l.strip()}
        except FileNotFoundError:
            pass
        added = 0
        # 追加前确保原文件以换行结尾 —— 镜像预置的 key 常无末尾换行, 直接 append 会把
        # 新 key 粘在它尾部拼成畸形行, 导致该行所有 key 全部失效 (实测踩到过)。
        from ..routes.ssh import _ensure_trailing_newline
        _ensure_trailing_newline(ak_file)
        with open(ak_file, "a") as f:
            for key in ssh_keys:
                key = key.strip()
                if key and key not in existing:
                    f.write(key + "\n")
                    existing.add(key)
                    added += 1
        os.chmod(ak_file, 0o600)
        _sc2("ssh_keys", ssh_keys)
        _deploy_log(f"SSH 公钥已添加 ({added} 个新增, 共 {len(ssh_keys)} 个)", "success")

    # 重启 sshd 使配置生效 (跟随分支成功时内部已重启过, 不必重复)
    if not sshd_restarted:
        from ..routes.ssh import _do_restart_sshd
        _do_restart_sshd()
    _deploy_log("sshd 已重启", "success")


def _step_check_pytorch(PY):
    _deploy_step("check_pytorch")
    _deploy_exec(
        f'{PY} -c "import torch; print(f\\"PyTorch {{torch.__version__}} '
        f'CUDA {{torch.version.cuda}}\\")"'
    )


def _step_install_comfyui(PY):
    if _step_done("comfyui_install"):
        _deploy_step("install_comfyui_skip")
        _deploy_step("health_check_skip")
        return

    _deploy_step("install_comfyui")
    comfy_dir = shlex.quote(COMFYUI_DIR)
    if not (Path(COMFYUI_DIR) / "main.py").exists():
        _deploy_log("从镜像复制 ComfyUI...")
        _deploy_exec(f"mkdir -p {comfy_dir} && "
                     f"cp -a /opt/ComfyUI/. {comfy_dir}/")
    else:
        _deploy_log("ComfyUI 已存在, 跳过复制")

    _deploy_step("health_check")

    # 确保端口 8188 未被占用 (可能有旧进程残留)
    _deploy_exec(
        "pm2 delete comfy 2>/dev/null || true; "
        "pkill -9 -f 'main.py.*--port 8188' 2>/dev/null || true; "
        "sleep 1",
        label="清理端口 8188"
    )

    _deploy_log("启动健康检查...")
    _deploy_exec(
        f'cd {comfy_dir} && {PY} main.py --listen 127.0.0.1 '
        f'--port 8188 --disable-all-custom-nodes > /tmp/comfy_boot.log 2>&1 &'
    )
    boot_ok = False
    for i in range(30):
        time.sleep(2)
        try:
            log = Path("/tmp/comfy_boot.log").read_text(errors="ignore")
            if "To see the GUI go to" in log:
                boot_ok = True
                break
        except Exception:
            pass
        _deploy_log(f"等待 ComfyUI 启动... ({i+1}/30)")

    _deploy_exec(
        "pkill -f 'main.py --listen 127.0.0.1 --port 8188 "
        "--disable-all-custom-nodes' 2>/dev/null; sleep 1",
        label="停止检查进程"
    )

    if boot_ok:
        _deploy_log("ComfyUI 健康检查通过", "success")
    else:
        _deploy_log("ComfyUI 健康检查失败!", "error")
        try:
            err = Path("/tmp/comfy_boot.log").read_text(errors="ignore")[-500:]
            _deploy_log(f"最后日志: {err}", "error")
        except Exception:
            pass
    _mark_step_done("comfyui_install")


def _step_accelerators(PY, config=None):
    gpu_info = _detect_gpu_info()
    cuda_cap = gpu_info.get("cuda_cap", "")
    if not supports_attention_accelerators(cuda_cap):
        _deploy_step("install_attn_skip")
        return

    if _is_colab_runtime():
        if not _wants_sageattention(config):
            _deploy_log("Colab 环境未启用 SageAttention-2，跳过源码编译")
            _deploy_step("install_attn_skip")
            return
        _deploy_step("install_attn:SA2")
        _deploy_log(f"GPU: {gpu_info.get('name', '?')} | CUDA Cap: {cuda_cap}")
        _install_sa2(PY, cuda_cap, build_from_source=True)
        _deploy_log("加速组件安装流程结束")
        return

    _deploy_step("install_attn:SA2")
    _deploy_log(f"GPU: {gpu_info.get('name', '?')} | CUDA Cap: {cuda_cap}")

    _install_sa2(PY, cuda_cap)

    _deploy_log("加速组件安装流程结束")


def _step_plugins(config, PY):
    PIP = f"{PY} -m pip"
    nodes_dir = Path(COMFYUI_DIR) / "custom_nodes"
    quoted_nodes = shlex.quote(str(nodes_dir))
    _deploy_step("install_plugins")
    plugins = [p for p in config.get("plugins", []) if p]
    if "plugins" in config and nodes_dir.is_dir():
        enabled_set = set(plugins)
        for dp in DEFAULT_PLUGINS:
            d_url = dp["url"]
            if d_url == "comfycarry_ws_broadcast" or dp.get("required"):
                continue
            d_name = d_url.rstrip("/").split("/")[-1].replace(".git", "")
            active_dir = nodes_dir / d_name
            disabled_dir = nodes_dir / f"{d_name}.disabled"
            if d_url not in enabled_set:
                if active_dir.is_dir() and not disabled_dir.exists():
                    active_dir.rename(disabled_dir)
            else:
                if disabled_dir.is_dir() and not active_dir.exists():
                    disabled_dir.rename(active_dir)
    _deploy_log("检查额外插件...")
    for url in plugins:
        if url == "comfycarry_ws_broadcast":
            continue
        name = url.rstrip("/").split("/")[-1].replace(".git", "")
        if not (nodes_dir / name).exists():
            _deploy_log(f"安装新插件: {name}")
            _deploy_exec(
                f'cd {quoted_nodes} && '
                f'git clone --recursive {shlex.quote(url)} || true', timeout=120
            )
        elif (nodes_dir / name / ".gitmodules").exists():
            _deploy_exec(
                ["git", "-C", str(nodes_dir / name), "submodule", "update", "--init", "--recursive"],
                timeout=120, label=f"更新 {name} 子模块",
            )

    _deploy_log("安装插件依赖...")
    _deploy_exec(
        f'find {quoted_nodes} -mindepth 2 -maxdepth 2 -not -path "*.disabled/*" -name "requirements.txt" -type f '
        f'-exec {PIP} install --no-cache-dir -r {{}} \\; 2>&1 || true',
        timeout=600, label="pip install plugin deps"
    )

    _deploy_log("安装 ComfyCarry WS 广播插件...")
    broadcast_src = Path(__file__).resolve().parent.parent.parent / "comfycarry_ws_broadcast"
    broadcast_dst = nodes_dir / "comfycarry_ws_broadcast"
    if broadcast_src.exists():
        if broadcast_dst.exists():
            shutil.rmtree(broadcast_dst)
        shutil.copytree(broadcast_src, broadcast_dst)
        _deploy_log("comfycarry_ws_broadcast 插件已安装", "success")
    else:
        _deploy_log("comfycarry_ws_broadcast 源目录不存在, 跳过", "warn")


def _expand_wizard_rules(config, wizard_sync_rules) -> list[dict]:
    """把向导勾选展开为规则列表。

    项两种形态:
    - 预设:   {template_id: 'tpl-*', remote, method?(覆盖, 上传输出的移动/保留),
               entry_names?(前端创建时固化的本地化规则名, 缺省用后端兜底名)}
    - 自定义: {template_id: 'custom', remote, name, direction, method, trigger,
               remote_path, local_path, filters?}

    预设远程路径 = 该存储的同步文件夹 (root_dir) + 预设相对路径; S3 再前置
    bucket 作为首段 (rclone s3 路径首段即 bucket)。
    自定义规则保持原样 —— remote_path 原样使用, 不套同步文件夹。
    """
    tpl_map = {t["id"]: t for t in SYNC_RULE_TEMPLATES}
    # remote → bucket / 同步文件夹前缀表 (wizard_remotes 的凭据在服务端)
    bucket_map: dict[str, str] = {}
    root_map: dict[str, str] = {}
    for wr in config.get("wizard_remotes", []):
        if not isinstance(wr, dict):
            continue
        wr_name = str(wr.get("name", ""))
        root = str(wr.get("root_dir") or "").strip()
        if root:
            root_map[wr_name] = root
        if wr.get("type") == "s3":
            bucket = str((wr.get("params") or {}).get("bucket") or "").strip()
            if bucket:
                bucket_map[wr_name] = bucket

    ts = int(time.time())
    new_rules: list[dict] = []
    for i, wr in enumerate(wizard_sync_rules):
        if not isinstance(wr, dict):
            continue
        remote = str(wr.get("remote", "") or "")
        if not _RCLONE_TOKEN_RE.match(remote):
            _deploy_log(f"跳过非法 remote 名: {remote!r}", "warn")
            continue
        tpl_id = str(wr.get("template_id", "") or "")

        if tpl_id == "custom":
            rule = _custom_rule_from_wizard(wr, remote, i, ts)
            if rule:
                new_rules.append(rule)
            continue

        tpl = tpl_map.get(tpl_id)
        if not tpl:
            _deploy_log(f"跳过未知预设: {tpl_id!r}", "warn")
            continue
        entry_names = wr.get("entry_names")
        entry_names = entry_names if isinstance(entry_names, list) else []
        bucket = bucket_map.get(remote)
        root_dir = root_map.get(remote)
        if not root_dir:
            _deploy_log(f"存储 {remote!r} 缺少同步文件夹, 预设路径将不含该层", "warn")
        for j, entry in enumerate(tpl.get("entries", [])):
            # bucket 是 S3 的存储根, 同步文件夹在其内, 预设相对路径再往后拼
            remote_path = join_remote_path(bucket, root_dir, entry.get("remote_path"))
            # 本地化名: 前端创建时固化; 缺位回退后端兜底名
            ename = entry_names[j] if j < len(entry_names) and str(entry_names[j]).strip() else entry.get("name", "")
            new_rules.append({
                "id": f"wizard-{tpl_id}-{j}-{ts}",
                "name": str(ename),
                "remote": remote,
                "remote_path": remote_path,
                "local_path": str(entry.get("local_path", "")),
                "direction": tpl.get("direction", "pull"),
                "method": wr.get("method") or entry.get("method", "copy"),
                "trigger": entry.get("trigger", "deploy"),
                "enabled": True,
                "filters": entry.get("filters", []),
            })
    return new_rules


def _custom_rule_from_wizard(wr: dict, remote: str, idx: int, ts: int) -> dict | None:
    """自定义向导规则 → 规则 (local_path 越界/枚举校验, 非法整条跳过并 warn)。"""
    local_path = str(wr.get("local_path", "") or "")
    target, err = resolve_workspace_path(local_path, allow_root=False) if local_path else (None, ("path_required", {}))
    if err:
        _deploy_log(f"跳过自定义规则 (本地路径非法 {local_path!r}: {err[0]})", "warn")
        return None
    name = str(wr.get("name", "") or "").strip()
    remote_path = str(wr.get("remote_path", "") or "").strip()
    if not remote_path:
        _deploy_log(f"跳过自定义规则 {name!r} (远程路径为空)", "warn")
        return None
    direction = wr.get("direction", "pull")
    method = wr.get("method", "copy")
    trigger = wr.get("trigger", "manual")
    if (direction not in SYNC_RULE_DIRECTIONS or method not in SYNC_RULE_METHODS
            or trigger not in SYNC_RULE_TRIGGERS):
        _deploy_log(f"跳过自定义规则 {name!r} (direction/method/trigger 取值非法)", "warn")
        return None
    filters = wr.get("filters", [])
    filters = [str(f) for f in filters if isinstance(f, str)] if isinstance(filters, list) else []
    return {
        "id": f"wizard-custom-{idx}-{ts}",
        "name": name or f"rule-{idx}",
        "remote": remote,
        "remote_path": remote_path,
        "local_path": normalize_file_path(local_path),
        "direction": direction,
        "method": method,
        "trigger": trigger,
        "enabled": True,
        "filters": filters,
    }


def _step_sync_assets(config):
    if _is_colab_runtime():
        return
    rclone_method = config.get("rclone_config_method", "skip")
    rclone_value = config.get("rclone_config_value", "")

    has_rclone_conf = (rclone_method != "skip" and bool(rclone_value))
    wizard_remotes = config.get("wizard_remotes", [])

    if not has_rclone_conf and not wizard_remotes:
        _deploy_log("未配置 Rclone, 跳过资产同步")
        return

    _deploy_step("sync_assets")

    for wr in wizard_remotes:
        wr_name = str(wr.get("name", ""))
        wr_type = str(wr.get("type", ""))
        wr_root = str(wr.get("root_dir") or "").strip()
        wr_params = wr.get("params", {}) or {}
        if not (wr_name and wr_type):
            continue
        if not (_RCLONE_TOKEN_RE.match(wr_name) and _RCLONE_TOKEN_RE.match(wr_type)):
            _deploy_log(f"跳过非法 Remote 名/类型: {wr_name!r} {wr_type!r}", "warn")
            continue
        if not wr_root:
            _deploy_log(f"存储 {wr_name!r} 缺少同步文件夹", "warn")
        # --non-interactive 必须: OAuth 类型 (onedrive/drive) 即使带了 token,
        # 交互模式也会进 authorize 流程在 127.0.0.1:53682 起 webserver 等回调
        # (容器里浏览器打不开, 直接挂死到超时)。dashboard remote/create 同此参数。
        cmd = ["rclone", "config", "create", wr_name, wr_type, "--non-interactive"]
        for k, v in wr_params.items():
            if not v or k == REMOTE_ROOT_DIR_KEY:
                continue
            # key 会作为独立 argv 元素, 但 "--flag=x" 形态会被 rclone 当选项解析
            if not _RCLONE_TOKEN_RE.match(str(k)):
                _deploy_log(f"跳过非法参数名: {k!r}", "warn")
                continue
            cmd.append(f"{k}={v}")
        # 同步文件夹随 conf 一起落盘 (rclone 保存未知键, 运行时不报错)
        if wr_root:
            cmd.append(f"{REMOTE_ROOT_DIR_KEY}={wr_root}")
        _deploy_exec(cmd, label=f"创建 Remote: {wr_name}")

    rules = _load_sync_rules()
    if not rules and not config.get("_imported_sync_rules"):
        wizard_sync_rules = config.get("wizard_sync_rules", [])
        if wizard_sync_rules:
            new_rules = _expand_wizard_rules(config, wizard_sync_rules)
            if new_rules:
                _save_sync_rules(new_rules)
                _deploy_log(f"根据向导配置创建了 {len(new_rules)} 条同步规则")
                rules = new_rules

    deploy_rules = [r for r in rules
                    if r.get("trigger") == "deploy" and r.get("enabled", True)]
    if deploy_rules:
        for rule in deploy_rules:
            name = rule.get("name", rule.get("id", "?"))
            _deploy_log(f"执行: {name}...")
            # _run_sync_rule 返回 (ok, stats) —— 直接判元组恒为真, 失败会被吞掉
            ok, _stats = _run_sync_rule(rule)
            if not ok:
                _deploy_log(f"{name} 未完全成功, 继续", "warn")
        _deploy_log("资产同步完成", "success")
    else:
        _deploy_log("没有 deploy 同步规则, 跳过")


def _build_launch_args(config, cuda_cap):
    imported_args = config.get("comfyui_args", "")
    supported = supports_attention_accelerators(cuda_cap)
    if imported_args:
        if supported:
            return imported_args
        # 换到 Turing 实例时只移除不支持的加速方案，其余导入参数保留。
        return shlex.join([
            arg for arg in shlex.split(imported_args)
            if arg != "--use-sage-attention"
        ])

    args = DEFAULT_COMFYUI_ARGS
    if supported:
        attn_flag = {
            "sage": "--use-sage-attention",
        }.get(config.get("attention", "default"), "")
        if attn_flag:
            args += f" {attn_flag}"
    return args + " --fast --disable-xformers"


def _step_start_services(config, cfg, PY):
    _deploy_step("start_services")
    gpu_info = _detect_gpu_info()
    cuda_cap = gpu_info.get("cuda_cap", "")
    comfy_args = _build_launch_args(config, cuda_cap)
    if _is_colab_runtime() and "--use-sage-attention" in shlex.split(comfy_args):
        sa2_ok, _sa2_reason, sa2_detail = check_sageattention_runtime(cuda_cap, python=PY)
        if not sa2_ok:
            comfy_args = shlex.join([
                arg for arg in shlex.split(comfy_args)
                if arg != "--use-sage-attention"
            ])
            _deploy_log(
                f"SageAttention-2 不可用 ({sa2_detail})，已自动移除 --use-sage-attention 回退默认方案",
                "warn",
            )
    if config.get("comfyui_args"):
        from .comfyui_args_check import check_comfyui_args
        check_ok, unsupported = check_comfyui_args(comfy_args, python=PY)
        if not check_ok:
            raise RuntimeError("无法读取 ComfyUI 启动参数定义")
        if unsupported:
            raise RuntimeError(f"当前 ComfyUI 版本不支持启动参数: {', '.join(unsupported)}")

    # watch worker 的启动只看规则本身: conf 可能来自 base64 导入, remote
    # 也可能来自 wizard_remotes (OAuth 链路), 不能用 conf 有无做代理判断
    if not _is_colab_runtime():
        rules = _load_sync_rules()
        watch_rules = [r for r in rules
                       if r.get("trigger") == "watch" and r.get("enabled", True)]
        if watch_rules:
            start_sync_worker()
            _deploy_log(f"Sync Worker 已启动 ({len(watch_rules)} 条监控规则)", "success")

    civitai_token = config.get("civitai_token", "")
    if civitai_token:
        CONFIG_FILE.write_text(json.dumps({"api_key": civitai_token}))
        _deploy_log("CivitAI API Key 已保存")

    _deploy_log("启动 ComfyUI 主服务...")
    from comfycarry.config import set_config

    input_dirs = " ".join(shlex.quote(str(Path(COMFYUI_DIR) / "input" / name))
                          for name in ("openpose", "canny", "depth"))
    _deploy_exec(f"mkdir -p {input_dirs}")

    _deploy_exec("pm2 delete comfy 2>/dev/null || true")
    # 清掉 pm2 注入的日志路径环境变量 (见 log_service.clean_pm2_env)
    from .log_service import clean_pm2_env
    _deploy_exec(
        f'cd {shlex.quote(COMFYUI_DIR)} && pm2 start {PY} --name comfy '
        f'--interpreter none --log {shlex.quote(str(WORKSPACE_ROOT / "comfy.log"))} --merge-logs --time '
        f'--restart-delay 3000 --max-restarts 10 '
        f'-- main.py {shlex.join(shlex.split(comfy_args))}',
        env=clean_pm2_env(),
    )

    _deploy_exec("pm2 save 2>/dev/null || true")

    set_config("comfyui_args", comfy_args)

    _deploy_step("deploy_done")

    new_pw = config.get("password", "")
    if new_pw:
        cfg.DASHBOARD_PASSWORD = new_pw
        _save_dashboard_password(new_pw)
        from . import companion_serve
        companion_serve.stop()
        companion_serve.start()
        _deploy_log("ComfyCarry 密码已更新并保存")

    state = _load_setup_state()
    state["deploy_completed"] = True
    state["deploy_error"] = ""
    # 部署成功后不再保留向导 remote 凭据快照；失败/重试期间才需要它。
    state["wizard_remotes"] = []
    # 保留 deploy_steps_completed — reinitialize 需要据此跳过已完成的耗时步骤
    _save_setup_state(state)
    from . import wizard_draft
    wizard_draft.reset()

    _deploy_log(
        f"部署完成! GPU: {gpu_info.get('name', '?')} | "
        f"CUDA: {gpu_info.get('cuda_cap', '?')}",
        "success",
    )
    _deploy_log("请刷新页面进入 ComfyCarry")
