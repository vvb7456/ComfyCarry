---
name: comfyui-extended-models
description: Run out-of-panel image, video, audio, and 3D models on native ComfyUI (8188). Use when setting up ComfyUI-GGUF, SD 3.5, HiDream, Qwen-Image, Lumina-Image 2.0, OmniGen2, LTX-2.3, HunyuanVideo 1.5, Wan 2.1, ACE-Step 1.5, Stable Audio, MelBandRoFormer, Hunyuan3D 2.1, TripoSplat, or TRELLIS.2.
modes: all
---

# Extended ComfyUI Models

Orchestrate out-of-panel image, video, audio, music, stem-separation, and 3D architectures on native ComfyUI (`8188`). None of these architectures expose a Generate panel `model_type` form entry; load their built-in official workflow templates on `8188` or submit API-format graphs via `/prompt`.

## Bundled References

Load on demand via `read_skill("comfyui-extended-models", "<path>")`:

| Reference Path | Load When You Need |
| :--- | :--- |
| `references/extended-image.md` | SD 3.5, HiDream-I1 / HiDream-E1 / HiDream-O1, legacy Qwen-Image Base/2512/Edit/Layered, Lumina-Image 2.0, OmniGen2, other extended image DiTs, and `ComfyUI-GGUF` loaders. |
| `references/extended-video.md` | LTX-Video 2B / LTX-2 / LTX-2.3 joint audio-video, HunyuanVideo 1.0 & HunyuanVideo 1.5, Wan 2.1 Alpha RGBA & VACE, Wan 2.2 canvas variants, Void, Kandinsky 5 Lite Video, and SVD XT. |
| `references/audio-and-3d.md` | ACE-Step 1.5 & ACE-Step 1.5 XL 48 kHz music setup, Stable Audio 3 & Stable Audio Open 1.0, MiniMax Music 3, MelBandRoFormer vocal separation, Hunyuan3D 2.1, TripoSplat, and TRELLIS.2. |

## Whitelist vs External Download Routing

| Domain & Model Family | Official Whitelist Coverage | External Download Gaps & Target Directories | Node Requirement |
| :--- | :--- | :--- | :--- |
| SD 3.5, HiDream, Lumina-Image 2.0, OmniGen2, FireRed-Image-Edit, other extended image DiTs | Complete core weights, Text Encoders, VAEs, and SD 3.5 ControlNets (excludes Ideogram 4) | None for whitelist templates; Ideogram 4 (`image_ideogram4_t2i.json`) requires external weights | Native `comfy-core` |
| Legacy Qwen-Image Base / 2512 / Edit / Layered | Core FP8/BF16 weights, Qwen2.5-VL-7B Text Encoder, RGB/Layered VAEs, ControlNets, LoRAs | `qwen_image_edit_2511_int8.safetensors` → `models/diffusion_models/` | Native `comfy-core` |
| `.gguf` quantized UNet / CLIP weights | Not in official whitelist | `.gguf` DiT/UNet → `models/diffusion_models/`; `.gguf` Text Encoders → `models/text_encoders/` (CivitAI probe uses `unet_gguf` / `clip_gguf`; see below) | Pre-installed `ComfyUI-GGUF` |
| LTX-Video 2B / LTX-2 / LTX-2.3 | Dev/Distilled checkpoints, split BF16 transformers, Gemma 3 12B Text Encoders, connectors, IC/ID LoRAs | `ltx-2.3-spatial-upscaler-x2-1.1.safetensors` → `models/latent_upscale_models/`; `moge_2_vitl_normal_fp16.safetensors` → `models/geometry_estimation/` | Native `comfy-core` |
| HunyuanVideo 1.0 & HunyuanVideo 1.5 | 1.0 720p BF16; 1.5 720p T2V/I2V, 1080p SR Distilled, VAE, Qwen2.5-VL + ByT5 Text Encoders, SigCLIP | `hunyuanvideo15_latent_upsampler_1080p.safetensors` → `models/latent_upscale_models/` | Native `comfy-core` |
| Wan 2.1 Alpha / VACE / SVD XT & Wan 2.2 canvas variants | Complete core weights, dual RGB/Alpha VAEs, Fun Control/Camera/Inpaint, Animate, S2V | None for standard templates | Native `comfy-core` |
| ACE-Step 1.5 & ACE-Step 1.5 XL | Complete Split diffusion weights, Qwen 0.6B/1.7B/4B ACE Text Encoders, and `ace_1.5_vae.safetensors` | AIO `ace_step_1.5_turbo_aio.safetensors` → `models/checkpoints/`—prefer Split templates | Native `comfy-core` |
| Stable Audio 3 Medium & Stable Audio Open 1.0 | Text Encoders only: `t5gemma_b_b_ul2.safetensors`, `t5-base.safetensors` | Main Stable Audio 3 or `stable-audio-open-1.0.safetensors` → `models/checkpoints/` | Native `comfy-core` |
| MelBandRoFormer stem separation | `MelBandRoformer_fp16.safetensors` in `models/diffusion_models/` | None for weights; custom node pack required | External `ComfyUI-MelBandRoFormer` |
| TripoSplat 3D Gaussian Splatting | `triposplat_fp16.safetensors`, `triposplat_vae_decoder_fp16.safetensors`, `flux2-vae.safetensors` | `dino_v3_vit_h.safetensors` → `models/clip_vision/`; `birefnet.safetensors` → `models/background_removal/` | Native `comfy-core` |
| MiniMax Music 3, Hunyuan3D 2.1, TRELLIS.2 | Not in official whitelist | All required checkpoints, backbones, VAEs, DINOv3, MoGe-2, and BiRefNet | Native `comfy-core` |

