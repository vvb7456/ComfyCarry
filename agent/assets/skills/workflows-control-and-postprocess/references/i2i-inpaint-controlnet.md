# Image-to-Image, Inpainting, Reference Editing & ControlNet

Configure `i2i`, `VAEEncodeForInpaint` masked editing, multi-reference `ref` wiring, `cnBranch` ControlNet and `model_patches` whitelists, image/video preprocessors, and the Agent execution loop.

## 1. Edit & Control Mode Routing

Match the input mode to both the editing goal and active `model_type` capabilities:

- **`i2i` + `inpaint` + `controlnet`**: `sd15`, `sdxl`, `pony`, `illustrious`, `noobai`, `noobai_vpred`, `anima`, `zimage`, `zimage_turbo`, and `flux1` (`flux1` switches to `flux1_kontext` on `mode="ref"`).
- **`i2i` + `inpaint` without `controlnet`**: `krea2`, `krea2_turbo` (also `ref` ≤2 images), `flux1_schnell`, `flux1_kontext` (also `ref` ≤1 image), and `chroma`.
- **`ref` + `controlnet`**: `qwen_image21` supports `t2i` and `ref` (`≤16` RGBA images) with `lora`, `controlnet`, `hires`, `face`, and `upscale`; perform single- or multi-image edits via `ref`.
- **`ref` + `lora` / `upscale`**: `flux2klein4b`, `flux2klein4b_distilled`, `flux2klein9b`, `flux2klein9b_distilled`, and `flux2dev` (`t2i`, `ref` ≤4), plus `minimax_h3_image` (`t2i`, `ref` ≤16).
- **Video spatial control**: `minimax_h3` (`t2v`, `i2v`) and `minimax_h3_ref` (`ref` ≤12 items) support video `controlnet`; `ltx25`, `ltx25_distilled`, `wan22_i2v`, `wan22_t2v`, and `wan22_5b` support `t2v` / `i2v` with `lora` only.

## 2. Image-to-Image & Panel Inpainting

- **`i2i` topology**: `LoadImage → ImageScale(width, height) → VAEEncode → KSampler(denoise=i2i.denoise)`, inserting `RepeatLatentBatch` when `batch_size > 1`.
- **`inpaint` topology**: Uniformly runs `LoadImage → ImageScale(width, height)` + `LoadImageMask(channel="red") → VAEEncodeForInpaint(pixels, vae, mask, grow_mask_by) → KSampler(denoise=i2i.denoise)`.
- **Mask format & fallback**: Masks are PNGs under `{ComfyUI}/input/` (e.g. `input/inpaint/mask_*.png`) read on the `"red"` channel: white (`R=255`) repaints, black (`R=0`) preserves. Submitting `mode="inpaint"` without a mask warns and falls back to whole-image `i2i`.
- **`grow_mask_by` & local prompting**: Default `grow_mask_by` is **`6 px`** (`4–8 px` sweet spot; UI `0–64`, backend `0–128`). Describe **only** the target content inside the masked region rather than repeating unchanged background details.

| Denoise Band | Recommended `denoise` | Editing Effect | Notes |
| :--- | :---: | :--- | :--- |
| Micro-polish | `0.25–0.40` | Texture cleanup, subtle lighting or skin refinement | Preserves layout; subtle on rectified-flow models (`flux1*`, `zimage*`, `krea2*`). |
| Style / material shift | `0.45–0.65` | Palette, lighting, or medium transfer keeping composition | Balanced zone; panel default `denoise` is **`0.70`**. |
| Structural redraw | `0.70–0.85` | Sketch-to-image or major outfit/scene replacement | Pair with ControlNet to anchor structure; UI `i2i` slider soft-caps at **`0.90`**. |
| Masked object swap | `0.75–1.00` | Full object addition, erasure, or replacement in `inpaint` | UI `inpaint` slider reaches **`1.00`** for complete masked replacement. |

## 3. Multi-Reference Editing Across Architectures

Image `refs` caps (`1`, `2`, `4`, `16`) are Generate panel backend validation limits (native ComfyUI `8188` graphs can wire additional slots where supported), while `minimax_h3_ref` (`≤12` total) matches both panel validation and upstream `MiniMaxH3ReferenceToVideo` ports:

