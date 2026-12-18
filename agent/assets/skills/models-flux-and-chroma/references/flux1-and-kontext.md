# FLUX.1, Schnell, Kontext & Native Ecosystem

Official whitelist weights, `FluxGuidance` vs panel `cfg` rules, single-image Kontext editing, ControlNet defaults, and native ComfyUI (`8188`) extensions for `flux1`, `flux1_schnell`, and `flux1_kontext`.

## 1. Official Whitelist Weights & Components

### Checkpoints & Diffusion Models

| Role | Filename | Target Folder | Size | Runtime Surface & Notes |
| :--- | :--- | :--- | :---: | :--- |
| Dev All-in-One Checkpoint | `flux1-dev-fp8.safetensors` | `models/checkpoints/` | `16.06 GiB` | Panel `flux1` FP8 checkpoint packaging |
| Schnell All-in-One Checkpoint | `flux1-schnell-fp8.safetensors` | `models/checkpoints/` | `16.05 GiB` | Panel `flux1_schnell` 4-step FP8 checkpoint |
| Dev Split DiT | `flux1-dev.safetensors` | `models/diffusion_models/` | `22.17 GiB` | Panel `flux1` native BF16 DiT |
| Schnell Split DiT | `flux1-schnell.safetensors` | `models/diffusion_models/` | `22.15 GiB` | Panel `flux1_schnell` native BF16 DiT |
| Kontext Dev DiT | `flux1-dev-kontext_fp8_scaled.safetensors` | `models/diffusion_models/` | `11.09 GiB` | Panel `flux1_kontext` FP8 scaled single-ref edit DiT |
| Krea Dev DiT | `flux1-krea-dev_fp8_scaled.safetensors` | `models/diffusion_models/` | `11.09 GiB` | Panel `flux1` FP8 scaled photoreal/aesthetic Dev variant |
| Fill Dev DiT | `flux1-fill-dev.safetensors` | `models/diffusion_models/` | `22.17 GiB` | Native ComfyUI (`8188`) BF16 inpaint/outpaint DiT |
| Fill Dev OneReward DiT | `flux.1-fill-dev-OneReward-transformer_fp8.safetensors` | `models/diffusion_models/` | `11.09 GiB` | Native ComfyUI (`8188`) OneReward-tuned FP8 Fill DiT |
| Canny Dev DiT | `flux1-canny-dev.safetensors` | `models/diffusion_models/` | `22.17 GiB` | Native ComfyUI (`8188`) BF16 Canny-conditioned DiT |
| PiD 1024-to-4096 Upscale DiT | `pid_flux1_1024_to_4096_4step_bf16.safetensors` | `models/diffusion_models/` | `2.54 GiB` | Native ComfyUI (`8188`) 4-step BF16 upscaling DiT |

### Dual Text Encoders, VAE, ControlNets & Extensions

