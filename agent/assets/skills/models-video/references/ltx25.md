# LTX-2.5 Audio-Video Generation

Configure LTX-2.5 22B joint audio-video weights, Fast Distilled 2-stage vs Standard Dev 1-stage pipelines, `704p` / `512p` presets, `8k+1` frame alignment, official narrative prompting and 48 kHz stereo dialogue control, and native ComfyUI (`8188`) advanced workflows.

## 1. Official Whitelist Weights & Component Setup

LTX-2.5 co-generates 24 fps H.264 video and **48 kHz stereo** audio in one joint DiT backbone. Every run requires **four core weights**: main DiT (`unet`), Gemma 4 12B Text Encoder with built-in projection (`clip`, `CLIPLoader` type `ltxv`), video VAE (`vae`), and audio VAE (`audio_vae`). Fast Distilled T2V and single-frame I2V additionally require the **Spatial Upscaler ×2** in `models/latent_upscale_models/`.

| Component Role | Filename | Size | Directory | Target `model_type` / Notes |
| :--- | :--- | :---: | :--- | :--- |
| **Distilled DiT (INT8 ConvRot)** | `ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors` | `20.03 GiB` | `diffusion_models/` | `ltx25_distilled`, recommended fast default across Ampere–Blackwell |
| **Distilled DiT (NVFP4)** | `ltx-2.5-22b-distilled-transformer-nvfp4.safetensors` | `17.44 GiB` | `diffusion_models/` | `ltx25_distilled`, native FP4 speed on Blackwell; dequantizes on Ampere/Ada |
| **Distilled DiT (BF16)** | `ltx-2.5-22b-distilled-transformer-bf16.safetensors` | `39.13 GiB` | `diffusion_models/` | `ltx25_distilled`, 48 GB+ VRAM with offloading or 80 GB+ VRAM |
| **Dev DiT (INT8 ConvRot)** | `ltx-2.5-22b-dev-transformer-comfy-int8-convrot.safetensors` | `20.03 GiB` | `diffusion_models/` | `ltx25`, recommended standard Dev weight |
| **Dev DiT (BF16)** | `ltx-2.5-22b-dev-transformer-bf16.safetensors` | `39.13 GiB` | `diffusion_models/` | `ltx25`, full precision for 48–80 GB+ GPUs |
| **Text Encoder (INT8 ConvRot)** | `gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors` | `14.32 GiB` | `text_encoders/` | Panel default; fused Gemma 4 12B + LTX-2.5 projection (`type="ltxv"`) |
| **Text Encoder (BF16)** | `gemma4-12b-with-proj-ltx-2.5-bf16.safetensors` | `24.46 GiB` | `text_encoders/` | Full-precision Gemma 4 12B + projection for high-VRAM hosts |
| **Video VAE (Default DiffVAE)** | `ltx-2.5-video-vae-bf16.safetensors` | `1.37 GiB` | `vae/` | Panel default diffusion decoder; sharpest faces, textures, and small text |
| **Video VAE (Fast ConvVAE)** | `ltx-2.5-video-vae-conv-bf16.safetensors` | `1.35 GiB` | `vae/` | Drop-in convolutional decoder; ~2.5× faster decode and lighter VRAM |
| **Audio VAE (Required)** | `ltx-2.5-audio-vae-bf16.safetensors` | `0.34 GiB` | `vae/` | Mandatory 48 kHz stereo vocoder/decoder (`LTXVAudioVAEDecode`) |
| **Spatial Upscaler ×2 (Fast)** | `ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors` | `0.93 GiB` | `latent_upscale_models/` | Mandatory for `ltx25_distilled` T2V and single-frame I2V; unused on Dev or FLF2V |

- **Text Encoder isolation**: Always use an LTX-2.5 `gemma4-12b-with-proj-ltx-2.5-*` file. Stock Google Gemma 4 checkpoints lack the audio-video projection layer, and LTX-2 / LTX-2.3 Gemma 3 12B weights are incompatible.
- **DiffVAE vs ConvVAE**: Prefer default `ltx-2.5-video-vae-bf16.safetensors` for final renders with fine facial detail or readable text; switch to `ltx-2.5-video-vae-conv-bf16.safetensors` for faster iteration or tighter decode VRAM. Both decode via `VAEDecodeTiled`.

