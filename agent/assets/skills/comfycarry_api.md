---
name: comfycarry-api
description: Internal ComfyCarry HTTP endpoints beyond native tools and key container paths.
modes: bash
---

# ComfyCarry Panel API & Container Reference (Bash Mode)

Base URL: `http://127.0.0.1:5000` (inside container).
Prefer ComfyCarry's native tools (`sys_inspect`, `sys_logs`, `sys_plugins`, `sys_comfy_control`, `model_local`, `download_submit`, `download_tasks`) whenever they cover the task.
When calling internal HTTP endpoints directly, send `X-API-Key: $COMFYCARRY_API_KEY` if `$COMFYCARRY_API_KEY` is present in the environment. Do not read or print `.dashboard_env`, `rclone.conf`, or any secret values.

## Safety Rules
- Never run `pm2 restart dashboard`, `pm2 stop dashboard`, `pm2 delete dashboard`, or kill the `dashboard` / Node agent process—doing so immediately severs this session.
- Always restart ComfyUI via the `sys_comfy_control` tool (or `POST /api/comfyui/restart`).

## Key Paths
- Workspace root: `$WORKSPACE_ROOT` (typically `/workspace`, or `/content` on Colab)
- Panel installation: `$WORKSPACE_ROOT/ComfyCarry`
- Logs: `$WORKSPACE_ROOT/{dashboard,comfy,jupyter,tunnel,sync,sshd,agent}.log`
- Agent data & user rules: `$AGENT_DATA_DIR` (typically `$WORKSPACE_ROOT/.Pi_Agent`)

## Endpoints Beyond Native Tools
- **ComfyUI queue bulk delete**: `DELETE /api/comfyui/queue`, `DELETE /api/comfyui/queue/<prompt_id>` (use `sys_comfy_control` for start/stop/restart/free/params/version switch)
- **PM2 services** (never `dashboard`): `POST /api/services/<name>/<start|stop|restart>` (for `comfy`, `jupyter`, etc.)
- **Workspace file API**: `GET/PUT /api/files`, `GET /api/files/stat`, `POST /api/files/batch-delete`
- **Sync / rclone**: `GET /api/sync/status`, `POST /api/sync/rules/run`, `POST /api/sync/worker/restart`
- **Tunnel** (unmanaged instances only): `GET /api/tunnel/status`, `POST /api/tunnel/restart`, `GET /api/tunnel/logs`
