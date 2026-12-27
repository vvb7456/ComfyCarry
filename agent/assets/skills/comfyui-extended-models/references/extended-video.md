# Extended Video & Audio-Video Architectures

Configure out-of-panel video and synchronized audio-video architectures running on native ComfyUI (`8188`).

## 1. LTX-Video 2B, LTX-2 (19B) & LTX-2.3 (22B)

Standard **LTX-2.5 22B** (`ltx25`, `ltx25_distilled`, Gemma 4 12B, 48 kHz audio) runs directly in the Generate panel (see `models-video`). Use native ComfyUI (`8188`) for legacy LTX-Video 2B, LTX-2 (19B), LTX-2.3 (22B, Gemma 3 12B, **24 kHz stereo** audio, IC-LoRA / ID-LoRA editing), and advanced LTX-2.5 canvas extensions (DFR, Temporal ×2 upscaler, Audio-to-Video, Dev 2-stage with rank-450 LoRA).

### Official Templates

- **LTX-2.3 (22B)**: `video_ltx2_3_t2v.json`, `video_ltx2_3_i2v.json`, `video_ltx2_3_ia2v.json`, `video_ltx2_3_flf2v.json`, `video_ltx2_3_ic_lora.json`, `video_ltx2_3_id_lora.json`
- **LTX-2 (19B)**: `video_ltx2_t2v.json`, `video_ltx2_t2v_distilled.json`, `video_ltx2_i2v.json`, `video_ltx2_i2v_distilled.json`

### Whitelist Weights & External Gaps

- **All-in-one checkpoints (`models/checkpoints/`)**:
  - LTX-2.3 22B: `ltx-2.3-22b-dev.safetensors` (`42.98 GiB`), `ltx-2.3-22b-dev-fp8.safetensors` (`27.14 GiB`), `ltx-2.3-22b-distilled-fp8.safetensors` (`27.50 GiB`)
  - LTX-2 19B: `ltx-2-19b-dev.safetensors` (`40.31 GiB`), `ltx-2-19b-dev-fp8.safetensors` (`25.22 GiB`), `ltx-2-19b-distilled.safetensors` (`40.31 GiB`)
  - LTX-Video 2B: `ltx-video-2b-v0.9.5.safetensors` (`5.91 GiB`), `ltx-video-2b-v0.9.safetensors` (`8.73 GiB`)
- **Split transformers (`models/diffusion_models/`)**:
  - `ltx-2.3-22b-dev_transformer_only_bf16.safetensors` (`39.13 GiB`), `ltx-2-19b-distilled_transformer_only_bf16.safetensors` (`35.17 GiB`)
- **Gemma 3 Text Encoders & projection connectors (`models/text_encoders/`)**:
  - Text Encoders: `gemma_3_12B_it.safetensors` (`22.71 GiB`), `gemma_3_12B_it_fp8_scaled.safetensors` (`12.30 GiB`), `gemma_3_12B_it_fp4_mixed.safetensors` (`8.80 GiB`)
  - Connectors: `ltx-2.3_text_projection_bf16.safetensors` (`2.15 GiB`), `ltx-2-19b-embeddings_connector_distill_bf16.safetensors` (`2.67 GiB`)
- **Whitelist distilled, IC-LoRA & control LoRAs (`models/loras/`)**:
  - LTX-2.3: `ltx-2.3-22b-distilled-lora-384-1.1.safetensors` (`7.08 GiB`), `ltx-2.3-22b-distilled-lora-384.safetensors` (`7.08 GiB`), `ltx_2.3_22b_distilled_1.1_lora_dynamic_fro09_avg_rank_111_bf16.safetensors` (`2.55 GiB`), `ltx-2.3-22b-ic-lora-outpaint.safetensors` (`1.22 GiB`), `ltx-2.3-22b-ic-lora-union-control-ref0.5.safetensors` (`0.61 GiB`), `ltx-2.3-id-lora-talkvid-3k.safetensors` (`1.08 GiB`), `ltx2.3-transition.safetensors` (`0.36 GiB`), `googlyeyes-ltx-2.3-rank32-step03000.safetensors` (`0.30 GiB`)
  - LTX-2: `ltx-2-19b-distilled-lora-384.safetensors` (`7.15 GiB`), `ltx-2-19b-ic-lora-canny-control.safetensors` (`0.61 GiB`), `ltx-2-19b-ic-lora-depth-control.safetensors` (`0.61 GiB`), `ltx-2-19b-ic-lora-pose-control.safetensors` (`0.61 GiB`), `ltx-2-19b-lora-camera-control-dolly-left.safetensors` (`0.30 GiB`), `ltx2-squish.safetensors` (`0.40 GiB`), `gemma-3-12b-it-abliterated_lora_rank64_bf16.safetensors` (`0.59 GiB`)
