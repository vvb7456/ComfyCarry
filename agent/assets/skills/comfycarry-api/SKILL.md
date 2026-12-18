---
name: comfycarry-api
description: Operate ComfyCarry port 5000 HTTP endpoints beyond built-in tools and inspect container runtimes in Bash mode. Use when managing headless queues, background runs, PM2 services, Cloudflare Tunnels, SSH, or JupyterLab, or diagnosing Docker, Managed Cloud, Windows wslc, and Google Colab paths, ports, and startup params.
modes: bash
---

# ComfyCarry Dashboard API & Container Reference

Operate ComfyCarry's Flask management backend on `http://127.0.0.1:5000` (`http://127.0.0.1:${MANAGER_PORT:-5000}`) for actions beyond built-in Agent tools, and inspect container paths, ports, and process supervision in Bash mode.

## Bundled References

Load on demand via `read_skill("comfycarry-api", "<path>")`:

| Reference Path | Load When You Need |
| :--- | :--- |
| `references/internal-endpoints.md` | Port `5000` auth and pre-setup `503` gate, `GET /api/overview` schema, `GET/PUT /api/comfyui/params` exact keys and `400` validation, background continuous run stop codes, image/video metadata and `1 MB` header probing, and `/api/{files,services,jupyter,ssh,tunnel,settings}/*`. |
| `references/runtime-environments.md` | Docker, Managed Cloud, Windows `wslc`, and Google Colab comparison, `bootstrap.sh` startup sequence, PM2 vs `dashboard` child-process supervision, workspace paths/logs/ports, Colab `rclone`/WebDAV `403` disablement, and networking/storage pitfalls. |

## Native Tool vs Port 5000 Endpoint Routing

| Operational Task | Preferred Native / UI Tool | Direct Port `5000` Endpoint Beyond Native Tools |
| :--- | :--- | :--- |
| System metrics, overview, storage & ComfyUI status | `sys_inspect` | `GET /api/overview`, `GET /api/activity`, `GET /api/version`, `GET /api/system/storage?refresh=1` |
| Service logs & live SSE tailing | `sys_logs` | `GET /api/logs/<name>?lines=100&before=<line>`, `GET /api/logs/<name>/stream` |
| ComfyUI VRAM free, restart, CLI params & version switch | `sys_comfy_control` | `GET /api/comfyui/params`, `PUT /api/comfyui/params`, `POST /api/comfyui/restart` |
| Headless ComfyUI queue clear or single-item delete | `ui_generate_interrupt` on active canvas | `DELETE /api/comfyui/queue`, `DELETE /api/comfyui/queue/<prompt_id>` |
| Headless background continuous run lifecycle | `ui_generate_submit` on active canvas | `GET /api/generate/background`, `POST /api/generate/background/{start,stop,dismiss}` |
| Media browsing & embedded image/video metadata | `gen_media`, `view_media` | `GET /api/generate/media`, `GET /api/generate/media/metadata?include_workflow=0\|1` |
| Downloads, `1 MB` header probe & local model index | `download_submit`, `download_tasks`, `model_local` | `POST /api/downloads`, `GET /api/local-models`, `GET /api/local-models/<id>` |
| Non-`dashboard` PM2 services (`comfy`, `jupyter`) | `sys_comfy_control` for `comfy` | `POST /api/services/<name>/<start\|stop\|restart>` (`management-agent`/`usage-collector` return `400`; use `/api/tunnel/*` for `cf-tunnel-next`) |
| Scoped HTTP file API (`{workspace}`, `{ComfyUI}`) | `read`, `write`, `edit`, `find`, `grep` | `GET\|PUT /api/files`, `GET /api/files/{stat,raw}`, `POST /api/files/{exists,batch-delete}` |
| JupyterLab token, kernels, sessions & terminals | `ui_navigate` (`route="jupyter"`) | `GET /api/jupyter/{status,token}`, `POST /api/jupyter/kernels/<id>/<restart\|interrupt>`, `POST\|DELETE /api/jupyter/terminals*` |
| SSH daemon & authorized keys | `ui_navigate` (`route="ssh"`) | `GET /api/ssh/status`, `GET\|POST\|DELETE /api/ssh/keys`, `PUT /api/ssh/password-follow`, `POST /api/ssh/{start,stop,restart}` |
| Unmanaged Cloudflare Tunnel / public tunnel lifecycle | `ui_navigate` (`route="tunnel"`) | `GET /api/tunnel/status?refresh=1`; unmanaged (`managed: false`) only: `POST /api/tunnel/{provision,switch,start,stop,restart}`, `PUT /api/tunnel/protocol` |
| Cloud sync (`rclone`) & Desktop Companion WebDAV (`docker` only) | `ui_navigate` (`route="sync"`) | `/api/sync/*`, `GET /api/companion/clients` (HTTP `403` when `runtime == "colab"`) |
| Config export/import & update check | `ui_navigate` (`route="settings"`) | `GET /api/settings/export-config`, `POST /api/settings/import-config`, `GET /api/update/check` |

