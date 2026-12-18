# Wan 2.2 Video Generation

Configure Wan 2.2 14B dual-UNet and 5B single-UNet weights, 4-step LightX2V acceleration, start-end frame transitions, and motion prompts across the Generate panel and native ComfyUI (`8188`).

## 1. Official Whitelist Weights & Component Pairing

### Panel Core Weights, VAEs & Text Encoders

| Role | Filename | Size | Directory | Target `model_type` / Notes |
| :--- | :--- | :---: | :--- | :--- |
| **14B I2V High UNet** | `wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors` | `13.31 GiB` | `diffusion_models/` | `wan22_i2v` (`unet_high`, stage 1) |
| **14B I2V Low UNet** | `wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors` | `13.31 GiB` | `diffusion_models/` | `wan22_i2v` (`unet_low`, stage 2) |
| **14B T2V High UNet** | `wan2.2_t2v_high_noise_14B_fp8_scaled.safetensors` | `13.31 GiB` | `diffusion_models/` | `wan22_t2v` (`unet_high`, stage 1) |
| **14B T2V Low UNet** | `wan2.2_t2v_low_noise_14B_fp8_scaled.safetensors` | `13.31 GiB` | `diffusion_models/` | `wan22_t2v` (`unet_low`, stage 2) |
| **5B TI2V Single UNet** | `wan2.2_ti2v_5B_fp16.safetensors` | `9.31 GiB` | `diffusion_models/` | `wan22_5b` (`unet`, both `t2v` and `i2v`) |
| **5B Dedicated VAE** | `wan2.2_vae.safetensors` | `1.31 GiB` | `vae/` | `wan22_5b` only; 16×16×4 compression |
| **14B Default VAE** | `wan_2.1_vae.safetensors` | `0.24 GiB` | `vae/` | `wan22_i2v` / `wan22_t2v` default |
| **14B BF16 VAE** | `Wan2_1_VAE_bf16.safetensors` | `0.24 GiB` | `vae/` | `wan22_i2v` / `wan22_t2v` BF16 option |
| **14B FP32 VAE** | `Wan2_1_VAE_fp32.safetensors` | `0.47 GiB` | `vae/` | `wan22_i2v` / `wan22_t2v` FP32 option |
| **Text Encoder (Default FP8)** | `umt5_xxl_fp8_e4m3fn_scaled.safetensors` | `6.27 GiB` | `text_encoders/` | Shared 14B/5B (`CLIPLoader` type `wan`) |
| **Text Encoder (INT8 ConvRot)** | `umt5_xxl_int8_convrot.safetensors` | `5.30 GiB` | `text_encoders/` | Best for Ampere / 16 GB VRAM |
| **Text Encoder (FP16)** | `umt5_xxl_fp16.safetensors` | `10.59 GiB` | `text_encoders/` | Full-precision FP16 option |
| **Text Encoder (BF16)** | `umt5-xxl-enc-bf16.safetensors` | `10.58 GiB` | `text_encoders/` | Full-precision BF16 option |

### 14B 4-Step Acceleration LoRAs (`loras/`)

| LoRA Pair | Filename | Size | Notes |
| :--- | :--- | :---: | :--- |
| **I2V LightX2V v1** | `wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors` | `1.14 GiB` | Auto-injected on `unet_high` in `wan22_i2v` fast mode |
| **I2V LightX2V v1** | `wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors` | `1.14 GiB` | Auto-injected on `unet_low` in `wan22_i2v` fast mode |
| **T2V LightX2V v1.1** | `wan2.2_t2v_lightx2v_4steps_lora_v1.1_high_noise.safetensors` | `1.14 GiB` | Auto-injected on `unet_high` in `wan22_t2v` fast mode |
| **T2V LightX2V v1.1** | `wan2.2_t2v_lightx2v_4steps_lora_v1.1_low_noise.safetensors` | `1.14 GiB` | Auto-injected on `unet_low` in `wan22_t2v` fast mode |
| **I2V Lightning A14B** | `Wan2.2-Lightning_I2V-A14B-4steps-lora_HIGH_fp16.safetensors` | `0.57 GiB` | Manual standard-mode alternative (`apply: "high"`) |
| **I2V Lightning A14B** | `Wan2.2-Lightning_I2V-A14B-4steps-lora_LOW_fp16.safetensors` | `0.57 GiB` | Manual standard-mode alternative (`apply: "low"`) |
| **I2V Rank64 1022** | `wan2.2_i2v_A14b_high_noise_lora_rank64_lightx2v_4step_1022.safetensors` | `0.59 GiB` | Manual standard-mode alternative (`apply: "high"`) |
| **I2V Rank64 1022** | `wan2.2_i2v_A14b_low_noise_lora_rank64_lightx2v_4step_1022.safetensors` | `0.69 GiB` | Manual standard-mode alternative (`apply: "low"`) |

