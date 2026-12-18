# Local Config Snapshots & rclone Cloud Storage Sync

Configure `comfycarry-config.json` export/import snapshots, environment resets, rclone remotes, headless OAuth callbacks, sync rule presets, and sequential worker queue jobs.

## 1. Local Config Export, Import & Environment Reset

`GET /api/settings/export-config` downloads `comfycarry-config.json` (`_version: 1`, `_exported_at`). `POST /api/settings/import-config` restores it during Setup Wizard Step 1 or from Settings after deployment.

### Exported Fields & Import Side Effects

| JSON Key | Export Source | Import Restoration Behavior & Guardrails |
| :--- | :--- | :--- |
| `password` | Active Dashboard password | Updates Dashboard password and restarts the internal Desktop Companion WebDAV daemon to sync Basic Auth; Linux `root` password updates only if `ssh_pw_follow` is applied. |
| `api_key` | Instance key (`cc-...`) | Overwrites `api_key` in `{workspace}/.dashboard_env`. |
| `civitai_token` | `{workspace}/ComfyCarry/.civitai_config.json` | Writes `.civitai_config.json` for authenticated CivitAI downloads. |
| `civitai_nsfw_level`, `civitai_nsfw_blur` | `1..31` bitmask & boolean | Restores CivitAI browsing bitmask (`1`=PG, `2`=PG13, `4`=R, `8`=X, `16`=XXX) and blur toggle. |
| `rclone_config_base64` | Base64 `~/.config/rclone/rclone.conf`; omitted in Colab | Decodes to `~/.config/rclone/rclone.conf` with `chmod 600`, restoring credentials and `cc_root_dir`; stripped in Colab. |
| `sync_rules`, `sync_settings` | `{workspace}/.sync_rules.json` & `.sync_settings.json`; omitted in Colab | Validates and writes `.sync_rules.json` and `.sync_settings.json`; stripped in Colab. |
| `extra_plugins`, `disabled_default_plugins` | Live `{ComfyUI}/custom_nodes` scan | Toggles non-required default plugins via `.disabled` suffix; post-setup, clones missing Git repos (`git clone --recursive`, `180 s` timeout) and runs `pip install --no-cache-dir -r requirements.txt` (`300 s` timeout) in background, returning `plugins_installing` and `comfyui_restart_needed: true`. |
| `comfyui_args` | Custom ComfyUI CLI flags | Saves flags and sets `comfyui_restart_needed: true`; restart ComfyUI to apply. |
| `ssh_keys`, `ssh_pw_follow` | Public keys list & follow boolean | Restores keys and applies `ssh_pw_follow`. Lockout protection: importing `ssh_pw_follow: false` with no valid SSH public keys saves only the flag without editing `sshd_config`, recording a lockout notice in `errors`. |
| `tunnel_mode`, `cf_*` | Custom Cloudflare Tunnel fields (`cf_api_token`, `cf_domain`, `cf_subdomain`, `cf_custom_services`, `cf_suffix_overrides`, `cf_protocol`) | `tunnel_mode: "public"` is never exported or imported. Importing onto a Managed Cloud (`managed: true`) instance strips `tunnel_mode`, `public_tunnel_subdomain`, and all `cf_*` fields so platform-managed entry routing is preserved. |
| `agent_config`, `agent_agents_md` | Unmasked AI config when non-default; `.Pi_Agent/AGENTS.md` when non-empty | Full replacement of `agent_config` with live Agent reload, and writes `.Pi_Agent/AGENTS.md`. Excludes `.Pi_Agent/skills/`. |
| `prompt_settings`, `prompt_history`, `favorites` | Prompt prefs, history & favorites | Full replacement of prompt preferences, prompt history, and saved favorites. |
| `generate_state`, `generate_model_hashes` | Generate panel form state & model SHA-256 map | Full replacement—omitting `generate_state` clears current state. On export, `generate_model_hashes` unions disk-scanned SHA-256 hashes with stored imported hashes so multi-hop migrations keep missing model fingerprints for `POST /api/generate/import-check`. |

- **Three-tier custom node Git URL resolution**: To capture ZIP-installed ComfyUI-Manager nodes lacking `.git`, export resolves each non-default plugin URL via `.git/config` `remote.origin.url` → `pyproject.toml` `[project.urls]` or `[tool.comfy]` → local plugin repo map recorded during ComfyCarry installs.
- **Environment reset (`POST /api/settings/reinitialize`)**: Pass `{"keep_models": true}` to return to the Setup Wizard while keeping downloaded assets. Stops the sync worker, deletes the `comfy` PM2 process, preserves `{ComfyUI}/models`, `{ComfyUI}/input`, and `{ComfyUI}/output` in place while removing remaining `{ComfyUI}` files, deletes `cloud_sync.sh`, `.sync_rules.json`, `.sync_settings.json`, and `rclone.conf`, and resets `.setup_state.json` except `system_deps` and `pytorch` completion flags.

## 2. rclone Providers, Anchor Directories & Headless OAuth