## Canonical Ports & Key Paths Summary

- **Ports**: `5000` (`0.0.0.0:5000`, PM2 `dashboard`), `8188` (`0.0.0.0:8188`, PM2 `comfy`), `8888` (`0.0.0.0:8888`, PM2 `jupyter`), `127.0.0.1:8688` (Desktop Companion WebDAV child process on `docker` runtime, proxied at `/api/companion/dav/*`), `127.0.0.1:15001` (default loopback Node `agent` child process), and `22` (`sshd`, often mapped to host `2222`; Colab listens on `22` alongside `2222`).
- **Workspace paths**: `$WORKSPACE_ROOT` (`/workspace` on Docker, Managed Cloud, and Windows `wslc`; `/mnt/local-scratch/workspace` or `/content` on Colab), `$WORKSPACE_ROOT/ComfyCarry`, `$WORKSPACE_ROOT/ComfyUI`, `$AGENT_DATA_DIR` (`$WORKSPACE_ROOT/.Pi_Agent`), and `$WORKSPACE_ROOT/{dashboard,comfy,jupyter,tunnel,sync,sshd,agent,setup,deploy,colab-install,management-agent,usage-collector}.log`.
- **Managed Cloud runtime boundary**: When `GET /api/version`, `GET /api/settings`, `GET /api/setup/state`, or `GET /api/tunnel/status` reports `"managed": true` (`$COMFYCARRY_MANAGED=1` in the Agent process), PM2 runs platform daemons `management-agent` and `usage-collector` and `managed_tunnel.py` owns the HTTPS/SSH entry URLs.
- **Colab runtime boundary**: When `GET /api/version` reports `"runtime": "colab"`, `/api/sync/*` and `/api/companion/*` return HTTP `403`, `sync` is omitted from `/api/overview` and `/api/activity`, and persistent folders symlink into `/content/drive/MyDrive/ComfyCarry/`.

## Key Guardrails

- **Prefer built-in and UI tools first**: Use built-in tools (`sys_inspect`, `sys_logs`, `sys_comfy_control`, `sys_plugins`, `gen_get_options`, `gen_get_runs`, `gen_media`, `view_media`, `model_search`, `model_get_remote`, `model_local`, `model_favorites`, `download_submit`, `download_tasks`, `wildcard`, `prompt_library`, `ui_*`) whenever they cover the task so browser view refreshes and async task tracking stay synchronized.
- **Never sever the active Agent session**: Never run `pm2 restart dashboard`, `pm2 stop dashboard`, `pm2 delete dashboard`, `POST /api/services/dashboard/*`, `POST /api/services/agent/*`, `POST /api/agent/stop`, `POST /api/agent/restart`, `POST /api/settings/restart`, or `POST /api/update/apply`, and never kill the Flask `dashboard` or Node `agent` process.
- **Respect Managed Cloud platform controls**: When `"managed": true` (`$COMFYCARRY_MANAGED=1`), never alter tunnel settings (`POST /api/tunnel/*`, `PUT /api/tunnel/*`, `DELETE /api/tunnel/*`, `PATCH /api/tunnel/*` or `cf-tunnel` PM2 commands) and never stop, restart, or touch `management-agent` or `usage-collector`.
- **Restart ComfyUI cleanly**: Restart ComfyUI via `sys_comfy_control(action="restart")` or `POST /api/comfyui/restart` rather than raw `pm2 restart comfy`, preserving `--log $WORKSPACE_ROOT/comfy.log` and pre-restart CLI flag validation.
- **Authenticate without reading secret files**: The ComfyCarry Dashboard stores its `api_key` in `$WORKSPACE_ROOT/.dashboard_env`. For direct `curl` calls to `http://127.0.0.1:${MANAGER_PORT:-5000}/api/...`, send `-H "X-API-Key: $COMFYCARRY_API_KEY"` when `$COMFYCARRY_API_KEY` is present in the environment. Never read, print, or dump `$WORKSPACE_ROOT/.dashboard_env`, `~/.config/rclone/rclone.conf`, `$WORKSPACE_ROOT/ComfyCarry/.civitai_config.json`, or `GET /api/tunnel/config`; if `$COMFYCARRY_API_KEY` is unset and an endpoint returns `401`, direct the user via `ui_navigate`.
- **Protect the CUDA/PyTorch stack**: Never overwrite or upgrade `torch`, `torchvision`, `torchaudio`, or `triton` in shell commands; preserve `$PIP_CONSTRAINT` and `$UV_CONSTRAINT` when set.

## Related Skills

- `comfyui-api` — native ComfyUI (`8188`) REST/WebSocket API, API-format workflow JSON SOP, pre-installed custom nodes, and Docker vs Colab Python dependencies
- `sync-backups-and-companion` — stateless container persistence, `comfycarry-config.json` import/export, `rclone` cloud sync rules, and Desktop Companion WebDAV setup
- `model-selection-and-vram` — hardware-tier VRAM planning, quantization format selection, and ComfyUI startup flag recommendations