## 2. 14B Dual-UNet vs 5B Single-UNet Architecture

- **14B mode-specific `model_type` keys (`wan22_i2v` vs `wan22_t2v`)**: Switching between `i2v` and `t2v` on 14B switches `model_type` between `wan22_i2v` and `wan22_t2v` because each mode uses dedicated high/low UNet pairs and mode-specific LightX2V LoRAs (`v1` for I2V, `v1.1` for T2V).
- **14B two-stage handoff**: `unet_high` and `unet_low` must be distinct files. Each passes through `ModelSamplingSD3(shift=5.0)` into chained `KSamplerAdvanced` nodes splitting at `steps // 2`:
  - **Stage 1 (`unet_high`)**: `0 → steps // 2` with `add_noise=True` and `return_with_leftover_noise=True` for global layout and motion trajectory.
  - **Stage 2 (`unet_low`)**: `steps // 2 → steps` with `add_noise=False` and `return_with_leftover_noise=False` for surface texture and temporal sharpness.
- **5B unified `model_type` (`wan22_5b`)**: Uses one UNet (`wan2.2_ti2v_5B_fp16.safetensors`) across `t2v` and `i2v`, `ModelSamplingSD3(shift=8.0)`, a single `KSampler` (`20/5.0/uni_pc/simple`), and `Wan22ImageToVideoLatent` (`start_image` present = `i2v`, omitted = `t2v`). Generate panel Wan 2.2 workflows do not use `clip_vision_h.safetensors` (`1.18 GiB`, used by Wan 2.1 I2V).

## 3. Fast Mode, LoRA Targeting & Deduplication

- **UI vs raw API speed default**:
  - **Generate panel UI (`ui_generate_set_params`)**: `wan22_i2v` and `wan22_t2v` default to fast mode (`fast: true` → `steps=4`, `cfg=1.0`, `euler`, `simple`).
  - **Direct `POST /api/generate/submit`**: Omitted `speed` defaults to `"standard"` (`steps=20`, `cfg=3.5`, `euler`, `simple`); pass `"speed": "fast"` (with `steps: 4, cfg: 1.0`) for 4-step runs.
  - **5B (`wan22_5b`)**: Runs standard 20-step sampling only.
- **Auto-injection & basename deduplication**: In 14B fast mode, the backend workflow prepends the matched high/low LightX2V 4-step LoRA pair (`strength=1.0`) via `LoraLoaderModelOnly`. Reserve `loras` for style or character LoRAs; if the matching LightX2V filename appears in `loras`, basename deduplication skips auto-injection and applies the custom `strength` without double-loading.
- **Stage targeting (`apply`)**: 14B LoRA entries accept `apply: "high" | "low" | "both"` (default `"both"`). Use `"both"` (`0.6–0.9` strength) for style/character LoRAs, or `"high"` / `"low"` when pairing stage-split acceleration LoRAs in standard mode.

## 4. Start/End Frames, Resolutions & Frame Formulas

- **Start and end frame conditioning (`wan22_i2v`)**:
  - **Single start frame**: Passing `video.ref_image` (`start_image` on `/api/generate/submit`) alone wires **`WanImageToVideo`**.
  - **Start + end frame transition**: Passing both `video.ref_image` and `video.last_image` automatically switches to **`WanFirstLastFrameToVideo`** (`start_image` + `end_image` ports) for A-to-B transitions.
  - **Aspect-ratio alignment**: Match `ref_image` and `last_image` aspect ratios to target `width` and `height`. `wan22_5b` accepts `ref_image` (`start_image`) only.
