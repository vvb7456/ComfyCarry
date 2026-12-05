---
name: comfyui-api
description: Raw ComfyUI 8188 API endpoints, directory layout, and custom node debugging reference.
modes: bash
---

# ComfyUI Native API Reference (Bash Mode)

Base URL: `http://127.0.0.1:8188` (no auth required inside container).

## Key Directories
- ComfyUI root: `$COMFYUI_DIR` (typically `$WORKSPACE_ROOT/ComfyUI`)
- Models: `$COMFYUI_DIR/models/{checkpoints,diffusion_models,loras,vae,text_encoders,clip,controlnet,upscale_models,embeddings}`
- Custom nodes: `$COMFYUI_DIR/custom_nodes/`
- Output / Input / Temp: `$COMFYUI_DIR/{output,input,temp}`
- Workflows: `$COMFYUI_DIR/user/default/workflows/`
- Wildcards: `$COMFYUI_DIR/wildcards/`

## Core Endpoints
- `GET /system_stats` — ComfyUI version, Python/PyTorch versions, GPU VRAM stats.
- `GET /object_info` or `GET /object_info/<NodeClass>` — Inspect installed node schemas, input types, and available model filenames.
- `GET /queue` — Current `queue_running` and `queue_pending`.
- `POST /prompt` — Submit raw ComfyUI API-format workflow JSON (`{ "prompt": {...}, "client_id": "..." }`).
- `POST /interrupt` — Interrupt currently running prompt.
- `POST /queue` — `{ "clear": true }` or `{ "delete": ["<prompt_id>"] }`.
- `GET /history` or `GET /history/<prompt_id>` — Execution outputs, timings, and errors.
- `GET /view?filename=...&subfolder=...&type=output|input|temp` — Download generated media.
- `POST /upload/image` — Multipart upload to input directory.
- `POST /free` — `{ "unload_models": true, "free_memory": true }` to reclaim VRAM.

## Custom Node Debugging Tips
- Check logs via the `sys_logs(service="comfy")` tool or `$WORKSPACE_ROOT/comfy.log`.
- Python executable in container: `$COMFYCARRY_PYTHON` or `/usr/local/bin/python3`.
- Never overwrite or upgrade precompiled `torch`, `torchvision`, or `torchaudio` when installing custom node dependencies.
- To restart ComfyUI after installing or fixing custom nodes, use `sys_comfy_control(action="restart")` rather than killing processes manually.