- **External gaps**: `ltx-2.3-spatial-upscaler-x2-1.1.safetensors` (`models/latent_upscale_models/`, required for two-stage 2× spatial latent upscaling) and `moge_2_vitl_normal_fp16.safetensors` (`models/geometry_estimation/`, normal-guided workflows) are absent from the official whitelist; download via URL with `model_type="latent_upscale_models"` or explicit `target_path`.

### Node Topology & Frame/Resolution Grid

1. **Model & Text Encoder loading**:
   - **Checkpoint path**: `CheckpointLoaderSimple` + `LTXVAudioVAELoader` + `LTXAVTextEncoderLoader` loading Gemma 3 12B with built-in projection.
   - **Split transformer path**: `UNETLoader` + `DualCLIPLoader` with `type="ltxv"` pairing Gemma 3 12B and `ltx-2.3_text_projection_bf16.safetensors` or `ltx-2-19b-embeddings_connector_distill_bf16.safetensors` + dedicated video and audio VAE loaders.
2. **Joint AV latent & hard grid rules**: `EmptyLTXVLatentVideo` requires **`length = 8n + 1`** frames (`9, 17, 25, 33, 65, 97, 121, 129`) and width/height divisible by **`32`**. Merge with `LTXVEmptyLatentAudio` through `LTXVConcatAVLatent`, and feed positive/negative conditioning plus frame rate into `LTXVConditioning`.
3. **Sampling & spatial upscale**: Dev workflows run `LTXVScheduler` + `CFGGuider` + `SamplerCustomAdvanced` (`20–40` steps); Distilled workflows run `ManualSigmas` (`8` steps) + `CFGGuider` with `cfg=1.0` + `SamplerCustomAdvanced`. Two-stage upscale templates insert `LTXVLatentUpsampler` before a refinement pass.
4. **Decode & mux**: `LTXVSeparateAVLatent` splits video to `VAEDecodeTiled` and audio to `LTXVAudioVAEDecode` (**24 kHz stereo**) → `CreateVideo` → `SaveVideo`.
5. **Hallucinated node guard**: Never emit `LTX2 Conditioning`, `Combine Audio-Video VAE Decode`, `FlowMatchEuler`, `Dual Text Encoder Loader`, or `Load Text Encoder`.

## 2. HunyuanVideo 1.0 & HunyuanVideo 1.5

- **HunyuanVideo 1.0**:
  - Official template: `hunyuan_video_text_to_video.json`
  - Whitelist weights: `models/diffusion_models/hunyuan_video_t2v_720p_bf16.safetensors` (`23.88 GiB`), `models/text_encoders/llava_llama3_fp8_scaled.safetensors` (`8.47 GiB`) + `clip_l.safetensors` (`0.23 GiB`), `models/vae/hunyuan_video_vae_bf16.safetensors` (`0.46 GiB`).
- **HunyuanVideo 1.5**:
  - Official templates: `video_hunyuan_video_1.5_720p_t2v.json`, `video_hunyuan_video_1.5_720p_i2v.json`
  - Whitelist weights: `models/diffusion_models/hunyuanvideo1.5_720p_t2v_fp16.safetensors` (`15.51 GiB`), `hunyuanvideo1.5_720p_i2v_fp16.safetensors` (`15.51 GiB`), `hunyuanvideo1.5_1080p_sr_distilled_fp16.safetensors` (`15.52 GiB`), multi-task editing/generation variant `capybara_v0.1.safetensors` (`15.51 GiB`); `models/vae/hunyuanvideo15_vae_fp16.safetensors` (`2.35 GiB`); `models/text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors` (`8.74 GiB`) + `byt5_small_glyphxl_fp16.safetensors` (`0.41 GiB`); `models/clip_vision/sigclip_vision_patch14_384.safetensors` (`0.80 GiB`, I2V vision encoder).
  - External gap: `hunyuanvideo15_latent_upsampler_1080p.safetensors` (`models/latent_upscale_models/`) is absent from the official whitelist; download with explicit `target_path="{ComfyUI}/models/latent_upscale_models/hunyuanvideo15_latent_upsampler_1080p.safetensors"` when running 1080p super-resolution.