## 2. Fast Distilled vs Standard Dev & Mode Topologies

- **Fast mode (`ltx25_distilled`, recommended default)**:
  - **Prefer Distilled for routine generation**: Always default to `ltx25_distilled` for everyday T2V, I2V, and FLF2V—it runs several times faster than Dev (`8 + 3` steps at `CFG=1.0`), delivers crisp spatial detail via the 2-stage ×2 upscaler, and offers an `NVFP4` option (`17.44 GiB`).
  - **T2V & single-frame I2V**: Runs the official **2-stage spatial upscaler pipeline** automatically—Stage 1 denoises at half resolution (`width / 2 × height / 2`) for `8` steps via `ManualSigmas` (`1.0, 0.99375, 0.9875, 0.98125, 0.975, 0.909375, 0.725, 0.421875, 0.0`), `euler_ancestral`, `video_cfg = 1.0`, `audio_cfg = 1.0`; `LTXVLatentUpsampler` scales video latents ×2; Stage 2 refines full-resolution video + audio for `3` steps via `ManualSigmas` (`0.85, 0.7250, 0.4219, 0.0`) with an independent seed (`seed + 1`). Single-frame I2V preprocesses the start image with `LTXVPreprocess(img_compression=18)` and injects it via `LTXVImgToVideoInplace` (`strength = 0.7` in Stage 1, `1.0` in Stage 2).
  - **Start-end frame FLF2V**: Providing both `video.ref_image` (`start_image`) and `video.last_image` (`last_image`) in `i2v` switches to the official **1-stage full-resolution guide pipeline** (`LTXVAddGuide` at `frame_idx=0` and `frame_idx=-1`, `strength=0.7`, followed by `LTXVCropGuides`), so the Spatial Upscaler ×2 is not required for FLF2V.
  - **Scheduler & negative lock**: `ltx25_distilled` scheduler locks Stage 1 to the 8-step sigma schedule; CFG is fixed at `1.0` and `negative` is ignored.
- **Standard mode (`ltx25`, Dev 1-stage fallback)**:
  - **When to switch to Dev**: Use `ltx25` only when you specifically need active negative prompts, stronger CFG adherence on complex prompts, or custom LoRAs trained against Dev—its 30-step multi-guidance pass is much slower than Distilled.
  - **All modes (`t2v`, single-frame `i2v`, and `flf2v`)**: Runs the official **1-stage full-resolution pipeline** without needing the Spatial Upscaler ×2 or an external distilled LoRA. Chains `LTXVModalityGuidance(modality_scale=3.0)` + `LTXVSpatioTemporalGuidance(scale=1.0, blocks="28")` + `LTXVDualCFGGuider` (`video_cfg = cfg`, `audio_cfg = max(cfg, 7.0)`) + `LTXVScheduler` (`max_shift=2.05`, `base_shift=0.95`, `stretch=True`, `terminal=0.1`).
  - **Defaults & tuning**: `steps: 30`, `cfg: 3.0`, `sampler: "euler_ancestral"`, `scheduler: "ltxv"`, with `negative` active. Single-frame I2V injects the preprocessed start frame via `LTXVImgToVideoInplace(strength=1.0)`. If highlights or contrast appear slightly harsh on Dev, lower `cfg` to `2.5`.
