# Pony, Illustrious & NoobAI XL

Whitelist checkpoints, `ilnoob` ControlNet branch mapping, score and era tag grammars, NoobAI V-Pred header auto-detection, and Generate panel setups for `pony`, `illustrious`, `noobai`, and `noobai_vpred`.

## 1. Official Whitelist Assets

### Checkpoints (`models/checkpoints/`)

| Family | `model_type` | Filename | Size | Characteristics & Ecosystem Role |
| :--- | :--- | :--- | :---: | :--- |
| Pony Diffusion V6 XL | `pony` | `ponyDiffusionV6XL_v6StartWithThisOne.safetensors` | `6.46 GiB` | Score-bucketed base for anime, cartoon, 2.5D, and furry/anthro |
| Illustrious XL | `illustrious` | `Illustrious-XL-v0.1.safetensors` | `6.46 GiB` | Foundational Danbooru SDXL anime base; ancestor of NoobAI XL |
| Illustrious XL | `illustrious` | `Illustrious-XL-v1.0.safetensors` | `6.46 GiB` | Refined hand/limb anatomy; classic character and style LoRA anchor |
| Illustrious XL | `illustrious` | `Illustrious-XL-v1.1.safetensors` | `6.46 GiB` | Stronger natural-language spatial relations and multi-subject framing |
| Illustrious XL | `illustrious` | `Illustrious-XL-v2.0.safetensors` | `6.46 GiB` | Flagship base supporting 1536–2048 px buckets and hybrid tag/NLU input |
| NoobAI XL | `noobai` | `NoobAI-XL-v1.1.safetensors` | `6.62 GiB` | Laxhar Epsilon-prediction v1.1 trained on full Danbooru + e621 |
| NoobAI XL | `noobai_vpred` | `NoobAI-XL-Vpred-v1.0.safetensors` | `6.62 GiB` | Laxhar V-Prediction + ZTSNR v1.0 for deep blacks, backlighting, and HDR |

### ControlNet & Preprocessor Whitelist

- **Pony (`cnBranch: "sdxl"`)**: Uses Xinsir Union ProMax `diffusion_pytorch_model_promax.safetensors` (`2.34 GiB`, in `models/controlnet/`). Keep `strength` at `0.5–0.7` to prevent stiff poses.
- **Illustrious & NoobAI (`cnBranch: "ilnoob"`, in `models/controlnet/`)**: Generic `sdxl` ControlNets distort anime faces on Illustrious and NoobAI; always select the `ilnoob` weights below:

| Slot | Default Recommended Filename | Size | Same-Branch Whitelist Alternative | Notes |
| :--- | :--- | :---: | :--- | :--- |
| `pose` | `openpose_s6000.safetensors` | `2.33 GiB` | `noob-openpose.safetensors` (`2.33 GiB`) | Anime body and hand pose |
| `canny` | `illustriousXLv1.1_canny_fp16.safetensors` | `2.33 GiB` | `noob-sdxl-controlnet-canny-fp16.safetensors` (`2.33 GiB`) | Hard contour edge guidance |
| `depth` | `illustriousXLv1.1_depth_midas_fp16.safetensors` | `2.33 GiB` | `noob-sdxl-controlnet-depth_midas-fp16.safetensors` (`2.33 GiB`) | MiDaS spatial depth layout (compatible with panel `DepthAnythingV2Preprocessor` output) |
| `lineart` | `noob-sdxl-controlnet-lineart_anime-fp16.safetensors` | `2.33 GiB` | — | Uses preprocessor `netG.pth` (`0.20 GiB` in `custom_nodes/comfyui_controlnet_aux/ckpts/lllyasviel/Annotators/netG.pth`) |
| `tile` | `noob-sdxl-controlnet-tile-fp16.safetensors` | `2.33 GiB` | — | High-resolution tile refinement |