All `/api/sync/*` and `/api/setup/remotes*` routes require Docker or standard Linux runtimes and return HTTP `403` in Google Colab runtime (`runtime: "colab"`).

### Supported Cloud Storage Providers

| Provider `type` | Display Name | Key Parameters | Operational Guidance |
| :--- | :--- | :--- | :--- |
| `drive` | Google Drive | OAuth `token`; optional `client_id`, `client_secret`, `team_drive` | Supports My Drive and Shared Drives (`/api/sync/remotes/oauth/drives`). High small-file rates can hit Google `403 rateLimitExceeded`; supply a custom `client_id` and `client_secret` to avoid shared-quota limits. |
| `onedrive` | OneDrive | OAuth `token`, `drive_id`, `drive_type` | Enumerates personal default drive and business SharePoint libraries via `/api/sync/remotes/oauth/drives`. |
| `dropbox` | Dropbox | OAuth `token` | Case-insensitive storage; avoid filenames differing only by case. |
| `s3` | S3 / Cloudflare R2 | `provider` (`Cloudflare`, `AWS`, `Minio`, `DigitalOcean`, `Wasabi`, `Other`), `access_key_id`, `secret_access_key`, `endpoint`, `acl` | Best for multi-GB weights; Cloudflare R2 has zero egress fees and no personal-drive throttling. Every S3 `remote_path` must start with `bucket` as its first segment. |
| `webdav` | WebDAV | `url`, `user`, `pass`, `vendor` (`other`, `nextcloud`, `owncloud`, `sharepoint`) | Fits Alist, OpenList, Nextcloud, and NAS shares; rclone obscures `pass` automatically. |
| `sftp` | SFTP | `host`, `port` (`22`), `user`, `pass` or `key_file` | Direct SSH transfer between Linux hosts; preserves a leading `/` in `remote_path` for absolute server paths. |

- **Mandatory remote anchor (`root_dir` / `cc_root_dir`)**: Every remote requires a non-empty top-level `root_dir`, stored in `rclone.conf` as `cc_root_dir`. Storage roots (empty, `.`, `/`) and `..` segments are rejected. Preset paths append beneath `root_dir`, with `bucket` prepended before `root_dir` on `s3`.

### Headless Container OAuth Paste-Callback Flow

Because `rclone authorize` listens on `http://127.0.0.1:53682` inside the remote container, OAuth providers (`drive`, `onedrive`, `dropbox`) use a paste-callback relay:

1. **Start**: `POST /api/sync/remotes/oauth/start` with `{"type": "drive" | "onedrive" | "dropbox", "client_id"?, "client_secret"?}`.
2. **Authorize**: Poll `GET /api/sync/remotes/oauth/status` (`idle` → `starting` → `url_ready`) and open `provider_url` in the user's local browser.
3. **Copy callback URL**: After approval, the browser redirects to `http://127.0.0.1:53682/?code=...&state=...` and fails to connect locally—expected behavior. Copy the full address bar URL.
4. **Paste**: Submit `POST /api/sync/remotes/oauth/paste` with `{"url": "<copied_callback_url>"}` and poll status (`exchanging` → `done`, `600 s` timeout; `POST /api/sync/remotes/oauth/cancel` aborts).
5. **Select drive & save**: Query `GET /api/sync/remotes/oauth/drives` for `drive` or `onedrive` if needed, then call `POST /api/sync/remotes` with `oauth: true`, `name`, `type`, `root_dir`, and `params`, which verifies connectivity via `rclone lsf <name>: --max-depth 1 --dirs-only` (whereas `POST /api/setup/remotes` in the Setup Wizard saves only to `wizard_draft` without running `rclone lsf`).

- **Staged directory browsing**: Before saving a remote, pass `staged` to `POST /api/sync/remotes/browse` or `POST /api/sync/remotes/mkdir` as an object—never a boolean—using `{"wizard": true}`, `{"oauth": true, "params": {...}}`, or `{"type": "<provider>", "params": {...}}`.

## 3. Sync Rules, Built-In Presets & Worker Queue

Each rule in `PUT /api/sync/rules` contains `id`, `name`, `remote` (`^[a-zA-Z0-9_-]+$`), non-empty `remote_path`, `local_path`, `direction` (`pull` | `push`), `method` (`copy` | `sync` | `move`), `trigger` (`manual` | `deploy` | `watch`), `enabled` (boolean), and `filters` (ordered rclone `--filter` rules). `local_path` must resolve inside `{workspace}` or `{ComfyUI}`, cannot target `{workspace}` root itself, and supports `{ComfyUI}` and `{workspace}` placeholders.

### Built-In Preset Rule Templates

