# ComfyCarry Model Matrix

Capability and default-parameter matrix for all `model_type` keys exposed in the ComfyCarry Generate panel.

## 1. Selection & Routing Rules

- **Valid `ui_generate_set_params` keys**: Pass one of the `model_type` keys listed below (`qwen_image21_turbo` is a backend alias only; pass `model_type: "qwen_image21"` with `fast: true`).
- **Speed pairs**: `zimage`/`zimage_turbo`, `krea2`/`krea2_turbo`, `flux1`/`flux1_schnell`, `flux2klein4b`/`flux2klein4b_distilled`, `flux2klein9b`/`flux2klein9b_distilled`, and `ltx25`/`ltx25_distilled` switch via `fast` or by passing the variant key directly.
- **In-place fast presets**: `anima`, `qwen_image21`, `flux2dev`, `wan22_i2v`, `wan22_t2v`, `minimax_h3`, and `minimax_h3_ref` keep the same `model_type` when `fast: true`: the Generate panel UI auto-prepends Turbo LoRAs for `anima`, `qwen_image21`, and `flux2dev` (raw `POST /api/generate/submit` callers must list them in `loras`), whereas the backend workflow builder auto-injects fast LoRAs for `wan22_i2v`/`wan22_t2v` (`speed: "fast"`) and `minimax_h3`/`minimax_h3_ref` (`fast: true`).
- **Automatic mode switches**: `flux1` + `ref` → `flux1_kontext`; `krea2` + `ref` → `krea2_turbo`; `wan22_i2v` + `t2v` → `wan22_t2v`; `minimax_h3` + `ref` → `minimax_h3_ref`.

## 2. Image Architectures

Defaults format: `steps/cfg/sampler/scheduler` (`cs` = `clip_skip`). Prompt style: **tags** for `sd15`, `sdxl`, `pony`, `illustrious`, `noobai`, `noobai_vpred`, `anima`; **natural language** for all others.

| `model_type` | Defaults (`steps/cfg/sampler/sched`) | Fast Preset / Variant | Packaging | Negative | Modes & Panel Ref | Active Modules | `cnBranch` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `sd15` | `20/7.0/euler_ancestral/normal`, `cs=1` | — | `checkpoint` | Yes | `t2i`, `i2i` | `lora, i2i, controlnet, upscale, hires, face` | `sd15` |
| `sdxl` | `20/7.0/euler/normal`, `cs=1` | — | `checkpoint` | Yes | `t2i`, `i2i` | `lora, i2i, controlnet, upscale, hires, face` | `sdxl` |
| `pony` | `25/7.0/euler_ancestral/normal`, `cs=2` | — | `checkpoint` | Yes | `t2i`, `i2i` | `lora, i2i, controlnet, upscale, hires, face` | `sdxl` |
| `illustrious` | `28/5.0/euler_ancestral/normal`, `cs=2` | — | `checkpoint` | Yes | `t2i`, `i2i` | `lora, i2i, controlnet, upscale, hires, face` | `ilnoob` |
| `noobai` | `28/5.0/euler_ancestral/normal`, `cs=2` | — | `checkpoint` | Yes | `t2i`, `i2i` | `lora, i2i, controlnet, upscale, hires, face` | `ilnoob` |
| `noobai_vpred` | `28/4.5/euler/normal`, `cs=2` | — | `checkpoint` | Yes | `t2i`, `i2i` | `lora, i2i, controlnet, upscale, hires, face` | `ilnoob` |
| `anima` | `30/4.0/er_sde/simple` | `8/1.0/euler/simple` + Turbo LoRA | `checkpoint, split` | Standard only | `t2i`, `i2i` | `lora, i2i, controlnet, upscale, hires, face` | `anima` |
| `qwen_image21` | `25/1.0/euler/simple` | `8/1.0/euler/qwen_image21_turbo` | `split` (RGBA) | `cfg > 1` | `t2i`, `ref` (≤16) | `lora, controlnet, upscale, hires, face` | `qwen_image21` |
| `minimax_h3_image` | `6/1.0/euler/simple` | 6-step distilled default | `split` | No | `t2i`, `ref` (≤16) | `lora` (model-only), `upscale` | — |
| `krea2` | `28/4.0/euler/simple` | Variant: `krea2_turbo` | `checkpoint, split` | Yes | `t2i`, `i2i`; `ref`→`krea2_turbo` | `lora, i2i, upscale, hires, face` | — |
| `krea2_turbo` | `8/1.0/euler/simple` | Fast default; `ref` locked fast | `checkpoint, split` | No | `t2i`, `i2i`, `ref` (≤2, style-ref LoRA) | `lora, i2i, upscale, hires, face` | — |
| `zimage` | `25/4.0/res_multistep/simple` | Variant: `zimage_turbo` | `split` | Yes | `t2i`, `i2i` | `lora, i2i, controlnet, upscale, hires, face` | `zimage` |
| `zimage_turbo` | `8/1.0/res_multistep/simple` | Fast default | `split` | No | `t2i`, `i2i` | `lora, i2i, controlnet, upscale, hires, face` | `zimage_turbo` |
| `flux1` | `20/1.0/euler/simple` | Variant: `flux1_schnell` | `checkpoint, split` (dual CLIP) | No | `t2i`, `i2i`; `ref`→`flux1_kontext` | `lora, i2i, controlnet, upscale, hires, face` | `flux` |
| `flux1_schnell` | `4/1.0/euler/simple` | Fast default | `checkpoint, split` (dual CLIP) | No | `t2i`, `i2i` | `lora, i2i, upscale, hires, face` | — |
| `flux1_kontext` | `20/1.0/euler/simple` (`guidance=2.5` in `ref`) | `ref` locked | `checkpoint, split` (dual CLIP) | No | `ref` (≤1), `i2i` | `lora, i2i, upscale, hires, face` | — |
| `chroma` | `26/3.5/euler/beta` | — | `checkpoint, split` (T5) | Yes | `t2i`, `i2i` | `lora, i2i, upscale, hires, face` | — |
| `flux2klein4b` | `20/5.0/euler/flux2` | Variant: `flux2klein4b_distilled` | `checkpoint, split` (Qwen3-4B) | Yes | `t2i`, `ref` (≤4) | `lora, upscale` | — |
| `flux2klein4b_distilled` | `4/1.0/euler/flux2` | Fast default | `checkpoint, split` (Qwen3-4B) | No | `t2i`, `ref` (≤4) | `lora, upscale` | — |
| `flux2klein9b` | `20/5.0/euler/flux2` | Variant: `flux2klein9b_distilled` | `checkpoint, split` (Qwen3-8B) | Yes | `t2i`, `ref` (≤4) | `lora, upscale` | — |
| `flux2klein9b_distilled` | `4/1.0/euler/flux2` | Fast default | `checkpoint, split` (Qwen3-8B) | No | `t2i`, `ref` (≤4) | `lora, upscale` | — |
| `flux2dev` | `20/4.0/euler/flux2` (`FluxGuidance`) | `8/2.5/euler/flux2_turbo` | `checkpoint, split` (Mistral-3) | No | `t2i`, `ref` (≤4) | `lora, upscale` | — |