### Download Execution Rules

- **Official whitelist weights**: Query `model_search` with `source="official"` to obtain `sha256`, then submit `download_submit` with `sha256="..."` for automatic path routing and metadata registration.
- **External Hugging Face / direct URL weights**: Submit `download_submit` with `url="..."` and explicit `target_path="{ComfyUI}/models/<subdir>/<filename>"` so custom subdirectories such as `models/latent_upscale_models/`, `models/geometry_estimation/`, or `models/background_removal/` resolve accurately. Never pass `model_type="latent_upscale_models"` without `target_path`—ComfyCarry maps `latent_upscale_models` to `models/upscale_models/`, where `LatentUpscaleModelLoader` cannot find the file.
- **`.gguf` & CivitAI directory contract**: Upstream `ComfyUI-GGUF` (`UnetLoaderGGUF` / `CLIPLoaderGGUF`) scans `models/diffusion_models/` (and `models/unet/`) for `.gguf` diffusion models and `models/text_encoders/` (and `models/clip/`) for `.gguf` Text Encoders by default, whereas ComfyCarry's CivitAI header probe routes `.gguf` downloads to `models/unet_gguf/` and `models/clip_gguf/` (or returns `409 needs_classification` with `dir_options`). For direct URL `.gguf` downloads, pass explicit `target_path="{ComfyUI}/models/diffusion_models/<file>.gguf"` or `"{ComfyUI}/models/text_encoders/<file>.gguf"`; for CivitAI `.gguf` downloads, pass `dir_keys` (or map `extra_model_paths.yaml`) and verify loader visibility via `GET /models/unet_gguf` and `GET /models/clip_gguf` on port `8188`.

## Pre-Installed vs External Custom Nodes

- **Native `comfy-core` coverage**: SD 3.5, HiDream, legacy Qwen-Image, Lumina-Image 2.0, OmniGen2, all other listed image DiTs, LTX-Video 2B / LTX-2 / LTX-2.3, HunyuanVideo 1.0 / HunyuanVideo 1.5, Wan 2.1, ACE-Step 1.5 / ACE-Step 1.5 XL, Stable Audio 3 / Stable Audio Open 1.0, Hunyuan3D 2.1, TripoSplat, and TRELLIS.2 use built-in ComfyUI core nodes without extra plugins.
- **Pre-installed `ComfyUI-GGUF`**: Present in Docker images and default runtime plugin sets; provides `UnetLoaderGGUF`, `CLIPLoaderGGUF`, `DualCLIPLoaderGGUF`, `TripleCLIPLoaderGGUF`, and `QuadrupleCLIPLoaderGGUF`.
- **User-installed `ComfyUI-MelBandRoFormer`**: Not pre-installed; install `kijai/ComfyUI-MelBandRoFormer` via ComfyUI-Manager or `custom_nodes/` git clone and restart ComfyUI before running vocal/accompaniment separation.

## Key Guardrails

- **Never drive extended models via `ui_generate_*` panel tools**: Run them on native ComfyUI (`8188`) through official templates or `/prompt` API workflows.
- **Keep legacy Qwen-Image separate from panel `qwen_image21`**: Legacy Qwen-Image uses Qwen2.5-VL-7B and 16-channel RGB `qwen_image_vae.safetensors`, whereas `qwen_image21` uses Qwen3-VL 8B and 4-channel RGBA `qwen_image_2.1_vae_bf16.safetensors`; weights, VAEs, LoRAs, and ControlNets never cross generations.
- **Verify real ComfyUI `/object_info` node classes**: Never invent hallucinated nodes or schedulers such as `LTX2 Conditioning`, `Combine Audio-Video VAE Decode`, `FlowMatchEuler`, `FlowMatch`, `HunyuanVideo Model Loader`, or `Dual Text Encoder Loader`.
- **Use standalone ports on `TextEncodeAceStepAudio1.5`**: Wire `tags`, `lyrics`, `bpm`, `duration`, `timesignature`, `language`, and `keyscale` separately instead of packing bracketed tags into one prompt string.
- **Keep `.gguf` files on native ComfyUI (`8188`)**: The Generate panel uses standard non-GGUF loaders (`UnetLoaderGGUF` and `CLIPLoaderGGUF` run only on native ComfyUI `8188`).

## Related Skills

- `model-selection-and-vram` — quantization trade-offs, GPU Tensor Core matrix, VRAM tier sizing, and ComfyUI startup flags
- `models-multimodal-image` — Generate panel `qwen_image21`, `minimax_h3_image`, `zimage`, and `krea2`
- `models-video-wan-and-h3` — Generate panel `wan22_i2v`, `wan22_t2v`, `wan22_5b`, `minimax_h3`, and `minimax_h3_ref`
- `workflows-control-and-postprocess` — ControlNet preprocessors, inpainting, Hires, FaceDetailer, and upscaling
- `comfyui-api` — native ComfyUI (`8188`) `/object_info` inspection, API workflow JSON authoring, and `/prompt` submission (`bash` mode)
