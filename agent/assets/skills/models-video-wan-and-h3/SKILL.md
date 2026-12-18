---
name: models-video-wan-and-h3
description: Configure and prompt Wan 2.2 silent video and MiniMax H3 audio-video workflows in ComfyCarry. Use when generating T2V, I2V, start-end frame transitions, or multimodal reference videos with wan22_i2v, wan22_t2v, wan22_5b, minimax_h3, or minimax_h3_ref, <d> dialogue tags, and 17k+5 frame grids.
modes: all
---

# Wan 2.2 & MiniMax H3 Video Models

Configure weights, frame grids, conditioning inputs, and structured motion or audio-visual prompts for all Generate panel video architectures (`wan22_i2v`, `wan22_t2v`, `wan22_5b`, `minimax_h3`, `minimax_h3_ref`). All Generate panel video workflows use `split` packaging, natural-language prompts, and `batch_size = 1`.

## Bundled References

Load on demand via `read_skill("models-video-wan-and-h3", "<path>")`:

| Reference Path | Load When You Need |
| :--- | :--- |
| `references/wan22.md` | Wan 2.2 14B dual-UNet (`wan22_i2v`, `wan22_t2v`) and 5B single-UNet (`wan22_5b`) filenames, 4-step LightX2V LoRA wiring, `WanFirstLastFrameToVideo` start-end transitions, motion prompting, and native ComfyUI (`8188`) Fun/S2V/Animate templates. |
| `references/minimax-h3-video.md` | MiniMax H3 FL2VA (`minimax_h3`) and Ref2VA (`minimax_h3_ref`) filenames, dual-VAE setup, `768 px` short-edge presets, `17k+5` frame alignment (`5–362`), multimodal reference limits, 3-part vs 6-part prompt schemas, `<d>` dialogue tag syntax, and video ControlNet. |

## Architecture Quick Matrix

| `model_type` | Std Defaults (`steps/cfg/sampler/sched`, `shift`) | Fast Mode | Weights / VAE | Negative | Modes & Input Rules | FPS / Duration / Grid | Alignment & Bounds | Active Modules & `cnBranch` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `wan22_i2v` | `20/3.5/euler/simple`, `shift=5.0` | UI default; `4/1.0/euler/simple` + I2V LightX2V hi/lo | Dual-UNet (`high≠low`), `umt5_xxl`, `wan_2.1_vae` | `cfg > 1` | `i2v` (`t2v`→`wan22_t2v`); `start_image` req, `last_image` opt | `16 fps`, `1–7 s` (`0.5 s` step), `16d+1` (≤`113`) | `%16`, `64–4096 px` | `lora` (`high`/`low`/`both`) |
| `wan22_t2v` | `20/3.5/euler/simple`, `shift=5.0` | UI default; `4/1.0/euler/simple` + T2V LightX2V hi/lo | Dual-UNet (`high≠low`), `umt5_xxl`, `wan_2.1_vae` | `cfg > 1` | `t2v` (`i2v`→`wan22_i2v`) | `16 fps`, `1–7 s` (`0.5 s` step), `16d+1` (≤`113`) | `%16`, `64–4096 px` | `lora` (`high`/`low`/`both`) |
| `wan22_5b` | `20/5.0/uni_pc/simple`, `shift=8.0` | Standard 20-step only | Single UNet (`9.31 GiB`), `umt5_xxl`, **`wan2.2_vae`** | Yes | `t2v` / `i2v`; `i2v` req `start_image` | `24 fps`, `1–5 s` (`0.5 s` step), `24d+1` (≤`121`) | `%32`, `64–4096 px` | `lora` |
| `minimax_h3` | `20/1.0/res_multistep/simple` | `8/1.0/res_multistep/simple` + FL2V Turbo LoRA + `SigmaShift` | Single UNet, `qwen3vl_32b`, dual-VAE (vid+aud) | No | `t2v` / `i2v` (`ref`→`minimax_h3_ref`); `i2v` req `start_image` or ControlNet, `last_image` opt | `24 fps`, `4–15 s` (`1 s` step), **`17k+5`** (`5–362`) | `%32`, `64–4096 px` | `lora, controlnet` (`minimax_h3`) |
| `minimax_h3_ref` | `20/1.0/res_multistep/simple` | `4/1.0/res_multistep/simple` + Ref2V Turbo LoRA + `SigmaShift` | Single UNet, `qwen3vl_32b`, dual-VAE (vid+aud) | No | `ref` only; ≤9 img, ≤3 vid, ≤3 aud, ≤12 total, ≥1 visual | `24 fps`, `4–15 s` (`1 s` step), **`17k+5`** (`5–362`) | `%32`, `64–4096 px` | `lora, controlnet` (`minimax_h3`) |