- **CLIP Skip & External VAE**: Supported on `sd15`, `sdxl`, `pony`, `illustrious`, `noobai`, and `noobai_vpred`; `clip_skip` clamps to `1..4`.
- **Default Split Text Encoder + VAE**: `anima` (`qwen_3_06b_base` + `qwen_image_vae`), `qwen_image21` (`qwen3vl_8b_int8_convrot` + `qwen_image_2.1_vae_bf16`), `minimax_h3_image` (`qwen3vl_32b_minimax_h3_nvfp4_awq` + `minimax_h3_image_vae_fp16`), `krea2*` (`qwen3vl_4b_fp8_scaled` + `qwen_image_vae`), `zimage*` (`qwen_3_4b` + `ae`), `flux1*` (`clip_l` + `t5xxl_fp8_e4m3fn_scaled` + `ae`), `chroma` (`t5xxl_fp8_e4m3fn_scaled` + `ae`), `flux2klein4b*` (`qwen_3_4b` + `flux2-vae`), `flux2klein9b*` (`qwen_3_8b_fp8mixed` + `flux2-vae`), `flux2dev` (`mistral_3_small_flux2_fp8` + `flux2-vae`).

## 3. Video Architectures

All video architectures use natural-language prompts, `split` packaging, and `batch_size = 1`.

