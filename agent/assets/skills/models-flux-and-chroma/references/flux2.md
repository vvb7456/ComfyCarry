# FLUX.2 Klein 4B, Klein 9B & Dev

Official whitelist weights, three non-interchangeable LLM Text Encoders, dedicated 32-channel VAEs, four sampling branches, and multi-reference editing for `flux2klein4b*`, `flux2klein9b*`, and `flux2dev`.

## 1. Official Whitelist Weights & Component Isolation

### Diffusion Models (`models/diffusion_models/`)

| Sub-Architecture | Filename | Size | Variant & Role |
| :--- | :--- | :---: | :--- |
| `flux2klein4b_distilled` | `flux-2-klein-4b-fp8.safetensors` | `3.79 GiB` | 4B Distilled FP8 (4-step, Apache 2.0) |
| `flux2klein4b_distilled` | `flux-2-klein-4b.safetensors` | `7.22 GiB` | 4B Distilled BF16 (4-step, Apache 2.0) |
| `flux2klein4b` | `flux-2-klein-base-4b-fp8.safetensors` | `3.81 GiB` | 4B Base FP8 (20-step, CFG + negative, Apache 2.0) |
| `flux2klein4b` | `flux-2-klein-base-4b.safetensors` | `7.22 GiB` | 4B Base BF16 (20-step, CFG + negative, Apache 2.0) |
| `flux2klein9b_distilled` | `flux-2-klein-9b-kv-fp8.safetensors` | `9.14 GiB` | 9B Distilled KV FP8 (4-step, multi-ref KV optimized) |
| `flux2klein9b_distilled` | `flux-2-klein-9b.safetensors` | `16.91 GiB` | 9B Distilled BF16 (4-step) |
| `flux2klein9b` | `flux-2-klein-base-9b.safetensors` | `16.91 GiB` | 9B Base BF16 (20-step, CFG + negative) |
| `flux2dev` | `flux2_dev_fp8mixed.safetensors` | `33.02 GiB` | 32B Dev Flagship FP8 Mixed |

### Three Non-Interchangeable Text Encoders (`models/text_encoders/`)

All FLUX.2 Text Encoders load via single `CLIPLoader` (`type="flux2"`), replacing FLUX.1's T5 + CLIP-L stack with tier-specific LLM Text Encoders. Never cross-mount Text Encoders across `4B`, `9B`, and `Dev`:

| Strict Sub-Arch Match | Filename | Size | Precision Tier & Compatibility Boundary |
| :--- | :--- | :---: | :--- |
| `flux2klein4b*` (Qwen3-4B) | `qwen_3_4b.safetensors` | `7.49 GiB` | Standard default BF16 (byte-identical to `zimage` BF16 Text Encoder) |
| `flux2klein4b*` (Qwen3-4B) | `qwen_3_4b_fp8_mixed.safetensors` | `5.25 GiB` | Lite FP8 mixed option (shared with `zimage`) |
| `flux2klein4b*` (Qwen3-4B) | `qwen_3_4b_fp4_flux2.safetensors` | `3.58 GiB` | **Exclusive `flux2klein4b` FP4**—never use `zimage`'s `qwen_3_4b_fp4_mixed.safetensors` (`3.24 GiB`) |
| `flux2klein9b*` (Qwen3-8B) | `qwen_3_8b_fp8mixed.safetensors` | `8.07 GiB` | Standard default FP8 mixed |
| `flux2klein9b*` (Qwen3-8B) | `qwen_3_8b_fp4mixed.safetensors` | `6.34 GiB` | Lite FP4 mixed for 12–16 GB VRAM |
| `flux2klein9b*` (Qwen3-8B) | `qwen_3_8b.safetensors` | `15.26 GiB` | Full BF16 for 24 GB+ VRAM |
| `flux2dev` (Mistral Small 3.2 24B) | `mistral_3_small_flux2_fp8.safetensors` | `16.80 GiB` | Standard default FP8 |
| `flux2dev` (Mistral Small 3.2 24B) | `mistral_3_small_flux2_fp4_mixed.safetensors` | `11.43 GiB` | Lite FP4 mixed for 16–24 GB VRAM |
| `flux2dev` (Mistral Small 3.2 24B) | `mistral_3_small_flux2_bf16.safetensors` | `33.14 GiB` | Full BF16 for 48 GB+ VRAM (with dynamic offloading) or 80 GB+ VRAM hosts |

### Dedicated FLUX.2 VAEs & Dev Turbo LoRAs