- **VAE & asset classification**: All checkpoints use their built-in SDXL VAE; never mount SD 1.5's `vae-ft-mse-840000-ema-pruned.safetensors`. ComfyCarry filters SDXL-family checkpoints and LoRAs via CivitAI `baseModel` metadata (`pony` → `illustrious` → `noobai` → `sdxl`).

## 2. Pony Diffusion V6 XL & Merges

- **Mandatory `clip_skip: 2`**: Always keep `clip_skip: 2` on `pony` and all Pony merges (`clip_skip: 1` breaks anatomy and scene coherence).

| Pony Sub-Family | `steps` | `cfg` | `sampler` & `scheduler` | Score Prefix Guidance |
| :--- | :---: | :---: | :--- | :--- |
| Pony Diffusion V6 XL Base | `25–30` | `6.5–7.0` | `euler_ancestral` or `dpmpp_2m`, `normal` | Full cumulative chain required |
| AutismMix (Anime) | `25–30` | `6.0–7.0` | `dpmpp_2m_sde` or `euler_ancestral`, `normal` | Full cumulative chain recommended |
| Pony Realism / CyberRealistic | `25–30` | `4.0–5.5` | `euler` or `dpmpp_2m`, `karras` | Lower `cfg` avoids plastic skin |
| 2.5D Semi-Realistic Merges | `25–28` | `5.5–6.5` | `dpmpp_2m`, `normal` or `karras` | Standard cumulative chain |
| Furry / Anthro Merges | `25–30` | `6.0–7.0` | `euler_ancestral`, `normal` | Full chain + `source_furry` |

- **Score, source, rating & artist tag rules**:
  - **Positive score prefix**: Prepend `score_9, score_8_up, score_7_up, score_6_up, score_5_up, score_4_up` (`score_9` alone drops detail features bound to the cumulative chain; omit `masterpiece` on vanilla Pony V6 XL).
  - **Minimal negative filter**: Pony V6 XL works cleanly with an empty or minimal negative prompt such as `bad anatomy, bad hands, blurry, text, watermark` (optionally prepending `score_5, score_4, score_3, score_2, score_1`).
  - **Source & rating tags**: Pick at most one positive `source_*` (`source_anime`, `source_cartoon`, `source_furry`, `source_pony`) and one rating tag (`rating_safe`, `rating_questionable`, `rating_explicit`). Add `source_pony` or `source_furry` to the negative prompt only when equine or anthro traits bleed into human subjects.
  - **Artist tags**: Vanilla Pony V6 XL stripped Danbooru artist tokens; steer style via Pony LoRAs or derivative checkpoints instead of artist names.

## 3. Illustrious XL Ecosystem

- **Sampling sweet spot**: Panel defaults are `28/5.0/euler_ancestral/normal`, `clip_skip: 2`. Keep `cfg` in `4.5–6.0` (`>= 7.0` burns contrast and chars ink lines). Community merges: WAI-NSFW-illustrious-SDXL runs best at `cfg 4.5–5.5`, `steps 28–32`; Hassaku XL Illustrious runs best at `cfg 4.0–5.0` with `dpmpp_2m` + `karras`.
- **Prompting & multi-artist blending**:
  - **Quality & era tags**: Optional starter `masterpiece, best quality, very aesthetic, absurdres, highres` plus an era tag: `newest` for modern high-gloss digital art, `recent` for contemporary commercial anime, `mid` for mid-era anime coloring, or `old` / `retro artstyle` for classic cel-shading.
  - **Artist blending**: Fuse styles with ComfyUI parentheses weights, e.g., `by (tsukino ll:0.6), by (mika pikazo:0.4)`.
  - **LoRA-free characters & outfit swaps**: Escape literal series parentheses such as `furina \(genshin impact\)`. Retain character, hair, and eye tags while replacing default costume tags with target outfits and scenes.
  - **Resolution & face refinement**: Start at ~1 MP buckets (1024×1024, 832×1216, 1216×832) when pairing LoRAs or ControlNet, then refine via `hires` (`denoise: 0.35–0.42`) and `face_detailer` (`face_yolov8m.pt`, `0.05 GiB`).

