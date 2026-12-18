# MiniMax H3 Audio-Video Generation

Configure MiniMax H3 four-component audio-video weights, `768 px` short-edge presets, `17k+5` frame alignment, multimodal reference limits, 3-part and 6-part prompt schemas, `<d>` dialogue tags, and video ControlNet.

## 1. Official Whitelist Weights & Four-Component Setup

MiniMax H3 co-generates 24 fps H.264 video and 32 kHz stereo audio in one forward pass. Every run requires **four loaded weights**: main DiT (`unet`), Qwen3-VL 32B Text Encoder (`clip`, `CLIPLoader` type `minimax`), video VAE (`vae`), and audio VAE (`audio_vae`).

In the official whitelist, `w4a8` weights are provided only for `minimax_h3_image`; video DiT weights start at `19.52 GiB` (`fp8_scaled`) and `19.53 GiB` (`int8_convrot`), and pruned BF16 (`37.46 GiB`) is listed for FL2VA only.

| Component Role | Filename | Size | Directory | Target `model_type` / Notes |
| :--- | :--- | :---: | :--- | :--- |
| **FL2VA DiT (INT8)** | `minimax_h3_fl2va_pruned_int8_convrot.safetensors` | `19.53 GiB` | `diffusion_models/` | `minimax_h3` (`t2v` / `i2v`), official recommended |
| **FL2VA DiT (FP8)** | `minimax_h3_fl2va_pruned_fp8_scaled.safetensors` | `19.52 GiB` | `diffusion_models/` | `minimax_h3` (`t2v` / `i2v`), FP8 Scaled |
| **FL2VA DiT (BF16)** | `minimax_h3_fl2va_pruned_bf16.safetensors` | `37.46 GiB` | `diffusion_models/` | `minimax_h3` (`t2v` / `i2v`), 48 GB+ VRAM (with dynamic offloading) or 80 GB+ VRAM |
| **Ref2VA DiT (INT8)** | `minimax_h3_ref2va_pruned_int8_convrot.safetensors` | `19.53 GiB` | `diffusion_models/` | `minimax_h3_ref` (`ref`), official recommended |
| **Ref2VA DiT (FP8)** | `minimax_h3_ref2va_pruned_fp8_scaled.safetensors` | `19.52 GiB` | `diffusion_models/` | `minimax_h3_ref` (`ref`), FP8 Scaled |
| **Text Encoder (Default NVFP4)** | `qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors` | `14.61 GiB` | `text_encoders/` | Shared with `minimax_h3_image`; NVFP4 AWQ |
| **Text Encoder (INT8 ConvRot)** | `qwen3vl_32b_minimax_h3_int8_convrot.safetensors` | `25.28 GiB` | `text_encoders/` | Shared INT8 ConvRot option (32–48 GB+ VRAM with offloading) |
| **Text Encoder (BF16)** | `qwen3vl_32b_minimax_h3_bf16.safetensors` | `47.97 GiB` | `text_encoders/` | Shared full-precision BF16 option (80 GB+ VRAM) |
| **Video VAE (Default)** | `minimax_h3_video_vae_fp16.safetensors` | `4.85 GiB` | `vae/` | Standard FP16 video decoder |
| **Video VAE (Light)** | `minimax_h3_video_vae_int8_convrot.safetensors` | `2.62 GiB` | `vae/` | INT8 ConvRot video decoder for 16–24 GB GPUs |
| **Audio VAE (Required)** | `minimax_h3_audio_vae_fp32.safetensors` | `0.56 GiB` | `vae/` | Mandatory 32 kHz stereo decoder (`VAEDecodeAudio`) |
| **FL2V 8-Step Turbo** | `minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors` | `1.82 GiB` | `loras/` | Auto-injected on `minimax_h3` when `fast: true` |
| **Ref2V 4-Step Turbo** | `minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors` | `1.82 GiB` | `loras/` | Auto-injected on `minimax_h3_ref` when `fast: true` |
| **Fun Union 2.0 ControlNet** | `minimax_h3_fun_controlnet_union_2.0_pruned_int8_convrot.safetensors` | `4.22 GiB` | `model_patches/` | `cnBranch: "minimax_h3"` (`pose, canny, depth, lineart`) |

