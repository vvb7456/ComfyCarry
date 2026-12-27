# Qwen Image 2.1 (`qwen_image21`)

Configure `qwen_image21` split component pairings, 8-step Turbo sampling, native 4-channel RGBA transparency, `<imageN>` multi-reference editing, and Fun ControlNet Union.

## 1. Official Component Whitelist

Pair `qwen_image21` components exclusively within the Qwen Image 2.1 ecosystem; never mix weights from legacy Qwen-Image (`Qwen-Image 2512`, `Qwen-Image-Edit 2511`, or `Qwen-Image-Layered`).

| Folder (`models/*`) | Filename | Size | Role & Pairing Notes |
| :--- | :--- | :---: | :--- |
| `diffusion_models/` | `qwen_image_2.1_int8_convrot.safetensors` | `6.76 GiB` | Standard 25-step DiT, INT8 ConvRot for 12–16 GB+ GPUs. |
| `diffusion_models/` | `qwen_image_2.1_bf16.safetensors` | `13.25 GiB` | Standard 25-step DiT, full BF16 precision for 24 GB+ GPUs. |
| `diffusion_models/` | `qwen_image_2.1_turbo_int8_convrot.safetensors` | `6.76 GiB` | Standalone 8-step distilled Turbo DiT, INT8 ConvRot. |
| `diffusion_models/` | `qwen_image_2.1_turbo_bf16.safetensors` | `13.25 GiB` | Standalone 8-step distilled Turbo DiT, BF16. |
| `text_encoders/` | `qwen3vl_8b_int8_convrot.safetensors` | `8.71 GiB` | Panel default Qwen3-VL 8B Text Encoder; `CLIPLoader` type `qwen_image`. |
| `text_encoders/` | `qwen3vl_8b_w4a8.safetensors` | `5.88 GiB` | Compact 4-bit/8-bit Qwen3-VL 8B Text Encoder for 8–12 GB VRAM tiers. |
| `text_encoders/` | `qwen3vl_8b_bf16.safetensors` | `16.33 GiB` | Full BF16 Qwen3-VL 8B Text Encoder; 32 GB+ VRAM (with offloading alongside `13.25 GiB` BF16 DiT; 40–48 GB+ for co-resident `highvram`). |
| `vae/` | `qwen_image_2.1_vae_bf16.safetensors` | `0.63 GiB` | Required 64-channel, `stride=16`, 4-channel RGBA VAE. |
| `loras/` | `qwen_image_2.1_turbo_lora_avg_rank_178_bf16.safetensors` | `0.85 GiB` | Official 8-step Turbo LoRA; auto-prepended by Generate panel UI when `fast: true` (pass explicitly in `loras` on raw `POST /api/generate/submit`). |
| `model_patches/` | `qwen_image_2.1_fun_controlnet_union_int8_convrot.safetensors` | `3.52 GiB` | Panel default Fun ControlNet Union patch (`pose, canny, depth, lineart`). |
| `model_patches/` | `qwen_image_2.1_fun_controlnet_union_bf16.safetensors` | `7.03 GiB` | Full BF16 Fun ControlNet Union patch. |
| `text_encoders/` | `qwen3.5_9b_qwen_image_2.1_pe_t2i.int8_convrot.safetensors` | `8.82 GiB` | Auxiliary T2I Prompt Enhancer LLM for native ComfyUI (`8188`) text-generation nodes. |
| `text_encoders/` | `qwen3.5_9b_qwen_image_2.1_pe_t2i_w4a8.safetensors` | `6.26 GiB` | Compact W4A8 T2I Prompt Enhancer LLM for native ComfyUI (`8188`). |
| `text_encoders/` | `qwen3.5_9b_qwen_image_2.1_pe_i2i.int8_convrot.safetensors` | `8.82 GiB` | Auxiliary edit/ref Prompt Enhancer LLM for native ComfyUI (`8188`). |
| `text_encoders/` | `qwen3.5_9b_qwen_image_2.1_pe_i2i_w4a8.safetensors` | `6.26 GiB` | Compact W4A8 edit/ref Prompt Enhancer LLM for native ComfyUI (`8188`). |

