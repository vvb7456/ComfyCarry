# ComfyCarry Runtime Environments, Paths & Process Supervision

Container architecture, startup sequence, process supervision, directory/port layout, and platform-specific constraints across Docker, Managed Cloud, Windows `wslc`, and Google Colab.

## 1. Runtime Environment Matrix

Identify the active environment via `sys_inspect` (`GET /api/version`, `GET /api/settings`, `GET /api/setup/state`, and `GET /api/tunnel/status` report `"managed": true` when valid provisioning bindings exist, and `GET /api/version` reports `"runtime": "docker" | "colab"`) or shell environment variables (`$COMFYCARRY_MANAGED=1` injected by `agent_serve.py` into the Agent process, `$COMFYCARRY_RUNTIME`, `$WORKSPACE_DIR`, `/opt/.comfycarry-prebuilt`):

| Dimension | Standard Docker (`runtime: "docker"`, `managed: false`) | Managed Cloud (`runtime: "docker"`, `managed: true`) | Windows Launcher (`wslc`, `runtime: "docker"`) | Google Colab (`runtime: "colab"`) |
| :--- | :--- | :--- | :--- | :--- |
| **Detection Signal** | `/opt/.comfycarry-prebuilt` has `"runtime": "docker"` and `"managed": false` on `/api/version` | Valid provisioning bindings (`PROVISIONING_INSTANCE_ID`, `PROVISIONING_TOKEN`, `MANAGEMENT_API_URL`, `MANAGED_TUNNEL_TOKEN`, `MANAGED_TUNNEL_URLS` or persisted `_managed_provisioning`); `$COMFYCARRY_MANAGED=1` in Agent | Host runs `comfycarry-windows.bat` on `wslc.exe` / `container.exe` (`"runtime": "docker"`, `"managed": false`) | `COMFYCARRY_RUNTIME=colab` or `/opt/.comfycarry-prebuilt` with `"runtime": "colab"` |
| **`$WORKSPACE_DIR`** | `/workspace` (host bind mount or Docker volume) | `/workspace` (container workspace volume) | `/workspace` inside `wslc` virtual disk volume | `/mnt/local-scratch/workspace` if writable scratch mountpoint exists (symlinked at `/content/workspace`), else `/content` |
| **Bundle / Update Source** | `bootstrap.sh` pulls `comfycarry-dist.tar.gz` from GitHub Releases (honors `COMFYCARRY_RELEASE_TAG`; falls back to direct asset URL on API rate limits) | Mounted `$COMFYCARRY_BUNDLE_DIR`: `entrypoint.sh` syncs `management_agent.py` & `usage_collector.py` into `/opt/` and runs `$COMFYCARRY_BUNDLE_DIR/bootstrap.sh`, tracking `/workspace/ComfyCarry/.bundle-id` | Prebuilt image (NJU mirror `ghcr.nju.edu.cn/vvb7456/comfycarry:latest`, GHCR, or Docker Hub) + `bootstrap.sh` | `colab.sh` fetches `bootstrap.sh`, `scripts/install-colab.sh`, and `scripts/colab-requirements.txt` |
| **Public Ingress & Tunnel** | Direct mapped ports, `public` tunnel (`*.erocraft.org`), or `custom` Cloudflare Tunnel | Platform-owned entry URLs (`dashboard`, `comfyui`, `jupyter`, `ssh`, including HTTPS endpoints) via `managed_tunnel.py`; unmanaged tunnel configuration is locked and ignored | Local `http://localhost:5000` plus optional `public` or `custom` Cloudflare Tunnel | Defaults to `PUBLIC_TUNNEL=1` with `cf_protocol="http2"` (bypasses Colab UDP restrictions) and restores prior random tunnel ID on reconnect |
| **`rclone` Sync & WebDAV** | Enabled | Enabled | Enabled | **Disabled (HTTP `403`)** — no `rclone` binary; uses Google Drive directory symlinks when `DRIVE_MOUNT=true` |
| **Python & Prebuilt Stack** | Prebuilt `CUDA 13.0 / Python 3.13 / PyTorch 2.11.0+cu130`, `sam2`, prebuilt `SageAttention-2` wheels, `opencv-python-headless`, `onnxruntime-gpu` | Same prebuilt Docker baseline plus PM2 `management-agent` and `usage-collector` daemons | Same prebuilt Docker baseline | Reuses Colab host Python/PyTorch/CUDA (`>= sm_75`), pins `torch`/`torchvision`/`torchaudio`/`triton` via `$PIP_CONSTRAINT` & `$UV_CONSTRAINT`, skips `sam2` and preinstalled custom nodes |