- **HunyuanVideo 1.5 node topology**:
  - Loaders: `UNETLoader` + **`DualCLIPLoader` with `type="hunyuan_video_15"`** (`qwen_2.5_vl_7b_fp8_scaled.safetensors` + `byt5_small_glyphxl_fp16.safetensors`) + `VAELoader` (`hunyuanvideo15_vae_fp16.safetensors`).
  - Sampling & frame grid: `length = 4n + 1` frames at 1280×720; `ModelSamplingSD3` with `shift=7` → `BasicScheduler` with `scheduler="simple"` and `steps=20` + `KSamplerSelect` (`"euler"`) + `CFGGuider` (`6.0`) + `SamplerCustomAdvanced`.
  - Decode & save: `VAEDecode` or `VAEDecodeTiled` → `CreateVideo` → `SaveVideo`.
  - Hallucinated node/scheduler guard: Never use `FlowMatch` as a scheduler name, and never use `HunyuanVideo Model Loader` or `HunyuanVideo VAE Decode`.

## 3. Wan 2.1, Wan 2.2 Canvas Variants & Other Video Models

Standard `wan22_i2v`, `wan22_t2v`, and `wan22_5b` run in the Generate panel (see `models-video`); the specialized variants below run on native ComfyUI (`8188`):

| Model Family | Official Whitelist Weights | Companion VAEs / Text Encoders / LoRAs | Use Case & Official Templates |
| :--- | :--- | :--- | :--- |
| Wan Alpha 2.1 RGBA | `models/diffusion_models/wan2.1_t2v_14B_fp8_scaled.safetensors` (`13.31 GiB`) | `models/loras/wan_alpha_2.1_rgba_lora.safetensors` (`0.29 GiB`), `models/vae/wan_alpha_2.1_vae_rgb_channel.safetensors` (`0.24 GiB`), `wan_alpha_2.1_vae_alpha_channel.safetensors` (`0.24 GiB`) | True Alpha-channel RGBA VFX/overlay generation; `video_wan2.1_alpha_t2v_14B.json`. |
| Wan 2.1 VACE | `models/diffusion_models/wan2.1_vace_14B_fp16.safetensors` (`32.29 GiB`), `wan2.1_vace_1.3B_fp16.safetensors` (`4.01 GiB`), `Wan2_1-VACE_module_14B_bf16.safetensors` (`5.68 GiB`) | `wan_2.1_vae.safetensors` (`0.24 GiB`) or `Wan2_1_VAE_bf16.safetensors` (`0.24 GiB`) + UMT5-XXL Text Encoder | Video-to-video repainting, relighting, inpainting, and reference driving; `video_wan_vace_14B_v2v.json`. |
| Wan 2.1 Base, FLF2V & Specialized | `wan2.1_t2v_1.3B_fp16.safetensors` (`2.64 GiB`), `wan2.1_i2v_480p_14B_fp16.safetensors` (`30.54 GiB`), `wan2.1_flf2v_720p_14B_fp16.safetensors` (`30.54 GiB`), `Wan2_1-I2V-14B-480p_fp8_e4m3fn_scaled_KJ.safetensors` (`15.50 GiB`), `Wan2_1-I2V-ATI-14B_fp8_e4m3fn.safetensors` (`15.96 GiB`), `Wan21-WanMove_fp8_scaled_e4m3fn_KJ.safetensors` (`15.28 GiB`), `wan2.1_fun_control_1.3B_bf16.safetensors` (`2.91 GiB`), `wan2.1_fun_inp_1.3B_bf16.safetensors` (`2.91 GiB`), `wan2.1_fun_camera_v1.1_1.3B_bf16.safetensors` (`3.01 GiB`), `wan2.1_fun_camera_v1.1_14B_bf16.safetensors` (`31.48 GiB`), `humo_17B_fp8_e4m3fn.safetensors` (`15.89 GiB`), `causal_forcing-framewise.safetensors` (`5.29 GiB`), `chrono_edit_14B_fp16.safetensors` (`30.54 GiB`) | `Wan2_1_VAE_fp32.safetensors` (`0.47 GiB`), `clip_vision_h.safetensors` (`1.18 GiB`), CausVid / LightX2V / `chronoedit_distill_lora.safetensors` (`0.35 GiB`) | Legacy Wan 2.1 trajectory control, camera control, first-last-frame, and video editing on native ComfyUI (`8188`). |
| Wan 2.2 Fun Control / Camera / Inpaint / Animate / S2V | `wan2.2_fun_control_high_noise_14B_fp8_scaled.safetensors` (`13.31 GiB`) + `low_noise` (`13.31 GiB`), `wan2.2_fun_control_5B_bf16.safetensors` (`9.32 GiB`), `wan2.2_fun_camera_high_noise_14B_fp8_scaled.safetensors` (`14.25 GiB`) + `low_noise` (`14.25 GiB`), `wan2.2_fun_inpaint_high_noise_14B_fp8_scaled.safetensors` (`13.31 GiB`) + `low_noise` (`13.31 GiB`), `wan2.2_fun_inpaint_5B_bf16.safetensors` (`9.31 GiB`), `Wan2_2-Animate-14B_fp8_e4m3fn_scaled_KJ.safetensors` (`17.14 GiB`), `wan2.2_s2v_14B_fp8_scaled.safetensors` (`15.27 GiB`) | `WanAnimate_relight_lora_fp16.safetensors` (`1.34 GiB`); 14B pairs with `wan_2.1_vae.safetensors` (`0.24 GiB`), 5B pairs with `wan2.2_vae.safetensors` (`1.31 GiB`) | Structural video control via `Wan22FunControlToVideo` (`video_wan2_2_14B_fun_control.json`, `video_wan2_2_5B_fun_control.json`), character animation, and speech-to-video. |
| Void (CogVideoX-Fun 1.5) | `models/diffusion_models/void_pass1.safetensors` (`10.38 GiB`), `void_pass2.safetensors` (`10.38 GiB`) | `models/vae/cogvideox_vae.safetensors` (`0.40 GiB`) | Two-pass video object removal and inpainting. |
| Kandinsky 5 Lite Video | `models/diffusion_models/kandinsky5lite_t2v_sft_5s.safetensors` (`4.26 GiB`), `kandinsky5lite_i2v_5s.safetensors` (`4.26 GiB`) | Qwen2.5-VL + CLIP Text Encoders | Lightweight 5 s T2V and I2V clips. |
| SVD XT | `models/checkpoints/svd_xt.safetensors` (`8.90 GiB`) | Single-file checkpoint | Short 14–25 frame static-image motion tests. |

