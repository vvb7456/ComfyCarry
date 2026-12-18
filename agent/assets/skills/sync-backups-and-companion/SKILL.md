---
name: sync-backups-and-companion
description: Persist and migrate ComfyCarry settings, models, workflows, and outputs across stateless containers. Use when exporting or importing comfycarry-config.json, configuring rclone remotes, headless OAuth, or sync rules, troubleshooting Desktop Companion WebDAV, or checking Colab Google Drive symlinks.
modes: all
---

# Stateless Persistence, Cloud Sync & Desktop Companion

Manage configuration snapshots, bulk cloud sync, and local media pull across stateless ComfyCarry containers and ephemeral GPU runtimes.

## Bundled References

Load on demand via `read_skill("sync-backups-and-companion", "<path>")`:

| Reference Path | Load When You Need |
| :--- | :--- |
| `references/config-and-rclone.md` | `comfycarry-config.json` export/import schema and side effects, environment reset, rclone providers, headless OAuth paste-callback flow, sync rule presets, sequential worker queue, and `/api/sync/*` endpoints. |
| `references/companion-webdav.md` | ComfyCarry Desktop Companion handshake, internal WebDAV daemon and WSGI streaming proxy architecture, Windows client setup, and HTTP error triage. |

## Three-Layer Persistence Model

| Persistence Layer | Target Medium | Covered Assets | Excluded Assets | Trigger & Runtime Scope |
| :--- | :--- | :--- | :--- | :--- |
| Local Config Snapshot (`comfycarry-config.json`) | Browser JSON file | Dashboard password, `api_key`, CivitAI token & NSFW prefs, ComfyUI args, custom node repos, Base64 `rclone.conf` & sync rules, SSH keys & follow flag, non-public tunnel config, AI assistant config & `AGENTS.md`, prompt history, favorites, `generate_state` & `generate_model_hashes`. | Model weights, `input/` & `output/` media, workflow `.json` files, `.Pi_Agent/skills/` custom skills, SQLite run history, public tunnel state. | Manual export (`GET /api/settings/export-config`) and wizard or Settings import (`POST /api/settings/import-config`); all runtimes. |
| rclone Cloud Storage Sync | Google Drive, OneDrive, Dropbox, S3 / Cloudflare R2, WebDAV, SFTP | `{ComfyUI}/models`, `{ComfyUI}/user/default/workflows`, `{ComfyUI}/wildcards`, `{ComfyUI}/input`, `{ComfyUI}/output`, and custom `{workspace}` or `{ComfyUI}` subdirectories. | Dashboard password, SSH keys, AI assistant credentials, and Dashboard SQLite state. | `deploy` pull after wizard setup, `watch` periodic push, or `manual` runs; Docker and non-Colab Linux runtimes only. |
| Desktop Companion WebDAV | Windows PC local disk via `/api/companion/dav` | Generated images and videos under `{ComfyUI}/output`, including date and architecture subfolders. | Model weights, workflows, `input/` assets, and Dashboard settings; one-way pull only. | Windows client background polling with `copy` or `move` rules; Docker and non-Colab Linux runtimes only. |

## Container Filesystem Survival Boundaries

| Path Scope | Representative Paths | Restart & Panel Update | `POST /api/settings/reinitialize` | Container Rebuild / Destruction |
| :--- | :--- | :--- | :--- | :--- |
| Workspace state (`{workspace}`, default `/workspace`) | `.dashboard_env`, `.comfycarry.db`, `.setup_state.json`, `.sync_rules.json`, `.sync_settings.json`, `.Pi_Agent/`, `~/.config/rclone/rclone.conf` | Preserved in place. | Deletes `.sync_rules.json`, `.sync_settings.json`, `rclone.conf`; resets `.setup_state.json` except `system_deps` and `pytorch`. | Lost unless persistent volume is reused; export `comfycarry-config.json` and `.Pi_Agent/skills/` first. |
| Panel bundle (`{workspace}/ComfyCarry/`) | `comfycarry/`, `comfycarry_ws_broadcast/`, `data/` (`comfycarry-prompt-library.db`), `static/dist/`, `workspace_manager.py`, `.civitai_config.json` | Package dirs and entry files swap atomically on release updates; `.civitai_config.json` stays intact. | Untouched. | Re-extracted from release archive on boot; restore CivitAI token via `comfycarry-config.json`. |
| ComfyUI runtime (`{ComfyUI}`, default `/workspace/ComfyUI`) | `models/`, `output/`, `input/`, `user/default/workflows/`, `wildcards/`, `custom_nodes/` | Preserved in place. | `keep_models: true` preserves `models/`, `input/`, and `output/` in place while removing `custom_nodes/` and `user/`; `false` deletes `{ComfyUI}`. | Lost unless volume-mounted or synced via rclone / Desktop Companion. |

