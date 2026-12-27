# Quantization Formats, GPU Matrix & VRAM Configuration

Quantization formats, NVIDIA GPU operator support, VRAM tier buildouts, and ComfyUI startup parameters.

## 1. Quantization Formats

| Format | Mechanism | Quality Retention | Hardware & ComfyUI Runtime Behavior | Official Whitelist Examples |
| :--- | :--- | :---: | :--- | :--- |
| `bf16` / `fp16` | 16-bit half-precision float; BF16 matches FP32 8-bit exponent range to prevent overflow | 100% baseline | Ampere+ uses native BF16 Tensor Cores; Turing uses native FP16 Tensor Cores without BF16 support. | `qwen_image_2.1_bf16.safetensors` (`13.25 GiB`), `minimax_h3_image_pruned_bf16.safetensors` (`37.47 GiB`) |
| `fp8_e4m3fn_scaled` / `fp8mixed` | 8-bit `E4M3FN` with dynamic per-tensor or per-channel scaling to avoid outlier clipping | 98%–99.5% | Native FP8 Tensor Cores on Ada, Hopper, and Blackwell; Ampere lacks native FP8 ops and dequantizes to BF16 during compute, halving VRAM without compute speedup. | `flux1-dev-kontext_fp8_scaled.safetensors` (`11.09 GiB`), `wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors` (`13.31 GiB`), `flux2_dev_fp8mixed.safetensors` (`33.02 GiB`) |
| `int8_convrot` | Grouped Block-Hadamard orthogonal rotation + row-wise INT8 dispersing outlier energy | ~99% near-lossless | Native INT8 Tensor Core acceleration from Ampere through Blackwell; avoids Ampere's FP8 slowdown. | `qwen_image_2.1_int8_convrot.safetensors` (`6.76 GiB`), `krea2_raw_int8_convrot.safetensors` (`12.57 GiB`), `minimax_h3_image_pruned_int8_convrot.safetensors` (`19.54 GiB`) |
| `w4a8` (`asym_w4a8_int8`) | Asymmetric 4-bit INT4 weights + 8-bit INT8 activations | 95%–97% | Runs on INT8 Tensor Cores without FP8 hardware; trims `minimax_h3_image` from `37.47 GiB` to `11.69 GiB`. | `minimax_h3_image_pruned_w4a8.safetensors` (`11.69 GiB`), `qwen3vl_8b_w4a8.safetensors` (`5.88 GiB`) |
| `nvfp4` / `nvfp4_awq` / `fp4_mixed` | Micro-scaled 4-bit float (`FP4-E2M1`) + dual-level scaling, often with AWQ | 96%–98% | Native FP4 Tensor Core speed on Blackwell; on Ampere, Ada, and Hopper, `comfy-kitchen` stores packed 4-bit weights (~70% weight VRAM savings) and dequantizes on the fly to BF16/FP16 without compute speedup (slight dequantization overhead vs native FP8/INT8). | `qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors` (`14.61 GiB`), `ltx-2.5-22b-distilled-transformer-nvfp4.safetensors` (`17.44 GiB`), `qwen_3_4b_fp4_flux2.safetensors` (`3.58 GiB`) |
| `GGUF` (`Q8_0`–`Q4_K_S`) | `llama.cpp` blockwise K-Quant (`.gguf`) | `Q8_0` ~99% / `Q4_K_S` ~93% | Loaded by `ComfyUI-GGUF` (`UnetLoaderGGUF` / `CLIPLoaderGGUF`) on native ComfyUI (`8188`) with fine-grained quantization tiers and system RAM offloading. | External `.gguf` downloads in `models/diffusion_models/` and `models/text_encoders/` |

- **GGUF runtime & directory contract**: The Generate panel uses standard non-GGUF loaders (no `UnetLoaderGGUF` / `CLIPLoaderGGUF`), so run `.gguf` weights on native ComfyUI (`8188`). Upstream `ComfyUI-GGUF` maps `UnetLoaderGGUF` (`unet_gguf`) to `models/diffusion_models/` (and `models/unet/`) and `CLIPLoaderGGUF` (`clip_gguf`) to `models/text_encoders/` (and `models/clip/`) unless `extra_model_paths.yaml` adds custom folders, whereas ComfyCarry's CivitAI auto-classifier writes `.gguf` files into `models/unet_gguf/` and `models/clip_gguf/`. For direct URL downloads (`download_submit`), target `models/diffusion_models/` (UNet GGUF) and `models/text_encoders/` (Text Encoder GGUF), and verify loader visibility via `GET /models/unet_gguf` and `GET /models/clip_gguf` on port `8188`.
- **MiniMax H3 W4A8 boundary**: In the official whitelist, only `minimax_h3_image` provides a W4A8 main weight (`11.69 GiB`); official whitelist video `minimax_h3` (`FL2VA` / `Ref2VA`) weights start at `19.52–19.53 GiB` (`fp8_scaled` / `int8_convrot`).

