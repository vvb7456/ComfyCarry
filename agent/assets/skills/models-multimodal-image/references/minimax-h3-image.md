# MiniMax H3 Image (`minimax_h3_image`)

Configure `minimax_h3_image` 33.1B DiT and Qwen3-VL 32B component pairings, 6-step distilled defaults, locked `batch_size=1`, `64–6272 px` `%32` resolution bounds, and `<Picture N>` multi-reference editing.

## 1. Official Component Whitelist

`minimax_h3_image` shares its Qwen3-VL 32B Text Encoder files with `minimax_h3` video while using its own dedicated image DiT weights and image VAE.

| Folder (`models/*`) | Filename | Size | Role & Hardware Tier |
| :--- | :--- | :---: | :--- |
| `diffusion_models/` | `minimax_h3_image_pruned_int8_convrot.safetensors` | `19.54 GiB` | Recommended tier; INT8 ConvRot for 24 GB+ GPUs. |
| `diffusion_models/` | `minimax_h3_image_pruned_w4a8.safetensors` | `11.69 GiB` | Compact W4A8 tier for 16 GB GPUs; exclusive to `minimax_h3_image` in the official whitelist. |
| `diffusion_models/` | `minimax_h3_image_pruned_bf16.safetensors` | `37.47 GiB` | Full BF16 precision for 48 GB+ workstation or datacenter GPUs. |
| `text_encoders/` | `qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors` | `14.61 GiB` | Panel default Qwen3-VL 32B Text Encoder; `CLIPLoader` type `minimax`. |
| `text_encoders/` | `qwen3vl_32b_minimax_h3_int8_convrot.safetensors` | `25.28 GiB` | INT8 ConvRot Qwen3-VL 32B Text Encoder for 32–48 GB+ GPUs (with dynamic offloading). |
| `text_encoders/` | `qwen3vl_32b_minimax_h3_bf16.safetensors` | `47.97 GiB` | Full BF16 Qwen3-VL 32B Text Encoder for 80 GB+ GPUs. |
| `vae/` | `minimax_h3_image_vae_fp16.safetensors` | `1.09 GiB` | Dedicated FP16 image VAE; required for all `minimax_h3_image` runs. |

- **Image vs video `w4a8` boundary**: In the official whitelist, `minimax_h3_image_pruned_w4a8.safetensors` (`11.69 GiB`) is provided solely for `minimax_h3_image`; official whitelist `minimax_h3` audio-video DiT weights start at `19.52–19.53 GiB` (`fp8_scaled` / `int8_convrot`).
- **VAE isolation**: Never pair `minimax_h3_image` with `minimax_h3_video_vae_fp16.safetensors` (`4.85 GiB`), `minimax_h3_video_vae_int8_convrot.safetensors` (`2.62 GiB`), or `minimax_h3_audio_vae_fp32.safetensors` (`0.56 GiB`).
- **16–24 GB VRAM pairing**: Keep ComfyUI on default dynamic VRAM scheduling rather than `--highvram` / `--gpu-only`, and pair `w4a8` (`11.69 GiB`) or `int8_convrot` (`19.54 GiB`) with `qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors` (`14.61 GiB`).

## 2. 6-Step Distilled Defaults, Batch Lock & Modules

- **Recommended distilled defaults (not backend-locked)**: `steps: 6`, `cfg: 1.0`, `sampler: "euler"`, `scheduler: "simple"`, single speed tier without a separate `fast` toggle. While `steps` remains editable, raising `steps` to `20–30` over-bakes textures on the 6-step distilled trajectory.
- **Zero-CFG conditioning**: `MiniMaxH3ImageConditioning` pairs with zeroed negative conditioning via `ConditioningZeroOut`. Omit `negative` and express desired exclusions or preserved elements positively in `positive`.
- **Batch size lock**: Both the Generate panel and backend enforce `batch_size = 1` on every `minimax_h3_image` submission because upstream ComfyUI `MiniMaxH3ImageModel` only supports `batch_size == 1`.
- **Supported modes & active modules**: Generate panel modes are `t2i` and `ref` (panel backend validation cap `≤16` reference images). Active modules are `lora` and `upscale` (`aurasr` / `seedvr2`). Custom LoRAs attach exclusively to the DiT model stream via `LoraLoaderModelOnly`, leaving the Qwen3-VL 32B Text Encoder unmodified. Single-pass native 2K–6K synthesis replaces latent `hires`.

## 3. Resolution Bounds & Native 2K–6K Presets

Generate panel backend validation requires both `width` and `height` to lie within `64–6272 px` and divide evenly by `32` (`% 32`), aligned to MiniMax H3 Image's native 2K–6K training presets.