## 2. FL2VA vs Ref2VA Modes, Fast Mode & Multimodal Limits

- **`minimax_h3` (FL2VA via `MiniMaxH3ImageToVideo`)**:
  - **Mode routing**: Supports `t2v` and `i2v`; switching mode to `ref` switches `model_type` to `minimax_h3_ref`.
  - **Start/end conditioning**: In `i2v`, either `video.ref_image` (`start_image` on `/api/generate/submit`) or an active ControlNet slot satisfies the start condition, allowing control-video driving without a start frame. Optional `video.last_image` (`last_image`) anchors the closing frame.
- **`minimax_h3_ref` (Ref2VA via `MiniMaxH3ReferenceToVideo`)**:
  - **Reference payload**: Runs `ref` mode only with `refs` items `{type: "image" | "video" | "audio", name: "<file in ComfyUI/input/>"}`.
  - **Hard count limits**: **≤ 9 images**, **≤ 3 videos**, **≤ 3 audios**, **≤ 12 total**, and **≥ 1 visual reference** (`image` or `video`; audio-only submissions fail validation), matching both Generate panel validation and upstream `MiniMaxH3ReferenceToVideo` ports.
  - **Video reference audio handling**: Video references feed visual frames only (`LoadVideo → GetVideoComponents` image output); source video audio tracks are not wired into `MiniMaxH3ReferenceToVideo`. Upload a separate `type: "audio"` file whenever cloning voice or sound.
- **Sampling & fast-mode auto-injection**:
  - **Distilled guider**: CFG-distilled sampling (`BasicGuider` + `SamplerCustomAdvanced`, `res_multistep` / `simple`, `cfg=1.0`, no negative prompt).
  - **Fast-mode auto-injection**: Standard mode uses `20` steps. Setting `fast: true` switches `minimax_h3` to **`8` steps** and `minimax_h3_ref` to **`4` steps**, auto-injecting and basename-deduplicating the matched Turbo LoRA via `LoraLoaderModelOnly` (32B Text Encoder untouched; `adaln` missing-key notices on pruned DiTs are expected) plus `MiniMaxH3SigmaShift(shift_video=12.0, shift_audio=3.0)`.

## 3. Resolution Presets & `17k+5` Frame Alignment Table

- **Resolution bounds, start-frame fit & `768 px` short-edge presets**: Both the Generate panel and backend validate `width` and `height` as multiples of `32` within `64–4096 px` per side with no total-pixel hard cap. Start-frame auto-fit scales the shorter edge to `768 px` (`%32` aligned), and built-in presets match upstream `H3-Base`'s default `short_edge = 768` across full aspect ratios: 1344×768 (`16:9`), 768×1344 (`9:16`), 1024×768 (`4:3`), 768×1024 (`3:4`), 768×768 (`1:1`), 1792×768 (`21:9`), and 768×1792 (`9:21`). In the official MiniMax H3 architecture, native 2K regeneration belongs to a separate `H3-Regenerate-2K` stage that is not open-sourced (open-source weights are `H3-Base` `FL2VA` and `Ref2VA`); for 1080p/2K delivery locally, sample `H3-Base` around `short_edge = 768` rather than pushing single-pass base sampling to 2K, then run a separate video upscaler pass such as SeedVR2 on native ComfyUI (`8188`).
- **Duration & `17k+5` frame grid (`24 fps`)**: Generate panel `duration_s` takes integer seconds **`4–15`** (`1 s` step) and rounds `24 * duration_s` up to `17k + 5`. Direct `/api/generate/submit` requests also accept explicit `length` in **`5–362`** satisfying `(length - 5) % 17 == 0` (such as `5`, `22`, `39`, `56`, `73`, `90`).

