---
name: model-selection-and-vram
description: Select ComfyCarry image or video model architectures, quantization formats, and GPU VRAM configurations. Use when recommending models, comparing model_type capabilities, choosing FP8, INT8 ConvRot, W4A8, NVFP4, or GGUF weights, or tuning ComfyUI VRAM and attention flags.
modes: all
---

# Model Selection & VRAM Planning

Map creative goals and local hardware to the right ComfyCarry `model_type`, quantization format, and VRAM configuration. Prefer already-installed local weights over new downloads when they fit the task.

## Bundled References

Load on demand via `read_skill("model-selection-and-vram", "<path>")`:

| Reference Path | Load When You Need |
| :--- | :--- |
| `references/model-matrix.md` | Full `model_type` runtime defaults, supported modes, active modules, packaging, resolution/frame constraints, and `cnBranch` mapping. |
| `references/quantization-and-vram.md` | Quantization formats, NVIDIA GPU operator matrix, VRAM tier buildouts, and ComfyUI startup flags. |

## Task-to-Architecture Decision Table

| Creative Intent | Recommended `model_type` | Key Notes | Next Skill |
| :--- | :--- | :--- | :--- |
| Photorealism / general scenes | `flux2dev`, `flux2klein9b`, `flux1`, `krea2`, `sdxl` | `flux2*` for quality + `ref`; `krea2` for film look; `sdxl` for CivitAI checkpoints and full ControlNet/postprocess. | `models-image-flux` / `models-image-multimodal` / `models-image-sd-anime` |
| Anime / Danbooru illustration | `illustrious`, `noobai`, `noobai_vpred`, `pony`, `anima`, `sd15` | `illustrious`/`noobai` lead Danbooru LoRAs (`noobai_vpred` for dark scenes); `pony` uses score tags; `anima` offers 8-step Turbo DiT; `sd15` fits ≤8 GB or legacy checkpoints. | `models-image-sd-anime` |
| Bilingual (CN/EN) typography | `qwen_image21`, `zimage`, `zimage_turbo` | `qwen_image21` for dense multi-line 2K layouts; `zimage` for lighter bilingual posters. | `models-image-multimodal` |
| Native RGBA transparent PNG | `qwen_image21` | Only Generate panel model with native 4-channel RGBA VAE output. | `models-image-multimodal` |
| Native 2K–6K ultra-high-res | `minimax_h3_image` | 33.1B DiT, presets up to 6272×2688, 6-step distilled defaults, `batch_size=1` locked. | `models-image-multimodal` |
| Single- / multi-image edit & ref | `qwen_image21` (≤16), `minimax_h3_image` (≤16), `flux2*` (≤4), `flux1_kontext` (1), `krea2_turbo` (≤2) | `qwen_image21` pairs `ref` with ControlNet/postprocess; `flux2*` and `minimax_h3_image` pair `ref` with LoRA/Upscale; `krea2` style `ref` uses `krea2_turbo`. | `models-image-multimodal` / `models-image-flux` |
| Expressive FLUX.1 with CFG + negative | `chroma` | De-distilled FLUX.1 Schnell restoring CFG (`3.5`) and negative prompts. | `models-image-flux` |
| 48 kHz audio-video (`t2v`/`i2v`/`flf2v`) | `ltx25_distilled`, `ltx25` | 22B DiT + Gemma 4 12B, 24 fps, 2–15 s (`8k+1`), 48 kHz stereo; prefer `ltx25_distilled` by default (use `ltx25` Dev only when CFG/negative prompts are needed). | `models-video` |
| Video with native audio, ref & ControlNet | `minimax_h3`, `minimax_h3_ref` | Audio+video dual VAE, 24 fps, 4–15 s (`17k+5`), ≤12 refs, video ControlNet. | `models-video` |
| High-quality silent video | `wan22_i2v`, `wan22_t2v` | 14B dual-UNet, 16 fps, 1–7 s, start-end frame transitions, UI default 4-step fast mode. | `models-video` |
| Lightweight video | `wan22_5b` | Single 5B UNet (`9.31 GiB`), `t2v`/`i2v`, 24 fps, 1–5 s, `wan2.2_vae`. | `models-video` |
| ControlNet / Inpainting / Hires Fix / FaceDetailer / Upscale / Wildcards | Compatible Generate panel `model_type` | Check active modules and `cnBranch` in `references/model-matrix.md`. | `workflows-control-and-postprocess` |
| Out-of-panel models (SD 3.5, HiDream, LTX-2.3 IC-LoRA, HunyuanVideo 1.5, ACE-Step 1.5, 3D) | Native ComfyUI (`8188`) | Use official whitelist weights where available or external Hugging Face / CivitAI weights on native ComfyUI (`8188`). | `comfyui-extended-models` |

## GPU & Quantization Selection Rules

