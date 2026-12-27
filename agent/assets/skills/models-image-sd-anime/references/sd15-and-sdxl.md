# SD 1.5 & SDXL

Asset whitelist, resolution buckets, distilled variant parameters, prompting rules, and Generate panel workflow setup for `sd15` and general/photorealistic `sdxl`.

## 1. Official Whitelist Assets

### SD 1.5 (`sd15`)

| Role | Filename | Target Directory | Size | Notes |
| :--- | :--- | :--- | :---: | :--- |
| Official Base Checkpoint | `v1-5-pruned-emaonly-fp16.safetensors` | `models/checkpoints/` | `1.99 GiB` | Standard SD 1.5 FP16 baseline (`859M` UNet + `CLIP ViT-L/14`) |
| Recommended General Checkpoint | `DreamShaper_8_pruned.safetensors` | `models/checkpoints/` | `1.99 GiB` | Versatile 2.5D, illustration, and semi-realistic checkpoint |
| External VAE | `vae-ft-mse-840000-ema-pruned.safetensors` | `models/vae/` | `0.31 GiB` | SD 1.5 only; fixes washed-out contrast—never mount on SDXL/Pony/Illustrious/NoobAI |
| ControlNet (`pose`) | `control_v11p_sd15_openpose_fp16.safetensors` | `models/controlnet/` | `0.67 GiB` | ControlNet v1.1 FP16 OpenPose (`cnBranch: "sd15"`) |
| ControlNet (`canny`) | `control_v11p_sd15_canny_fp16.safetensors` | `models/controlnet/` | `0.67 GiB` | ControlNet v1.1 FP16 Canny edge (`cnBranch: "sd15"`) |
| ControlNet (`depth`) | `control_v11f1p_sd15_depth_fp16.safetensors` | `models/controlnet/` | `0.67 GiB` | ControlNet v1.1 FP16 Depth; note the `v11f1p` prefix |
| ControlNet (`lineart`) | `control_v11p_sd15_lineart_fp16.safetensors` | `models/controlnet/` | `0.67 GiB` | ControlNet v1.1 FP16 Lineart (`cnBranch: "sd15"`) |
| ControlNet (`tile`) | `control_v11f1e_sd15_tile_fp16.safetensors` | `models/controlnet/` | `0.67 GiB` | ControlNet v1.1 FP16 Tile resample; note the `v11f1e` prefix |

- **External Textual Inversion embeddings**: Community negative embeddings such as `EasyNegative.safetensors` and `bad-hands-5.safetensors` are outside the official whitelist; when downloaded externally into `models/embeddings/`, invoke them in prompts as `embedding:EasyNegative` or `embedding:bad-hands-5`.

### SDXL General & Photorealism (`sdxl`)

| Role | Filename | Target Directory | Size | Notes |
| :--- | :--- | :--- | :---: | :--- |
| Official Base Checkpoint | `sd_xl_base_1.0.safetensors` | `models/checkpoints/` | `6.46 GiB` | Stability AI SDXL 1.0 base (`2.6B` UNet + `CLIP ViT-L/14` + `OpenCLIP ViT-bigG/14`) |
| Official Refiner Checkpoint | `sd_xl_refiner_1.0.safetensors` | `models/checkpoints/` | `5.66 GiB` | Two-stage refiner; single-checkpoint finetunes + `hires` are preferred on the panel |
| Official Turbo Checkpoint | `sd_xl_turbo_1.0_fp16.safetensors` | `models/checkpoints/` | `6.46 GiB` | `1–4` step ADD distilled (`cfg 1.0–1.5`, `euler_ancestral` + `sgm_uniform`) |
| Photorealistic Flagship | `Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors` | `models/checkpoints/` | `6.62 GiB` | Default recommended checkpoint for photography, portraits, and general scenes |
| Lightning 4-Step Checkpoint | `juggernautXL_v9Rdphoto2Lightning.safetensors` | `models/checkpoints/` | `6.62 GiB` | `4`-step Lightning distilled Juggernaut V9 (`cfg 1.0–2.0`, `euler` + `simple`/`sgm_uniform`) |
| Union ControlNet (`sdxl`/`pony`) | `diffusion_pytorch_model_promax.safetensors` | `models/controlnet/` | `2.34 GiB` | Xinsir ControlNet Union SDXL ProMax covering `pose, canny, depth, lineart, tile` |
| CLIP-Vision Encoder | `clip_vision_g.safetensors` | `models/clip_vision/` | `3.44 GiB` | Native ComfyUI (`8188`) IP-Adapter and unCLIP visual conditioning |

