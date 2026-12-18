# Chroma1-HD & Chroma1-Radiance

Official whitelist weights, true CFG sampling, negative prompt templates, and latent `Chroma1-HD` vs pixel-space `Chroma1-Radiance` isolation across the Generate panel and native ComfyUI (`8188`).

## 1. Official Whitelist Weights & Components

| Role | Filename | Target Folder | Size | Runtime Surface & Notes |
| :--- | :--- | :--- | :---: | :--- |
| Chroma1-HD DiT | `Chroma1-HD-fp8mixed.safetensors` | `models/diffusion_models/` | `8.56 GiB` | Panel `chroma` 8.9B latent-space DiT (Apache 2.0) |
| Chroma1-Radiance DiT | `chroma-radiance-x0.safetensors` | `models/diffusion_models/` | `17.71 GiB` | Native ComfyUI (`8188`) pixel-space DiT |
| Text Encoder (Default) | `t5xxl_fp8_e4m3fn_scaled.safetensors` | `models/text_encoders/` | `4.80 GiB` | Single `CLIPLoader` (`type="chroma"`); drops `clip_l` |
| Text Encoder (Full) | `t5xxl_fp16.safetensors` | `models/text_encoders/` | `9.12 GiB` | Full-precision FP16 single T5-XXL |
| Latent VAE (Chroma1-HD Only) | `ae.safetensors` | `models/vae/` | `0.31 GiB` | Required for `Chroma1-HD`; forbidden on `Chroma1-Radiance` |

## 2. Chroma1-HD vs Chroma1-Radiance Isolation

Chroma replaces FLUX.1's 3.3B timestep modulation block with a compact 250M FFN, removes `clip_l.safetensors` in favor of a single T5-XXL Text Encoder with MMDiT T5 padding masking, and restores true classifier-free guidance plus negative prompts. Its two branches run in incompatible tensor spaces:

| Dimension | `Chroma1-HD` (`model_type: "chroma"`) | `Chroma1-Radiance` (Native ComfyUI `8188` Only) |
| :--- | :--- | :--- |
| Diffusion Space | 16-channel VAE latent space | Direct pixel space / NeRF-style tiled representation |
| Primary Weight | `Chroma1-HD-fp8mixed.safetensors` (`8.56 GiB`) | `chroma-radiance-x0.safetensors` (`17.71 GiB`) |
| Text Encoder Loader | Single `CLIPLoader` (`type="chroma"`, `t5xxl_*`) | Single `CLIPLoader` (`type="chroma"`, `t5xxl_*`) |
| Required VAE Wiring | `VAELoader` (`vae_name="ae.safetensors"`) + `VAEDecode` | `VAELoader` (`vae_name="pixel_space"`) + `VAEDecode` |
| Latent & Option Nodes | `EmptySD3LatentImage` | `EmptyChromaRadianceLatentImage` + `ChromaRadianceOptions` |
| Flow Shift & Sampling | `ModelSamplingAuraFlow` (`shift=1.0`), `26` steps, `cfg=3.5`, `euler`/`beta` | `ModelSamplingAuraFlow` (`shift` `1.0–3.0`), `25–30` steps, `cfg` `3.5–4.5` |
| LoRA Compatibility | Chroma1-HD latent LoRAs (Generate panel filters strictly for `chroma` LoRAs; on native ComfyUI `8188`, FLUX.1 LoRAs avoiding pruned modulation/CLIP-L layers transfer partially, though Chroma-native LoRAs are preferred) | Strictly incompatible with Chroma1-HD latent LoRAs |

## 3. Chroma1-HD Panel Mechanics & Sampling (`model_type: "chroma"`)

- **True CFG & negative restoration**: Unlike `flux1*`, `chroma` requires true CFG (`cfg: 3.5` default, sweet spot `3.0–5.0`). Never set `cfg: 1.0`—at `1.0`, classifier-free guidance collapses and produces unformed chaotic noise. Avoid pushing `cfg > 10`, which causes color banding and harsh saturation clipping.
- **Steps & scheduler**: Defaults to `steps: 26` (sweet spot `25–35`), `sampler: "euler"`, and `scheduler: "beta"` (`"simple"` is a clean secondary alternative).
- **Panel execution graph**: Supports both `split` and `checkpoint` packaging. In `split` mode, ComfyCarry builds `UNETLoader` + `CLIPLoader` (`type="chroma"`) + `VAELoader` (`ae.safetensors`) → optional `LoraLoader` chain → `ModelSamplingAuraFlow` (`shift=1.0`) → positive and negative `CLIPTextEncode` → `EmptySD3LatentImage` (or `VAEEncode` / `VAEEncodeForInpaint` for `i2i` / `inpaint`) → `KSampler` → `VAEDecode` → optional Hires Fix / FaceDetailer / Upscale → `Image Save` + `PreviewImage`. Official native template `image_chroma_text_to_image.json` alternatively wires `T5TokenizerOptions`, `CFGGuider`, `BasicScheduler`, `KSamplerSelect`, and `SamplerCustomAdvanced`.
- **Active panel modules**: `lora`, `i2i`, `upscale`, `hires`, and `face` are active; ControlNet is inactive on the Generate panel for `chroma`.