## 2. Bootstrap Sequence & Process Supervision

### `entrypoint.sh`, `bootstrap.sh` & `dashboard` Startup Sequence

1. **Container entrypoint & workspace resolution**: When `$COMFYCARRY_BUNDLE_DIR` is mounted, `entrypoint.sh` installs `management_agent.py`, `usage_collector.py`, and `system_monitor.py` into `/opt/`, starts PM2 `management-agent` and `usage-collector` when provisioning is enabled, and runs `$COMFYCARRY_BUNDLE_DIR/bootstrap.sh`. `bootstrap.sh` resolves `WORKSPACE_DIR` and `COMFYUI_DIR` (`$WORKSPACE_DIR/ComfyUI`), links `/root/workspace → $WORKSPACE_DIR`, and tees output to `$WORKSPACE_DIR/setup.log`.
2. **Dashboard bundle sync**: Populates `$WORKSPACE_DIR/ComfyCarry` from `$COMFYCARRY_BUNDLE_DIR` comparing `.bundle-id` (`manifest.json` `content_sha256`) on Managed Cloud, or from GitHub Releases (`comfycarry-dist.tar.gz`) comparing `.version` on unmanaged instances (`FORCE_UPDATE=true` forces refresh while keeping user data files intact).
3. **Colab runtime prep**: When `COMFYCARRY_RUNTIME=colab`, `install-colab.sh` ensures Node.js 24, `pm2`, `cloudflared`, `aria2`, `ripgrep`, `fd-find`, and `sshd` (`Port 22` alongside Colab's `2222`), links Google Drive directories if `DRIVE_MOUNT=true`, and `bootstrap.sh` sets `cf_protocol="http2"`.
4. **Pre-dashboard tunnel registration**: Initializes Managed Cloud tunnel (`managed_tunnel.ensure_connected()` with `MANAGED_TUNNEL_TOKEN`), custom Cloudflare Tunnel (`CF_API_TOKEN` + `CF_DOMAIN` + `CF_SUBDOMAIN`), or Public Tunnel (`PUBLIC_TUNNEL=1`) **before** starting `dashboard` to avoid double registration.
5. **Core PM2 launch**: Starts PM2 `dashboard` (`0.0.0.0:${MANAGER_PORT:-5000}`, `--log $WORKSPACE_DIR/dashboard.log --merge-logs`) and PM2 `jupyter` (`0.0.0.0:8888`, `--ServerApp.root_dir=$WORKSPACE_DIR --ServerApp.language=zh_CN`, `--log $WORKSPACE_DIR/jupyter.log`).
6. **Dashboard child services**: Once Flask `dashboard` boots, it verifies Managed Cloud or `public` tunnel state, restores PM2 `comfy` (`0.0.0.0:8188`) if `.setup_state.json` has `deploy_completed: true`, spawns the loopback Node `agent` child process (`127.0.0.1:15001`, injecting `COMFYCARRY_MANAGED=1` when `is_managed()`), and—on non-Colab runtimes only—starts the in-process Sync Worker thread (when enabled `watch` rules exist) and the loopback Desktop Companion WebDAV child process (`127.0.0.1:8688`).

### Ports & Process Supervision Map

| Service / Daemon | Listen Address | Supervisor | Log File | Operational Rule |
| :--- | :--- | :--- | :--- | :--- |
| **`dashboard`** | `0.0.0.0:5000` (`$MANAGER_PORT`) | PM2 (`dashboard`) | `$WORKSPACE_ROOT/dashboard.log` | **Never stop, restart, or delete**—hosts the Flask API and supervises the Node `agent` process. |
| **`comfy`** | `0.0.0.0:8188` | PM2 (`comfy`) | `$WORKSPACE_ROOT/comfy.log` | Restart only via `sys_comfy_control(action="restart")` or `POST /api/comfyui/restart` (`pm2 delete` + `pm2 start` with sanitized PM2 env so `--log` stays attached). |
| **`jupyter`** | `0.0.0.0:8888` | PM2 (`jupyter`) | `$WORKSPACE_ROOT/jupyter.log` | Manage via `/api/jupyter/*` or `POST /api/services/jupyter/<action>`. |
| **`cf-tunnel`** | Outbound tunnel | PM2 (`cf-tunnel` / `cf-tunnel-next`) | `$WORKSPACE_ROOT/tunnel.log` | On `managed: true`, runs `MANAGED_TUNNEL_TOKEN` (**never stop, switch, or reconfigure**); on `managed: false`, blue-green switches run `cf-tunnel-next`—control via `POST /api/tunnel/{start,stop,restart}` and read logs via `sys_logs(service="tunnel")` or `/api/tunnel/logs`. |
| **`management-agent`**, **`usage-collector`** | Outbound platform telemetry & lifecycle | PM2 (Managed Cloud only) | `$WORKSPACE_ROOT/{management-agent,usage-collector}.log` | Platform-owned daemons started by `entrypoint.sh`; omitted from `GET /api/overview` `services`, blocked with HTTP `400` on `POST /api/services/<proc>/<action>`, and **must never be stopped or modified via `pm2`**. |
| **`agent`** | `127.0.0.1:15001` (or free loopback port) | `dashboard` child process + watchdog | `$WORKSPACE_ROOT/agent.log` | Supervised with `1 s → 2 s → 5 s` backoff and memory-only loopback token; **never stop or restart from within an Agent turn**. |
| **Desktop Companion WebDAV** | `127.0.0.1:8688` | `dashboard` child process (`rclone serve webdav`) | `$WORKSPACE_ROOT/dashboard.log` | Active on `runtime: "docker"` only; defaults to `{ComfyUI}/output` and streams externally through `/api/companion/dav/*`. |
| **Sync Worker** | In-process thread | `dashboard` daemon thread | `$WORKSPACE_ROOT/sync.log` | Active on `runtime: "docker"` only; runs queued and `watch`-triggered `rclone` sync jobs. |
| **`sshd`** | `0.0.0.0:22` (Colab also keeps `2222`) | System daemon (`/usr/sbin/sshd`) | `$WORKSPACE_ROOT/sshd.log` | Commonly mapped to host port `2222` in Docker; manage via `/api/ssh/*`. |

## 3. Canonical Directory, State File & Log Map

| Path | Role & Access Boundary |
| :--- | :--- |
| `$WORKSPACE_ROOT` (`{workspace}`) | Workspace root (`/workspace` in Docker, Managed Cloud, and Windows `wslc`; `/mnt/local-scratch/workspace` or `/content` in Colab; symlinked at `/root/workspace`). |
| `$WORKSPACE_ROOT/ComfyCarry` | ComfyCarry Dashboard Flask backend (`comfycarry/`), frontend bundle (`static/dist/`), built-in Agent bundle (`comfycarry/agent/server.mjs`), and `.version` (plus `.bundle-id` on Managed Cloud). |
| `$WORKSPACE_ROOT/ComfyUI` (`{ComfyUI}`) | ComfyUI installation root containing `main.py`, `models/`, `custom_nodes/`, `input/`, `output/`, `temp/`, `user/default/workflows/`, and `wildcards/`. |
| `$AGENT_DATA_DIR` (`$WORKSPACE_ROOT/.Pi_Agent`) | Built-in Agent workspace data: conversation history, user `AGENTS.md` instructions, custom `skills/`, and uploaded chat `attachments/`. |
| `$WORKSPACE_ROOT/.setup_state.json` | Setup wizard completion state (`deploy_completed: true` unlocks `/api/*` beyond the `503` pre-setup gate). |
| `$WORKSPACE_ROOT/.sync_rules.json`, `.sync_settings.json` | Persistent `rclone` sync rules and global watch intervals (`min_age`, `watch_interval`) on non-Colab runtimes. |
| `$WORKSPACE_ROOT/.comfycarry-constraints.txt` | Colab pip/uv version lock file pinning host `torch`, `torchvision`, `torchaudio`, and `triton` (`$PIP_CONSTRAINT` / `$UV_CONSTRAINT`). |
| `$WORKSPACE_ROOT/.comfycarry-jupyter/` | Colab isolated JupyterLab and IPython configuration (`JUPYTER_NO_CONFIG=1`) preventing Colab host kernel extension conflicts. |
| `/opt/.comfycarry-prebuilt` | JSON build manifest recording `"runtime"` (`"docker"` or `"colab"`) and `"plugins_preinstalled"` (plus `"torch"`, `"cuda_toolkit"`, and `"sa2_archs"` on Docker images). |
| `$WORKSPACE_ROOT/*.log` | `dashboard.log`, `comfy.log`, `jupyter.log`, `tunnel.log`, `sync.log`, `sshd.log`, `agent.log`, `setup.log`, `deploy.log`, `colab-install.log`, and Managed Cloud `management-agent.log` / `usage-collector.log`. |
| `$WORKSPACE_ROOT/.dashboard_env`, `~/.config/rclone/rclone.conf`, `$WORKSPACE_ROOT/ComfyCarry/.civitai_config.json` | **Forbidden secret files** (Dashboard password/API key/tunnel & Agent keys, `rclone` OAuth tokens, CivitAI token) — never read or print. |

## 4. Environment-Specific Networking & Storage Pitfalls

- **Colab `rclone` disablement & Google Drive symlinks**:
  - In Google Colab (`runtime == "colab"`), `rclone` is absent and both `/api/sync/*` and `/api/companion/*` return HTTP **`403`** (`sync` is omitted from `/api/overview` and `/api/activity`).
  - When `DRIVE_MOUNT=true` (default) and `/content/drive/MyDrive` is mounted, `install-colab.sh` symlinks these directories into `$DRIVE_ROOT/$DRIVE_DIR` (default `/content/drive/MyDrive/ComfyCarry/`): `$COMFYUI_DIR/models`, `$COMFYUI_DIR/output`, `$COMFYUI_DIR/input`, `$COMFYUI_DIR/user/default/workflows`, and `$COMFYUI_DIR/wildcards`. If Google Drive was not mounted before running `colab.sh`, those paths remain ephemeral on local Colab storage.
- **Colab Python package collisions & `SageAttention-2`**:
  - Reusing Colab's host Python can leave `opencv-python` alongside `opencv-python-headless` or `onnxruntime` alongside `onnxruntime-gpu`; see the `comfyui-api` skill for `$PIP_CONSTRAINT`-safe repair commands.
  - Colab ships no prebuilt `SageAttention-2` wheel and compiles `SageAttention-2` from source during deploy only when `attention="sage"` or `--use-sage-attention` is requested on `sm_80+`; otherwise `PUT /api/comfyui/params` rejects `attention: "sage"` with HTTP `400` (`sa2_gpu_unsupported`, `sa2_not_installed`, `sa2_import_failed`).
- **Windows `wslc` launcher (`comfycarry-windows.bat`)**:
  - **Normal vs Administrator virtual disk split**: Standard double-click launch and "Run as Administrator" map to separate isolated virtual disks (`wslc-cli-<user>` vs `wslc-cli-admin-<user>`). If installed models and ComfyCarry Dashboard settings appear missing on Windows, check whether the user switched elevation modes.
  - **Uppercase `--shm-size` suffix**: `wslc` requires uppercase size units (`4G` for `<= 20 GB` host RAM, `8G` for `> 20 GB` host RAM; lowercase `8g` fails container startup).
  - **Host proxy reachability**: Host `127.0.0.1:<port>` maps inside the `wslc` container to `http://host.wslc.internal:<port>` (`NO_PROXY` automatically includes `localhost,127.0.0.1,::1,host.wslc.internal`).
- **Cloudflare `100 MB` upload body cap & tunnel modes**:
  - Any request traversing Cloudflare HTTPS proxy edges (Managed Cloud HTTPS entry URLs, `public` `*.erocraft.org` tunnels, or `custom` Cloudflare Tunnels) is subject to Cloudflare's `100 MB` single-request upload limit (`413 Payload Too Large`). For large local uploads, use the instance's direct `IP:Port` or SSH endpoint (on Managed Cloud, use the `urls.ssh` endpoint or pull weights server-side via `download_submit`).
  - On Managed Cloud (`"managed": true`), `managed_tunnel.py` locks entry routing to platform-assigned URLs (`dashboard`, `comfyui`, `jupyter`, `ssh`); unmanaged `tunnel_mode` and `cf_*` settings are ignored (and stripped on `import-config`), and `POST /api/tunnel/*` mutations must never be called. Unmanaged Docker and Windows `wslc` instances (`"managed": false`) can hot-switch between `public` (`*.erocraft.org`, subject to online worker capacity at `GET /api/tunnel/public/status` and excluded from `export-config`) and `custom` Cloudflare Tunnels (persisted in `export-config`) via `POST /api/tunnel/switch`. On UDP-throttled networks or Colab, set `PUT /api/tunnel/protocol` to `"http2"` and call `POST /api/tunnel/restart`.
