---
name: comfyui-api
description: Operate and debug native ComfyUI on port 8188 in Bash mode across REST/WebSocket APIs, prompt JSON, and custom nodes. Use when querying /object_info schemas, submitting custom workflows to /prompt outside the Generate panel, or fixing custom node and Docker vs Colab Python dependency errors.
modes: bash
---

# ComfyUI Native API & Runtime Debugging

Operate ComfyUI directly on `http://127.0.0.1:8188`, build and validate raw API-format workflows beyond the Generate panel, and troubleshoot custom nodes or Python dependencies in Bash mode. Prefer built-in ComfyCarry tools (`ui_generate_*`, `sys_comfy_control`, `sys_plugins`, `sys_logs`, `model_*`) first whenever they cover the task so panel state and background task tracking stay synchronized.

## Bundled References

Load on demand via `read_skill("comfyui-api", "<path>")`:

| Reference Path | Load When You Need |
| :--- | :--- |
| `references/endpoints-and-workflow-sop.md` | Full port `8188` REST and WebSocket schemas, UI-format vs API-format JSON structure, custom workflow authoring SOP, and per-architecture sampler, scheduler, and loader defaults. |
| `references/custom-nodes-and-env.md` | Pre-installed required and optional custom node inventory, Docker vs Google Colab Python and `SageAttention-2` runtime differences, PyTorch-safe `pip` commands, and `cv2` or `onnxruntime` conflict fixes. |

## Runtime Layout & Connection Baseline

| Item | Path / Endpoint | Runtime Notes |
| :--- | :--- | :--- |
| HTTP Base URL | `http://127.0.0.1:8188` | Local loopback inside container or Colab instance; no authentication header required. |
| WebSocket URL | `ws://127.0.0.1:8188/ws?clientId=<uuid>` | Query key uses camelCase `clientId`; `POST /prompt` body uses snake_case `client_id`. |
| Python Binary | `$COMFYCARRY_PYTHON` | Docker uses `/usr/bin/python3.13` symlinked at `/usr/local/bin/python3`; Colab uses host `python3`. |
| ComfyUI Root | `$COMFYUI_DIR` | Defaults to `$WORKSPACE_ROOT/ComfyUI`: `/workspace/ComfyUI` in Docker; `/mnt/local-scratch/workspace/ComfyUI` or `/content/ComfyUI` in Colab. |
| Model Folders | `$COMFYUI_DIR/models/<category>/` | Key dirs: `checkpoints`, `diffusion_models`, `loras`, `vae`, `text_encoders`, `clip`, `controlnet`, `model_patches`, `upscale_models`, `embeddings`, `sams`, `ultralytics`, `Aura-SR`, `SEEDVR2` (disk paths use uppercase `Aura-SR` and `SEEDVR2`, while `GET /models/<folder>` uses lowercase `aura-sr` and `seedvr2`). ComfyCarry also creates `unet_gguf` and `clip_gguf` for CivitAI `.gguf` classification, whereas upstream `ComfyUI-GGUF` scans `diffusion_models`/`unet` and `text_encoders`/`clip` by default unless `extra_model_paths.yaml` maps `unet_gguf`/`clip_gguf`—always verify via `GET /models/unet_gguf` and `GET /models/clip_gguf`. |
| Custom Nodes | `$COMFYUI_DIR/custom_nodes/` | Directories ending in `.disabled` are skipped on startup. |
| Media & Assets | `$COMFYUI_DIR/{output,input,temp}` | Workflows: `$COMFYUI_DIR/user/default/workflows/`; wildcards: `$COMFYUI_DIR/wildcards/`. On Colab with Google Drive mount, `models`, `output`, `input`, `workflows`, and `wildcards` symlink to `/content/drive/MyDrive/ComfyCarry/...`. |
| ComfyUI Log | `$WORKSPACE_ROOT/comfy.log` | Check `sys_logs(service="comfy")` first; read file directly only for long tracebacks. |

## Port 8188 Endpoint Quick Map