| Preset (W×H) | Approximate Megapixels | Aspect Ratio | Typical Use Case |
| :--- | :---: | :---: | :--- |
| 2048×2048 | ~4.2 MP | 1:1 | Standard 2K square commercial or 16 GB VRAM runs |
| 2368×1760 / 1760×2368 | ~4.2 MP | 4:3 / 3:4 | 2K editorial horizontal and portrait framing |
| 2688×1536 / 1536×2688 | ~4.1 MP | 16:9 / 9:16 | 2K widescreen key art and vertical posters |
| 4096×4096 | ~16.8 MP | 1:1 | Native 4K square single-pass master output |
| 4736×3552 / 3552×4736 | ~16.8 MP | 4:3 / 3:4 | Native 4K commercial print and fashion portrait |
| 5024×3360 / 3360×5024 | ~16.9 MP | 3:2 / 2:3 | Full-frame camera aspect ratio at 16 MP |
| 5472×3072 / 3072×5472 | ~16.8 MP | 16:9 / 9:16 | 4K ultra-wide cinema still and vertical display |
| 6272×2688 | ~16.9 MP | 21:9 | Anamorphic widescreen at the `6272 px` per-side ceiling |

## 4. Narrative Prompting & `<Picture N>` Multi-Reference Syntax

Write detailed narrative English paragraphs ordered as `style and lighting → subject appearance, materials, and pose → environment and spatial detail → camera framing`:

- **In-scene typography**: Enclose visible signage or printed words inside single quotes, such as `'FRESH BREAD'` or `'OPEN'`, and describe surface material and placement.
- **`<Picture 1>`..`<Picture 16>` reference indexing (`mode: "ref"`)**: `MiniMaxH3ImageConditioning` binds uploaded `refs` 1-based in array order as `<Picture 1>` through `<Picture 16>`.
- **Identity retention with `<Subject N>`**: For strict face, outfit, or product consistency across edits, bind an explicit `<Subject N>` alias to `<Picture N>` and include `is fully preserved`:

```text
# Native 4K commercial photography (t2i)
A street-level editorial photograph with warm dusk lighting and soft amber reflections on wet cobblestones. A woman in a tailored navy wool coat stands outside a brick artisan bakery, natural skin texture, wind lifting stray hair strands. Above the timber window frame glows a warm glass neon sign reading 'FRESH BREAD', framed on a 50mm medium-format lens with shallow depth of field.

# Multi-reference subject & prop composition (ref)
The woman in a red coat in <Picture 1> is <Subject 1>. Place <Subject 1> inside a sunlit minimalist cafe wearing the silver wristwatch from <Picture 2>, seated at a walnut table holding a ceramic cup while a chalkboard behind her reads 'OPEN'. <Subject 1> is fully preserved.
```

## 5. `ui_generate_set_params` Example & Native Templates

```json
{
  "task": "image",
  "model_type": "minimax_h3_image",
  "mode": "ref",
  "unet": "minimax_h3_image_pruned_int8_convrot.safetensors",
  "clip": "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors",
  "vae": "minimax_h3_image_vae_fp16.safetensors",
  "refs": [
    { "name": "portrait_subject.png", "type": "image" },
    { "name": "silver_coat.png", "type": "image" }
  ],
  "positive": "Editorial fashion portrait of the woman from <Picture 1> wearing the tailored silver coat from <Picture 2> on a sunlit brutalist rooftop terrace, natural skin pores, 85mm medium-format photography.",
  "resolution": "2048x2048",
  "width": 2048,
  "height": 2048,
  "steps": 6,
  "cfg": 1.0,
  "sampler": "euler",
  "scheduler": "simple",
  "batch_size": 1
}
```

- **Native ComfyUI (`8188`) official templates**: `image_minimax_h3_image_t2i.json` and `image_minimax_h3_image_edit.json`.

## 6. Troubleshooting

- **CUDA OOM on 16–24 GB GPUs**: Switch `unet` from BF16 (`37.47 GiB`) to `minimax_h3_image_pruned_w4a8.safetensors` (`11.69 GiB`) or `minimax_h3_image_pruned_int8_convrot.safetensors` (`19.54 GiB`), pair with `qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors` (`14.61 GiB`), drop resolution from ~16.8 MP (4096×4096) to ~4.2 MP (2048×2048) on 16 GB cards, and ensure `--highvram` is disabled.
- **Full-frame color snow or static noise**: A video VAE (`minimax_h3_video_vae_*`) was attached instead of `minimax_h3_image_vae_fp16.safetensors` (`1.09 GiB`).
- **`<Picture 1>` instructions ignored**: Verify `mode: "ref"` is active and `refs` contains the uploaded filenames from `input/` in matching 1-based order.
- **Backend validation error on custom dimensions**: Round `width` and `height` to multiples of `32` within `64..6272` and keep `batch_size: 1`.
