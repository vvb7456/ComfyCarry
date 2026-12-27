---
name: models-video
description: Configure and prompt Wan 2.2 silent video, MiniMax H3, and LTX-2.5 audio-video workflows in ComfyCarry. Use when generating T2V, I2V, FLF2V start-end transitions, or reference videos with wan22_i2v, wan22_t2v, wan22_5b, minimax_h3, minimax_h3_ref, ltx25, or ltx25_distilled, <d> tags, and 17k+5 / 8k+1 frame grids.
modes: all
---

# Wan 2.2, MiniMax H3 & LTX-2.5 Video Models

Configure weights, frame grids, conditioning inputs, and structured motion or audio-visual prompts for all Generate panel video architectures (`wan22_i2v`, `wan22_t2v`, `wan22_5b`, `minimax_h3`, `minimax_h3_ref`, `ltx25`, `ltx25_distilled`). All Generate panel video workflows use `split` packaging, natural-language prompts, and `batch_size = 1`.

## Bundled References

Load on demand via `read_skill("models-video", "<path>")`:

| Reference Path | Load When You Need |
| :--- | :--- |
| `references/wan22.md` | Wan 2.2 14B dual-UNet (`wan22_i2v`, `wan22_t2v`) and 5B single-UNet (`wan22_5b`) filenames, 4-step LightX2V LoRA wiring, `WanFirstLastFrameToVideo` start-end transitions, motion prompting, and native ComfyUI (`8188`) Fun/S2V/Animate templates. |
| `references/minimax-h3-video.md` | MiniMax H3 FL2VA (`minimax_h3`) and Ref2VA (`minimax_h3_ref`) filenames, dual-VAE setup, `768 px` short-edge presets, `17k+5` frame alignment (`5–362`), multimodal reference limits, 3-part vs 6-part prompt schemas, `<d>` dialogue tag syntax, and video ControlNet. |
| `references/ltx25.md` | LTX-2.5 22B (`ltx25`, `ltx25_distilled`) filenames, Gemma 4 12B + DiffVAE/ConvVAE + 48 kHz Audio VAE + fast-only Spatial Upscaler ×2 setup, 2-stage Distilled vs 1-stage Dev & FLF2V topologies, `704p`/`512p` presets, `8k+1` frame grid (`1–361`), narrative prompting, dialogue/acoustic rules, and native `8188` extensions. |

## Architecture Quick Matrix