- **VAE isolation**: Never substitute `qwen_image_vae.safetensors` (`0.24 GiB`), `qwen_image_layered_vae.safetensors` (`0.24 GiB`), or `ae.safetensors` (`0.31 GiB`). Only `qwen_image_2.1_vae_bf16.safetensors` decodes the 64-channel `stride=16` latent into 4-channel RGBA pixels.
- **Prompt Enhancer boundary**: Never assign `qwen3.5_9b_qwen_image_2.1_pe_*` weights to the panel `clip` parameter; `clip` accepts `qwen3vl_8b_*` only. In the Generate panel, use the built-in AI prompt expansion assistant instead.
- **External community LoRAs**: Community step-distilled LoRAs such as `p_q_image_2.1_*` require external download into `ComfyUI/models/loras/`.

## 2. Sampling, Fast Mode & Resolution Rules

- **Panel `model_type` routing**: Always pass `model_type: "qwen_image21"` in `ui_generate_set_params`. Never pass `"qwen_image21_turbo"` as `model_type`.
- **Standard vs Fast presets**:
  - **Standard (`fast: false`)**: `steps: 25`, `cfg: 1.0`, `sampler: "euler"`, `scheduler: "simple"` via standard `KSampler`.
  - **Fast (`fast: true` with standard UNet)**: `steps: 8`, `cfg: 1.0`, `sampler: "euler"`, `scheduler: "qwen_image21_turbo"`. Generate panel UI submissions automatically prepend `qwen_image_2.1_turbo_lora_avg_rank_178_bf16.safetensors` (`0.85 GiB`), whereas raw `POST /api/generate/submit` callers must include it in `loras` explicitly. The `qwen_image21_turbo` scheduler locks `steps = 8` and drives `SamplerCustomAdvanced` via `ManualSigmas` (`1.0, 0.978453, 0.95418, 0.926626, 0.89508, 0.845148, 0.704534, 0.414568, 0`).
  - **Standalone Turbo UNet (`qwen_image_2.1_turbo_*`)**: Keep `fast: false` and explicitly set `steps: 8`, `cfg: 1.0`, `sampler: "euler"`, `scheduler: "qwen_image21_turbo"` so the panel does not stack the Turbo LoRA onto an already-distilled Turbo UNet.
- **`cfg=1.0` negative prompt rule**: At `cfg: 1.0`, ComfyUI bypasses negative conditioning completely; leave `negative` empty. To enforce exclusions such as text artifacts or anatomy defects, raise `cfg` to `2.0–4.0` and supply concise negative terms.
- **Supported modes & active modules**: Generate panel modes are `t2i` and `ref` (panel limit `≤16` images). Active modules are `lora`, `controlnet`, `upscale`, `hires`, and `face`. Perform image editing through `ref` mode instructions; for pixel-masked latent inpainting, run native ComfyUI (`8188`).
- **Resolution step & 2K presets**: Canvas dimensions align to `16 px` in `t2i` mode and `32 px` in `ref` mode. Built-in presets cover 1024×1024 and native ~4.2–4.3 MP 2K layouts: 2048×2048, 2400×1792, 1792×2400, 2528×1696, 1696×2528, 2752×1536, and 1536×2752.
- **Backend acceleration & `stride=16` scaling**: Panel workflows automatically attach `QwenImage21Cache` and compute `hires` latent resizes against `stride=16`.

## 3. Native 4-Channel RGBA Transparency

`qwen_image_2.1_vae_bf16.safetensors` natively decodes 4-channel RGBA tensors without external background-removal segmentation:

- **Prompt trigger**: Declare alpha transparency explicitly in the prompt, for example: `"This is an RGBA image with transparency. A glossy 3D isometric treasure chest sticker. The image has alpha channel and the background is transparent."`
- **Postprocessing preservation**: Both `face_detailer` and `upscale` (`aurasr` / `seedvr2`) automatically split and rejoin the alpha channel around RGB refinement so transparency survives the entire Hires → FaceDetailer → Upscale pipeline.
- **Export format**: Set `format: "png"` or `format: "webp"` to keep the alpha channel; `jpeg` and `bmp` flatten transparency on save.

