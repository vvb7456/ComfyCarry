# ComfyUI Port 8188 Endpoints & Custom Workflow Authoring SOP

HTTP and WebSocket schemas on `http://127.0.0.1:8188`, UI vs API workflow JSON structures, custom workflow authoring and validation steps, and per-architecture sampling defaults.

## 1. UI Workflow JSON vs API Prompt JSON

| Property | Browser UI Workflow JSON (`workflow.json`) | API Prompt JSON (`POST /prompt` body) |
| :--- | :--- | :--- |
| Top-level keys | `nodes` array, `links` array, `groups`, `config`, `extra`, `version` | `prompt` dictionary keyed by string node IDs, optional `client_id` and `extra_data` |
| Node structure | Array objects with `id`, `type`, `pos`, `size`, `mode`, `inputs`, `outputs`, `widgets_values` | Map entry `"<node_id>": {"class_type": "<NodeClass>", "inputs": {...}}` |
| Parameter values | Positional array in `widgets_values` without field names | Named `"<input_name>": <value>` key-value pairs |
| Node connections | Integer link IDs resolved via the top-level `links` table | Two-element array `["<source_node_id>", <0_based_output_index>]` |
| `POST /prompt` result | **Fails immediately** with HTTP `500 Internal Server Error` or HTTP `400` | Validated and queued; returns `{"prompt_id": "...", "number": <int>, "node_errors": {}}` |

- **Why UI JSON crashes `POST /prompt`**: ComfyUI expects `prompt` to map string node IDs to `{"class_type", "inputs"}` objects. Passing a UI export with `nodes` and `links` arrays raises `AttributeError` or `TypeError` on list/integer entries and returns `500 Internal Server Error`.
- **Converting a user UI `workflow.json`**:
  1. Skip muted (`mode: 2`), bypassed (`mode: 4`), and frontend-only nodes (`Note`, `Reroute`, `PrimitiveNode`), routing downstream ports directly to the real upstream node and slot.
  2. Query `GET http://127.0.0.1:8188/object_info/<NodeClass>` for each node `type` to map positional `widgets_values` onto named `inputs` keys.
  3. Encode linked inputs as `["<upstream_id_as_string>", <upstream_slot_index>]`.

```json
{
  "client_id": "cc-custom-run-01",
  "prompt": {
    "1": { "class_type": "CheckpointLoaderSimple", "inputs": { "ckpt_name": "sd_xl_base_1.0.safetensors" } },
    "2": { "class_type": "CLIPTextEncode", "inputs": { "text": "cinematic neon alley at night, rain reflections", "clip": ["1", 1] } },
    "3": { "class_type": "CLIPTextEncode", "inputs": { "text": "blurry, watermark, deformed", "clip": ["1", 1] } },
    "4": { "class_type": "EmptyLatentImage", "inputs": { "width": 1024, "height": 1024, "batch_size": 1 } },
    "5": {
      "class_type": "KSampler",
      "inputs": {
        "model": ["1", 0], "positive": ["2", 0], "negative": ["3", 0], "latent_image": ["4", 0],
        "seed": 42, "steps": 20, "cfg": 7.0, "sampler_name": "euler", "scheduler": "normal", "denoise": 1.0
      }
    },
    "6": { "class_type": "VAEDecode", "inputs": { "samples": ["5", 0], "vae": ["1", 2] } },
    "7": { "class_type": "SaveImage", "inputs": { "images": ["6", 0], "filename_prefix": "custom_sdxl" } }
  }
}
```

## 2. Port 8188 HTTP & WebSocket Reference

All port `8188` routes also accept an `/api/...` prefix, such as `/api/object_info`.

### HTTP Endpoints