## 4. VRAM & Troubleshooting Rules

- **16 GB VRAM**: Run FP8 LTX (`ltx-2.3-22b-dev-fp8.safetensors` `27.14 GiB` or `ltx-2-19b-dev-fp8.safetensors` `25.22 GiB` with `gemma_3_12B_it_fp4_mixed.safetensors` `8.80 GiB` or `gemma_3_12B_it_fp8_scaled.safetensors` `12.30 GiB`) or FP16 HunyuanVideo 1.5 (`15.51 GiB`) under default DynamicVRAM offloading or `vram: "lowvram"` with optional `text_enc_precision: "fp8_e4m3fn"` (see `model-selection-and-vram`; never set `highvram` on 16 GB GPUs). Because multi-stage weights total ~`26–39 GiB`, offloading on 16 GB VRAM requires **`≥32 GB` system RAM** (`64 GB` recommended to avoid swap thrashing or host RAM OOM; switch to `ComfyUI-GGUF` Q4/Q5 weights when system RAM is tight).
- **24 GB+ VRAM**: Suitable for `hunyuan_video_t2v_720p_bf16.safetensors` (`23.88 GiB`) and LTX-2.3 BF16 weights with dynamic offloading.
- **LTX `Dimension mismatch`**: Fix `EmptyLTXVLatentVideo` so `length` satisfies `8n + 1` and both width and height are multiples of `32`.
- **LTX Text Encoder `KeyError` / `Shape mismatch`**: Use `LTXAVTextEncoderLoader` for all-in-one `models/checkpoints/` weights, and `DualCLIPLoader` with `type="ltxv"` plus the matching projection/embeddings connector for `models/diffusion_models/` transformer-only weights.
