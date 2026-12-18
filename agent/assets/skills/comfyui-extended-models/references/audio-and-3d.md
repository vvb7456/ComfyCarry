# Audio, Stem Separation & 3D Asset Generation

Configure out-of-panel music generation, audio stem separation, 3D mesh reconstruction, and 3D Gaussian Splatting workflows on native ComfyUI (`8188`).

## 1. ACE-Step 1.5 & ACE-Step 1.5 XL (48 kHz Music Generation)

Native `comfy-core` end-to-end music architecture generating **48 kHz stereo** vocal and instrumental tracks without third-party custom nodes.

### Official Whitelist Weights & External Gap

- **Split diffusion models (`models/diffusion_models/`)**:
  - `acestep_v1.5_turbo.safetensors` (`4.46 GiB`)
  - `acestep_v1.5_xl_base_bf16.safetensors` (`9.29 GiB`)
  - `acestep_v1.5_xl_sft_bf16.safetensors` (`9.29 GiB`)
  - `acestep_v1.5_xl_turbo_bf16.safetensors` (`9.29 GiB`)
- **Text Encoders (`models/text_encoders/`)**:
  - `qwen_0.6b_ace15.safetensors` (`1.11 GiB`)
  - `qwen_1.7b_ace15.safetensors` (`3.45 GiB`)
  - `qwen_4b_ace15.safetensors` (`7.80 GiB`)
- **48 kHz audio VAE (`models/vae/`)**:
  - `ace_1.5_vae.safetensors` (`0.31 GiB`)
- **External gap**: All-in-one `ace_step_1.5_turbo_aio.safetensors` (used by `audio_ace_step_1_5_checkpoint.json`) is absent from the official whitelist. Default to the Split templates below so every required weight downloads directly from the whitelist.

### Official Templates & Node Topology

- **Split templates (recommended)**: `audio_ace_step_1_5_split.json`, `audio_ace_step_1_5_split_4b.json`, `audio_ace_step1_5_xl_base.json`, `audio_ace_step1_5_xl_sft.json`, `audio_ace_step1_5_xl_turbo.json`.
- **AIO template (external checkpoint)**: `audio_ace_step_1_5_checkpoint.json`.
- **Node chain & standalone ports**:
  1. **Loaders**: `UNETLoader` + **`DualCLIPLoader` with `type="ace"`** pairing `qwen_0.6b_ace15.safetensors` with either `qwen_1.7b_ace15.safetensors` or `qwen_4b_ace15.safetensors` + `VAELoader` (`ace_1.5_vae.safetensors`).
  2. **Conditioning (`TextEncodeAceStepAudio1.5`, 15 required inputs)**: Wire `clip` from `DualCLIPLoader` (`type="ace"`) and never pack `[genre: pop, 120bpm]` into a single prompt string:
     - `tags`: comma-separated English descriptors for genre, instruments, mood, and vocals, such as `pop, synthwave, energetic, female vocals`
     - `lyrics`: structured lyrics using `[verse]`, `[chorus]`, `[bridge]`, `[outro]` section markers, or `[instrumental]` / empty for instrumentals
     - Musical metadata ports: `seed`, `bpm`, `duration`, `timesignature`, `language`, `keyscale`
     - Audio-code & LLM sampling ports: `generate_audio_codes`, `cfg_scale`, `temperature` (default `0.85`), `top_p` (`0.9`), `top_k` (`0`), and `min_p` (`0.0`)
  3. **Latent, sampling & 48 kHz decode**:
     - `EmptyAceStep1.5LatentAudio` matched to `duration`
     - `ModelSamplingAuraFlow` with `shift=3` + `ConditioningZeroOut` for negative conditioning + `KSampler`:
       - ACE-Step 1.5 Turbo / ACE-Step 1.5 XL Turbo: `8` steps, `cfg=1.0`
       - ACE-Step 1.5 XL Base: `50` steps, `cfg=6.0`
       - ACE-Step 1.5 XL SFT: `50` steps, `cfg=7.0`
     - `VAEDecodeAudio` (**48 kHz stereo** waveform) → `SaveAudioAdvanced`

## 2. Stable Audio 3, Stable Audio Open 1.0, MiniMax Music 3 & MelBandRoFormer

- **Stable Audio 3 Medium (native `comfy-core`)**:
  - Official templates: `audio_stable_audio_3_medium.json`, `audio_stable_audio_3_medium_base.json`.
  - Whitelist vs gap: The official whitelist includes Text Encoders `models/text_encoders/t5gemma_b_b_ul2.safetensors` (`1.11 GiB`) and `models/text_encoders/t5-base.safetensors` (`0.83 GiB`), while the main Stable Audio 3 checkpoint requires an external Hugging Face download into `models/checkpoints/`.