| Method & Path | Request Payload / Query | Response & Operational Notes |
| :--- | :--- | :--- |
| `GET /system_stats` | None | `system` (`comfyui_version`, `python_version`, `pytorch_version`, `argv`, `ram_total`, `ram_free`) and `devices` (`name`, `type`, `vram_total`, `vram_free`, `torch_vram_total`, `torch_vram_free`). |
| `GET /models` | None | JSON array of model folder categories recognized by ComfyUI. |
| `GET /models/<folder>` | `<folder>`: `checkpoints`, `diffusion_models`, `loras`, `vae`, `text_encoders`, `clip`, `unet_gguf`, `clip_gguf`, `controlnet`, `model_patches`, `latent_upscale_models`, `upscale_models`, `sams`, `aura-sr`, `seedvr2`, etc. | JSON array of relative filenames available to loaders in that folder (`aura-sr` and `seedvr2` are lowercase in `/models/<folder>` despite uppercase `models/Aura-SR/` and `models/SEEDVR2/` on disk; `GET /models/unet_gguf` and `GET /models/clip_gguf` reflect the directories `ComfyUI-GGUF` scans: `models/diffusion_models/` and `models/text_encoders/` by default). |
| `GET /object_info` | None | Full schema map for all loaded nodes; multi-megabyte payload, do not print raw output to stdout. |
| `GET /object_info/<NodeClass>` | `<NodeClass>`, e.g. `KSampler`, `UNETLoader`, `CLIPLoader` | Single-node schema: `input.required`, `input.optional`, `input_order`, `output`, `output_name`, `category`. |
| `POST /prompt` | `{"prompt": {...}, "client_id": "<uuid>", "extra_data": {...}}` (`"front": true` prepends) | HTTP `200`: `{"prompt_id": "<uuid>", "number": <int>, "node_errors": {}}`. HTTP `400`: `{"error": {...}, "node_errors": {...}}` on static validation failure. |
| `GET /queue` | None | `{"queue_running": [...], "queue_pending": [...]}` entries `[number, prompt_id, prompt_dict, extra_data, outputs_to_execute]`. |
| `POST /queue` | `{"clear": true}` or `{"delete": ["<prompt_id>"]}` | Clears pending queue or deletes specific pending IDs; does not abort a running prompt. |
| `POST /interrupt` | Optional `{"prompt_id": "<uuid>"}` or `{}` | Aborts the active node or sampler immediately. |
| `GET /history` & `GET /history/<prompt_id>` | Optional `?max_items=<n>` on `/history` | Keyed by `prompt_id`: `status` (`status_str`: `"success"` or `"error"`, `completed`, `messages`) and `outputs` (`<node_id>.images`, `gifs`, `audio`). Errors add `"execution_error"` in `status.messages` with `node_id`, `node_type`, `exception_message`, `traceback`. |
| `POST /upload/image` & `POST /upload/mask` | `multipart/form-data`: `image=@file`, optional `subfolder`, `type=input\|temp`, `overwrite=true\|false` | Saves under `$COMFYUI_DIR/input/` (or `temp/`); returns `{"name": "<saved_name>", "subfolder": "...", "type": "input"}`. |
| `GET /view` | `?filename=<name>&subfolder=<sub>&type=output\|input\|temp` | Streams generated or uploaded media bytes. |
| `POST /free` | `{"unload_models": true, "free_memory": true}` | Unloads cached models from VRAM and runs GC + CUDA cache cleanup. |

- **Combo schema variants in `/object_info/<NodeClass>`**: Dropdown inputs appear either as string-list combos `[["euler", "euler_ancestral", ...]]` (optionally followed by a metadata dict) or as V3 combos `["COMBO", {"options": ["opt1", "opt2"], "default": "opt1"}]`. Handle both shapes when inspecting node schemas.

### WebSocket Event Stream

- **Endpoint**: `ws://127.0.0.1:8188/ws?clientId=<uuid>` — camelCase `clientId` in query pairs with snake_case `client_id` in `POST /prompt`.
- **All-client broadcast**: Built-in `comfycarry_ws_broadcast` replicates directed execution events and binary previews to all connected WebSocket clients so the ComfyCarry Dashboard bridge and observer scripts receive live progress regardless of `clientId`.
- **JSON message types**:
  - `status`: Queue depth (`data.status.exec_info.queue_remaining`).
  - `execution_start` / `execution_cached`: Run start (`data.prompt_id`) and cached node IDs (`data.nodes`).
  - `executing`: Active node (`data.node` = string ID; `data.node == null` marks completion).
  - `progress` / `progress_state`: Step progress (`value`, `max`, `prompt_id`, `node`) and per-node states.
  - `executed` / `execution_success`: Node output (`data.output`) and completion signal.
  - `execution_interrupted` / `execution_error`: Abort or exception (`node_id`, `node_type`, `exception_message`, `traceback`).