## 4. Prompting & Negative Prompt Strategy

- **Hybrid prose + Danbooru vocabulary**: Write detailed English natural-language paragraphs for photography, lighting, lens depth, and composition, or blend natural-language sentences with Danbooru character, outfit, and aesthetic tags for anime and concept illustration. Wrap rendered signage text in English double quotes (`"..."`).
- **Active negative prompt templates**: Always populate `negative` on `chroma` to suppress blur, unfinished sketch artifacts, and chromatic aberration:
  - **Concise negative**: `low quality, blurry, unfinished, out of focus, deformed, disfigured, chromatic aberrations, overly saturated, watermark, text`
  - **Descriptive Chroma anti-artifact negative**:
    ```text
    This low quality greyscale unfinished sketch is inaccurate and flawed. The image is very blurred and lacks detail with excessive chromatic aberrations and artifacts. The image is overly saturated with excessive bloom.
    ```

### `chroma` Panel Configuration Example (`ui_generate_set_params`)

```json
{
  "model_type": "chroma",
  "mode": "t2i",
  "unet": "Chroma1-HD-fp8mixed.safetensors",
  "clip": "t5xxl_fp8_e4m3fn_scaled.safetensors",
  "vae": "ae.safetensors",
  "positive": "Editorial close-up portrait of a silver-haired cyberpunk violinist playing under rain-streaked neon streetlights, dramatic teal and amber rim light, shallow depth of field, 85mm f/1.4 lens.",
  "negative": "This low quality greyscale unfinished sketch is inaccurate and flawed. The image is very blurred and lacks detail with excessive chromatic aberrations and artifacts. The image is overly saturated with excessive bloom.",
  "resolution": "832x1216",
  "steps": 26,
  "cfg": 3.5,
  "sampler": "euler",
  "scheduler": "beta"
}
```

## 5. Chroma1-Radiance Native ComfyUI Setup (`8188`) & Troubleshooting

In ComfyUI's official `image_chroma1_radiance_text_to_image.json` workflow (whose top-level canvas encapsulates the sampling backbone inside a Subgraph), wire `chroma-radiance-x0.safetensors` with these mandatory rules:

1. **Pass-through pseudo-VAE required**: Load `VAELoader` with `vae_name="pixel_space"` (built-in pass-through adapter requiring zero external VAE files) and connect `VAEDecode` so pixel-space samples convert cleanly into standard ComfyUI `IMAGE` tensors. Never connect `ae.safetensors` and never omit `VAELoader("pixel_space")` + `VAEDecode`.
2. **Dedicated pixel-space latent nodes**: Initialize tensors with `EmptyChromaRadianceLatentImage` paired with `ChromaRadianceOptions`—never `EmptySD3LatentImage`.
3. **Sampling & LoRA guardrails**: Pair `CLIPLoader` (`type="chroma"`, `t5xxl_fp8_e4m3fn_scaled.safetensors`) with `ModelSamplingAuraFlow` (`shift` `1.0–3.0`), `25–30` steps, and `CFG 3.5–4.5`, and never mount Chroma1-HD latent LoRAs.

### Troubleshooting

| Symptom | Root Cause | Fix |
| :--- | :--- | :--- |
| Output is unformed noise, flat grey, or chaotic blobs | `cfg` left at `1.0` after switching from `flux1` | Set `cfg` to `3.0–5.0` (`3.5` default) and provide an active `negative` prompt. |
| Missing `clip_l` or dual Text Encoder error in native ComfyUI | Used FLUX.1 `DualCLIPLoader` instead of single `CLIPLoader` | Replace with single `CLIPLoader` set to `type="chroma"` loading `t5xxl_fp8_e4m3fn_scaled.safetensors`. |
| Tensor shape crash or garbled output on `Chroma1-Radiance` | Wired `ae.safetensors`, `EmptySD3LatentImage`, omitted `VAELoader("pixel_space")`, or attached a Chroma1-HD LoRA | Use `VAELoader(vae_name="pixel_space")` + `VAEDecode`, `EmptyChromaRadianceLatentImage` + `ChromaRadianceOptions`, and remove all latent-space Chroma1-HD LoRAs. |