- **Resolution bounds, start-frame fit & presets**: Both the Generate panel and backend validate per-side `64–4096 px` aligned to `%16` (14B) or `%32` (5B) with no total-pixel hard cap. Start-frame auto-fit scales proportionally toward ~`921,600` pixels; stay near `480p` / `720p` presets for single-pass motion quality and 16–24 GB VRAM budgets. Generate panel duration bounds are `1–7 s` in `0.5 s` steps on 14B (`16 fps`, `length = 16 * duration_s + 1`, max `113` frames; raw `/api/generate/submit` accepts `0.5 s` min) and `1–5 s` in `0.5 s` steps on 5B (`24 fps`, `length = 24 * duration_s + 1`, max `121` frames); custom `4k+1` frame counts run on native ComfyUI (`8188`).
  - **14B `480p` presets (`%16` aligned)**: 832×480 (`16:9`), 480×832 (`9:16`), 640×480 (`4:3`), 480×640 (`3:4`), 640×640 (`1:1`), 1120×480 (`21:9`).
  - **14B `720p` presets (`%16` aligned)**: 1280×720 (`16:9`), 720×1280 (`9:16`), 960×720 (`4:3`), 720×960 (`3:4`), 960×960 (`1:1`), 1680×720 (`21:9`).
  - **5B `480p` presets (`%32` aligned)**: 832×448 (`16:9`), 448×832 (`9:16`), 640×480 (`4:3`), 480×640 (`3:4`), 640×640 (`1:1`), 1024×448 (`21:9`).
  - **5B `720p` presets (`%32` aligned)**: 1280×704 (`16:9`), 704×1280 (`9:16`), 960×704 (`4:3`), 704×960 (`3:4`), 960×960 (`1:1`), 1664×704 (`21:9`).

## 5. Motion & Camera Prompting

Write natural-language prose (`60–140` words); avoid Danbooru tag strings.

- **`t2v` 4-part flow**: `[Subject & visual traits] + [Continuous physical action & pacing] + [Camera movement & framing] + [Environment, lighting & atmospheric motion]`.
- **`i2v` motion-first flow**: Focus on motion direction, speed, secondary physics (hair, fabric, water, steam), and camera movement (`slow dolly-in`, `lateral tracking shot`, `pan right`, `locked-off tripod shot`) rather than re-describing first-frame appearance.
- **Start-end transitions**: Describe one continuous physical trajectory and camera path linking the opening frame to the closing frame.
- **Negative prompt**: Ignored at `cfg=1.0` in 14B fast mode (leave empty). For 14B standard mode (`cfg=3.5`) and `wan22_5b` (`cfg=5.0`), include:
  `overexposed, static frame, frozen motion, blurry details, warped anatomy, flickering, subtitles, watermark, worst quality, low resolution`

## 6. Panel & API Payload Examples

### 14B `wan22_i2v` 4-Step Fast Mode with Start + End Frames (`ui_generate_set_params`)

```json
{
  "task": "video",
  "model_type": "wan22_i2v",
  "mode": "i2v",
  "fast": true,
  "unet_high": "wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors",
  "unet_low": "wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors",
  "clip": "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
  "vae": "wan_2.1_vae.safetensors",
  "positive": "Smooth low-altitude drone dolly-in through a rain-slicked neon alley as steam rises from street vents, transitioning seamlessly into the wide skyline reveal.",
  "negative": "",
  "width": 832,
  "height": 480,
  "steps": 4,
  "cfg": 1.0,
  "sampler": "euler",
  "scheduler": "simple",
  "seed": 42,
  "video": {
    "mode": "i2v",
    "ref_image": "alley_start.png",
    "last_image": "skyline_end.png",
    "duration_s": 5
  }
}
```

### 5B `wan22_5b` 24 fps Standard Mode (`ui_generate_set_params`)