- **Binary frame header**: 4-byte big-endian `uint32` type — `1` = `PREVIEW_IMAGE` (4-byte format `1` JPEG / `2` PNG + image bytes); `3` = UTF-8 `TEXT` (not image); `4` = `PREVIEW_IMAGE_WITH_METADATA` (4-byte JSON length + UTF-8 JSON + image bytes).

## 3. Custom Workflow Authoring & Validation SOP

Execute these six steps in order when authoring or debugging a custom port `8188` workflow:

1. **Verify scope and local assets**: Confirm the workflow requires nodes or weights outside the Generate panel. Check filenames via `GET http://127.0.0.1:8188/models/<folder>` and verify custom node directories exist in `$COMFYUI_DIR/custom_nodes/` without `.disabled`.
2. **Inspect node schemas via `/object_info/<NodeClass>`**: Query each target class so input keys, types, output slots, and combo values match the live server:
   ```bash
   for cls in UNETLoader CLIPLoader KSampler; do
     curl -sS "http://127.0.0.1:8188/object_info/${cls}" \
       | jq --arg c "$cls" '.[$c] | {output, output_name, required: .input.required, optional: .input.optional}'
   done
   ```
3. **Assemble API Prompt JSON**: Use monotonic string node IDs (`"1"`, `"2"`, ...), 0-based `["<node_id>", <output_idx>]` links, and architecture defaults from Section 4. Save multi-node payloads to a scratch JSON file rather than inlining long shell strings.
4. **Submit to `POST /prompt` and check static validation**: Confirm HTTP `200`, `prompt_id`, and empty `node_errors`:
   ```bash
   curl -sS -X POST http://127.0.0.1:8188/prompt \
     -H "Content-Type: application/json" \
     -d @/tmp/custom_prompt.json | jq '{prompt_id, number, node_errors}'
   ```
   Fix any HTTP `400` or non-empty `node_errors` before proceeding.
5. **Track execution and diagnose errors**: Watch `ws://127.0.0.1:8188/ws?clientId=<uuid>` until `executing` reports `node: null` or `execution_error` arrives (for multi-minute jobs, run asynchronously instead of foreground `sleep` polling). On error, read `exception_message` and `node_type` from `GET /history/<prompt_id>` and full tracebacks via `sys_logs(service="comfy")`.
6. **Verify output artifacts**: Confirm files exist in `$COMFYUI_DIR/output/` (or fetch via `GET /view`) with non-zero size and expected dimensions. Inspect via `view_media` when vision is enabled; read embedded image and video metadata via `gen_media(action="read_metadata")`, and query `GET /history/<prompt_id>` for full node execution history or custom video outputs omitting container tags.

## 4. Architecture Sampler, Scheduler & Core Node Defaults

ComfyUI has **no sampler named `"flowmatch"`**—Flow-Matching DiTs pair standard samplers (`euler`, `res_multistep`, `er_sde`, `uni_pc`) with `simple`, `beta`, or `flux2` schedulers and dedicated shift nodes.