| `model_type` | Std Defaults (`steps/cfg/sampler/sched`, `shift`) | Fast Mode | Weights / VAE | Negative | Modes & Input Rules | FPS / Duration / Grid | Alignment & Bounds | Active Modules & `cnBranch` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `wan22_i2v` | `20/3.5/euler/simple`, `shift=5.0` | UI default; `4/1.0/euler/simple` + I2V LightX2V hi/lo | Dual-UNet (`high≠low`), `umt5_xxl`, `wan_2.1_vae` | `cfg > 1` | `i2v` (`t2v`→`wan22_t2v`); `start_image` req, `last_image` opt | `16 fps`, `1–7 s` (`0.5 s` step), `16d+1` (≤`113`) | `%16`, `64–4096 px` | `lora` (`high`/`low`/`both`) |
| `wan22_t2v` | `20/3.5/euler/simple`, `shift=5.0` | UI default; `4/1.0/euler/simple` + T2V LightX2V hi/lo | Dual-UNet (`high≠low`), `umt5_xxl`, `wan_2.1_vae` | `cfg > 1` | `t2v` (`i2v`→`wan22_i2v`) | `16 fps`, `1–7 s` (`0.5 s` step), `16d+1` (≤`113`) | `%16`, `64–4096 px` | `lora` (`high`/`low`/`both`) |
| `wan22_5b` | `20/5.0/uni_pc/simple`, `shift=8.0` | Standard 20-step only | Single UNet (`9.31 GiB`), `umt5_xxl`, **`wan2.2_vae`** | Yes | `t2v` / `i2v`; `i2v` req `start_image` | `24 fps`, `1–5 s` (`0.5 s` step), `24d+1` (≤`121`) | `%32`, `64–4096 px` | `lora` |
| `minimax_h3` | `20/1.0/res_multistep/simple` | `8/1.0/res_multistep/simple` + FL2V Turbo LoRA + `SigmaShift` | Single UNet, `qwen3vl_32b`, dual-VAE (vid+aud) | No | `t2v` / `i2v` (`ref`→`minimax_h3_ref`); `i2v` req `start_image` or ControlNet, `last_image` opt | `24 fps`, `4–15 s` (`1 s` step), **`17k+5`** (`5–362`) | `%32`, `64–4096 px` | `lora, controlnet` (`minimax_h3`) |
| `minimax_h3_ref` | `20/1.0/res_multistep/simple` | `4/1.0/res_multistep/simple` + Ref2V Turbo LoRA + `SigmaShift` | Single UNet, `qwen3vl_32b`, dual-VAE (vid+aud) | No | `ref` only; ≤9 img, ≤3 vid, ≤3 aud, ≤12 total, ≥1 visual | `24 fps`, `4–15 s` (`1 s` step), **`17k+5`** (`5–362`) | `%32`, `64–4096 px` | `lora, controlnet` (`minimax_h3`) |
| `ltx25_distilled` | — | UI default; `8/1.0/euler_ancestral/ltx25_distilled` (2-stage ×2; FLF2V 1-stage) | Single UNet, `gemma4_12b`, dual-VAE (48 kHz aud) + upscaler ×2 | No | `t2v` / `i2v`; `i2v` req `start_image`, `last_image` opt | `24 fps`, `2–15 s` (`1 s` step), **`8k+1`** (`1–361`) | `%64`, `128–4096 px` | `lora` (`ltxv`) |
| `ltx25` | `30/3.0/euler_ancestral/ltxv` (1-stage; `audio_cfg≥7.0`) | Variant: `ltx25_distilled` | Single UNet, `gemma4_12b`, dual-VAE (48 kHz aud) | Yes | `t2v` / `i2v`; `i2v` req `start_image`, `last_image` opt | `24 fps`, `2–15 s` (`1 s` step), **`8k+1`** (`1–361`) | `%32`, `64–4096 px` | `lora` (`ltxv`) |

Duration bounds on `wan22*` (`1–7 s` on 14B, `1–5 s` on 5B; `0.5 s` minimum on raw `POST /api/generate/submit`) are Generate panel limits; custom `4k+1` frame counts run on native ComfyUI (`8188`).

## Task Routing Heuristics

- **Silent 14B motion quality or start-end frame transitions**: Choose `wan22_i2v` (single start frame via `WanImageToVideo`, or start+end frame transition via `WanFirstLastFrameToVideo`) or `wan22_t2v` (text-only). Both run in 4 steps by default in the Generate panel.
- **Lightweight 16 GB VRAM silent video at 24 fps**: Choose `wan22_5b` (`wan2.2_ti2v_5B_fp16.safetensors`, `9.31 GiB`), which handles both `t2v` and start-frame `i2v` under one `model_type`.
- **24 fps video + 48 kHz stereo audio (dialogue, SFX, multi-shot)**: Default to **`ltx25_distilled`** (fast 2-stage 8+3 step T2V/I2V or 1-stage FLF2V; much faster with sharp 2-stage spatial detail). Switch to Standard Dev (`ltx25`, 1-stage 30-step) only when you explicitly need negative prompts, stronger CFG adherence, or Dev-trained LoRAs.
- **Synchronized 24 fps video + 32 kHz stereo audio with video ControlNet**: Choose `minimax_h3` for `t2v`, start/end-frame `i2v`, or video-ControlNet driving without a start frame.
- **Identity-locked character, choreography transfer, or voice cloning**: Choose `minimax_h3_ref` with `1–12` mixed references in `ComfyUI/input/` (at least one image or video reference required).