## 4. NoobAI XL: Epsilon vs V-Pred

| Dimension | `noobai` (Epsilon) | `noobai_vpred` (V-Pred + ZTSNR) | Operational Guidance |
| :--- | :--- | :--- | :--- |
| Whitelist Checkpoint | `NoobAI-XL-v1.1.safetensors` (`6.62 GiB`) | `NoobAI-XL-Vpred-v1.0.safetensors` (`6.62 GiB`) | Stored in `models/checkpoints/` |
| Parameterization | Epsilon noise prediction | Velocity prediction + Zero Terminal SNR | ZTSNR removes Epsilon's mid-grey floor |
| `steps` / `cfg` | `28` (`28–30`) / `5.0` (`5.0–6.0`) | `28` (`28–32`) / `4.5` (`4.0–5.0`) | V-Pred burns colors above `cfg 5.5` |
| `sampler` / `scheduler` | `euler_ancestral` or `euler` / `normal` or `karras` | `euler` / `normal` or `karras` | Avoid ancestral samplers on V-Pred |
| `clip_skip` | `2` | `2` | Standard anime CLIP truncation |

- **V-Pred header auto-detection**: Official `NoobAI-XL-Vpred-v1.0.safetensors` embeds `v_pred` and `ztsnr` tensor keys in its checkpoint weights. ComfyUI's `CheckpointLoaderSimple` detects them automatically and activates V-Pred + ZTSNR internally, so ComfyCarry executes the standard SDXL checkpoint graph without `ModelSamplingDiscrete`. Select `model_type: "noobai_vpred"` so panel defaults switch to `euler`, `normal`, and `cfg: 4.5`.
- **Native ComfyUI (`8188`) fallback for stripped merges**: Only when an external merge stripped the `v_pred` tensor keys (causing grey static or rainbow noise), wire `CheckpointLoaderSimple` → `ModelSamplingDiscrete` with `sampling="v_prediction"` and `ztsnr=True`, adding `RescaleCFG` (`multiplier=0.7`) if higher CFG creates bright edge halos.
- **Laxhar tag cascade & negative baseline**:
  - **Order**: `quality / era / safety` → `count` (`1girl`) → `character` → `series` → `artist:<name>` → `aesthetic` (`very awa`) → `appearance & outfit` → `pose & action` → `scene & lighting`.
  - **Quality & aesthetic anchors**: Pair `masterpiece, best quality` with Laxhar's aesthetic booster `very awa` in the positive prompt, opposed by `worst quality, worst aesthetic` in the negative prompt.
  - **Positive starter**: `masterpiece, best quality, newest, absurdres, highres, very awa, safe` (drop `safe` only when non-SFW is intended; pick one era tag from `newest`, `recent`, `mid`, `early`, `old`).
  - **Negative baseline**: `nsfw, worst quality, old, early, low quality, lowres, signature, username, logo, bad hands, mutated hands, mammal, anthro, furry, ambiguous form, feral, semi-anthro`. Strip conflicting negative tags—remove `mammal, anthro, furry, ambiguous form, feral, semi-anthro` for furry/anthro art, and remove `old, early` for retro styles.

## 5. Prompt & Tool Payload Examples

### `pony` Score-Tagged Character + Union ProMax Pose (`ui_generate_set_params`)

```json
{
  "task": "txt2img",
  "model_type": "pony",
  "checkpoint": "ponyDiffusionV6XL_v6StartWithThisOne.safetensors",
  "clip_skip": 2,
  "positive": "score_9, score_8_up, score_7_up, score_6_up, score_5_up, score_4_up, source_anime, rating_safe, 1girl, solo, silver hair, blue eyes, cyberpunk jacket, rainy neon street, dynamic angle",
  "negative": "score_5, score_4, score_3, score_2, score_1, bad anatomy, bad hands, blurry, text, watermark",
  "resolution": "832x1216",
  "steps": 25,
  "cfg": 6.8,
  "sampler": "euler_ancestral",
  "scheduler": "normal",
  "control_nets": {
    "pose": {
      "enabled": true,
      "model": "diffusion_pytorch_model_promax.safetensors",
      "image": "openpose/pose_01.png",
      "strength": 0.65,
      "start": 0.0,
      "end": 0.75
    }
  }
}
```