| Architecture Family | Default Sampler | Default Scheduler | Key Loader, Latent & Sampling Nodes |
| :--- | :--- | :--- | :--- |
| **SD 1.5** | `euler_ancestral` | `normal` | `CheckpointLoaderSimple` + `EmptyLatentImage`; insert `CLIPSetLastLayer` only when `clip_skip > 1`. |
| **SDXL** | `euler` (or `dpmpp_2m`) | `normal` (or `karras`) | `CheckpointLoaderSimple` + `EmptyLatentImage`; default `clip_skip = 1` omits `CLIPSetLastLayer`. |
| **Pony / Illustrious / NoobAI** | `euler_ancestral` (`noobai_vpred`: `euler`) | `normal` | Default `clip_skip = 2` via `CLIPSetLastLayer` (`stop_at_clip_layer = -2`); NoobAI V-Pred auto-detects `v_pred` + `ztsnr` from safetensors header keys without `ModelSamplingDiscrete`. |
| **FLUX.1** (`Dev` / `Schnell` / `Kontext`) | `euler` | `simple` | `UNETLoader` + `DualCLIPLoader(type="flux")` + `EmptySD3LatentImage`; `KSampler` uses `cfg = 1.0` (`FluxGuidance` sets guidance, `2.5` on FLUX.1 Kontext `ref`). |
| **Chroma** | `euler` | `beta` | `CLIPLoader(type="chroma")` + `ModelSamplingAuraFlow(shift=1.0)` with real CFG (`3.5`) and negative prompt; Chroma1-Radiance uses `VAELoader(vae_name="pixel_space")` + `ChromaRadianceOptions` + `EmptyChromaRadianceLatentImage` + `VAEDecode`. |
| **Z-Image** (`Base` / `Turbo`) | `res_multistep` | `simple` | `CLIPLoader(type="lumina2")` + `ModelSamplingAuraFlow(shift=3.0)` + `EmptySD3LatentImage`. |
| **CircleStone Anima** | `er_sde` (Fast: `euler`) | `simple` | `CLIPLoader(type="stable_diffusion")` with `qwen_3_06b_base.safetensors` + `EmptyLatentImage`. |
| **Krea 2** (`Standard` / `Turbo`) | `euler` | `simple` | `CLIPLoader(type="krea2")` with `qwen3vl_4b_*` + `qwen_image_vae.safetensors` + `EmptyLatentImage`; `krea2_turbo` `ref` attaches `krea2_style_reference.safetensors` LoRA + `ModelSamplingFlux(max_shift=1.15, base_shift=0.5)` + `TextEncodeQwenImageEditPlus`. |
| **Qwen Image 2.1** | `euler` | `simple` | `CLIPLoader(type="qwen_image")` + 4-channel RGBA VAE; 8-step Turbo uses `ManualSigmas` + `SplitSigmasDenoise` + `SamplerCustomAdvanced`, wrapping sigmas for `FaceDetailer` via `ComfyCarrySigmaScheduler`. |
| **FLUX.2** (`Klein 4B` / `9B` & `Dev`) | `euler` | `flux2` | `Flux2Scheduler` (or `ManualSigmas` on FLUX.2 Dev 8-step fast) + `SamplerCustomAdvanced` + `EmptyFlux2LatentImage`. |
| **Wan 2.2** (`14B` / `5B`) | `14B`: `euler`; `5B`: `uni_pc` | `simple` | `CLIPLoader(type="wan")` + `ModelSamplingSD3` (`14B` `shift=5.0` dual high/low `KSamplerAdvanced` + `wan_2.1_vae`; `5B` `shift=8.0` single UNet + `wan2.2_vae`); start-end frame I2V uses `WanFirstLastFrameToVideo`. |
| **MiniMax H3** (`Video` / `Image`) | Video: `res_multistep`; Image: `euler` | `simple` | Video uses `SamplerCustomAdvanced` + `BasicScheduler` + `BasicGuider` (Fast adds `MiniMaxH3SigmaShift`) + dual video/audio VAEs; MiniMax H3 Image runs 6-step `euler` / `simple` with `batch_size = 1`. |
| **LTX-2.5** (`Distilled` / `Dev`) | `euler_ancestral` | Fast: `ltx25_distilled`; Dev: `ltxv` | `CLIPLoader(type="ltxv")` with Gemma 4 12B + `LTXVConditioning` + `LTXVConcatAVLatent` + `LTXVDualCFGGuider` + `SamplerCustomAdvanced` + `VAEDecodeTiled` + `LTXVAudioVAEDecode` (48 kHz); Fast T2V/I2V uses `ManualSigmas` (8+3) + `LTXVLatentUpsampler`, FLF2V uses `LTXVAddGuide(0/-1)` + `LTXVCropGuides`, and Dev 1-stage adds `LTXVModalityGuidance` + `LTXVSpatioTemporalGuidance(blocks="28")` + `LTXVScheduler`. |

- **Panel vs standalone save node**: Generate panel image workflows terminate with `Image Save` (`was-node-suite-comfyui`) + `PreviewImage` for multi-format export and DPI tags; minimal standalone native ComfyUI (`8188`) workflows may use core `SaveImage`.