```json
{
  "task": "video",
  "model_type": "wan22_5b",
  "mode": "i2v",
  "unet": "wan2.2_ti2v_5B_fp16.safetensors",
  "clip": "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
  "vae": "wan2.2_vae.safetensors",
  "positive": "The red panda strums the acoustic guitar with lively paw motion while bamboo leaves sway gently in warm sunlight, steady medium close-up camera.",
  "negative": "static frame, blurry details, deformed paws, text, watermark, worst quality",
  "width": 1280,
  "height": 704,
  "steps": 20,
  "cfg": 5.0,
  "sampler": "uni_pc",
  "scheduler": "simple",
  "seed": 10086,
  "video": {
    "mode": "i2v",
    "ref_image": "red_panda_start.png",
    "duration_s": 4
  }
}
```

- **Direct `POST /api/generate/submit` keys**: Direct HTTP requests take top-level `positive_prompt`, `negative_prompt`, `start_image`, `last_image`, `duration_s`, and `speed: "fast"` on 14B fast runs.

## 7. Native ComfyUI (`8188`) Extension Templates

Out-of-panel Wan 2.2 workflows run on native ComfyUI (`8188`) via official templates (`video_wan2_2_14B_t2v.json`, `video_wan2_2_14B_i2v.json`, `video_wan2_2_14B_flf2v.json`, `video_wan2_2_5B_ti2v.json`, plus the extensions below). Preserve 14B (`wan_2.1_vae.safetensors`) vs 5B (`wan2.2_vae.safetensors`) VAE pairing. `video_wan_vace_*` belongs to Wan 2.1; see `comfyui-extended-models`.

| Extension | Official Template JSON | Whitelist Weights (`diffusion_models/` unless noted) | Key Nodes & External Dependencies |
| :--- | :--- | :--- | :--- |
| **Fun Control 14B** | `video_wan2_2_14B_fun_control.json` | `wan2.2_fun_control_high_noise_14B_fp8_scaled.safetensors` (`13.31 GiB`), `wan2.2_fun_control_low_noise_14B_fp8_scaled.safetensors` (`13.31 GiB`) | `Canny` + `Wan22FunControlToVideo` + dual `KSamplerAdvanced` |
| **Fun Control 5B** | `video_wan2_2_5B_fun_control.json` | `wan2.2_fun_control_5B_bf16.safetensors` (`9.32 GiB`) | `Wan22FunControlToVideo` + `wan2.2_vae.safetensors` |
| **Fun Camera 14B** | `video_wan2_2_14B_fun_camera.json` | `wan2.2_fun_camera_high_noise_14B_fp8_scaled.safetensors` (`14.25 GiB`), `wan2.2_fun_camera_low_noise_14B_fp8_scaled.safetensors` (`14.25 GiB`) | `WanCameraEmbedding` + `WanCameraImageToVideo` (`shift=8.0`) |
| **Fun Inpaint 14B** | `video_wan2_2_14B_fun_inpaint.json` | `wan2.2_fun_inpaint_high_noise_14B_fp8_scaled.safetensors` (`13.31 GiB`), `wan2.2_fun_inpaint_low_noise_14B_fp8_scaled.safetensors` (`13.31 GiB`) | `WanFunInpaintToVideo` with spatial/temporal mask |
| **Fun Inpaint 5B** | `video_wan2_2_5B_fun_inpaint.json` | `wan2.2_fun_inpaint_5B_bf16.safetensors` (`9.31 GiB`) | `WanFunInpaintToVideo` + `wan2.2_vae.safetensors` |
| **S2V 14B (Audio)** | `video_wan2_2_14B_s2v.json` | `wan2.2_s2v_14B_fp8_scaled.safetensors` (`15.27 GiB`) | `AudioEncoderLoader` + `WanSoundImageToVideo`; external `wav2vec2_large_english_fp16.safetensors` in `models/audio_encoders/` |
| **Animate 14B** | `video_wan2_2_14B_animate.json`, `video_wan_animate2_distilled.json` | `Wan2_2-Animate-14B_fp8_e4m3fn_scaled_KJ.safetensors` (`17.14 GiB`), `WanAnimate_relight_lora_fp16.safetensors` (`1.34 GiB`, `loras/`) | Character image + driving video motion/relight pipeline |