- **LoRA & module boundaries**: Only `lora` is active in the Generate panel (applied via `LoraLoaderModelOnly`; ControlNet is disabled). Dual-stream LTX-2.x LoRAs auto-detect as `ltxv` and match `ltx25*`; video-only LTX LoRAs and LyCORIS variants (`LoKR` / `LoHA` / `DoRA`) are classified as `unknown` by header auto-detection (still listed under `loras` / `unknown_loras` and selectable in `ui_generate_set_params`, as ComfyUI's `LoraLoaderModelOnly` loads standard LoRA and LyCORIS adapters whenever layer keys match LTX-2.5).

## 3. Resolution Presets & `8k+1` Frame Alignment Table

- **Resolution bounds & presets**: Both Generate panel and backend validate with no total-pixel hard cap—multiples of **`64`** across **`128–4096 px`** in Fast 2-stage mode (so half-res Stage 1 stays `%32` and `≥64 px` aligned), and multiples of **`32`** across **`64–4096 px`** in Standard Dev 1-stage mode (Fast FLF2V 1-stage allows `64–4096 px` at `%64`). Start-frame auto-fit scales the shorter edge to `704 px`. Built-in presets:
  - **`704p` (recommended final)**: 1280×704 (`16:9`), 704×1280 (`9:16`), 960×704 (`4:3`), 704×960 (`3:4`), 768×768 (`1:1`), 1664×704 (`21:9`).
  - **`512p` (fast preview / tight VRAM)**: 896×512 (`16:9`), 512×896 (`9:16`), 640×512 (`4:3`), 512×640 (`3:4`), 512×512 (`1:1`).
- **Duration & `8k+1` frame grid (`24 fps`)**: Generate panel `duration_s` accepts integer seconds **`2–15`** (`1 s` step) and rounds `24 * duration_s` up to `8k + 1`. Raw `/api/generate/submit` requests also accept explicit `length` in **`1–361`** satisfying `(length - 1) % 8 == 0` (`batch_size = 1` locked).

| `duration_s` | 24 × s | Aligned `length` (`8k + 1`) | Clip Length | `duration_s` | 24 × s | Aligned `length` (`8k + 1`) | Clip Length |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **2 s** | 48 | **49** (8×6+1) | `2.04 s` | **9 s** | 216 | **217** (8×27+1) | `9.04 s` |
| **3 s** | 72 | **73** (8×9+1) | `3.04 s` | **10 s** | 240 | **241** (8×30+1) | `10.04 s` |
| **4 s** | 96 | **97** (8×12+1) | `4.04 s` | **11 s** | 264 | **265** (8×33+1) | `11.04 s` |
| **5 s** | 120 | **121** (8×15+1) | `5.04 s` | **12 s** | 288 | **289** (8×36+1) | `12.04 s` |
| **6 s** | 144 | **145** (8×18+1) | `6.04 s` | **13 s** | 312 | **313** (8×39+1) | `13.04 s` |
| **7 s** | 168 | **169** (8×21+1) | `7.04 s` | **14 s** | 336 | **337** (8×42+1) | `14.04 s` |
| **8 s** | 192 | **193** (8×24+1) | `8.04 s` | **15 s** | 360 | **361** (8×45+1) | `15.04 s` |

## 4. Official Prompting & Audio-Dialogue Guide

Write **one continuous present-tense English paragraph** (`~150–200` words, 4–8 sentences) describing the shot as a cinematographer sees and hears it unfold: `shot scale & framing → subject appearance & environment → 1–2 sequential physical actions → camera movement & lighting → continuous soundscape & dialogue`.

- **Core narrative rules**:
  - **Keep action density realistic**: Focus each 5–10 s clip on one primary subject, one coherent lighting setup, and 1–2 sequential actions. Cramming 4–5 distinct actions or handoff props into a single clip causes dropped props and motion smearing.
  - **Native multi-shot T2V**: LTX-2.5 supports 2–4 planned camera cuts inside a single prose paragraph using explicit transitions (`"Cut to a close-up of..."`, `"The camera cuts back to..."`) while keeping lighting and wardrobe continuous.
  - **Strict anti-patterns**: No comma-separated tag soup, no quality buzzwords (`8K`, `masterpiece`, `photorealistic`), no emphasis brackets `(word:1.3)`, no section headers (`Visual:`, `Audio:`), no abstract emotions without visible facial/body cues, and no non-visual/non-auditory senses (smell, taste, temperature).
- **I2V & FLF2V anchoring**:
  - **Single-frame I2V**: Begin with `"Use the provided start image as the first frame."` Then describe only motion, expression changes, camera movement, and sound—avoid contradicting or redundantly re-describing static start-frame objects.
  - **Start-end FLF2V**: Supply start and end frames with matching aspect ratios, and describe the smooth visual and acoustic bridge connecting the opening state to the closing frame.
- **Audio, dialogue & acoustic perspective**:
  - **Quoted dialogue & multilingual support**: Enclose spoken words in straight double quotes `"..."` written in their native script (`en, de, es, fr, ja, ko, zh, it, pt`), specifying language, accent, gender, and vocal timbre immediately outside the quotes. Keep spoken words to **~2–2.5 words per second** so speech finishes cleanly before the clip ends.
  - **Match acoustic perspective to the sound source**: Explicitly describe room acoustics and microphone distance (`dry close-mic voice`, `echoing cavernous reverb`, `tinny band-limited voice crackling through a handheld walkie-talkie speaker`). Never ask an on-camera person's direct voice to sound radio-filtered—attribute radio-filtered speech to the off-screen voice coming out of the radio speaker, and dry natural voice to the person speaking on screen.
  - **Silent or ambient-only clips**: Explicitly specify ambient sound (`only soft wind and footsteps, no dialogue, no background music`) so the audio stream does not hallucinate chatter or generic synth music.
- **Standard Dev negative prompt**: Keep concise and concrete—e.g., `blurry, out of focus, flickering, deformed face, disfigured hands, subtitles, text, watermark, robotic voice`.

```text
# Fast Distilled or Standard Dev T2V with distinct acoustic perspectives (~8 s, 1280x704)
A handheld medium close-up follows a weathered mountain rescue ranger standing beside a snow-dusted pine tree at dusk, holding a rugged black walkie-talkie near his shoulder while cool blue twilight and the amber glow of his headlamp illuminate his frosted beard. A burst of radio static crackles from the walkie-talkie speaker, and a tinny, band-limited female dispatcher voice calls out urgently through the radio: "Unit Four, storm front is closing in, confirm visibility." The ranger lifts the handset to his mouth, presses the side button with a crisp plastic click, and replies in a calm, dry, natural baritone voice with visible breath vapor: "Copy dispatch, trail ridge is clear, heading down now." The camera subtly pushes in as wind whistles through pine needles and snow crunches softly beneath his boots, with no background music.
```

## 5. VRAM Tiers, Troubleshooting & Payload Examples

- **16 GB VRAM (requires `≥32 GB` system RAM for offloading)**: Pair `ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors` (`20.03 GiB`) or `nvfp4` (`17.44 GiB`) + `gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors` (`14.32 GiB`) + `ltx-2.5-video-vae-conv-bf16.safetensors` (`1.35 GiB`, optional faster decode) under default DynamicVRAM offloading (`never` use `--highvram` or `--gpu-only`). Start with `512p` (`896×512`) or `704p` (`1280×704`) at `5–8 s`.
- **24 GB VRAM**: Runs `ltx25_distilled` or `ltx25` INT8 ConvRot + Gemma 4 12B INT8 ConvRot smoothly at `704p` up to `10–15 s` with default dynamic offloading and DiffVAE (`1.37 GiB`).
- **32–48 GB & 80 GB+ VRAM**: RTX 5090 (32 GB) accelerates `ltx-2.5-22b-distilled-transformer-nvfp4.safetensors` (`17.44 GiB`) natively on Blackwell FP4 Tensor Cores; 48 GB+ supports BF16 DiT (`39.13 GiB`) with offloading; 80 GB+ supports BF16 DiT + BF16 Gemma 4 12B (`24.46 GiB`).
- **Common troubleshooting**:
  - **Missing Spatial Upscaler on Fast mode**: `ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors` (`0.93 GiB`) must exist in `models/latent_upscale_models/` for Fast T2V and single-frame I2V (verify via `gen_get_options(model_type="ltx25_distilled")`).
  - **Harsh contrast or over-sharpening on Standard Dev (`ltx25`)**: Drop `cfg` from `3.0` to `2.5` while keeping `steps: 30` and `scheduler: "ltxv"`.
  - **Cut-off speech or muddled audio**: Shorten quoted dialogue to ≤2–2.5 words per second, remove conflicting sound cues, and avoid overcrowding the prompt with multiple simultaneous voices.

### Fast Distilled Single-Frame I2V (`ui_generate_set_params`)

```json
{
  "task": "video",
  "model_type": "ltx25_distilled",
  "mode": "i2v",
  "fast": true,
  "unet": "ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors",
  "clip": "gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors",
  "vae": "ltx-2.5-video-vae-bf16.safetensors",
  "audio_vae": "ltx-2.5-audio-vae-bf16.safetensors",
  "positive": "Use the provided start image as the first frame. The barista gently tilts the steel pitcher to pour steamed milk into the ceramic cup, forming a crisp rosetta pattern while wisps of steam curl upward under warm cafe pendant lights. The camera performs a slow push-in toward the cup rim. Soft espresso machine hum, gentle liquid pouring, and muffled coffee shop murmur fill the room, with no dialogue and no background music.",
  "width": 1280,
  "height": 704,
  "steps": 8,
  "cfg": 1.0,
  "sampler": "euler_ancestral",
  "scheduler": "ltx25_distilled",
  "seed": 42,
  "video": {
    "mode": "i2v",
    "ref_image": "barista_start.png",
    "duration_s": 5
  }
}
```

### Standard Dev 1-Stage T2V (`ui_generate_set_params`)

```json
{
  "task": "video",
  "model_type": "ltx25",
  "mode": "t2v",
  "fast": false,
  "unet": "ltx-2.5-22b-dev-transformer-comfy-int8-convrot.safetensors",
  "clip": "gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors",
  "vae": "ltx-2.5-video-vae-bf16.safetensors",
  "audio_vae": "ltx-2.5-audio-vae-bf16.safetensors",
  "positive": "A steady medium shot in a quiet rain-streaked Tokyo ramen shop at night shows a young chef lifting steaming noodles from a boiling pot with bamboo tongs and placing them neatly into a dark ceramic bowl. Warm tungsten counter light reflects off wet stainless steel as gentle steam rises across the lens. Boiling broth bubbles softly alongside rhythmic rain pattering on the glass storefront, and the chef smiles briefly and says in a warm, natural Japanese voice: \"お待たせしました。\"",
  "negative": "blurry, out of focus, flickering, deformed hands, subtitles, text, watermark, robotic voice",
  "width": 1280,
  "height": 704,
  "steps": 30,
  "cfg": 3.0,
  "sampler": "euler_ancestral",
  "scheduler": "ltxv",
  "seed": 1024,
  "video": {
    "mode": "t2v",
    "duration_s": 6
  }
}
```

## 6. Native ComfyUI (`8188`) Advanced Workflows

Run specialized LTX-2.5 extensions outside the Generate panel on native ComfyUI (`8188`) via `/prompt` or official templates:

- **DFR (Detailer Frame Replacement) & Temporal ×2 Upscaler**: Uses `ltx-2.5-22b-ic-lora-pixel-spatial-upscaler-x2-1.0` with regenerated high-res keyframes or the temporal ×2 latent upscaler (`24 → 48 fps`).
- **Dev 2-Stage with Rank-450 Distilled LoRA**: Pairs `ltx-2.5-22b-dev` Stage 1 with `ltx-2.5-22b-distilled-lora-450-bf16.safetensors` (`8.29 GiB`) for Stage 2 spatial refinement.
- **Audio-to-Video & Utility Nodes**: Audio-conditioned video via `LTXVAudioVAEEncode` + `LTXVReferenceAudio`, automatic clip-length prediction via `LTXVDurationPredictor` (`ltx-2.5-duration-head-bf16`), and prompt expansion via `TextGenerateLTX2Prompt` (`gemma4_e2b_it`).
- **IC-LoRA Control & In/Outpainting**: Official IC-LoRA editing packs (`Ingredients`, `In-Outpainting`, `Union Control`, `ID-LoRA`) target LTX-2.3 22B; see `comfyui-extended-models` when running LTX-2.3 editing templates on `8188`.
