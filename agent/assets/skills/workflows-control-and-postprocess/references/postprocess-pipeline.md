# Serial Post-Processing Pipeline & Terminal Output

Configure the fixed Hires Fix → FaceDetailer → Upscale execution chain, parameter defaults, detector/upscaler weights, `qwen_image21` 4-channel RGBA preservation, and terminal `Image Save` + `PreviewImage` output.

## 1. Serial Execution Order & Architecture Support

After primary latent sampling and `VAEDecode`, enabled image post-processing modules always execute in a strict serial sequence:

`Primary Sample → VAEDecode → 1. Hires Fix → 2. FaceDetailer → 3. Upscale (AuraSR v2 or SeedVR2) → Image Save + PreviewImage`

- **Why the sequence is fixed**:
  1. **Hires Fix first**: Re-encodes the decoded image via `VAEEncode`, scales the latent grid, and runs a second diffusion pass with the main model to expand global structure and detail.
  2. **FaceDetailer second**: Detects and inpaints cropped faces on the Hires pixel image before super-resolution so final upscaler micro-texture is never blurred by local crop resampling or subsequent VAE roundtrips.
  3. **Upscale last**: Prompt-free visual super-resolution (**AuraSR v2** or single-step diffusion **SeedVR2**) adds high-frequency texture and global edge coherence right before saving (final size = base × `hires.scale` × `upscale.factor`).
- **Architecture support tiers**:
  - **All three stages (`hires` + `face_detailer` + `upscale`)**: `sd15`, `sdxl`, `pony`, `illustrious`, `noobai`, `noobai_vpred`, `anima`, `qwen_image21`, `krea2`, `krea2_turbo`, `zimage`, `zimage_turbo`, `flux1`, `flux1_schnell`, `flux1_kontext`, and `chroma`.
  - **`upscale` stage only**: `flux2klein4b`, `flux2klein4b_distilled`, `flux2klein9b`, `flux2klein9b_distilled`, `flux2dev`, and `minimax_h3_image`.
  - **Video output (`CreateVideo → SaveVideo` MP4/H.264)**: `wan22_i2v`, `wan22_t2v`, `wan22_5b`, `minimax_h3`, `minimax_h3_ref`, `ltx25`, and `ltx25_distilled`.

## 2. Stage 1: Hires Fix

- **Node topology by family**:
  - Checkpoint UNet families (`sd15`, `sdxl`, `pony`, `illustrious`, `noobai*`): `VAEEncode → LatentUpscaleBy → KSampler → VAEDecode`, snapping dimensions to an `8 px` grid and reusing main model + ControlNet conditioning.
  - Split DiT architectures (`anima`, `krea2*`, `zimage*`, `flux1*`, `chroma`, `qwen_image21`): `VAEEncode → LatentUpscale → KSampler / SamplerCustomAdvanced → VAEDecode`, snapping pixel size to the architecture's `8` / `16` / `32 px` canvas step and scaling latent dimensions by `width * 8 // stride` (`qwen_image21` uses `stride = 16`). On `qwen_image21` and `krea2_turbo` `ref` runs, reference conditioning and Flux shift parameters are re-evaluated at the Hires target resolution.
- **Key `hires` parameters**:
  - `scale`: `1.0–2.0` (`0.05` step), default **`1.5`** (`1.0` performs same-resolution second-pass refinement without latent scaling).
  - `upscale_method`: **`bislerp`** (default), `bicubic`, `bilinear`, `area`, `nearest-exact`.
  - `denoise`: `0.10–1.00`, default **`0.40`** (sweet spot `0.40–0.55`; `< 0.30` adds minimal detail, while `> 0.65` risks composition drift or duplicate limbs).
  - `steps`, `cfg`, `sampler`, `scheduler`: inherit the active architecture's primary sampling defaults unless overridden; `seed` defaults to `-1` (random) or accepts a fixed non-negative integer.

## 3. Stage 2: FaceDetailer

- **Node topology & ControlNet isolation**: Runs `UltralyticsDetectorProvider(model_name="bbox/<file>")` + optional `SAMLoader("sam_vit_b_01ec64.pth", device_mode="AUTO")` → `FaceDetailer`. FaceDetailer **always receives the unpatched base model and unmodified base conditioning** without whole-image ControlNet patches or conditioning, preventing full-canvas pose/edge ControlNets from warping cropped faces.
- **Turbo sigma handling & SAM fallback**: On `qwen_image21` fast runs (`qwen_image21_turbo` scheduler), custom sigmas route through `ManualSigmas → SplitSigmasDenoise → ComfyCarrySigmaScheduler` into `FaceDetailer.scheduler_func_opt` (`steps=8, denoise=1.0, scheduler="simple"`) to avoid double sigma truncation. If `use_sam: true` is requested while `sam_vit_b_01ec64.pth` is absent on disk, execution automatically degrades to YOLO bounding-box masks without failing.
- **Usage heuristic**: Enable on wide shots, full-body poses, and multi-character scenes where faces occupy few pixels; keep disabled on tight close-up portraits to avoid skin-texture seams.

| `face_detailer` Field | Range / Options | Default | Tuning Guidance |
| :--- | :--- | :---: | :--- |
| `detection_model` | `{ComfyUI}/models/ultralytics/bbox/*.pt` | `face_yolov8m.pt` (`0.05 GiB`) | Required detector weight; basename is resolved under `bbox/`. |
| `use_sam` | `true` / `false` (`{ComfyUI}/models/sams/sam_vit_b_01ec64.pth`) | `false` (`0.35 GiB` when installed) | Refines tighter face contours around hair/occlusions when seams appear. |
| `denoise` | `0.10–1.00` | `0.35` | Keep within `0.35–0.45` so expression and identity match the surrounding head. |
| `prompt` | String (`""` inherits main positive prompt) | `""` | Override only when injecting specific eye/expression detail on the face pass. |
| `guide_size` / `crop_factor` | `256–2048` (`64` step) / `1.0–4.0` | `768` / `1.8` | Internal `max_size` auto-scales to `max(1024, guide_size)`. |
| `bbox_threshold` / `feather` | `0.10–0.90` / `0–100` | `0.50` / `5` | Raise `bbox_threshold` to `0.60+` if background patterns trigger false detections. |

