---
name: models-flux-and-chroma
description: Configure and prompt FLUX.1, FLUX.1 Kontext, Chroma, Chroma1-Radiance, and FLUX.2 image models. Use when generating or reference-editing with flux1, flux1_schnell, flux1_kontext, chroma, flux2klein4b, flux2klein9b, or flux2dev, pairing Text Encoders and VAEs, or tuning FluxGuidance and CFG.
modes: all
---

# FLUX.1, Chroma & FLUX.2 Image Models

Configure parameters, component pairings, and prompting rules for the FLUX.1, Chroma, and FLUX.2 families across the ComfyCarry Generate panel and native ComfyUI (`8188`). Keep Text Encoders, VAEs, guidance mechanisms, and module boundaries isolated by sub-family.

## Bundled References

Load on demand via `read_skill("models-flux-and-chroma", "<path>")`:

| Reference Path | Load When You Need |
| :--- | :--- |
| `references/flux1-and-kontext.md` | `flux1`, `flux1_schnell`, and `flux1_kontext` whitelist weights, panel `cfg=1.0` vs native `FluxGuidance`, double-quoted text, single-image `ref` editing, ControlNet defaults, and Fill / Redux / USO workflows. |
| `references/chroma.md` | `chroma` (`Chroma1-HD`) true CFG + negative prompting, single T5-XXL `CLIPLoader` (`type="chroma"`), and native ComfyUI `Chroma1-Radiance` pixel-space `VAELoader("pixel_space")` rules and LoRA isolation. |
| `references/flux2.md` | `flux2klein4b*`, `flux2klein9b*`, and `flux2dev` weights, three non-interchangeable LLM Text Encoders (`qwen_3_4b_fp4_flux2.safetensors` boundary), dedicated FLUX.2 VAEs, 4-branch sampling, panel `≤4` `ref` editing, and `lora`/`upscale` limits. |

## Architecture & Panel Matrix

| `model_type` | Defaults (`steps/cfg/sampler/sched`) | Fast / Mode Switch | Default Split Text Encoders & VAE | Negative | Modes & Panel Ref | Active Panel Modules |
| :--- | :--- | :--- | :--- | :---: | :--- | :--- |
| `flux1` | `20/1.0/euler/simple` | Variant: `flux1_schnell` | `clip_l` + `t5xxl_fp8_e4m3fn_scaled` + `ae` | Inactive | `t2i`, `i2i`; `ref` → `flux1_kontext` | `lora, i2i, controlnet, upscale, hires, face` |
| `flux1_schnell` | `4/1.0/euler/simple` | Fast default | `clip_l` + `t5xxl_fp8_e4m3fn_scaled` + `ae` | Inactive | `t2i`, `i2i` | `lora, i2i, upscale, hires, face` |
| `flux1_kontext` | `20/1.0/euler/simple` | `ref` locked; internal `FluxGuidance=2.5` | `clip_l` + `t5xxl_fp8_e4m3fn_scaled` + `ae` | Inactive | `ref` (`≤1`), `i2i` | `lora, i2i, upscale, hires, face` |
| `chroma` | `26/3.5/euler/beta` | — | `t5xxl_fp8_e4m3fn_scaled` + `ae` | Active | `t2i`, `i2i` | `lora, i2i, upscale, hires, face` |
| `flux2klein4b` | `20/5.0/euler/flux2` | Variant: `flux2klein4b_distilled` | `qwen_3_4b` + `flux2-vae` | Active | `t2i`, `ref` (`≤4`) | `lora, upscale` |
| `flux2klein4b_distilled` | `4/1.0/euler/flux2` | Fast default | `qwen_3_4b` + `flux2-vae` | Inactive | `t2i`, `ref` (`≤4`) | `lora, upscale` |
| `flux2klein9b` | `20/5.0/euler/flux2` | Variant: `flux2klein9b_distilled` | `qwen_3_8b_fp8mixed` + `flux2-vae` | Active | `t2i`, `ref` (`≤4`) | `lora, upscale` |
| `flux2klein9b_distilled` | `4/1.0/euler/flux2` | Fast default | `qwen_3_8b_fp8mixed` + `flux2-vae` | Inactive | `t2i`, `ref` (`≤4`) | `lora, upscale` |
| `flux2dev` | `20/4.0/euler/flux2` | `fast: true` → `8/2.5/euler/flux2_turbo` | `mistral_3_small_flux2_fp8` + `flux2-vae` | Inactive | `t2i`, `ref` (`≤4`) | `lora, upscale` |