| Role | Filename | Target Folder | Size | Runtime Surface & Notes |
| :--- | :--- | :--- | :---: | :--- |
| Text Encoder 1 (`clip`) | `clip_l.safetensors` | `models/text_encoders/` | `0.23 GiB` | Required with `DualCLIPLoader` (`type="flux"`) |
| Text Encoder 2 (`clip2`, Default) | `t5xxl_fp8_e4m3fn_scaled.safetensors` | `models/text_encoders/` | `4.80 GiB` | Panel default Text Encoder; note exact `_scaled` filename suffix |
| Text Encoder 2 (`clip2`, Full) | `t5xxl_fp16.safetensors` | `models/text_encoders/` | `9.12 GiB` | Full-precision FP16 T5-XXL for 24 GB+ GPUs |
| VAE (`vae`) | `ae.safetensors` | `models/vae/` | `0.31 GiB` | 16-channel FLUX.1 VAE (shared with `chroma` and `zimage`) |
| ControlNet Union Pro 2.0 | `FLUX.1-dev-ControlNet-Union-Pro-2.0-fp8.safetensors` | `models/controlnet/` | `1.99 GiB` | Panel `flux1` default for `pose`, `canny`, and `depth` |
| ControlNet MistoLine | `mistoline_flux.dev_v1.safetensors` | `models/controlnet/` | `2.60 GiB` | Panel `flux1` default for `lineart` |
| ControlNet Jasper Upscaler | `jasper-flux-dev-upscaler.safetensors` | `models/controlnet/` | `3.34 GiB` | Panel `flux1` default for `tile` restoration |
| Depth Dev LoRA | `flux1-depth-dev-lora.safetensors` | `models/loras/` | `1.16 GiB` | Native ComfyUI (`8188`) depth-conditioned LoRA |
| Removal Timestep LoRA | `removal_timestep_alpha-2-1740.safetensors` | `models/loras/` | `0.08 GiB` | Native ComfyUI (`8188`) object-removal LoRA |
| Redux Style Model | `flux1-redux-dev.safetensors` | `models/style_models/` | `0.12 GiB` | Native ComfyUI (`8188`) `StyleModelApply` weight |
| SigCLIP Vision Encoder | `sigclip_vision_patch14_384.safetensors` | `models/clip_vision/` | `0.80 GiB` | Native ComfyUI (`8188`) vision encoder for Redux and USO |
| ByteDance USO Projector | `uso-flux1-projector-v1.safetensors` | `models/model_patches/` | `0.02 GiB` | Native ComfyUI (`8188`) `ModelPatchLoader` projector |
| ByteDance USO DiT LoRA | `uso-flux1-dit-lora-v1.safetensors` | `models/loras/` | `0.45 GiB` | Native ComfyUI (`8188`) USO DiT companion LoRA |

## 2. Loading, Sampling & FluxGuidance Mechanics

- **Split vs checkpoint packaging**: Split mode pairs `UNETLoader` + `DualCLIPLoader` (`clip_name1="clip_l.safetensors"`, `clip_name2="t5xxl_fp8_e4m3fn_scaled.safetensors"`, `type="flux"`) + `VAELoader` (`ae.safetensors`) + 16-channel `EmptySD3LatentImage`. Checkpoint mode loads `flux1-dev-fp8.safetensors` or `flux1-schnell-fp8.safetensors` via `CheckpointLoaderSimple`.
- **Panel `cfg: 1.0` rule**: In ComfyCarry, `flux1` and `flux1_schnell` wire `CLIPTextEncode` → `EmptySD3LatentImage` → `KSampler` with `cfg` passed directly to `KSampler`, omitting both `FluxGuidance` and `ModelSamplingFlux`. Always keep `cfg: 1.0` in `ui_generate_set_params`—passing `2.5` or `3.5` activates true CFG over-amplification and produces burned, blown-out colors.
- **Native ComfyUI `FluxGuidance` tuning (`8188`)**: When building custom FLUX.1 Dev graphs on port `8188`, keep `KSampler` at `cfg=1.0` and insert `FluxGuidance` on the positive conditioning stream (`3.5` baseline; `2.0–2.8` for raw natural portrait skin; `1.0` for `flux1-schnell`).
- **Speed pair routing**: `flux1` (`20` steps, `euler`/`simple`) switches to `flux1_schnell` (`4` steps, `euler`/`simple`) when `fast: true` is set or `model_type: "flux1_schnell"` is passed directly.

## 3. Prompting, Typography & Portrait Realism

- **Natural-language layering**: Write full English sentences ordered as `[Subject appearance & attire] + [Core action & interaction] + [Environment, lighting & camera lens] + [Typography]`. Avoid Danbooru `(tag:weight)` chains; negative prompts are inactive across `flux1`, `flux1_schnell`, and `flux1_kontext`.
- **Double-quoted on-image text**: Always wrap exact rendered copy in English double quotes (`"COMFY CARRY"`, `"ACCESS GRANTED"`) and specify both the physical carrier and material style (`a glowing cyan and magenta neon sign mounted on wet red brick reading "COMFY CARRY"`).
- **Eliminating plastic skin & cleft-chin bias**: Drop generic buzzwords such as `photorealistic`, which bias FLUX.1 Dev toward glossy studio retouching and exaggerated cleft chins on close-ups. Specify physical micro-texture directly (`natural skin texture, subtle microscopic pores, faint skin blemishes, fine peach fuzz, unretouched raw photography, soft window light`) and lower `FluxGuidance` to `2.0–2.8` when running on native ComfyUI (`8188`).

