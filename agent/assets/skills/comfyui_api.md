# ComfyUI Native API Reference (Bash Mode)

Base URL: `http://127.0.0.1:8188` (no auth required inside container).

## Key Directories
- ComfyUI root: `/workspace/ComfyUI` (or `$COMFYUI_DIR`)
- Models: `/workspace/ComfyUI/models/{checkpoints,diffusion_models,loras,vae,text_encoders,clip,controlnet,upscale_models,embeddings}`
- Custom nodes: `/workspace/ComfyUI/custom_nodes/`
- Output / Input / Temp: `/workspace/ComfyUI/{output,input,temp}`
- Workflows: `/workspace/ComfyUI/user/default/workflows/`
- Wildcards: `/workspace/ComfyUI/wildcards/`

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
- Check logs via `/workspace/comfy.log` or ComfyCarry `GET /api/logs/comfy?lines=150`.
- Python executable in container: `/usr/local/bin/python3` (Python 3.13) or `$COMFYCARRY_PYTHON`.
- Never overwrite pinned `torch`/`torchvision`/`torchaudio` versions when installing custom node dependencies.
- To restart ComfyUI after installing/fixing custom nodes, prefer ComfyCarry API `POST http://127.0.0.1:5000/api/comfyui/restart` (with `X-Agent-Internal-Token` or API key) rather than manually killing processes.
