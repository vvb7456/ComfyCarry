# ComfyCarry Port 5000 Internal Endpoints

Operational HTTP contracts on `http://127.0.0.1:5000` (`http://127.0.0.1:${MANAGER_PORT:-5000}`) beyond built-in ComfyCarry Agent tools.

## 1. Authentication & Pre-Setup Gate

- **Credentials**: Protected `/api/*` routes accept `X-API-Key: <key>` or `Authorization: Bearer <key>` (`"api_key"` in JSON `$WORKSPACE_ROOT/.dashboard_env`), a session cookie (`POST /login`), or loopback `X-Agent-Internal-Token` (`127.0.0.1` / `::1`, stripped from `bash` subprocesses).
- **Exempt routes**: `GET /api/version`, `POST /api/companion/connect` (password-verified), `POST /login`, `POST /logout`, static assets, and setup routes before deployment completes.
- **Pre-setup `503` gate**: Until `$WORKSPACE_ROOT/.setup_state.json` has `deploy_completed: true`, non-exempt `/api/*` calls return HTTP `503` (`{"setup_required": true}`). Errors use `{"error_key": "<module>.err.<code>", "error_params": {...}}`.

```bash
API_KEY=$(jq -r '.api_key // empty' "${WORKSPACE_ROOT:-/workspace}/.dashboard_env")
curl -fsS -H "X-API-Key: $API_KEY" \
  "http://127.0.0.1:${MANAGER_PORT:-5000}/api/overview"
```

## 2. System Overview, Version, Storage & Service Logs

Prefer `sys_inspect` and `sys_logs` first. Direct HTTP responses follow these schemas:

- **`GET /api/version`**: Exempt from auth; returns `{"version", "branch", "commit", "managed": <bool>, "gpu_name", "runtime": "docker" | "colab"}` (`"managed": <bool>` is also returned by `GET /api/settings` and `GET /api/setup/state`).
- **`GET /api/overview`**:

| Top-Level Key | Presence | Payload Shape & Semantics |
| :--- | :--- | :--- |
| `system` | Always | Hardware stats (`cpu` with `percent`/`cores`/`freq`/`load`, `gpu` array, `memory`, `swap`, `disk`, `network`, `uptime`, `ts`). |
| `services` | Always | `{"services": [{"name", "status", "pid", "uptime", "restarts", "cpu", "memory", "pm_id"?}, ...]}` — PM2 services (excludes `management-agent` and `usage-collector`) plus synthesized `agent` entry. |
| `comfyui` | Always | `{"online", "version", "pytorch_version", "python_version", "queue_pending", "queue_running", "current_prompt_id", "progress", "port", "pm2_status"?, "pm2_uptime"?, "pm2_restarts"?, "executing", "exec_start_time"?}`. |
| `sync` | `runtime != "colab"` | `{"worker_running", "rules_count", "active_rules"?, "watch_rules"?, "last_log_lines"}` — **omitted when `runtime == "colab"`**. |
| `tunnel` | Always | `{"running", "urls", "configured", "cloudflared", "domain", "subdomain", "effective_status", "tunnel_mode", "status", "pm2_status"?, "public"?}`. |
| `jupyter` | Always | JupyterLab status (`{"online": <bool>, ...}`). |
| `downloads` | Always | `{"active": [...], "active_count": <int>, "queue_count": <int>}` (up to 3 active tasks). |
| `version` | Always | Identical to `GET /api/version`, including `"managed"` and `"runtime"`. |

- **`GET /api/activity`**: Lightweight poll returning `{"comfyui": {...}, "downloads": {...}, "sync"?: {...}}` (`sync` omitted on Colab).
- **`GET /api/system/storage`**: Deduplicated `mounts` + `workspace` usage (`models_by_category`, `output_bytes`, `input_bytes`, `custom_nodes_bytes`, `scan_truncated`; `1.5 s` budget, `30 s` cache, `?refresh=1` forces rescan).
- **Services & logs**: `POST /api/services/<name>/<start|stop|restart>` controls PM2 services such as `jupyter` and `comfy` (`management-agent` and `usage-collector` are rejected with HTTP `400`; prefer `POST /api/comfyui/restart` for `comfy`; **never pass `dashboard` or `agent`**—passing `agent` is not blocked by HTTP `400` and dispatches an Agent stop/restart that kills your active turn; on unmanaged instances, manage Cloudflare Tunnels via `POST /api/tunnel/{start,stop,restart}` rather than `/api/services/cf-tunnel/*` because blue-green tunnel switching renames the active PM2 daemon to `cf-tunnel-next`). `GET /api/logs/<name>?lines=100&before=<line>` and SSE `/stream` read `$WORKSPACE_ROOT/<name>.log`; tunnel logs use `$WORKSPACE_ROOT/tunnel.log` (`/api/tunnel/logs{/stream}`), alongside `/api/{jupyter,sync,ssh,agent}/logs{/stream}`.