| Architecture | Panel Max `refs` | Native Conditioning & Latent Nodes | Key Runtime Contracts |
| :--- | :---: | :--- | :--- |
| `flux1_kontext` | `1` image | `LoadImage → FluxKontextImageScale → VAEEncode → ReferenceLatent → FluxGuidance` | Attaches `ReferenceLatent` to positive conditioning only with internal `guidance=2.5`. |
| `krea2_turbo` | `2` images | `TextEncodeQwenImageEditPlus` → `FluxKontextMultiReferenceLatentMethod` + `ModelSamplingFlux` | `ref` locks to `krea2_turbo`, sets `index_timestep_zero` and shifts `1.15/0.5`, and auto-prepends `krea2_style_reference.safetensors` (`0.43 GiB`, `models/loras/`, strength `1.0`) in the Generate panel UI (pass explicitly in `loras` on raw `POST /api/generate/submit`). |
| `flux2klein4b*`, `flux2klein9b*`, `flux2dev` | `4` images | `LoadImage → ImageScaleToTotalPixels → VAEEncode → ReferenceLatent` | Scales each ref to `1.0` MP (`16 px` step, `lanczos`); `flux2klein*` attaches `ReferenceLatent` to positive and negative conditioning, whereas `flux2dev` attaches to positive only before `FluxGuidance`. |
| `qwen_image21` | `16` images | `JoinImageWithAlpha → ImageScale / ImageScaleToTotalPixels → TextEncodeQwenImage21` | Ref 1 center-crops to canvas size, refs 2..N scale to `1.0` MP (`32 px` step); outputs positive, negative, and reference latent (`32 px` canvas grid) while preserving RGBA alpha. |
| `minimax_h3_image` | `16` images | `LoadImage → MiniMaxH3ImageConditioning` + `ConditioningZeroOut` | Outputs positive conditioning and latent directly; locks `batch_size = 1` on a `32 px` grid (`64–6272 px`). |
| `minimax_h3_ref` | `12` total (`≤9` img, `≤3` vid, `≤3` aud) | `LoadImage` / `LoadVideo → GetVideoComponents` / `LoadAudio` → `MiniMaxH3ReferenceToVideo` | Uses `ref_image_size="match"`, drops audio tracks embedded inside reference videos, and requires at least `1` image or video reference (audio-only lists are rejected). |

## 4. ControlNet vs Model-Patch Branches & Whitelist

Panel spatial control splits strictly into two directories and loader chains:

1. **Conditioning ControlNets (`{ComfyUI}/models/controlnet/`)** — `sd15`, `sdxl`, `ilnoob`, `flux`:
   - `ControlNetLoader → ControlNetApplyAdvanced` modifying positive and negative **conditioning**.
   - On `sd15` and `sdxl`, union weights (detected via header or `union`/`promax` filename) auto-insert `SetUnionControlNetType`: `pose` → `"openpose"`, `canny`/`lineart` → `"canny/lineart/anime_lineart/mlsd"`, `depth` → `"depth"`, `tile` → `"tile"`.
   - On `flux` (FLUX.1 Dev), `ControlNetApplyAdvanced` also takes the active `vae` for latent-space conditioning.
2. **DiT Model Patches (`{ComfyUI}/models/model_patches/`)** — `anima`, `zimage`, `zimage_turbo`, `qwen_image21`, `minimax_h3`:
   - `ModelPatchLoader` patches the **MODEL** stream directly while keeping text conditioning intact:
     - `zimage`, `zimage_turbo`, `qwen_image21` → `ZImageFunControlnet` (`vae` required; `zimage` Base and `zimage_turbo` patches cannot be mixed).
     - `anima` → `AnimaLLLiteApply` (`type == "canny"` auto-inserts `ImageInvert` after `LoadImage` to match Anima LLLite polarity).
     - `minimax_h3`, `minimax_h3_ref` → `VHS_LoadVideo(force_rate=24, frame_load_cap=length) → MiniMaxH3FunControlNetApply` (`vae` required; requires a control video `.mp4`/`.webm`/`.mov` because `VHS_LoadVideo` rejects static images; satisfies `minimax_h3` `i2v` visual input even without `start_image`).

### Panel `cnBranch` Whitelist Matrix

