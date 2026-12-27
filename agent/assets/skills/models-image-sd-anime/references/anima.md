# CircleStone Anima

Official whitelist assets, `CLIPLoader` configuration, standard vs 8-step Turbo sampling, LLLite model patches, Canny `ImageInvert` handling, and CircleStone tag conventions for `anima`.

## 1. Official Whitelist Assets

| Role | Filename | Target Directory | Size | Notes |
| :--- | :--- | :--- | :---: | :--- |
| Base DiT (Recommended) | `anima-base-v1.0.safetensors` | `models/diffusion_models/` | `3.89 GiB` | CircleStone Anima 2B anime DiT production release |
| Preview DiT | `anima-preview3-base.safetensors` | `models/diffusion_models/` | `3.89 GiB` | Experimental preview DiT weight |
| Text Encoder (Required) | `qwen_3_06b_base.safetensors` | `models/text_encoders/` | `1.11 GiB` | Load with single `CLIPLoader` set to `type="stable_diffusion"` |
| VAE (Required) | `qwen_image_vae.safetensors` | `models/vae/` | `0.24 GiB` | Dedicated Anima / Qwen-Image VAE |
| Fast Turbo LoRA | `anima-turbo-lora-v0.2.safetensors` | `models/loras/` | `0.14 GiB` | Auto-prepended at `strength: 1.0` by the Generate panel UI when `fast: true` |
| LLLite Canny & Lineart Patch | `anima-lllite-any-test-like-v2.safetensors` | `models/model_patches/` | `0.02 GiB` | Serves both `canny` and `lineart` slots (`cnBranch: "anima"`) |
| LLLite Depth Patch | `anima-lllite-depth-1.safetensors` | `models/model_patches/` | `0.01 GiB` | Serves the `depth` slot (`cnBranch: "anima"`) |
| LLLite Inpainting Patch | `anima-lllite-inpainting-v2.safetensors` | `models/model_patches/` | `0.06 GiB` | Native ComfyUI (`8188`) `image_anima_lllite_image_inpainting.json` workflow |

## 2. Architecture, Loader & Fast Mode Mechanics

- **Packaging & unsupported CLIP controls**: `anima` supports standard `split` loading (`UNETLoader` + `CLIPLoader` + `VAELoader`) as well as merged `checkpoint` loading (`CheckpointLoaderSimple`). Because Anima encodes prompts with Qwen3 0.6B rather than CLIP, omit `clip_skip` and `vae_override`.
- **Mandatory `CLIPLoader` type**: In `split` workflows, load `qwen_3_06b_base.safetensors` (`1.11 GiB`) with a single `CLIPLoader` node and set `type="stable_diffusion"`. Never wire `DualCLIPLoader`, and never pick a Qwen CLIP type—other CLIP types route through the wrong ComfyUI Text Encoder loader/tokenizer path and cause load errors or broken conditioning.
- **Standard vs Fast / Turbo mode**:

| Mode | `fast` Flag | `steps` | `cfg` | `sampler` | `scheduler` | Negative Prompt | Turbo LoRA Handling |
| :--- | :---: | :---: | :---: | :--- | :--- | :---: | :--- |
| Standard Quality | `false` | `30` | `4.0` (`4.0–6.0`) | `er_sde` | `simple` | Enabled | None |
| Fast / Turbo | `true` | `8` | `1.0` | `euler` | `simple` | Disabled | Panel UI auto-prepends `anima-turbo-lora-v0.2.safetensors` (`strength: 1.0`) |

- **Turbo LoRA auto-injection**: Generate panel UI submissions (`ui_generate_set_params` + `ui_generate_submit`) with `fast: true` automatically prepend `anima-turbo-lora-v0.2.safetensors` at `strength: 1.0`, deduplicating by filename if already present in `loras`. Ensure `anima-turbo-lora-v0.2.safetensors` (`0.14 GiB`) is installed in `models/loras/`. Direct `POST /api/generate/submit` HTTP calls and manual native ComfyUI (`8188`) workflows must pass the LoRA explicitly.
- **Latent & resolution alignment**: Uses standard `EmptyLatentImage` with 8 px alignment step (`64–4096` px). Keep first-pass generation in 1.0–1.2 MP SDXL aspect-ratio buckets (1024×1024, 832×1216, 1216×832, 1344×768, 768×1344), then upscale via `hires` and `upscale`.

## 3. LLLite Spatial Control, Canny Auto-Invert & Inpainting

- **Supported panel slots (`cnBranch: "anima"`)**: Only `canny`, `depth`, and `lineart` are active on `anima` (`canny` and `lineart` use `anima-lllite-any-test-like-v2.safetensors`; `depth` uses `anima-lllite-depth-1.safetensors`). All LLLite weights reside in `models/model_patches/` rather than `models/controlnet/`.
- **Model-patch wiring**: LLLite patches modify the DiT model stream via `ModelPatchLoader` + `AnimaLLLiteApply` (`model`, `model_patch`, `image`, `strength`, `start_percent`, `end_percent`; `AnimaLLLiteApply` requires no `vae` input). When stacking `canny` and `depth` together, tune each patch `strength` to `0.7–0.85`.
- **Canny auto-invert (`ImageInvert`)**: `anima-lllite-any-test-like-v2.safetensors` was trained on **black lines over a white background**, whereas `CannyEdgePreprocessor` outputs **white lines over a black background**. ComfyCarry automatically inserts `ImageInvert` between `LoadImage` and `AnimaLLLiteApply` whenever `canny` is enabled on `anima`. On native ComfyUI (`8188`), always insert `ImageInvert` after Canny edge extraction—omitting it breaks contour locking or inverts tonal regions.
- **FaceDetailer unpatched model routing**: ComfyCarry automatically feeds the unpatched base model (prior to `AnimaLLLiteApply`) into `FaceDetailer` so full-frame LLLite spatial patches do not corrupt cropped facial repaints. Follow the same branch pattern in custom port-`8188` graphs.
- **Inpainting workflows**: On the Generate panel, use the standard `i2i` module (`mode: "inpaint"`) for latent mask inpainting. For dedicated LLLite inpainting on native ComfyUI (`8188`, `image_anima_lllite_image_inpainting.json`), wire `UNETLoader` (`anima-base-v1.0.safetensors`) + `ModelPatchLoader` (`anima-lllite-inpainting-v2.safetensors`, `0.06 GiB`) + `AnimaLLLiteApply` + `CLIPLoader` (`qwen_3_06b_base.safetensors`, `type="stable_diffusion"`) + masked latent `KSampler` + `VAEDecode` (`qwen_image_vae.safetensors`).