- **Stable Audio Open 1.0 (native `comfy-core`)**:
  - Official template: `audio_stable_audio_example.json`.
  - Topology & gap: Pairs external checkpoint `stable-audio-open-1.0.safetensors` (`models/checkpoints/`) via `CheckpointLoaderSimple` with whitelist `models/text_encoders/t5-base.safetensors` (`0.83 GiB`) via `CLIPLoader` (`type="stable_audio"`), followed by `CLIPTextEncode` + `EmptyLatentAudio` (`seconds`, `batch_size`) → `KSampler` → `VAEDecodeAudio` → `SaveAudio` / `SaveAudioMP3`.
- **MiniMax Music 3**:
  - Zero weights appear in the official whitelist; download all required weights externally before running on native ComfyUI (`8188`).
- **MelBandRoFormer (Vocal & Accompaniment Stem Separation)**:
  - **Whitelist weight**: `models/diffusion_models/MelBandRoformer_fp16.safetensors` (`0.43 GiB`) is included in the official whitelist.
  - **External custom node requirement**: Requires third-party plugin **`ComfyUI-MelBandRoFormer`** (`kijai/ComfyUI-MelBandRoFormer`), which exposes `MelBandRoFormerModelLoader` and `MelBandRoFormerSampler`. Because this plugin is **not** pre-installed in Docker images or default runtime plugins, install it via ComfyUI-Manager or `git clone` under `custom_nodes/` and restart ComfyUI before loading the plugin workflow (or `audio_melbandroformer_audio_separation.json` when present).

## 3. 3D Mesh & Gaussian Splatting Pipelines

All three single-image-to-3D pipelines run on native `comfy-core` nodes without third-party custom node packs:

| Pipeline | Official Template | Output Asset Format | Official Whitelist Weights | External Download Gaps |
| :--- | :--- | :--- | :--- | :--- |
| Hunyuan3D 2.1 | `3d_hunyuan3d-v2.1.json` | Untextured 3D geometry mesh (`.glb` / `.obj`) | None | Checkpoint weight, e.g. `models/checkpoints/hunyuan_3d_v2.1.safetensors` |
| TripoSplat | `3d_triposplat_image_to_gaussian_splat.json` | 3D Gaussian Splatting point cloud (`.ply` / `.spz` / `.ksplat`) | `models/diffusion_models/triposplat_fp16.safetensors` (`0.69 GiB`), `models/vae/triposplat_vae_decoder_fp16.safetensors` (`0.54 GiB`), `models/vae/flux2-vae.safetensors` (`0.31 GiB`) | `dino_v3_vit_h.safetensors` → `models/clip_vision/`; `birefnet.safetensors` → `models/background_removal/` |
| TRELLIS.2 / Pixal3D | `3d_pixal3d_trellis2_image_to_model.json` | 3D mesh with baked PBR textures | None | Diffusion backbone & structure/shape/texture VAEs; `dino_v3_vit_h.safetensors` → `models/clip_vision/`; `moge_2_vitl_normal_fp16.safetensors` → `models/geometry_estimation/`; `birefnet.safetensors` → `models/background_removal/` |

### 3D Node Topologies & Guardrails

- **Hunyuan3D 2.1**: `ImageOnlyCheckpointLoader` → `EmptyLatentHunyuan3Dv2` → `ModelSamplingAuraFlow` → `SaveGLB`; native template reconstructs 3D geometry without texture baking.
- **TripoSplat**: Combines BiRefNet foreground segmentation and DINOv3 vision encoding with `triposplat_fp16.safetensors`, `triposplat_vae_decoder_fp16.safetensors`, and `flux2-vae.safetensors` to emit real-time renderable 3DGS splats.
- **TRELLIS.2 / Pixal3D**: Multi-stage native chain chaining `EmptyTrellis2LatentStructure`, `Trellis2Conditioning`, `Trellis2ShapeStage`, `Trellis2TextureStage`, `Trellis2UpsampleStage`, `VaeDecodeStructureTrellis2`, `VaeDecodeShapeTrellis`, and `VaeDecodeTextureTrellis` with BiRefNet cutout and MoGe-2 camera/normal estimation.
- **Input isolation & VRAM tiers**: Always supply a clean, foreground-isolated subject image (BiRefNet cutout, alpha-masked PNG, or uniform background) to prevent background artifacts in meshes or splats. `8–12 GB` VRAM handles ACE-Step 1.5 Turbo, MelBandRoFormer, and TripoSplat; `16 GB+` VRAM is recommended for ACE-Step 1.5 XL with `qwen_4b_ace15.safetensors`, Hunyuan3D 2.1, and TRELLIS.2.