| `cnBranch` | `model_type` Keys | Supported Slots | Directory & Apply Node | Whitelist Filenames & Sizes |
| :--- | :--- | :--- | :--- | :--- |
| `sd15` | `sd15` | `pose, canny, depth, lineart, tile` | `models/controlnet/` (`ControlNetApplyAdvanced`) | `pose`: `control_v11p_sd15_openpose_fp16.safetensors` (`0.67 GiB`); `canny`: `control_v11p_sd15_canny_fp16.safetensors` (`0.67 GiB`); `depth`: `control_v11f1p_sd15_depth_fp16.safetensors` (`0.67 GiB`); `lineart`: `control_v11p_sd15_lineart_fp16.safetensors` (`0.67 GiB`); `tile`: `control_v11f1e_sd15_tile_fp16.safetensors` (`0.67 GiB`) |
| `sdxl` | `sdxl`, `pony` | `pose, canny, depth, lineart, tile` | `models/controlnet/` (`SetUnionControlNetType` → `ControlNetApplyAdvanced`) | All slots: `diffusion_pytorch_model_promax.safetensors` (`2.34 GiB`) |
| `ilnoob` | `illustrious`, `noobai`, `noobai_vpred` | `pose, canny, depth, lineart, tile` | `models/controlnet/` (`ControlNetApplyAdvanced`) | Defaults: `pose`: `openpose_s6000.safetensors` (`2.33 GiB`); `canny`: `illustriousXLv1.1_canny_fp16.safetensors` (`2.33 GiB`); `depth`: `illustriousXLv1.1_depth_midas_fp16.safetensors` (`2.33 GiB`, compatible with `DepthAnythingV2Preprocessor` output); `lineart`: `noob-sdxl-controlnet-lineart_anime-fp16.safetensors` (`2.33 GiB`); `tile`: `noob-sdxl-controlnet-tile-fp16.safetensors` (`2.33 GiB`). Whitelist NoobAI options: `noob-openpose.safetensors` (`2.33 GiB`), `noob-sdxl-controlnet-canny-fp16.safetensors` (`2.33 GiB`), `noob-sdxl-controlnet-depth_midas-fp16.safetensors` (`2.33 GiB`) |
| `flux` | `flux1` | `pose, canny, depth, lineart, tile` | `models/controlnet/` (`ControlNetApplyAdvanced` + `vae`) | `pose/canny/depth`: `FLUX.1-dev-ControlNet-Union-Pro-2.0-fp8.safetensors` (`1.99 GiB`); `lineart`: `mistoline_flux.dev_v1.safetensors` (`2.60 GiB`); `tile`: `jasper-flux-dev-upscaler.safetensors` (`3.34 GiB`) |
| `anima` | `anima` | `canny, depth, lineart` | `models/model_patches/` (`AnimaLLLiteApply`, `canny` auto-`ImageInvert`) | `canny/lineart`: `anima-lllite-any-test-like-v2.safetensors` (`0.02 GiB`); `depth`: `anima-lllite-depth-1.safetensors` (`0.01 GiB`) |
| `zimage` | `zimage` | `pose, canny, depth, tile` | `models/model_patches/` (`ZImageFunControlnet` + `vae`) | `pose/canny/depth`: `Z-Image-Fun-Controlnet-Union-2.1-lite.safetensors` (`1.88 GiB`); `tile`: `Z-Image-Fun-Controlnet-Tile-2.1-lite.safetensors` (`1.88 GiB`) |
| `zimage_turbo` | `zimage_turbo` | `pose, canny, depth, tile` | `models/model_patches/` (`ZImageFunControlnet` + `vae`) | `pose/canny/depth`: `Z-Image-Turbo-Fun-Controlnet-Union-2.1-lite-2602-8steps.safetensors` (`1.88 GiB`); `tile`: `Z-Image-Turbo-Fun-Controlnet-Tile-2.1-lite-2601-8steps.safetensors` (`1.88 GiB`) |
| `qwen_image21` | `qwen_image21` | `pose, canny, depth, lineart` | `models/model_patches/` (`ZImageFunControlnet` + `vae`) | Default: `qwen_image_2.1_fun_controlnet_union_int8_convrot.safetensors` (`3.52 GiB`); BF16 option: `qwen_image_2.1_fun_controlnet_union_bf16.safetensors` (`7.03 GiB`) |
| `minimax_h3` | `minimax_h3`, `minimax_h3_ref` | `pose, canny, depth, lineart` | `models/model_patches/` (`VHS_LoadVideo` + `MiniMaxH3FunControlNetApply` + `vae`) | All video slots: `minimax_h3_fun_controlnet_union_2.0_pruned_int8_convrot.safetensors` (`4.22 GiB`) |

- **Out-of-panel native ComfyUI (`8188`) whitelist weights**: Keep `sd3.5_large_controlnet_canny.safetensors` (`8.06 GiB`), `sd3.5_large_controlnet_depth.safetensors` (`8.06 GiB`), `sd3.5_large_controlnet_blur.safetensors` (`8.06 GiB`), `Qwen-Image-2512-Fun-Controlnet-Union-2602.safetensors` (`3.27 GiB`), `Qwen-Image-InstantX-ControlNet-Inpainting.safetensors` (`3.94 GiB`), and `Qwen-Image-InstantX-ControlNet-Union.safetensors` (`3.29 GiB`) in `models/controlnet/`, plus `anima-lllite-inpainting-v2.safetensors` (`0.06 GiB`, `models/model_patches/`), `uso-flux1-projector-v1.safetensors` (`0.02 GiB`, `models/model_patches/`), and `flux1-redux-dev.safetensors` (`0.12 GiB`, `models/style_models/`), strictly for native ComfyUI (`8188`) workflows.
- **Strength & step-window tuning**: `strength` spans `0.10–2.00` in UI (`0.0–2.0` backend), `start` and `end` span `0.00–1.00`. Most branches default to `strength=1.0, start=0.0, end=1.0`; `flux1` uses tuned defaults (`pose`: `0.9/0.65`, `canny`: `0.7/0.8`, `depth`: `0.8/0.8`, `lineart`: `0.65/1.0`, `tile`: `0.6/1.0`). Lowering `end` to `0.70–0.85` releases late denoising steps so skin and surface textures avoid plastic rigidity. Multiple enabled slots chain sequentially.