| Role | Filename | Target Folder | Size | Runtime Surface & Notes |
| :--- | :--- | :--- | :---: | :--- |
| Shared FLUX.2 VAE (Default) | `flux2-vae.safetensors` | `models/vae/` | `0.31 GiB` | 32-channel FLUX.2 VAE; never substitute FLUX.1 `ae.safetensors` |
| Shared FLUX.2 Small Decoder VAE | `full_encoder_small_decoder.safetensors` | `models/vae/` | `0.23 GiB` | Lighter-decoder VAE selectable across all `flux2*` keys |
| Dev Turbo LoRA (Panel UI Auto-Inject) | `Flux2TurboComfyv2.safetensors` | `models/loras/` | `2.57 GiB` | Auto-prepended at `strength: 1.0` by the Generate panel UI when `flux2dev` runs with `fast: true` (raw `POST /api/generate/submit` callers must pass it in `loras`) |
| Dev Turbo LoRA (Alternate Whitelist) | `Flux_2-Turbo-LoRA_comfyui.safetensors` | `models/loras/` | `2.57 GiB` | Alternate ComfyUI Dev Turbo LoRA for manual/native workflows |

## 2. Four Operating Branches & Sampling Topology

FLUX.2 replaces `KSampler` with `SamplerCustomAdvanced` + `RandomNoise` + `KSamplerSelect` + `EmptyFlux2LatentImage` (128-channel packed latent, 16 px alignment):

| Operating Branch | Panel `model_type` & `fast` | Guider Chain | Steps | `cfg` Field Role & Default | Sampler / Scheduler | Negative |
| :--- | :--- | :--- | :---: | :--- | :--- | :---: |
| Klein 4B / 9B Base | `flux2klein4b` / `flux2klein9b` (`fast: false`) | `CFGGuider` | `20` | `5.0` (true CFG) | `euler` / `flux2` (`Flux2Scheduler`) | Active |
| Klein 4B / 9B Distilled | `flux2klein4b_distilled` / `flux2klein9b_distilled` (or `fast: true`) | `CFGGuider` (empty negative) | `4` | `1.0` (distilled CFG) | `euler` / `flux2` (`Flux2Scheduler`) | Inactive |
| FLUX.2 Dev Standard | `flux2dev` (`fast: false`) | `FluxGuidance` → `BasicGuider` | `20` | `4.0` (`FluxGuidance` value) | `euler` / `flux2` (`Flux2Scheduler`) | Inactive |
| FLUX.2 Dev Turbo | `flux2dev` (`fast: true`) | `FluxGuidance` → `BasicGuider` | `8` (locked) | `2.5` (`FluxGuidance` value) | `euler` / `flux2_turbo` (`ManualSigmas`) + UI-prepended `Flux2TurboComfyv2.safetensors` | Inactive |

- **Resolution-aware `Flux2Scheduler` vs locked `flux2_turbo`**: Standard `flux2` passes `(steps, width, height)` to `Flux2Scheduler`. Selecting `scheduler: "flux2_turbo"` switches to `ManualSigmas` (`1.0, 0.6509, 0.4374, 0.2932, 0.1893, 0.1108, 0.0495, 0.00031, 0`), locking `steps = 8`; Generate panel UI submissions auto-prepend `Flux2TurboComfyv2.safetensors`, whereas direct `POST /api/generate/submit` calls must include it in `loras` explicitly.

## 3. Multi-Reference Editing & Panel Module Boundaries

- **Multi-reference conditioning (`mode: "ref"`, panel limit `≤4` images)**: On the Generate panel, every `flux2*` key accepts up to `4` image references (`refs: [{name, type: "image"}, ...]`; native ComfyUI `8188` can chain additional `ReferenceLatent` nodes). Each image passes through `LoadImage` → `ImageScaleToTotalPixels` (~1.0 MP, `lanczos`, 16 px step) → `VAEEncode` → `ReferenceLatent`, chained onto positive conditioning—and on Klein (`CFGGuider`), chained onto negative conditioning as well. Prefer `flux-2-klein-9b-kv-fp8.safetensors` (`9.14 GiB`) for fast multi-reference Klein 9B runs.
- **Strict panel module boundary (`lora` and `upscale` only)**:
  - **Inactive latent-denoise modules**: `i2i`, `hires`, `face`, and `controlnet` are inactive on `flux2*` in the Generate panel because `SamplerCustomAdvanced` re-noises latents from scratch without a `SplitSigmas` schedule; route all image-conditioned edits through `mode: "ref"`.
  - **Post-decode upscale engines**: Post-decode `upscale` runs after `VAEDecode` using **`aurasr`** (AuraSR v2, default) or **`seedvr2`** only (ESRGAN runs only in custom native ComfyUI `8188` graphs).
- **LoRA strength on 4-step Distilled Klein**: Most community FLUX.2 LoRAs train against Klein Base or Dev; dial LoRA `strength` down to `0.6–0.8` on `flux2klein4b_distilled` and `flux2klein9b_distilled` to avoid oversaturation and high-frequency ringing.

## 4. Prompting, Hex Color Control & Configuration Examples

