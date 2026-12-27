---
name: workflows-control-and-postprocess
description: Configure ComfyCarry prompt syntax, Danbooru tags, wildcards, WD14 interrogation, image editing, ControlNet, and post-processing. Use when querying prompt_library, expanding wildcards, running i2i, inpaint, or gen_preprocess_image, or chaining Hires Fix, FaceDetailer, AuraSR v2, and SeedVR2.
modes: all
---

# Workflows, ControlNet & Post-Processing

Orchestrate cross-model prompting, wildcard expansion, tag interrogation, image-guided editing, spatial ControlNet guidance, and serial post-processing in the ComfyCarry Generate panel. Always check the active `model_type` module boundaries before enabling `i2i`, `control_nets`, `hires`, `face_detailer`, or `upscale`.

## Bundled References

Load on demand via `read_skill("workflows-control-and-postprocess", "<path>")`:

| Reference Path | Load When You Need |
| :--- | :--- |
| `references/prompting-and-wildcards.md` | Tag vs natural-language syntax, ComfyUI weight/escaping rules, Danbooru `prompt_library` & translation, `wildcard` expansion, and WD14 / visual interrogation. |
| `references/i2i-inpaint-controlnet.md` | `i2i` denoise bands, `VAEEncodeForInpaint` masking, `ref` node contracts, all `cnBranch` whitelists (`controlnet/` vs `model_patches/`), preprocessors, and the 4-step Agent tool loop. |
| `references/postprocess-pipeline.md` | Serial Hires Fix → FaceDetailer → AuraSR v2 / SeedVR2 order, exact parameters & weights, `qwen_image21` RGBA preservation, and terminal `Image Save` + `PreviewImage` behavior. |

## Workflow Routing Matrix

| User Goal | Primary Tools / Panel Modules | Key Boundary | Reference |
| :--- | :--- | :--- | :--- |
| Look up Danbooru tags or translate prompts | `prompt_library`, `/api/prompt-library/translate` | Requires initialized local tag DB; use tags for SD/Anime/Anima and prose for DiT/Video. | `references/prompting-and-wildcards.md` |
| Create randomized batch variations | `wildcard` (`{ComfyUI}/wildcards/*.txt`) | `save` writes `.txt` only; template cap `10,000` chars, expanded output cap `5,000` chars. | `references/prompting-and-wildcards.md` |
| Extract tags or descriptions from an image | `gen_interrogate_image` or `view_media` | `gen_interrogate_image` reads `{ComfyUI}/input/` root filenames only; use `view_media` for prose captions. | `references/prompting-and-wildcards.md` |
| Restyle an image or repaint a masked area | `gen_media`, `ui_generate_set_params` (`i2i`) | Panel inpainting uses `VAEEncodeForInpaint`; `qwen_image21`, `flux2*`, and `minimax_h3_image` edit via `ref` instead. | `references/i2i-inpaint-controlnet.md` |
| Lock pose, edges, depth, lineart, tile, or video motion | `gen_preprocess_image`, `ui_generate_set_params` (`control_nets`) | Preprocess `pose`/`canny`/`depth`/`lineart` first; pass raw images only to `tile`. | `references/i2i-inpaint-controlnet.md` |
| Add latent detail, fix small faces, or 2×–4× upscale | `ui_generate_set_params` (`hires`, `face_detailer`, `upscale`) | Runs serially as Hires Fix → FaceDetailer → AuraSR v2 / SeedVR2; dimensions multiply across Hires and Upscale. | `references/postprocess-pipeline.md` |

## Architecture Module Compatibility