## 2. NVIDIA GPU Architecture Matrix

| Architecture & SM | Representative GPUs | Native Tensor Core Precisions | FP8 Native | INT8 ConvRot / W4A8 | NVFP4 Native | `SageAttention-2` Path | Recommended Format Priority |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| Turing (`sm_75`) | T4, RTX 2080 Ti | FP16, INT8, INT4 | No | Partial (`sm_75` shape/build caveats) | No | Unsupported (`sm_80+` only) | FP16 SD 1.5 / SDXL, or `ComfyUI-GGUF` on native ComfyUI (`8188`) |
| Ampere (`sm_80` / `sm_86`) | A100 (`sm_80`), RTX 3090 / A40 (`sm_86`) | BF16, FP16, INT8, INT4 | No (VRAM only) | Yes (native INT8 Tensor Cores) | No (`comfy-kitchen` dequant) | Supported (CUDA / Triton, `sm_80+`) | `int8_convrot`, `w4a8`, BF16 first; scaled FP8 or GGUF `Q8_0`/`Q5_K_M` next |
| Ada Lovelace (`sm_89`) | RTX 4090, RTX 4080S, L40S, L4 | BF16, FP16, FP8, INT8, INT4 | Yes | Yes | No (`comfy-kitchen` dequant) | Supported (`SA2++`) | `int8_convrot` and `fp8_e4m3fn_scaled` equally strong; `nvfp4_awq` for 32B Text Encoders |
| Hopper (`sm_90`) | H100, H200, H800 | BF16, FP16, FP8, INT8 (`WGMMA` + `TMA`) | Yes | Yes | No (`comfy-kitchen` dequant) | Supported (`WGMMA` + `TMA`) | Full BF16, or `fp8_e4m3fn_scaled` / `int8_convrot` for max throughput |
| Blackwell (`sm_100` / `sm_120`) | B200 (`sm_100`, `tcgen05`), RTX 5090 / PRO 6000 (`sm_120`, `mma.sync`) | BF16, FP16, FP8, INT8, NVFP4 | Yes | Yes | Yes (`sm_100` / `sm_120`) | Supported | `nvfp4` / `nvfp4_awq` for large DiTs and Text Encoders; `int8_convrot` / BF16 for medium models |

- **`SageAttention-2` runtime gate**: Requires CUDA compute capability `>= 8.0` and an importable `sageattention` package in the ComfyUI Python environment; prebuilt wheels cover `sm_80`, `sm_86`, `sm_89`, `sm_90`, `sm_100`, and `sm_120`.

## 3. VRAM Tier Buildouts

- **8–12 GB VRAM**:
  - **Image**: `sd15`, `sdxl` / `illustrious` / `noobai`, `anima` (`anima-base-v1.0.safetensors`, `3.89 GiB`), `flux2klein4b` (`flux-2-klein-4b-fp8.safetensors`, `3.79 GiB`), and `qwen_image21` (`qwen_image_2.1_int8_convrot.safetensors` `6.76 GiB` + `qwen3vl_8b_w4a8.safetensors` `5.88 GiB`).
  - **Text Encoder guard**: Pair `flux2klein4b` FP4 with **`qwen_3_4b_fp4_flux2.safetensors`** (`3.58 GiB`), never `qwen_3_4b_fp4_mixed.safetensors` (`3.24 GiB`, `zimage` only). Keep default dynamic VRAM scheduling or `vram: "lowvram"`.