## 4. FLUX.1 Kontext Single-Image Editing (`flux1_kontext`)

- **Mode switch & capability bounds**: Setting `mode: "ref"` on `flux1` automatically switches to `flux1_kontext`. On the Generate panel, `flux1_kontext` accepts at most `1` reference image (`refs: [{name, type: "image"}]`; native ComfyUI `8188` can chain multiple `ReferenceLatent` nodes), locks speed mode, and disables ControlNet while keeping `lora`, `i2i`, `upscale`, `hires`, and `face` available.
- **Backend `ReferenceLatent` topology**: Unlike low-denoise `i2i`, `flux1_kontext` in `mode: "ref"` samples from a fresh `EmptySD3LatentImage` at full `denoise=1.0`. The backend wires `LoadImage` → `FluxKontextImageScale` → `VAEEncode` → `ReferenceLatent` onto positive conditioning, followed by a fixed internal `FluxGuidance` (`guidance=2.5`) into `KSampler` (`cfg=1.0`, `20` steps, `euler`, `simple`). Always keep panel `cfg: 1.0`.
- **Edit instruction phrasing**: State both the requested modification and the visual invariants that must stay fixed:
  - **Outfit swap**: `A full-body photo of the same person from the reference image wearing a silver cybernetic jacket with LED trim in a neon alley, keeping identical facial features, hairstyle, and posture.`
  - **Environment relight**: `The same person and pose from the reference image, placed inside a warm wooden cabin lit by fireplace glow and golden candlelight, preserving facial identity and clothing.`
  - **Object or text cleanup**: `The exact same scene as the reference image in clean unretouched photography without any watermarks, captions, or logos.`

## 5. ControlNet, Multi-LoRA & Native ComfyUI Extensions

### Panel ControlNet Defaults (`flux1` Only, `cnBranch: "flux"`)

FLUX.1 ControlNets operate in latent space (`ControlNetApplyAdvanced` receives `vae`); ControlNet is inactive on `flux1_schnell` and `flux1_kontext`.

| Slot | Default Whitelist Model (`models/controlnet/`) | Default `strength` | Default `start` / `end` |
| :--- | :--- | :---: | :---: |
| `pose` | `FLUX.1-dev-ControlNet-Union-Pro-2.0-fp8.safetensors` | `0.90` | `0.0` – `0.65` |
| `canny` | `FLUX.1-dev-ControlNet-Union-Pro-2.0-fp8.safetensors` | `0.70` | `0.0` – `0.80` |
| `depth` | `FLUX.1-dev-ControlNet-Union-Pro-2.0-fp8.safetensors` | `0.80` | `0.0` – `0.80` |
| `lineart` | `mistoline_flux.dev_v1.safetensors` | `0.65` | `0.0` – `1.00` |
| `tile` | `jasper-flux-dev-upscaler.safetensors` | `0.60` | `0.0` – `1.00` |

