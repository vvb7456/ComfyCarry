# Extended Image Architectures & GGUF Canvas Workflows

Configure out-of-panel image architectures and `ComfyUI-GGUF` loader workflows on native ComfyUI (`8188`).

## 1. Stable Diffusion 3.5

All-in-one MMDiT checkpoint bundling CLIP-L, CLIP-G, T5-XXL, and a 16-channel VAE.

- **Official whitelist weights**:
  - Main checkpoint: `models/checkpoints/sd3.5_large_fp8_scaled.safetensors` (`13.91 GiB`)
  - ControlNets: `models/controlnet/sd3.5_large_controlnet_canny.safetensors` (`8.06 GiB`), `models/controlnet/sd3.5_large_controlnet_depth.safetensors` (`8.06 GiB`), `models/controlnet/sd3.5_large_controlnet_blur.safetensors` (`8.06 GiB`)
- **Official templates**: `sd3.5_simple_example.json`, `sd3.5_large_canny_controlnet_example.json`, `sd3.5_large_depth.json`, `sd3.5_large_blur.json`.
- **Node topology & defaults**: `CheckpointLoaderSimple` → `EmptySD3LatentImage` (1024×1024, 16-channel latent) → `CLIPTextEncode` with `ConditioningZeroOut` when the negative prompt is blank; `20–32` steps, CFG `4.0–4.5`, `euler` sampler, `sgm_uniform` or `simple` scheduler.

## 2. HiDream Family: HiDream-I1, HiDream-E1 & HiDream-O1

### HiDream-I1 (Text-to-Image) & HiDream-E1 (Instruction Edit)

Split DiT architecture requiring four Text Encoders mounted simultaneously through **`QuadrupleCLIPLoader`**.

- **Official whitelist main weights (`models/diffusion_models/`)**:
  - Text-to-image: `hidream_i1_full_fp8.safetensors` (`15.93 GiB`, `50` steps `uni_pc`), `hidream_i1_dev_fp8.safetensors` (`15.93 GiB`, `28` steps), `hidream_i1_fast_fp8.safetensors` (`15.93 GiB`, `16` steps)
  - Instruction image edit: `hidream_e1_full_bf16.safetensors` (`31.86 GiB`), `hidream_e1_1_bf16.safetensors` (`31.86 GiB`)
- **Required four-Text-Encoder stack (`models/text_encoders/`) & VAE (`models/vae/`)**:
  - `clip_l_hidream.safetensors` (`0.23 GiB`) + `clip_g_hidream.safetensors` (`1.29 GiB`) + `t5xxl_fp8_e4m3fn_scaled.safetensors` (`4.80 GiB`; or `t5xxl_fp16.safetensors`, `9.12 GiB`) + `llama_3.1_8b_instruct_fp8_scaled.safetensors` (`8.46 GiB`)
  - VAE: `ae.safetensors` (`0.31 GiB`)
- **Node topology & templates**: `UNETLoader` + `QuadrupleCLIPLoader` + `VAELoader` (`ae.safetensors`) + `ModelSamplingSD3` with `shift=3.0`; HiDream-E1 adds `DualCFGGuider` (`cfg1=3.0`, `cfg2=1.5`). Templates: `hidream_i1_full.json`, `hidream_i1_dev.json`, `hidream_i1_fast.json`, `hidream_e1_full.json`, `hidream_e1_1.json`.

### HiDream-O1 (Unified Multi-Reference Checkpoint)

