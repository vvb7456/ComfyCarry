---
name: models-multimodal-image
description: Configure and prompt Qwen Image 2.1, MiniMax H3 Image, Z-Image, and Krea 2 image models. Use when generating with qwen_image21, minimax_h3_image, zimage, zimage_turbo, krea2, or krea2_turbo for bilingual CN/EN typography, native RGBA transparency, 2K–6K synthesis, or multi-image ref editing.
modes: all
---

# Multimodal & VLM-Backed Image Models

Configure parameters, split component pairings, and natural-language prompts for VLM- and Qwen-driven image models in the ComfyCarry Generate panel and native ComfyUI (`8188`). Check locally installed weights first and reuse compatible Text Encoders or VAEs before queueing new downloads.

## Bundled References

Load on demand via `read_skill("models-multimodal-image", "<path>")`:

| Reference Path | Load When You Need |
| :--- | :--- |
| `references/qwen-image21.md` | `qwen_image21` split weights, 8-step Turbo setup, `cfg=1.0` negative prompt rule, native 4-channel RGBA transparency, `<imageN>` multi-ref editing, and Fun ControlNet Union. |
| `references/minimax-h3-image.md` | `minimax_h3_image` 33.1B weights (`w4a8` / `int8_convrot` / `bf16`), 6-step distilled defaults, locked `batch_size=1`, `64–6272 px` `%32` grid, and `<Picture N>` reference editing. |
| `references/zimage-and-krea2.md` | `zimage` / `zimage_turbo` Base-vs-Turbo patch and LoRA separation, plus `krea2` / `krea2_turbo` film aesthetics, `ref` mode locking to `krea2_turbo`, and active module boundaries. |

## Architecture Quick Matrix

Defaults format: `steps/cfg/sampler/scheduler`. All listed architectures use natural-language prompts.

| `model_type` | Defaults (`steps/cfg/sampler/sched`) | Fast Preset / Variant | Packaging & Default Text Encoder + VAE | Negative | Modes & Panel Ref Limit | Active Modules | `cnBranch` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `qwen_image21` | `25/1.0/euler/simple` | `fast: true` → `8/1.0/euler/qwen_image21_turbo` + UI Turbo LoRA | `split`: `qwen3vl_8b_int8_convrot` + `qwen_image_2.1_vae_bf16` | `cfg > 1` only | `t2i`, `ref` ≤16 via `<imageN>` | `lora, controlnet, upscale, hires, face` | `qwen_image21` |
| `minimax_h3_image` | `6/1.0/euler/simple` | 6-step default | `split`: `qwen3vl_32b_minimax_h3_nvfp4_awq` + `minimax_h3_image_vae_fp16` | Inactive | `t2i`, `ref` ≤16 via `<Picture N>` | `lora`, `upscale` | — |
| `zimage` | `25/4.0/res_multistep/simple` | Variant: `zimage_turbo` | `split`: `qwen_3_4b` + `ae` | Active | `t2i`, `i2i` | `lora, i2i, controlnet, upscale, hires, face` | `zimage` |
| `zimage_turbo` | `8/1.0/res_multistep/simple` | Fast default | `split`: `qwen_3_4b` + `ae` | Inactive | `t2i`, `i2i` | `lora, i2i, controlnet, upscale, hires, face` | `zimage_turbo` |
| `krea2` | `28/4.0/euler/simple` | Variant: `krea2_turbo` | `checkpoint, split`: `qwen3vl_4b_fp8_scaled` + `qwen_image_vae` | Active | `t2i`, `i2i`; `ref` → `krea2_turbo` | `lora, i2i, upscale, hires, face` | — |
| `krea2_turbo` | `8/1.0/euler/simple` | Fast default; `ref` locked | `checkpoint, split`: `qwen3vl_4b_fp8_scaled` + `qwen_image_vae` | Inactive | `t2i`, `i2i`, `ref` ≤2 + UI Style Ref LoRA | `lora, i2i, upscale, hires, face` | — |

## Routing & Task Selection

