# Z-Image / Z-Image Turbo & Krea 2 / Krea 2 Turbo

Configure `zimage` / `zimage_turbo` 6B S3-DiT and `krea2` / `krea2_turbo` 12B SingleStreamDiT component whitelists, Base-vs-Turbo asset isolation, `ref` mode locking, and prompting patterns.

## 1. Z-Image & Z-Image Turbo (`zimage`, `zimage_turbo`)

### Official Component Whitelist

Both variants load `qwen_3_4b*` via `CLIPLoader` type `lumina2` and share `ae.safetensors` (`0.31 GiB`).

| Folder (`models/*`) | Filename | Size | Variant & Role |
| :--- | :--- | :---: | :--- |
| `diffusion_models/` | `z_image_bf16.safetensors` | `11.46 GiB` | `zimage` Base 25-step S3-DiT main weight. |
| `diffusion_models/` | `z_image_turbo_bf16.safetensors` | `11.46 GiB` | `zimage_turbo` 8-step distilled S3-DiT main weight. |
| `text_encoders/` | `qwen_3_4b.safetensors` | `7.49 GiB` | Panel default Qwen3-4B Text Encoder (`type="lumina2"`). |
| `text_encoders/` | `qwen_3_4b_fp8_mixed.safetensors` | `5.25 GiB` | FP8 mixed-precision Qwen3-4B Text Encoder for 16 GB GPUs. |
| `text_encoders/` | `qwen_3_4b_fp4_mixed.safetensors` | `3.24 GiB` | FP4 mixed Qwen3-4B Text Encoder exclusively for `zimage` / `zimage_turbo`. |
| `vae/` | `ae.safetensors` | `0.31 GiB` | Shared 16-channel VAE. |
| `model_patches/` | `Z-Image-Fun-Controlnet-Union-2.1-lite.safetensors` | `1.88 GiB` | `zimage` Base Fun Union patch (`pose, canny, depth`). |
| `model_patches/` | `Z-Image-Fun-Controlnet-Tile-2.1-lite.safetensors` | `1.88 GiB` | `zimage` Base Fun Tile patch (`tile`). |
| `model_patches/` | `Z-Image-Turbo-Fun-Controlnet-Union-2.1-lite-2602-8steps.safetensors` | `1.88 GiB` | `zimage_turbo` 8-step Fun Union patch (`pose, canny, depth`). |
| `model_patches/` | `Z-Image-Turbo-Fun-Controlnet-Tile-2.1-lite-2601-8steps.safetensors` | `1.88 GiB` | `zimage_turbo` 8-step Fun Tile patch (`tile`). |
| `loras/` | `pixel_art_style_z_image_turbo.safetensors` | `0.16 GiB` | `zimage_turbo` LoRA; trigger `"Pixel art style."`. |

- **FP4 Text Encoder boundary**: Never substitute `qwen_3_4b_fp4_flux2.safetensors` (`3.58 GiB`, FLUX.2 Klein 4B) on `zimage` or `zimage_turbo`; always use `qwen_3_4b_fp4_mixed.safetensors` (`3.24 GiB`).

### Parameters, Modules & Base-vs-Turbo Mutual Exclusivity

- **`zimage` (Base)**: `steps: 25`, `cfg: 4.0`, `sampler: "res_multistep"`, `scheduler: "simple"`, `negative` active.
- **`zimage_turbo` (Turbo)**: `steps: 8`, `cfg: 1.0`, `sampler: "res_multistep"`, `scheduler: "simple"`, zero-CFG distilled; leave `negative` empty.
- **Shared runtime pipeline**: Both variants inject `ModelSamplingAuraFlow(shift=3.0)`, align resolutions to `8 px` steps (1024×1024, 1152×896, 896×1152, 1216×832, 832×1216, 1344×768, 768×1344, 1536×640, 640×1536), support `t2i` and `i2i` (including masked `inpaint`), and enable `lora`, `i2i`, `controlnet`, `upscale`, `hires`, and `face`.
- **ControlNet patch wiring & strict variant isolation**: Fun ControlNet weights live in `ComfyUI/models/model_patches/` and attach via `ModelPatchLoader` + `ZImageFunControlnet` (`strength: 0.65–0.85`). Because dropdown filtering normalizes the Z-Image family together and sorts the active `cnBranch` (`zimage` vs `zimage_turbo`) to the top while still listing sibling files, never cross-load Base `Z-Image-Fun-Controlnet-*` patches onto `zimage_turbo` or Turbo `*-2602-8steps` / `*-2601-8steps` patches onto `zimage`. Keep Base-trained vs Turbo-distilled LoRAs strictly matched to their target UNet as well.