- **Official whitelist weights**: `models/checkpoints/hidream_o1_image_bf16.safetensors` (`15.24 GiB`), `models/checkpoints/hidream_o1_image_dev_fp8_scaled.safetensors` (`7.51 GiB`), and `models/text_encoders/gemma4_e4b_it_fp8_scaled.safetensors` (`8.44 GiB`, `TextGenerateV2` Prompt Enhancer LLM referenced by official `image_hidream_o1*.json` templates—install it so static template validation passes, or bypass the prompt-enhancer subgraph; `hidream_o1_image_*.safetensors` already bundles HiDream-O1's diffusion Text Encoder and VAE).
- **Node topology & templates**: `CheckpointLoaderSimple` → `ModelNoiseScale` (`8.0` or `7.6`) → `HiDreamO1ReferenceImages` → `SamplerCustom`. Templates: `image_hidream_o1.json`, `image_hidream_o1_dev.json`.

## 3. Legacy Qwen-Image Family: Base, 2512, Edit & Layered

- **Component pairing (`Qwen2.5-VL-7B`)**: Pair `models/text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors` (`8.74 GiB`) or `qwen_2.5_vl_7b.safetensors` (`15.45 GiB`) with 16-channel RGB `models/vae/qwen_image_vae.safetensors` (`0.24 GiB`), or `qwen_image_layered_vae.safetensors` (`0.24 GiB`) for Layered—never cross-load with panel `qwen_image21` Qwen3-VL / 4-channel RGBA assets.
- **Official templates**:
  - Text-to-image: `image_qwen_image.json`, **`image_qwen_Image_2512.json`**—note uppercase `I` in `Image`
  - Image editing: `image_qwen_image_edit.json`, `image_qwen_image_edit_2509.json`, `image_qwen_image_edit_2511.json`
  - Layered generation: `image_qwen_image_layered.json`
- **Official whitelist main weights (`models/diffusion_models/`) & external gap**:
  - Text-to-image: `qwen_image_fp8_e4m3fn.safetensors` (`19.03 GiB`), `qwen_image_2512_fp8_e4m3fn.safetensors` (`19.03 GiB`), `qwen_image_2512_bf16.safetensors` (`38.05 GiB`, native 1328×1328 / 1664×928)
  - Image editing: `qwen_image_edit_fp8_e4m3fn.safetensors` (`19.03 GiB`), `qwen_image_edit_2509_fp8_e4m3fn.safetensors` (`19.03 GiB`), `qwen_image_edit_2511_bf16.safetensors` (`38.05 GiB`). External gap: `qwen_image_edit_2511_int8.safetensors` is absent from the official whitelist and requires an external URL download.
  - Layered: `qwen_image_layered_bf16.safetensors` (`38.05 GiB`), `qwen_image_layered_control_bf16.safetensors` (`38.05 GiB`) with `models/vae/qwen_image_layered_vae.safetensors` (`0.24 GiB`)
- **Official whitelist ControlNets (`models/controlnet/`) & LoRAs (`models/loras/`)**:
  - ControlNets: `Qwen-Image-2512-Fun-Controlnet-Union-2602.safetensors` (`3.27 GiB`), `Qwen-Image-InstantX-ControlNet-Union.safetensors` (`3.29 GiB`), `Qwen-Image-InstantX-ControlNet-Inpainting.safetensors` (`3.94 GiB`)
  - Acceleration LoRAs: `Qwen-Image-Lightning-4steps-V1.0.safetensors` (`1.58 GiB`), `Qwen-Image-Lightning-8steps-V1.0.safetensors` (`1.58 GiB`), `Qwen-Image-2512-Lightning-4steps-V1.0-fp32.safetensors` (`1.58 GiB`), `Wuli-Qwen-Image-2512-Turbo-LoRA-2steps-V1.0-bf16.safetensors` (`2.20 GiB`), `Qwen-Image-Edit-Lightning-4steps-V1.0-bf16.safetensors` (`0.79 GiB`), `Qwen-Image-Edit-2509-Lightning-4steps-V1.0-bf16.safetensors` (`0.79 GiB`), `Qwen-Image-Edit-2509-Lightning-8steps-V1.0-bf16.safetensors` (`0.79 GiB`), `Qwen-Image-Edit-2511-Lightning-4steps-V1.0-bf16.safetensors` (`0.79 GiB`)
  - Task & style LoRAs: `Qwen-Edit-2509-Multiple-angles.safetensors` (`0.22 GiB`), `Qwen-Image-Edit-2509-Relight.safetensors` (`0.22 GiB`), `Qwen-Image-Edit-2509-Fusion.safetensors` (`0.22 GiB`), `Qwen-Image-Edit-2509-Light-Migration.safetensors` (`0.22 GiB`), `Qwen-Image-Edit-2509-Anything2RealAlpha.safetensors` (`0.57 GiB`), `qwen-image-edit-2511-multiple-angles-lora.safetensors` (`0.27 GiB`), `QWEN_EDIT_ACTION_V1.safetensors` (`0.27 GiB`), `SYSTMS_INFL8_LoRA_Qwen_Image_Edit_2511.safetensors` (`0.27 GiB`), `qwen-360-diffusion-2512-int8-bf16-v2.safetensors` (`0.70 GiB`), `qwen_image_union_diffsynth_lora.safetensors` (`0.88 GiB`), `gummycandy_qwen.safetensors` (`0.55 GiB`), `illustration-1.0-qwen-image.safetensors` (`0.72 GiB`)

## 4. Lumina-Image 2.0, OmniGen2 & Other Extended Image Models

| Architecture | Official Whitelist Main Weights | Companion Text Encoders & VAE | Key Traits & Official Templates |
| :--- | :--- | :--- | :--- |
| Lumina-Image 2.0 / NetaYume | `models/checkpoints/NetaYumev35_pretrained_all_in_one.safetensors` (`9.89 GiB`) | Single-file checkpoint bundling Gemma-2 Text Encoder and `ae` VAE | Anime/illustration Lumina-Image 2.0 checkpoint via `CheckpointLoaderSimple`; `image_netayume_lumina_t2i.json`. |
| OmniGen2 | `models/diffusion_models/omnigen2_fp16.safetensors` (`7.39 GiB`) | Text Encoder: `models/text_encoders/qwen_2.5_vl_fp16.safetensors` (`6.99 GiB`); VAE: `models/vae/ae.safetensors` (`0.31 GiB`) | Unified multimodal T2I and subject-preserving instruction editing; `image_omnigen2_t2i.json`, `image_omnigen2_image_edit.json`. |
| Mage-Flow | `models/diffusion_models/mage_flow_int8_convrot.safetensors` (`3.87 GiB`), `mage_flow_turbo_int8_convrot.safetensors` (`3.87 GiB`) | Text Encoder: `qwen3vl_4b_bf16.safetensors` (`8.27 GiB`) or `qwen3vl_4b_fp8_scaled.safetensors` (`4.88 GiB`); VAE: `mage_flow_vae_bf16.safetensors` (`0.32 GiB`) | Compact INT8 ConvRot T2I and edit flow-matching model; `image_mage_flow_t2i_int8.json`, `image_mage_flow_edit_int8.json`. |
| ERNIE Image | `models/diffusion_models/ernie-image.safetensors` (`14.96 GiB`), `ernie-image-turbo.safetensors` (`14.96 GiB`) | Text Encoder: `ministral-3-3b.safetensors` (`7.19 GiB`) + optional `ernie-image-prompt-enhancer.safetensors` (`6.41 GiB`) | Bilingual CN/EN DiT and distilled Turbo variant; `image_ernie_image.json`, `image_ernie_image_turbo.json`. |
| LongCat Image | `models/diffusion_models/longcat_image_bf16.safetensors` (`11.68 GiB`), `longcat_image_edit_bf16.safetensors` (`11.68 GiB`) | Text Encoder: `qwen_2.5_vl_7b_fp8_scaled.safetensors` (`8.74 GiB`) or `qwen_2.5_vl_7b.safetensors` (`15.45 GiB`) | Bilingual T2I and instruction image editing; `image_longcat_text_to_image.json`, `image_longcat_image_edit.json`. |
| NewBie-Image | `models/diffusion_models/NewBie-Image-Exp0.1-bf16.safetensors` (`6.49 GiB`) | Dual Text Encoder: `gemma_3_4b_it_bf16.safetensors` (`7.23 GiB`) + `jina_clip_v2_bf16.safetensors` (`1.04 GiB`) | Compact anime/illustration DiT; `image_newbieimage_exp0_1-t2i.json`. |
| Ovis Image | `models/diffusion_models/ovis_image_bf16.safetensors` (`13.73 GiB`) | Text Encoder: `models/text_encoders/ovis_2.5.safetensors` (`4.79 GiB`) | Multimodal visual-embedding aligned T2I; `image_ovis_text_to_image.json`. |
| Microsoft Lens | `models/diffusion_models/lens_bf16.safetensors` (`7.64 GiB`), `lens_turbo_bf16.safetensors` (`7.64 GiB`) | Text Encoder: `gpt_oss_20b_nvfp4.safetensors` (`12.33 GiB`); VAE: `flux2-vae.safetensors` (`0.31 GiB`) | Reasoning-heavy T2I with GPT-OSS-20B Text Encoder and FLUX.2 VAE; `image_lens_t2i.json`, `image_lens_turbo_t2i.json`. |
| NVIDIA PixelDiT & PiD | `models/diffusion_models/pixeldit_1300m_1024px_bf16.safetensors` (`2.43 GiB`), `pid_flux1_1024_to_4096_4step_bf16.safetensors` (`2.54 GiB`) | PixelDiT Text Encoder: `gemma_2_2b_it_elm_bf16.safetensors` (`4.87 GiB`) or `gemma_2_2b_it_elm_fp8_scaled.safetensors` (`2.44 GiB`) | Pixel-space VAE-free 1024 px diffusion (`image_pixeldit_t2i.json`); PiD upscales FLUX.1 1K images to 4096 px in 4 steps. |
| Kandinsky 5 Lite Image | `models/diffusion_models/kandinsky5lite_t2i.safetensors` (`11.22 GiB`) | Qwen2.5-VL + CLIP Text Encoders | 6B text-to-image DiT; `image_kandinsky5_t2i.json`. |
| FireRed-Image-Edit | `models/diffusion_models/FireRed-Image-Edit-1.1-transformer.safetensors` (`38.05 GiB`) + `models/loras/FireRed-Image-Edit-1.0-Lightning-8steps-v1.0.safetensors` (`0.79 GiB`) | Multimodal instruction edit Text Encoder & VAE | General instruction image editing with 8-step Lightning LoRA; `image_firered_image_edit1_1.json`. |

- **External non-whitelist `Ideogram 4`**: `image_ideogram4_t2i.json` uses structured JSON schema prompts with bounding boxes and `#HEX` color palettes; none of its weights (`ideogram4_fp8_scaled.safetensors`, etc.) are in the official whitelist, so download them externally with explicit `target_path`.
- **Auxiliary canvas vision weights in whitelist**: `models/diffusion_models/lotus-depth-d-v1-1.safetensors` (`1.62 GiB`) for diffusion depth estimation and `models/diffusion_models/rt_detr_v4-x-hgnet_fp16.safetensors` (`0.12 GiB`) for RT-DETR v4 object detection.

## 5. GGUF Workflows on Native ComfyUI (`8188`)

- **Directory contract**: Official whitelist entries contain zero `.gguf` files. By default, `ComfyUI-GGUF` scans `models/diffusion_models/` (and `models/unet/`) for `UnetLoaderGGUF` and `models/text_encoders/` (and `models/clip/`) for GGUF CLIP loaders; save direct URL `.gguf` downloads there, and if CivitAI header probing placed a `.gguf` file into `models/unet_gguf/` or `models/clip_gguf/`, move/symlink it or map `extra_model_paths.yaml` (verify via `GET /models/unet_gguf` and `GET /models/clip_gguf`).
- **Pre-installed `ComfyUI-GGUF` node wiring**:
  - Replace `UNETLoader` with **`UnetLoaderGGUF`** reading from `models/diffusion_models/` (or `models/unet/`).
  - Replace standard CLIP loaders with **`CLIPLoaderGGUF`**, **`DualCLIPLoaderGGUF`**, **`TripleCLIPLoaderGGUF`**, or **`QuadrupleCLIPLoaderGGUF`** reading `.gguf` Text Encoders from `models/text_encoders/` (or `models/clip/`)—multi-CLIP GGUF loaders can mix `.gguf` and `.safetensors` Text Encoders across slots while preserving the architecture `type`.
  - Keep standard `.safetensors` `VAELoader` and `LoraLoader` / `LoraLoaderModelOnly` downstream. For GGUF tier selection (`Q8_0` through `Q4_K_S`), GPU Tensor Core rules, and VRAM sizing, use `model-selection-and-vram`.