- **Turing (`sm_75`, T4 / RTX 20)**: Native FP16/INT8/INT4 Tensor Cores, though `comfy-kitchen` `int8_convrot`/`w4a8` ops have `sm_75` shape/build caveats; prefer FP16 `sd15`/`sdxl` or `ComfyUI-GGUF` on native ComfyUI (`8188`) with PyTorch SDPA (`SageAttention-2` requires `sm_80+`).
- **Ampere (`sm_80`/`sm_86`, RTX 3090 / A100)**: Prefer **`int8_convrot`**, **`w4a8`**, or **BF16**. Ampere lacks FP8 Tensor Cores—FP8 halves VRAM via BF16 dequantization without compute speedup.
- **Ada (`sm_89`, RTX 40 / L40S / L4) & Hopper (`sm_90`, H100 / H200)**: Both **`int8_convrot`** and scaled FP8 (`_fp8_scaled`, `_fp8_e4m3fn_scaled`, `fp8mixed`) use native 8-bit Tensor Cores.
- **Blackwell (`sm_100`/`sm_120`, RTX 5090 / PRO 6000 / B200)**: Native **`nvfp4`** Tensor Core speed plus `int8_convrot`, scaled FP8, and BF16.
- **Cross-GPU 4-bit formats**: **`w4a8`** (INT4 weight + INT8 activation) runs on INT8 Tensor Cores across GPU generations; **`nvfp4` / `nvfp4_awq` / `fp4_mixed`** also run on Ampere/Ada/Hopper via `comfy-kitchen` on-the-fly BF16/FP16 dequantization, keeping 4-bit weight VRAM savings without compute speedup (slight dequantization overhead vs native FP8/INT8).
- **8–12 GB VRAM**: `sd15`, `sdxl`/`pony`/`illustrious`/`noobai`, `anima`, `flux2klein4b` with `qwen_3_4b_fp4_flux2.safetensors` (`3.58 GiB`), `qwen_image21` `int8_convrot` (`6.76 GiB`) + `w4a8` Text Encoder (`5.88 GiB`); keep default VRAM scheduling or `--lowvram`.
- **16 GB VRAM**: `flux1` FP8, `qwen_image21` INT8, `krea2` INT8, `zimage`, `wan22_5b`, `wan22_i2v` (480p fast), `minimax_h3_image` `w4a8` (`11.69 GiB`) + `nvfp4_awq` Text Encoder (`14.61 GiB`). For `minimax_h3` video or `ltx25*` on 16 GB, pair `int8_convrot` (`19.53–20.03 GiB`) or `ltx25_distilled` `nvfp4` (`17.44 GiB`) + quantized Text Encoder (`14.32–14.61 GiB`) with system RAM dynamic offloading (`≥32 GB` host RAM).
- **24 GB VRAM**: `minimax_h3_image` `w4a8`/`int8_convrot`, `minimax_h3` video and `ltx25*` `int8_convrot` + quantized Text Encoders with dynamic offloading, `qwen_image21` BF16 2K, `wan22_i2v` 720p, and multi-ControlNet pipelines.
- **32–48 GB VRAM**: Safe for `--use-sage-attention` (`sm_80+`) and `--highvram` on ≤14B BF16 DiTs + 8B Text Encoders and SeedVR2 7B (`7.88 GiB`); RTX 5090 (32 GB) accelerates `ltx25_distilled` `nvfp4` (`17.44 GiB`) natively; keep dynamic VRAM offloading for 22B–33B BF16 DiTs (`37.46–39.13 GiB`) or BF16 Mistral (`33.14 GiB`) on 48 GB.
- **80 GB+ VRAM**: Supports `qwen3vl_32b_minimax_h3_bf16.safetensors` (`47.97 GiB`) paired with BF16 MiniMax H3 (`96 GB+` required for co-resident `--highvram`).

## Key Guardrails

- **Keep `minimax_h3_image` and `minimax_h3` separate**: Distinct image and audio-video models, VAEs, and quantization tiers (in the official whitelist, `w4a8` is provided only for `minimax_h3_image`, whereas `minimax_h3` video weights start at `fp8_scaled` / `int8_convrot` ~`19.5 GiB`).
- **Avoid `--highvram` and `--gpu-only` on 16–24 GB GPUs**: Keep default dynamic VRAM offloading (or `--lowvram`) when running video or 33B models to prevent OOM.
- **Keep `.gguf` weights on native ComfyUI (`8188`)**: The Generate panel uses ComfyUI's standard non-GGUF loaders (no `UnetLoaderGGUF` / `CLIPLoaderGGUF`); run `.gguf` weights on native ComfyUI (`8188`) via `ComfyUI-GGUF`.
- **Do not load BF16 MiniMax H3 (`37.46–37.47 GiB`) or BF16 Qwen3-VL 32B (`47.97 GiB`) on ≤24 GB GPUs**: Pair quantized DiT weights with `qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors` (`14.61 GiB`).
- **Verify active modules in `references/model-matrix.md`**: Check module support before planning `i2i`, `controlnet`, `hires`, or `face` stages, as supported modules vary by architecture.

## Related Skills

- `models-image-sd-anime` — `sd15`, `sdxl`, `pony`, `illustrious`, `noobai`, `noobai_vpred`, `anima`
- `models-image-flux` — `flux1`, `flux1_schnell`, `flux1_kontext`, `chroma`, `flux2klein4b`, `flux2klein9b`, `flux2dev`
- `models-image-multimodal` — `qwen_image21`, `minimax_h3_image`, `zimage`, `zimage_turbo`, `krea2`, `krea2_turbo`
- `models-video` — `wan22_i2v`, `wan22_t2v`, `wan22_5b`, `minimax_h3`, `minimax_h3_ref`, `ltx25`, `ltx25_distilled`
- `workflows-control-and-postprocess` — wildcards/WD14, `i2i` / `inpaint`, ControlNet setups, Hires → FaceDetailer → AuraSR v2 / SeedVR2
- `comfyui-extended-models` — out-of-panel models (SD 3.5, HiDream, legacy Qwen-Image, LTX-2.3 IC-LoRA, HunyuanVideo 1.5, ACE-Step 1.5, 3D)
