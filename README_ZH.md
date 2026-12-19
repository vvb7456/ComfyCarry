# ComfyCarry

[English](README.md) | 中文 · [文档](https://www.erocraft.com/docs/comfycarry/) · [云端工作站](https://www.erocraft.com/comfycarry)

开源 ComfyUI 云端管理与创作平台 —— 用完即毁的实例，永不丢失的配置。

![Dashboard](images/dashboard.webp)

<p align="center">
  <img src="images/generate.webp" width="49%" alt="内容生成" />
  <img src="images/models.webp" width="49%" alt="模型管理" />
</p>
<p align="center">
  <img src="images/comfyui.webp" width="49%" alt="ComfyUI 管理" />
  <img src="images/sync.webp" width="49%" alt="云同步" />
</p>

---

## 功能

- **内容生成**：表单化图像与视频生成，可随时切换原版 ComfyUI。覆盖 SD 1.5、SDXL、Pony、Illustrious、NoobAI、Anima、FLUX 1/2、Chroma、Qwen Image、Z-Image、Krea 2、MiniMax H3 Image 图像架构，以及 Wan 2.2 与 MiniMax H3 视频架构；内置 LoRA、图生图、遮罩局部重绘、ControlNet、二次采样、面部修复、高清放大、提示词工具、AI 扩写与后台连续运行。
- **模型与插件**：本地模型索引、Hugging Face 官方目录与 CivitAI 检索，配合 aria2 持久化下载队列与自动归类；集成 ComfyUI-Manager 管理插件安装、更新、启停与 ComfyUI 版本切换。
- **云同步**：基于 Rclone 的双向规则同步，支持 Google Drive、OneDrive、Dropbox、S3 / R2、SFTP 与 WebDAV，配套 Windows 客户端直连拉取产物。
- **远程访问**：Cloudflare Tunnel 公共与自定义域名双模式、JupyterLab 与 SSH 服务管理。
- **部署与迁移**：10 步 Setup Wizard 初始化与全量 JSON 配置导入导出，重开实例秒级恢复。

---

## 快速开始

环境要求：NVIDIA GPU 算力 ≥ 7.5，本地运行 CUDA 13.0 镜像需 R580+ 驱动。

### Docker

```bash
docker run -d --name comfycarry --gpus all \
  -p 5000:5000 -p 8188:8188 -p 8888:8888 -p 2222:22 \
  -v "$(pwd)/workspace:/workspace" \
  erocraft/comfycarry:latest
```

- ARM64 / GB10 请使用 `erocraft/comfycarry:arm`，所有标签同步发布至 `ghcr.io/vvb7456/comfycarry`。
- 容器启动会自动拉取并执行 `bootstrap.sh`，访问 `http://localhost:5000` 进入部署向导；若自定义入口脚本，手动运行：
  ```bash
  wget -qO- https://raw.githubusercontent.com/vvb7456/ComfyCarry/main/bootstrap.sh | bash
  ```

### Windows (wslc)

无需安装 Docker Desktop，直接使用 Windows 11 内置的 WSL 原生容器（`wslc`，需 WSL 3.0.5+）。下载 [`comfycarry-windows.bat`](comfycarry-windows.bat) 双击运行即可按向导完成配置并一键启动：

- 支持南京大学国内镜像站 / GHCR / Docker Hub 切换、启动与运行期独立代理、存储盘与内存上限调整、自定义端口及本地模型/图片目录挂载。
- 支持命令行快捷控制：`comfycarry-windows.bat start | stop | restart | update | logs | config | menu`。

### Google Colab

[![Open In Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/vvb7456/ComfyCarry/blob/main/ComfyCarry.ipynb)

导入 [`ComfyCarry.ipynb`](ComfyCarry.ipynb) 并切换至 GPU 运行时即可通过表单启动，或在代码单元格直接运行：

```bash
!curl -fsSL https://raw.githubusercontent.com/vvb7456/ComfyCarry/main/colab.sh | bash
```

安装器复用原生 Python / PyTorch / CUDA，自动优先使用 `/mnt/local-scratch/workspace` 作为工作区，支持自动挂载 Google Drive 持久化数据；重复执行复用现有安装，强制更新在 `bash` 前加 `FORCE_UPDATE=true`。

> 免部署托管版本见 [ComfyCarry 云端工作站](https://www.erocraft.com/comfycarry)。

---

## 环境变量

均为可选配置，启动时自动生效并预填至 Setup Wizard：

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `DASHBOARD_PASSWORD` | 面板初始密码 | `comfy2025` |
| `CIVITAI_TOKEN` | CivitAI API Key | — |
| `PUBLIC_TUNNEL` | 设为 `1` 或 `true` 启用公共 Tunnel | — |
| `CF_API_TOKEN` | 自定义 Cloudflare Tunnel API Token | — |
| `CF_DOMAIN` | 自定义 Cloudflare Tunnel 主域名 | — |
| `CF_SUBDOMAIN` | 自定义 Cloudflare Tunnel 子域名前缀 | — |
| `SSH_PUBLIC_KEY` | 启动时写入的 SSH 公钥 | — |
| `WORKSPACE_DIR` | 工作区根目录 | `/workspace` |
| `COMFYUI_DIR` | ComfyUI 安装目录 | `$WORKSPACE_DIR/ComfyUI` |
| `MANAGER_PORT` | Dashboard 端口 | `5000` |
| `FORCE_UPDATE` | 设为 `true` 每次启动强制重下部署包 | `false` |

Colab 额外支持 `DRIVE_MOUNT`、`DRIVE_DIR` 与 `DEV_RELEASE`。

---

## 预构建镜像

基于 Ubuntu 24.04 + Python 3.13 + PyTorch 2.11.0 + CUDA 13.0，支持 `linux/amd64` 与 `linux/arm64`，内置最新稳定版 ComfyUI、SageAttention-2 预编译包、Node.js、PM2、Rclone、Cloudflared、JupyterLab 及 21 个常用插件。

<details>
<summary>21 个预装插件</summary>

`ComfyUI-Manager`, `comfyui_controlnet_aux`, `ComfyUI-Impact-Pack`, `ComfyUI-Impact-Subpack`, `ComfyUI-Easy-Use`, `ComfyUI-Crystools`, `ComfyUI_UltimateSDUpscale`, `comfyui-dynamicprompts`, `AuraSR-ComfyUI`, `was-node-suite-comfyui`, `ComfyUI-KJNodes`, `ComfyUI-WD14-Tagger`, `rgthree-comfy`, `ComfyUI-Inspire-Pack`, `ComfyUI-Custom-Scripts`, `ComfyUI-GGUF`, `ComfyUI_IPAdapter_plus`, `ComfyUI-VideoHelperSuite`, `ComfyUI_essentials`, `ComfyUI-RMBG`, `ComfyUI-SeedVR2_VideoUpscaler`

</details>

<details>
<summary>镜像标签与构建参考</summary>

| 标签 | 说明 |
|------|------|
| `latest` / `x86` | 最新 x86_64 镜像 |
| `arm` | 最新 ARM64 / GB10 镜像 |
| `v3.4.0-x86` / `v3.4.0-arm` | Python 3.13 / PyTorch 2.11.0 / CUDA 13.0 / Node.js 24 |
| `v3.2.1-x86` / `v3.2.1-arm` | 历史 Python 3.12 / PyTorch 2.9.1 |

- 镜像版本维护在 [`docker/VERSION`](docker/VERSION)，推送相关改动到 `main` 或执行 `bash docker/build.sh` 触发双架构 CI 构建。
- 预编译加速包：[Python 3.13 / CUDA 13.0](https://github.com/vvb7456/ComfyCarry/releases/tag/wheels-py313-torch2.11.0-cu130) · [Python 3.12 / CUDA 13.0](https://github.com/vvb7456/ComfyCarry/releases/tag/wheels-v1)；本地编译入口 `bash docker/build-attention-wheels.sh`。

</details>

---

## 技术栈与运维

- **后端**：Flask + SQLite WAL + PM2
- **前端**：Vue 3 + TypeScript + Pinia + Vite + vue-i18n

| PM2 进程 | 服务 | 端口 |
|----------|------|------|
| `dashboard` | Web 面板与 API（含 Sync Worker） | `5000` |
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

## 许可证

基于 [AGPL-3.0](LICENSE) 开源。如需商业许可，请联系维护者。