## 4. Stage 3: Super-Resolution Upscale (AuraSR v2 vs SeedVR2)

Generate panel `upscale` supports two engines—**`aurasr`** (default) and **`seedvr2`**—sharing `upscale.factor` (`1.5–4.0` in UI at `0.5` steps, `1.0–4.0` backend, default **`2.0`**).

| Engine & Node Chain | Required Files & Sizes | Key `upscale` Parameters & Defaults | Characteristics & VRAM Notes |
| :--- | :--- | :--- | :--- |
| **`aurasr`** (AuraSR v2 GigaGAN): `AuraSR.AuraSRUpscaler` → `ImageScale` when `factor < 4.0` | `{ComfyUI}/models/Aura-SR/model.safetensors` (`2.30 GiB`) + `config.json` (`222 B`) — **both required** | `mode`: `"4x_overlapped_checkboard"` (default), `"4x_overlapped_constant"`, `"4x"`; `tile`: `8` (`1–32`); `downscale`: `"lanczos"` (default), `"bicubic"`, `"bilinear"`, `"area"`, `"nearest-exact"` | Fast forward pass at fixed 4× with `reapply_transparency=true`, then resampled to `factor`; lower `tile` if VRAM is tight. |
| **`seedvr2`** (1-step diffusion): `SeedVR2LoadDiTModel` + `SeedVR2LoadVAEModel` → `SeedVR2VideoUpscaler` | Mandatory shared VAE in `{ComfyUI}/models/SEEDVR2/`: **`ema_vae_fp16.safetensors`** (`0.47 GiB`), plus DiT weight: `seedvr2_ema_3b_fp8_e4m3fn.safetensors` (`3.16 GiB`, default) or `seedvr2_ema_7b_sharp_fp8_e4m3fn_mixed_block35_fp16.safetensors` (`7.88 GiB`) | `svr_model`: `"seedvr2_ema_3b_fp8_e4m3fn.safetensors"` (default; pass full filename); `svr_color_correction`: `"lab"` (default), `"wavelet"`, `"wavelet_adaptive"`, `"hsv"`, `"adain"`, `"none"`; `svr_input_noise`: `0.0`; `svr_latent_noise`: `0.0`; `svr_tiled_vae`: `false` | Targets even short-edge pixel size `short_edge * factor` rounded to a multiple of `2`. Enable **`svr_tiled_vae: true`** on `≤24 GB` GPUs for 4× or 2K+ outputs to prevent VAE OOM; manual `seedvr2_ema_3b_fp16.safetensors` and `seedvr2_ema_7b_fp8_e4m3fn_mixed_block35_fp16.safetensors` in `models/SEEDVR2/` are also accepted. |

- **Out-of-panel ESRGAN boundary**: `RealESRGAN_x4plus.safetensors` (`0.06 GiB`) and `4x-UltraSharp.safetensors` (`0.06 GiB`) in `{ComfyUI}/models/upscale_models/` are for native ComfyUI (`8188`) `UpscaleModelLoader → ImageUpscaleWithModel` graphs only and are not selectable in the Generate panel `upscale` module.

## 5. Qwen Image 2.1 RGBA Preservation & Terminal Image Save

- **End-to-end 4-channel RGBA pipeline (`qwen_image21`)**:
  - **Reference inputs (`ref`)**: Every loaded reference passes through `JoinImageWithAlpha` so native transparency enters `TextEncodeQwenImage21`.
  - **Hires Fix**: Resamples directly inside 4-channel RGBA latent space (`stride = 16`) without splitting channels.
  - **FaceDetailer & Upscale**: Because `FaceDetailer`, AuraSR v2, and SeedVR2 operate on 3-channel RGB tensors, the builder wraps each active stage with `SplitImageWithAlpha` (sending RGB port `0` into the processor) followed by `JoinImageWithAlpha` to re-attach the alpha channel without dark border halos.
  - **Format-aware export**: `png`, `webp`, and `tiff` write 4-channel RGBA directly; `jpeg`, `bmp`, and `gif` automatically insert `SplitImageWithAlpha` before saving to flatten RGB cleanly without image-save errors.
- **Terminal `Image Save` + `PreviewImage` behavior**:
  - Every Generate panel image workflow terminates with WAS Node Suite's **`Image Save`** node followed by **`PreviewImage`** for live WebSocket thumbnails—distinct from built-in ComfyUI `SaveImage`.
  - Default prefix `[time(%Y-%m-%d)]/ComfyCarry_[time(%H%M%S)]` splits subfolder and filename automatically, writing `dpi=300`, `quality=100`, `optimize_image="true"`, and `embed_workflow="true"` across `png` (default), `jpeg`, `webp`, `tiff`, and `bmp` (`gif` also accepted by backend).
  - Single-image runs (`batch_size == 1`) set `overwrite_mode="prefix_as_filename"` without a `_01` suffix; multi-image batches (`batch_size > 1`) append zero-padded `_01`, `_02` numbering. Read embedded generation metadata from images or videos (PNG/WebP chunks and video container tags via `ffprobe`) with `gen_media(action="read_metadata")`.