- **Prompting & typography**: All keys take natural-language sentences rather than Danbooru weight-tag dumps (`chroma` also understands Danbooru concepts, and `flux2klein*` supports bilingual Chinese/English prompts and `#RRGGBB` Hex colors). Wrap exact on-image text in English double quotes (`"..."`).
- **Resolution & pixel alignment**: Standard 1 MP presets span 1024×1024, 1152×896, 896×1152, 1216×832, 832×1216, 1344×768, 768×1344, 1536×640, and 640×1536. `flux1*` and `chroma` align to 8 px (`EmptySD3LatentImage`); `flux2*` latents align to 16 px (`EmptyFlux2LatentImage`).
- **Packaging & overrides**: Every key above supports `split` and `checkpoint` packaging; `clip_skip` and `vae_override` do not apply to FLUX.1, Chroma, or FLUX.2.

## Key Guardrails

- **Keep panel `cfg: 1.0` on every `flux1*` call**: The Generate panel wires `cfg` directly into `KSampler`. Plain `flux1` and `flux1_schnell` omit `FluxGuidance`, and `flux1_kontext` (`mode: "ref"`) injects `FluxGuidance` at `2.5` internally. Setting panel `cfg` to `2.5` or `3.5` activates true CFG and burns colors; adjust `FluxGuidance` (`2.0–3.5`) only on native ComfyUI (`8188`) while keeping `KSampler` at `cfg=1.0`.
- **Separate latent `Chroma1-HD` from pixel-space `Chroma1-Radiance`**: Panel `chroma` (`Chroma1-HD-fp8mixed.safetensors`, `8.56 GiB`) uses `ae.safetensors`, single `CLIPLoader` (`type="chroma"`), and true CFG `3.0–5.0` (never `cfg: 1.0`). `Chroma1-Radiance` (`chroma-radiance-x0.safetensors`, `17.71 GiB`) runs only on native ComfyUI (`8188`) with `VAELoader("pixel_space")` + `VAEDecode`, `EmptyChromaRadianceLatentImage`, and `ChromaRadianceOptions`, and is incompatible with `ae.safetensors` and Chroma1-HD LoRAs.
- **Never cross-wire FLUX.2 Text Encoders**: Match `flux2klein4b*` strictly with Qwen3-4B (for FP4, use exclusive `qwen_3_4b_fp4_flux2.safetensors` `3.58 GiB`—never `zimage`'s `qwen_3_4b_fp4_mixed.safetensors` `3.24 GiB`), `flux2klein9b*` strictly with Qwen3-8B, and `flux2dev` strictly with Mistral Small 3.2 24B (`mistral_3_small_flux2_*`).
- **Use dedicated FLUX.2 VAEs only**: Pair all `flux2*` models with `flux2-vae.safetensors` (`0.31 GiB`) or lite `full_encoder_small_decoder.safetensors` (`0.23 GiB`). Never load FLUX.1 `ae.safetensors` on FLUX.2.
- **Respect panel `ref` / module limits & locked Turbo steps**: The `≤1` (`flux1_kontext`) and `≤4` (`flux2*`) `ref` caps are Generate panel limits—native ComfyUI (`8188`) can chain additional `ReferenceLatent` nodes. Panel `flux2*` enables `lora` and post-decode `upscale` (`aurasr` or `seedvr2`) only, routing image-guided edits via `mode: "ref"` instead of `i2i`, `hires`, `face`, or `controlnet`. Scheduler `flux2_turbo` locks `steps = 8` via `ManualSigmas`, and the Generate panel UI auto-prepends `Flux2TurboComfyv2.safetensors` (`2.57 GiB`) when `fast: true` on `flux2dev`—raw `POST /api/generate/submit` callers must include it in `loras`.

## Related Skills

- `model-selection-and-vram` — GPU architecture selection, quantization formats, VRAM tier buildouts, and ComfyUI startup flags
- `workflows-control-and-postprocess` — ControlNet preprocessors, `i2i` / `inpaint` workflows, and `Hires → FaceDetailer → AuraSR v2 / SeedVR2` postprocessing
- `models-multimodal-image` — sibling DiT image families (`qwen_image21`, `minimax_h3_image`, `zimage`, `krea2`) and `zimage` FP4 Text Encoder boundaries
- `comfyui-api` — building and validating custom native ComfyUI (`8188`) API graphs for Chroma1-Radiance, FLUX.1 Fill/Redux/USO, and `.gguf` weights