Duration bounds on `wan22*` (`1–7 s` on 14B, `1–5 s` on 5B; `0.5 s` minimum on raw `POST /api/generate/submit`) are Generate panel limits; custom `4k+1` frame counts run on native ComfyUI (`8188`).

## Task Routing Heuristics

- **Silent 14B motion quality or start-end frame transitions**: Choose `wan22_i2v` (single start frame via `WanImageToVideo`, or start+end frame transition via `WanFirstLastFrameToVideo`) or `wan22_t2v` (text-only). Both run in 4 steps by default in the Generate panel.
- **Lightweight 16 GB VRAM silent video at 24 fps**: Choose `wan22_5b` (`wan2.2_ti2v_5B_fp16.safetensors`, `9.31 GiB`), which handles both `t2v` and start-frame `i2v` under one `model_type`.
- **Synchronized 24 fps video + 32 kHz stereo audio (dialogue, SFX, BGM)**: Choose `minimax_h3` for `t2v`, start/end-frame `i2v`, or video-ControlNet driving without a start frame.
- **Identity-locked character, choreography transfer, or voice cloning**: Choose `minimax_h3_ref` with `1–12` mixed references in `ComfyUI/input/` (at least one image or video reference required).

## Key Guardrails

- **Never mix Wan 2.2 14B and 5B VAEs**: `wan22_i2v` and `wan22_t2v` require `wan_2.1_vae.safetensors` (`0.24 GiB`), whereas `wan22_5b` requires `wan2.2_vae.safetensors` (`1.31 GiB`).
- **Keep Wan 2.2 14B high/low UNets and LightX2V LoRAs paired by mode**: `unet_high` and `unet_low` must be distinct files; I2V uses LightX2V `v1` and T2V uses LightX2V `v1.1`. The Generate panel UI defaults to fast mode (`fast: true`), while raw `/api/generate/submit` defaults omitted `speed` to `"standard"` unless `speed: "fast"` is passed.
- **Restrict end-frame (`last_image`) transitions to `wan22_i2v` and `minimax_h3` (`i2v`)**: `wan22_5b` accepts `start_image` only, and `minimax_h3_ref` takes all assets through `refs`.
- **Budget for MiniMax H3 video's `19.52–19.53 GiB` minimum DiT weights**: In the official whitelist, `w4a8` quantization is provided only for `minimax_h3_image`; video FL2VA and Ref2VA weights start at `fp8_scaled` (`19.52 GiB`) and `int8_convrot` (`19.53 GiB`), paired with both a video VAE and `minimax_h3_audio_vae_fp32.safetensors` (`0.56 GiB`).
- **Enforce MiniMax H3 `17k+5` frame grid, `%32` resolution bounds, and prompt schemas**: Duration uses integer seconds `4–15 s` aligned to `17k+5` frames (explicit `length` `5–362`), resolution validates `%32` alignment across `64–4096 px` with no total-pixel cap (presets target `H3-Base`'s native `short_edge = 768` across `16:9`..`21:9`, up to 1792×768 / 768×1792), `minimax_h3` uses the 3-part prompt vs 6-part on `minimax_h3_ref`, and `<d>` tags contain only `[Language]` plus pure spoken lines with `(S1)` kept outside `<d>`.
- **Supply explicit audio references for voice cloning in `minimax_h3_ref`**: Video references pass visual frames only; source video audio tracks are not wired into `MiniMaxH3ReferenceToVideo`.

## Related Skills

- `model-selection-and-vram` — GPU quantization matrix, VRAM tier buildouts, and dynamic offloading flags for 16–32 GB+ cards
- `models-multimodal-image` — `minimax_h3_image` 2K–6K image generation (`w4a8` / `int8_convrot`) sharing the Qwen3-VL 32B Text Encoder
- `workflows-control-and-postprocess` — ControlNet preprocessing (`gen_preprocess_image`), strength/range tuning, and wildcard management
- `comfyui-extended-models` — out-of-panel video and audio architectures on native ComfyUI (`8188`), including Wan 2.1 VACE, LTX-2.3, HunyuanVideo 1.5, and ACE-Step 1.5