### Bilingual CN/EN Prompting & `ui_generate_set_params` Example

Write natural Chinese or English sentences ordered as `subject/count → appearance and action → scene → composition and quoted visible text → lighting and style`:

```text
# Native Chinese street typography & portrait (zimage)
雨后黄昏的江南青石板老街，暖黄色灯笼倒映在积水中，一位撑着油纸伞的年轻女子背影，左侧木牌清晰写着 "听雨茶寮"，真实街拍纪实摄影质感。

# Bilingual storefront signage (zimage_turbo)
The convenience store entrance on a rainy night, a red neon sign clearly reading "Open", warm interior light spilling onto wet asphalt reflections, wide street photograph.
```

```json
{
  "task": "txt2img",
  "model_type": "zimage",
  "fast": false,
  "unet": "z_image_bf16.safetensors",
  "clip": "qwen_3_4b_fp8_mixed.safetensors",
  "vae": "ae.safetensors",
  "positive": "A quiet red fox stands on a mossy rock in a misty forest at dawn, wooden trail marker reading \"NORTH TRAIL\", backlit, detailed fur.",
  "negative": "blurry, low resolution, deformed anatomy, watermark, garbled text",
  "resolution": "1216x832",
  "width": 1216,
  "height": 832,
  "steps": 25,
  "cfg": 4.0,
  "sampler": "res_multistep",
  "scheduler": "simple",
  "control_nets": {
    "depth": {
      "enabled": true,
      "model": "Z-Image-Fun-Controlnet-Union-2.1-lite.safetensors",
      "image": "depth/forest_depth.png",
      "strength": 0.75,
      "start": 0.0,
      "end": 0.8
    }
  }
}
```

## 2. Krea 2 & Krea 2 Turbo (`krea2`, `krea2_turbo`)

### Official Component Whitelist

Krea 2 is a standalone 12B SingleStreamDiT architecture (`CLIPLoader` type `krea2`), completely separate from FLUX.1 fine-tunes such as `flux1-krea-dev_fp8_scaled.safetensors`.

| Folder (`models/*`) | Filename | Size | Variant & Role |
| :--- | :--- | :---: | :--- |
| `diffusion_models/` | `krea2_turbo_fp8_scaled.safetensors` | `12.24 GiB` | `krea2_turbo` 8-step FP8 scaled DiT; recommended for Ada/Hopper/Blackwell 16 GB+. |
| `diffusion_models/` | `krea2_turbo_int8_convrot.safetensors` | `12.57 GiB` | `krea2_turbo` 8-step INT8 ConvRot DiT; recommended for Ampere 12–16 GB+. |
| `diffusion_models/` | `krea2_raw_fp8_scaled.safetensors` | `12.24 GiB` | `krea2` Raw 28-step FP8 scaled DiT. |
| `diffusion_models/` | `krea2_raw_int8_convrot.safetensors` | `12.57 GiB` | `krea2` Raw 28-step INT8 ConvRot DiT. |
| `diffusion_models/` | `krea2_raw_bf16.safetensors` | `24.48 GiB` | `krea2` Raw 28-step full BF16 DiT for 24–32 GB GPUs with dynamic offloading, or 40 GB+ resident. |
| `text_encoders/` | `qwen3vl_4b_fp8_scaled.safetensors` | `4.88 GiB` | Panel default Qwen3-VL 4B Text Encoder (`type="krea2"`). |
| `text_encoders/` | `qwen3vl_4b_bf16.safetensors` | `8.27 GiB` | Full BF16 Qwen3-VL 4B Text Encoder. |
| `vae/` | `qwen_image_vae.safetensors` | `0.24 GiB` | Required Krea 2 VAE; shared with `anima`. |
| `loras/` | `krea2_style_reference.safetensors` | `0.43 GiB` | Official Style Reference LoRA; mandatory for `krea2_turbo` `ref` mode. |
| `loras/` | `krea2_darkbrush.safetensors` | `0.44 GiB` | Official ink-wash LoRA; trigger `"monochrome ink wash style"`. |

- **External weights outside the official whitelist**: `krea2_turbo_bf16.safetensors` (`diffusion_models/`) and 8 official style LoRAs (`loras/`, `krea2_<name>.safetensors`): `dotmatrix` (`"monochrome stippling style"`), `kidsdrawing` (`"naive expressive sketch style"`), `neondrip` (`"textured abstract style"`), `rainywindow` (`"rainy window style"`), `retroanime` (`"purple retro anime style"`), `softwatercolor` (`"art deco watercolor style"`), `sunsetblur` (`"ethereal motion blur style"`), and `vintagetarot` (`"vintage tarot style"`).
- **VAE isolation**: Never attach `qwen_image_2.1_vae_bf16.safetensors` (`0.63 GiB`) to Krea 2; always use `qwen_image_vae.safetensors` (`0.24 GiB`).