## 3. ComfyUI Startup Parameters Contract

Prefer `sys_comfy_control(action="set_params")` for incremental edits. Direct `GET` / `PUT /api/comfyui/params` uses full replacement:

- **`GET /api/comfyui/params`**: Returns `{"schema", "current", "raw_args", "extra_args"}` with `disabled` / `disabled_options` metadata.
- **`PUT /api/comfyui/params`**: Body `{"params": {...}, "extra_args": "<shell_args>"}`:
  - **Strict HTTP `400` validation**: Unknown keys in `params`, booleans, negative/non-finite numbers, malformed `cuda_device`, or invalid `select` options return HTTP `400` (`comfyui.err.invalid_param`).
  - **Auto-prepended & verified**: `--listen 0.0.0.0 --port 8188` are prepended automatically (`--preview-method auto` on default restore; never repeat `--listen` or `--port` in `extra_args`). Validates flags against ComfyUI's CLI parser and checks `SageAttention-2` (`attention: "sage"` or `--use-sage-attention` on `< sm_80` or without `sageattention` returns HTTP `400` before touching PM2).

| Parameter Key | Allowed Values / Type | CLI Flag(s) & Dependency Rules |
| :--- | :--- | :--- |
| `vram` | `"default" \| "gpu-only" \| "highvram" \| "lowvram" \| "novram"` | `--{gpu-only,highvram,lowvram,novram}` |
| `reserve_vram` | Number (float GB `>= 0`; `0` omits) | `--reserve-vram <float>` |
| `vram_headroom` | Number (float GB `>= 0`; `0` omits) | `--vram-headroom <float>` |
| `async_offload` | `"default" \| "on" \| "off"` | `--async-offload` / `--disable-async-offload` |
| `dynamic_vram` | `"default" \| "on" \| "off"` | `--enable-dynamic-vram` / `--disable-dynamic-vram` |
| `cuda_device` | Text (`"0"` or `"0,1"`; `""` omits) | `--cuda-device <indices>` |
| `attention` | `"default" \| "pytorch-cross" \| "split-cross" \| "quad-cross" \| "sage"` | `--use-{pytorch,split,quad}-cross-attention`, `--use-sage-attention` (`sm_80+`) |
| `upcast_attention` | `"default" \| "force" \| "off"` | `--force-upcast-attention` / `--dont-upcast-attention` |
| `disable_xformers` | `"default" \| "disabled"` | `--disable-xformers` |
| `unet_precision` | `"default" \| "fp32" \| "fp16" \| "bf16" \| "fp8_e4m3fn" \| "fp8_e5m2" \| "fp8_e8m0fnu"` | `--{fp32,fp16,bf16,fp8_e4m3fn,fp8_e5m2,fp8_e8m0fnu}-unet` |
| `vae_precision` | `"default" \| "fp32" \| "fp16" \| "bf16" \| "cpu"` | `--{fp32,fp16,bf16,cpu}-vae` |
| `text_enc_precision` | `"default" \| "fp32" \| "fp16" \| "bf16" \| "fp8_e4m3fn" \| "fp8_e5m2"` | `--{fp32,fp16,bf16,fp8_e4m3fn,fp8_e5m2}-text-enc` |
| `fast` | `"default" \| "enabled"` | `--fast` |
| `fp16_intermediates` | `"default" \| "enabled"` | `--fp16-intermediates` |
| `force_channels_last` | `"default" \| "enabled"` | `--force-channels-last` |
| `preview_method` | `"auto" \| "none" \| "latent2rgb" \| "taesd"` | `--preview-method <val>` |
| `preview_size` | Number (int `> 0`; `0` omits) | `--preview-size <int>` (`preview_method != "none"`) |
| `disable_metadata` | `"default" \| "disabled"` | `--disable-metadata` |
| `fast_disk` | `"default" \| "enabled"` | `--fast-disk` |
| `mmap` | `"default" \| "mmap" \| "no_mmap"` | `--mmap-torch-files` / `--disable-mmap` |
| `pinned_memory` | `"default" \| "off"` | `--disable-pinned-memory` |
| `max_upload_size` | Number (int MB `> 0`; `0` omits) | `--max-upload-size <int>` |
| `cache` | `"default" \| "classic" \| "lru" \| "none"` | `--cache-{classic,none}` (`"lru"` via `cache_lru_size`) |
| `cache_lru_size` | Number (int `> 0`; `0` omits) | `--cache-lru <int>` (`cache == "lru"`) |

## 4. Background Continuous Generation

A singleton in-memory runner polls ComfyUI `/queue` every `1 s`, submitting the next round once the queue empties and the prior `prompt_id` lands in `/history`:

- **`GET /api/generate/background`**: `{"state": "idle" | "running", "iteration": <int>, "max_iterations": <int>, "started_at": <float>, "stop_reason": null | {"code", "detail", "error_key", "error_params"}}`.
- **`POST /api/generate/background/start`**: Body `{"payload": <generate_submit_payload>, "policy": {"max_iterations": 0, "min_free_disk_gb": 1}}` (`max_iterations: 0` = unlimited; `min_free_disk_gb` defaults to **`1` GB** on `output/`, **`0`** disables check). Returns HTTP `409` on `queue_busy` or `background_already_running` (and blocks `POST /api/generate/submit` with `409 background_running`). Submits round `1` synchronously, deep-copying `payload` each round with `seed: -1` and `hires_seed: -1`.
- **Raw `POST /api/generate/submit` `model_type` keys**: Backend builders accept 16 keys (`sd15`, `sdxl`, `anima`, `krea2`, `qwen_image21`, `qwen_image21_turbo`, `minimax_h3_image`, `zimage`, `flux1`, `chroma`, `flux2`, `wan22_i2v`, `wan22_t2v`, `wan22_5b`, `minimax_h3`, `minimax_h3_ref`); map UI variants `pony`/`illustrious`/`noobai*` → `sdxl`, `flux2klein*` → `flux2` (`guider_mode: "cfg"`), `flux2dev` → `flux2` (`guider_mode: "basic"`), `flux1_schnell`/`flux1_kontext` → `flux1`, `zimage_turbo` → `zimage`, and `krea2_turbo` → `krea2`.
- **`POST /api/generate/background/stop`**: Idempotent manual stop (bumps epoch → clears queue → interrupts ComfyUI). Sets `state: "idle"`, **`stop_reason: null`**, and `"stopped_comfyui": <bool>` (`false` no-op if `idle`).
- **`POST /api/generate/background/dismiss`**: Clears `stop_reason` to `null`.

| `stop_reason.code` | Trigger Condition |
| :--- | :--- |
| `max_reached` | Reached `policy.max_iterations`. |
| `disk_low` | Output disk free space fell below `policy.min_free_disk_gb`. |
| `file_missing` | Referenced checkpoint, VAE, model, LoRA, `start_frame`, ControlNet/`i2i` image, or face model missing on disk. |
| `exec_error` | ComfyUI node error, `4xx`/`5xx` submit error, or prior `prompt_id` absent from `/history` for `60 s`. |
| `comfy_offline` | ComfyUI `/system_stats` unreachable or submit returned HTTP `503`. |

## 5. Media Browsing, Image/Video Metadata & Header Probing

- **Browse & delete**: `GET /api/generate/media?dir=output|input&subfolder=<rel>&media_type=all|image|video&q=<str>&limit=30&offset=0` (`limit` `1..100`, `mtime` desc) and `POST /api/generate/media/batch-delete` (`{"dir", "paths"}`; regular media files only).
- **Image & video metadata (`GET /api/generate/media/metadata` or `gen_media` `action="read_metadata"`)**:
  - Query: `type=output|input|temp|attachment`, `filename=<name>`, `subfolder=<rel>`, `include_workflow=0|1`.
  - **Images (`.png`, `.jpg`, `.jpeg`, `.webp`, `.bmp`, `.gif`)**: Reads PNG chunks (`prompt`, `workflow`, `parameters`, `Comment`) and JPEG/WebP EXIF (`ImageDescription`/`Make`/`Model` `Prompt:`/`Workflow:` + `UserComment` `UNICODE`/`ASCII`/`JIS` 8-byte headers) → `media_type: "image"`, `image_format`, `width`, `height`, `size`, `metadata_format`.
  - **Videos (`.mp4`, `.webm`, `.mov`, `.mkv`, `.avi`, `.m4v`)**: Reads `ffprobe` container `format.tags` (`prompt`, `workflow`, `comment`, `description`) → `media_type: "video"`, `video_format`, `size`, `metadata_format`, `width`, `height`, `duration_sec`, `fps`, `video_codec`, `has_audio`, `audio_codec`, `audio_sample_rate`, `audio_channels`.
  - **`metadata_format`**: `"comfyui" | "a1111" | "text" | "none"`. Default `include_workflow=0` omits UI `workflow` JSON (`has_workflow: true` + `note` if layout-only); `include_workflow=1` includes `workflow`. Streaming/frames: `GET /api/comfyui/view` (`Range` / `206`), `GET /api/comfyui/video-info`, `GET /api/comfyui/video-thumb` (`frames`, `timestamp`).