| Panel `model_type` Group | Editing Modes | Spatial Control (`cnBranch`) | Post-Processing Stages |
| :--- | :--- | :--- | :--- |
| `sd15`, `sdxl`, `pony`, `illustrious`, `noobai`, `noobai_vpred`, `anima`, `zimage`, `zimage_turbo`, `flux1` | `t2i`, `i2i`, `inpaint` (`flux1` switches to `flux1_kontext` on `ref`) | `sd15`, `sdxl`, `ilnoob`, `anima`, `zimage`, `zimage_turbo`, `flux` | `hires` → `face_detailer` → `upscale` |
| `krea2`, `krea2_turbo`, `flux1_schnell`, `flux1_kontext`, `chroma` | `t2i`, `i2i`, `inpaint` (`krea2_turbo` ≤2 `ref`; `flux1_kontext` ≤1 `ref`) | None | `hires` → `face_detailer` → `upscale` |
| `qwen_image21` | `t2i`, `ref` (≤16 RGBA images) | `qwen_image21` (`models/model_patches/`) | `hires` → `face_detailer` → `upscale` (RGBA preserved) |
| `flux2klein4b*`, `flux2klein9b*`, `flux2dev`, `minimax_h3_image` | `t2i`, `ref` (`flux2*` ≤4; `minimax_h3_image` ≤16) | None | `upscale` only |
| `minimax_h3`, `minimax_h3_ref`, `ltx25`, `ltx25_distilled`, `wan22_i2v`, `wan22_t2v`, `wan22_5b` | Video `t2v`, `i2v`, or `ref` (`minimax_h3_ref` ≤12 items) | `minimax_h3` video control on `minimax_h3*`; none on `ltx25*` or `wan22*` | Video export (`CreateVideo → SaveVideo` MP4/H.264) |

## Key Guardrails

- **Use parentheses-only weights in ComfyUI**: Only `(tag)` (1.1×) and `(tag:1.2)` adjust token weights in ComfyUI (`[tag]` and `+`/`-` are literal; `{a}` is consumed by wildcard expansion). Escape literal Danbooru parentheses as `\(series\)`, and avoid weight parentheses on DiT natural-language models (`flux*`, `chroma`, `zimage*`, `krea2*`, `qwen_image21`, `minimax_h3*`, `ltx25*`).
- **Preprocess non-Tile ControlNet inputs**: Never feed raw color photos directly into `pose`, `canny`, `depth`, or `lineart` slots—extract a control map with `gen_preprocess_image` first to avoid ghosting and color collapse.
- **Keep `models/controlnet/` and `models/model_patches/` separate**: Classic conditioning branches (`sd15`, `sdxl`, `ilnoob`, `flux`) load from `models/controlnet/`, whereas DiT patch branches (`anima`, `zimage`, `zimage_turbo`, `qwen_image21`, `minimax_h3`) load from `models/model_patches/`. Never mix `zimage` Base and `zimage_turbo` patches.
- **Edit `qwen_image21` via `ref` and export alpha-capable formats**: `qwen_image21` performs image editing through `ref` mode (`≤16` images) and preserves 4-channel RGBA across Hires Fix, FaceDetailer, and Upscale when saved as `png`, `webp`, or `tiff`.
- **Use AuraSR v2 or SeedVR2 for panel upscaling and expect `Image Save` output**: Generate panel `upscale` runs **AuraSR v2** or **SeedVR2** (every SeedVR2 DiT requires `ema_vae_fp16.safetensors` `0.47 GiB`); ESRGAN weights in `models/upscale_models/` apply to native ComfyUI (`8188`) only. Panel image workflows terminate with WAS **`Image Save`** + `PreviewImage` rather than built-in `SaveImage`.

## Related Skills

- `model-selection-and-vram` — hardware-aware `model_type` selection, quantization formats, and VRAM tier planning
- `models-image-sd-anime` — per-model tag conventions and settings for `sd15`, `sdxl`, `pony`, `illustrious`, `noobai*`, and `anima`
- `models-image-flux` — guidance rules and Text Encoders for `flux1*`, `chroma`, and `flux2*`
- `models-image-multimodal` — `<imageN>` / `<Picture N>` reference prompting and typography for `qwen_image21`, `minimax_h3_image`, `zimage*`, and `krea2*`
- `models-video` — video motion, dialogue `<d>` / `"..."` syntax, and frame alignment for `wan22*`, `minimax_h3*`, and `ltx25*`
- `comfyui-api` — authoring custom API-format node graphs (including ESRGAN or out-of-panel ControlNets) on port `8188`