- **Windows `wslc` isolation**: Running Windows `wslc` as a standard user vs Administrator mounts separate virtual disks; export `comfycarry-config.json` and sync assets before switching privilege levels.

## Colab Runtime Persistence Behavior

- **Runtime detection**: Google Colab reports `runtime: "colab"` in `GET /api/version`, detected via `COMFYCARRY_RUNTIME=colab` or `/opt/.comfycarry-prebuilt`, with `{workspace}` at `/mnt/local-scratch/workspace` or `/content`.
- **rclone and WebDAV disabled**: Colab omits rclone and never starts the sync worker or Desktop Companion WebDAV daemon. `/api/sync/*`, `/api/companion/*`, `/api/companion/dav*`, and `/api/setup/remotes*` return HTTP `403`.
- **Config and UI adaptation**: Config export omits `rclone_config_base64`, `sync_rules`, and `sync_settings`, and config import strips them. `/api/overview` and `/api/activity` omit `sync`, and `/sync` redirects to `/dashboard`.
- **Google Drive symlinks**: When `DRIVE_MOUNT=true` and `/content/drive/MyDrive` is mounted, `{ComfyUI}/models`, `output`, `input`, `user/default/workflows`, and `wildcards` symlink into `/content/drive/MyDrive/ComfyCarry/`.

## Agent Mode Routing

- **Native mode**: No write tools exist for `/api/sync/*` or `/api/settings/import-config`; inspect state via `sys_inspect(sections=["ops"], ops_sections=["sync", "settings"])` and `sys_logs(service="sync")`, and open UI pages via `ui_navigate(route="sync", tab="sync")`, `ui_navigate(route="sync", tab="clients")`, or `ui_navigate(route="settings")`.
- **Bash mode**: Call `http://127.0.0.1:5000/api/...`, adding `-H "X-API-Key: $COMFYCARRY_API_KEY"` when `$COMFYCARRY_API_KEY` is present in the environment; if unset and an endpoint returns HTTP `401`, guide the user via `ui_navigate`.

## Key Guardrails

- **Never read or print secret credential files**: Never read, inspect, or output `.dashboard_env`, `~/.config/rclone/rclone.conf`, or `.civitai_config.json`.
- **Prefer `method: "copy"` over `method: "sync"`**: Combining `direction: "push"` with `method: "sync"` deletes remote files absent locally—an empty local `models/` wipes the remote backup.
- **Restart ComfyUI after plugin or arg imports**: When `POST /api/settings/import-config` returns `comfyui_restart_needed: true` or `plugins_installing > 0`, wait for background installs to finish before running `sys_comfy_control(action="restart")`.
- **Point Desktop Companion to port `5000`, never `8188`**: Enter the ComfyCarry Dashboard URL on port `5000` or its panel tunnel domain in `ComfyCarry.exe`, never native ComfyUI (`8188`).

## Related Skills

- `comfycarry-api` — port `5000` operational endpoints, service controls, and Docker vs Colab runtime layout
- `comfyui-api` — native ComfyUI (`8188`) workflow execution and custom node inspection
- `model-selection-and-vram` — selecting quantized model weights before downloading or syncing checkpoints