- **Safetensors & GGUF header inspection**:
  - **Local headers (`model_local`, `gen_get_options`, `GET /api/local-models`, `GET /api/local-models/<id>`, `POST /api/local-models/<id>/enrich`)**: Reads `.safetensors`/`.sft`/`.gguf` headers on disk without loading weights to detect architecture, `checkpoint` vs `split` packaging, Union ControlNet / `model_patches` loader type, and `__metadata__` trigger words.
  - **Remote `1 MB` probe (`download_submit` / `POST /api/downloads`, `source: "civitai"`)**: For ambiguous non-SD 1.5/SDXL `.safetensors`/`.sft` `Checkpoint` files or any `.gguf`, streams `Range: bytes=0-1048575` (`8 s` timeout, URL query token without `Authorization` header to avoid S3/R2 `307` dual-auth `400`, `1 MB` cutoff on `200`/`206`) to classify `checkpoints` vs `diffusion_models` and `unet_gguf` vs `clip_gguf`; upstream `ComfyUI-GGUF` loaders scan `models/diffusion_models/` and `models/text_encoders/` by default. Upstream `401` returns HTTP **`403`** (`dl_probe_auth`, `probe_auth: true`); other probe failures or unprobed ambiguous types return HTTP **`409`** (`needs_classification: true`, `pending_files`, `dir_options`) for resubmission with `dir_keys: {"<filename>": "<dir_key>"}`.

## 6. Headless Queue, Files, Jupyter, SSH, Tunnel & Settings

| Module | Endpoints & Methods | Key Operational Notes & Guardrails |
| :--- | :--- | :--- |
| **Queue & SSE** | `GET\|DELETE /api/comfyui/queue`, `DELETE /api/comfyui/queue/<prompt_id>`, `POST /api/comfyui/interrupt`, `GET /api/comfyui/events` | `interrupt` also stops background runs; `DELETE /api/comfyui/queue*` edits queue headlessly. |
| **Files API** | `GET\|PUT /api/files`, `GET /api/files/{stat,raw}`, `POST /api/files/{exists,batch-delete}` | `{workspace}` / `{ComfyUI}` only. `GET` `<= 10 MB` (`?binary=1` → `content_base64`); `PUT` takes `content`/`content_base64`, `mkdir`, `backup`, `mode`; `exists` `<= 200` paths; `batch-delete` takes `recursive` & `companions`; `raw` sandboxes HTML/SVG. |
| **JupyterLab** | `GET /api/jupyter/{status,token}`, `POST /api/jupyter/{start,stop,restart}`, `POST /api/jupyter/kernels/<id>/<restart\|interrupt>`, `DELETE /api/jupyter/sessions/<id>`, `POST\|DELETE /api/jupyter/terminals*` | Proxies kernel, session, and terminal control to port `8888`. |
| **SSH** | `GET /api/ssh/status`, `GET\|POST\|DELETE /api/ssh/keys`, `PUT /api/ssh/password-follow`, `POST /api/ssh/{start,stop,restart}` | Manages `authorized_keys`, `sshd`, and dashboard-linked SSH password mode. |
| **Tunnel** | `GET /api/tunnel/status?refresh=1`, `POST /api/tunnel/{validate,provision,teardown,start,stop,restart,switch}`, `GET /api/tunnel/switch/status`, `POST /api/tunnel/public/{enable,disable}`, `GET /api/tunnel/public/status`, `GET\|PUT /api/tunnel/public/subdomain`, `PUT /api/tunnel/protocol`, `POST\|DELETE\|PATCH /api/tunnel/services*` | `GET /api/tunnel/status` includes `"managed": true`, `"instance_id"`, and platform `"urls"` on Managed Cloud. **All `POST`/`PUT`/`DELETE`/`PATCH /api/tunnel/*` mutations are unmanaged-only (`managed: false`)**—never modify tunnel state when `managed: true`. `protocol`: `auto`, `http2`, `quic` (restart tunnel to apply). |
| **Settings & Update** | `GET /api/settings`, `GET /api/settings/export-config`, `POST /api/settings/import-config`, `PUT /api/settings/{password,civitai-key}`, `POST /api/settings/{api-key,reinitialize}`, `PATCH /api/settings/civitai-nsfw`, `GET\|PATCH /api/agent/config`, `GET\|PUT /api/agent/agents-md`, `GET /api/update/check` | `GET /api/settings` includes `"managed": <bool>`; `import-config` strips `tunnel_mode` and `cf_*` when `managed: true`. `reinitialize` resets setup state and ComfyUI (pass `{"keep_models": true}` to preserve `models/`, `input/`, and `output/`). Never call `POST /api/update/apply` (restarts `dashboard`). |
| **Sync & Desktop Companion** | `/api/sync/*`, `/api/companion/*` | Active on `runtime == "docker"`; HTTP **`403`** across all routes on `runtime == "colab"`. See `sync-backups-and-companion`. |