- **Dense bilingual CN/EN text, native RGBA alpha, or ControlNet + multi-ref editing**: Choose `qwen_image21`. In `ui_generate_set_params`, always pass `model_type: "qwen_image21"` and toggle speed via `fast: true`; `"qwen_image21_turbo"` is a backend scheduler/alias identifier rather than a panel `model_type`.
- **Single-pass 2K–6K ultra-high-resolution commercial photography or ≤16-image composition**: Choose `minimax_h3_image` (2048×2048 up to 6272×2688, 6-step distilled defaults).
- **Lightweight 12–16 GB bilingual generation with `i2i`, masked `inpaint`, and Tile/Union ControlNet**: Choose `zimage` for full CFG + negative prompt control or `zimage_turbo` for 8-step speed.
- **Editorial film photography, natural skin texture, `i2i` / `inpaint`, and 1–2 image style transfer**: Choose `krea2` for CFG + negative prompt control or `krea2_turbo` for 8-step output and `ref` style transfer.

## Key Guardrails

- **Route `qwen_image21` modes, CFG, and RGBA exports properly**: Generate panel runs support `t2i` and instruction-based `ref` editing (`<image1>`..`<image16>`, panel cap `≤16`); run pixel-mask inpainting on native ComfyUI (`8188`). At `cfg: 1.0`, ComfyUI skips negative conditioning—raise `cfg > 1.0` before supplying exclusions. Export with `format: "png"` or `"webp"` to retain 4-channel RGBA transparency (`jpeg` and `bmp` flatten alpha).
- **Isolate dedicated Qwen VAEs**: Pair `qwen_image21` strictly with `qwen_image_2.1_vae_bf16.safetensors` (`0.63 GiB`, `stride=16`, RGBA). Pair `krea2` / `krea2_turbo` strictly with `qwen_image_vae.safetensors` (`0.24 GiB`). Mixing the two corrupts latent decoding.
- **Respect `minimax_h3_image` constraints and video separation**: Keep recommended 6-step distilled defaults (`steps: 6`, `cfg: 1.0`), locked `batch_size: 1` (upstream `MiniMaxH3ImageModel` constraint), and panel-validated `64–6272 px` `%32` dimensions. In the official whitelist, only `minimax_h3_image` offers a `w4a8` DiT weight (`11.69 GiB`); never attach `minimax_h3_video_vae_*` or `minimax_h3_audio_vae_fp32.safetensors` to image runs.
- **Isolate `zimage` vs `zimage_turbo` assets**: Never cross-load Base `Z-Image-Fun-Controlnet-*` and Turbo `Z-Image-Turbo-Fun-Controlnet-*-8steps` patches or distilled LoRAs across the two variants. Pair `zimage*` with `qwen_3_4b_fp4_mixed.safetensors` (`3.24 GiB`), never `qwen_3_4b_fp4_flux2.safetensors` (`3.58 GiB`).
- **Respect Krea 2 `ref` lock and ControlNet boundary**: Switching Krea 2 to `ref` in the Generate panel locks `model_type` to `krea2_turbo`, caps `refs` at `2`, and requires `krea2_style_reference.safetensors` (`0.43 GiB`, auto-prepended by the UI; pass explicitly on raw `POST /api/generate/submit`). ControlNet is disabled on `krea2` and `krea2_turbo`.

## Related Skills

- `model-selection-and-vram` — cross-architecture comparison, GPU quantization compatibility, and VRAM tier planning
- `workflows-control-and-postprocess` — ControlNet preprocessing, `i2i` / `inpaint` rules, and Hires → FaceDetailer → AuraSR v2 / SeedVR2 pipelines
- `models-flux-and-chroma` — `flux1`, `flux1_kontext`, `chroma`, and `flux2*` reference and guidance workflows
- `models-video-wan-and-h3` — `minimax_h3` / `minimax_h3_ref` audio-video workflows sharing the Qwen3-VL 32B Text Encoder
- `comfyui-extended-models` — native ComfyUI (`8188`) workflows for legacy Qwen-Image (`Qwen-Image 2512`, `Qwen-Image-Edit 2511`, `Qwen-Image-Layered`)