## 4. Bilingual Typography & `<imageN>` Multi-Reference Prompting

Structure prompts in complete Chinese or English sentences ordered as `subject → appearance and action → scene and composition → lighting, materials, and style`:

- **Bilingual text rendering**: Wrap exact visible text verbatim inside double quotes (`"..."`) and specify typography style, color, hierarchy, and placement.
- **`<image1>`..`<image16>` indexing (`mode: "ref"`)**: `TextEncodeQwenImage21` indexes `refs` 1-based in array order as `<image1>` through `<image16>`. `<image1>` scales and center-crops to match the target `(width, height)` canvas; `<image2>`..`<image16>` scale to ~1 MP aligned to `32 px` steps. Place the primary base scene or subject in `refs[0]` (`<image1>`) and garments, props, logos, or style sources in `refs[1..]`.

```text
# Bilingual 2K poster typography (t2i)
A modern tech exhibition poster at 2K resolution. Centered at the top in bold silver geometric sans-serif letters is the headline "科技创未来", paired directly beneath with the clean white subtitle "NEXT-GEN AI SUMMIT". Illuminated glass circuit ribbons curve across a deep midnight-blue backdrop, crisp studio rim lighting.

# Multi-image garment & background edit (ref)
Keep the person's facial features, hairstyle, and pose from <image1> unchanged, dress them in the red leather motorcycle jacket from <image2>, place the neon store sign reading "OPEN 24H" from <image3> in the upper-left background, and relight the scene as a rainy cyberpunk night street.
```

## 5. `ui_generate_set_params` Example & Native Templates

```json
{
  "task": "image",
  "model_type": "qwen_image21",
  "mode": "ref",
  "fast": true,
  "unet": "qwen_image_2.1_int8_convrot.safetensors",
  "clip": "qwen3vl_8b_int8_convrot.safetensors",
  "vae": "qwen_image_2.1_vae_bf16.safetensors",
  "refs": [
    { "name": "model_base.png", "type": "image" },
    { "name": "red_jacket.png", "type": "image" }
  ],
  "positive": "Dress the person in <image1> in the red leather jacket from <image2>, preserving facial identity and pose, warm bookstore interior at dusk.",
  "resolution": "2048x2048",
  "width": 2048,
  "height": 2048,
  "format": "png",
  "control_nets": {
    "pose": {
      "enabled": true,
      "model": "qwen_image_2.1_fun_controlnet_union_int8_convrot.safetensors",
      "image": "openpose/standing_pose.png",
      "strength": 0.75,
      "start": 0.0,
      "end": 0.85
    }
  }
}
```

- **Native ComfyUI (`8188`) official templates**: `image_qwen_image_2_1_t2i.json`, `image_qwen_image_2_1_image_edit.json`, and `image_qwen_image_2_1_background_removal.json`.

## 6. Troubleshooting

- **Severe color cast or checkerboard mosaic noise**: Wrong VAE attached. Switch `vae` to `qwen_image_2.1_vae_bf16.safetensors` (`0.63 GiB`).
- **Negative prompt has zero effect**: `cfg` is still `1.0`. Raise `cfg` to `2.0–4.0` so negative conditioning executes.
- **Over-sharpened or burned output in 8-step mode**: Turbo LoRA was stacked onto `qwen_image_2.1_turbo_*`. Either pair `fast: true` with standard `qwen_image_2.1_int8_convrot.safetensors` / `bf16`, or set `fast: false` with `scheduler: "qwen_image21_turbo"` and `steps: 8` on the standalone Turbo UNet.
- **Transparent background turns solid white or black**: Output `format` was set to `jpeg` or `bmp`, or the prompt omitted explicit RGBA transparency phrasing. Switch `format` to `"png"` or `"webp"`.
