# ComfyCarry Panel API & Container Reference (Bash Mode)

Base URL: `http://127.0.0.1:5000` (inside container).
Auth header for internal requests: check `$COMFYCARRY_API_KEY` or read `/workspace/.dashboard_env` (`api_key`) and send `X-API-Key: <key>`.

## Safety Rules
- **NEVER** run `pm2 restart dashboard`, `pm2 stop dashboard`, `pm2 delete dashboard`, or kill the `dashboard` / `node` agent process — doing so will immediately sever this session.
- Use `POST /api/comfyui/restart` or `POST /api/services/comfy/restart` to restart ComfyUI safely.

## Important Paths
- Panel installation: `/workspace/ComfyCarry`
- Panel config: `/workspace/.dashboard_env` (do not hand-edit while dashboard is writing unless necessary; prefer HTTP APIs)
- Logs: `/workspace/{dashboard,comfy,jupyter,tunnel,sync,sshd,agent}.log`
- Agent data: `/workspace/.Pi_Agent/`

## High-Value Endpoints (Beyond Native Mode)
- **ComfyUI control**: `POST /api/comfyui/restart`, `PUT /api/comfyui/params`, `POST /api/comfyui/switch`, `DELETE /api/comfyui/queue`, `DELETE /api/comfyui/queue/<prompt_id>`
- **PM2 services**: `POST /api/services/<name>/<start|stop|restart>` (allowed for `comfy`, `jupyter`, etc.; NEVER `dashboard`)
- **Plugins (ComfyUI Manager)**: `GET /api/plugins/available`, `POST /api/plugins/install`, `POST /api/plugins/install-git`, `POST /api/plugins/update`, `POST /api/plugins/enable`, `POST /api/plugins/disable`, `POST /api/plugins/uninstall`
- **Local model deletion**: `DELETE /api/local-models/<local_model_id>`
- **Workspace files**: `GET/PUT /api/files`, `GET /api/files/stat`, `POST /api/files/batch-delete`
- **Sync / rclone**: `GET /api/sync/status`, `POST /api/sync/rules/run`, `POST /api/sync/worker/restart`
- **Tunnel**: `GET /api/tunnel/status`, `POST /api/tunnel/restart`, `GET /api/tunnel/logs`
- **System hardware & storage**: `GET /api/system/stats`, `GET /api/system/storage`, `GET /api/overview`
