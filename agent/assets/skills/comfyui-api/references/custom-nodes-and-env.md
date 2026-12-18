# Pre-Installed Custom Nodes & Docker vs Colab Runtime

Pre-configured ComfyCarry custom node packs, Docker vs Google Colab runtime baselines, `SageAttention-2` availability rules, and PyTorch-safe dependency troubleshooting.

## 1. Pre-Configured Custom Node Inventory

- **Provisioning flow**: Official Docker images pre-clone third-party GitHub packs into `/opt/ComfyUI/custom_nodes/` at build time and copy them into `$COMFYUI_DIR/custom_nodes/` on first deploy. Google Colab sets `"plugins_preinstalled": false` in `/opt/.comfycarry-prebuilt` and clones enabled packs during setup wizard deployment.
- **Built-in bridge pack**: `comfycarry_ws_broadcast` ships inside the ComfyCarry bundle and is copied into `$COMFYUI_DIR/custom_nodes/comfycarry_ws_broadcast/` during deploy and application updates.
- **Enable / disable convention**: Required packs stay active across deployments. Optional default packs deselected in the setup wizard or disabled later are renamed to `<DirName>.disabled`, causing ComfyUI to skip them on startup.

### Required Custom Node Packs

| Directory Name | Key Nodes & Functional Role | Storage & Runtime Notes |
| :--- | :--- | :--- |
| `ComfyUI-Manager` | Plugin registry lookup, CNR package install/update/uninstall, missing node resolution | Exposes `/customnode/*` and `/manager/queue/*` on port `8188`; blocks raw Git URL installs by default when ComfyUI listens on `0.0.0.0`. |
| `comfycarry_ws_broadcast` | WebSocket broadcast patch + `ComfyCarrySigmaScheduler` | Replicates directed WebSocket execution events and binary previews to all connected clients; `ComfyCarrySigmaScheduler` converts `SIGMAS` to `SCHEDULER_FUNC` for `FaceDetailer` on Qwen Image 2.1 Turbo. |
| `comfyui_controlnet_aux` | ControlNet preprocessors (`DWPreprocessor`, `CannyEdgePreprocessor`, `DepthAnythingV2Preprocessor`, `LineArtPreprocessor`, `AnimeLineArtPreprocessor`) | Preprocessor weights live under `$COMFYUI_DIR/custom_nodes/comfyui_controlnet_aux/ckpts/` (`Canny` needs no external weights). |
| `ComfyUI-Impact-Pack` | `FaceDetailer`, `SAMLoader`, regional segmentation and detailing nodes | Loads SAM weights from `$COMFYUI_DIR/models/sams/`. |
| `ComfyUI-Impact-Subpack` | `UltralyticsDetectorProvider` for YOLO face/person/hand detection | Loads detector weights from `$COMFYUI_DIR/models/ultralytics/bbox/` and `segm/`. |
| `AuraSR-ComfyUI` | `AuraSR.AuraSRUpscaler` (4× GigaGAN AuraSR v2 image upscaler) | Loads weights from `$COMFYUI_DIR/models/Aura-SR/`—preserve uppercase letters on Linux. |
| `was-node-suite-comfyui` | `Image Save` plus image, mask, and text utility nodes | `Image Save` serves as the Generate panel's terminal image output node for multi-format and DPI support. |
| `ComfyUI-WD14-Tagger` | `WD14Tagger\|pysssss` Danbooru tag interrogation | Stores ONNX tagger weights under `$COMFYUI_DIR/custom_nodes/ComfyUI-WD14-Tagger/models/`. |
| `ComfyUI-VideoHelperSuite` | `VHS_LoadVideo`, `VHS_VideoCombine`, and frame batch utilities | Used by panel video ControlNet pipelines to load control video frame sequences. |
| `ComfyUI-SeedVR2_VideoUpscaler` | `SeedVR2LoadDiTModel`, `SeedVR2LoadVAEModel`, `SeedVR2VideoUpscaler` | Reads `$COMFYUI_DIR/models/SEEDVR2/` (requires `ema_vae_fp16.safetensors` alongside DiT weights); runs single-step diffusion upscaling without frame rate interpolation. |

### Optional Default Custom Node Packs

