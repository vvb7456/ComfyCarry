# ComfyCarry

[中文](README_ZH.md) | English · [Docs](https://www.erocraft.com/docs/comfycarry/) · [Cloud](https://www.erocraft.com/comfycarry)

Open-source ComfyUI cloud management and creation platform — ephemeral instances, persistent configs.

![Dashboard](images/dashboard.webp)

<p align="center">
  <img src="images/generate.webp" width="49%" alt="Generation Workspace" />
  <img src="images/models.webp" width="49%" alt="Model Manager" />
</p>
<p align="center">
  <img src="images/comfyui.webp" width="49%" alt="ComfyUI Control" />
  <img src="images/sync.webp" width="49%" alt="Cloud Sync" />
</p>

---

## Features

- **Generation Workspace**: Form-based image and video generation with seamless fallback to native ComfyUI. Supports SD 1.5, SDXL, Pony, Illustrious, NoobAI, Anima, FLUX 1/2, Chroma, Qwen Image, Z-Image, Krea 2, MiniMax H3 Image, plus Wan 2.2 and MiniMax H3 video; includes LoRA, Img2Img, mask inpainting, ControlNet, Hi-Res Fix, FaceDetailer, upscaling, prompt tooling, LLM expansion, and background runs.
- **Models & Plugins**: Local model indexing, Hugging Face official catalog, and CivitAI search backed by a persistent aria2 download queue with auto-classification; integrated ComfyUI-Manager for node management and ComfyUI version switching.
- **Cloud Sync**: Rule-based bidirectional Rclone sync for Google Drive, OneDrive, Dropbox, S3 / R2, SFTP, and WebDAV, paired with a Windows companion client for direct output pulling.
- **Remote Access**: Dual-mode public/custom Cloudflare Tunnel, JupyterLab, and SSH management.
- **Setup & Migration**: 10-step Setup Wizard and full JSON config export/import for instant instance recovery.

---

## Quick Start

Requirements: NVIDIA GPU with CUDA Compute Capability ≥ 7.5; local CUDA 13.0 containers require NVIDIA Driver R580+.

### Docker

```bash
docker run -d --name comfycarry --gpus all \
  -p 5000:5000 -p 8188:8188 -p 8888:8888 -p 2222:22 \
  -v "$(pwd)/workspace:/workspace" \
  erocraft/comfycarry:latest
```

- Use `erocraft/comfycarry:arm` for ARM64 / GB10. All tags are mirrored on `ghcr.io/vvb7456/comfycarry`.
- On boot, the image runs `bootstrap.sh` automatically; open `http://localhost:5000` to finish setup. If you override the entrypoint, run:
  ```bash
  wget -qO- https://raw.githubusercontent.com/vvb7456/ComfyCarry/main/bootstrap.sh | bash
  ```

### Windows (wslc)

Run directly on Windows 11 using built-in WSL Containers (`wslc`, requires WSL 3.0.5+) — no Docker Desktop needed. Download and double-click [`comfycarry-windows.bat`](comfycarry-windows.bat) to complete the interactive setup and launch:

- Supports mirror switching (NJU / GHCR / Docker Hub), separate bootstrap & runtime HTTP proxies, custom storage path and VM memory limit, port mapping, and local model/output folder mounts.
- CLI shortcuts: `comfycarry-windows.bat start | stop | restart | update | logs | config | menu`.

### Google Colab

[![Open In Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/vvb7456/ComfyCarry/blob/main/ComfyCarry.ipynb)

Open [`ComfyCarry.ipynb`](ComfyCarry.ipynb) on a GPU runtime to launch via form controls, or run in a code cell:

```bash
!curl -fsSL https://raw.githubusercontent.com/vvb7456/ComfyCarry/main/colab.sh | bash
```

Reuses Colab's native Python / PyTorch / CUDA, automatically prefers `/mnt/local-scratch/workspace` when mounted, and supports Google Drive persistence. Re-running reuses the existing setup; prepend `FORCE_UPDATE=true` before `bash` to force re-downloading the latest Release.

> For a managed hosted option, see [ComfyCarry Cloud](https://www.erocraft.com/comfycarry).

---

## Environment Variables

All optional. Values are applied at boot and pre-filled in the Setup Wizard:

| Variable | Description | Default |
|----------|-------------|---------|
| `DASHBOARD_PASSWORD` | Initial dashboard password | `comfy2025` |
| `CIVITAI_TOKEN` | CivitAI API Key | — |
| `PUBLIC_TUNNEL` | Set to `1` or `true` to enable public Tunnel | — |
| `CF_API_TOKEN` | Custom Cloudflare Tunnel API Token | — |
| `CF_DOMAIN` | Custom Cloudflare Tunnel root domain | — |
| `CF_SUBDOMAIN` | Custom Cloudflare Tunnel subdomain prefix | — |
| `SSH_PUBLIC_KEY` | SSH public key injected at boot | — |
| `WORKSPACE_DIR` | Workspace root directory | `/workspace` |
| `COMFYUI_DIR` | ComfyUI installation directory | `$WORKSPACE_DIR/ComfyUI` |
| `MANAGER_PORT` | Dashboard port | `5000` |
| `FORCE_UPDATE` | Set to `true` to force re-downloading on boot | `false` |

Colab also supports `DRIVE_MOUNT`, `DRIVE_DIR`, and `DEV_RELEASE`.

---

## Pre-built Images

Built on Ubuntu 24.04 + Python 3.13 + PyTorch 2.11.0 + CUDA 13.0 for `linux/amd64` and `linux/arm64`. Ships with latest stable ComfyUI, prebuilt SageAttention-2 wheels, Node.js, PM2, Rclone, Cloudflared, JupyterLab, and 21 custom nodes.

<details>
<summary>21 pre-installed custom nodes</summary>

`ComfyUI-Manager`, `comfyui_controlnet_aux`, `ComfyUI-Impact-Pack`, `ComfyUI-Impact-Subpack`, `ComfyUI-Easy-Use`, `ComfyUI-Crystools`, `ComfyUI_UltimateSDUpscale`, `comfyui-dynamicprompts`, `AuraSR-ComfyUI`, `was-node-suite-comfyui`, `ComfyUI-KJNodes`, `ComfyUI-WD14-Tagger`, `rgthree-comfy`, `ComfyUI-Inspire-Pack`, `ComfyUI-Custom-Scripts`, `ComfyUI-GGUF`, `ComfyUI_IPAdapter_plus`, `ComfyUI-VideoHelperSuite`, `ComfyUI_essentials`, `ComfyUI-RMBG`, `ComfyUI-SeedVR2_VideoUpscaler`

</details>

<details>
<summary>Image tags & build reference</summary>

| Tag | Description |
|-----|-------------|
| `latest` / `x86` | Latest x86_64 image |
| `arm` | Latest ARM64 / GB10 image |
| `v3.4.0-x86` / `v3.4.0-arm` | Python 3.13 / PyTorch 2.11.0 / CUDA 13.0 / Node.js 24 |
| `v3.2.1-x86` / `v3.2.1-arm` | Legacy Python 3.12 / PyTorch 2.9.1 |

- Image versions are maintained in [`docker/VERSION`](docker/VERSION); pushing changes to `main` or running `bash docker/build.sh` triggers multi-arch CI builds.
- Prebuilt wheels: [Python 3.13 / CUDA 13.0](https://github.com/vvb7456/ComfyCarry/releases/tag/wheels-py313-torch2.11.0-cu130) · [Python 3.12 / CUDA 13.0](https://github.com/vvb7456/ComfyCarry/releases/tag/wheels-v1); build locally with `bash docker/build-attention-wheels.sh`.

</details>

---

## Stack & Operations

- **Backend**: Flask + SQLite WAL + PM2
- **Frontend**: Vue 3 + TypeScript + Pinia + Vite + vue-i18n

| PM2 Process | Service | Port |
|-------------|---------|------|
| `dashboard` | Web UI & API (with Sync Worker) | `5000` |
| `comfy` | ComfyUI | `8188` |
| `jupyter` | JupyterLab | `8888` |
| `cf-tunnel` | Cloudflared | — |

```bash
pm2 ls
pm2 logs dashboard
pm2 logs comfy
pm2 restart comfy
```

---

## License

Licensed under [AGPL-3.0](LICENSE). Contact the maintainers for commercial licensing.