| `duration_s` | 24 × s | Aligned `length` (`17k + 5`) | Clip Length | `duration_s` | 24 × s | Aligned `length` (`17k + 5`) | Clip Length |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **4 s** | 96 | **107** (17×6+5) | `4.46 s` | **10 s** | 240 | **243** (17×14+5) | `10.13 s` |
| **5 s** | 120 | **124** (17×7+5) | `5.17 s` | **11 s** | 264 | **277** (17×16+5) | `11.54 s` |
| **6 s** | 144 | **158** (17×9+5) | `6.58 s` | **12 s** | 288 | **294** (17×17+5) | `12.25 s` |
| **7 s** | 168 | **175** (17×10+5) | `7.29 s` | **13 s** | 312 | **328** (17×19+5) | `13.67 s` |
| **8 s** | 192 | **192** (17×11+5) | `8.00 s` | **14 s** | 336 | **345** (17×20+5) | `14.38 s` |
| **9 s** | 216 | **226** (17×13+5) | `9.42 s` | **15 s** | 360 | **362** (17×21+5) | `15.08 s` |

## 4. Audio-Visual Prompt Schemas (3-Part vs 6-Part)

Write structural prose in natural English (spoken lines inside `<d>` may use any language tag).

### Schema A: 3-Part Basic / I2V / FL2VA (`minimax_h3`)

When `start_image` / `last_image` keyframes are provided, prepend a keyframe-timestamp alignment line before the three fields:

```text
How the reference pictures align with the target video — <Picture 1> aligns with the 0.00-second mark of the target video; <Picture 2> aligns with the 8.00-second mark of the target video.
integrated_multimodal_description: [Shot 1] Live-action, cinematic medium shot of a rain-soaked detective in a neon alley. He turns toward the lens and (S1) says in a low, gravelly baritone: <d>[English] We are out of time.</d> [Shot 2] At 00:04.200, close-up of his hand drawing a glowing flare pistol as thunder cracks overhead.
overall_soundscape: Heavy rain pelting metal awnings, splashing puddles, and a sharp thunderclap.
non_diegetic_music: Low analog synth pulse building tension.
```

- **Pure `t2v` & score-free runs**: Omit the keyframe alignment line on pure `t2v` runs, and set `non_diegetic_music: N/A` when no background score is wanted.

### Schema B: 6-Part Multimodal Reference (`minimax_h3_ref`)

Number assets 1-based per type in `refs` order (`<Picture 1>`, `<Video 1>`, `<Audio 1>`) and bind tracked entities to `<Subject N>`. In `retention_analysis`, apply official retention tokens — visual: `fully_preserved`, `partially_preserved`, `attribute_transfer`, `weak_reference`; audio: `fully_copy`, `partially_copy`, `reference`, `weak_reference`:

```text
subject_definitions: <Subject 1> is the martial artist depicted in <Picture 1>. <Video 1> provides the staff choreography and camera pacing. <Audio 1> provides the calm, resonant voice timbre.
summary: [reference generation] Generate a cinematic video of <Subject 1> performing the choreography from <Video 1> in a misty bamboo grove while speaking with the voice timbre of <Audio 1>.
retention_analysis:
<Subject 1>: fully_preserved - maintain the exact face, hair, and linen robe from <Picture 1>.
<Video 1>: attribute_transfer - transfer the martial arts stances and staff motion trajectory.
<Audio 1>: reference - match the calm vocal timbre and steady cadence without copying background noise.
detailed_description: [Shot 1] Live-action, cinematic medium tracking shot of <Subject 1> executing the swift staff sweep from <Video 1> amid drifting bamboo mist. [Shot 2] At 00:03.200, settling into stance, (S1) speaks in a calm, resonant voice matching <Audio 1>: <d>[English] Focus your breath.</d>
overall_soundscape: Rustling bamboo leaves, crisp wooden staff whooshes, and firm footsteps on damp earth.
non_diegetic_music: N/A
```

## 5. `<d>` Dialogue Tag Syntax & Lip-Sync Control

- **Strict `<d>` boundary**: Place speaker IDs `(S1)`, `(S2)` or unison `(S1,S2)` plus vocal timbre, emotion, and action prose **outside** `<d>...</d>`. Put **only** `[Language]` (`[English]`, `[Chinese]`, `[Japanese]`, etc.) and the pure spoken text **inside** `<d>...</d>` with zero stage directions:
  - **English dialogue**: `(S1) whispers in a hushed, trembling voice: <d>[English] My God, it is real.</d>`
  - **Chinese dialogue**: `(S1) speaks in a low, urgent tone: <d>[Chinese] 我们没时间了。</d>`
- **Multi-speaker & silent-character control**: Keep `(S1)` and `(S2)` consistent across `[Shot N]` cuts. For on-screen characters who stay silent, specify `lips remain tightly closed, no vocalization` to prevent hallucinated speech.