| Endpoint | Purpose | Preferred Tool / Usage Boundary |
| :--- | :--- | :--- |
| `GET /system_stats` | ComfyUI, Python, PyTorch, CUDA versions, argv, and GPU VRAM stats | Use `sys_inspect(sections=["comfyui", "hardware"])` first; query `8188` directly for raw ComfyUI argv or device objects. |
| `GET /models` & `GET /models/<folder>` | List recognized model categories or installed filenames in `<folder>` | Fast ground-truth check of filenames ComfyUI loaders accept (`checkpoints`, `diffusion_models`, `loras`, `vae`, `controlnet`, `model_patches`, `unet_gguf`, `clip_gguf`, `aura-sr`, `seedvr2`). |
| `GET /object_info/<NodeClass>` | Single-node input schema, required/optional ports, defaults, and combos | Mandatory before wiring any custom node; avoid fetching full `GET /object_info` unless indexing all node classes. |
| `POST /prompt` | Queue an API-format workflow `{"prompt": {...}, "client_id": "..."}` | Returns `prompt_id`, `number`, and `node_errors`; use only for custom graphs outside the Generate panel. |
| `GET /queue` & `POST /queue` | Inspect `queue_running`/`queue_pending`, clear queue, or delete pending IDs | `POST /queue` accepts `{"clear": true}` or `{"delete": ["<prompt_id>"]}`. |
| `POST /interrupt` | Abort the currently executing prompt | Prefer `ui_generate_interrupt` or `bg_task(action="cancel", task_id="...")` for panel runs; call `POST /interrupt` for native ComfyUI (`8188`) runs. |
| `GET /history/<prompt_id>` | Fetch execution status, node outputs, and `execution_error` details | Full post-run node execution history, including custom native ComfyUI (`8188`) video outputs omitting container tags. |
| `POST /upload/image` & `GET /view` | Multipart upload to `input/` or download media from `output`/`input`/`temp` | Prefer `view_media` for visual inspection in chat when vision is enabled. |
| `POST /free` | Unload cached models and free VRAM `{"unload_models": true, "free_memory": true}` | Prefer `sys_comfy_control(action="free_vram")` unless scripting a multi-stage native ComfyUI (`8188`) pipeline. |

## Key Guardrails

- **Never submit browser UI workflow JSON to `POST /prompt`**: UI exports with top-level `nodes` and `links` arrays fail in ComfyUI prompt validation with HTTP `500 Internal Server Error` or HTTP `400`. Always send an API-format node-ID dictionary; see `references/endpoints-and-workflow-sop.md`.
- **Inspect schemas before wiring**: Query `GET http://127.0.0.1:8188/object_info/<NodeClass>` and `GET http://127.0.0.1:8188/models/<folder>` before building prompts—never guess class names, port keys, combo strings, or weight filenames.
- **Restart ComfyUI only via `sys_comfy_control(action="restart")`**: Never run `pm2 restart comfy` or `kill -9` on ComfyUI—`pm2 restart` drops `--log $WORKSPACE_ROOT/comfy.log` routing and skips CLI flag validation. Never stop or restart `dashboard`.
- **Protect precompiled PyTorch packages**: Never replace `torch`, `torchvision`, `torchaudio`, or `triton` when installing node dependencies. Enforce `$PIP_CONSTRAINT` in Colab or generate a live torch constraint file in Docker; see `references/custom-nodes-and-env.md`.
- **Account for Docker vs Colab runtime gaps**: Docker pre-installs `sam2`, pre-clones third-party node packs, and ships prebuilt `SageAttention-2` wheels in `/opt/wheels/sa2/` (`sm_80+`). Colab reuses host Python and PyTorch without `sam2` pre-installed and builds `SageAttention-2` from source only when enabled on `sm_80+` GPUs.

## Related Skills

- `comfycarry-api` — port `5000` ComfyCarry Dashboard operational APIs, startup parameter groups, background continuous runs, and process architecture
- `model-selection-and-vram` — architecture selection, quantization formats, GPU compute capability tiers, and VRAM startup flags
- `comfyui-extended-models` — native ComfyUI (`8188`) workflows for out-of-panel models including SD 3.5, HiDream, LTX-2.3, HunyuanVideo 1.5, ACE-Step 1.5, and 3D pipelines
- `workflows-control-and-postprocess` — wildcards, WD14 interrogation, ControlNet `cnBranch` routing, inpainting, and Hires → FaceDetailer → AuraSR v2 / SeedVR2 chains