## 4. CircleStone Prompting System

- **Tag formatting & underscore rule**: Write comma-separated lowercase English Danbooru/Gelbooru tags or short descriptive phrases. Replace underscores with spaces in ordinary tags (`school uniform`, `long hair`, `cherry blossoms`), **while preserving underscores in `score_*` tags** (`score_7`, `score_1`, `score_2`, `score_3`).
- **Tag ordering cascade**: `quality / score / era / safety` → `subject count` (`1girl`, `2girls`) → `character` → `series` → `@artist` (prefix artist style tokens with `@`) → `appearance, outfit, action, camera framing, lighting, scene`.
- **Positive starter**:
  `masterpiece, best quality, score_7, safe, 1girl, solo, <character>, <series>, @<artist>, ...`
- **Standard-mode negative baseline (`fast: false` only; omit when `fast: true`)**:
  `worst quality, low quality, score_1, score_2, score_3, artist name, blurry, jpeg artifacts, chromatic aberration`
- **Multi-character color-bleed control**: Anchor multiple subjects with explicit spatial tags (`left`, `right`, `foreground`, `background`) and append `mismatched clothing, color bleeding` to the standard-mode negative prompt.

## 5. Tool Payload Examples

### Standard 30-Step `er_sde` + Canny LLLite (`ui_generate_set_params`)

```json
{
  "task": "txt2img",
  "model_type": "anima",
  "fast": false,
  "unet": "anima-base-v1.0.safetensors",
  "clip": "qwen_3_06b_base.safetensors",
  "vae": "qwen_image_vae.safetensors",
  "positive": "masterpiece, best quality, score_7, safe, 1girl, solo, fantasy archer, braided silver hair, detailed leather armor, glowing bow, enchanted forest, dappled sunlight",
  "negative": "worst quality, low quality, score_1, score_2, score_3, artist name, blurry, jpeg artifacts, chromatic aberration",
  "resolution": "832x1216",
  "steps": 30,
  "cfg": 4.0,
  "sampler": "er_sde",
  "scheduler": "simple",
  "control_nets": {
    "canny": {
      "enabled": true,
      "model": "anima-lllite-any-test-like-v2.safetensors",
      "image": "canny/archer_edges.png",
      "strength": 0.8,
      "start": 0.0,
      "end": 0.85
    }
  }
}
```

### 8-Step Fast Turbo Mode (`ui_generate_set_params`)

```json
{
  "task": "txt2img",
  "model_type": "anima",
  "fast": true,
  "unet": "anima-base-v1.0.safetensors",
  "clip": "qwen_3_06b_base.safetensors",
  "vae": "qwen_image_vae.safetensors",
  "positive": "masterpiece, best quality, score_7, safe, 1girl, solo, white sailor shirt, pleated skirt, sunny school rooftop, falling sakura petals, soft breeze, anime key visual",
  "resolution": "1024x1024",
  "steps": 8,
  "cfg": 1.0,
  "sampler": "euler",
  "scheduler": "simple"
}
```

## 6. Troubleshooting

| Symptom / Error | Root Cause | Fix |
| :--- | :--- | :--- |
| `CLIPLoader` error, broken conditioning, or black output | `CLIPLoader` `type` is not `"stable_diffusion"`, or wrong VAE mounted instead of `qwen_image_vae.safetensors`. | Set `CLIPLoader` `type="stable_diffusion"` on `qwen_3_06b_base.safetensors` and mount `qwen_image_vae.safetensors`. |
| Canny LLLite fails to lock edges or inverts shading | Manual native ComfyUI (`8188`) graph omitted `ImageInvert` between Canny output and `AnimaLLLiteApply`. | Insert `ImageInvert` so white-on-black Canny lines become black-on-white before `AnimaLLLiteApply`. |
| `fast: true` fails with missing LoRA or blurry 8-step image | `anima-turbo-lora-v0.2.safetensors` missing in `models/loras/` (or omitted in raw API / port-`8188` call). | Download `anima-turbo-lora-v0.2.safetensors` (`0.14 GiB`) to `models/loras/` (and pass explicitly outside panel UI). |
| LLLite weight not found by ControlNet loader | LLLite file placed in `models/controlnet/` instead of `models/model_patches/`. | Move `anima-lllite-*.safetensors` into `models/model_patches/` and load via `ModelPatchLoader`. |
| Corrupted faces when combining LLLite + `FaceDetailer` on `8188` | Patched DiT output wired into `FaceDetailer`. | Route the unpatched base model stream (before `AnimaLLLiteApply`) into `FaceDetailer`. |