## 5. Preprocessors & Four-Step Execution Loop

Run `gen_preprocess_image` (`POST /api/generate/preprocess`) for `pose`, `canny`, `depth`, and `lineart`. **`tile` has no preprocessor**—assign the raw source image directly to `control_nets.tile.image`.

| Slot Type | Preprocessor Node & Output Subfolder | Parameters & Defaults | Whitelist Weights under `{ComfyUI}/custom_nodes/comfyui_controlnet_aux/ckpts/` |
| :--- | :--- | :--- | :--- |
| `pose` | `DWPreprocessor` → `openpose/preprocess_pose_<uid>` | `resolution=1024`, `detect_body=true`, `detect_hand=true`, `detect_face=true` | `yzd-v/DWPose/yolox_l.onnx` (`0.20 GiB`) + `hr16/DWPose-TorchScript-BatchSize5/dw-ll_ucoco_384_bs5.torchscript.pt` (`0.13 GiB`) |
| `canny` | `CannyEdgePreprocessor` → `canny/preprocess_canny_<uid>` | `resolution=1024`, `low_threshold=100`, `high_threshold=200` (`0–255`) | None (algorithmic operator, zero weight files) |
| `depth` | `DepthAnythingV2Preprocessor` → `depth/preprocess_depth_<uid>` | `resolution=1024` (`depth_anything_v2_vitl.pth`; compatible with `ilnoob` `*_depth_midas_*`) | `depth-anything/Depth-Anything-V2-Large/depth_anything_v2_vitl.pth` (`1.25 GiB`) |
| `lineart` (standard) | `LineArtPreprocessor` → `lineart/preprocess_lineart_<uid>` | `resolution=1024`, `lineart_anime=false` (`coarse="disable"`) | `lllyasviel/Annotators/sk_model.pth` (`0.02 GiB`) + `lllyasviel/Annotators/sk_model2.pth` (`0.02 GiB`) |
| `lineart` (anime) | `AnimeLineArtPreprocessor` → `lineart/preprocess_lineart_<uid>` | `resolution=1024`, `lineart_anime=true` (auto-selected on `ilnoob`) | `lllyasviel/Annotators/netG.pth` (`0.20 GiB`) |

- **Video preprocessing pipeline**: Passing `.mp4`, `.webm`, or `.mov` to `gen_preprocess_image` runs `LoadVideo → GetVideoComponents → <Preprocessor> → CreateVideo → SaveVideo` at the source video's native frame rate, writing `.mp4` into `{ComfyUI}/input/<subfolder>/` ready for `minimax_h3*` `control_nets.<type>.image`.

### Four-Step Agent Execution Loop

1. **Stage input media**: Copy an `output`, `temp`, or `attachment` image, video, or audio file into `{ComfyUI}/input/` via `gen_media(action="copy_to_input")`, or inspect existing files via `gen_media` `list` on `source="input"`.
2. **Preprocess control map**: Call `gen_preprocess_image` with `input_name` and `type` (`pose`, `canny`, `depth`, or `lineart`), then capture `output_filename`. Skip this step for `tile`, `i2i`, and `ref`.
3. **Patch canvas state**: Call `ui_generate_set_params` with `i2i`, `refs`, or `control_nets` (`ui_generate_set_params` updates the live canvas without queuing a run):
```json
{
  "model_type": "sdxl",
  "i2i": { "enabled": true, "mode": "i2i", "image": "source.png", "denoise": 0.5 },
  "control_nets": {
    "pose": {
      "enabled": true,
      "model": "diffusion_pytorch_model_promax.safetensors",
      "image": "openpose/preprocess_pose_a1b2c3.png",
      "strength": 0.85,
      "start": 0.0,
      "end": 0.75
    }
  }
}
```
4. **Submit**: Call `ui_generate_submit` (`mode: "normal" | "live" | "background"`, optional `wait_seconds: 0–60`) to validate and queue execution.