- **16 GB VRAM**:
  - **General**: `flux1` FP8 (`flux1-dev-fp8.safetensors`, `16.06 GiB`), `qwen_image21` INT8 (`6.76 GiB`), `krea2` INT8 (`krea2_raw_int8_convrot.safetensors`, `12.57 GiB`), `zimage` (`z_image_bf16.safetensors` `11.46 GiB` + optional `qwen_3_4b_fp4_mixed.safetensors` `3.24 GiB`), `wan22_5b` (`wan2.2_ti2v_5B_fp16.safetensors`, `9.31 GiB`), and `wan22_i2v` / `wan22_t2v` 14B FP8 (`13.31 GiB` per high/low UNet, 480p fast).
  - **`minimax_h3_image`**: `minimax_h3_image_pruned_w4a8.safetensors` (`11.69 GiB`) + `qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors` (`14.61 GiB`) + `minimax_h3_image_vae_fp16.safetensors` (`1.09 GiB`).
  - **`minimax_h3` video**: No W4A8 video weight is in the official whitelist; pair `minimax_h3_fl2va_pruned_int8_convrot.safetensors` or `minimax_h3_ref2va_pruned_int8_convrot.safetensors` (`19.53 GiB`) + `qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors` (`14.61 GiB`) + `minimax_h3_video_vae_int8_convrot.safetensors` (`2.62 GiB`) with system RAM dynamic offloading, and avoid `minimax_h3_fl2va_pruned_bf16.safetensors` (`37.46 GiB`).
  - **`ltx25*` video**: Pair `ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors` (`20.03 GiB`) or `nvfp4` (`17.44 GiB`) + `gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors` (`14.32 GiB`) + optional fast `ltx-2.5-video-vae-conv-bf16.safetensors` (`1.35 GiB`) with system RAM dynamic offloading (`≥32 GB` host RAM).
- **24 GB VRAM**:
  - **RTX 3090 / RTX 4090 / L4**: `minimax_h3_image` W4A8 (`11.69 GiB`) or INT8 ConvRot (`19.54 GiB`) + `nvfp4_awq` Text Encoder (`14.61 GiB`), `minimax_h3` video and `ltx25*` INT8 ConvRot (`19.53–20.03 GiB`) + quantized Text Encoders with dynamic offloading, `qwen_image21` BF16 (`qwen_image_2.1_bf16.safetensors`, `13.25 GiB`) at 2K, `wan22_i2v` 14B at 720p, and multi-ControlNet chains. Avoid `highvram` / `gpu-only` on 22B–33B or video runs.
- **32–48 GB VRAM**:
  - **RTX 5090 (32 GB) / A100 (40 GB) / L40S (48 GB)**: Safe for `attention: "sage"` (`sm_80+`) and `vram: "highvram"` on ≤14B BF16 DiTs, `qwen3vl_8b_bf16.safetensors` (`16.33 GiB`, co-resident on 40–48 GB), and SeedVR2 7B (`seedvr2_ema_7b_sharp_fp8_e4m3fn_mixed_block35_fp16.safetensors`, `7.88 GiB`); RTX 5090 runs `ltx-2.5-22b-distilled-transformer-nvfp4.safetensors` (`17.44 GiB`) on native FP4 Tensor Cores. Keep dynamic VRAM offloading for BF16 MiniMax H3 (`37.46–37.47 GiB`), BF16 LTX-2.5 (`39.13 GiB`), or `mistral_3_small_flux2_bf16.safetensors` (`33.14 GiB`) on 48 GB.
- **80 GB+ VRAM**:
  - **A100 (80 GB) / H100 / PRO 6000 (96 GB) / H200 / B200**: Supports `qwen3vl_32b_minimax_h3_bf16.safetensors` (`47.97 GiB`) and full BF16 LTX-2.5 (`39.13 GiB` + `24.46 GiB` Gemma 4 12B); enable `vram: "highvram"` only when co-resident weights and activations fit physical VRAM (`96 GB+` for BF16 MiniMax H3 DiT + BF16 32B Text Encoder).

## 4. ComfyUI VRAM, Precision & Attention Startup Parameters

Inspect `sys_inspect(sections=["comfyui"])` first to read the active schema, current values, and any host-disabled options (for example, `attention: "sage"` when `SageAttention-2` is unavailable on the host, or CLI flags unsupported by the installed ComfyUI version).

Apply changes via `sys_comfy_control(action="set_params", params={...})`, which merges a partial patch, restarts ComfyUI, and persists flags. Pass string option keys or non-negative numbers instead of booleans; reset with `"default"`, `0`, or `""`. Never pass `listen`/`port` in `params` or duplicate `--listen`/`--port` in `extra_args`.