## Key Guardrails

- **Never mix Wan 2.2 14B and 5B VAEs**: `wan22_i2v` and `wan22_t2v` require `wan_2.1_vae.safetensors` (`0.24 GiB`), whereas `wan22_5b` requires `wan2.2_vae.safetensors` (`1.31 GiB`).
- **Keep Wan 2.2 14B high/low UNets and LightX2V LoRAs paired by mode**: `unet_high` and `unet_low` must be distinct files; I2V uses LightX2V `v1` and T2V uses LightX2V `v1.1`. The Generate panel UI defaults to fast mode (`fast: true`), while raw `/api/generate/submit` defaults omitted `speed` to `"standard"` unless `speed: "fast"` is passed.
- **Restrict end-frame (`last_image`) transitions to `wan22_i2v`, `minimax_h3` (`i2v`), and `ltx25*` (`i2v`)**: `wan22_5b` accepts `start_image` only, and `minimax_h3_ref` takes all assets through `refs`.
- **Keep LTX-2.5 components and pipelines matched**: Pair `ltx25*` strictly with LTX-2.5 `gemma4-12b-with-proj-ltx-2.5-*` (stock Gemma 4 and LTX-2.3 Gemma 3 weights fail) plus `ltx-2.5-audio-vae-bf16.safetensors` (`0.34 GiB`). `ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors` (`0.93 GiB` in `models/latent_upscale_models/`) is mandatory for `ltx25_distilled` T2V and single-frame I2V (`%64` resolution), whereas FLF2V and Standard Dev (`ltx25`, `%32`) run 1-stage without it. Write LTX-2.5 prompts as one flowing present-tense English paragraph (`"..."` dialogue without `<d>` tags).
- **Budget for MiniMax H3 video's `19.52–19.53 GiB` minimum DiT weights**: In the official whitelist, `w4a8` quantization is provided only for `minimax_h3_image`; video FL2VA and Ref2VA weights start at `fp8_scaled` (`19.52 GiB`) and `int8_convrot` (`19.53 GiB`), paired with both a video VAE and `minimax_h3_audio_vae_fp32.safetensors` (`0.56 GiB`).
- **Enforce MiniMax H3 `17k+5` frame grid, `%32` resolution bounds, and prompt schemas**: Duration uses integer seconds `4–15 s` aligned to `17k+5` frames (explicit `length` `5–362`), resolution validates `%32` alignment across `64–4096 px` with no total-pixel cap (presets target `H3-Base`'s native `short_edge = 768` across `16:9`..`21:9`, up to 1792×768 / 768×1792), `minimax_h3` uses the 3-part prompt vs 6-part on `minimax_h3_ref`, and `<d>` tags contain only `[Language]` plus pure spoken lines with `(S1)` kept outside `<d>`.
- **Supply explicit audio references for voice cloning in `minimax_h3_ref`**: Video references pass visual frames only; source video audio tracks are not wired into `MiniMaxH3ReferenceToVideo`.

## Related Skills

- `model-selection-and-vram` — GPU quantization matrix, VRAM tier buildouts, and dynamic offloading flags for 16–32 GB+ cards
- `models-image-multimodal` — `minimax_h3_image` 2K–6K image generation (`w4a8` / `int8_convrot`) sharing the Qwen3-VL 32B Text Encoder
- `workflows-control-and-postprocess` — ControlNet preprocessing (`gen_preprocess_image`), strength/range tuning, and wildcard management
- `comfyui-extended-models` — out-of-panel video and audio architectures on native ComfyUI (`8188`), including Wan 2.1 VACE, LTX-2.3 IC-LoRA templates, LTX-2.5 DFR/A2V extensions, HunyuanVideo 1.5, and ACE-Step 1.5