- **Natural-language prose**: Structure prompts as `[Subjects & spatial layout] + [Action] + [Environment & surface materials] + [Lighting & exact #RRGGBB Hex colors] + [Camera & double-quoted typography]`. Skip Danbooru tag chains and generic quality fillers (`masterpiece, best quality`).
- **Multilingual, Hex & multi-ref addressing**:
  - **Bilingual vs dense editorial Text Encoders**: Klein 4B/9B (Qwen3 Text Encoders) understands both Chinese and English prompts natively; Dev 32B (Mistral Small 3.2 24B) excels at dense English editorial composition and multi-line `"..."` typography.
  - **Hex palette locking**: Specify exact brand palettes with Hex codes (`a minimalist living room with a #FF5733 terracotta accent wall and #1E293B slate sofa`).
  - **Ordered reference addressing**: In `mode: "ref"`, explicitly map roles by reference order (`Dress the woman from the first reference image in the metallic jacket from the second reference image inside a rain-lit glass atrium`).

### `flux2klein4b` Low-VRAM 8–12 GB Buildout (`ui_generate_set_params`)

```json
{
  "model_type": "flux2klein4b",
  "mode": "t2i",
  "fast": false,
  "unet": "flux-2-klein-base-4b-fp8.safetensors",
  "clip": "qwen_3_4b_fp4_flux2.safetensors",
  "vae": "full_encoder_small_decoder.safetensors",
  "positive": "Minimalist product studio shot of a matte #0F172A ceramic coffee canister with crisp gold foil lettering \"ROAST LAB 02\" on a travertine plinth, soft diffused key light, 85mm macro lens.",
  "negative": "blurry, low quality, misspelled text, warped geometry, watermark",
  "resolution": "1024x1024",
  "steps": 20,
  "cfg": 5.0,
  "sampler": "euler",
  "scheduler": "flux2"
}
```

### `flux2dev` Fast 8-Step Multi-Reference Edit + Upscale (`ui_generate_set_params`)

```json
{
  "model_type": "flux2dev",
  "mode": "ref",
  "fast": true,
  "unet": "flux2_dev_fp8mixed.safetensors",
  "clip": "mistral_3_small_flux2_fp4_mixed.safetensors",
  "vae": "flux2-vae.safetensors",
  "positive": "Place the character from the first reference image wearing the tailored coat from the second reference image inside a sunlit brutalist gallery with a wall plaque reading \"GALLERY IV\".",
  "refs": [
    { "name": "subject_portrait.png", "type": "image" },
    { "name": "coat_reference.png", "type": "image" }
  ],
  "resolution": "1216x832",
  "steps": 8,
  "cfg": 2.5,
  "sampler": "euler",
  "scheduler": "flux2_turbo",
  "upscale": { "enabled": true, "engine": "aurasr", "factor": 2 }
}
```

## 5. Troubleshooting

| Symptom | Root Cause | Fix |
| :--- | :--- | :--- |
| `Shape mismatch` or quantization error in `CLIPLoader` | Cross-mounted `4B` / `9B` / `Dev` Text Encoders, used FLUX.1 `t5xxl_*`, or loaded `zimage`'s `qwen_3_4b_fp4_mixed.safetensors` (`3.24 GiB`) on `flux2klein4b` | Match `flux2klein4b*` with `qwen_3_4b_fp4_flux2.safetensors` (`3.58 GiB`), `qwen_3_4b_fp8_mixed.safetensors`, or `qwen_3_4b.safetensors`; `flux2klein9b*` with `qwen_3_8b*`; `flux2dev` with `mistral_3_small_flux2_*` (`type="flux2"`). |
| Pure black, rainbow static, or corrupted grid output | Loaded FLUX.1 `ae.safetensors` instead of a FLUX.2 VAE | Switch `vae` to `flux2-vae.safetensors` (`0.31 GiB`) or `full_encoder_small_decoder.safetensors` (`0.23 GiB`). |
| Distilled Klein output is overexposed and noisy | Applied Base `cfg: 5.0` to 4-step `flux2klein4b_distilled` or `flux2klein9b_distilled` | Set `cfg: 1.0`, `steps: 4`, and clear any negative prompt reliance on Distilled variants. |
| CUDA OOM on `flux2dev` or `flux2klein9b` | Loaded BF16 `mistral_3_small_flux2_bf16.safetensors` (`33.14 GiB`) or `qwen_3_8b.safetensors` (`15.26 GiB`) on ≤24 GB GPU | Switch to `mistral_3_small_flux2_fp4_mixed.safetensors` (`11.43 GiB`) or `qwen_3_8b_fp4mixed.safetensors` (`6.34 GiB`), pair `full_encoder_small_decoder.safetensors` (`0.23 GiB`), and keep dynamic VRAM offloading active. |