| Preset ID | Direction | Method | Trigger | Local Path & Remote Subpath Under `root_dir` |
| :--- | :---: | :---: | :---: | :--- |
| `tpl-pull-models` | `pull` | `copy` | `deploy` | `{ComfyUI}/models` ← `models` |
| `tpl-pull-misc` | `pull` | `copy` | `deploy` | `{ComfyUI}/user/default/workflows` ← `workflows`; `{ComfyUI}/wildcards` ← `wildcards`; `{ComfyUI}/input` ← `input` |
| `tpl-push-models` | `push` | `copy` | `manual` | `{ComfyUI}/models` → `models` |
| `tpl-push-misc` | `push` | `copy` | `manual` | `{ComfyUI}/user/default/workflows` → `workflows`; `{ComfyUI}/wildcards` → `wildcards`; `{ComfyUI}/input` → `input` |
| `tpl-push-output` | `push` | `move` | `watch` | `{ComfyUI}/output` → `output`; filters `+ *.{png,jpg,jpeg,webp,gif,bmp,tiff,tif,mp4,mov,webm,mkv,avi}`, `- .*/**`, `- *` |
| `tpl-push-output-copy` | `push` | `copy` | `watch` | `{ComfyUI}/output` → `output`; same media filter while keeping local files for web Generate History |

### Sequential Queue, Watch Scheduler & Job Controls

- **Single FIFO executor**: All `manual`, `deploy`, and `watch` jobs run sequentially on one worker thread to prevent concurrent `rclone` conflicts.
- **Flags & timeout**: Runs `--transfers 4 -v --use-json-log --stats-one-line` with a `600 s` per-rule timeout (`rule_timeout` on expiry).
- **Upload stabilization (`min_age`)**: `push` rules add `--min-age <min_age>s` (default `30 s` via `PATCH /api/sync/settings`) so active MP4 encodes or large images finish writing before upload.
- **Watch loop (`watch_interval`)**: Runs automatically whenever any enabled `watch` rule exists, polling every `watch_interval` seconds (default `60 s`, min `5 s`) in `copy` → `sync` → `move` order. Skips `push` rules with no non-hidden local files and skips queuing while a prior `watch` job is active; new outputs typically upload within `min_age + watch_interval` (~`90 s`).
- **Empty watch pruning**: Successful `watch` jobs with `transfers == 0`, `deletes == 0`, and `errors == 0` are immediately purged from job history; `sync` runs with `deletes > 0` are retained.
- **Cancel vs Interrupt**: `POST /api/sync/jobs/<job_id>/cancel` cancels `queued` jobs only (`409` if running). `POST /api/sync/jobs/<job_id>/interrupt` terminates the active `running` subprocess without dropping queued jobs or stopping the watch loop.

## 4. Config & Sync HTTP API Reference

| Category | Method & Endpoint | Purpose & Key Notes |
| :--- | :--- | :--- |
| Config & Reset | `GET /api/settings/export-config`<br>`POST /api/settings/import-config`<br>`POST /api/generate/import-check`<br>`POST /api/settings/reinitialize` | Export `comfycarry-config.json`; import config snapshot; check missing models via SHA-256 map; reset instance (`{"keep_models": true \| false}`). |
| Remotes & Browsing | `GET /api/sync/remote-types`<br>`GET /api/sync/remotes`<br>`POST /api/sync/remotes`<br>`DELETE /api/sync/remotes/<name>`<br>`POST /api/sync/remotes/browse`<br>`POST /api/sync/remotes/mkdir`<br>`POST /api/sync/local/browse`<br>`GET /api/sync/storage` | List provider schemas; list, save, or delete remotes (`DELETE` also removes referencing rules and returns `rules_removed`); browse/mkdir remotes with optional `staged` object; browse local dirs; query remote quota. |
| Headless OAuth | `POST /api/sync/remotes/oauth/start`<br>`GET /api/sync/remotes/oauth/status`<br>`POST /api/sync/remotes/oauth/paste`<br>`GET /api/sync/remotes/oauth/drives`<br>`POST /api/sync/remotes/oauth/cancel` | Start `rclone authorize`, poll `provider_url`, submit pasted `127.0.0.1:53682` callback URL, list Shared Drives / OneDrive libraries, or cancel. Wizard drafts use `POST /api/setup/remotes` and `DELETE /api/setup/remotes/<name>`. |
| Rules & Jobs | `GET /api/sync/status`<br>`PUT /api/sync/rules`<br>`POST /api/sync/rules/run`<br>`GET /api/sync/jobs`<br>`GET /api/sync/jobs/<job_id>`<br>`POST /api/sync/jobs/<job_id>/cancel`<br>`POST /api/sync/jobs/<job_id>/interrupt` | Read status, rules, and templates; save rules; enqueue one rule (`{"rule_id": "..."}`) or all enabled `deploy` rules (`{}`); inspect jobs; cancel `queued` or interrupt `running` job. |
| Settings, Worker & Logs | `GET /api/sync/settings`<br>`PATCH /api/sync/settings`<br>`POST /api/sync/worker/start`<br>`POST /api/sync/worker/stop`<br>`POST /api/sync/worker/restart`<br>`GET /api/sync/logs`<br>`GET /api/sync/logs/stream` | Read/update `min_age` and `watch_interval`; start, stop, or restart the `watch` scheduler without killing an active transfer; read or stream SSE sync logs. |