- **SDXL VAE & FP16 NaN handling**: Modern SDXL finetunes such as `Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors` bake in an FP16-safe VAE, and the official whitelist contains no standalone SDXL VAE file. If vanilla `sd_xl_base_1.0.safetensors` produces all-black NaN images under FP16 decoding, either set ComfyUI `vae_precision` to `fp32` via `model-selection-and-vram` or place an external `madebyollin/sdxl-vae-fp16-fix` weight in `models/vae/` and pass `vae_override`.

## 2. Resolution Buckets

- **`sd15` (512 px baseline)**: Valid panel presets are 512×512, 768×512, 512×768, 896×512, 512×896, 640×512, and 512×640. Direct generation at 1024×1024 or above produces duplicate heads, stacked torsos, and extra limbs; always sample at a 512 px preset first, then scale up with `hires` (1.5×–2.0×) or `tile` ControlNet + `upscale`.
- **`sdxl` (~1 MP aspect-ratio buckets, shared with `pony`, `illustrious`, `noobai*`, and `anima`)**:

| Preset (W×H) | Aspect Ratio | Total Pixels | Recommended Framing |
| :---: | :---: | :---: | :--- |
| 1024×1024 | `1:1` | `1,048,576` | Avatars, product close-ups, centered single subjects |
| 1152×896 | `9:7` | `1,032,192` | Compact horizontal scenes, seated half-body portraits |
| 896×1152 | `7:9` | `1,032,192` | Editorial half-body portraits, street fashion, character cards |
| 1216×832 | `19:13` | `1,011,712` | Landscape photography, medium narrative shots, vehicle side views |
| 832×1216 | `13:19` | `1,011,712` | Full-body portraits, standing character art, vertical architecture |
| 1344×768 | `7:4` | `1,032,192` | Widescreen cinematic frames, environment concept art |
| 768×1344 | `4:7` | `1,032,192` | Mobile vertical wallpapers, dynamic full-body action poses |
| 1536×640 | `12:5` | `983,040` | Ultra-wide anamorphic vistas, panoramic cityscapes |
| 640×1536 | `5:12` | `983,040` | Tall towers, waterfalls, extreme vertical compositions |

## 3. Sampling & Distilled Variant Matrix