| Directory Name | Primary Capabilities & Runtime Notes |
| :--- | :--- |
| `ComfyUI-Easy-Use` | High-level integrated workflow wrapper and convenience nodes. |
| `ComfyUI-Crystools` | Hardware telemetry overlay (GPU temperature, VRAM, CPU, RAM) and execution profiling. |
| `ComfyUI_UltimateSDUpscale` | Tiled diffusion upscaling and seam-blending nodes (cloned with `--recursive` submodules). |
| `comfyui-dynamicprompts` | Dynamic prompt combinatorics and wildcard expansion nodes. |
| `ComfyUI-KJNodes` | Tensor, mask, latent, conditioning, and batch manipulation helper nodes. |
| `rgthree-comfy` | Context routing, fast muter/bypasser groups, power LoRA loader, and workflow organization helpers. |
| `ComfyUI-Inspire-Pack` | Regional prompting, conditioning blending, and sampler schedule helpers. |
| `ComfyUI-Custom-Scripts` | Frontend canvas productivity enhancements (autocomplete, snapping, math expressions). |
| `ComfyUI-GGUF` | `UnetLoaderGGUF` and `CLIPLoaderGGUF` for `.gguf` quantized weights on native ComfyUI (`8188`); upstream defaults scan `models/diffusion_models/` and `models/text_encoders/`, whereas ComfyCarry CivitAI downloads route `.gguf` to `models/unet_gguf/` and `models/clip_gguf/`—save URL downloads to `models/diffusion_models/` and `models/text_encoders/` or verify via `GET /models/unet_gguf` and `GET /models/clip_gguf`. |
| `ComfyUI_IPAdapter_plus` | IP-Adapter reference conditioning and style/composition transfer nodes for SD 1.5 and SDXL. |
| `ComfyUI_essentials` | Core image resize, crop, color, channel, and tensor utility nodes. |
| `ComfyUI-RMBG` | BiRefNet and RMBG foreground/background matting nodes; on `aarch64` Docker builds `decord` is swapped to `decord2==3.4.0` while preserving `import decord`. |

## 2. Docker vs Google Colab Runtime Matrix

Inspect `/opt/.comfycarry-prebuilt` or `$COMFYCARRY_RUNTIME` (`colab` on Colab) before running package installations or compiling CUDA extensions.

| Dimension | Official Docker Image | Google Colab Runtime |
| :--- | :--- | :--- |
| **Runtime Detection** | `/opt/.comfycarry-prebuilt` contains image `version`, `python: "3.13"`, `torch`, `cuda_toolkit`, and `sa2_archs` | `COMFYCARRY_RUNTIME=colab` and `/opt/.comfycarry-prebuilt` has `"runtime": "colab"`, `"plugins_preinstalled": false` |
| **OS, CUDA & PyTorch Stack** | Fixed Ubuntu 24.04 + CUDA `13.0` (`cuda-minimal-build-13-0`), Python `3.13` (`/usr/bin/python3.13`, symlinked at `/usr/local/bin/python3`), `torch==2.11.0+cu130`, `torchvision==0.26.0`, `torchaudio==2.11.0` | Reuses Colab host Python, CUDA toolkit, and preinstalled PyTorch + `triton`; enforces GPU compute capability `>= 7.5` (`sm_75+`) |
| **Workspace & Storage Paths** | `$WORKSPACE_ROOT` = `/workspace`; `$COMFYUI_DIR` = `/workspace/ComfyUI` | `$WORKSPACE_ROOT` = `/mnt/local-scratch/workspace` (symlinked at `/content/workspace`) when writable scratch exists, else `/content`; when `DRIVE_MOUNT=true` and `/content/drive/MyDrive` exists, `models`, `output`, `input`, `user/default/workflows`, and `wildcards` symlink to `/content/drive/MyDrive/ComfyCarry/...` |
| **PyTorch Constraint File** | Build-time `/tmp/torch-constraints.txt` is cleaned at image build end and `PIP_CONSTRAINT` is unset at runtime — generate a constraint file before manual `pip install` | Writes exact host `torch`, `torchvision`, `torchaudio`, and `triton` versions to `$WORKSPACE_DIR/.comfycarry-constraints.txt` and exports `PIP_CONSTRAINT` and `UV_CONSTRAINT` |
| **Pre-Installed Vision & ML Packages** | Precompiles `sam2` from source (`sm_80;8.6;8.9;9.0;10.0;12.0`) and installs `opencv-python-headless`, `onnxruntime-gpu`, `segment-anything`, `insightface`, `gguf`, `diffusers`, `open-clip-torch` | `sam2` is **not** pre-installed; installs `torchao>=0.17.0`, `dynamicprompts>=0.34.0`, `insightface`, `nvidia-ml-py`, `uuid7`; host Python often retains coexisting `opencv-python` + `opencv-python-headless` or `onnxruntime` + `onnxruntime-gpu` |
| **Custom Node Pre-Bundling** | Third-party GitHub packs pre-cloned in `/opt/ComfyUI/custom_nodes/` (`git+` lines stripped from pre-bundled `requirements.txt`) | Cloned from GitHub into `$COMFYUI_DIR/custom_nodes/` during setup wizard deployment |
| **`SageAttention-2` (`sm_80+`)** | Prebuilt wheels in `/opt/wheels/sa2/` (`x86_64`: `sm80`, `sm86`, `sm89`, `sm90`, `sm100`, `sm120`; `aarch64`: `sm120`) installed automatically on `sm_80+` GPUs during deploy | Not pre-installed; compiled from `SageAttention-2` (`v2.2.0`) source during deploy only when `attention="sage"` or `--use-sage-attention` is requested on `sm_80+` GPUs |

