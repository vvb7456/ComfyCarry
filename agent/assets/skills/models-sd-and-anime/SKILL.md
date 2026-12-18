---
name: models-sd-and-anime
description: Configure and prompt SD 1.5, SDXL, Pony, Illustrious, NoobAI, and CircleStone Anima image models. Use when generating or troubleshooting with sd15, sdxl, pony, illustrious, noobai, noobai_vpred, or anima, setting clip_skip, VAEs, score or era tags, or wiring ilnoob and LLLite ControlNets.
modes: all
---

# SD 1.5, SDXL & Anime Diffusion Models

Configure parameters, official whitelist assets, tag syntax, and ControlNet branches for `sd15`, `sdxl`, `pony`, `illustrious`, `noobai`, `noobai_vpred`, and `anima`.

## Bundled References

Load on demand via `read_skill("models-sd-and-anime", "<path>")`:

| Reference Path | Load When You Need |
| :--- | :--- |
| `references/sd15-and-sdxl.md` | `sd15` and general/photorealistic `sdxl` whitelist files, 512 px vs 1 MP buckets, LCM/Lightning/Turbo presets, and Union ProMax routing. |
| `references/pony-illustrious-noobai.md` | `pony`, `illustrious`, `noobai`, and `noobai_vpred` checkpoints, `ilnoob` ControlNets, Pony score/source tags, Illustrious artist blending, and NoobAI V-Pred auto-detection. |
| `references/anima.md` | CircleStone Anima (`anima`) 2B DiT whitelist files, mandatory `CLIPLoader` `stable_diffusion` type, UI `fast: true` Turbo LoRA auto-injection, LLLite patches, and Canny `ImageInvert`. |

## Architecture Overview & Defaults

All keys below support `t2i` and `i2i`, active modules `lora, i2i, controlnet, upscale, hires, face`, 8 px resolution step (`64–4096` px), and `batch_size` `1..16`. All use tag-oriented prompting in the Generate panel; `sdxl` and `illustrious` also accept concise natural-language or hybrid phrasing.

| `model_type` | Defaults `steps/cfg/sampler/scheduler` | `clip_skip` | Packaging & Fast Preset | Negative | `cnBranch` & Storage | Primary Strength |
| :--- | :--- | :---: | :--- | :---: | :--- | :--- |
| `sd15` | `20/7.0/euler_ancestral/normal` | `1` (`2` anime) | `checkpoint` | Yes | `sd15` in `controlnet/` | Low-VRAM 512 px generation & CivitAI finetunes |
| `sdxl` | `20/7.0/euler/normal` | `1` | `checkpoint` | Yes | `sdxl` in `controlnet/` | Photorealism, general scenes & Union ProMax |
| `pony` | `25/7.0/euler_ancestral/normal` | `2` | `checkpoint` | Yes | `sdxl` in `controlnet/` | Score-tagged anime, cartoon, 2.5D & furry/anthro |
| `illustrious` | `28/5.0/euler_ancestral/normal` | `2` | `checkpoint` | Yes | `ilnoob` in `controlnet/` | Danbooru characters, artist blending & hybrid NLU |
| `noobai` | `28/5.0/euler_ancestral/normal` | `2` | `checkpoint` | Yes | `ilnoob` in `controlnet/` | Danbooru + e621 Epsilon anime & LoRA ecosystem |
| `noobai_vpred` | `28/4.5/euler/normal` | `2` | `checkpoint` | Yes | `ilnoob` in `controlnet/` | True-black night, backlit & high-contrast HDR anime |
| `anima` | `30/4.0/er_sde/simple` | Unsupported | `checkpoint, split`; `fast`: `8/1.0/euler/simple` + Turbo LoRA | Standard only | `anima` in `model_patches/` | Lightweight 2B anime DiT with 8-step Turbo & LLLite |

## Cross-Family Prompting & Component Rules