| Variant / Ecosystem | `steps` | `cfg` | `sampler` | `scheduler` | `clip_skip` | Required Weight / Note |
| :--- | :---: | :---: | :--- | :--- | :---: | :--- |
| `sd15` Panel Default | `20` | `7.0` | `euler_ancestral` | `normal` | `1` | Built-in panel baseline |
| `sd15` Realistic / 2.5D (`DreamShaper 8`, Realistic Vision, MajicMIX) | `20–30` | `6.5–7.5` | `dpmpp_2m` or `euler_ancestral` | `karras` or `normal` | `1` | Mount `vae-ft-mse-840000-ema-pruned.safetensors` if colors look dull |
| `sd15` Anime Finetunes (Counterfeit, Anything, MeinaMix) | `20–25` | `7.0` | `dpmpp_2m` or `euler_ancestral` | `karras` | `2` | `clip_skip: 2` sharpens anime tag response |
| `sd15` LCM / Hyper-SD LoRA | `4–8` | `1.0–2.0` | `lcm` or `euler` | `normal` or `sgm_uniform` | `1–2` | Pair with LCM/Hyper-SD LoRA; `cfg >= 5` severely burns colors |
| `sdxl` Panel Default / Base 1.0 / Juggernaut V9 | `20–30` | `6.0–7.5` | `euler` or `dpmpp_2m` | `normal` or `karras` | `1` | Panel default is `20/7.0/euler/normal` |
| `sdxl` Lightning 4-Step (`juggernautXL_v9Rdphoto2Lightning.safetensors`) | `4` | `1.0–2.0` | `euler` | `simple` or `sgm_uniform` | `1` | Dedicated 4-step checkpoint or 4-step Lightning LoRA |
| `sdxl` Lightning 8-Step | `8` | `1.5–2.5` | `euler` or `dpmpp_2m` | `simple` or `sgm_uniform` | `1` | Pair base checkpoint with 8-step Lightning LoRA |
| `sdxl` Turbo (`sd_xl_turbo_1.0_fp16.safetensors`) | `1–4` | `1.0–1.5` | `euler_ancestral` | `sgm_uniform` | `1` | Official ADD Turbo checkpoint |
| `sdxl` DMD2 / Hyper-SD | `4–8` | `1.0–2.5` | `euler` or `dpmpp_sde` | `sgm_uniform` or `karras` | `1` | Pair with matching DMD2 (`cfg 1.0–2.0`) or Hyper-SD (`cfg 1.5–2.5`) LoRA |

## 4. Prompting Conventions & Templates

- **Emphasis & token chunking**: Use ComfyUI round parentheses `(tag:1.2)` or `(tag:0.8)` only. CLIP encodes prompts in `75`-token chunks; place subject identity, shot framing, and dominant lighting in the first chunk so they carry maximum conditioning weight.
- **`sd15` realistic / 2.5D template**:
  - **Positive**: `masterpiece, best quality, photorealistic, 1girl, solo, detailed skin texture, soft studio lighting, shallow depth of field, 85mm lens, sharp focus`
  - **Negative**: `(worst quality:1.4), (low quality:1.4), bad anatomy, bad hands, missing fingers, extra digit, fewer digits, cropped, watermark, signature, blurry, lowres`
- **`sdxl` photography & cinematic prompting**: While `sdxl` enables tag autocompletion in the panel, its dual CLIP Text Encoders (`ViT-L/14` + `OpenCLIP ViT-bigG/14`) respond strongly to concise descriptive phrases naming camera medium, focal length, lighting direction, and surface materials:
  - **Positive**: `Cinematic close-up portrait of a cyberpunk female hacker, neon magenta and cyan reflections on wet synthetic jacket, volumetric rain mist, shot on 35mm anamorphic lens, f/1.8, photorealistic skin pores, sharp focus`
  - **Negative**: `bad anatomy, deformed hands, fused fingers, extra limbs, plastic skin, airbrushed, cartoon, 3d render, watermark, blurry, low quality`

## 5. Panel Pipeline, Union ControlNet & Tool Payloads

- **Panel execution chain**: `CheckpointLoaderSimple` → optional `CLIPSetLastLayer` when `clip_skip > 1` → optional `VAELoader` when `vae_override` is set → `LoraLoader` chain → `CLIPTextEncode` → `ControlNetApplyAdvanced` → `KSampler` → `VAEDecode` → optional `hires` (`LatentUpscaleBy` + second `KSampler`) → optional `FaceDetailer` (`face_yolov8m.pt`, `0.05 GiB`, conditioned on base positive/negative prompts) → optional `upscale` (`aurasr` or `seedvr2`) → WAS `Image Save` + `PreviewImage`. For shared preprocessor and postprocess tuning, load `workflows-control-and-postprocess`.
- **Xinsir Union ProMax auto-routing**: When `diffusion_pytorch_model_promax.safetensors` (or another Union/ProMax weight) is assigned to any `sdxl` or `pony` ControlNet slot, ComfyCarry automatically inserts `SetUnionControlNetType` matched to the slot (`pose` → `openpose`; `canny` and `lineart` → `canny/lineart/anime_lineart/mlsd`; `depth` → `depth`; `tile` → `tile`). Typical `sdxl` strengths: `pose` `0.7–0.9`, `canny` `0.6–0.8`, `depth` `0.65–0.85`, `lineart` `0.7–0.9`.