- **`SageAttention-2` live runtime check**: Enabling `attention: "sage"` (`--use-sage-attention`) validates both CUDA compute capability `>= 8.0` and a live `import sageattention` check in `$COMFYCARRY_PYTHON`. Turing GPUs (`sm_75`, such as T4 or RTX 2080 Ti) or Colab instances without `sageattention` installed reject `--use-sage-attention` with HTTP `400` (`sa2_gpu_unsupported`, `sa2_not_installed`, or `sa2_import_failed`).

## 3. Dependency Protection, Conflict Fixes & Safe Debugging

### Installing Custom Nodes & Protecting PyTorch

- **Prefer ComfyRegistry via `sys_plugins`**: Call `sys_plugins(action="search", q="...")` and `sys_plugins(action="install", plugin_id="...")` first. Because ComfyUI runs with `--listen 0.0.0.0`, ComfyUI-Manager's default security policy blocks arbitrary Git URL installs over HTTP; only clone manually into `$COMFYUI_DIR/custom_nodes/` in Bash mode when a pack is absent from the Registry.
- **PyTorch-safe `pip install` pattern (Docker and Colab)**: Installs requirements without overwriting `torch`, `torchvision`, `torchaudio`, or `triton`:
  ```bash
  CONSTRAINT_FILE="${PIP_CONSTRAINT:-/tmp/comfycarry-torch-constraints.txt}"
  if [ ! -s "$CONSTRAINT_FILE" ]; then
    "$COMFYCARRY_PYTHON" -m pip freeze | grep -E '^(torch|torchvision|torchaudio|triton)==' > "$CONSTRAINT_FILE"
  fi
  "$COMFYCARRY_PYTHON" -m pip install --no-cache-dir --constraint "$CONSTRAINT_FILE" \
    -r "$COMFYUI_DIR/custom_nodes/<NodeDir>/requirements.txt"
  ```
- **Compiling `sam2` or CUDA extensions against the active PyTorch**: Always pass `--no-build-isolation` (and `--constraint "$CONSTRAINT_FILE"` or `--no-deps`) so `pip` compiles against the preinstalled `torch` and CUDA headers (`CUDA_INC_PATH` in Docker) rather than downloading an incompatible PyTorch wheel into an isolated build environment:
  ```bash
  "$COMFYCARRY_PYTHON" -m pip install --no-build-isolation --no-deps \
    "git+https://github.com/facebookresearch/sam2.git"
  ```

### Fixing `cv2` / `opencv` and `onnxruntime` Collisions

- **Symptoms**: `ImportError: No module named 'cv2'`, `libGL` / Qt GUI errors on import, or ONNX nodes (`ComfyUI-WD14-Tagger`, `insightface`, `comfyui_controlnet_aux`) running slowly on CPU because `onnxruntime` overwrote `onnxruntime-gpu` namespace files.
- **Inspect and repair**:
  ```bash
  "$COMFYCARRY_PYTHON" -m pip list | grep -iE 'opencv|onnxruntime'
  "$COMFYCARRY_PYTHON" -m pip uninstall -y opencv-python opencv-contrib-python opencv-contrib-python-headless onnxruntime
  "$COMFYCARRY_PYTHON" -m pip install --no-cache-dir --no-deps --force-reinstall opencv-python-headless onnxruntime-gpu
  ```

### Isolating Broken Custom Nodes & Safe ComfyUI Restart

1. **Read startup errors**: Call `sys_logs(service="comfy")` (backing file `$WORKSPACE_ROOT/comfy.log`) and check for `Cannot import` or `(IMPORT FAILED)` entries near the custom node load summary.
2. **Disable offending packs**: Call `sys_plugins(action="disable", plugin_id="...")` or rename `$COMFYUI_DIR/custom_nodes/<BadNode>` to `$COMFYUI_DIR/custom_nodes/<BadNode>.disabled` in Bash mode.
3. **Restart and verify via `sys_comfy_control(action="restart")`**: Trigger a clean validated restart (preserving `--log $WORKSPACE_ROOT/comfy.log`; never use raw `pm2 restart comfy` or touch `dashboard`), then re-check `sys_logs(service="comfy")` to confirm all remaining nodes loaded cleanly.