- **Multi-LoRA weight discipline**: FLUX.1 attention saturates quickly when multiple LoRAs stack; clamp individual LoRA strengths to `0.4–0.7` in multi-LoRA combinations to prevent grid noise and color clipping.
- **Native ComfyUI (`8188`) specialist workflows**:
  - **Fill Dev inpaint/outpaint**: Wire `LoadImage` + `LoadImageMask` (or `LoadImage` mask output) → optional `ImagePadForOutpainting` → `VAEEncodeForInpaint` → `flux1-fill-dev.safetensors` or `flux.1-fill-dev-OneReward-transformer_fp8.safetensors` for seam-free region reconstruction.
  - **Redux style remix**: Wire `CLIPVisionLoader` (`sigclip_vision_patch14_384.safetensors`) + `LoadImage` → `CLIPVisionEncode`, and `StyleModelLoader` (`flux1-redux-dev.safetensors`) → `StyleModelApply` into positive conditioning to transfer visual style without prose style descriptions.
  - **ByteDance USO subject/style decoupling**: Apply `ModelPatchLoader` (`uso-flux1-projector-v1.safetensors`) + `LoraLoader` (`uso-flux1-dit-lora-v1.safetensors`) alongside SigCLIP features (`sigclip_vision_patch14_384.safetensors`).
  - **Canny / Depth / Removal / PiD**: Run `flux1-canny-dev.safetensors` for dedicated Canny DiT generation, `flux1-depth-dev-lora.safetensors` or `removal_timestep_alpha-2-1740.safetensors` on Dev, and `pid_flux1_1024_to_4096_4step_bf16.safetensors` for 4-step 1K-to-4K diffusion upscaling.

## 6. Panel Configuration Examples & Troubleshooting

### `flux1` T2I with On-Image Text & ControlNet (`ui_generate_set_params`)

```json
{
  "model_type": "flux1",
  "mode": "t2i",
  "unet": "flux1-dev.safetensors",
  "clip": "clip_l.safetensors",
  "clip2": "t5xxl_fp8_e4m3fn_scaled.safetensors",
  "vae": "ae.safetensors",
  "positive": "Cinematic night street portrait of a courier holding a terminal screen displaying \"ACCESS GRANTED\", natural skin texture, subtle microscopic pores, wet asphalt reflections, 35mm lens.",
  "resolution": "1024x1024",
  "steps": 20,
  "cfg": 1.0,
  "sampler": "euler",
  "scheduler": "simple",
  "control_nets": {
    "pose": {
      "enabled": true,
      "model": "FLUX.1-dev-ControlNet-Union-Pro-2.0-fp8.safetensors",
      "image": "openpose/pose_ref.png",
      "strength": 0.9,
      "start": 0.0,
      "end": 0.65
    }
  }
}
```

### `flux1_kontext` Single-Image Reference Edit (`ui_generate_set_params`)

```json
{
  "model_type": "flux1_kontext",
  "mode": "ref",
  "unet": "flux1-dev-kontext_fp8_scaled.safetensors",
  "clip": "clip_l.safetensors",
  "clip2": "t5xxl_fp8_e4m3fn_scaled.safetensors",
  "vae": "ae.safetensors",
  "positive": "Change her outfit to an emerald evening gown in a chandelier ballroom, keeping identical facial identity, hairstyle, and pose.",
  "refs": [{ "name": "character_ref_01.png", "type": "image" }],
  "resolution": "1024x1024",
  "steps": 20,
  "cfg": 1.0,
  "sampler": "euler",
  "scheduler": "simple"
}
```

### Troubleshooting

| Symptom | Root Cause | Fix |
| :--- | :--- | :--- |
| Overexposed, burned, or posterized output | Panel `cfg` raised above `1.0` (e.g. `2.5` or `3.5`), or non-FLUX.1 VAE mounted | Reset panel `cfg` to `1.0` and verify `vae: "ae.safetensors"` with `DualCLIPLoader` (`type="flux"`). |
| CUDA OOM on 12–16 GB GPUs | `t5xxl_fp16.safetensors` (`9.12 GiB`) paired with BF16 `flux1-dev.safetensors` (`22.17 GiB`) | Switch `clip2` to `t5xxl_fp8_e4m3fn_scaled.safetensors` (`4.80 GiB`) and use `flux1-dev-fp8.safetensors` (`16.06 GiB`) or `flux1-krea-dev_fp8_scaled.safetensors` (`11.09 GiB`). |
| Kontext output ignores reference identity or drifts | Submitted via `i2i` instead of `mode: "ref"` on `flux1_kontext`, wrong DiT loaded, or prompt omits preserved traits | Use `model_type: "flux1_kontext"`, `mode: "ref"`, `unet: "flux1-dev-kontext_fp8_scaled.safetensors"`, `cfg: 1.0`, and explicitly name preserved identity/pose traits. |