| `model_type` | Std Defaults (`steps/cfg/sampler/sched`, `shift`) | Fast Mode | Weights / VAE | Negative | Modes & Frame / Ref Rules | FPS / Duration / Grid | Alignment & Bounds | Active Modules & `cnBranch` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `wan22_i2v` | `20/3.5/euler/simple`, `shift=5.0` | Fast default; `4/1.0/euler/simple` + I2V LightX2V hi/lo | **dual-UNet** (`high≠low`), `umt5_xxl`, `wan_2.1_vae` | `cfg > 1` | `i2v` (`t2v`→`wan22_t2v`); `start_image` req, `last_image` opt | `16 fps`, `1–7 s` (`0.5 s` step), `16d+1` (≤`113`) | `%16`, `64–4096 px` | `lora` (`high`/`low`/`both`) |
| `wan22_t2v` | `20/3.5/euler/simple`, `shift=5.0` | Fast default; `4/1.0/euler/simple` + T2V LightX2V hi/lo | **dual-UNet** (`high≠low`), `umt5_xxl`, `wan_2.1_vae` | `cfg > 1` | `t2v` (`i2v`→`wan22_i2v`) | `16 fps`, `1–7 s` (`0.5 s` step), `16d+1` (≤`113`) | `%16`, `64–4096 px` | `lora` (`high`/`low`/`both`) |
| `wan22_5b` | `20/5.0/uni_pc/simple`, `shift=8.0` | — | single UNet, `umt5_xxl`, **`wan2.2_vae`** | Yes | `t2v`/`i2v`; `i2v` req `start_image` | `24 fps`, `1–5 s` (`0.5 s` step), `24d+1` (≤`121`) | `%32`, `64–4096 px` | `lora` |
| `minimax_h3` | `20/1.0/res_multistep/simple` | `8/1.0/res_multistep/simple` + FL2V Turbo LoRA + `SigmaShift` | single UNet, `qwen3vl_32b`, **dual-VAE** (vid+aud) | No | `t2v`/`i2v` (`ref`→`minimax_h3_ref`); `i2v` req `start_image` or ControlNet, `last_image` opt | `24 fps`, `4–15 s` (`1 s` step), **`17k+5`** (`5–362`) | `%32`, `64–4096 px` | `lora, controlnet` (`minimax_h3`) |
| `minimax_h3_ref` | `20/1.0/res_multistep/simple` | `4/1.0/res_multistep/simple` + Ref2V Turbo LoRA + `SigmaShift` | single UNet, `qwen3vl_32b`, **dual-VAE** (vid+aud) | No | `ref` only; ≤9 img, ≤3 vid, ≤3 aud, ≤12 total, ≥1 visual | `24 fps`, `4–15 s` (`1 s` step), **`17k+5`** (`5–362`) | `%32`, `64–4096 px` | `lora, controlnet` (`minimax_h3`) |
| `ltx25_distilled` | — | Fast default; `8/1.0/euler_ancestral/ltx25_distilled` (2-stage ×2; FLF2V 1-stage) | single UNet, `gemma4_12b`, **dual-VAE** (48 kHz aud) + upscaler ×2 | No | `t2v`/`i2v`; `i2v` req `start_image`, `last_image` opt | `24 fps`, `2–15 s` (`1 s` step), **`8k+1`** (`1–361`) | `%64`, `128–4096 px` | `lora` |
| `ltx25` | `30/3.0/euler_ancestral/ltxv` (1-stage; `audio_cfg≥7.0`) | Variant: `ltx25_distilled` | single UNet, `gemma4_12b`, **dual-VAE** (48 kHz aud) | Yes | `t2v`/`i2v`; `i2v` req `start_image`, `last_image` opt | `24 fps`, `2–15 s` (`1 s` step), **`8k+1`** (`1–361`) | `%32`, `64–4096 px` | `lora` |

## 4. Parameter & Format Constraints

- **Image & video resolution & batch**: Image resolution step defaults to `8`, with `qwen_image21` using `16` (`t2i`) / `32` (`ref`), FLUX.2 latents (`EmptyFlux2LatentImage`) aligning to `16 px`, and `minimax_h3_image` validating `32` across `64–6272 px`. Backend clamps `batch_size` to `1..16` and locks `batch_size = 1` on `minimax_h3_image` and all video models. Video dimensions validate `64–4096 px` per side with `%16` (`wan22_i2v`, `wan22_t2v`), `%32` (`wan22_5b`, `minimax_h3`, `minimax_h3_ref`, `ltx25`), or `%64` (`ltx25_distilled`) alignment and no total-pixel hard cap; start-frame auto-fit scales to `short_edge = 768` on `minimax_h3`, `short_edge = 704` on `ltx25*`, and ~`921,600` pixels on `wan22_i2v`/`wan22_5b`.
- **Panel vs upstream limits**: Image `ref` count caps (`≤16`, `≤2`, `≤1`, `≤4`) and `wan22*` duration ranges (Generate panel UI `1–7 s` / `1–5 s`, raw `POST /api/generate/submit` `0.5 s` min; custom `4k+1` frame counts on native ComfyUI `8188`) are Generate panel validation limits, whereas `minimax_h3_ref` multimodal slot caps (`≤9` images, `≤3` videos, `≤3` audios, `≤12` total) match both panel validation and upstream `MiniMaxH3ReferenceToVideo` ports.
- **Locked turbo steps**: `qwen_image21_turbo`, `flux2_turbo`, and `ltx25_distilled` schedulers lock Stage 1 to `steps = 8`.
- **RGBA transparency (`qwen_image21`)**: Native 4-channel RGBA is preserved through FaceDetailer and Upscale; export as `png` or `webp` to retain alpha (`jpeg`/`bmp`/`gif` flatten transparency).
- **Video speed & frame grids**: In the Generate panel UI, `wan22_i2v`/`wan22_t2v` and `ltx25` (`ltx25_distilled`) default to fast mode; raw backend submissions default omitted `speed` to `"standard"`. `minimax_h3*` aligns `duration_s * 24` up to `17k + 5` (explicit `length` `5..362`, e.g. `4 s` → `107`, `5 s` → `124`, `8 s` → `192`, `15 s` → `362`), while `ltx25*` aligns `duration_s * 24` up to `8k + 1` (explicit `length` `1..361`, e.g. `2 s` → `49`, `5 s` → `121`, `8 s` → `193`, `15 s` → `361`).