### `illustrious` v2.0 + `ilnoob` Anime Lineart + Hires Fix + FaceDetailer (`ui_generate_set_params`)

```json
{
  "task": "txt2img",
  "model_type": "illustrious",
  "checkpoint": "Illustrious-XL-v2.0.safetensors",
  "clip_skip": 2,
  "positive": "masterpiece, best quality, very aesthetic, absurdres, highres, newest, 1girl, solo, furina \\(genshin impact\\), white sundress, straw hat, sunlit ocean balcony, soft breeze",
  "negative": "worst quality, low quality, bad anatomy, bad hands, missing fingers, extra digit, cropped, jpeg artifacts, signature, watermark, blurry",
  "resolution": "832x1216",
  "steps": 28,
  "cfg": 5.0,
  "sampler": "euler_ancestral",
  "scheduler": "normal",
  "control_nets": {
    "lineart": {
      "enabled": true,
      "model": "noob-sdxl-controlnet-lineart_anime-fp16.safetensors",
      "image": "lineart/sketch_01.png",
      "strength": 0.85,
      "start": 0.0,
      "end": 0.8
    }
  },
  "hires": {
    "enabled": true,
    "scale": 1.5,
    "denoise": 0.38,
    "steps": 20
  },
  "face_detailer": {
    "enabled": true,
    "denoise": 0.35,
    "steps": 20
  }
}
```

### `noobai_vpred` Backlit HDR Night Scene (`ui_generate_set_params`)

```json
{
  "task": "txt2img",
  "model_type": "noobai_vpred",
  "checkpoint": "NoobAI-XL-Vpred-v1.0.safetensors",
  "clip_skip": 2,
  "positive": "masterpiece, best quality, newest, absurdres, highres, very awa, safe, 1girl, solo, dark cloak, starry night sky, glowing magic circle, strong backlight, deep shadows, bioluminescent forest",
  "negative": "nsfw, worst quality, worst aesthetic, old, early, low quality, lowres, signature, username, logo, bad hands, mutated hands, mammal, anthro, furry, ambiguous form, feral, semi-anthro",
  "resolution": "832x1216",
  "steps": 30,
  "cfg": 4.5,
  "sampler": "euler",
  "scheduler": "normal"
}
```

## 6. Troubleshooting

| Symptom / Error | Root Cause | Fix |
| :--- | :--- | :--- |
| Melted anatomy or broken framing on `pony` | `clip_skip` set to `1`, `score_9...` chain omitted, or conflicting score/source tags piled into negative. | Set `clip_skip: 2`, prepend full `score_9, score_8_up...` chain, and keep negative minimal without conflicting score/source tags. |
| Charred black lines and burnt colors on `illustrious` or `noobai*` | `cfg` left at `7.0`+ from standard SDXL presets. | Lower `cfg` to `4.5–5.5` on `illustrious`/`noobai` and `4.0–5.0` on `noobai_vpred`. |
| Color speckles or grey static on `noobai_vpred` | Ancestral sampler used on V-Pred, or stripped merge missing `v_pred` keys. | Use `model_type: "noobai_vpred"` (`euler`, `cfg: 4.5`); on port `8188` stripped merges, insert `ModelSamplingDiscrete` (`v_prediction`, `ztsnr=True`). |
| Warped anime faces under ControlNet | Generic `sdxl` ControlNet loaded on `illustrious`/`noobai*`, or `netG.pth` missing. | Switch to `ilnoob` ControlNet weights and install `netG.pth` (`0.20 GiB`) for `lineart`. |