- **ComfyUI parentheses-only emphasis**: ComfyUI's CLIP parser recognizes round parentheses exclusively: `(tag)` applies 1.1×, `(tag:1.2)` or `(tag:0.8)` sets an explicit multiplier, and `\(` `\)` escapes literal parentheses in tags such as `furina \(genshin impact\)`. Never use `[tag]` brackets, `{tag}` braces, or `+`/`-` suffixes—ComfyUI treats `[tag]` and `+`/`-` as literal tokens, while `{a|b}` triggers ComfyCarry dynamic wildcards.
- **`clip_skip` & external VAE scope**: `clip_skip` (`1..4`) and `vae_override` apply to `sd15`, `sdxl`, `pony`, `illustrious`, `noobai`, and `noobai_vpred`. At `clip_skip: 1`, raw CLIP connects directly; at `clip_skip > 1`, ComfyCarry inserts `CLIPSetLastLayer` with `stop_at_clip_layer = -clip_skip` before LoRAs and `CLIPTextEncode`. Keep `clip_skip: 1` for realistic `sd15` and `sdxl`; keep `clip_skip: 2` for `pony`, `illustrious`, `noobai*`, and anime `sd15`. Omit both on `anima`.
- **Soft-architecture & `cnBranch` isolation**: `sdxl`, `pony`, `illustrious`, `noobai`, and `noobai_vpred` share SDXL tensor shapes, classified via CivitAI `baseModel` metadata (`pony` → `illustrious` → `noobai` → `sdxl`). Pair `sdxl` and `pony` with `cnBranch: "sdxl"` (`diffusion_pytorch_model_promax.safetensors`, `2.34 GiB`), `illustrious` and `noobai*` with dedicated `cnBranch: "ilnoob"` weights, `sd15` with ControlNet v1.1 FP16 (`cnBranch: "sd15"`), and `anima` with LLLite patches (`cnBranch: "anima"`, supporting `canny`, `depth`, and `lineart`).
- **NoobAI V-Pred header auto-detection**: Official `NoobAI-XL-Vpred-v1.0.safetensors` (`6.62 GiB`) embeds `v_pred` and `ztsnr` tensor keys that ComfyUI's `CheckpointLoaderSimple` detects automatically without `ModelSamplingDiscrete`. Select `model_type: "noobai_vpred"` to apply V-Pred-safe defaults (`euler`, `normal`, `cfg: 4.5`).
- **Anima loader, Turbo LoRA & Canny auto-invert**: Load `qwen_3_06b_base.safetensors` (`1.11 GiB`) via single `CLIPLoader` with `type="stable_diffusion"` plus `qwen_image_vae.safetensors` (`0.24 GiB`). In the Generate panel UI (`ui_generate_set_params` + `ui_generate_submit`), `fast: true` switches to `8/1.0/euler/simple`, disables negative prompts, and auto-prepends `anima-turbo-lora-v0.2.safetensors` (`0.14 GiB`), whereas raw `POST /api/generate/submit` callers must list it in `loras` explicitly. ComfyCarry auto-inserts `ImageInvert` for Anima `canny`; manual workflows on native ComfyUI (`8188`) must add `ImageInvert` explicitly.

## Key Guardrails

- **Never cross-mount VAEs across architectures**: `vae-ft-mse-840000-ema-pruned.safetensors` (`0.31 GiB`) is strictly for `sd15`; mounting it on `sdxl`, `pony`, `illustrious`, or `noobai*` corrupts colors or fails decoding. Use checkpoint-baked VAEs on SDXL-family models—the official whitelist includes no standalone SDXL VAE—and use `qwen_image_vae.safetensors` (`0.24 GiB`) on `anima`.
- **Stay within native first-pass buckets**: Generate `sd15` in 512 px buckets (512×512 to 512×896) and SDXL-family or `anima` models in ~1 MP buckets (1024×1024, 832×1216, 1216×832); scale up via `hires` and `upscale`.
- **Drop CFG on distilled & V-Pred runs**: Use `cfg 1.0–2.0` on SD 1.5 LCM/Hyper-SD and SDXL Lightning/Turbo, `cfg 1.0` on Anima `fast: true`, `cfg 4.5–6.0` on `illustrious` and `noobai`, and `cfg 4.0–5.0` with `euler` on `noobai_vpred`.
- **Keep Pony negative prompts minimal**: Pony V6 XL works best with an empty or minimal negative prompt; include at most one matching `source_*` tag in the positive prompt, and add `source_pony` or `source_furry` to the negative prompt only when equine or anthro traits bleed into human scenes.

## Related Skills

- `model-selection-and-vram` — GPU operator matrix, quantization formats, VRAM tier buildouts, and ComfyUI startup flags
- `workflows-control-and-postprocess` — dynamic wildcards, WD14 interrogation, `i2i` / `inpaint` masks, ControlNet preprocessors, and `Hires → FaceDetailer → AuraSR v2 / SeedVR2`
- `models-flux-and-chroma` — `flux1`, `flux1_schnell`, `flux1_kontext`, `chroma`, and `flux2*` natural-language DiT models
- `models-multimodal-image` — `qwen_image21`, `minimax_h3_image`, `zimage*`, and `krea2*` typography, RGBA, and multi-reference models
- `comfyui-api` — native ComfyUI (`8188`) API workflow submission and custom node inspection