### `sd15` Portrait + External VAE + OpenPose + Hires Fix + FaceDetailer (`ui_generate_set_params`)

```json
{
  "task": "txt2img",
  "model_type": "sd15",
  "checkpoint": "DreamShaper_8_pruned.safetensors",
  "vae_override": "vae-ft-mse-840000-ema-pruned.safetensors",
  "clip_skip": 1,
  "positive": "masterpiece, best quality, highly detailed portrait of 1girl, solo, warm rim lighting, intricate outfit, soft bokeh",
  "negative": "(worst quality:1.4), (low quality:1.4), bad anatomy, bad hands, missing fingers, extra digit, blurry, watermark",
  "resolution": "512x768",
  "steps": 25,
  "cfg": 7.0,
  "sampler": "dpmpp_2m",
  "scheduler": "karras",
  "control_nets": {
    "pose": {
      "enabled": true,
      "model": "control_v11p_sd15_openpose_fp16.safetensors",
      "image": "openpose/pose_ref.png",
      "strength": 0.75,
      "start": 0.0,
      "end": 0.85
    }
  },
  "hires": {
    "enabled": true,
    "scale": 1.5,
    "denoise": 0.45,
    "steps": 20
  },
  "face_detailer": {
    "enabled": true,
    "denoise": 0.35,
    "steps": 20
  }
}
```

### `sdxl` Photorealism + Union ProMax Pose + Hires Fix (`ui_generate_set_params`)

```json
{
  "task": "txt2img",
  "model_type": "sdxl",
  "checkpoint": "Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors",
  "clip_skip": 1,
  "positive": "Editorial studio portrait of a Scandinavian man in a navy wool coat, soft directional key light, shot on 85mm lens, f/1.8, detailed skin texture",
  "negative": "bad anatomy, deformed hands, plastic skin, cartoon, illustration, blurry, watermark, low quality",
  "resolution": "896x1152",
  "steps": 25,
  "cfg": 6.5,
  "sampler": "dpmpp_2m",
  "scheduler": "karras",
  "control_nets": {
    "pose": {
      "enabled": true,
      "model": "diffusion_pytorch_model_promax.safetensors",
      "image": "openpose/pose_editorial.png",
      "strength": 0.8,
      "start": 0.0,
      "end": 0.8
    }
  },
  "hires": {
    "enabled": true,
    "scale": 1.5,
    "denoise": 0.4,
    "steps": 18
  }
}
```

## 6. Troubleshooting

| Symptom / Error | Root Cause | Fix |
| :--- | :--- | :--- |
| Duplicate heads, stacked torsos, or extra limbs | Direct 1024×1024 generation on `sd15`, or direct 2K+ generation on `sdxl`. | Generate at 512 px buckets for `sd15` and ~1 MP buckets for `sdxl`, then upscale via `hires` or `upscale`. |
| Washed-out grey tones or plastic skin on `sd15` | Checkpoint has a weak baked VAE. | Set `vae_override` to `vae-ft-mse-840000-ema-pruned.safetensors`. |
| Pure black image (`NaN`) on `sdxl` | Vanilla SDXL VAE overflowing in FP16, or SD 1.5 VAE mounted on `sdxl`. | Clear `vae_override`, switch to a finetune with fixed VAE, or set ComfyUI `vae_precision` to `fp32`. |
| Overexposed neon blocks on LCM, Lightning, or Turbo | Traditional `cfg: 7.0` applied to a distilled model or LoRA. | Drop `cfg` to `1.0–2.0` and set `steps` to `4–8` (`1–4` for SDXL Turbo) with `simple` or `sgm_uniform`. |
| ControlNet tensor shape mismatch | `sd15` ControlNet loaded on `sdxl`, or `sdxl` ControlNet loaded on `sd15`. | Match `control_v11*_sd15_*` to `sd15` and `diffusion_pytorch_model_promax.safetensors` to `sdxl`. |