## 6. Video ControlNet & Payload Examples

Both `minimax_h3` and `minimax_h3_ref` support `pose`, `canny`, `depth`, and `lineart` slots via `minimax_h3_fun_controlnet_union_2.0_pruned_int8_convrot.safetensors` (`4.22 GiB` in `models/model_patches/`, applied through `ModelPatchLoader` + `MiniMaxH3FunControlNetApply`). Pass an uploaded control video (`.mp4`, `.webm`, or `.mov` in `ComfyUI/input/`, such as a preprocessed video produced by `gen_preprocess_image`) via `control_nets.<slot>.image`—the backend loads it exclusively through `VHS_LoadVideo` at `24 fps` capped to `length`, so static images are rejected.

### `minimax_h3_ref` 4-Step Fast Multimodal Reference (`ui_generate_set_params`)

```json
{
  "task": "video",
  "model_type": "minimax_h3_ref",
  "mode": "ref",
  "fast": true,
  "unet": "minimax_h3_ref2va_pruned_int8_convrot.safetensors",
  "clip": "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors",
  "vae": "minimax_h3_video_vae_int8_convrot.safetensors",
  "audio_vae": "minimax_h3_audio_vae_fp32.safetensors",
  "refs": [
    { "name": "ref_singer.png", "type": "image" },
    { "name": "ref_dance.mp4", "type": "video" },
    { "name": "ref_soprano.wav", "type": "audio" }
  ],
  "positive": "subject_definitions: <Subject 1> is the woman in <Picture 1>. <Video 1> provides dance motion. <Audio 1> provides soprano vocal timbre.\nsummary: [reference generation] Generate <Subject 1> dancing with <Video 1> choreography in a glass conservatory while singing in <Audio 1> timbre.\nretention_analysis:\n<Subject 1>: fully_preserved - keep face, hairstyle, and dress from <Picture 1>.\n<Video 1>: attribute_transfer - transfer body choreography.\n<Audio 1>: reference - match soprano timbre and vibrato.\ndetailed_description: [Shot 1] Cinematic medium shot of <Subject 1> dancing gracefully in sunlit conservatory beams. At 00:02.500, camera pushes in as (S1) sings in a bright soprano matching <Audio 1>: <d>[English] Morning light breaks through.</d>\noverall_soundscape: Soft birdsong outside glass and light footsteps on stone.\nnon_diegetic_music: Gentle acoustic guitar arpeggios.",
  "width": 1344,
  "height": 768,
  "steps": 4,
  "cfg": 1.0,
  "sampler": "res_multistep",
  "scheduler": "simple",
  "seed": 2048,
  "video": {
    "mode": "ref",
    "duration_s": 5
  }
}
```

### `minimax_h3` Video ControlNet Driving Without Start Frame (`ui_generate_set_params`)

```json
{
  "task": "video",
  "model_type": "minimax_h3",
  "mode": "i2v",
  "fast": true,
  "unet": "minimax_h3_fl2va_pruned_int8_convrot.safetensors",
  "clip": "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors",
  "vae": "minimax_h3_video_vae_int8_convrot.safetensors",
  "audio_vae": "minimax_h3_audio_vae_fp32.safetensors",
  "control_nets": {
    "pose": {
      "enabled": true,
      "model": "minimax_h3_fun_controlnet_union_2.0_pruned_int8_convrot.safetensors",
      "image": "control_skeleton.mp4",
      "strength": 0.85,
      "start": 0.0,
      "end": 1.0
    }
  },
  "positive": "integrated_multimodal_description: [Shot 1] A contemporary dancer performing expressive choreography following the skeletal motion on a spotlighted wooden stage, lips remain tightly closed, no vocalization.\noverall_soundscape: Subtle wooden floor creaks, cloth rustles, and soft breathing.\nnon_diegetic_music: Solo cello and piano duet.",
  "width": 1344,
  "height": 768,
  "steps": 8,
  "cfg": 1.0,
  "sampler": "res_multistep",
  "scheduler": "simple",
  "seed": 31415,
  "video": {
    "mode": "i2v",
    "duration_s": 5
  }
}
```