### Parameters, `ref` Mode Lock & Module Boundaries

- **Packaging & resolutions**: Supports `checkpoint` and `split` packaging across 1K–2K presets (1024×1024, 1152×896, 896×1152, 1344×768, 768×1344, 1536×1536, 2048×1152, 1152×2048, 2048×2048, `8 px` custom step).
- **`krea2` (Raw)**: `steps: 28` (up to `52` for maximum micro-detail), `cfg: 4.0`, `sampler: "euler"`, `scheduler: "simple"`, `negative` active; supports `t2i` and `i2i`.
- **`krea2_turbo` (Turbo, panel default)**: `steps: 8`, `cfg: 1.0`, `sampler: "euler"`, `scheduler: "simple"`; leave `negative` empty; supports `t2i`, `i2i`, and `ref`.
- **`ref` mode auto-lock (Generate panel limit `refs` ≤ 2)**: Selecting `mode: "ref"` locks execution to `krea2_turbo`, accepts `1–2` style reference images in the Generate panel (`TextEncodeQwenImageEditPlus` on native ComfyUI `8188` exposes up to 3 image slots), and automatically prepends `krea2_style_reference.safetensors` at `strength: 1.0` via the Generate panel UI. Direct `POST /api/generate/submit` callers must include `krea2_style_reference.safetensors` in `loras` explicitly. Backend `ref` conditioning chains `ModelSamplingFlux(max_shift=1.15, base_shift=0.5)` with `TextEncodeQwenImageEditPlus` and `FluxKontextMultiReferenceLatentMethod(index_timestep_zero)`.
- **Active modules**: `lora`, `i2i` (including masked `inpaint`), `upscale`, `hires`, and `face` (`denoise: 0.3` recommended to preserve film grain). ControlNet is disabled on `krea2` and `krea2_turbo` in both the UI and backend; use `ref` for style transfer or switch to `qwen_image21`, `zimage*`, or `flux1` for structural ControlNet control.

### Aesthetic & Style-Reference Prompting

- **Photographic `t2i` / `i2i`**: Write concise natural-language paragraphs (`subject → material/texture → action/setting → lens, film stock, and lighting`), e.g. `35mm lens, Kodak Portra 400 film grain, detailed skin pores, natural imperfections, soft directional window light`; avoid Danbooru quality tag piles.
- **Style `ref` separation**: In `mode: "ref"`, describe only the target subject and scene action (for example, `"A cyberpunk tiger wearing a golden crown on a stone pedestal"`). Let the 1–2 reference images and `krea2_style_reference.safetensors` supply color palette, brushwork, and lighting without contradicting them in text.

```json
{
  "task": "image",
  "model_type": "krea2_turbo",
  "mode": "ref",
  "unet": "krea2_turbo_fp8_scaled.safetensors",
  "clip": "qwen3vl_4b_fp8_scaled.safetensors",
  "vae": "qwen_image_vae.safetensors",
  "refs": [
    { "name": "style_palette_a.png", "type": "image" },
    { "name": "style_brushwork_b.png", "type": "image" }
  ],
  "positive": "An astronaut standing beside a vintage motorcycle on a desert salt flat at dusk, medium shot.",
  "resolution": "1536x1536",
  "width": 1536,
  "height": 1536,
  "steps": 8,
  "cfg": 1.0,
  "sampler": "euler",
  "scheduler": "simple"
}
```

## 3. Troubleshooting

- **Over-exposed or washed-out output on `zimage_turbo` or `krea2_turbo`**: Ensure `cfg: 1.0`, `steps: 8`, and empty `negative`.
- **Distorted edges or broken conditioning on Z-Image ControlNet**: A Base Fun ControlNet patch was loaded onto `zimage_turbo` or a Turbo `*-8steps` patch onto `zimage`. Match the patch filename strictly to the active variant.
- **Style transfer fails to match reference palette on `krea2_turbo`**: Confirm `krea2_style_reference.safetensors` (`0.43 GiB`) is installed in `ComfyUI/models/loras/` and strip conflicting color/style adjectives from `positive`.
- **16 GB VRAM slowdown or OOM at native 2048×2048 on Krea 2**: Generate at 1024×1024 or 1344×768 first and enable `hires` (`scale: 1.5–2.0`, `denoise: 0.35–0.45`) or `upscale`.