## 5. `cnBranch` Storage & Component Compatibility

### `cnBranch` Map

| `cnBranch` | `model_type` Keys | Control Types | Storage Folder | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `sd15` | `sd15` | `pose, canny, depth, lineart, tile` | `controlnet/` | SD 1.5 ControlNet v1.1 |
| `sdxl` | `sdxl, pony` | `pose, canny, depth, lineart, tile` | `controlnet/` | SDXL Union ProMax / standard SDXL ControlNet |
| `ilnoob` | `illustrious, noobai, noobai_vpred` | `pose, canny, depth, lineart, tile` | `controlnet/` | Dedicated Illustrious / NoobAI ControlNet; `lineart` uses anime preprocessor |
| `flux` | `flux1` | `pose, canny, depth, lineart, tile` | `controlnet/` | Union Pro 2.0 / MistoLine / Jasper |
| `anima` | `anima` | `canny, depth, lineart` | `model_patches/` | Anima LLLite patches (Canny auto-inverted by backend) |
| `zimage` | `zimage` | `pose, canny, depth, tile` | `model_patches/` | Z-Image Base Fun Union / Tile |
| `zimage_turbo` | `zimage_turbo` | `pose, canny, depth, tile` | `model_patches/` | Z-Image Turbo Fun Union / Tile (separate from `zimage`) |
| `qwen_image21` | `qwen_image21` | `pose, canny, depth, lineart` | `model_patches/` | Qwen Image 2.1 Fun Union |
| `minimax_h3` | `minimax_h3, minimax_h3_ref` | `pose, canny, depth, lineart` | `model_patches/` | MiniMax H3 Fun Union 2.0 video control |

### Component Compatibility Boundaries

- **SDXL family**: `sdxl`, `pony`, `illustrious`, `noobai`, and `noobai_vpred` share SDXL tensor compatibility; asset filtering separates them by CivitAI `baseModel` (`pony` → `illustrious`/`ilxl` → `noob` → `sdxl`) so prompting tags and `cnBranch` (`pony`→`sdxl`; `illustrious`/`noobai*`→`ilnoob`) stay aligned.
- **FLUX.2 family**: `flux2klein4b*` (`Qwen3-4B`), `flux2klein9b*` (`Qwen3-8B`), and `flux2dev` (`Mistral-3-Small`) share `flux2-vae` but require strictly matching sub-architecture UNets and Text Encoders.
- **Wan 2.2 family**: `wan22_5b` uses its own 5B UNet + `wan2.2_vae`; `wan22_i2v` and `wan22_t2v` use separate 14B high/low UNets + `wan_2.1_vae` (coarse `wan`/`wan22` tags remain compatible for LoRAs).
- **MiniMax H3 Image vs video**: `minimax_h3_image` shares `qwen3vl_32b` with `minimax_h3*`, while using its own DiT weights and `minimax_h3_image_vae_fp16`.
- **LTX-2.5 family**: `ltx25` and `ltx25_distilled` require LTX-2.5 main DiT weights (`ltx25`), `gemma4-12b-with-proj-ltx-2.5-*` Text Encoders (incompatible with stock Gemma 4 or LTX-2.3 Gemma 3), `ltx-2.5-video-vae-*` (DiffVAE/ConvVAE), and `ltx-2.5-audio-vae-bf16` (48 kHz); Fast T2V/I2V additionally requires `ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0` in `models/latent_upscale_models/`. Dual-stream `ltxv` LoRAs remain compatible.