### VRAM & Offloading

| Param Key | Valid Values | CLI Flag | Behavior |
| :--- | :--- | :--- | :--- |
| `vram` | `default`, `gpu-only`, `highvram`, `lowvram`, `novram` | `--gpu-only`, `--highvram`, `--lowvram`, `--novram` | Selects VRAM allocation and offloading tier. |
| `reserve_vram` | Non-negative float (GB) | `--reserve-vram <GB>` | Reserves VRAM for OS/desktop apps; `0` resets. |
| `vram_headroom` | Non-negative float (GB) | `--vram-headroom <GB>` | Extra free VRAM kept by DynamicVRAM; raise on OOM; `0` resets. |
| `dynamic_vram` | `default`, `on`, `off` | `--enable-dynamic-vram`, `--disable-dynamic-vram` | Controls DynamicVRAM loading; set `off` for estimated loading on repeated OOM. |
| `async_offload` | `default`, `on`, `off` | `--async-offload`, `--disable-async-offload` | Async weight prefetch during sampling; NVIDIA default on. |

### Precision & Compute

| Param Key | Valid Values | CLI Flag | Behavior |
| :--- | :--- | :--- | :--- |
| `unet_precision` | `default`, `fp32`, `fp16`, `bf16`, `fp8_e4m3fn`, `fp8_e5m2`, `fp8_e8m0fnu` | `--fp32-unet`, `--fp16-unet`, `--bf16-unet`, `--fp8_e4m3fn-unet`, `--fp8_e5m2-unet`, `--fp8_e8m0fnu-unet` | Overrides UNet/DiT inference precision. |
| `vae_precision` | `default`, `fp32`, `fp16`, `bf16`, `cpu` | `--fp32-vae`, `--fp16-vae`, `--bf16-vae`, `--cpu-vae` | Sets VAE decode precision; `fp32` for black images, `cpu` when VRAM is full or on OOM. |
| `text_enc_precision` | `default`, `fp32`, `fp16`, `bf16`, `fp8_e4m3fn`, `fp8_e5m2` | `--fp32-text-enc`, `--fp16-text-enc`, `--bf16-text-enc`, `--fp8_e4m3fn-text-enc`, `--fp8_e5m2-text-enc` | Sets Text Encoder precision; `fp8_e4m3fn` saves VRAM. |
| `fp16_intermediates` | `default`, `enabled` | `--fp16-intermediates` | Uses FP16 for inter-node tensors to save VRAM (experimental). |
| `fast` | `default`, `enabled` | `--fast` | Experimental speedups (~10–20%); disable on workflow errors. |

### Attention

| Param Key | Valid Values | CLI Flag | Behavior |
| :--- | :--- | :--- | :--- |
| `attention` | `default`, `pytorch-cross`, `split-cross`, `quad-cross`, `sage` | `--use-pytorch-cross-attention`, `--use-split-cross-attention`, `--use-quad-cross-attention`, `--use-sage-attention` | Picks attention backend; `pytorch-cross` is PyTorch SDPA; `sage` needs `sm_80+` + `sageattention`. |
| `upcast_attention` | `default`, `force`, `off` | `--force-upcast-attention`, `--dont-upcast-attention` | Controls attention upcasting; try `force` on black/corrupted outputs. |
| `disable_xformers` | `default`, `disabled` | `--disable-xformers` | Disables xFormers in favor of PyTorch SDPA. |

### Disk & Memory I/O

| Param Key | Valid Values | CLI Flag | Behavior |
| :--- | :--- | :--- | :--- |
| `fast_disk` | `default`, `enabled` | `--fast-disk` | Loads weights via OS page cache instead of anonymous RAM; recommended on NVMe. |
| `pinned_memory` | `default`, `off` | `--disable-pinned-memory` | Disables non-reclaimable pinned RAM when host memory is tight. |
| `mmap` | `default`, `mmap`, `no_mmap` | `--mmap-torch-files`, `--disable-mmap` | Controls mmap loading for `.ckpt`/`.pt` and `.safetensors`. |
| `cache` | `default`, `classic`, `lru`, `none` | `--cache-classic`, `--cache-none` | Node output cache policy; `lru` pairs with `cache_lru_size`. |
| `cache_lru_size` | Non-negative integer | `--cache-lru <N>` | Max LRU node outputs when `cache` is `"lru"`; ignored otherwise; `0` resets. |
