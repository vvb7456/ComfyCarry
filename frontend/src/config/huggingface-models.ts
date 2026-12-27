/**
 * 通用文件白名单。文件可来自任意平台；模型管理只展示 isModel=true 的条目。
 *
 * 对应 SPEC: docs/HF_OFFICIAL_MODEL_CATALOG_SPEC.md §5 (数据契约)
 * 白名单条目从 docs/hf-catalog-research.json 生成, 全部经 Hugging Face API 逐项核实
 * (2026-08-06):
 *   - author / downloads / likes   ← GET /api/models/{repo}
 *   - sizeBytes / sha256           ← GET /api/models/{repo}/tree/main?recursive=true 的
 *                                     size 与 lfs.oid (LFS 对象 OID 即 SHA256)
 *   - resolve URL 存在性           ← HEAD {repo}/resolve/main/{path} 返回 200/302
 *   - 预览图                         ← ComfyUI 官方工作流模板缩略图, 兜底 HF README
 *                                     首图 (均经 HEAD 200 核实)
 *
 * 第一批 19 条人工核实; 第二批 225 条由 hf-catalog-research.json 全覆盖生成,
 * 跳过 11 条后端无对应目录的 audio/3d/segmentation/pose 条目与 3 条需登录下载的
 * FLUX.2 klein 门控仓库, 共 225 条。
 *
 * 可用 ID (下一个):
 *   模型 ID: -100342
 *   版本 ID: -10000458
 */

import type { CivitaiHit, CivitaiImage } from '@/composables/useCivitaiSearch'

import { MODEL_DIRS_CONTRACT, type ModelDirKey } from './contracts'

/**
 * 白名单内的双语展示文案。
 *
 * 白名单是独立维护的数据文件, 不接入 i18n locale —— 文案与模型条目同源同审,
 * 改模型时一并改描述, 避免 locale key 与模型 ID 两处维护。前端按当前界面
 * 语言取值, 见 `localizedText()`。
 */
export interface LocalizedText {
  zh: string
  en: string
}

export function localizedText(text: LocalizedText, locale: string): string {
  return locale.startsWith('zh') ? (text.zh || text.en) : (text.en || text.zh)
}

export interface HuggingFaceFile {
  /** 文件发布平台的标识，例如 huggingface、civitai、meta、modelscope；不决定下载通道。 */
  source?: string
  headers?: Record<string, string>
  url: string
  filename: string
  /** 带根标记的目录或实例内绝对目录；省略时采用模型分类的默认目录。 */
  directory?: string
  /** 非扩散模型及其衍生模型不进入模型管理页，但仍参与依赖下载与恢复。 */
  isModel?: boolean
  modelType: ModelDirKey | 'auxiliary'
  architecture: string
  sizeBytes: number
  sha256: string
}

export interface HuggingFaceVersion {
  id: number
  name: string
  baseModel: string
  images: CivitaiImage[]
  trainedWords: string[]
  hashes: { SHA256: string }
  file: HuggingFaceFile
}

export interface HuggingFaceModel extends Omit<CivitaiHit, 'version' | 'versions'> {
  id: number
  name: string
  type: string
  metrics: {
    downloadCount: number
    thumbsUpCount: number
  }
  images: CivitaiImage[]
  user: { username: string }
  sourceUrl: string
  description: LocalizedText
  version: HuggingFaceVersion
  versions: HuggingFaceVersion[]
}



const sdXlBaseVersion: HuggingFaceVersion = {
  id: -10000101,
  name: '1.0',
  baseModel: 'SDXL 1.0',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/sdxl_refiner_prompt_example-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '31e35c80fc4829d14f90153f4c74cd59c90b779f6afe05a74cd6120b893f7e5b',
  },
  file: {
    url: 'https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/resolve/main/sd_xl_base_1.0.safetensors',
    filename: 'sd_xl_base_1.0.safetensors',
    modelType: 'checkpoints',
    architecture: 'sdxl',
    sizeBytes: 6938078334,
    sha256: '31e35c80fc4829d14f90153f4c74cd59c90b779f6afe05a74cd6120b893f7e5b',
  },
}
const sdXlBaseModel: HuggingFaceModel = {
  id: -100001,
  name: 'SDXL Base 1.0',
  type: 'Checkpoint',
  metrics: {
    downloadCount: 1401961,
    thumbsUpCount: 8021,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/sdxl_refiner_prompt_example-1.webp', type: 'image' }],
  user: { username: 'stabilityai' },
  sourceUrl: 'https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0',
  description: { zh: 'SDXL 1.0 官方 base, 通用高质量文生图', en: 'SDXL 1.0 official base, general high-quality text-to-image' },
  version: sdXlBaseVersion,
  versions: [sdXlBaseVersion],
}

const sd15PrunedVersion: HuggingFaceVersion = {
  id: -10000102,
  name: '1.5',
  baseModel: 'SD 1.5',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/archived/image2image-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'e9476a13728cd75d8279f6ec8bad753a66a1957ca375a1464dc63b37db6e3916',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/stable-diffusion-v1-5-archive/resolve/main/v1-5-pruned-emaonly-fp16.safetensors',
    filename: 'v1-5-pruned-emaonly-fp16.safetensors',
    modelType: 'checkpoints',
    architecture: 'sd15',
    sizeBytes: 2132696762,
    sha256: 'e9476a13728cd75d8279f6ec8bad753a66a1957ca375a1464dc63b37db6e3916',
  },
}
const sd15PrunedModel: HuggingFaceModel = {
  id: -100002,
  name: 'SD 1.5 Pruned Emaonly FP16',
  type: 'Checkpoint',
  metrics: {
    downloadCount: 8183827,
    thumbsUpCount: 112,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/archived/image2image-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/stable-diffusion-v1-5-archive',
  description: { zh: 'SD1.5 官方归档 fp16 剪枝整合包, 基础文生图', en: 'SD1.5 official archive fp16 pruned checkpoint, basic text-to-image' },
  version: sd15PrunedVersion,
  versions: [sd15PrunedVersion],
}

const flux1DevFp8Version: HuggingFaceVersion = {
  id: -10000103,
  name: 'dev-fp8',
  baseModel: 'Flux.1 D',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux1_dev_uso_reference_image_gen-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '8e91b68084b53a7fc44ed2a3756d821e355ac1a7b6fe29be760c1db532f3d88a',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/flux1-dev/resolve/main/flux1-dev-fp8.safetensors',
    filename: 'flux1-dev-fp8.safetensors',
    modelType: 'checkpoints',
    architecture: 'flux',
    sizeBytes: 17246524772,
    sha256: '8e91b68084b53a7fc44ed2a3756d821e355ac1a7b6fe29be760c1db532f3d88a',
  },
}
const flux1DevFp8Model: HuggingFaceModel = {
  id: -100003,
  name: 'Flux.1 Dev FP8',
  type: 'Checkpoint',
  metrics: {
    downloadCount: 399302,
    thumbsUpCount: 650,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux1_dev_uso_reference_image_gen-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/flux1-dev',
  description: { zh: 'Flux.1 dev FP8 量化整合包, 通用文生图', en: 'Flux.1 dev FP8 quantized checkpoint, general text-to-image' },
  version: flux1DevFp8Version,
  versions: [flux1DevFp8Version],
}


const flux2DevFp8Version: HuggingFaceVersion = {
  id: -10000104,
  name: 'dev-fp8mixed',
  baseModel: 'Flux.2 Dev',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '863a82e4ff950a42a6b0e80bea824828f129eb1a8fbbdbd9e8cb29859127b486',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/flux2-dev/resolve/main/split_files/diffusion_models/flux2_dev_fp8mixed.safetensors',
    filename: 'flux2_dev_fp8mixed.safetensors',
    modelType: 'diffusion_models',
    architecture: 'flux2_dev',
    sizeBytes: 35455599592,
    sha256: '863a82e4ff950a42a6b0e80bea824828f129eb1a8fbbdbd9e8cb29859127b486',
  },
}
const flux2DevFp8Model: HuggingFaceModel = {
  id: -100004,
  name: 'Flux.2 Dev FP8 Mixed',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 1505066,
    thumbsUpCount: 285,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/flux2-dev',
  description: { zh: 'Flux.2 Dev fp8 文生图/编辑', en: 'Flux.2 Dev fp8 text-to-image/editing' },
  version: flux2DevFp8Version,
  versions: [flux2DevFp8Version],
}

const zImageVersion: HuggingFaceVersion = {
  id: -10000105,
  name: 'bf16',
  baseModel: 'Z-Image',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_z_image-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '996a67d3ff666946b1c25cbc16d1b1918b6cc0ac166309e23fe3b3d830263dee',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/z_image/resolve/main/split_files/diffusion_models/z_image_bf16.safetensors',
    filename: 'z_image_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'zimage',
    sizeBytes: 12309866400,
    sha256: '996a67d3ff666946b1c25cbc16d1b1918b6cc0ac166309e23fe3b3d830263dee',
  },
}
const zImageModel: HuggingFaceModel = {
  id: -100005,
  name: 'Z-Image BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 146059,
    thumbsUpCount: 256,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_z_image-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/z_image',
  description: { zh: 'Z-Image 文生图', en: 'Z-Image text-to-image' },
  version: zImageVersion,
  versions: [zImageVersion],
}

const wan22_5bVersion: HuggingFaceVersion = {
  id: -10000106,
  name: 'fp16',
  baseModel: 'Wan Video 2.2 TI2V-5B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_5B_ti2v-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '456f901338bd9eadbded3828b819109a9b68e8a525ca5cf8d0049a69fcfeca1e',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/diffusion_models/wan2.2_ti2v_5B_fp16.safetensors',
    filename: 'wan2.2_ti2v_5B_fp16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan22_5b',
    sizeBytes: 9999658848,
    sha256: '456f901338bd9eadbded3828b819109a9b68e8a525ca5cf8d0049a69fcfeca1e',
  },
}
const wan22_5bModel: HuggingFaceModel = {
  id: -100006,
  name: 'Wan 2.2 TI2V 5B FP16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 5505573,
    thumbsUpCount: 827,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_5B_ti2v-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged',
  description: { zh: 'Wan 2.2 ti2v 5B 图生视频', en: 'Wan 2.2 ti2v 5B image-to-video' },
  version: wan22_5bVersion,
  versions: [wan22_5bVersion],
}


const flux2TurboLoraVersion: HuggingFaceVersion = {
  id: -10000107,
  name: 'v2',
  baseModel: 'Flux.2 Dev',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2_fp8-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'dfc97af0180d432269361a7bc36b4a7df6a2a3ffb630763f8c3343d3d1991d87',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/flux2-dev/resolve/main/split_files/loras/Flux2TurboComfyv2.safetensors',
    filename: 'Flux2TurboComfyv2.safetensors',
    modelType: 'loras',
    architecture: 'flux2_dev',
    sizeBytes: 2760814872,
    sha256: 'dfc97af0180d432269361a7bc36b4a7df6a2a3ffb630763f8c3343d3d1991d87',
  },
}
const flux2TurboLoraModel: HuggingFaceModel = {
  id: -100007,
  name: 'Flux.2 Dev Turbo LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 1505066,
    thumbsUpCount: 285,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2_fp8-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/flux2-dev',
  description: { zh: 'Flux.2 dev Turbo 加速 LoRA (ByteZSzn v2, ComfyUI 官方 repackaged)', en: 'Flux.2 dev Turbo accelerator LoRA (ByteZSzn v2, ComfyUI official repackaged)' },
  version: flux2TurboLoraVersion,
  versions: [flux2TurboLoraVersion],
}

const ltx2DistillLoraVersion: HuggingFaceVersion = {
  id: -10000108,
  name: 'distilled-lora-384',
  baseModel: 'LTXV2',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_canny_to_video-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '2718f89582003cbb5b616635f18c091641917a3f3e5a2f2ad0fb3d5fdd153534',
  },
  file: {
    url: 'https://huggingface.co/Lightricks/LTX-2/resolve/main/ltx-2-19b-distilled-lora-384.safetensors',
    filename: 'ltx-2-19b-distilled-lora-384.safetensors',
    modelType: 'loras',
    architecture: 'ltxv',
    sizeBytes: 7674558424,
    sha256: '2718f89582003cbb5b616635f18c091641917a3f3e5a2f2ad0fb3d5fdd153534',
  },
}
const ltx2DistillLoraModel: HuggingFaceModel = {
  id: -100008,
  name: 'LTX-2 19B Distilled LoRA 384',
  type: 'LORA',
  metrics: {
    downloadCount: 412193,
    thumbsUpCount: 1769,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_canny_to_video-1.webp', type: 'image' }],
  user: { username: 'Lightricks' },
  sourceUrl: 'https://huggingface.co/Lightricks/LTX-2',
  description: { zh: 'LTX-2 蒸馏 LoRA (8 步, CFG=1, 应用于完整版 19B)', en: 'LTX-2 distillation LoRA (8 steps, CFG=1, for the 19B full version)' },
  version: ltx2DistillLoraVersion,
  versions: [ltx2DistillLoraVersion],
}

const wan22I2vLightningLoraVersion: HuggingFaceVersion = {
  id: -10000109,
  name: 'v1-high-noise',
  baseModel: 'Wan Video 2.2 I2V-A14B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_rob_split_stack_qwen_multi_wan22-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'd176c808d6fc461999b68e321efcb7501b20b8c3797523ed0df14f7d1deff11e',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/loras/wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors',
    filename: 'wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors',
    modelType: 'loras',
    architecture: 'wan22_i2v',
    sizeBytes: 1226977424,
    sha256: 'd176c808d6fc461999b68e321efcb7501b20b8c3797523ed0df14f7d1deff11e',
  },
}
const wan22I2vLightningLoraModel: HuggingFaceModel = {
  id: -100009,
  name: 'Wan 2.2 I2V LightX2V 4steps LoRA V1 High Noise',
  type: 'LORA',
  metrics: {
    downloadCount: 5505573,
    thumbsUpCount: 827,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_rob_split_stack_qwen_multi_wan22-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged',
  description: { zh: 'Wan 2.2 i2v 4 步加速 LoRA (high noise, ComfyUI 官方 repackaged)', en: 'Wan 2.2 i2v 4-step accelerator LoRA (high noise, ComfyUI official repackaged)' },
  version: wan22I2vLightningLoraVersion,
  versions: [wan22I2vLightningLoraVersion],
}


const sd35CannyCnVersion: HuggingFaceVersion = {
  id: -10000110,
  name: 'canny',
  baseModel: 'SD 3.5',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/sd3.5_large_canny_controlnet_example-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '4bc5cf949f6501a4bd125c6c1190e8fba0f1471f5ce36e9ebd1114867abedd4c',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/stable-diffusion-3.5-controlnets_ComfyUI_repackaged/resolve/main/split_files/controlnet/sd3.5_large_controlnet_canny.safetensors',
    filename: 'sd3.5_large_controlnet_canny.safetensors',
    modelType: 'controlnet',
    architecture: 'sd3',
    sizeBytes: 8654590644,
    sha256: '4bc5cf949f6501a4bd125c6c1190e8fba0f1471f5ce36e9ebd1114867abedd4c',
  },
}
const sd35CannyCnModel: HuggingFaceModel = {
  id: -100010,
  name: 'SD 3.5 Large Controlnet Canny',
  type: 'ControlNet',
  metrics: {
    downloadCount: 7034,
    thumbsUpCount: 4,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/sd3.5_large_canny_controlnet_example-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/stable-diffusion-3.5-controlnets_ComfyUI_repackaged',
  description: { zh: 'SD 3.5 Large 的 Canny 边缘 ControlNet', en: 'Canny edge ControlNet for SD 3.5 Large' },
  version: sd35CannyCnVersion,
  versions: [sd35CannyCnVersion],
}

const sd35DepthCnVersion: HuggingFaceVersion = {
  id: -10000111,
  name: 'depth',
  baseModel: 'SD 3.5',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/sd3.5_large_depth-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'd6ded6aa4f60eda74ae48a8fdc1a9fa11b36f05488975916f1ecd4834fddffd0',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/stable-diffusion-3.5-controlnets_ComfyUI_repackaged/resolve/main/split_files/controlnet/sd3.5_large_controlnet_depth.safetensors',
    filename: 'sd3.5_large_controlnet_depth.safetensors',
    modelType: 'controlnet',
    architecture: 'sd3',
    sizeBytes: 8654590644,
    sha256: 'd6ded6aa4f60eda74ae48a8fdc1a9fa11b36f05488975916f1ecd4834fddffd0',
  },
}
const sd35DepthCnModel: HuggingFaceModel = {
  id: -100011,
  name: 'SD 3.5 Large Controlnet Depth',
  type: 'ControlNet',
  metrics: {
    downloadCount: 7034,
    thumbsUpCount: 4,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/sd3.5_large_depth-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/stable-diffusion-3.5-controlnets_ComfyUI_repackaged',
  description: { zh: 'SD 3.5 Large 的深度图 ControlNet', en: 'Depth ControlNet for SD 3.5 Large' },
  version: sd35DepthCnVersion,
  versions: [sd35DepthCnVersion],
}

const sd15DepthCnVersion: HuggingFaceVersion = {
  id: -10000381,
  name: 'depth-fp16',
  baseModel: 'SD 1.5',
  images: [{ url: 'https://huggingface.co/lllyasviel/control_v11f1p_sd15_depth/resolve/539f99181d33db39cf1af2e517cd8056785f0a87/images/image_out.png', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '1c4a79aa52fb63f607cb9ff479ea5aa1923b6ceb21267bd14b69bd05d7b617be',
  },
  file: {
    url: 'https://huggingface.co/comfyanonymous/ControlNet-v1-1_fp16_safetensors/resolve/main/control_v11f1p_sd15_depth_fp16.safetensors',
    filename: 'control_v11f1p_sd15_depth_fp16.safetensors',
    modelType: 'controlnet',
    architecture: 'sd15',
    sizeBytes: 722601100,
    sha256: '1c4a79aa52fb63f607cb9ff479ea5aa1923b6ceb21267bd14b69bd05d7b617be',
  },
}
const sd15DepthCnModel: HuggingFaceModel = {
  id: -100281,
  name: 'SD 1.5 ControlNet v1.1 Depth FP16',
  type: 'ControlNet',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 527,
  },
  images: [{ url: 'https://huggingface.co/lllyasviel/control_v11f1p_sd15_depth/resolve/539f99181d33db39cf1af2e517cd8056785f0a87/images/image_out.png', type: 'image' }],
  user: { username: 'comfyanonymous' },
  sourceUrl: 'https://huggingface.co/comfyanonymous/ControlNet-v1-1_fp16_safetensors',
  description: { zh: 'SD1.5 专用 Depth ControlNet v1.1，ComfyUI 可直接加载的 safetensors/FP16 转换版', en: 'SD1.5 Depth ControlNet v1.1, safetensors/FP16 conversion loadable directly by ComfyUI' },
  version: sd15DepthCnVersion,
  versions: [sd15DepthCnVersion],
}

const sd15CannyCnVersion: HuggingFaceVersion = {
  id: -10000382,
  name: 'canny-fp16',
  baseModel: 'SD 1.5',
  images: [{ url: 'https://huggingface.co/lllyasviel/control_v11p_sd15_canny/resolve/115a470d547982438f70198e353a921996e2e819/images/image_out.png', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '8932b66e15aae835b3490dbf989f56c253104cee08a88bf21283762f557c9f10',
  },
  file: {
    url: 'https://huggingface.co/comfyanonymous/ControlNet-v1-1_fp16_safetensors/resolve/main/control_v11p_sd15_canny_fp16.safetensors',
    filename: 'control_v11p_sd15_canny_fp16.safetensors',
    modelType: 'controlnet',
    architecture: 'sd15',
    sizeBytes: 722601100,
    sha256: '8932b66e15aae835b3490dbf989f56c253104cee08a88bf21283762f557c9f10',
  },
}
const sd15CannyCnModel: HuggingFaceModel = {
  id: -100282,
  name: 'SD 1.5 ControlNet v1.1 Canny FP16',
  type: 'ControlNet',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 527,
  },
  images: [{ url: 'https://huggingface.co/lllyasviel/control_v11p_sd15_canny/resolve/115a470d547982438f70198e353a921996e2e819/images/image_out.png', type: 'image' }],
  user: { username: 'comfyanonymous' },
  sourceUrl: 'https://huggingface.co/comfyanonymous/ControlNet-v1-1_fp16_safetensors',
  description: { zh: 'SD1.5 专用 Canny ControlNet v1.1，ComfyUI 可直接加载的 safetensors/FP16 转换版', en: 'SD1.5 Canny ControlNet v1.1, safetensors/FP16 conversion loadable directly by ComfyUI' },
  version: sd15CannyCnVersion,
  versions: [sd15CannyCnVersion],
}

const sd15PoseCnVersion: HuggingFaceVersion = {
  id: -10000383,
  name: 'openpose-fp16',
  baseModel: 'SD 1.5',
  images: [{ url: 'https://huggingface.co/lllyasviel/control_v11p_sd15_openpose/resolve/9ae9f970358db89e211b87c915f9535c6686d5ba/images/image_out.png', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '4003c1da17b0e4ba444e02140e1c0d83bb24b79e4dcfd613c3a554d38f0f89c7',
  },
  file: {
    url: 'https://huggingface.co/comfyanonymous/ControlNet-v1-1_fp16_safetensors/resolve/main/control_v11p_sd15_openpose_fp16.safetensors',
    filename: 'control_v11p_sd15_openpose_fp16.safetensors',
    modelType: 'controlnet',
    architecture: 'sd15',
    sizeBytes: 722601100,
    sha256: '4003c1da17b0e4ba444e02140e1c0d83bb24b79e4dcfd613c3a554d38f0f89c7',
  },
}
const sd15PoseCnModel: HuggingFaceModel = {
  id: -100283,
  name: 'SD 1.5 ControlNet v1.1 OpenPose FP16',
  type: 'ControlNet',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 527,
  },
  images: [{ url: 'https://huggingface.co/lllyasviel/control_v11p_sd15_openpose/resolve/9ae9f970358db89e211b87c915f9535c6686d5ba/images/image_out.png', type: 'image' }],
  user: { username: 'comfyanonymous' },
  sourceUrl: 'https://huggingface.co/comfyanonymous/ControlNet-v1-1_fp16_safetensors',
  description: { zh: 'SD1.5 专用 OpenPose ControlNet v1.1，ComfyUI 可直接加载的 safetensors/FP16 转换版', en: 'SD1.5 OpenPose ControlNet v1.1, safetensors/FP16 conversion loadable directly by ComfyUI' },
  version: sd15PoseCnVersion,
  versions: [sd15PoseCnVersion],
}


const wan21VaeVersion: HuggingFaceVersion = {
  id: -10000112,
  name: 'bf16',
  baseModel: 'Wan Video 2.1',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template-Animation_Trajectory_Control_Wan_ATI-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '1ab9a32cc2c740f6e39d80d367ce5dcc28db8c71b79b28670546b8973e9d75f9',
  },
  file: {
    url: 'https://huggingface.co/Kijai/WanVideo_comfy/resolve/main/Wan2_1_VAE_bf16.safetensors',
    filename: 'Wan2_1_VAE_bf16.safetensors',
    modelType: 'vae',
    architecture: 'wan21',
    sizeBytes: 253806278,
    sha256: '1ab9a32cc2c740f6e39d80d367ce5dcc28db8c71b79b28670546b8973e9d75f9',
  },
}
const wan21VaeModel: HuggingFaceModel = {
  id: -100012,
  name: 'Wan 2.1 VAE BF16',
  type: 'VAE',
  metrics: {
    downloadCount: 1773916,
    thumbsUpCount: 2468,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template-Animation_Trajectory_Control_Wan_ATI-1.webp', type: 'image' }],
  user: { username: 'Kijai' },
  sourceUrl: 'https://huggingface.co/Kijai/WanVideo_comfy',
  description: { zh: 'Wan 2.1 官方 VAE (bf16 版), Wan 2.1/2.2 14B 视频生成通用', en: 'Wan 2.1 official VAE (bf16), for Wan 2.1/2.2 14B video generation' },
  version: wan21VaeVersion,
  versions: [wan21VaeVersion],
}

const fluxAeVaeVersion: HuggingFaceVersion = {
  id: -10000113,
  name: 'ae',
  baseModel: 'ZImageTurbo',
  images: [],
  trainedWords: [],
  hashes: {
    SHA256: 'afc8e28272cd15db3919bacdb6918ce9c1ed22e96cb12c4d5ed0fba823529e38',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/z_image_turbo/resolve/main/split_files/vae/ae.safetensors',
    filename: 'ae.safetensors',
    modelType: 'vae',
    architecture: 'zimage',
    sizeBytes: 335304388,
    sha256: 'afc8e28272cd15db3919bacdb6918ce9c1ed22e96cb12c4d5ed0fba823529e38',
  },
}
const fluxAeVaeModel: HuggingFaceModel = {
  id: -100013,
  name: 'Z-Image VAE',
  type: 'VAE',
  metrics: {
    downloadCount: 5204347,
    thumbsUpCount: 801,
  },
  images: [],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/z_image_turbo',
  description: { zh: 'Z-Image 专属 VAE (与 FLUX.1/Chroma 共用同一文件)', en: 'Dedicated VAE for Z-Image (same file shared with FLUX.1/Chroma)' },
  version: fluxAeVaeVersion,
  versions: [fluxAeVaeVersion],
}

const sdVaeFtMseVersion: HuggingFaceVersion = {
  id: -10000114,
  name: '840000',
  baseModel: 'SD 1.5',
  images: [{ url: 'https://huggingface.co/stabilityai/stable-diffusion-decoder-finetune/resolve/e21db4dc8d4f2675c2ffef479c4c893e83bceada/eval/ae-decoder-tuning-reconstructions/merged/00037_merged.png', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '735e4c3a447a3255760d7f86845f09f937809baa529c17370d83e4c3758f3c75',
  },
  file: {
    url: 'https://huggingface.co/stabilityai/sd-vae-ft-mse-original/resolve/main/vae-ft-mse-840000-ema-pruned.safetensors',
    filename: 'vae-ft-mse-840000-ema-pruned.safetensors',
    modelType: 'vae',
    architecture: 'sd15',
    sizeBytes: 334641190,
    sha256: '735e4c3a447a3255760d7f86845f09f937809baa529c17370d83e4c3758f3c75',
  },
}
const sdVaeFtMseModel: HuggingFaceModel = {
  id: -100014,
  name: 'SD 1.5/SDXL ft-MSE VAE',
  type: 'VAE',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 1420,
  },
  images: [{ url: 'https://huggingface.co/stabilityai/stable-diffusion-decoder-finetune/resolve/e21db4dc8d4f2675c2ffef479c4c893e83bceada/eval/ae-decoder-tuning-reconstructions/merged/00037_merged.png', type: 'image' }],
  user: { username: 'stabilityai' },
  sourceUrl: 'https://huggingface.co/stabilityai/sd-vae-ft-mse-original',
  description: { zh: 'SD 1.5/SDXL 通用微调 VAE (ft-MSE, 人物/细节重建更佳)', en: 'SD 1.5/SDXL general fine-tuned VAE (ft-MSE, better people/detail reconstruction)' },
  version: sdVaeFtMseVersion,
  versions: [sdVaeFtMseVersion],
}


const fluxClipLVersion: HuggingFaceVersion = {
  id: -10000115,
  name: 'clip_l',
  baseModel: 'Flux.1 D',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux1_krea_dev-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '660c6f5b1abae9dc498ac2d21e1347d2abdb0cf6c0c0c8576cd796491d9a6cdd',
  },
  file: {
    url: 'https://huggingface.co/comfyanonymous/flux_text_encoders/resolve/main/clip_l.safetensors',
    filename: 'clip_l.safetensors',
    modelType: 'text_encoders',
    architecture: 'flux',
    sizeBytes: 246144152,
    sha256: '660c6f5b1abae9dc498ac2d21e1347d2abdb0cf6c0c0c8576cd796491d9a6cdd',
  },
}
const fluxClipLModel: HuggingFaceModel = {
  id: -100015,
  name: 'CLIP-L',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 1383,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux1_krea_dev-1.webp', type: 'image' }],
  user: { username: 'comfyanonymous' },
  sourceUrl: 'https://huggingface.co/comfyanonymous/flux_text_encoders',
  description: { zh: 'CLIP-L 文本编码器, Flux 1 双 CLIP 之一 (HiDream / HunyuanVideo 2.0 共用)', en: 'CLIP-L text encoder, one of Flux 1\'s dual CLIPs (shared with HiDream / HunyuanVideo 2.0)' },
  version: fluxClipLVersion,
  versions: [fluxClipLVersion],
}

const fluxT5xxlFp8Version: HuggingFaceVersion = {
  id: -10000116,
  name: 'fp8_scaled',
  baseModel: 'Flux.1 D',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux_kontext_dev_basic-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'a498f0485dc9536735258018417c3fd7758dc3bccc0a645feaa472b34955557a',
  },
  file: {
    url: 'https://huggingface.co/comfyanonymous/flux_text_encoders/resolve/main/t5xxl_fp8_e4m3fn_scaled.safetensors',
    filename: 't5xxl_fp8_e4m3fn_scaled.safetensors',
    modelType: 'text_encoders',
    architecture: 'flux',
    sizeBytes: 5157348688,
    sha256: 'a498f0485dc9536735258018417c3fd7758dc3bccc0a645feaa472b34955557a',
  },
}
const fluxT5xxlFp8Model: HuggingFaceModel = {
  id: -100016,
  name: 'T5-XXL FP8 E4M3FN',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 1383,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux_kontext_dev_basic-1.webp', type: 'image' }],
  user: { username: 'comfyanonymous' },
  sourceUrl: 'https://huggingface.co/comfyanonymous/flux_text_encoders',
  description: { zh: 'T5-XXL FP8 文本编码器, Flux 1 双 CLIP 之一 (Chroma / HiDream 共用)', en: 'T5-XXL FP8 text encoder, one of Flux 1\'s dual CLIPs (shared with Chroma / HiDream)' },
  version: fluxT5xxlFp8Version,
  versions: [fluxT5xxlFp8Version],
}

const wanUmt5Version: HuggingFaceVersion = {
  id: -10000117,
  name: 'fp8_scaled',
  baseModel: 'Wan Video 2.2',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_chrono_edit_14B-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'c3355d30191f1f066b26d93fba017ae9809dce6c627dda5f6a66eaa651204f68',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/resolve/main/split_files/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors',
    filename: 'umt5_xxl_fp8_e4m3fn_scaled.safetensors',
    modelType: 'text_encoders',
    architecture: 'wan22',
    sizeBytes: 6735906897,
    sha256: 'c3355d30191f1f066b26d93fba017ae9809dce6c627dda5f6a66eaa651204f68',
  },
}
const wanUmt5Model: HuggingFaceModel = {
  id: -100017,
  name: 'UMT5 XXL FP8 E4M3FN',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 2264284,
    thumbsUpCount: 948,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_chrono_edit_14B-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged',
  description: { zh: 'UM-T5-XXL FP8 文本编码器, Wan 2.1/2.2 全系使用', en: 'UM-T5-XXL FP8 text encoder, used across Wan 2.1/2.2' },
  version: wanUmt5Version,
  versions: [wanUmt5Version],
}


const realEsrganVersion: HuggingFaceVersion = {
  id: -10000118,
  name: 'x4plus',
  baseModel: 'RealESRGAN',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_rob_realistic_2k_images_quick_variations-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '37f9a931c215f040aa6d50f711f2cb115f713c46df1d0d6469a8bd7bfe9a60bb',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Real-ESRGAN_repackaged/resolve/main/RealESRGAN_x4plus.safetensors',
    filename: 'RealESRGAN_x4plus.safetensors',
    modelType: 'upscale_models',
    architecture: 'realesrgan',
    sizeBytes: 66857836,
    sha256: '37f9a931c215f040aa6d50f711f2cb115f713c46df1d0d6469a8bd7bfe9a60bb',
  },
}
const realEsrganModel: HuggingFaceModel = {
  id: -100018,
  name: 'RealESRGAN X4',
  type: 'Upscaler',
  metrics: {
    downloadCount: 40396,
    thumbsUpCount: 24,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_rob_realistic_2k_images_quick_variations-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Real-ESRGAN_repackaged',
  description: { zh: 'Real-ESRGAN 4x 通用放大模型', en: 'Real-ESRGAN 4x general upscaler' },
  version: realEsrganVersion,
  versions: [realEsrganVersion],
}

const ultraSharpVersion: HuggingFaceVersion = {
  id: -10000119,
  name: '4x',
  baseModel: 'ESRGAN',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates_mjm_airt_machIne-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '36a340b5509b699d2c06cb445ddc1d3d39199ac734d889ed6d7915f60e05bcbc',
  },
  file: {
    url: 'https://huggingface.co/Kim2091/UltraSharp/resolve/main/4x-UltraSharp.safetensors',
    filename: '4x-UltraSharp.safetensors',
    modelType: 'upscale_models',
    architecture: 'esrgan',
    sizeBytes: 66864028,
    sha256: '36a340b5509b699d2c06cb445ddc1d3d39199ac734d889ed6d7915f60e05bcbc',
  },
}
const ultraSharpModel: HuggingFaceModel = {
  id: -100019,
  name: '4x-UltraSharp',
  type: 'Upscaler',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 63,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates_mjm_airt_machIne-1.webp', type: 'image' }],
  user: { username: 'Kim2091' },
  sourceUrl: 'https://huggingface.co/Kim2091/UltraSharp',
  description: { zh: '4x 通用放大模型 (ESRGAN), 擅长 JPEG 压缩图', en: '4x general upscaler (ESRGAN), good with JPEG-compressed images' },
  version: ultraSharpVersion,
  versions: [ultraSharpVersion],
}


const dreamShaper8PrunedVersion: HuggingFaceVersion = {
  id: -10000120,
  name: 'v1.0',
  baseModel: 'SD 1.5',
  images: [{ url: 'https://huggingface.co/Lykon/DreamShaper/resolve/main/1.png', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '879db523c30d3b9017143d56705015e15a2cb5628762c11d086fed9538abd7fd',
  },
  file: {
    url: 'https://huggingface.co/Lykon/DreamShaper/resolve/main/DreamShaper_8_pruned.safetensors',
    filename: 'DreamShaper_8_pruned.safetensors',
    modelType: 'checkpoints',
    architecture: 'sd15',
    sizeBytes: 2132625894,
    sha256: '879db523c30d3b9017143d56705015e15a2cb5628762c11d086fed9538abd7fd',
  },
}

const dreamShaper8PrunedModel: HuggingFaceModel = {
  id: -100020,
  name: 'DreamShaper 8 Pruned',
  type: 'Checkpoint',
  metrics: {
    downloadCount: 219519,
    thumbsUpCount: 1014,
  },
  images: [{ url: 'https://huggingface.co/Lykon/DreamShaper/resolve/main/1.png', type: 'image' }],
  user: { username: 'Lykon' },
  sourceUrl: 'https://huggingface.co/Lykon/DreamShaper',
  description: { zh: 'DreamShaper 8, 经典 SD1.5 通用文生图整合包 (剪枝版)', en: 'DreamShaper 8, classic general-purpose SD1.5 text-to-image checkpoint (pruned)' },
  version: dreamShaper8PrunedVersion,
  versions: [dreamShaper8PrunedVersion],
}

const juggernautXLV9RunDiffusionPhotoV2Version: HuggingFaceVersion = {
  id: -10000121,
  name: 'v1.0',
  baseModel: 'SDXL 1.0',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates_hellorob_facegen_skindetail_upscale-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'c9e3e68f89b8e38689e1097d4be4573cf308de4e3fd044c64ca697bdb4aa8bca',
  },
  file: {
    url: 'https://huggingface.co/RunDiffusion/Juggernaut-XL-v9/resolve/main/Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors',
    filename: 'Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors',
    modelType: 'checkpoints',
    architecture: 'sdxl',
    sizeBytes: 7105348188,
    sha256: 'c9e3e68f89b8e38689e1097d4be4573cf308de4e3fd044c64ca697bdb4aa8bca',
  },
}

const juggernautXLV9RunDiffusionPhotoV2Model: HuggingFaceModel = {
  id: -100021,
  name: 'Juggernaut XL V9 RunDiffusionPhoto V2',
  type: 'Checkpoint',
  metrics: {
    downloadCount: 176075,
    thumbsUpCount: 400,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates_hellorob_facegen_skindetail_upscale-1.webp', type: 'image' }],
  user: { username: 'RunDiffusion' },
  sourceUrl: 'https://huggingface.co/RunDiffusion/Juggernaut-XL-v9',
  description: { zh: 'Juggernaut XL V9, SDXL 写实人像/摄影风格整合包', en: 'Juggernaut XL V9, SDXL photorealistic portrait/photography checkpoint' },
  version: juggernautXLV9RunDiffusionPhotoV2Version,
  versions: [juggernautXLV9RunDiffusionPhotoV2Version],
}

const netaYumev35PretrainedAllInOneVersion: HuggingFaceVersion = {
  id: -10000122,
  name: 'v1.0',
  baseModel: 'Lumina',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_netayume_lumina_t2i-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '4125cb490996ea85c8e3ba242866da02efd83a6a2c079dc8924a95eaa8327a44',
  },
  file: {
    url: 'https://huggingface.co/duongve/NetaYume-Lumina-Image-2.0/resolve/main/NetaYumev35_pretrained_all_in_one.safetensors',
    filename: 'NetaYumev35_pretrained_all_in_one.safetensors',
    modelType: 'checkpoints',
    architecture: 'lumina2',
    sizeBytes: 10620231237,
    sha256: '4125cb490996ea85c8e3ba242866da02efd83a6a2c079dc8924a95eaa8327a44',
  },
}

const netaYumev35PretrainedAllInOneModel: HuggingFaceModel = {
  id: -100022,
  name: 'NetaYumev35 Pretrained All In One',
  type: 'Checkpoint',
  metrics: {
    downloadCount: 20341,
    thumbsUpCount: 72,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_netayume_lumina_t2i-1.webp', type: 'image' }],
  user: { username: 'duongve' },
  sourceUrl: 'https://huggingface.co/duongve/NetaYume-Lumina-Image-2.0',
  description: { zh: 'NetaYume, 基于 Lumina Image 2.0 的动漫风格文生图整合包 (内置 Gemma2 TE + Flux VAE)', en: 'NetaYume, anime-style Lumina Image 2.0 checkpoint (bundled Gemma2 TE + Flux VAE)' },
  version: netaYumev35PretrainedAllInOneVersion,
  versions: [netaYumev35PretrainedAllInOneVersion],
}

const flux1SchnellFp8Version: HuggingFaceVersion = {
  id: -10000123,
  name: 'v1.0',
  baseModel: 'Flux.1 S',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux_schnell-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'ead426278b49030e9da5df862994f25ce94ab2ee4df38b556ddddb3db093bf72',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/flux1-schnell/resolve/main/flux1-schnell-fp8.safetensors',
    filename: 'flux1-schnell-fp8.safetensors',
    modelType: 'checkpoints',
    architecture: 'flux',
    sizeBytes: 17236328572,
    sha256: 'ead426278b49030e9da5df862994f25ce94ab2ee4df38b556ddddb3db093bf72',
  },
}

const flux1SchnellFp8Model: HuggingFaceModel = {
  id: -100023,
  name: 'Flux.1 Schnell FP8',
  type: 'Checkpoint',
  metrics: {
    downloadCount: 197260,
    thumbsUpCount: 272,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux_schnell-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/flux1-schnell',
  description: { zh: 'Flux.1 schnell FP8 量化整合包, 少步数快速文生图', en: 'Flux.1 schnell FP8 quantized checkpoint, few-step fast text-to-image' },
  version: flux1SchnellFp8Version,
  versions: [flux1SchnellFp8Version],
}

const hidreamO1ImageBf16Version: HuggingFaceVersion = {
  id: -10000124,
  name: 'v1.0',
  baseModel: 'HiDream-O1',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_hidream_o1-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '0520134a47e5b2bacea25804b2a6021413eb95945344b5a953aa14170edff1aa',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/HiDream-O1-Image/resolve/main/checkpoints/hidream_o1_image_bf16.safetensors',
    filename: 'hidream_o1_image_bf16.safetensors',
    modelType: 'checkpoints',
    architecture: 'hidream',
    sizeBytes: 16365209824,
    sha256: '0520134a47e5b2bacea25804b2a6021413eb95945344b5a953aa14170edff1aa',
  },
}

const hidreamO1ImageBf16Model: HuggingFaceModel = {
  id: -100024,
  name: 'HiDream O1 Image BF16',
  type: 'Checkpoint',
  metrics: {
    downloadCount: 43034,
    thumbsUpCount: 77,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_hidream_o1-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/HiDream-O1-Image',
  description: { zh: 'HiDream-O1 Image bf16, 通用文生图/图生图', en: 'HiDream-O1 Image bf16, general text-to-image/image-to-image' },
  version: hidreamO1ImageBf16Version,
  versions: [hidreamO1ImageBf16Version],
}

const hidreamO1ImageDevFp8ScaledVersion: HuggingFaceVersion = {
  id: -10000125,
  name: 'v1.0',
  baseModel: 'HiDream-O1',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_hidream_o1_dev-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '7cbf53a475e0a13f92f2ec08bcffdb9b9de4305ef3b6f35cdd784d09dcd8d0cc',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/HiDream-O1-Image/resolve/main/checkpoints/hidream_o1_image_dev_fp8_scaled.safetensors',
    filename: 'hidream_o1_image_dev_fp8_scaled.safetensors',
    modelType: 'checkpoints',
    architecture: 'hidream',
    sizeBytes: 8067535296,
    sha256: '7cbf53a475e0a13f92f2ec08bcffdb9b9de4305ef3b6f35cdd784d09dcd8d0cc',
  },
}

const hidreamO1ImageDevFp8ScaledModel: HuggingFaceModel = {
  id: -100025,
  name: 'HiDream O1 Image Dev FP8',
  type: 'Checkpoint',
  metrics: {
    downloadCount: 43034,
    thumbsUpCount: 77,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_hidream_o1_dev-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/HiDream-O1-Image',
  description: { zh: 'HiDream-O1 Image Dev FP8 缩放版, 低显存文生图', en: 'HiDream-O1 Image Dev FP8 scaled variant, low-VRAM text-to-image' },
  version: hidreamO1ImageDevFp8ScaledVersion,
  versions: [hidreamO1ImageDevFp8ScaledVersion],
}

const juggernautXLV9Rdphoto2LightningVersion: HuggingFaceVersion = {
  id: -10000126,
  name: 'v1.0',
  baseModel: 'SDXL Lightning',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/utility_image_upscale_supir-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'c8df560d2992ac04299412be6a36fa53a4e7a1b74f27b94867ad3f84f4b425a5',
  },
  file: {
    url: 'https://huggingface.co/AiWise/Juggernaut-XL-V9-GE-RDPhoto2-Lightning_4S/resolve/main/juggernautXL_v9Rdphoto2Lightning.safetensors',
    filename: 'juggernautXL_v9Rdphoto2Lightning.safetensors',
    modelType: 'checkpoints',
    architecture: 'sdxl',
    sizeBytes: 7105348284,
    sha256: 'c8df560d2992ac04299412be6a36fa53a4e7a1b74f27b94867ad3f84f4b425a5',
  },
}

const juggernautXLV9Rdphoto2LightningModel: HuggingFaceModel = {
  id: -100026,
  name: 'JuggernautXL V9Rdphoto2Lightning',
  type: 'Checkpoint',
  metrics: {
    downloadCount: 7078,
    thumbsUpCount: 16,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/utility_image_upscale_supir-1.webp', type: 'image' }],
  user: { username: 'AiWise' },
  sourceUrl: 'https://huggingface.co/AiWise/Juggernaut-XL-V9-GE-RDPhoto2-Lightning_4S',
  description: { zh: 'Juggernaut XL V9 RDPhoto2 Lightning, SDXL 4步超快写实生图', en: 'Juggernaut XL V9 RDPhoto2 Lightning, SDXL 4-step ultra-fast photorealistic generation' },
  version: juggernautXLV9Rdphoto2LightningVersion,
  versions: [juggernautXLV9Rdphoto2LightningVersion],
}

const ltx219bDevFp8Version: HuggingFaceVersion = {
  id: -10000127,
  name: 'v1.0',
  baseModel: 'LTXV2',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_canny_to_video-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '8a67e709b6d1adc061cb19921887a5c15754178199e45801a04310e9b522760d',
  },
  file: {
    url: 'https://huggingface.co/Lightricks/LTX-2/resolve/main/ltx-2-19b-dev-fp8.safetensors',
    filename: 'ltx-2-19b-dev-fp8.safetensors',
    modelType: 'checkpoints',
    architecture: 'ltxv',
    sizeBytes: 27078716018,
    sha256: '8a67e709b6d1adc061cb19921887a5c15754178199e45801a04310e9b522760d',
  },
}

const ltx219bDevFp8Model: HuggingFaceModel = {
  id: -100027,
  name: 'LTX-2 19B Dev FP8',
  type: 'Checkpoint',
  metrics: {
    downloadCount: 412193,
    thumbsUpCount: 1769,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_canny_to_video-1.webp', type: 'image' }],
  user: { username: 'Lightricks' },
  sourceUrl: 'https://huggingface.co/Lightricks/LTX-2',
  description: { zh: 'LTX-2 19B dev FP8, 音视频联合生成 (图/文生视频+音频)', en: 'LTX-2 19B dev FP8, joint audio-video generation (image/text to video + audio)' },
  version: ltx219bDevFp8Version,
  versions: [ltx219bDevFp8Version],
}

const ltx219bDevVersion: HuggingFaceVersion = {
  id: -10000128,
  name: 'v1.0',
  baseModel: 'LTXV2',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_i2v_lora-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '4a51e70aad660e55648d6f0b8af15c8acaaffc06e2a4ae7c7cb01ede701981a8',
  },
  file: {
    url: 'https://huggingface.co/Lightricks/LTX-2/resolve/main/ltx-2-19b-dev.safetensors',
    filename: 'ltx-2-19b-dev.safetensors',
    modelType: 'checkpoints',
    architecture: 'ltxv',
    sizeBytes: 43285058242,
    sha256: '4a51e70aad660e55648d6f0b8af15c8acaaffc06e2a4ae7c7cb01ede701981a8',
  },
}

const ltx219bDevModel: HuggingFaceModel = {
  id: -100028,
  name: 'LTX-2 19B Dev',
  type: 'Checkpoint',
  metrics: {
    downloadCount: 412193,
    thumbsUpCount: 1769,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_i2v_lora-1.webp', type: 'image' }],
  user: { username: 'Lightricks' },
  sourceUrl: 'https://huggingface.co/Lightricks/LTX-2',
  description: { zh: 'LTX-2 19B dev bf16 完整版, 音视频联合生成', en: 'LTX-2 19B dev bf16 full version, joint audio-video generation' },
  version: ltx219bDevVersion,
  versions: [ltx219bDevVersion],
}

const ltx219bDistilledVersion: HuggingFaceVersion = {
  id: -10000129,
  name: 'v1.0',
  baseModel: 'LTXV2',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_canny_to_video-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'c4006d689061cde0967b9d96eaf44253ff08f5de0c78e5fa1331a763cd03ee28',
  },
  file: {
    url: 'https://huggingface.co/Lightricks/LTX-2/resolve/main/ltx-2-19b-distilled.safetensors',
    filename: 'ltx-2-19b-distilled.safetensors',
    modelType: 'checkpoints',
    architecture: 'ltxv',
    sizeBytes: 43285058186,
    sha256: 'c4006d689061cde0967b9d96eaf44253ff08f5de0c78e5fa1331a763cd03ee28',
  },
}

const ltx219bDistilledModel: HuggingFaceModel = {
  id: -100029,
  name: 'LTX-2 19B Distilled',
  type: 'Checkpoint',
  metrics: {
    downloadCount: 412193,
    thumbsUpCount: 1769,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_canny_to_video-1.webp', type: 'image' }],
  user: { username: 'Lightricks' },
  sourceUrl: 'https://huggingface.co/Lightricks/LTX-2',
  description: { zh: 'LTX-2 19B distilled, 8步蒸馏版音视频生成', en: 'LTX-2 19B distilled, 8-step distilled audio-video generation' },
  version: ltx219bDistilledVersion,
  versions: [ltx219bDistilledVersion],
}

const ltx2322bDevFp8Version: HuggingFaceVersion = {
  id: -10000130,
  name: 'v1.0',
  baseModel: 'LTXV 2.3',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_image_speech_to_video-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '28606c5b5a06ce56f896d4dfcb20f212739e07a68fbe48e53638188449d26450',
  },
  file: {
    url: 'https://huggingface.co/Lightricks/LTX-2.3-fp8/resolve/main/ltx-2.3-22b-dev-fp8.safetensors',
    filename: 'ltx-2.3-22b-dev-fp8.safetensors',
    modelType: 'checkpoints',
    architecture: 'ltxv',
    sizeBytes: 29145431166,
    sha256: '28606c5b5a06ce56f896d4dfcb20f212739e07a68fbe48e53638188449d26450',
  },
}

const ltx2322bDevFp8Model: HuggingFaceModel = {
  id: -100030,
  name: 'LTX-2.3 22B Dev FP8',
  type: 'Checkpoint',
  metrics: {
    downloadCount: 790093,
    thumbsUpCount: 129,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_image_speech_to_video-1.webp', type: 'image' }],
  user: { username: 'Lightricks' },
  sourceUrl: 'https://huggingface.co/Lightricks/LTX-2.3-fp8',
  description: { zh: 'LTX-2.3 22B dev FP8, 高质量音视频联合生成', en: 'LTX-2.3 22B dev FP8, high-quality joint audio-video generation' },
  version: ltx2322bDevFp8Version,
  versions: [ltx2322bDevFp8Version],
}

const ltx2322bDevVersion: HuggingFaceVersion = {
  id: -10000131,
  name: 'v1.0',
  baseModel: 'LTXV 2.3',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_ltx2_3_lora_remove_subtitles_from_video-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '7ab7225325bc403448ea84b6db2269811a880e5118cd2ee2b6282a93d585016f',
  },
  file: {
    url: 'https://huggingface.co/Lightricks/LTX-2.3/resolve/main/ltx-2.3-22b-dev.safetensors',
    filename: 'ltx-2.3-22b-dev.safetensors',
    modelType: 'checkpoints',
    architecture: 'ltxv',
    sizeBytes: 46149344974,
    sha256: '7ab7225325bc403448ea84b6db2269811a880e5118cd2ee2b6282a93d585016f',
  },
}

const ltx2322bDevModel: HuggingFaceModel = {
  id: -100031,
  name: 'LTX-2.3 22B Dev',
  type: 'Checkpoint',
  metrics: {
    downloadCount: 1884441,
    thumbsUpCount: 1761,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_ltx2_3_lora_remove_subtitles_from_video-1.webp', type: 'image' }],
  user: { username: 'Lightricks' },
  sourceUrl: 'https://huggingface.co/Lightricks/LTX-2.3',
  description: { zh: 'LTX-2.3 22B dev bf16 完整版, 高质量音视频联合生成', en: 'LTX-2.3 22B dev bf16 full version, high-quality joint audio-video generation' },
  version: ltx2322bDevVersion,
  versions: [ltx2322bDevVersion],
}

const ltx2322bDistilledFp8Version: HuggingFaceVersion = {
  id: -10000132,
  name: 'v1.0',
  baseModel: 'LTXV 2.3',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_ltx2_3_style_transition-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'd9646b6f2d5c42d337b23671634c43bfeece6989644f51b4a3aa088465ccd3b2',
  },
  file: {
    url: 'https://huggingface.co/Lightricks/LTX-2.3-fp8/resolve/main/ltx-2.3-22b-distilled-fp8.safetensors',
    filename: 'ltx-2.3-22b-distilled-fp8.safetensors',
    modelType: 'checkpoints',
    architecture: 'ltxv',
    sizeBytes: 29531884062,
    sha256: 'd9646b6f2d5c42d337b23671634c43bfeece6989644f51b4a3aa088465ccd3b2',
  },
}

const ltx2322bDistilledFp8Model: HuggingFaceModel = {
  id: -100032,
  name: 'LTX-2.3 22B Distilled FP8',
  type: 'Checkpoint',
  metrics: {
    downloadCount: 790093,
    thumbsUpCount: 129,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_ltx2_3_style_transition-1.webp', type: 'image' }],
  user: { username: 'Lightricks' },
  sourceUrl: 'https://huggingface.co/Lightricks/LTX-2.3-fp8',
  description: { zh: 'LTX-2.3 22B distilled FP8, 8步蒸馏版音视频生成', en: 'LTX-2.3 22B distilled FP8, 8-step distilled audio-video generation' },
  version: ltx2322bDistilledFp8Version,
  versions: [ltx2322bDistilledFp8Version],
}

const ltxVideo2bV095Version: HuggingFaceVersion = {
  id: -10000133,
  name: 'v1.0',
  baseModel: 'LTXV',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/ltxv_image_to_video-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '720d15c9f19f7d0f6b2a92bbbc34410e2cfb2f6856a100b38f734fbf973d4adf',
  },
  file: {
    url: 'https://huggingface.co/Lightricks/LTX-Video/resolve/main/ltx-video-2b-v0.9.5.safetensors',
    filename: 'ltx-video-2b-v0.9.5.safetensors',
    modelType: 'checkpoints',
    architecture: 'ltxv',
    sizeBytes: 6340729500,
    sha256: '720d15c9f19f7d0f6b2a92bbbc34410e2cfb2f6856a100b38f734fbf973d4adf',
  },
}

const ltxVideo2bV095Model: HuggingFaceModel = {
  id: -100033,
  name: 'LTX-Video 2B V0.9.5',
  type: 'Checkpoint',
  metrics: {
    downloadCount: 547210,
    thumbsUpCount: 2253,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/ltxv_image_to_video-1.webp', type: 'image' }],
  user: { username: 'Lightricks' },
  sourceUrl: 'https://huggingface.co/Lightricks/LTX-Video',
  description: { zh: 'LTX-Video 2B v0.9.5, 实时图生视频', en: 'LTX-Video 2B v0.9.5, real-time image-to-video' },
  version: ltxVideo2bV095Version,
  versions: [ltxVideo2bV095Version],
}

const ltxVideo2bV09Version: HuggingFaceVersion = {
  id: -10000134,
  name: 'v1.0',
  baseModel: 'LTXV',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/ltxv_text_to_video-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '45369c2ae94e3949b127ef99ca9fe173b077f1ca0fecf8185e4115afcbc09581',
  },
  file: {
    url: 'https://huggingface.co/Lightricks/LTX-Video/resolve/main/ltx-video-2b-v0.9.safetensors',
    filename: 'ltx-video-2b-v0.9.safetensors',
    modelType: 'checkpoints',
    architecture: 'ltxv',
    sizeBytes: 9370442108,
    sha256: '45369c2ae94e3949b127ef99ca9fe173b077f1ca0fecf8185e4115afcbc09581',
  },
}

const ltxVideo2bV09Model: HuggingFaceModel = {
  id: -100034,
  name: 'LTX-Video 2B V0.9',
  type: 'Checkpoint',
  metrics: {
    downloadCount: 547210,
    thumbsUpCount: 2253,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/ltxv_text_to_video-1.webp', type: 'image' }],
  user: { username: 'Lightricks' },
  sourceUrl: 'https://huggingface.co/Lightricks/LTX-Video',
  description: { zh: 'LTX-Video 2B v0.9, 实时文生视频', en: 'LTX-Video 2B v0.9, real-time text-to-video' },
  version: ltxVideo2bV09Version,
  versions: [ltxVideo2bV09Version],
}

const sd35LargeFp8ScaledVersion: HuggingFaceVersion = {
  id: -10000135,
  name: 'v1.0',
  baseModel: 'SD 3.5 Large',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/sd3.5_large_blur-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '5ad94d6f951556b1ab6b75930fd4effbafaf3130fe9df440e7f2d05a220dd1be',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/stable-diffusion-3.5-fp8/resolve/main/sd3.5_large_fp8_scaled.safetensors',
    filename: 'sd3.5_large_fp8_scaled.safetensors',
    modelType: 'checkpoints',
    architecture: 'sd3',
    sizeBytes: 14934922866,
    sha256: '5ad94d6f951556b1ab6b75930fd4effbafaf3130fe9df440e7f2d05a220dd1be',
  },
}

const sd35LargeFp8ScaledModel: HuggingFaceModel = {
  id: -100035,
  name: 'SD 3.5 Large FP8',
  type: 'Checkpoint',
  metrics: {
    downloadCount: 59574,
    thumbsUpCount: 233,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/sd3.5_large_blur-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/stable-diffusion-3.5-fp8',
  description: { zh: 'SD3.5 Large FP8 整合包 (内置文本编码器), 高质量文生图', en: 'SD3.5 Large FP8 checkpoint (bundled text encoders), high-quality text-to-image' },
  version: sd35LargeFp8ScaledVersion,
  versions: [sd35LargeFp8ScaledVersion],
}

const sdXlRefiner10Version: HuggingFaceVersion = {
  id: -10000136,
  name: 'v1.0',
  baseModel: 'SDXL 1.0',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/sdxl_refiner_prompt_example-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '7440042bbdc8a24813002c09b6b69b64dc90fded4472613437b7f55f9b7d9c5f',
  },
  file: {
    url: 'https://huggingface.co/stabilityai/stable-diffusion-xl-refiner-1.0/resolve/main/sd_xl_refiner_1.0.safetensors',
    filename: 'sd_xl_refiner_1.0.safetensors',
    modelType: 'checkpoints',
    architecture: 'sdxl',
    sizeBytes: 6075981930,
    sha256: '7440042bbdc8a24813002c09b6b69b64dc90fded4472613437b7f55f9b7d9c5f',
  },
}

const sdXlRefiner10Model: HuggingFaceModel = {
  id: -100036,
  name: 'SDXL Refiner 1.0',
  type: 'Checkpoint',
  metrics: {
    downloadCount: 119760,
    thumbsUpCount: 2059,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/sdxl_refiner_prompt_example-1.webp', type: 'image' }],
  user: { username: 'stabilityai' },
  sourceUrl: 'https://huggingface.co/stabilityai/stable-diffusion-xl-refiner-1.0',
  description: { zh: 'SDXL 1.0 refiner, 配合 base 精修图像细节', en: 'SDXL 1.0 refiner, refines image detail on top of the base' },
  version: sdXlRefiner10Version,
  versions: [sdXlRefiner10Version],
}

const sdXlTurbo10Fp16Version: HuggingFaceVersion = {
  id: -10000137,
  name: 'v1.0',
  baseModel: 'SDXL Turbo',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/sdxlturbo_example-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'e869ac7d6942cb327d68d5ed83a40447aadf20e0c3358d98b2cc9e270db0da26',
  },
  file: {
    url: 'https://huggingface.co/stabilityai/sdxl-turbo/resolve/main/sd_xl_turbo_1.0_fp16.safetensors',
    filename: 'sd_xl_turbo_1.0_fp16.safetensors',
    modelType: 'checkpoints',
    architecture: 'sdxl',
    sizeBytes: 6938081905,
    sha256: 'e869ac7d6942cb327d68d5ed83a40447aadf20e0c3358d98b2cc9e270db0da26',
  },
}

const sdXlTurbo10Fp16Model: HuggingFaceModel = {
  id: -100037,
  name: 'SDXL Turbo 1.0 FP16',
  type: 'Checkpoint',
  metrics: {
    downloadCount: 1115308,
    thumbsUpCount: 2613,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/sdxlturbo_example-1.webp', type: 'image' }],
  user: { username: 'stabilityai' },
  sourceUrl: 'https://huggingface.co/stabilityai/sdxl-turbo',
  description: { zh: 'SDXL Turbo, 1-4步极速文生图', en: 'SDXL Turbo, 1-4 step ultra-fast text-to-image' },
  version: sdXlTurbo10Fp16Version,
  versions: [sdXlTurbo10Fp16Version],
}

const svdXtVersion: HuggingFaceVersion = {
  id: -10000138,
  name: 'v1.0',
  baseModel: 'SVD XT',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/txt_to_image_to_video-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'b2652c23d64a1da5f14d55011b9b6dce55f2e72e395719f1cd1f8a079b00a451',
  },
  file: {
    url: 'https://huggingface.co/stabilityai/stable-video-diffusion-img2vid-xt/resolve/main/svd_xt.safetensors',
    filename: 'svd_xt.safetensors',
    modelType: 'checkpoints',
    architecture: 'svd',
    sizeBytes: 9559625980,
    sha256: 'b2652c23d64a1da5f14d55011b9b6dce55f2e72e395719f1cd1f8a079b00a451',
  },
}

const svdXtModel: HuggingFaceModel = {
  id: -100038,
  name: 'SVD XT',
  type: 'Checkpoint',
  metrics: {
    downloadCount: 172794,
    thumbsUpCount: 3372,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/txt_to_image_to_video-1.webp', type: 'image' }],
  user: { username: 'stabilityai' },
  sourceUrl: 'https://huggingface.co/stabilityai/stable-video-diffusion-img2vid-xt',
  description: { zh: 'Stable Video Diffusion XT, 图生视频 (25帧)', en: 'Stable Video Diffusion XT, image-to-video (25 frames)' },
  version: svdXtVersion,
  versions: [svdXtVersion],
}

const chroma1HDFp8mixedVersion: HuggingFaceVersion = {
  id: -10000139,
  name: 'v1.0',
  baseModel: 'Chroma',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_chroma_text_to_image-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'a2928ca6075f308f4d5e2182e2b96120fa8ad270ec6ea9b1b5c724c85c49a575',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Chroma1-HD_repackaged/resolve/main/split_files/diffusion_models/Chroma1-HD-fp8mixed.safetensors',
    filename: 'Chroma1-HD-fp8mixed.safetensors',
    modelType: 'diffusion_models',
    architecture: 'chroma',
    sizeBytes: 9193379316,
    sha256: 'a2928ca6075f308f4d5e2182e2b96120fa8ad270ec6ea9b1b5c724c85c49a575',
  },
}

const chroma1HDFp8mixedModel: HuggingFaceModel = {
  id: -100039,
  name: 'Chroma 1 HD FP8 Mixed',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 10399,
    thumbsUpCount: 7,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_chroma_text_to_image-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Chroma1-HD_repackaged',
  description: { zh: 'Chroma1 HD 文生图 fp8 混合精度', en: 'Chroma1 HD text-to-image, fp8 mixed precision' },
  version: chroma1HDFp8mixedVersion,
  versions: [chroma1HDFp8mixedVersion],
}

const fireRedImageEdit11TransformerVersion: HuggingFaceVersion = {
  id: -10000140,
  name: 'v1.0',
  baseModel: 'FireRed',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_firered_image_edit1_1-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '004b0326de38ffee22f104048d64670cfdf17c6f53a7349d9cd69d089505e219',
  },
  file: {
    url: 'https://huggingface.co/FireRedTeam/FireRed-Image-Edit-1.1-ComfyUI/resolve/main/FireRed-Image-Edit-1.1-transformer.safetensors',
    filename: 'FireRed-Image-Edit-1.1-transformer.safetensors',
    modelType: 'diffusion_models',
    architecture: 'firered',
    sizeBytes: 40861031488,
    sha256: '004b0326de38ffee22f104048d64670cfdf17c6f53a7349d9cd69d089505e219',
  },
}

const fireRedImageEdit11TransformerModel: HuggingFaceModel = {
  id: -100040,
  name: 'FireRed-Image-Edit 1.1 Transformer',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 15346,
    thumbsUpCount: 125,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_firered_image_edit1_1-1.webp', type: 'image' }],
  user: { username: 'FireRedTeam' },
  sourceUrl: 'https://huggingface.co/FireRedTeam/FireRed-Image-Edit-1.1-ComfyUI',
  description: { zh: 'FireRed Image Edit 1.1 通用图像编辑 transformer', en: 'FireRed Image Edit 1.1 general image-editing transformer' },
  version: fireRedImageEdit11TransformerVersion,
  versions: [fireRedImageEdit11TransformerVersion],
}

const newBieImageExp01Bf16Version: HuggingFaceVersion = {
  id: -10000141,
  name: 'v1.0',
  baseModel: 'NewBie',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_newbieimage_exp0_1-t2i-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'b8ed0f26c0b90b70a5a2ef0f69041529af7fbfef206f773c07d6cd1d56d77ef8',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/NewBie-image-Exp0.1_repackaged/resolve/main/split_files/diffusion_models/NewBie-Image-Exp0.1-bf16.safetensors',
    filename: 'NewBie-Image-Exp0.1-bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'newbie',
    sizeBytes: 6973329400,
    sha256: 'b8ed0f26c0b90b70a5a2ef0f69041529af7fbfef206f773c07d6cd1d56d77ef8',
  },
}

const newBieImageExp01Bf16Model: HuggingFaceModel = {
  id: -100041,
  name: 'NewBie Image Exp0.1 BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 29840,
    thumbsUpCount: 16,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_newbieimage_exp0_1-t2i-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/NewBie-image-Exp0.1_repackaged',
  description: { zh: 'NewBie Image Exp0.1 文生图', en: 'NewBie Image Exp0.1 text-to-image' },
  version: newBieImageExp01Bf16Version,
  versions: [newBieImageExp01Bf16Version],
}

const wan21WanMoveFp8ScaledE4m3fnKJVersion: HuggingFaceVersion = {
  id: -10000142,
  name: 'v1.0',
  baseModel: 'Wan Video 14B i2v',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates_rob_wan_ati_motion_control-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '88aa449ce87dae29f3e6c1ec1c6107ba1a2d5057e6547ac1720d75c71eac32e9',
  },
  file: {
    url: 'https://huggingface.co/Kijai/WanVideo_comfy_fp8_scaled/resolve/main/WanMove/Wan21-WanMove_fp8_scaled_e4m3fn_KJ.safetensors',
    filename: 'Wan21-WanMove_fp8_scaled_e4m3fn_KJ.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan21',
    sizeBytes: 16402832658,
    sha256: '88aa449ce87dae29f3e6c1ec1c6107ba1a2d5057e6547ac1720d75c71eac32e9',
  },
}

const wan21WanMoveFp8ScaledE4m3fnKJModel: HuggingFaceModel = {
  id: -100042,
  name: 'Wan 2.1 WanMove FP8 E4M3FN KJ',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 494440,
    thumbsUpCount: 725,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates_rob_wan_ati_motion_control-1.webp', type: 'image' }],
  user: { username: 'Kijai' },
  sourceUrl: 'https://huggingface.co/Kijai/WanVideo_comfy_fp8_scaled',
  description: { zh: 'Wan 2.1 WanMove 运动控制模型 (i2v 架构)', en: 'Wan 2.1 WanMove motion-control model (i2v architecture)' },
  version: wan21WanMoveFp8ScaledE4m3fnKJVersion,
  versions: [wan21WanMoveFp8ScaledE4m3fnKJVersion],
}

const wan21I2V14B480pFp8E4m3fnScaledKJVersion: HuggingFaceVersion = {
  id: -10000143,
  name: 'v1.0',
  baseModel: 'Wan Video 14B i2v',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_1_infinitetalk-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '2ff922282cd84589702e6e8c26e083d1160bfc2b217dd44e1ae2688441dc495d',
  },
  file: {
    url: 'https://huggingface.co/Kijai/WanVideo_comfy_fp8_scaled/resolve/main/I2V/Wan2_1-I2V-14B-480p_fp8_e4m3fn_scaled_KJ.safetensors',
    filename: 'Wan2_1-I2V-14B-480p_fp8_e4m3fn_scaled_KJ.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan21',
    sizeBytes: 16643349018,
    sha256: '2ff922282cd84589702e6e8c26e083d1160bfc2b217dd44e1ae2688441dc495d',
  },
}

const wan21I2V14B480pFp8E4m3fnScaledKJModel: HuggingFaceModel = {
  id: -100043,
  name: 'Wan 2.1 I2V 14B 480p FP8 E4M3FN KJ',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 494440,
    thumbsUpCount: 725,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_1_infinitetalk-1.webp', type: 'image' }],
  user: { username: 'Kijai' },
  sourceUrl: 'https://huggingface.co/Kijai/WanVideo_comfy_fp8_scaled',
  description: { zh: 'Wan 2.1 i2v 480p 14B 图生视频', en: 'Wan 2.1 i2v 480p 14B image-to-video' },
  version: wan21I2V14B480pFp8E4m3fnScaledKJVersion,
  versions: [wan21I2V14B480pFp8E4m3fnScaledKJVersion],
}

const wan21I2VATI14BFp8E4m3fnVersion: HuggingFaceVersion = {
  id: -10000144,
  name: 'v1.0',
  baseModel: 'Wan Video 14B i2v',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template-Animation_Trajectory_Control_Wan_ATI-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '9f5e44de79dfec7cb78a92d1b85d61cec68b950ac3b458ee7b4d8102bbc45ab0',
  },
  file: {
    url: 'https://huggingface.co/Kijai/WanVideo_comfy/resolve/main/Wan2_1-I2V-ATI-14B_fp8_e4m3fn.safetensors',
    filename: 'Wan2_1-I2V-ATI-14B_fp8_e4m3fn.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan21',
    sizeBytes: 17135435696,
    sha256: '9f5e44de79dfec7cb78a92d1b85d61cec68b950ac3b458ee7b4d8102bbc45ab0',
  },
}

const wan21I2VATI14BFp8E4m3fnModel: HuggingFaceModel = {
  id: -100044,
  name: 'Wan 2.1 I2V ATI 14B FP8 E4M3FN',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 1773916,
    thumbsUpCount: 2468,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template-Animation_Trajectory_Control_Wan_ATI-1.webp', type: 'image' }],
  user: { username: 'Kijai' },
  sourceUrl: 'https://huggingface.co/Kijai/WanVideo_comfy',
  description: { zh: 'Wan 2.1 i2v ATI 动画轨迹控制 14B', en: 'Wan 2.1 i2v ATI animation trajectory control 14B' },
  version: wan21I2VATI14BFp8E4m3fnVersion,
  versions: [wan21I2VATI14BFp8E4m3fnVersion],
}

const wan21VACEModule14BBf16Version: HuggingFaceVersion = {
  id: -10000145,
  name: 'v1.0',
  baseModel: 'Wan Video 14B t2v',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates_shane_video_restyle-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '66a4bd41ec0fc58f1ff6d1313e06cd9a4c24ab60171a5846937536f8d4de6a65',
  },
  file: {
    url: 'https://huggingface.co/Kijai/WanVideo_comfy/resolve/main/Wan2_1-VACE_module_14B_bf16.safetensors',
    filename: 'Wan2_1-VACE_module_14B_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan21',
    sizeBytes: 6098227873,
    sha256: '66a4bd41ec0fc58f1ff6d1313e06cd9a4c24ab60171a5846937536f8d4de6a65',
  },
}

const wan21VACEModule14BBf16Model: HuggingFaceModel = {
  id: -100045,
  name: 'Wan 2.1 VACE Module 14B BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 1773916,
    thumbsUpCount: 2468,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates_shane_video_restyle-1.webp', type: 'image' }],
  user: { username: 'Kijai' },
  sourceUrl: 'https://huggingface.co/Kijai/WanVideo_comfy',
  description: { zh: 'Wan 2.1 VACE 视频编辑模块 14B', en: 'Wan 2.1 VACE video editing module 14B' },
  version: wan21VACEModule14BBf16Version,
  versions: [wan21VACEModule14BBf16Version],
}

const wan22Animate14BFp8E4m3fnScaledKJVersion: HuggingFaceVersion = {
  id: -10000146,
  name: 'v1.0',
  baseModel: 'Wan Video 2.2 I2V-A14B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_purz_wan22_animate_auto_character_replace-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '2936b31473a967e7a429a6646bba60e7862d0938e178b58b2a140f391dd5b8e6',
  },
  file: {
    url: 'https://huggingface.co/Kijai/WanVideo_comfy_fp8_scaled/resolve/main/Wan22Animate/Wan2_2-Animate-14B_fp8_e4m3fn_scaled_KJ.safetensors',
    filename: 'Wan2_2-Animate-14B_fp8_e4m3fn_scaled_KJ.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan22_animate',
    sizeBytes: 18401760586,
    sha256: '2936b31473a967e7a429a6646bba60e7862d0938e178b58b2a140f391dd5b8e6',
  },
}

const wan22Animate14BFp8E4m3fnScaledKJModel: HuggingFaceModel = {
  id: -100046,
  name: 'Wan 2.2 Animate 14B FP8 E4M3FN KJ',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 494440,
    thumbsUpCount: 725,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_purz_wan22_animate_auto_character_replace-1.webp', type: 'image' }],
  user: { username: 'Kijai' },
  sourceUrl: 'https://huggingface.co/Kijai/WanVideo_comfy_fp8_scaled',
  description: { zh: 'Wan 2.2 Animate 14B 动画/换装人物驱动 (i2v 架构)', en: 'Wan 2.2 Animate 14B animation/character-swap driving (i2v architecture)' },
  version: wan22Animate14BFp8E4m3fnScaledKJVersion,
  versions: [wan22Animate14BFp8E4m3fnScaledKJVersion],
}

const acestepV15TurboVersion: HuggingFaceVersion = {
  id: -10000147,
  name: 'v1.0',
  baseModel: 'ACE-Step',
  images: [],
  trainedWords: [],
  hashes: {
    SHA256: '3f6e0797fad420a39bd33979eb6e840e30989e34a3794e843d23b60ec6e422d7',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/ace_step_1.5_ComfyUI_files/resolve/main/split_files/diffusion_models/acestep_v1.5_turbo.safetensors',
    filename: 'acestep_v1.5_turbo.safetensors',
    modelType: 'diffusion_models',
    architecture: 'acestep',
    sizeBytes: 4787825604,
    sha256: '3f6e0797fad420a39bd33979eb6e840e30989e34a3794e843d23b60ec6e422d7',
  },
}

const acestepV15TurboModel: HuggingFaceModel = {
  id: -100047,
  name: 'ACE-Step V1.5 Turbo',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 300985,
    thumbsUpCount: 158,
  },
  images: [],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/ace_step_1.5_ComfyUI_files',
  description: { zh: 'ACE-Step 1.5 Turbo 文生音频', en: 'ACE-Step 1.5 Turbo text-to-audio' },
  version: acestepV15TurboVersion,
  versions: [acestepV15TurboVersion],
}

const acestepV15XlBaseBf16Version: HuggingFaceVersion = {
  id: -10000148,
  name: 'v1.0',
  baseModel: 'ACE-Step XL',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/audio_ace_step1_5_xl_base-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '56bf816fc9a69a5f45635e867b2ad742e1e648eb51fadb7d124cb8332d2e0940',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/ace_step_1.5_ComfyUI_files/resolve/main/split_files/diffusion_models/acestep_v1.5_xl_base_bf16.safetensors',
    filename: 'acestep_v1.5_xl_base_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'acestep',
    sizeBytes: 9974719930,
    sha256: '56bf816fc9a69a5f45635e867b2ad742e1e648eb51fadb7d124cb8332d2e0940',
  },
}

const acestepV15XlBaseBf16Model: HuggingFaceModel = {
  id: -100048,
  name: 'ACE-Step V1.5 Xl Base BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 300985,
    thumbsUpCount: 158,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/audio_ace_step1_5_xl_base-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/ace_step_1.5_ComfyUI_files',
  description: { zh: 'ACE-Step 1.5 XL Base 文生音频', en: 'ACE-Step 1.5 XL Base text-to-audio' },
  version: acestepV15XlBaseBf16Version,
  versions: [acestepV15XlBaseBf16Version],
}

const acestepV15XlSftBf16Version: HuggingFaceVersion = {
  id: -10000149,
  name: 'v1.0',
  baseModel: 'ACE-Step XL',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/audio_ace_step1_5_xl_sft-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '3c05ae268353b3540fb1fd7db4fd77ffbda9802ec641b624e15648e030ecf3ce',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/ace_step_1.5_ComfyUI_files/resolve/main/split_files/diffusion_models/acestep_v1.5_xl_sft_bf16.safetensors',
    filename: 'acestep_v1.5_xl_sft_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'acestep',
    sizeBytes: 9974719930,
    sha256: '3c05ae268353b3540fb1fd7db4fd77ffbda9802ec641b624e15648e030ecf3ce',
  },
}

const acestepV15XlSftBf16Model: HuggingFaceModel = {
  id: -100049,
  name: 'ACE-Step V1.5 Xl SFT BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 300985,
    thumbsUpCount: 158,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/audio_ace_step1_5_xl_sft-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/ace_step_1.5_ComfyUI_files',
  description: { zh: 'ACE-Step 1.5 XL SFT 文生音频', en: 'ACE-Step 1.5 XL SFT text-to-audio' },
  version: acestepV15XlSftBf16Version,
  versions: [acestepV15XlSftBf16Version],
}

const acestepV15XlTurboBf16Version: HuggingFaceVersion = {
  id: -10000150,
  name: 'v1.0',
  baseModel: 'ACE-Step XL',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/audio_ace_step1_5_xl_turbo-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '86a1afb0a1f711f0e3304ff65d874df3ae6783db683dcf982513fb9b6d14ae71',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/ace_step_1.5_ComfyUI_files/resolve/main/split_files/diffusion_models/acestep_v1.5_xl_turbo_bf16.safetensors',
    filename: 'acestep_v1.5_xl_turbo_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'acestep',
    sizeBytes: 9974719892,
    sha256: '86a1afb0a1f711f0e3304ff65d874df3ae6783db683dcf982513fb9b6d14ae71',
  },
}

const acestepV15XlTurboBf16Model: HuggingFaceModel = {
  id: -100050,
  name: 'ACE-Step V1.5 Xl Turbo BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 300985,
    thumbsUpCount: 158,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/audio_ace_step1_5_xl_turbo-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/ace_step_1.5_ComfyUI_files',
  description: { zh: 'ACE-Step 1.5 XL Turbo 文生音频', en: 'ACE-Step 1.5 XL Turbo text-to-audio' },
  version: acestepV15XlTurboBf16Version,
  versions: [acestepV15XlTurboBf16Version],
}

const animaBaseV10Version: HuggingFaceVersion = {
  id: -10000151,
  name: 'v1.0',
  baseModel: 'Anima',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_anima_base_v1-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'bd43b7cffe1ed1153d9c41e7beb2f18cb1273eafbaa3af3edd6a173dc90a006e',
  },
  file: {
    url: 'https://huggingface.co/circlestone-labs/Anima/resolve/main/split_files/diffusion_models/anima-base-v1.0.safetensors',
    filename: 'anima-base-v1.0.safetensors',
    modelType: 'diffusion_models',
    architecture: 'anima',
    sizeBytes: 4182218328,
    sha256: 'bd43b7cffe1ed1153d9c41e7beb2f18cb1273eafbaa3af3edd6a173dc90a006e',
  },
}

const animaBaseV10Model: HuggingFaceModel = {
  id: -100051,
  name: 'Anima Base V1.0',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 826747,
    thumbsUpCount: 2020,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_anima_base_v1-1.webp', type: 'image' }],
  user: { username: 'circlestone-labs' },
  sourceUrl: 'https://huggingface.co/circlestone-labs/Anima',
  description: { zh: 'Anima 文生图', en: 'Anima base text-to-image' },
  version: animaBaseV10Version,
  versions: [animaBaseV10Version],
}

const animaPreview3BaseVersion: HuggingFaceVersion = {
  id: -10000152,
  name: 'v1.0',
  baseModel: 'Anima',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_anima_preview-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '14fffe8ad5116cd73b9a4696f6a89d7e5f6efdd24b2e4785603aa891a9b2295b',
  },
  file: {
    url: 'https://huggingface.co/circlestone-labs/Anima/resolve/main/split_files/diffusion_models/anima-preview3-base.safetensors',
    filename: 'anima-preview3-base.safetensors',
    modelType: 'diffusion_models',
    architecture: 'anima',
    sizeBytes: 4182218360,
    sha256: '14fffe8ad5116cd73b9a4696f6a89d7e5f6efdd24b2e4785603aa891a9b2295b',
  },
}

const animaPreview3BaseModel: HuggingFaceModel = {
  id: -100052,
  name: 'Anima Preview3 Base',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 826747,
    thumbsUpCount: 2020,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_anima_preview-1.webp', type: 'image' }],
  user: { username: 'circlestone-labs' },
  sourceUrl: 'https://huggingface.co/circlestone-labs/Anima',
  description: { zh: 'Anima Preview3 预览版文生图', en: 'Anima Preview3 text-to-image (preview)' },
  version: animaPreview3BaseVersion,
  versions: [animaPreview3BaseVersion],
}

const capybaraV01Version: HuggingFaceVersion = {
  id: -10000153,
  name: 'v1.0',
  baseModel: 'Hunyuan Video 1.5',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/Image_capybara_v0_1_image_edit-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'f6961dc4ffefaf917709857ace71ce9799a27b78993e46340c1a71ce4715397d',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/HunyuanVideo_1.5_repackaged/resolve/main/split_files/diffusion_models/capybara_v0.1.safetensors',
    filename: 'capybara_v0.1.safetensors',
    modelType: 'diffusion_models',
    architecture: 'hunyuan',
    sizeBytes: 16653435264,
    sha256: 'f6961dc4ffefaf917709857ace71ce9799a27b78993e46340c1a71ce4715397d',
  },
}

const capybaraV01Model: HuggingFaceModel = {
  id: -100053,
  name: 'Capybara V0.1',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 450910,
    thumbsUpCount: 94,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/Image_capybara_v0_1_image_edit-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/HunyuanVideo_1.5_repackaged',
  description: { zh: 'Capybara v0.1 图像编辑 (基于 HunyuanVideo 1.5 架构)', en: 'Capybara v0.1 image editing (HunyuanVideo 1.5 architecture)' },
  version: capybaraV01Version,
  versions: [capybaraV01Version],
}

const causalForcingFramewiseVersion: HuggingFaceVersion = {
  id: -10000154,
  name: 'v1.0',
  baseModel: 'Causal Forcing',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_causal_forcing_i2v-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '408c67a8c6725756f5be2c5cf2d5c584c15dd147f5a0c458be62dcb3efb78477',
  },
  file: {
    url: 'https://huggingface.co/TalmajM/causal_forcing_framewise_ComfyUI_repackaged/resolve/main/split_files/diffusion_models/causal_forcing-framewise.safetensors',
    filename: 'causal_forcing-framewise.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan21',
    sizeBytes: 5676070464,
    sha256: '408c67a8c6725756f5be2c5cf2d5c584c15dd147f5a0c458be62dcb3efb78477',
  },
}

const causalForcingFramewiseModel: HuggingFaceModel = {
  id: -100054,
  name: 'Causal Forcing Framewise',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 9,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_causal_forcing_i2v-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/TalmajM/causal_forcing_framewise_ComfyUI_repackaged',
  description: { zh: 'Causal Forcing 帧级自回归视频生成 (基于 Wan 2.1, 支持 t2v/i2v)', en: 'Causal Forcing frame-level autoregressive video generation (Wan 2.1 based, t2v/i2v)' },
  version: causalForcingFramewiseVersion,
  versions: [causalForcingFramewiseVersion],
}

const chromaRadianceX0Version: HuggingFaceVersion = {
  id: -10000155,
  name: 'v1.0',
  baseModel: 'Chroma',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_chroma1_radiance_text_to_image-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '086e11d033ccd7470e67fa80e00a29902df2868cc84e16df0b48853be3a8672a',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Chroma1-Radiance_Repackaged/resolve/main/split_files/diffusion_models/chroma-radiance-x0.safetensors',
    filename: 'chroma-radiance-x0.safetensors',
    modelType: 'diffusion_models',
    architecture: 'chroma_radiance',
    sizeBytes: 19012346326,
    sha256: '086e11d033ccd7470e67fa80e00a29902df2868cc84e16df0b48853be3a8672a',
  },
}

const chromaRadianceX0Model: HuggingFaceModel = {
  id: -100055,
  name: 'Chroma Radiance X0',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 3650,
    thumbsUpCount: 4,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_chroma1_radiance_text_to_image-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Chroma1-Radiance_Repackaged',
  description: { zh: 'Chroma1 Radiance 文生图 x0', en: 'Chroma1 Radiance text-to-image x0' },
  version: chromaRadianceX0Version,
  versions: [chromaRadianceX0Version],
}

const chronoEdit14BFp16Version: HuggingFaceVersion = {
  id: -10000156,
  name: 'v1.0',
  baseModel: 'Wan Video 2.2 I2V-A14B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_chrono_edit_14B-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '3294a5795e6cb5d16c8f3f34b8a22fe0a600e35cb49624c52f2100cd320a5988',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/diffusion_models/chrono_edit_14B_fp16.safetensors',
    filename: 'chrono_edit_14B_fp16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan21',
    sizeBytes: 32789892720,
    sha256: '3294a5795e6cb5d16c8f3f34b8a22fe0a600e35cb49624c52f2100cd320a5988',
  },
}

const chronoEdit14BFp16Model: HuggingFaceModel = {
  id: -100056,
  name: 'Chrono Edit 14B FP16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 5505573,
    thumbsUpCount: 827,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_chrono_edit_14B-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged',
  description: { zh: 'ChronoEdit 14B 时间控制图像编辑 (基于 Wan 2.2 i2v 架构)', en: 'ChronoEdit 14B temporal-control image editing (Wan 2.2 i2v architecture)' },
  version: chronoEdit14BFp16Version,
  versions: [chronoEdit14BFp16Version],
}

const ernieImageTurboVersion: HuggingFaceVersion = {
  id: -10000157,
  name: 'v1.0',
  baseModel: 'ERNIE Image',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_ernie_image_turbo-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '741a4cc0467d4b9f04490d7faa9a5869ff4aa97eb2914927a1df9abb070e8e52',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/ERNIE-Image/resolve/main/diffusion_models/ernie-image-turbo.safetensors',
    filename: 'ernie-image-turbo.safetensors',
    modelType: 'diffusion_models',
    architecture: 'ernie',
    sizeBytes: 16067025480,
    sha256: '741a4cc0467d4b9f04490d7faa9a5869ff4aa97eb2914927a1df9abb070e8e52',
  },
}

const ernieImageTurboModel: HuggingFaceModel = {
  id: -100057,
  name: 'Ernie Image Turbo',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 190,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_ernie_image_turbo-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/ERNIE-Image',
  description: { zh: 'ERNIE Image Turbo 文生图', en: 'ERNIE Image Turbo text-to-image' },
  version: ernieImageTurboVersion,
  versions: [ernieImageTurboVersion],
}

const ernieImageVersion: HuggingFaceVersion = {
  id: -10000158,
  name: 'v1.0',
  baseModel: 'ERNIE Image',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_ernie_image-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '94a35abaa0899cccc34d2e37310abf74a0a714256526117bba782c7eb4eb91c7',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/ERNIE-Image/resolve/main/diffusion_models/ernie-image.safetensors',
    filename: 'ernie-image.safetensors',
    modelType: 'diffusion_models',
    architecture: 'ernie',
    sizeBytes: 16067025480,
    sha256: '94a35abaa0899cccc34d2e37310abf74a0a714256526117bba782c7eb4eb91c7',
  },
}

const ernieImageModel: HuggingFaceModel = {
  id: -100058,
  name: 'Ernie Image',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 190,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_ernie_image-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/ERNIE-Image',
  description: { zh: 'ERNIE Image 文生图', en: 'ERNIE Image text-to-image' },
  version: ernieImageVersion,
  versions: [ernieImageVersion],
}

const flux2Klein4bFp8Version: HuggingFaceVersion = {
  id: -10000159,
  name: 'v1.0',
  baseModel: 'Flux.2 Klein 4B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2_klein_image_edit_4b_distilled-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '97ed34fe0567e436200f2faee3939b88f2b5d99f8af2a4dc16532c4245c0ccb6',
  },
  file: {
    url: 'https://huggingface.co/black-forest-labs/FLUX.2-klein-4b-fp8/resolve/main/flux-2-klein-4b-fp8.safetensors',
    filename: 'flux-2-klein-4b-fp8.safetensors',
    modelType: 'diffusion_models',
    architecture: 'flux2_klein4b',
    sizeBytes: 4070624520,
    sha256: '97ed34fe0567e436200f2faee3939b88f2b5d99f8af2a4dc16532c4245c0ccb6',
  },
}

const flux2Klein4bFp8Model: HuggingFaceModel = {
  id: -100059,
  name: 'Flux 2 Klein 4B FP8',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 119671,
    thumbsUpCount: 60,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2_klein_image_edit_4b_distilled-1.webp', type: 'image' }],
  user: { username: 'black-forest-labs' },
  sourceUrl: 'https://huggingface.co/black-forest-labs/FLUX.2-klein-4b-fp8',
  description: { zh: 'Flux.2 Klein 4B fp8 文生图/编辑', en: 'Flux.2 Klein 4B fp8 text-to-image/editing' },
  version: flux2Klein4bFp8Version,
  versions: [flux2Klein4bFp8Version],
}

const flux2Klein4bVersion: HuggingFaceVersion = {
  id: -10000160,
  name: 'v1.0',
  baseModel: 'Flux.2 Klein 4B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2_klein_text_to_image-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'ec3d4e733a771f61c052fb4856c48b336c55eaf2c65487c2a1faeb9bbda7a343',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/flux2-klein/resolve/main/split_files/diffusion_models/flux-2-klein-4b.safetensors',
    filename: 'flux-2-klein-4b.safetensors',
    modelType: 'diffusion_models',
    architecture: 'flux2_klein4b',
    sizeBytes: 7751105712,
    sha256: 'ec3d4e733a771f61c052fb4856c48b336c55eaf2c65487c2a1faeb9bbda7a343',
  },
}

const flux2Klein4bModel: HuggingFaceModel = {
  id: -100060,
  name: 'Flux 2 Klein 4B',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 80,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2_klein_text_to_image-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/flux2-klein',
  description: { zh: 'Flux.2 Klein 4B 文生图/编辑', en: 'Flux.2 Klein 4B text-to-image/editing' },
  version: flux2Klein4bVersion,
  versions: [flux2Klein4bVersion],
}

const flux2Klein9bKvFp8Version: HuggingFaceVersion = {
  id: -10000161,
  name: 'v1.0',
  baseModel: 'Flux.2 Klein 9B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2_klein_9b_kv_image_edit-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '33f7da5625a00798349a719742999d3c7dd20c1a7eda14663922c363640728f1',
  },
  file: {
    url: 'https://huggingface.co/black-forest-labs/FLUX.2-klein-9b-kv-fp8/resolve/main/flux-2-klein-9b-kv-fp8.safetensors',
    filename: 'flux-2-klein-9b-kv-fp8.safetensors',
    modelType: 'diffusion_models',
    architecture: 'flux2_klein9b',
    sizeBytes: 9818935984,
    sha256: '33f7da5625a00798349a719742999d3c7dd20c1a7eda14663922c363640728f1',
  },
}

const flux2Klein9bKvFp8Model: HuggingFaceModel = {
  id: -100061,
  name: 'Flux 2 Klein 9B Kv FP8',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 50864,
    thumbsUpCount: 87,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2_klein_9b_kv_image_edit-1.webp', type: 'image' }],
  user: { username: 'black-forest-labs' },
  sourceUrl: 'https://huggingface.co/black-forest-labs/FLUX.2-klein-9b-kv-fp8',
  description: { zh: 'Flux.2 Klein 9B KV 缓存版 fp8 图像编辑', en: 'Flux.2 Klein 9B KV-cache variant, fp8 image editing' },
  version: flux2Klein9bKvFp8Version,
  versions: [flux2Klein9bKvFp8Version],
}

const flux2KleinBase4bFp8Version: HuggingFaceVersion = {
  id: -10000162,
  name: 'v1.0',
  baseModel: 'Flux.2 Klein 4B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2_klein_image_edit_4b_base-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '44bab3a86fe98b85d21dd2a4729ebdc3ae51fb8a39f76e457e18c724219e6840',
  },
  file: {
    url: 'https://huggingface.co/black-forest-labs/FLUX.2-klein-base-4b-fp8/resolve/main/flux-2-klein-base-4b-fp8.safetensors',
    filename: 'flux-2-klein-base-4b-fp8.safetensors',
    modelType: 'diffusion_models',
    architecture: 'flux2_klein4b',
    sizeBytes: 4089498488,
    sha256: '44bab3a86fe98b85d21dd2a4729ebdc3ae51fb8a39f76e457e18c724219e6840',
  },
}

const flux2KleinBase4bFp8Model: HuggingFaceModel = {
  id: -100062,
  name: 'Flux 2 Klein Base 4B FP8',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 54242,
    thumbsUpCount: 48,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2_klein_image_edit_4b_base-1.webp', type: 'image' }],
  user: { username: 'black-forest-labs' },
  sourceUrl: 'https://huggingface.co/black-forest-labs/FLUX.2-klein-base-4b-fp8',
  description: { zh: 'Flux.2 Klein Base 4B fp8 文生图', en: 'Flux.2 Klein Base 4B fp8 text-to-image' },
  version: flux2KleinBase4bFp8Version,
  versions: [flux2KleinBase4bFp8Version],
}

const flux2KleinBase4bVersion: HuggingFaceVersion = {
  id: -10000163,
  name: 'v1.0',
  baseModel: 'Flux.2 Klein 4B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2_klein_text_to_image-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '9c5fed22b76baea749d88fc2abe3ad53245e7b21a0d353a762665eea00043b92',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/flux2-klein/resolve/main/split_files/diffusion_models/flux-2-klein-base-4b.safetensors',
    filename: 'flux-2-klein-base-4b.safetensors',
    modelType: 'diffusion_models',
    architecture: 'flux2_klein4b',
    sizeBytes: 7751105712,
    sha256: '9c5fed22b76baea749d88fc2abe3ad53245e7b21a0d353a762665eea00043b92',
  },
}

const flux2KleinBase4bModel: HuggingFaceModel = {
  id: -100063,
  name: 'Flux 2 Klein Base 4B',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 80,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2_klein_text_to_image-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/flux2-klein',
  description: { zh: 'Flux.2 Klein Base 4B 文生图', en: 'Flux.2 Klein Base 4B text-to-image' },
  version: flux2KleinBase4bVersion,
  versions: [flux2KleinBase4bVersion],
}

const flux1FillDevOneRewardTransformerFp8Version: HuggingFaceVersion = {
  id: -10000164,
  name: 'v1.0',
  baseModel: 'Flux.1 D',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux.1_fill_dev_OneReward-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'dd5cc73df9d2fb1e5e9d8ec518bcb7ea1103f55f679ad58877aa192e00481d1a',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/OneReward_repackaged/resolve/main/split_files/diffusion_models/flux.1-fill-dev-OneReward-transformer_fp8.safetensors',
    filename: 'flux.1-fill-dev-OneReward-transformer_fp8.safetensors',
    modelType: 'diffusion_models',
    architecture: 'flux',
    sizeBytes: 11902532704,
    sha256: 'dd5cc73df9d2fb1e5e9d8ec518bcb7ea1103f55f679ad58877aa192e00481d1a',
  },
}

const flux1FillDevOneRewardTransformerFp8Model: HuggingFaceModel = {
  id: -100064,
  name: 'Flux.1 Fill Dev OneReward Transformer FP8',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 8221,
    thumbsUpCount: 11,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux.1_fill_dev_OneReward-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/OneReward_repackaged',
  description: { zh: 'Flux.1 Fill Dev OneReward 图像修复/编辑 fp8', en: 'Flux.1 Fill Dev OneReward inpainting/editing, fp8' },
  version: flux1FillDevOneRewardTransformerFp8Version,
  versions: [flux1FillDevOneRewardTransformerFp8Version],
}

const flux1CannyDevVersion: HuggingFaceVersion = {
  id: -10000165,
  name: 'v1.0',
  baseModel: 'Flux.1 D',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux_canny_model_example-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '996876670169591cb412b937fbd46ea14cbed6933aef17c48a2dcd9685c98cdb',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/flux1-dev/resolve/main/split_files/diffusion_models/flux1-canny-dev.safetensors',
    filename: 'flux1-canny-dev.safetensors',
    modelType: 'diffusion_models',
    architecture: 'flux',
    sizeBytes: 23803351736,
    sha256: '996876670169591cb412b937fbd46ea14cbed6933aef17c48a2dcd9685c98cdb',
  },
}

const flux1CannyDevModel: HuggingFaceModel = {
  id: -100065,
  name: 'Flux.1 Canny Dev',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 399302,
    thumbsUpCount: 650,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux_canny_model_example-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/flux1-dev',
  description: { zh: 'Flux.1 Canny Dev 边缘控制文生图', en: 'Flux.1 Canny Dev edge-controlled text-to-image' },
  version: flux1CannyDevVersion,
  versions: [flux1CannyDevVersion],
}

const flux1DevKontextFp8ScaledVersion: HuggingFaceVersion = {
  id: -10000166,
  name: 'v1.0',
  baseModel: 'Flux.1 D',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux_kontext_dev_basic-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '630ba795ec64283b4230ea23cf79406c2c68b7c578229ed139f30043eadb30a2',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/flux1-kontext-dev_ComfyUI/resolve/main/split_files/diffusion_models/flux1-dev-kontext_fp8_scaled.safetensors',
    filename: 'flux1-dev-kontext_fp8_scaled.safetensors',
    modelType: 'diffusion_models',
    architecture: 'flux',
    sizeBytes: 11904640136,
    sha256: '630ba795ec64283b4230ea23cf79406c2c68b7c578229ed139f30043eadb30a2',
  },
}

const flux1DevKontextFp8ScaledModel: HuggingFaceModel = {
  id: -100066,
  name: 'Flux.1 Dev Kontext FP8',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 76986,
    thumbsUpCount: 191,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux_kontext_dev_basic-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/flux1-kontext-dev_ComfyUI',
  description: { zh: 'Flux.1 Dev Kontext 多图上下文图像编辑 fp8', en: 'Flux.1 Dev Kontext multi-image context editing, fp8' },
  version: flux1DevKontextFp8ScaledVersion,
  versions: [flux1DevKontextFp8ScaledVersion],
}

const flux1DevVersion: HuggingFaceVersion = {
  id: -10000167,
  name: 'v1.0',
  baseModel: 'Flux.1 D',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux_dev_checkpoint_example-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '4610115bb0c89560703c892c59ac2742fa821e60ef5871b33493ba544683abd7',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/flux1-dev/resolve/main/flux1-dev.safetensors',
    filename: 'flux1-dev.safetensors',
    modelType: 'diffusion_models',
    architecture: 'flux',
    sizeBytes: 23802932552,
    sha256: '4610115bb0c89560703c892c59ac2742fa821e60ef5871b33493ba544683abd7',
  },
}

const flux1DevModel: HuggingFaceModel = {
  id: -100067,
  name: 'Flux.1 Dev',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 399302,
    thumbsUpCount: 650,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux_dev_checkpoint_example-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/flux1-dev',
  description: { zh: 'Flux.1 Dev 文生图', en: 'Flux.1 Dev text-to-image' },
  version: flux1DevVersion,
  versions: [flux1DevVersion],
}

const flux1FillDevVersion: HuggingFaceVersion = {
  id: -10000168,
  name: 'v1.0',
  baseModel: 'Flux.1 D',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux_fill_inpaint_example-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '03e289f530df51d014f48e675a9ffa2141bc003259bf5f25d75b957e920a41ca',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/flux1-dev/resolve/main/split_files/diffusion_models/flux1-fill-dev.safetensors',
    filename: 'flux1-fill-dev.safetensors',
    modelType: 'diffusion_models',
    architecture: 'flux',
    sizeBytes: 23804922408,
    sha256: '03e289f530df51d014f48e675a9ffa2141bc003259bf5f25d75b957e920a41ca',
  },
}

const flux1FillDevModel: HuggingFaceModel = {
  id: -100068,
  name: 'Flux.1 Fill Dev',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 399302,
    thumbsUpCount: 650,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux_fill_inpaint_example-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/flux1-dev',
  description: { zh: 'Flux.1 Fill Dev 图像修复/编辑', en: 'Flux.1 Fill Dev inpainting/editing' },
  version: flux1FillDevVersion,
  versions: [flux1FillDevVersion],
}

const flux1KreaDevFp8ScaledVersion: HuggingFaceVersion = {
  id: -10000169,
  name: 'v1.0',
  baseModel: 'Flux.1 D',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux1_krea_dev-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'b17a8c21703c4d6ffb0e300dd920eff3cfd35c9a72a1abaf107e3788e408b8d8',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/FLUX.1-Krea-dev_ComfyUI/resolve/main/split_files/diffusion_models/flux1-krea-dev_fp8_scaled.safetensors',
    filename: 'flux1-krea-dev_fp8_scaled.safetensors',
    modelType: 'diffusion_models',
    architecture: 'flux',
    sizeBytes: 11904639672,
    sha256: 'b17a8c21703c4d6ffb0e300dd920eff3cfd35c9a72a1abaf107e3788e408b8d8',
  },
}

const flux1KreaDevFp8ScaledModel: HuggingFaceModel = {
  id: -100069,
  name: 'Flux.1 Krea Dev FP8',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 31674,
    thumbsUpCount: 47,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux1_krea_dev-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/FLUX.1-Krea-dev_ComfyUI',
  description: { zh: 'Flux.1 Krea Dev 实时风格控制文生图 fp8', en: 'Flux.1 Krea Dev real-time style-controlled text-to-image, fp8' },
  version: flux1KreaDevFp8ScaledVersion,
  versions: [flux1KreaDevFp8ScaledVersion],
}

const flux1SchnellVersion: HuggingFaceVersion = {
  id: -10000170,
  name: 'v1.0',
  baseModel: 'Flux.1 S',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux_schnell_full_text_to_image-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '9403429e0052277ac2a87ad800adece5481eecefd9ed334e1f348723621d2a0a',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/flux1-schnell/resolve/main/flux1-schnell.safetensors',
    filename: 'flux1-schnell.safetensors',
    modelType: 'diffusion_models',
    architecture: 'flux',
    sizeBytes: 23782506688,
    sha256: '9403429e0052277ac2a87ad800adece5481eecefd9ed334e1f348723621d2a0a',
  },
}

const flux1SchnellModel: HuggingFaceModel = {
  id: -100070,
  name: 'Flux.1 Schnell',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 197260,
    thumbsUpCount: 272,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux_schnell_full_text_to_image-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/flux1-schnell',
  description: { zh: 'Flux.1 Schnell 快速文生图', en: 'Flux.1 Schnell fast text-to-image' },
  version: flux1SchnellVersion,
  versions: [flux1SchnellVersion],
}

const hidreamE11Bf16Version: HuggingFaceVersion = {
  id: -10000171,
  name: 'v1.0',
  baseModel: 'HiDream E1',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/hidream_e1_1-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'b5d14b8d55fbbd42a1f2aaf6d0974623d48275fab4bbeae2663ace4ac13ad241',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/HiDream-I1_ComfyUI/resolve/main/split_files/diffusion_models/hidream_e1_1_bf16.safetensors',
    filename: 'hidream_e1_1_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'hidream',
    sizeBytes: 34211675392,
    sha256: 'b5d14b8d55fbbd42a1f2aaf6d0974623d48275fab4bbeae2663ace4ac13ad241',
  },
}

const hidreamE11Bf16Model: HuggingFaceModel = {
  id: -100071,
  name: 'HiDream E1 1 BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 128982,
    thumbsUpCount: 215,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/hidream_e1_1-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/HiDream-I1_ComfyUI',
  description: { zh: 'HiDream E1.1 文生图/图像编辑', en: 'HiDream E1.1 text-to-image/image editing' },
  version: hidreamE11Bf16Version,
  versions: [hidreamE11Bf16Version],
}

const hidreamE1FullBf16Version: HuggingFaceVersion = {
  id: -10000172,
  name: 'v1.0',
  baseModel: 'HiDream E1',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/hidream_e1_full-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'b645503c5d5d583a135d7e77c655237ebc6dc132d49d763759c1dd51683bd1dd',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/HiDream-I1_ComfyUI/resolve/main/split_files/diffusion_models/hidream_e1_full_bf16.safetensors',
    filename: 'hidream_e1_full_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'hidream',
    sizeBytes: 34211675392,
    sha256: 'b645503c5d5d583a135d7e77c655237ebc6dc132d49d763759c1dd51683bd1dd',
  },
}

const hidreamE1FullBf16Model: HuggingFaceModel = {
  id: -100072,
  name: 'HiDream E1 Full BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 128982,
    thumbsUpCount: 215,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/hidream_e1_full-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/HiDream-I1_ComfyUI',
  description: { zh: 'HiDream E1 Full 文生图/图像编辑', en: 'HiDream E1 Full text-to-image/image editing' },
  version: hidreamE1FullBf16Version,
  versions: [hidreamE1FullBf16Version],
}

const hidreamI1DevFp8Version: HuggingFaceVersion = {
  id: -10000173,
  name: 'v1.0',
  baseModel: 'HiDream I1',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/hidream_i1_dev-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '9a372d7384d56e34a8cc7fd77a0fa3d26d6b75d82c7582fd5347e2fd9e6f8664',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/HiDream-I1_ComfyUI/resolve/main/split_files/diffusion_models/hidream_i1_dev_fp8.safetensors',
    filename: 'hidream_i1_dev_fp8.safetensors',
    modelType: 'diffusion_models',
    architecture: 'hidream',
    sizeBytes: 17105946040,
    sha256: '9a372d7384d56e34a8cc7fd77a0fa3d26d6b75d82c7582fd5347e2fd9e6f8664',
  },
}

const hidreamI1DevFp8Model: HuggingFaceModel = {
  id: -100073,
  name: 'HiDream I1 Dev FP8',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 128982,
    thumbsUpCount: 215,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/hidream_i1_dev-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/HiDream-I1_ComfyUI',
  description: { zh: 'HiDream I1 Dev fp8 文生图/编辑', en: 'HiDream I1 Dev fp8 text-to-image/editing' },
  version: hidreamI1DevFp8Version,
  versions: [hidreamI1DevFp8Version],
}

const hidreamI1FastFp8Version: HuggingFaceVersion = {
  id: -10000174,
  name: 'v1.0',
  baseModel: 'HiDream I1',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/hidream_i1_fast-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '2d471e82523234e157b9ddd44c0428c89907eeb4e7923b316d49362d17020236',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/HiDream-I1_ComfyUI/resolve/main/split_files/diffusion_models/hidream_i1_fast_fp8.safetensors',
    filename: 'hidream_i1_fast_fp8.safetensors',
    modelType: 'diffusion_models',
    architecture: 'hidream',
    sizeBytes: 17105946040,
    sha256: '2d471e82523234e157b9ddd44c0428c89907eeb4e7923b316d49362d17020236',
  },
}

const hidreamI1FastFp8Model: HuggingFaceModel = {
  id: -100074,
  name: 'HiDream I1 Fast FP8',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 128982,
    thumbsUpCount: 215,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/hidream_i1_fast-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/HiDream-I1_ComfyUI',
  description: { zh: 'HiDream I1 Fast fp8 快速文生图', en: 'HiDream I1 Fast fp8 fast text-to-image' },
  version: hidreamI1FastFp8Version,
  versions: [hidreamI1FastFp8Version],
}

const hidreamI1FullFp8Version: HuggingFaceVersion = {
  id: -10000175,
  name: 'v1.0',
  baseModel: 'HiDream I1',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/hidream_i1_full-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '807e458dd2ea31e69e40db27afadde4a14ffd0c4c0a23b8c9a0833102e055337',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/HiDream-I1_ComfyUI/resolve/main/split_files/diffusion_models/hidream_i1_full_fp8.safetensors',
    filename: 'hidream_i1_full_fp8.safetensors',
    modelType: 'diffusion_models',
    architecture: 'hidream',
    sizeBytes: 17105946040,
    sha256: '807e458dd2ea31e69e40db27afadde4a14ffd0c4c0a23b8c9a0833102e055337',
  },
}

const hidreamI1FullFp8Model: HuggingFaceModel = {
  id: -100075,
  name: 'HiDream I1 Full FP8',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 128982,
    thumbsUpCount: 215,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/hidream_i1_full-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/HiDream-I1_ComfyUI',
  description: { zh: 'HiDream I1 Full fp8 文生图/编辑', en: 'HiDream I1 Full fp8 text-to-image/editing' },
  version: hidreamI1FullFp8Version,
  versions: [hidreamI1FullFp8Version],
}

const humo17BFp8E4m3fnVersion: HuggingFaceVersion = {
  id: -10000176,
  name: 'v1.0',
  baseModel: 'HuMo 17B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_humo-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '222ddeac4dea6b78363cb5be78c47660c92963a69386026cd6dc0de4d3094f66',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/HuMo_ComfyUI/resolve/main/split_files/diffusion_models/humo_17B_fp8_e4m3fn.safetensors',
    filename: 'humo_17B_fp8_e4m3fn.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan21',
    sizeBytes: 17058372152,
    sha256: '222ddeac4dea6b78363cb5be78c47660c92963a69386026cd6dc0de4d3094f66',
  },
}

const humo17BFp8E4m3fnModel: HuggingFaceModel = {
  id: -100076,
  name: 'Humo 17B FP8 E4M3FN',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 9005,
    thumbsUpCount: 14,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_humo-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/HuMo_ComfyUI',
  description: { zh: 'HuMo 17B 音频驱动人物视频生成 (基于 Wan 架构)', en: 'HuMo 17B audio-driven human video generation (Wan architecture)' },
  version: humo17BFp8E4m3fnVersion,
  versions: [humo17BFp8E4m3fnVersion],
}

const hunyuanVideoT2v720pBf16Version: HuggingFaceVersion = {
  id: -10000177,
  name: 'v1.0',
  baseModel: 'Hunyuan Video',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/hunyuan_video_text_to_video-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'c6ff2d107f0fec571fe276ad847468404ed01855c28c0be8859c3b311daec52a',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/HunyuanVideo_repackaged/resolve/main/split_files/diffusion_models/hunyuan_video_t2v_720p_bf16.safetensors',
    filename: 'hunyuan_video_t2v_720p_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'hunyuan',
    sizeBytes: 25642131432,
    sha256: 'c6ff2d107f0fec571fe276ad847468404ed01855c28c0be8859c3b311daec52a',
  },
}

const hunyuanVideoT2v720pBf16Model: HuggingFaceModel = {
  id: -100077,
  name: 'HunyuanVideo T2V 720p BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 77386,
    thumbsUpCount: 243,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/hunyuan_video_text_to_video-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/HunyuanVideo_repackaged',
  description: { zh: 'Hunyuan Video t2v 720p 文生视频', en: 'HunyuanVideo t2v 720p text-to-video' },
  version: hunyuanVideoT2v720pBf16Version,
  versions: [hunyuanVideoT2v720pBf16Version],
}

const hunyuanvideo151080pSrDistilledFp16Version: HuggingFaceVersion = {
  id: -10000178,
  name: 'v1.0',
  baseModel: 'Hunyuan Video 1.5',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_hunyuan_video_1.5_720p_i2v-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'e706673b109ea7d041fd2cff1fd2008f0ea960f386ced5aa024246ec2ce5ead1',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/HunyuanVideo_1.5_repackaged/resolve/main/split_files/diffusion_models/hunyuanvideo1.5_1080p_sr_distilled_fp16.safetensors',
    filename: 'hunyuanvideo1.5_1080p_sr_distilled_fp16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'hunyuan',
    sizeBytes: 16662949080,
    sha256: 'e706673b109ea7d041fd2cff1fd2008f0ea960f386ced5aa024246ec2ce5ead1',
  },
}

const hunyuanvideo151080pSrDistilledFp16Model: HuggingFaceModel = {
  id: -100078,
  name: 'Hunyuanvideo1.5 1080p SR Distilled FP16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 450910,
    thumbsUpCount: 94,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_hunyuan_video_1.5_720p_i2v-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/HunyuanVideo_1.5_repackaged',
  description: { zh: 'Hunyuan Video 1.5 1080p 超分蒸馏', en: 'HunyuanVideo 1.5 1080p upscaling distillation' },
  version: hunyuanvideo151080pSrDistilledFp16Version,
  versions: [hunyuanvideo151080pSrDistilledFp16Version],
}

const hunyuanvideo15720pI2vFp16Version: HuggingFaceVersion = {
  id: -10000179,
  name: 'v1.0',
  baseModel: 'Hunyuan Video 1.5',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_hunyuan_video_1.5_720p_i2v-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '96883b154e4231e6106515bdef53a091085d5821518c387eb28609fde77e4bf1',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/HunyuanVideo_1.5_repackaged/resolve/main/split_files/diffusion_models/hunyuanvideo1.5_720p_i2v_fp16.safetensors',
    filename: 'hunyuanvideo1.5_720p_i2v_fp16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'hunyuan',
    sizeBytes: 16653368128,
    sha256: '96883b154e4231e6106515bdef53a091085d5821518c387eb28609fde77e4bf1',
  },
}

const hunyuanvideo15720pI2vFp16Model: HuggingFaceModel = {
  id: -100079,
  name: 'Hunyuanvideo1.5 720p I2V FP16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 450910,
    thumbsUpCount: 94,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_hunyuan_video_1.5_720p_i2v-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/HunyuanVideo_1.5_repackaged',
  description: { zh: 'Hunyuan Video 1.5 720p 图生视频', en: 'HunyuanVideo 1.5 720p image-to-video' },
  version: hunyuanvideo15720pI2vFp16Version,
  versions: [hunyuanvideo15720pI2vFp16Version],
}

const hunyuanvideo15720pT2vFp16Version: HuggingFaceVersion = {
  id: -10000180,
  name: 'v1.0',
  baseModel: 'Hunyuan Video 1.5',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_hunyuan_video_1.5_720p_t2v-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '4f05e2a31b51b7ddee3ef336d234e0932001cbdc85887da15451069fda3e1d05',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/HunyuanVideo_1.5_repackaged/resolve/main/split_files/diffusion_models/hunyuanvideo1.5_720p_t2v_fp16.safetensors',
    filename: 'hunyuanvideo1.5_720p_t2v_fp16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'hunyuan',
    sizeBytes: 16653368128,
    sha256: '4f05e2a31b51b7ddee3ef336d234e0932001cbdc85887da15451069fda3e1d05',
  },
}

const hunyuanvideo15720pT2vFp16Model: HuggingFaceModel = {
  id: -100080,
  name: 'Hunyuanvideo1.5 720p T2V FP16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 450910,
    thumbsUpCount: 94,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_hunyuan_video_1.5_720p_t2v-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/HunyuanVideo_1.5_repackaged',
  description: { zh: 'Hunyuan Video 1.5 720p 文生视频', en: 'HunyuanVideo 1.5 720p text-to-video' },
  version: hunyuanvideo15720pT2vFp16Version,
  versions: [hunyuanvideo15720pT2vFp16Version],
}

const kandinsky5liteI2v5sVersion: HuggingFaceVersion = {
  id: -10000181,
  name: 'v1.0',
  baseModel: 'Kandinsky 5',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_kandinsky5_i2v-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '0bfa417e53d1da3f4d3be1fb33b79e3692edb60404154e9dbeb78e29e21c8f55',
  },
  file: {
    url: 'https://huggingface.co/kandinskylab/Kandinsky-5.0-I2V-Lite-5s/resolve/main/model/kandinsky5lite_i2v_5s.safetensors',
    filename: 'kandinsky5lite_i2v_5s.safetensors',
    modelType: 'diffusion_models',
    architecture: 'kandinsky5',
    sizeBytes: 4573130528,
    sha256: '0bfa417e53d1da3f4d3be1fb33b79e3692edb60404154e9dbeb78e29e21c8f55',
  },
}

const kandinsky5liteI2v5sModel: HuggingFaceModel = {
  id: -100081,
  name: 'Kandinsky 5 Lite I2V 5s',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 30,
    thumbsUpCount: 16,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_kandinsky5_i2v-1.webp', type: 'image' }],
  user: { username: 'kandinskylab' },
  sourceUrl: 'https://huggingface.co/kandinskylab/Kandinsky-5.0-I2V-Lite-5s',
  description: { zh: 'Kandinsky 5.0 Lite i2v 5 秒图生视频', en: 'Kandinsky 5.0 Lite i2v 5-second image-to-video' },
  version: kandinsky5liteI2v5sVersion,
  versions: [kandinsky5liteI2v5sVersion],
}

const kandinsky5liteT2iVersion: HuggingFaceVersion = {
  id: -10000182,
  name: 'v1.0',
  baseModel: 'Kandinsky 5',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_kandinsky5_t2i-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'be7a9e1f002f3aded7bed95dfe664a762e66ce766876f137444aab13ba48b63f',
  },
  file: {
    url: 'https://huggingface.co/kandinskylab/Kandinsky-5.0-T2I-Lite/resolve/main/model/kandinsky5lite_t2i.safetensors',
    filename: 'kandinsky5lite_t2i.safetensors',
    modelType: 'diffusion_models',
    architecture: 'kandinsky5',
    sizeBytes: 12044328816,
    sha256: 'be7a9e1f002f3aded7bed95dfe664a762e66ce766876f137444aab13ba48b63f',
  },
}

const kandinsky5liteT2iModel: HuggingFaceModel = {
  id: -100082,
  name: 'Kandinsky 5 Lite T2i',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 27,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_kandinsky5_t2i-1.webp', type: 'image' }],
  user: { username: 'kandinskylab' },
  sourceUrl: 'https://huggingface.co/kandinskylab/Kandinsky-5.0-T2I-Lite',
  description: { zh: 'Kandinsky 5.0 Lite 文生图', en: 'Kandinsky 5.0 Lite text-to-image' },
  version: kandinsky5liteT2iVersion,
  versions: [kandinsky5liteT2iVersion],
}

const kandinsky5liteT2vSft5sVersion: HuggingFaceVersion = {
  id: -10000183,
  name: 'v1.0',
  baseModel: 'Kandinsky 5',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_kandinsky5_t2v-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '9bd1cb1e67d07de19458b9ad288b906815411c68dad7910d042ceb66f61f9f44',
  },
  file: {
    url: 'https://huggingface.co/kandinskylab/Kandinsky-5.0-T2V-Lite-sft-5s/resolve/main/model/kandinsky5lite_t2v_sft_5s.safetensors',
    filename: 'kandinsky5lite_t2v_sft_5s.safetensors',
    modelType: 'diffusion_models',
    architecture: 'kandinsky5',
    sizeBytes: 4573130528,
    sha256: '9bd1cb1e67d07de19458b9ad288b906815411c68dad7910d042ceb66f61f9f44',
  },
}

const kandinsky5liteT2vSft5sModel: HuggingFaceModel = {
  id: -100083,
  name: 'Kandinsky 5 Lite T2V SFT 5s',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 18,
    thumbsUpCount: 0,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_kandinsky5_t2v-1.webp', type: 'image' }],
  user: { username: 'kandinskylab' },
  sourceUrl: 'https://huggingface.co/kandinskylab/Kandinsky-5.0-T2V-Lite-sft-5s',
  description: { zh: 'Kandinsky 5.0 Lite t2v SFT 5 秒文生视频', en: 'Kandinsky 5.0 Lite t2v SFT 5-second text-to-video' },
  version: kandinsky5liteT2vSft5sVersion,
  versions: [kandinsky5liteT2vSft5sVersion],
}

const lensBf16Version: HuggingFaceVersion = {
  id: -10000184,
  name: 'v1.0',
  baseModel: 'Lens',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_lens_t2i-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'b1a33d05a2da4aef4d7c0c5692d5a143cbc9360c49b21c0f1b740d696e495f60',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Lens/resolve/main/diffusion_models/lens_bf16.safetensors',
    filename: 'lens_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'lens',
    sizeBytes: 8208595784,
    sha256: 'b1a33d05a2da4aef4d7c0c5692d5a143cbc9360c49b21c0f1b740d696e495f60',
  },
}

const lensBf16Model: HuggingFaceModel = {
  id: -100084,
  name: 'Lens BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 21695,
    thumbsUpCount: 54,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_lens_t2i-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Lens',
  description: { zh: 'Lens 文生图 (GPT-OSS 文本编码 + Flux.2 架构)', en: 'Lens text-to-image (GPT-OSS text encoder + Flux.2 architecture)' },
  version: lensBf16Version,
  versions: [lensBf16Version],
}

const lensTurboBf16Version: HuggingFaceVersion = {
  id: -10000185,
  name: 'v1.0',
  baseModel: 'Lens',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_lens_turbo_t2i-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'a9fc0e27261d9199d4e46e573a6b247f3cd94beec0241e61ae9eaee5ae9ef7c9',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Lens/resolve/main/diffusion_models/lens_turbo_bf16.safetensors',
    filename: 'lens_turbo_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'lens',
    sizeBytes: 8208595784,
    sha256: 'a9fc0e27261d9199d4e46e573a6b247f3cd94beec0241e61ae9eaee5ae9ef7c9',
  },
}

const lensTurboBf16Model: HuggingFaceModel = {
  id: -100085,
  name: 'Lens Turbo BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 21695,
    thumbsUpCount: 54,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_lens_turbo_t2i-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Lens',
  description: { zh: 'Lens Turbo 快速文生图', en: 'Lens Turbo fast text-to-image' },
  version: lensTurboBf16Version,
  versions: [lensTurboBf16Version],
}

const longcatImageBf16Version: HuggingFaceVersion = {
  id: -10000186,
  name: 'v1.0',
  baseModel: 'LongCat',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_longcat_text_to_image-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '7c83c314a3d879d43e5700072033256000f46a56900ae48b209a77ac1921488b',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/LongCat-Image/resolve/main/split_files/diffusion_models/longcat_image_bf16.safetensors',
    filename: 'longcat_image_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'longcat',
    sizeBytes: 12541383144,
    sha256: '7c83c314a3d879d43e5700072033256000f46a56900ae48b209a77ac1921488b',
  },
}

const longcatImageBf16Model: HuggingFaceModel = {
  id: -100086,
  name: 'LongCat Image BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 11242,
    thumbsUpCount: 19,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_longcat_text_to_image-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/LongCat-Image',
  description: { zh: 'LongCat-Image 文生图', en: 'LongCat-Image text-to-image' },
  version: longcatImageBf16Version,
  versions: [longcatImageBf16Version],
}

const longcatImageEditBf16Version: HuggingFaceVersion = {
  id: -10000187,
  name: 'v1.0',
  baseModel: 'LongCat',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_longcat_image_edit-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '8e65ba6ab2f6b323c1619347cd681e4ff78a017b608c82c7bf30f1d125925fab',
  },
  file: {
    url: 'https://huggingface.co/TalmajM/LongCat-Image-Edit_ComfyUI_repackaged/resolve/main/split_files/diffusion_models/longcat_image_edit_bf16.safetensors',
    filename: 'longcat_image_edit_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'longcat',
    sizeBytes: 12541383144,
    sha256: '8e65ba6ab2f6b323c1619347cd681e4ff78a017b608c82c7bf30f1d125925fab',
  },
}

const longcatImageEditBf16Model: HuggingFaceModel = {
  id: -100087,
  name: 'LongCat Image Edit BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 2,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_longcat_image_edit-1.webp', type: 'image' }],
  user: { username: 'TalmajM' },
  sourceUrl: 'https://huggingface.co/TalmajM/LongCat-Image-Edit_ComfyUI_repackaged',
  description: { zh: 'LongCat-Image Edit 图像编辑', en: 'LongCat-Image Edit image editing' },
  version: longcatImageEditBf16Version,
  versions: [longcatImageEditBf16Version],
}

const lotusDepthDV11Version: HuggingFaceVersion = {
  id: -10000188,
  name: 'v1.0',
  baseModel: 'Lotus',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux_depth_lora_example-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'dc1394219a04afdd9f72ad41ea0d3dfa435603fc7831a0ac5b884cc2b2ebf688',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/lotus/resolve/main/lotus-depth-d-v1-1.safetensors',
    filename: 'lotus-depth-d-v1-1.safetensors',
    modelType: 'diffusion_models',
    architecture: 'lotus',
    sizeBytes: 1735197352,
    sha256: 'dc1394219a04afdd9f72ad41ea0d3dfa435603fc7831a0ac5b884cc2b2ebf688',
  },
}

const lotusDepthDV11Model: HuggingFaceModel = {
  id: -100088,
  name: 'Lotus Depth D V1 1',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 19766,
    thumbsUpCount: 5,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux_depth_lora_example-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/lotus',
  description: { zh: 'Lotus 单目深度估计模型', en: 'Lotus monocular depth estimation model' },
  version: lotusDepthDV11Version,
  versions: [lotusDepthDV11Version],
}

const ltx219bDistilledTransformerOnlyBf16Version: HuggingFaceVersion = {
  id: -10000189,
  name: 'v1.0',
  baseModel: 'LTXV 2',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx_2_audio_to_video-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '2711d0565a6f5ea0a08525cf2e0f157441b01da4f80d212a5a5533f3551f723f',
  },
  file: {
    url: 'https://huggingface.co/Kijai/LTXV2_comfy/resolve/main/diffusion_models/ltx-2-19b-distilled_transformer_only_bf16.safetensors',
    filename: 'ltx-2-19b-distilled_transformer_only_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'ltxv',
    sizeBytes: 37759394560,
    sha256: '2711d0565a6f5ea0a08525cf2e0f157441b01da4f80d212a5a5533f3551f723f',
  },
}

const ltx219bDistilledTransformerOnlyBf16Model: HuggingFaceModel = {
  id: -100089,
  name: 'LTX-2 19B Distilled Transformer Only BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 18614,
    thumbsUpCount: 464,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx_2_audio_to_video-1.webp', type: 'image' }],
  user: { username: 'Kijai' },
  sourceUrl: 'https://huggingface.co/Kijai/LTXV2_comfy',
  description: { zh: 'LTX-2 19B Distilled 蒸馏视频生成 transformer', en: 'LTX-2 19B Distilled video-generation transformer' },
  version: ltx219bDistilledTransformerOnlyBf16Version,
  versions: [ltx219bDistilledTransformerOnlyBf16Version],
}

const ltx2322bDevTransformerOnlyBf16Version: HuggingFaceVersion = {
  id: -10000190,
  name: 'v1.0',
  baseModel: 'LTXV 2.3',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_ltx2_3_obscura_remova_lora_remove_object_from_video-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '0c83957f8c79d49c52ff5e3c0980a759d4dd532563d62cab35fda2b247606bd2',
  },
  file: {
    url: 'https://huggingface.co/Kijai/LTX2.3_comfy/resolve/main/diffusion_models/ltx-2.3-22b-dev_transformer_only_bf16.safetensors',
    filename: 'ltx-2.3-22b-dev_transformer_only_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'ltxv',
    sizeBytes: 42020149760,
    sha256: '0c83957f8c79d49c52ff5e3c0980a759d4dd532563d62cab35fda2b247606bd2',
  },
}

const ltx2322bDevTransformerOnlyBf16Model: HuggingFaceModel = {
  id: -100090,
  name: 'LTX-2.3 22B Dev Transformer Only BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 1059470,
    thumbsUpCount: 573,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_ltx2_3_obscura_remova_lora_remove_object_from_video-1.webp', type: 'image' }],
  user: { username: 'Kijai' },
  sourceUrl: 'https://huggingface.co/Kijai/LTX2.3_comfy',
  description: { zh: 'LTX-2.3 22B Dev 视频生成 transformer', en: 'LTX-2.3 22B Dev video-generation transformer' },
  version: ltx2322bDevTransformerOnlyBf16Version,
  versions: [ltx2322bDevTransformerOnlyBf16Version],
}

const omnigen2Fp16Version: HuggingFaceVersion = {
  id: -10000191,
  name: 'v1.0',
  baseModel: 'OmniGen2',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_omnigen2_image_edit-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '60dbde45107762d164bac463e1cf365e074b377fa843dc90cb2985fb211cd4de',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Omnigen2_ComfyUI_repackaged/resolve/main/split_files/diffusion_models/omnigen2_fp16.safetensors',
    filename: 'omnigen2_fp16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'omnigen2',
    sizeBytes: 7934384176,
    sha256: '60dbde45107762d164bac463e1cf365e074b377fa843dc90cb2985fb211cd4de',
  },
}

const omnigen2Fp16Model: HuggingFaceModel = {
  id: -100091,
  name: 'OmniGen2 FP16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 22989,
    thumbsUpCount: 30,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_omnigen2_image_edit-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Omnigen2_ComfyUI_repackaged',
  description: { zh: 'OmniGen2 通用文生图/图像编辑', en: 'OmniGen2 general text-to-image/image editing' },
  version: omnigen2Fp16Version,
  versions: [omnigen2Fp16Version],
}

const ovisImageBf16Version: HuggingFaceVersion = {
  id: -10000192,
  name: 'v1.0',
  baseModel: 'Ovis',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_ovis_text_to_image-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'eb3d9e1b201412b3b527472cf82a2c5add6b5a40a37e94d99f11c381f18a9e2b',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Ovis-Image/resolve/main/split_files/diffusion_models/ovis_image_bf16.safetensors',
    filename: 'ovis_image_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'ovis',
    sizeBytes: 14740943536,
    sha256: 'eb3d9e1b201412b3b527472cf82a2c5add6b5a40a37e94d99f11c381f18a9e2b',
  },
}

const ovisImageBf16Model: HuggingFaceModel = {
  id: -100092,
  name: 'Ovis Image BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 7013,
    thumbsUpCount: 32,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_ovis_text_to_image-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Ovis-Image',
  description: { zh: 'Ovis-Image 文生图', en: 'Ovis-Image text-to-image' },
  version: ovisImageBf16Version,
  versions: [ovisImageBf16Version],
}

const pidFlux11024To40964stepBf16Version: HuggingFaceVersion = {
  id: -10000193,
  name: 'v1.0',
  baseModel: 'Flux.1 D',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/utility_pid_latent_upscale_dit-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '17c282ed387edad7bfdd3189c5a17363d73e3d60b5e841dfded81c3b76e211ee',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/PixelDiT/resolve/main/diffusion_models/pid_flux1_1024_to_4096_4step_bf16.safetensors',
    filename: 'pid_flux1_1024_to_4096_4step_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'flux',
    sizeBytes: 2724747428,
    sha256: '17c282ed387edad7bfdd3189c5a17363d73e3d60b5e841dfded81c3b76e211ee',
  },
}

const pidFlux11024To40964stepBf16Model: HuggingFaceModel = {
  id: -100093,
  name: 'PiD Flux.1 1024 To 4096 4step BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 76527,
    thumbsUpCount: 135,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/utility_pid_latent_upscale_dit-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/PixelDiT',
  description: { zh: 'PiD Flux.1 1024→4096 像素级 4 步超分', en: 'PiD Flux.1 1024→4096 pixel-space 4-step upscaling' },
  version: pidFlux11024To40964stepBf16Version,
  versions: [pidFlux11024To40964stepBf16Version],
}

const pixeldit1300m1024pxBf16Version: HuggingFaceVersion = {
  id: -10000194,
  name: 'v1.0',
  baseModel: 'PixelDiT',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_pixeldit_t2i-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'd904bae12526c48a522a503b80668fbd45bae6398e9d6f3c2a3e76629552d4ff',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/PixelDiT/resolve/main/diffusion_models/pixeldit_1300m_1024px_bf16.safetensors',
    filename: 'pixeldit_1300m_1024px_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'pixeldit',
    sizeBytes: 2604985230,
    sha256: 'd904bae12526c48a522a503b80668fbd45bae6398e9d6f3c2a3e76629552d4ff',
  },
}

const pixeldit1300m1024pxBf16Model: HuggingFaceModel = {
  id: -100094,
  name: 'PixelDiT 1300m 1024px BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 76527,
    thumbsUpCount: 135,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_pixeldit_t2i-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/PixelDiT',
  description: { zh: 'PixelDiT 1.3B 1024px 像素空间文生图', en: 'PixelDiT 1.3B 1024px pixel-space text-to-image' },
  version: pixeldit1300m1024pxBf16Version,
  versions: [pixeldit1300m1024pxBf16Version],
}

const qwenImage2512Bf16Version: HuggingFaceVersion = {
  id: -10000195,
  name: 'v1.0',
  baseModel: 'Qwen Image 2512',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates_text_prompt_to_360hdr.app-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'cbf55390fff27dbc785046d7007b04e0c5dd7421e7ef128f2831eacb53a8e075',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI/resolve/main/split_files/diffusion_models/qwen_image_2512_bf16.safetensors',
    filename: 'qwen_image_2512_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'qwen',
    sizeBytes: 40861031488,
    sha256: 'cbf55390fff27dbc785046d7007b04e0c5dd7421e7ef128f2831eacb53a8e075',
  },
}

const qwenImage2512Bf16Model: HuggingFaceModel = {
  id: -100095,
  name: 'Qwen Image 2512 BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 1502351,
    thumbsUpCount: 461,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates_text_prompt_to_360hdr.app-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI',
  description: { zh: 'Qwen-Image 2512 文生图/编辑', en: 'Qwen-Image 2512 text-to-image/editing' },
  version: qwenImage2512Bf16Version,
  versions: [qwenImage2512Bf16Version],
}

const qwenImage2512Fp8E4m3fnVersion: HuggingFaceVersion = {
  id: -10000196,
  name: 'v1.0',
  baseModel: 'Qwen Image 2512',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_Image_2512-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '5dc80554d5d83390046a2f4a94ece06afb7700bf7b0aaf8bde9769793875876b',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI/resolve/main/split_files/diffusion_models/qwen_image_2512_fp8_e4m3fn.safetensors',
    filename: 'qwen_image_2512_fp8_e4m3fn.safetensors',
    modelType: 'diffusion_models',
    architecture: 'qwen',
    sizeBytes: 20430679144,
    sha256: '5dc80554d5d83390046a2f4a94ece06afb7700bf7b0aaf8bde9769793875876b',
  },
}

const qwenImage2512Fp8E4m3fnModel: HuggingFaceModel = {
  id: -100096,
  name: 'Qwen Image 2512 FP8 E4M3FN',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 1502351,
    thumbsUpCount: 461,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_Image_2512-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI',
  description: { zh: 'Qwen-Image 2512 fp8 文生图/编辑', en: 'Qwen-Image 2512 fp8 text-to-image/editing' },
  version: qwenImage2512Fp8E4m3fnVersion,
  versions: [qwenImage2512Fp8E4m3fnVersion],
}

const qwenImageEdit2509Fp8E4m3fnVersion: HuggingFaceVersion = {
  id: -10000197,
  name: 'v1.0',
  baseModel: 'Qwen Image Edit',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_edit_2509-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '318568f61951ab9da21100c7b896e3c1da67f0d2efad6421545e022cfaa2b2b4',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Qwen-Image-Edit_ComfyUI/resolve/main/split_files/diffusion_models/qwen_image_edit_2509_fp8_e4m3fn.safetensors',
    filename: 'qwen_image_edit_2509_fp8_e4m3fn.safetensors',
    modelType: 'diffusion_models',
    architecture: 'qwen',
    sizeBytes: 20430698424,
    sha256: '318568f61951ab9da21100c7b896e3c1da67f0d2efad6421545e022cfaa2b2b4',
  },
}

const qwenImageEdit2509Fp8E4m3fnModel: HuggingFaceModel = {
  id: -100097,
  name: 'Qwen Image Edit 2509 FP8 E4M3FN',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 871659,
    thumbsUpCount: 453,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_edit_2509-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Qwen-Image-Edit_ComfyUI',
  description: { zh: 'Qwen-Image Edit 2509 fp8 图像编辑', en: 'Qwen-Image Edit 2509 fp8 image editing' },
  version: qwenImageEdit2509Fp8E4m3fnVersion,
  versions: [qwenImageEdit2509Fp8E4m3fnVersion],
}

const qwenImageEdit2511Bf16Version: HuggingFaceVersion = {
  id: -10000198,
  name: 'v1.0',
  baseModel: 'Qwen Image Edit',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image-qwen_image_edit_2511_lora_inflation-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'ae42d927b5fac4f278b9a894554c727e619727a63622976f2d95625be4bce08c',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Qwen-Image-Edit_ComfyUI/resolve/main/split_files/diffusion_models/qwen_image_edit_2511_bf16.safetensors',
    filename: 'qwen_image_edit_2511_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'qwen',
    sizeBytes: 40861031560,
    sha256: 'ae42d927b5fac4f278b9a894554c727e619727a63622976f2d95625be4bce08c',
  },
}

const qwenImageEdit2511Bf16Model: HuggingFaceModel = {
  id: -100098,
  name: 'Qwen Image Edit 2511 BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 871659,
    thumbsUpCount: 453,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image-qwen_image_edit_2511_lora_inflation-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Qwen-Image-Edit_ComfyUI',
  description: { zh: 'Qwen-Image Edit 2511 图像编辑', en: 'Qwen-Image Edit 2511 image editing' },
  version: qwenImageEdit2511Bf16Version,
  versions: [qwenImageEdit2511Bf16Version],
}

const qwenImageEditFp8E4m3fnVersion: HuggingFaceVersion = {
  id: -10000199,
  name: 'v1.0',
  baseModel: 'Qwen Image Edit',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_edit-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '393c6743d1de2e9031b5197027b36116f2096958ccc0223526d34e1860266021',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Qwen-Image-Edit_ComfyUI/resolve/main/split_files/diffusion_models/qwen_image_edit_fp8_e4m3fn.safetensors',
    filename: 'qwen_image_edit_fp8_e4m3fn.safetensors',
    modelType: 'diffusion_models',
    architecture: 'qwen',
    sizeBytes: 20430635136,
    sha256: '393c6743d1de2e9031b5197027b36116f2096958ccc0223526d34e1860266021',
  },
}

const qwenImageEditFp8E4m3fnModel: HuggingFaceModel = {
  id: -100099,
  name: 'Qwen Image Edit FP8 E4M3FN',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 871659,
    thumbsUpCount: 453,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_edit-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Qwen-Image-Edit_ComfyUI',
  description: { zh: 'Qwen-Image Edit fp8 图像编辑', en: 'Qwen-Image Edit fp8 image editing' },
  version: qwenImageEditFp8E4m3fnVersion,
  versions: [qwenImageEditFp8E4m3fnVersion],
}

const qwenImageFp8E4m3fnVersion: HuggingFaceVersion = {
  id: -10000200,
  name: 'v1.0',
  baseModel: 'Qwen Image',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '98763a127701eb6fb59096f7742cb3aa7d64ed510b9f4e882d8351f8176e3ce3',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI/resolve/main/split_files/diffusion_models/qwen_image_fp8_e4m3fn.safetensors',
    filename: 'qwen_image_fp8_e4m3fn.safetensors',
    modelType: 'diffusion_models',
    architecture: 'qwen',
    sizeBytes: 20430635136,
    sha256: '98763a127701eb6fb59096f7742cb3aa7d64ed510b9f4e882d8351f8176e3ce3',
  },
}

const qwenImageFp8E4m3fnModel: HuggingFaceModel = {
  id: -100100,
  name: 'Qwen Image FP8 E4M3FN',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 1502351,
    thumbsUpCount: 461,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI',
  description: { zh: 'Qwen-Image fp8 文生图', en: 'Qwen-Image fp8 text-to-image' },
  version: qwenImageFp8E4m3fnVersion,
  versions: [qwenImageFp8E4m3fnVersion],
}

const qwenImageLayeredBf16Version: HuggingFaceVersion = {
  id: -10000201,
  name: 'v1.0',
  baseModel: 'Qwen Image Layered',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_layered-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '736a424a7abe52613b1fb4445cad3cd4603dc00055ad5ec790e3b8b1550290fd',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Qwen-Image-Layered_ComfyUI/resolve/main/split_files/diffusion_models/qwen_image_layered_bf16.safetensors',
    filename: 'qwen_image_layered_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'qwen',
    sizeBytes: 40861043888,
    sha256: '736a424a7abe52613b1fb4445cad3cd4603dc00055ad5ec790e3b8b1550290fd',
  },
}

const qwenImageLayeredBf16Model: HuggingFaceModel = {
  id: -100101,
  name: 'Qwen Image Layered BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 29699,
    thumbsUpCount: 63,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_layered-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Qwen-Image-Layered_ComfyUI',
  description: { zh: 'Qwen-Image Layered 分层图像生成', en: 'Qwen-Image Layered layered image generation' },
  version: qwenImageLayeredBf16Version,
  versions: [qwenImageLayeredBf16Version],
}

const qwenImageLayeredControlBf16Version: HuggingFaceVersion = {
  id: -10000202,
  name: 'v1.0',
  baseModel: 'Qwen Image Layered',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_layered_control-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '63b1966f0423bdc94d87273b8958de91e0a8f642c635f9113632d09cae3aa4ad',
  },
  file: {
    url: 'https://huggingface.co/DiffSynth-Studio/Qwen-Image-Layered-Control/resolve/main/qwen_image_layered_control_bf16.safetensors',
    filename: 'qwen_image_layered_control_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'qwen',
    sizeBytes: 40861043888,
    sha256: '63b1966f0423bdc94d87273b8958de91e0a8f642c635f9113632d09cae3aa4ad',
  },
}

const qwenImageLayeredControlBf16Model: HuggingFaceModel = {
  id: -100102,
  name: 'Qwen Image Layered Control BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 19,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_layered_control-1.webp', type: 'image' }],
  user: { username: 'DiffSynth-Studio' },
  sourceUrl: 'https://huggingface.co/DiffSynth-Studio/Qwen-Image-Layered-Control',
  description: { zh: 'Qwen-Image Layered Control 分层控制图像生成', en: 'Qwen-Image Layered Control layered image generation' },
  version: qwenImageLayeredControlBf16Version,
  versions: [qwenImageLayeredControlBf16Version],
}

const rtDetrV4XHgnetFp16Version: HuggingFaceVersion = {
  id: -10000203,
  name: 'v1.0',
  baseModel: 'RT-DETR',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/utility_sdpose_multi_person-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '581f9af9bbabb664d1891cbccd823308b176ecd409146f954dfa39af3bec2476',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/SDPose/resolve/main/diffusion_models/rt_detr_v4-x-hgnet_fp16.safetensors',
    filename: 'rt_detr_v4-x-hgnet_fp16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'rtdetr',
    sizeBytes: 123968978,
    sha256: '581f9af9bbabb664d1891cbccd823308b176ecd409146f954dfa39af3bec2476',
  },
}

const rtDetrV4XHgnetFp16Model: HuggingFaceModel = {
  id: -100103,
  name: 'RT-DETR V4 X Hgnet FP16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 25964,
    thumbsUpCount: 34,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/utility_sdpose_multi_person-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/SDPose',
  description: { zh: 'RT-DETR v4-X-HGNet 目标检测模型 (SDPose 用)', en: 'RT-DETR v4-X-HGNet object detector (used by SDPose)' },
  version: rtDetrV4XHgnetFp16Version,
  versions: [rtDetrV4XHgnetFp16Version],
}

const triposplatFp16Version: HuggingFaceVersion = {
  id: -10000204,
  name: 'v1.0',
  baseModel: 'TripoSplat',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/3d_triposplat_image_to_gaussian_splat-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'c870b97ac1d6bc9177608a5ec625e19ef9f3c5019aa68f64b0fb7803abcd6d20',
  },
  file: {
    url: 'https://huggingface.co/VAST-AI/TripoSplat/resolve/main/diffusion_models/triposplat_fp16.safetensors',
    filename: 'triposplat_fp16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'triposplat',
    sizeBytes: 741106994,
    sha256: 'c870b97ac1d6bc9177608a5ec625e19ef9f3c5019aa68f64b0fb7803abcd6d20',
  },
}

const triposplatFp16Model: HuggingFaceModel = {
  id: -100104,
  name: 'Triposplat FP16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 112,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/3d_triposplat_image_to_gaussian_splat-1.webp', type: 'image' }],
  user: { username: 'VAST-AI' },
  sourceUrl: 'https://huggingface.co/VAST-AI/TripoSplat',
  description: { zh: 'TripoSplat 单图生成 3D 高斯泼溅', en: 'TripoSplat single-image to 3D Gaussian splatting' },
  version: triposplatFp16Version,
  versions: [triposplatFp16Version],
}

const voidPass1Version: HuggingFaceVersion = {
  id: -10000205,
  name: 'v1.0',
  baseModel: 'CogVideoX-Fun 1.5',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/utility_void_video_inpainting-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'f3fff936d57008c39054e37ae0db6a3fd3f48ccaf1291a186e28d8760d68e6f3',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/void-model/resolve/main/diffusion_models/void_pass1.safetensors',
    filename: 'void_pass1.safetensors',
    modelType: 'diffusion_models',
    architecture: 'cogvideox',
    sizeBytes: 11143025952,
    sha256: 'f3fff936d57008c39054e37ae0db6a3fd3f48ccaf1291a186e28d8760d68e6f3',
  },
}

const voidPass1Model: HuggingFaceModel = {
  id: -100105,
  name: 'Void Pass1',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 24,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/utility_void_video_inpainting-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/void-model',
  description: { zh: 'VOID 视频物体删除 inpainting pass1', en: 'VOID video object removal, inpainting pass 1' },
  version: voidPass1Version,
  versions: [voidPass1Version],
}

const voidPass2Version: HuggingFaceVersion = {
  id: -10000206,
  name: 'v1.0',
  baseModel: 'CogVideoX-Fun 1.5',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/utility_void_video_inpainting-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '884d96ae3be9e2c899f15446aee69260f56e21496c1005400fc6676701e67704',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/void-model/resolve/main/diffusion_models/void_pass2.safetensors',
    filename: 'void_pass2.safetensors',
    modelType: 'diffusion_models',
    architecture: 'cogvideox',
    sizeBytes: 11143025952,
    sha256: '884d96ae3be9e2c899f15446aee69260f56e21496c1005400fc6676701e67704',
  },
}

const voidPass2Model: HuggingFaceModel = {
  id: -100106,
  name: 'Void Pass2',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 24,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/utility_void_video_inpainting-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/void-model',
  description: { zh: 'VOID 视频物体删除 inpainting pass2', en: 'VOID video object removal, inpainting pass 2' },
  version: voidPass2Version,
  versions: [voidPass2Version],
}

const wan21Flf2v720p14BFp16Version: HuggingFaceVersion = {
  id: -10000207,
  name: 'v1.0',
  baseModel: 'Wan Video 14B i2v',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/wan2.1_flf2v_720_f16-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'bf4ac25667d00f53f49df02c5771f5aa7801c1dcb9b3ccade1407687c426d030',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/resolve/main/split_files/diffusion_models/wan2.1_flf2v_720p_14B_fp16.safetensors',
    filename: 'wan2.1_flf2v_720p_14B_fp16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan21',
    sizeBytes: 32792693440,
    sha256: 'bf4ac25667d00f53f49df02c5771f5aa7801c1dcb9b3ccade1407687c426d030',
  },
}

const wan21Flf2v720p14BFp16Model: HuggingFaceModel = {
  id: -100107,
  name: 'Wan 2.1 FLF2V 720p 14B FP16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 2264284,
    thumbsUpCount: 948,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/wan2.1_flf2v_720_f16-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged',
  description: { zh: 'Wan 2.1 FLF2V 首尾帧到视频 14B 720p', en: 'Wan 2.1 FLF2V first-last-frame to video, 14B 720p' },
  version: wan21Flf2v720p14BFp16Version,
  versions: [wan21Flf2v720p14BFp16Version],
}

const wan21FunCameraV1113BBf16Version: HuggingFaceVersion = {
  id: -10000208,
  name: 'v1.0',
  baseModel: 'Wan Video 1.3B i2v',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2.1_fun_camera_v1.1_1.3B-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '1a648f6fbb543dd6ac9f2f9af1ca4bc1bbe460482ee4d7984d50565699e97398',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/resolve/main/split_files/diffusion_models/wan2.1_fun_camera_v1.1_1.3B_bf16.safetensors',
    filename: 'wan2.1_fun_camera_v1.1_1.3B_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan21',
    sizeBytes: 3232727784,
    sha256: '1a648f6fbb543dd6ac9f2f9af1ca4bc1bbe460482ee4d7984d50565699e97398',
  },
}

const wan21FunCameraV1113BBf16Model: HuggingFaceModel = {
  id: -100108,
  name: 'Wan 2.1 Fun Camera V1.1 1.3B BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 2264284,
    thumbsUpCount: 948,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2.1_fun_camera_v1.1_1.3B-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged',
  description: { zh: 'Wan 2.1 Fun-Camera 相机控制 1.3B', en: 'Wan 2.1 Fun-Camera camera control 1.3B' },
  version: wan21FunCameraV1113BBf16Version,
  versions: [wan21FunCameraV1113BBf16Version],
}

const wan21FunCameraV1114BBf16Version: HuggingFaceVersion = {
  id: -10000209,
  name: 'v1.0',
  baseModel: 'Wan Video 14B i2v',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2.1_fun_camera_v1.1_14B-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'f519d276502dcdb0e657d32faca64a5bf7d47b3c2b2c9b12bb849e9e0f3c495f',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/resolve/main/split_files/diffusion_models/wan2.1_fun_camera_v1.1_14B_bf16.safetensors',
    filename: 'wan2.1_fun_camera_v1.1_14B_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan21',
    sizeBytes: 33796394608,
    sha256: 'f519d276502dcdb0e657d32faca64a5bf7d47b3c2b2c9b12bb849e9e0f3c495f',
  },
}

const wan21FunCameraV1114BBf16Model: HuggingFaceModel = {
  id: -100109,
  name: 'Wan 2.1 Fun Camera V1.1 14B BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 2264284,
    thumbsUpCount: 948,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2.1_fun_camera_v1.1_14B-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged',
  description: { zh: 'Wan 2.1 Fun-Camera 相机控制 14B', en: 'Wan 2.1 Fun-Camera camera control 14B' },
  version: wan21FunCameraV1114BBf16Version,
  versions: [wan21FunCameraV1114BBf16Version],
}

const wan21FunControl13BBf16Version: HuggingFaceVersion = {
  id: -10000210,
  name: 'v1.0',
  baseModel: 'Wan Video 1.3B i2v',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/wan2.1_fun_control-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '9ff6289322b41bf187206eac2a57e85ce85c9ee5bfe8bc44eabeaeb86b44129a',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/resolve/main/split_files/diffusion_models/wan2.1_fun_control_1.3B_bf16.safetensors',
    filename: 'wan2.1_fun_control_1.3B_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan21',
    sizeBytes: 3129105448,
    sha256: '9ff6289322b41bf187206eac2a57e85ce85c9ee5bfe8bc44eabeaeb86b44129a',
  },
}

const wan21FunControl13BBf16Model: HuggingFaceModel = {
  id: -100110,
  name: 'Wan 2.1 Fun Control 1.3B BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 2264284,
    thumbsUpCount: 948,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/wan2.1_fun_control-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged',
  description: { zh: 'Wan 2.1 Fun-Control 视频控制 1.3B', en: 'Wan 2.1 Fun-Control video control 1.3B' },
  version: wan21FunControl13BBf16Version,
  versions: [wan21FunControl13BBf16Version],
}

const wan21FunInp13BBf16Version: HuggingFaceVersion = {
  id: -10000211,
  name: 'v1.0',
  baseModel: 'Wan Video 1.3B i2v',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/wan2.1_fun_inp-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '8495d2b1673ffb18abb548a64ff3b0e4bd367734f653096f7a8a3ad46954d511',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/resolve/main/split_files/diffusion_models/wan2.1_fun_inp_1.3B_bf16.safetensors',
    filename: 'wan2.1_fun_inp_1.3B_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan21',
    sizeBytes: 3128957992,
    sha256: '8495d2b1673ffb18abb548a64ff3b0e4bd367734f653096f7a8a3ad46954d511',
  },
}

const wan21FunInp13BBf16Model: HuggingFaceModel = {
  id: -100111,
  name: 'Wan 2.1 Fun INP 1.3B BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 2264284,
    thumbsUpCount: 948,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/wan2.1_fun_inp-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged',
  description: { zh: 'Wan 2.1 Fun-Inpaint 视频修复 1.3B', en: 'Wan 2.1 Fun-Inpaint video inpainting 1.3B' },
  version: wan21FunInp13BBf16Version,
  versions: [wan21FunInp13BBf16Version],
}

const wan21I2v480p14BFp16Version: HuggingFaceVersion = {
  id: -10000212,
  name: 'v1.0',
  baseModel: 'Wan Video 14B i2v',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_to_video_wan-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '27988f6b510eb8d5fdd7485671b54897f8683f2bba7a772c5671be21d3491253',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/resolve/main/split_files/diffusion_models/wan2.1_i2v_480p_14B_fp16.safetensors',
    filename: 'wan2.1_i2v_480p_14B_fp16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan21',
    sizeBytes: 32791377504,
    sha256: '27988f6b510eb8d5fdd7485671b54897f8683f2bba7a772c5671be21d3491253',
  },
}

const wan21I2v480p14BFp16Model: HuggingFaceModel = {
  id: -100112,
  name: 'Wan 2.1 I2V 480p 14B FP16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 2264284,
    thumbsUpCount: 948,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_to_video_wan-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged',
  description: { zh: 'Wan 2.1 i2v 480p 14B 图生视频', en: 'Wan 2.1 i2v 480p 14B image-to-video' },
  version: wan21I2v480p14BFp16Version,
  versions: [wan21I2v480p14BFp16Version],
}

const wan21T2v13BFp16Version: HuggingFaceVersion = {
  id: -10000213,
  name: 'v1.0',
  baseModel: 'Wan Video 1.3B t2v',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/text_to_video_wan-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'be531024cd9018cb5b48c40cfbb6a6191645b1c792eb8bf4f8c1c6e10f924dc5',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/resolve/main/split_files/diffusion_models/wan2.1_t2v_1.3B_fp16.safetensors',
    filename: 'wan2.1_t2v_1.3B_fp16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan21',
    sizeBytes: 2838303560,
    sha256: 'be531024cd9018cb5b48c40cfbb6a6191645b1c792eb8bf4f8c1c6e10f924dc5',
  },
}

const wan21T2v13BFp16Model: HuggingFaceModel = {
  id: -100113,
  name: 'Wan 2.1 T2V 1.3B FP16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 2264284,
    thumbsUpCount: 948,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/text_to_video_wan-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged',
  description: { zh: 'Wan 2.1 t2v 1.3B 文生视频', en: 'Wan 2.1 t2v 1.3B text-to-video' },
  version: wan21T2v13BFp16Version,
  versions: [wan21T2v13BFp16Version],
}

const wan21T2v14BFp8ScaledVersion: HuggingFaceVersion = {
  id: -10000214,
  name: 'v1.0',
  baseModel: 'Wan Video 14B t2v',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2.1_alpha_t2v_14B-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '2e39adde59c5e0e90edbb35873126b0d67928b5c11c501e384e976d6dc597cce',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/resolve/main/split_files/diffusion_models/wan2.1_t2v_14B_fp8_scaled.safetensors',
    filename: 'wan2.1_t2v_14B_fp8_scaled.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan21',
    sizeBytes: 14293896178,
    sha256: '2e39adde59c5e0e90edbb35873126b0d67928b5c11c501e384e976d6dc597cce',
  },
}

const wan21T2v14BFp8ScaledModel: HuggingFaceModel = {
  id: -100114,
  name: 'Wan 2.1 T2V 14B FP8',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 2264284,
    thumbsUpCount: 948,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2.1_alpha_t2v_14B-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged',
  description: { zh: 'Wan 2.1 t2v 14B fp8 文生视频', en: 'Wan 2.1 t2v 14B fp8 text-to-video' },
  version: wan21T2v14BFp8ScaledVersion,
  versions: [wan21T2v14BFp8ScaledVersion],
}

const wan21Vace13BFp16Version: HuggingFaceVersion = {
  id: -10000215,
  name: 'v1.0',
  baseModel: 'Wan Video 1.3B t2v',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan_vace_14B_ref2v-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '640ccc0577e6a5d4bb15cd91b11b699ef914fc55f126c5a1c544e152130784f2',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/resolve/main/split_files/diffusion_models/wan2.1_vace_1.3B_fp16.safetensors',
    filename: 'wan2.1_vace_1.3B_fp16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan21',
    sizeBytes: 4309519800,
    sha256: '640ccc0577e6a5d4bb15cd91b11b699ef914fc55f126c5a1c544e152130784f2',
  },
}

const wan21Vace13BFp16Model: HuggingFaceModel = {
  id: -100115,
  name: 'Wan 2.1 VACE 1.3B FP16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 2264284,
    thumbsUpCount: 948,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan_vace_14B_ref2v-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged',
  description: { zh: 'Wan 2.1 VACE 视频编辑 1.3B', en: 'Wan 2.1 VACE video editing 1.3B' },
  version: wan21Vace13BFp16Version,
  versions: [wan21Vace13BFp16Version],
}

const wan21Vace14BFp16Version: HuggingFaceVersion = {
  id: -10000216,
  name: 'v1.0',
  baseModel: 'Wan Video 14B t2v',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_sirolim_seamless_loop-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'f202a5c59b8a91ada1862c46a038214f1f7f216c61ec8350d25f69b919da4307',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/resolve/main/split_files/diffusion_models/wan2.1_vace_14B_fp16.safetensors',
    filename: 'wan2.1_vace_14B_fp16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan21',
    sizeBytes: 34675323640,
    sha256: 'f202a5c59b8a91ada1862c46a038214f1f7f216c61ec8350d25f69b919da4307',
  },
}

const wan21Vace14BFp16Model: HuggingFaceModel = {
  id: -100116,
  name: 'Wan 2.1 VACE 14B FP16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 2264284,
    thumbsUpCount: 948,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_sirolim_seamless_loop-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged',
  description: { zh: 'Wan 2.1 VACE 视频编辑 14B', en: 'Wan 2.1 VACE video editing 14B' },
  version: wan21Vace14BFp16Version,
  versions: [wan21Vace14BFp16Version],
}

const wan22FunCameraHighNoise14BFp8ScaledVersion: HuggingFaceVersion = {
  id: -10000217,
  name: 'v1.0',
  baseModel: 'Wan Video 2.2 I2V-A14B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_14B_fun_camera-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '89a99cb5ab29e388f2e24fddac48eab4d88ca339d236c7a8d96aabacd0f525ae',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/diffusion_models/wan2.2_fun_camera_high_noise_14B_fp8_scaled.safetensors',
    filename: 'wan2.2_fun_camera_high_noise_14B_fp8_scaled.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan22_camera',
    sizeBytes: 15301408048,
    sha256: '89a99cb5ab29e388f2e24fddac48eab4d88ca339d236c7a8d96aabacd0f525ae',
  },
}

const wan22FunCameraHighNoise14BFp8ScaledModel: HuggingFaceModel = {
  id: -100117,
  name: 'Wan 2.2 Fun Camera High Noise 14B FP8',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 5505573,
    thumbsUpCount: 827,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_14B_fun_camera-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged',
  description: { zh: 'Wan 2.2 Fun-Camera 相机控制 high_noise 14B (i2v)', en: 'Wan 2.2 Fun-Camera camera control high_noise 14B (i2v)' },
  version: wan22FunCameraHighNoise14BFp8ScaledVersion,
  versions: [wan22FunCameraHighNoise14BFp8ScaledVersion],
}

const wan22FunCameraLowNoise14BFp8ScaledVersion: HuggingFaceVersion = {
  id: -10000218,
  name: 'v1.0',
  baseModel: 'Wan Video 2.2 I2V-A14B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_14B_fun_camera-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'a2b7b361e3fad907958aa6ad662a3673bad5ffdce14706cffde4baabb98f9020',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/diffusion_models/wan2.2_fun_camera_low_noise_14B_fp8_scaled.safetensors',
    filename: 'wan2.2_fun_camera_low_noise_14B_fp8_scaled.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan22_camera',
    sizeBytes: 15301408048,
    sha256: 'a2b7b361e3fad907958aa6ad662a3673bad5ffdce14706cffde4baabb98f9020',
  },
}

const wan22FunCameraLowNoise14BFp8ScaledModel: HuggingFaceModel = {
  id: -100118,
  name: 'Wan 2.2 Fun Camera Low Noise 14B FP8',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 5505573,
    thumbsUpCount: 827,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_14B_fun_camera-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged',
  description: { zh: 'Wan 2.2 Fun-Camera 相机控制 low_noise 14B (i2v)', en: 'Wan 2.2 Fun-Camera camera control low_noise 14B (i2v)' },
  version: wan22FunCameraLowNoise14BFp8ScaledVersion,
  versions: [wan22FunCameraLowNoise14BFp8ScaledVersion],
}

const wan22FunControl5BBf16Version: HuggingFaceVersion = {
  id: -10000219,
  name: 'v1.0',
  baseModel: 'Wan Video 2.2 TI2V-5B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_5B_fun_control-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'ace4718a7c87ee3e5606a68ab79142c4395e81aece76b8120bc886f0fbbe1d16',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/diffusion_models/wan2.2_fun_control_5B_bf16.safetensors',
    filename: 'wan2.2_fun_control_5B_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan22_5b',
    sizeBytes: 10003303280,
    sha256: 'ace4718a7c87ee3e5606a68ab79142c4395e81aece76b8120bc886f0fbbe1d16',
  },
}

const wan22FunControl5BBf16Model: HuggingFaceModel = {
  id: -100119,
  name: 'Wan 2.2 Fun Control 5B BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 5505573,
    thumbsUpCount: 827,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_5B_fun_control-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged',
  description: { zh: 'Wan 2.2 Fun-Control 视频控制 5B', en: 'Wan 2.2 Fun-Control video control 5B' },
  version: wan22FunControl5BBf16Version,
  versions: [wan22FunControl5BBf16Version],
}

const wan22FunControlHighNoise14BFp8ScaledVersion: HuggingFaceVersion = {
  id: -10000220,
  name: 'v1.0',
  baseModel: 'Wan Video 2.2 I2V-A14B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_14B_fun_control-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'aa2f6b6f4cfc8a75a273a075db31730530f93320a996b153b8825205c3a3c498',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/diffusion_models/wan2.2_fun_control_high_noise_14B_fp8_scaled.safetensors',
    filename: 'wan2.2_fun_control_high_noise_14B_fp8_scaled.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan22_i2v',
    sizeBytes: 14296064656,
    sha256: 'aa2f6b6f4cfc8a75a273a075db31730530f93320a996b153b8825205c3a3c498',
  },
}

const wan22FunControlHighNoise14BFp8ScaledModel: HuggingFaceModel = {
  id: -100120,
  name: 'Wan 2.2 Fun Control High Noise 14B FP8',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 5505573,
    thumbsUpCount: 827,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_14B_fun_control-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged',
  description: { zh: 'Wan 2.2 Fun-Control 视频控制 high_noise 14B (i2v)', en: 'Wan 2.2 Fun-Control video control high_noise 14B (i2v)' },
  version: wan22FunControlHighNoise14BFp8ScaledVersion,
  versions: [wan22FunControlHighNoise14BFp8ScaledVersion],
}

const wan22FunControlLowNoise14BFp8ScaledVersion: HuggingFaceVersion = {
  id: -10000221,
  name: 'v1.0',
  baseModel: 'Wan Video 2.2 I2V-A14B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_14B_fun_control-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '0f83c7b1cd6d509ff3504a8f604ca9d9876a8b1ed04f6e05095c4a7ccb9009cd',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/diffusion_models/wan2.2_fun_control_low_noise_14B_fp8_scaled.safetensors',
    filename: 'wan2.2_fun_control_low_noise_14B_fp8_scaled.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan22_i2v',
    sizeBytes: 14296064656,
    sha256: '0f83c7b1cd6d509ff3504a8f604ca9d9876a8b1ed04f6e05095c4a7ccb9009cd',
  },
}

const wan22FunControlLowNoise14BFp8ScaledModel: HuggingFaceModel = {
  id: -100121,
  name: 'Wan 2.2 Fun Control Low Noise 14B FP8',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 5505573,
    thumbsUpCount: 827,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_14B_fun_control-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged',
  description: { zh: 'Wan 2.2 Fun-Control 视频控制 low_noise 14B (i2v)', en: 'Wan 2.2 Fun-Control video control low_noise 14B (i2v)' },
  version: wan22FunControlLowNoise14BFp8ScaledVersion,
  versions: [wan22FunControlLowNoise14BFp8ScaledVersion],
}

const wan22FunInpaint5BBf16Version: HuggingFaceVersion = {
  id: -10000222,
  name: 'v1.0',
  baseModel: 'Wan Video 2.2 TI2V-5B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_5B_fun_inpaint-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '680a45b769e2e6ed0ef3710a32ad824baa85d546e534b6f49adcd2b32d42d29a',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/diffusion_models/wan2.2_fun_inpaint_5B_bf16.safetensors',
    filename: 'wan2.2_fun_inpaint_5B_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan22_5b',
    sizeBytes: 10000937656,
    sha256: '680a45b769e2e6ed0ef3710a32ad824baa85d546e534b6f49adcd2b32d42d29a',
  },
}

const wan22FunInpaint5BBf16Model: HuggingFaceModel = {
  id: -100122,
  name: 'Wan 2.2 Fun Inpaint 5B BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 5505573,
    thumbsUpCount: 827,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_5B_fun_inpaint-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged',
  description: { zh: 'Wan 2.2 Fun-Inpaint 视频修复 5B', en: 'Wan 2.2 Fun-Inpaint video inpainting 5B' },
  version: wan22FunInpaint5BBf16Version,
  versions: [wan22FunInpaint5BBf16Version],
}

const wan22FunInpaintHighNoise14BFp8ScaledVersion: HuggingFaceVersion = {
  id: -10000223,
  name: 'v1.0',
  baseModel: 'Wan Video 2.2 I2V-A14B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_14B_fun_inpaint-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '6106c137d8a921bc17d579c3e9deaa4fc4fadbc77fbe733f43ff19bb33ec3995',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/diffusion_models/wan2.2_fun_inpaint_high_noise_14B_fp8_scaled.safetensors',
    filename: 'wan2.2_fun_inpaint_high_noise_14B_fp8_scaled.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan22_i2v',
    sizeBytes: 14294743520,
    sha256: '6106c137d8a921bc17d579c3e9deaa4fc4fadbc77fbe733f43ff19bb33ec3995',
  },
}

const wan22FunInpaintHighNoise14BFp8ScaledModel: HuggingFaceModel = {
  id: -100123,
  name: 'Wan 2.2 Fun Inpaint High Noise 14B FP8',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 5505573,
    thumbsUpCount: 827,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_14B_fun_inpaint-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged',
  description: { zh: 'Wan 2.2 Fun-Inpaint 视频修复 high_noise 14B (i2v)', en: 'Wan 2.2 Fun-Inpaint video inpainting high_noise 14B (i2v)' },
  version: wan22FunInpaintHighNoise14BFp8ScaledVersion,
  versions: [wan22FunInpaintHighNoise14BFp8ScaledVersion],
}

const wan22FunInpaintLowNoise14BFp8ScaledVersion: HuggingFaceVersion = {
  id: -10000224,
  name: 'v1.0',
  baseModel: 'Wan Video 2.2 I2V-A14B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_14B_fun_inpaint-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'a3981f3e0f79c59fb3cffe1240ee34656bbc57e599101fac2b7140461037ab9c',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/diffusion_models/wan2.2_fun_inpaint_low_noise_14B_fp8_scaled.safetensors',
    filename: 'wan2.2_fun_inpaint_low_noise_14B_fp8_scaled.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan22_i2v',
    sizeBytes: 14294743520,
    sha256: 'a3981f3e0f79c59fb3cffe1240ee34656bbc57e599101fac2b7140461037ab9c',
  },
}

const wan22FunInpaintLowNoise14BFp8ScaledModel: HuggingFaceModel = {
  id: -100124,
  name: 'Wan 2.2 Fun Inpaint Low Noise 14B FP8',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 5505573,
    thumbsUpCount: 827,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_14B_fun_inpaint-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged',
  description: { zh: 'Wan 2.2 Fun-Inpaint 视频修复 low_noise 14B (i2v)', en: 'Wan 2.2 Fun-Inpaint video inpainting low_noise 14B (i2v)' },
  version: wan22FunInpaintLowNoise14BFp8ScaledVersion,
  versions: [wan22FunInpaintLowNoise14BFp8ScaledVersion],
}

const wan22I2vHighNoise14BFp8ScaledVersion: HuggingFaceVersion = {
  id: -10000225,
  name: 'v1.0',
  baseModel: 'Wan Video 2.2 I2V-A14B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_rob_split_stack_qwen_multi_wan22-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '6122e79d55e0f235698d11d657f3b196c5273c830da00b2b013c5a048d5e6a42',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/diffusion_models/wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors',
    filename: 'wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan22_i2v',
    sizeBytes: 14294742832,
    sha256: '6122e79d55e0f235698d11d657f3b196c5273c830da00b2b013c5a048d5e6a42',
  },
}

const wan22I2vHighNoise14BFp8ScaledModel: HuggingFaceModel = {
  id: -100125,
  name: 'Wan 2.2 I2V High Noise 14B FP8',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 5505573,
    thumbsUpCount: 827,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_rob_split_stack_qwen_multi_wan22-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged',
  description: { zh: 'Wan 2.2 i2v high_noise 14B 图生视频', en: 'Wan 2.2 i2v high_noise 14B image-to-video' },
  version: wan22I2vHighNoise14BFp8ScaledVersion,
  versions: [wan22I2vHighNoise14BFp8ScaledVersion],
}

const wan22I2vLowNoise14BFp8ScaledVersion: HuggingFaceVersion = {
  id: -10000226,
  name: 'v1.0',
  baseModel: 'Wan Video 2.2 I2V-A14B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_rob_split_stack_qwen_multi_wan22-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '5471a457b6ac404202a5fbe6c11595a3d5641fc766b00f38763f72303fffc21e',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/diffusion_models/wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors',
    filename: 'wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan22_i2v',
    sizeBytes: 14294742832,
    sha256: '5471a457b6ac404202a5fbe6c11595a3d5641fc766b00f38763f72303fffc21e',
  },
}

const wan22I2vLowNoise14BFp8ScaledModel: HuggingFaceModel = {
  id: -100126,
  name: 'Wan 2.2 I2V Low Noise 14B FP8',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 5505573,
    thumbsUpCount: 827,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_rob_split_stack_qwen_multi_wan22-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged',
  description: { zh: 'Wan 2.2 i2v low_noise 14B 图生视频', en: 'Wan 2.2 i2v low_noise 14B image-to-video' },
  version: wan22I2vLowNoise14BFp8ScaledVersion,
  versions: [wan22I2vLowNoise14BFp8ScaledVersion],
}

const wan22S2v14BFp8ScaledVersion: HuggingFaceVersion = {
  id: -10000227,
  name: 'v1.0',
  baseModel: 'Wan Video 2.2 T2V-A14B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_14B_s2v-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '140e75af5534ac3d91e710d9df756f7032addd64b341ba2c1c70e3e6da9aa216',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/diffusion_models/wan2.2_s2v_14B_fp8_scaled.safetensors',
    filename: 'wan2.2_s2v_14B_fp8_scaled.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan22_s2v',
    sizeBytes: 16394832474,
    sha256: '140e75af5534ac3d91e710d9df756f7032addd64b341ba2c1c70e3e6da9aa216',
  },
}

const wan22S2v14BFp8ScaledModel: HuggingFaceModel = {
  id: -100127,
  name: 'Wan 2.2 S2V 14B FP8',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 5505573,
    thumbsUpCount: 827,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_14B_s2v-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged',
  description: { zh: 'Wan 2.2 S2V 音频驱动视频 14B (基于 t2v)', en: 'Wan 2.2 S2V audio-driven video 14B (t2v based)' },
  version: wan22S2v14BFp8ScaledVersion,
  versions: [wan22S2v14BFp8ScaledVersion],
}

const wan22T2vHighNoise14BFp8ScaledVersion: HuggingFaceVersion = {
  id: -10000228,
  name: 'v1.0',
  baseModel: 'Wan Video 2.2 T2V-A14B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_14B_t2v-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'cad711ae211c8b23455ec68cd6a190a33a3d874234a77eb57266d73f8f0e6c9f',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/diffusion_models/wan2.2_t2v_high_noise_14B_fp8_scaled.safetensors',
    filename: 'wan2.2_t2v_high_noise_14B_fp8_scaled.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan22_t2v',
    sizeBytes: 14293923632,
    sha256: 'cad711ae211c8b23455ec68cd6a190a33a3d874234a77eb57266d73f8f0e6c9f',
  },
}

const wan22T2vHighNoise14BFp8ScaledModel: HuggingFaceModel = {
  id: -100128,
  name: 'Wan 2.2 T2V High Noise 14B FP8',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 5505573,
    thumbsUpCount: 827,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_14B_t2v-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged',
  description: { zh: 'Wan 2.2 t2v high_noise 14B 文生视频', en: 'Wan 2.2 t2v high_noise 14B text-to-video' },
  version: wan22T2vHighNoise14BFp8ScaledVersion,
  versions: [wan22T2vHighNoise14BFp8ScaledVersion],
}

const wan22T2vLowNoise14BFp8ScaledVersion: HuggingFaceVersion = {
  id: -10000229,
  name: 'v1.0',
  baseModel: 'Wan Video 2.2 T2V-A14B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_14B_t2v-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'e71b96d7c82e638694c5e7fb98fac4bfb0e4ddc5fbbb4b1df40da8f0f1278a97',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/diffusion_models/wan2.2_t2v_low_noise_14B_fp8_scaled.safetensors',
    filename: 'wan2.2_t2v_low_noise_14B_fp8_scaled.safetensors',
    modelType: 'diffusion_models',
    architecture: 'wan22_t2v',
    sizeBytes: 14293923632,
    sha256: 'e71b96d7c82e638694c5e7fb98fac4bfb0e4ddc5fbbb4b1df40da8f0f1278a97',
  },
}

const wan22T2vLowNoise14BFp8ScaledModel: HuggingFaceModel = {
  id: -100129,
  name: 'Wan 2.2 T2V Low Noise 14B FP8',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 5505573,
    thumbsUpCount: 827,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_14B_t2v-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged',
  description: { zh: 'Wan 2.2 t2v low_noise 14B 文生视频', en: 'Wan 2.2 t2v low_noise 14B text-to-video' },
  version: wan22T2vLowNoise14BFp8ScaledVersion,
  versions: [wan22T2vLowNoise14BFp8ScaledVersion],
}

const zImageTurboBf16Version: HuggingFaceVersion = {
  id: -10000230,
  name: 'v1.0',
  baseModel: 'ZImageTurbo',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_z_image_turbo-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '2407613050b809ffdff18a4ac99af83ea6b95443ecebdf80e064a79c825574a6',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/z_image_turbo/resolve/main/split_files/diffusion_models/z_image_turbo_bf16.safetensors',
    filename: 'z_image_turbo_bf16.safetensors',
    modelType: 'diffusion_models',
    architecture: 'zimage',
    sizeBytes: 12309866400,
    sha256: '2407613050b809ffdff18a4ac99af83ea6b95443ecebdf80e064a79c825574a6',
  },
}

const zImageTurboBf16Model: HuggingFaceModel = {
  id: -100130,
  name: 'Z-Image Turbo BF16',
  type: 'DiffusionModel',
  metrics: {
    downloadCount: 5204347,
    thumbsUpCount: 801,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_z_image_turbo-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/z_image_turbo',
  description: { zh: 'Z-Image Turbo 快速文生图', en: 'Z-Image Turbo fast text-to-image' },
  version: zImageTurboBf16Version,
  versions: [zImageTurboBf16Version],
}

const fireRedImageEdit10Lightning8stepsV10Version: HuggingFaceVersion = {
  id: -10000231,
  name: 'v1.0',
  baseModel: 'FireRed-Image-Edit-1.0',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_firered_image_edit1_1-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'dc65fec1f5b92aa160deca7947c637b3e0f6016c1a22f87e1dabba053841cc7a',
  },
  file: {
    url: 'https://huggingface.co/FireRedTeam/FireRed-Image-Edit-1.0-ComfyUI/resolve/main/FireRed-Image-Edit-1.0-Lightning-8steps-v1.0.safetensors',
    filename: 'FireRed-Image-Edit-1.0-Lightning-8steps-v1.0.safetensors',
    modelType: 'loras',
    architecture: 'firered',
    sizeBytes: 849542744,
    sha256: 'dc65fec1f5b92aa160deca7947c637b3e0f6016c1a22f87e1dabba053841cc7a',
  },
}

const fireRedImageEdit10Lightning8stepsV10Model: HuggingFaceModel = {
  id: -100131,
  name: 'FireRed-Image-Edit 1.0 Lightning 8steps V1.0 LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 789,
    thumbsUpCount: 30,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_firered_image_edit1_1-1.webp', type: 'image' }],
  user: { username: 'FireRedTeam' },
  sourceUrl: 'https://huggingface.co/FireRedTeam/FireRed-Image-Edit-1.0-ComfyUI',
  description: { zh: 'FireRed-Image-Edit 图像编辑模型 8 步 Lightning 加速 LoRA', en: '8-step Lightning accelerator LoRA for FireRed-Image-Edit' },
  version: fireRedImageEdit10Lightning8stepsV10Version,
  versions: [fireRedImageEdit10Lightning8stepsV10Version],
}

const flux2TurboLoRAComfyuiVersion: HuggingFaceVersion = {
  id: -10000232,
  name: 'v1.0',
  baseModel: 'Flux.2 Dev',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '011487390b8020baf22a9d543930c90d74a4809b7241bee6b0622777b17b413b',
  },
  file: {
    url: 'https://huggingface.co/ByteZSzn/Flux.2-Turbo-ComfyUI/resolve/main/Flux_2-Turbo-LoRA_comfyui.safetensors',
    filename: 'Flux_2-Turbo-LoRA_comfyui.safetensors',
    modelType: 'loras',
    architecture: 'flux2_dev',
    sizeBytes: 2760814880,
    sha256: '011487390b8020baf22a9d543930c90d74a4809b7241bee6b0622777b17b413b',
  },
}

const flux2TurboLoRAComfyuiModel: HuggingFaceModel = {
  id: -100132,
  name: 'Flux 2 Turbo LoRA Comfyui',
  type: 'LORA',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 21,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2-1.webp', type: 'image' }],
  user: { username: 'ByteZSzn' },
  sourceUrl: 'https://huggingface.co/ByteZSzn/Flux.2-Turbo-ComfyUI',
  description: { zh: 'Flux.2 dev Turbo 加速 LoRA (ByteZSzn, LoraLoaderModelOnly)', en: 'Flux.2 dev Turbo accelerator LoRA (ByteZSzn, LoraLoaderModelOnly)' },
  version: flux2TurboLoRAComfyuiVersion,
  versions: [flux2TurboLoRAComfyuiVersion],
}

const qWENEDITACTIONV1Version: HuggingFaceVersion = {
  id: -10000233,
  name: 'v1.0',
  baseModel: 'Qwen Image Edit 2511',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_qwen_image_edit_2511_systms_action-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '52287ccc0544b0fa611df7ee15c96f1320548b7eec5feed759f7ffbf7adeae3a',
  },
  file: {
    url: 'https://huggingface.co/systms/SYSTMS-ACTION-LoRA-Qwen-Image-Edit-2511/resolve/main/QWEN_EDIT_ACTION_V1.safetensors',
    filename: 'QWEN_EDIT_ACTION_V1.safetensors',
    modelType: 'loras',
    architecture: 'qwen',
    sizeBytes: 295146192,
    sha256: '52287ccc0544b0fa611df7ee15c96f1320548b7eec5feed759f7ffbf7adeae3a',
  },
}

const qWENEDITACTIONV1Model: HuggingFaceModel = {
  id: -100133,
  name: 'QWEN EDIT ACTION V1 LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 16459,
    thumbsUpCount: 15,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_qwen_image_edit_2511_systms_action-1.webp', type: 'image' }],
  user: { username: 'systms' },
  sourceUrl: 'https://huggingface.co/systms/SYSTMS-ACTION-LoRA-Qwen-Image-Edit-2511',
  description: { zh: '风格 LoRA, 将任意物体变成玩具/可动人偶 (触发词 "action the ...")', en: 'Style LoRA that turns any object into a toy/action figure (trigger "action the ...")' },
  version: qWENEDITACTIONV1Version,
  versions: [qWENEDITACTIONV1Version],
}

const qwenEdit2509MultipleAnglesVersion: HuggingFaceVersion = {
  id: -10000234,
  name: 'v1.0',
  baseModel: 'Qwen Image Edit 2509',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates-1_click_multiple_scene_angles-v1.0-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'e0cea9508025a39e41f50da0e7d10fbd9db182d057c745136a42ef8829914c8f',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Qwen-Image-Edit_ComfyUI/resolve/main/split_files/loras/Qwen-Edit-2509-Multiple-angles.safetensors',
    filename: 'Qwen-Edit-2509-Multiple-angles.safetensors',
    modelType: 'loras',
    architecture: 'qwen',
    sizeBytes: 236117032,
    sha256: 'e0cea9508025a39e41f50da0e7d10fbd9db182d057c745136a42ef8829914c8f',
  },
}

const qwenEdit2509MultipleAnglesModel: HuggingFaceModel = {
  id: -100134,
  name: 'Qwen Edit 2509 Multiple Angles LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 871659,
    thumbsUpCount: 453,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates-1_click_multiple_scene_angles-v1.0-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Qwen-Image-Edit_ComfyUI',
  description: { zh: '多角度/镜头移动控制 LoRA (dx8152, 无触发词)', en: 'Multi-angle/camera-move control LoRA (dx8152, no trigger)' },
  version: qwenEdit2509MultipleAnglesVersion,
  versions: [qwenEdit2509MultipleAnglesVersion],
}

const qwenImage2512Lightning4stepsV10Fp32Version: HuggingFaceVersion = {
  id: -10000235,
  name: 'v1.0',
  baseModel: 'Qwen Image 2512',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_Image_2512-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'ad12117461cb41e2ea637fec8df6392ce8e8550c47fbe2b829ed3deb98262066',
  },
  file: {
    url: 'https://huggingface.co/lightx2v/Qwen-Image-2512-Lightning/resolve/main/Qwen-Image-2512-Lightning-4steps-V1.0-fp32.safetensors',
    filename: 'Qwen-Image-2512-Lightning-4steps-V1.0-fp32.safetensors',
    modelType: 'loras',
    architecture: 'qwen',
    sizeBytes: 1698951104,
    sha256: 'ad12117461cb41e2ea637fec8df6392ce8e8550c47fbe2b829ed3deb98262066',
  },
}

const qwenImage2512Lightning4stepsV10Fp32Model: HuggingFaceModel = {
  id: -100135,
  name: 'Qwen Image 2512 Lightning 4steps V1.0 FP32 LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 66578,
    thumbsUpCount: 227,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_Image_2512-1.webp', type: 'image' }],
  user: { username: 'lightx2v' },
  sourceUrl: 'https://huggingface.co/lightx2v/Qwen-Image-2512-Lightning',
  description: { zh: 'Qwen Image 2512 4 步蒸馏加速 LoRA (Lightning)', en: 'Qwen Image 2512 4-step distillation accelerator LoRA (Lightning)' },
  version: qwenImage2512Lightning4stepsV10Fp32Version,
  versions: [qwenImage2512Lightning4stepsV10Fp32Version],
}

const qwenImageEdit2509Anything2RealAlphaVersion: HuggingFaceVersion = {
  id: -10000236,
  name: 'v1.0',
  baseModel: 'Qwen Image Edit 2509',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates-image_to_real-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '62ee14b063d53a24f842ef9f612b90ac7016df11027abe6266fab871bb44aae9',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Qwen-Image-Edit_ComfyUI/resolve/main/split_files/loras/Qwen-Image-Edit-2509-Anything2RealAlpha.safetensors',
    filename: 'Qwen-Image-Edit-2509-Anything2RealAlpha.safetensors',
    modelType: 'loras',
    architecture: 'qwen',
    sizeBytes: 609646608,
    sha256: '62ee14b063d53a24f842ef9f612b90ac7016df11027abe6266fab871bb44aae9',
  },
}

const qwenImageEdit2509Anything2RealAlphaModel: HuggingFaceModel = {
  id: -100136,
  name: 'Qwen Image Edit 2509 Anything2RealAlpha LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 871659,
    thumbsUpCount: 453,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates-image_to_real-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Qwen-Image-Edit_ComfyUI',
  description: { zh: '风格转写实 LoRA (Anything2Real, 任意画风转照片, 强度 0.75-0.9)', en: 'Style-to-photoreal LoRA (Anything2Real, any art style to photo, strength 0.75-0.9)' },
  version: qwenImageEdit2509Anything2RealAlphaVersion,
  versions: [qwenImageEdit2509Anything2RealAlphaVersion],
}

const qwenImageEdit2509FusionVersion: HuggingFaceVersion = {
  id: -10000237,
  name: 'v1.0',
  baseModel: 'Qwen Image Edit 2509',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates-qwen_image_edit-crop_and_stitch-fusion-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'a0cd7db2cfc2133414ff6fae6978a4981c8114148d58f288fed25b4ef93b5dcd',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Qwen-Image-Edit_ComfyUI/resolve/main/split_files/loras/Qwen-Image-Edit-2509-Fusion.safetensors',
    filename: 'Qwen-Image-Edit-2509-Fusion.safetensors',
    modelType: 'loras',
    architecture: 'qwen',
    sizeBytes: 236117032,
    sha256: 'a0cd7db2cfc2133414ff6fae6978a4981c8114148d58f288fed25b4ef93b5dcd',
  },
}

const qwenImageEdit2509FusionModel: HuggingFaceModel = {
  id: -100137,
  name: 'Qwen Image Edit 2509 Fusion LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 871659,
    thumbsUpCount: 453,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates-qwen_image_edit-crop_and_stitch-fusion-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Qwen-Image-Edit_ComfyUI',
  description: { zh: '图像融合/产品溶图 LoRA (dx8152, 触发词 "溶图")', en: 'Image blending/product compositing LoRA (dx8152, trigger "溶图")' },
  version: qwenImageEdit2509FusionVersion,
  versions: [qwenImageEdit2509FusionVersion],
}

const qwenImageEdit2509LightMigrationVersion: HuggingFaceVersion = {
  id: -10000238,
  name: 'v1.0',
  baseModel: 'Qwen Image Edit 2509',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates-portrait_light_migration-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '202d76cfbf0f8e670154ef300b0f28e4a4bfdb94dd91a535f6ab73769314ae3f',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Qwen-Image-Edit_ComfyUI/resolve/main/split_files/loras/Qwen-Image-Edit-2509-Light-Migration.safetensors',
    filename: 'Qwen-Image-Edit-2509-Light-Migration.safetensors',
    modelType: 'loras',
    architecture: 'qwen',
    sizeBytes: 236117032,
    sha256: '202d76cfbf0f8e670154ef300b0f28e4a4bfdb94dd91a535f6ab73769314ae3f',
  },
}

const qwenImageEdit2509LightMigrationModel: HuggingFaceModel = {
  id: -100138,
  name: 'Qwen Image Edit 2509 Light Migration LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 871659,
    thumbsUpCount: 453,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates-portrait_light_migration-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Qwen-Image-Edit_ComfyUI',
  description: { zh: '光照迁移/二次打光 LoRA (dx8152)', en: 'Lighting transfer/relighting LoRA (dx8152)' },
  version: qwenImageEdit2509LightMigrationVersion,
  versions: [qwenImageEdit2509LightMigrationVersion],
}

const qwenImageEdit2509Lightning4stepsV10Bf16Version: HuggingFaceVersion = {
  id: -10000239,
  name: 'v1.0',
  baseModel: 'Qwen Image Edit 2509',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_edit_2509-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '2a32ce938ec71db2b49a817b4844ae86995569518dea56ee0ddc209cbe8e1377',
  },
  file: {
    url: 'https://huggingface.co/lightx2v/Qwen-Image-Lightning/resolve/main/Qwen-Image-Edit-2509/Qwen-Image-Edit-2509-Lightning-4steps-V1.0-bf16.safetensors',
    filename: 'Qwen-Image-Edit-2509-Lightning-4steps-V1.0-bf16.safetensors',
    modelType: 'loras',
    architecture: 'qwen',
    sizeBytes: 849608296,
    sha256: '2a32ce938ec71db2b49a817b4844ae86995569518dea56ee0ddc209cbe8e1377',
  },
}

const qwenImageEdit2509Lightning4stepsV10Bf16Model: HuggingFaceModel = {
  id: -100139,
  name: 'Qwen Image Edit 2509 Lightning 4steps V1.0 BF16 LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 423522,
    thumbsUpCount: 818,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_edit_2509-1.webp', type: 'image' }],
  user: { username: 'lightx2v' },
  sourceUrl: 'https://huggingface.co/lightx2v/Qwen-Image-Lightning',
  description: { zh: 'Qwen Image Edit 2509 4 步蒸馏加速 LoRA (Lightning)', en: 'Qwen Image Edit 2509 4-step distillation accelerator LoRA (Lightning)' },
  version: qwenImageEdit2509Lightning4stepsV10Bf16Version,
  versions: [qwenImageEdit2509Lightning4stepsV10Bf16Version],
}

const qwenImageEdit2509Lightning8stepsV10Bf16Version: HuggingFaceVersion = {
  id: -10000240,
  name: 'v1.0',
  baseModel: 'Qwen Image Edit 2509',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates-image_to_real-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'b5c48ba90d22294cc4e20ea4a347496e2136295ad438ff79ad4fe841f28d7f72',
  },
  file: {
    url: 'https://huggingface.co/lightx2v/Qwen-Image-Lightning/resolve/main/Qwen-Image-Edit-2509/Qwen-Image-Edit-2509-Lightning-8steps-V1.0-bf16.safetensors',
    filename: 'Qwen-Image-Edit-2509-Lightning-8steps-V1.0-bf16.safetensors',
    modelType: 'loras',
    architecture: 'qwen',
    sizeBytes: 849608296,
    sha256: 'b5c48ba90d22294cc4e20ea4a347496e2136295ad438ff79ad4fe841f28d7f72',
  },
}

const qwenImageEdit2509Lightning8stepsV10Bf16Model: HuggingFaceModel = {
  id: -100140,
  name: 'Qwen Image Edit 2509 Lightning 8steps V1.0 BF16 LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 423522,
    thumbsUpCount: 818,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates-image_to_real-1.webp', type: 'image' }],
  user: { username: 'lightx2v' },
  sourceUrl: 'https://huggingface.co/lightx2v/Qwen-Image-Lightning',
  description: { zh: 'Qwen Image Edit 2509 8 步蒸馏加速 LoRA (Lightning)', en: 'Qwen Image Edit 2509 8-step distillation accelerator LoRA (Lightning)' },
  version: qwenImageEdit2509Lightning8stepsV10Bf16Version,
  versions: [qwenImageEdit2509Lightning8stepsV10Bf16Version],
}

const qwenImageEdit2509RelightVersion: HuggingFaceVersion = {
  id: -10000241,
  name: 'v1.0',
  baseModel: 'Qwen Image Edit 2509',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_edit_2509_relight-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '2a11c2b74ce0965abf35a8c8db52305072e970a689ca904b5a5b5a94d0aab86c',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Qwen-Image-Edit_ComfyUI/resolve/main/split_files/loras/Qwen-Image-Edit-2509-Relight.safetensors',
    filename: 'Qwen-Image-Edit-2509-Relight.safetensors',
    modelType: 'loras',
    architecture: 'qwen',
    sizeBytes: 236117032,
    sha256: '2a11c2b74ce0965abf35a8c8db52305072e970a689ca904b5a5b5a94d0aab86c',
  },
}

const qwenImageEdit2509RelightModel: HuggingFaceModel = {
  id: -100141,
  name: 'Qwen Image Edit 2509 Relight LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 871659,
    thumbsUpCount: 453,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_edit_2509_relight-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Qwen-Image-Edit_ComfyUI',
  description: { zh: '重打光 LoRA (dx8152, 触发词 "重新照明")', en: 'Relighting LoRA (dx8152, trigger "重新照明")' },
  version: qwenImageEdit2509RelightVersion,
  versions: [qwenImageEdit2509RelightVersion],
}

const qwenImageEdit2511Lightning4stepsV10Bf16Version: HuggingFaceVersion = {
  id: -10000242,
  name: 'v1.0',
  baseModel: 'Qwen Image Edit 2511',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_edit_2511-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '22226e8d05d354bb356627d428809f5afd7819399b077238a2b70a82883a904f',
  },
  file: {
    url: 'https://huggingface.co/lightx2v/Qwen-Image-Edit-2511-Lightning/resolve/main/Qwen-Image-Edit-2511-Lightning-4steps-V1.0-bf16.safetensors',
    filename: 'Qwen-Image-Edit-2511-Lightning-4steps-V1.0-bf16.safetensors',
    modelType: 'loras',
    architecture: 'qwen',
    sizeBytes: 849608296,
    sha256: '22226e8d05d354bb356627d428809f5afd7819399b077238a2b70a82883a904f',
  },
}

const qwenImageEdit2511Lightning4stepsV10Bf16Model: HuggingFaceModel = {
  id: -100142,
  name: 'Qwen Image Edit 2511 Lightning 4steps V1.0 BF16 LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 292394,
    thumbsUpCount: 504,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_edit_2511-1.webp', type: 'image' }],
  user: { username: 'lightx2v' },
  sourceUrl: 'https://huggingface.co/lightx2v/Qwen-Image-Edit-2511-Lightning',
  description: { zh: 'Qwen Image Edit 2511 4 步蒸馏加速 LoRA (Lightning)', en: 'Qwen Image Edit 2511 4-step distillation accelerator LoRA (Lightning)' },
  version: qwenImageEdit2511Lightning4stepsV10Bf16Version,
  versions: [qwenImageEdit2511Lightning4stepsV10Bf16Version],
}

const qwenImageEditLightning4stepsV10Bf16Version: HuggingFaceVersion = {
  id: -10000243,
  name: 'v1.0',
  baseModel: 'Qwen Image Edit',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_edit-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'd8132c32e7df906603dd6b072ff2fb0af88ab15ef0f3ac697a2011c8b47bbeb1',
  },
  file: {
    url: 'https://huggingface.co/lightx2v/Qwen-Image-Lightning/resolve/main/Qwen-Image-Edit-Lightning-4steps-V1.0-bf16.safetensors',
    filename: 'Qwen-Image-Edit-Lightning-4steps-V1.0-bf16.safetensors',
    modelType: 'loras',
    architecture: 'qwen',
    sizeBytes: 849608296,
    sha256: 'd8132c32e7df906603dd6b072ff2fb0af88ab15ef0f3ac697a2011c8b47bbeb1',
  },
}

const qwenImageEditLightning4stepsV10Bf16Model: HuggingFaceModel = {
  id: -100143,
  name: 'Qwen Image Edit Lightning 4steps V1.0 BF16 LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 423522,
    thumbsUpCount: 818,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_edit-1.webp', type: 'image' }],
  user: { username: 'lightx2v' },
  sourceUrl: 'https://huggingface.co/lightx2v/Qwen-Image-Lightning',
  description: { zh: 'Qwen Image Edit 4 步蒸馏加速 LoRA (Lightning 早期版)', en: 'Qwen Image Edit 4-step distillation accelerator LoRA (early Lightning)' },
  version: qwenImageEditLightning4stepsV10Bf16Version,
  versions: [qwenImageEditLightning4stepsV10Bf16Version],
}

const qwenImageLightning4stepsV10Version: HuggingFaceVersion = {
  id: -10000244,
  name: 'v1.0',
  baseModel: 'Qwen Image',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_Image_2512_controlnet-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '9526e90d71c4290392feeccf3c2172cb77ab3a489f1faeb956637f97acb4c8b1',
  },
  file: {
    url: 'https://huggingface.co/lightx2v/Qwen-Image-Lightning/resolve/main/Qwen-Image-Lightning-4steps-V1.0.safetensors',
    filename: 'Qwen-Image-Lightning-4steps-V1.0.safetensors',
    modelType: 'loras',
    architecture: 'qwen',
    sizeBytes: 1698951104,
    sha256: '9526e90d71c4290392feeccf3c2172cb77ab3a489f1faeb956637f97acb4c8b1',
  },
}

const qwenImageLightning4stepsV10Model: HuggingFaceModel = {
  id: -100144,
  name: 'Qwen Image Lightning 4steps V1.0 LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 423522,
    thumbsUpCount: 818,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_Image_2512_controlnet-1.webp', type: 'image' }],
  user: { username: 'lightx2v' },
  sourceUrl: 'https://huggingface.co/lightx2v/Qwen-Image-Lightning',
  description: { zh: 'Qwen Image 4 步蒸馏加速 LoRA (Lightning)', en: 'Qwen Image 4-step distillation accelerator LoRA (Lightning)' },
  version: qwenImageLightning4stepsV10Version,
  versions: [qwenImageLightning4stepsV10Version],
}

const qwenImageLightning8stepsV10Version: HuggingFaceVersion = {
  id: -10000245,
  name: 'v1.0',
  baseModel: 'Qwen Image',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '07b5a999881437f63124979844ba1949ce2438f65b6220628a196a7d30a4fff9',
  },
  file: {
    url: 'https://huggingface.co/lightx2v/Qwen-Image-Lightning/resolve/main/Qwen-Image-Lightning-8steps-V1.0.safetensors',
    filename: 'Qwen-Image-Lightning-8steps-V1.0.safetensors',
    modelType: 'loras',
    architecture: 'qwen',
    sizeBytes: 1698951104,
    sha256: '07b5a999881437f63124979844ba1949ce2438f65b6220628a196a7d30a4fff9',
  },
}

const qwenImageLightning8stepsV10Model: HuggingFaceModel = {
  id: -100145,
  name: 'Qwen Image Lightning 8steps V1.0 LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 423522,
    thumbsUpCount: 818,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image-1.webp', type: 'image' }],
  user: { username: 'lightx2v' },
  sourceUrl: 'https://huggingface.co/lightx2v/Qwen-Image-Lightning',
  description: { zh: 'Qwen Image 8 步蒸馏加速 LoRA (Lightning)', en: 'Qwen Image 8-step distillation accelerator LoRA (Lightning)' },
  version: qwenImageLightning8stepsV10Version,
  versions: [qwenImageLightning8stepsV10Version],
}

const sYSTMSINFL8LoRAQwenImageEdit2511Version: HuggingFaceVersion = {
  id: -10000246,
  name: 'v1.0',
  baseModel: 'Qwen Image Edit 2511',
  images: [],
  trainedWords: [],
  hashes: {
    SHA256: '48cff1497edf7610c904a18d94e996f97466c8c3784de4e790a31f9d45f33998',
  },
  file: {
    url: 'https://huggingface.co/systms/SYSTMS-INFL8-LoRA-Qwen-Image-Edit-2511/resolve/main/SYSTMS_INFL8_LoRA_Qwen_Image_Edit_2511.safetensors',
    filename: 'SYSTMS_INFL8_LoRA_Qwen_Image_Edit_2511.safetensors',
    modelType: 'loras',
    architecture: 'qwen',
    sizeBytes: 295146200,
    sha256: '48cff1497edf7610c904a18d94e996f97466c8c3784de4e790a31f9d45f33998',
  },
}

const sYSTMSINFL8LoRAQwenImageEdit2511Model: HuggingFaceModel = {
  id: -100146,
  name: 'SYSTMS_INFL8_LoRA_Qwen_Image_Edit_2511',
  type: 'LORA',
  metrics: {
    downloadCount: 2666,
    thumbsUpCount: 19,
  },
  images: [],
  user: { username: 'systms' },
  sourceUrl: 'https://huggingface.co/systms/SYSTMS-INFL8-LoRA-Qwen-Image-Edit-2511',
  description: { zh: 'Qwen Image Edit 2511 8 步加速 LoRA (SYSTMS)', en: 'Qwen Image Edit 2511 8-step accelerator LoRA (SYSTMS)' },
  version: sYSTMSINFL8LoRAQwenImageEdit2511Version,
  versions: [sYSTMSINFL8LoRAQwenImageEdit2511Version],
}

const wan22LightningI2VA14B4stepsLoraHIGHFp16Version: HuggingFaceVersion = {
  id: -10000247,
  name: 'v1.0',
  baseModel: 'Wan Video 2.2 I2V-A14B',
  images: [],
  trainedWords: [],
  hashes: {
    SHA256: '216cce62ecb5687d55fdc035b1cdbea01d1a9a8100ee924d2155cf1d64f1050b',
  },
  file: {
    url: 'https://huggingface.co/Kijai/WanVideo_comfy/resolve/main/LoRAs/Wan22-Lightning/old/Wan2.2-Lightning_I2V-A14B-4steps-lora_HIGH_fp16.safetensors',
    filename: 'Wan2.2-Lightning_I2V-A14B-4steps-lora_HIGH_fp16.safetensors',
    modelType: 'loras',
    architecture: 'wan22_i2v',
    sizeBytes: 613561776,
    sha256: '216cce62ecb5687d55fdc035b1cdbea01d1a9a8100ee924d2155cf1d64f1050b',
  },
}

const wan22LightningI2VA14B4stepsLoraHIGHFp16Model: HuggingFaceModel = {
  id: -100147,
  name: 'Wan 2.2 Lightning I2V A14B 4steps LoRA HIGH FP16',
  type: 'LORA',
  metrics: {
    downloadCount: 1773916,
    thumbsUpCount: 2468,
  },
  images: [],
  user: { username: 'Kijai' },
  sourceUrl: 'https://huggingface.co/Kijai/WanVideo_comfy',
  description: { zh: 'Wan 2.2 i2v 4 步加速 LoRA (high noise, Kijai 旧版)', en: 'Wan 2.2 i2v 4-step accelerator LoRA (high noise, Kijai legacy)' },
  version: wan22LightningI2VA14B4stepsLoraHIGHFp16Version,
  versions: [wan22LightningI2VA14B4stepsLoraHIGHFp16Version],
}

const wan22LightningI2VA14B4stepsLoraLOWFp16Version: HuggingFaceVersion = {
  id: -10000248,
  name: 'v1.0',
  baseModel: 'Wan Video 2.2 I2V-A14B',
  images: [],
  trainedWords: [],
  hashes: {
    SHA256: 'a3d474925042ec908c212c6c4c1e338637e27585c3970253f65b9638a9f5874b',
  },
  file: {
    url: 'https://huggingface.co/Kijai/WanVideo_comfy/resolve/main/LoRAs/Wan22-Lightning/old/Wan2.2-Lightning_I2V-A14B-4steps-lora_LOW_fp16.safetensors',
    filename: 'Wan2.2-Lightning_I2V-A14B-4steps-lora_LOW_fp16.safetensors',
    modelType: 'loras',
    architecture: 'wan22_i2v',
    sizeBytes: 613561776,
    sha256: 'a3d474925042ec908c212c6c4c1e338637e27585c3970253f65b9638a9f5874b',
  },
}

const wan22LightningI2VA14B4stepsLoraLOWFp16Model: HuggingFaceModel = {
  id: -100148,
  name: 'Wan 2.2 Lightning I2V A14B 4steps LoRA LOW FP16',
  type: 'LORA',
  metrics: {
    downloadCount: 1773916,
    thumbsUpCount: 2468,
  },
  images: [],
  user: { username: 'Kijai' },
  sourceUrl: 'https://huggingface.co/Kijai/WanVideo_comfy',
  description: { zh: 'Wan 2.2 i2v 4 步加速 LoRA (low noise, Kijai 旧版)', en: 'Wan 2.2 i2v 4-step accelerator LoRA (low noise, Kijai legacy)' },
  version: wan22LightningI2VA14B4stepsLoraLOWFp16Version,
  versions: [wan22LightningI2VA14B4stepsLoraLOWFp16Version],
}

const wan21CausVid14BT2VLoraRank32Version: HuggingFaceVersion = {
  id: -10000249,
  name: 'v1.0',
  baseModel: 'Wan Video 14B t2v',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates_shane_video_restyle-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'e5664f709f39b8352e8487e412efdac5c2fc283f21d06e289a19344daaaa198d',
  },
  file: {
    url: 'https://huggingface.co/Kijai/WanVideo_comfy/resolve/main/Wan21_CausVid_14B_T2V_lora_rank32.safetensors',
    filename: 'Wan21_CausVid_14B_T2V_lora_rank32.safetensors',
    modelType: 'loras',
    architecture: 'wan21',
    sizeBytes: 319116504,
    sha256: 'e5664f709f39b8352e8487e412efdac5c2fc283f21d06e289a19344daaaa198d',
  },
}

const wan21CausVid14BT2VLoraRank32Model: HuggingFaceModel = {
  id: -100149,
  name: 'Wan 2.1 CausVid 14B T2V LoRA Rank32',
  type: 'LORA',
  metrics: {
    downloadCount: 1773916,
    thumbsUpCount: 2468,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates_shane_video_restyle-1.webp', type: 'image' }],
  user: { username: 'Kijai' },
  sourceUrl: 'https://huggingface.co/Kijai/WanVideo_comfy',
  description: { zh: 'Wan 2.1 T2V 14B CausVid 蒸馏 LoRA (实验性, v1)', en: 'Wan 2.1 T2V 14B CausVid distillation LoRA (experimental, v1)' },
  version: wan21CausVid14BT2VLoraRank32Version,
  versions: [wan21CausVid14BT2VLoraRank32Version],
}

const wan21CausVid14BT2VLoraRank32V2Version: HuggingFaceVersion = {
  id: -10000250,
  name: 'v1.0',
  baseModel: 'Wan Video 14B t2v',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates_shane_change_any_objects-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '3d6853cb7e7e9d6d35fb6c7163a85dab98e6c91d1341e8a3cf0bfb4e66dd68cc',
  },
  file: {
    url: 'https://huggingface.co/Kijai/WanVideo_comfy/resolve/main/Wan21_CausVid_14B_T2V_lora_rank32_v2.safetensors',
    filename: 'Wan21_CausVid_14B_T2V_lora_rank32_v2.safetensors',
    modelType: 'loras',
    architecture: 'wan21',
    sizeBytes: 204551064,
    sha256: '3d6853cb7e7e9d6d35fb6c7163a85dab98e6c91d1341e8a3cf0bfb4e66dd68cc',
  },
}

const wan21CausVid14BT2VLoraRank32V2Model: HuggingFaceModel = {
  id: -100150,
  name: 'Wan 2.1 CausVid 14B T2V LoRA Rank32 V2',
  type: 'LORA',
  metrics: {
    downloadCount: 1773916,
    thumbsUpCount: 2468,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates_shane_change_any_objects-1.webp', type: 'image' }],
  user: { username: 'Kijai' },
  sourceUrl: 'https://huggingface.co/Kijai/WanVideo_comfy',
  description: { zh: 'Wan 2.1 T2V 14B CausVid 蒸馏 LoRA v2 (剪枝版, 仅 attention 层)', en: 'Wan 2.1 T2V 14B CausVid distillation LoRA v2 (pruned, attention layers only)' },
  version: wan21CausVid14BT2VLoraRank32V2Version,
  versions: [wan21CausVid14BT2VLoraRank32V2Version],
}

const wan21CausVidBidirect2T2V13BLoraRank32Version: HuggingFaceVersion = {
  id: -10000251,
  name: 'v1.0',
  baseModel: 'Wan Video 1.3B t2v',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan_vace_14B_ref2v-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '8e5331e780ffb16520bf1ff7ba90188ebd271a4698e5be8e618800e809cca704',
  },
  file: {
    url: 'https://huggingface.co/Kijai/WanVideo_comfy/resolve/main/Wan21_CausVid_bidirect2_T2V_1_3B_lora_rank32.safetensors',
    filename: 'Wan21_CausVid_bidirect2_T2V_1_3B_lora_rank32.safetensors',
    modelType: 'loras',
    architecture: 'wan21',
    sizeBytes: 91233416,
    sha256: '8e5331e780ffb16520bf1ff7ba90188ebd271a4698e5be8e618800e809cca704',
  },
}

const wan21CausVidBidirect2T2V13BLoraRank32Model: HuggingFaceModel = {
  id: -100151,
  name: 'Wan 2.1 CausVid Bidirect2 T2V 1 3B LoRA Rank32',
  type: 'LORA',
  metrics: {
    downloadCount: 1773916,
    thumbsUpCount: 2468,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan_vace_14B_ref2v-1.webp', type: 'image' }],
  user: { username: 'Kijai' },
  sourceUrl: 'https://huggingface.co/Kijai/WanVideo_comfy',
  description: { zh: 'Wan 2.1 T2V 1.3B CausVid 蒸馏 LoRA (实验性)', en: 'Wan 2.1 T2V 1.3B CausVid distillation LoRA (experimental)' },
  version: wan21CausVidBidirect2T2V13BLoraRank32Version,
  versions: [wan21CausVidBidirect2T2V13BLoraRank32Version],
}

const wan21T2V14BLightx2vCfgStepDistillLoraRank32Version: HuggingFaceVersion = {
  id: -10000252,
  name: 'v1.0',
  baseModel: 'Wan Video 14B t2v',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template-Animation_Trajectory_Control_Wan_ATI-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '914fafa5dded72e6c470d6f764b97fe4d71567dae7cc01d1181b310efd5c37a6',
  },
  file: {
    url: 'https://huggingface.co/Kijai/WanVideo_comfy/resolve/main/Wan21_T2V_14B_lightx2v_cfg_step_distill_lora_rank32.safetensors',
    filename: 'Wan21_T2V_14B_lightx2v_cfg_step_distill_lora_rank32.safetensors',
    modelType: 'loras',
    architecture: 'wan21',
    sizeBytes: 316822496,
    sha256: '914fafa5dded72e6c470d6f764b97fe4d71567dae7cc01d1181b310efd5c37a6',
  },
}

const wan21T2V14BLightx2vCfgStepDistillLoraRank32Model: HuggingFaceModel = {
  id: -100152,
  name: 'Wan 2.1 T2V 14B LightX2V CFG Step Distill LoRA Rank32',
  type: 'LORA',
  metrics: {
    downloadCount: 1773916,
    thumbsUpCount: 2468,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template-Animation_Trajectory_Control_Wan_ATI-1.webp', type: 'image' }],
  user: { username: 'Kijai' },
  sourceUrl: 'https://huggingface.co/Kijai/WanVideo_comfy',
  description: { zh: 'Wan 2.1 T2V 14B lightx2v CFG+步数蒸馏加速 LoRA (rank32)', en: 'Wan 2.1 T2V 14B lightx2v CFG+step distillation accelerator LoRA (rank 32)' },
  version: wan21T2V14BLightx2vCfgStepDistillLoraRank32Version,
  versions: [wan21T2V14BLightx2vCfgStepDistillLoraRank32Version],
}

const wanAnimateRelightLoraFp16Version: HuggingFaceVersion = {
  id: -10000253,
  name: 'v1.0',
  baseModel: 'Wan Video 2.2 I2V-A14B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_purz_wan22_animate_auto_character_replace-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'fc646c74c73f4b251f5fd9bc440ef21b03b27305f499966c68b2b3aa31498561',
  },
  file: {
    url: 'https://huggingface.co/Kijai/WanVideo_comfy/resolve/main/LoRAs/Wan22_relight/WanAnimate_relight_lora_fp16.safetensors',
    filename: 'WanAnimate_relight_lora_fp16.safetensors',
    modelType: 'loras',
    architecture: 'wan22_animate',
    sizeBytes: 1436672440,
    sha256: 'fc646c74c73f4b251f5fd9bc440ef21b03b27305f499966c68b2b3aa31498561',
  },
}

const wanAnimateRelightLoraFp16Model: HuggingFaceModel = {
  id: -100153,
  name: 'Wan Animate Relight LoRA FP16',
  type: 'LORA',
  metrics: {
    downloadCount: 1773916,
    thumbsUpCount: 2468,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_purz_wan22_animate_auto_character_replace-1.webp', type: 'image' }],
  user: { username: 'Kijai' },
  sourceUrl: 'https://huggingface.co/Kijai/WanVideo_comfy',
  description: { zh: 'Wan 2.2 Animate 角色替换重打光 LoRA (relighting)', en: 'Wan 2.2 Animate character-swap relighting LoRA' },
  version: wanAnimateRelightLoraFp16Version,
  versions: [wanAnimateRelightLoraFp16Version],
}

const wuliQwenImage2512TurboLoRA2stepsV10Bf16Version: HuggingFaceVersion = {
  id: -10000254,
  name: 'v1.0',
  baseModel: 'Qwen Image 2512',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_2512_with_2steps_lora-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '76b5525a2babb2d96ca1fc37f5616f755cec51e7f71dac59294412f968565193',
  },
  file: {
    url: 'https://huggingface.co/Wuli-art/Qwen-Image-2512-Turbo-LoRA-2-Steps/resolve/main/Wuli-Qwen-Image-2512-Turbo-LoRA-2steps-V1.0-bf16.safetensors',
    filename: 'Wuli-Qwen-Image-2512-Turbo-LoRA-2steps-V1.0-bf16.safetensors',
    modelType: 'loras',
    architecture: 'qwen',
    sizeBytes: 2359534464,
    sha256: '76b5525a2babb2d96ca1fc37f5616f755cec51e7f71dac59294412f968565193',
  },
}

const wuliQwenImage2512TurboLoRA2stepsV10Bf16Model: HuggingFaceModel = {
  id: -100154,
  name: 'Wuli Qwen Image 2512 Turbo LoRA 2steps V1.0 BF16',
  type: 'LORA',
  metrics: {
    downloadCount: 21699,
    thumbsUpCount: 125,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_2512_with_2steps_lora-1.webp', type: 'image' }],
  user: { username: 'Wuli-art' },
  sourceUrl: 'https://huggingface.co/Wuli-art/Qwen-Image-2512-Turbo-LoRA-2-Steps',
  description: { zh: 'Qwen Image 2512 2 步 Turbo 加速 LoRA (Wuli 团队)', en: 'Qwen Image 2512 2-step Turbo accelerator LoRA (Wuli team)' },
  version: wuliQwenImage2512TurboLoRA2stepsV10Bf16Version,
  versions: [wuliQwenImage2512TurboLoRA2stepsV10Bf16Version],
}

const chronoeditDistillLoraVersion: HuggingFaceVersion = {
  id: -10000255,
  name: 'v1.0',
  baseModel: 'Wan Video 14B i2v 720p',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_chrono_edit_14B-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '0af09f4b30ffeb8baddb3a18b279707520af89bb16eb9041ad97de432deb24f1',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/loras/chronoedit_distill_lora.safetensors',
    filename: 'chronoedit_distill_lora.safetensors',
    modelType: 'loras',
    architecture: 'wan21',
    sizeBytes: 375905424,
    sha256: '0af09f4b30ffeb8baddb3a18b279707520af89bb16eb9041ad97de432deb24f1',
  },
}

const chronoeditDistillLoraModel: HuggingFaceModel = {
  id: -100155,
  name: 'Chrono Edit Distill LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 5505573,
    thumbsUpCount: 827,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_chrono_edit_14B-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged',
  description: { zh: 'NVIDIA ChronoEdit 图像编辑模型 8 步蒸馏加速 LoRA (基于 Wan 2.1 I2V 14B)', en: '8-step distillation accelerator LoRA for NVIDIA ChronoEdit (Wan 2.1 I2V 14B based)' },
  version: chronoeditDistillLoraVersion,
  versions: [chronoeditDistillLoraVersion],
}

const flux1DepthDevLoraVersion: HuggingFaceVersion = {
  id: -10000256,
  name: 'v1.0',
  baseModel: 'Flux.1 D',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux_depth_lora_example-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '1938b38ea0fdd98080fa3e48beb2bedfbc7ad102d8b65e6614de704a46d8b907',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/flux1-dev/resolve/main/split_files/loras/flux1-depth-dev-lora.safetensors',
    filename: 'flux1-depth-dev-lora.safetensors',
    modelType: 'loras',
    architecture: 'flux',
    sizeBytes: 1244440512,
    sha256: '1938b38ea0fdd98080fa3e48beb2bedfbc7ad102d8b65e6614de704a46d8b907',
  },
}

const flux1DepthDevLoraModel: HuggingFaceModel = {
  id: -100156,
  name: 'Flux.1 Depth Dev LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 399302,
    thumbsUpCount: 650,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux_depth_lora_example-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/flux1-dev',
  description: { zh: 'FLUX.1 depth 深度条件控制 LoRA', en: 'FLUX.1 depth-conditioned control LoRA' },
  version: flux1DepthDevLoraVersion,
  versions: [flux1DepthDevLoraVersion],
}

const gemma312bItAbliteratedLoraRank64Bf16Version: HuggingFaceVersion = {
  id: -10000257,
  name: 'v1.0',
  baseModel: 'LTXV2',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_image_speech_to_video-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '87bcabeac9bec9f374232b5122d6511c2b2112d479e50176149e944b3712eb4a',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/ltx-2/resolve/main/split_files/loras/gemma-3-12b-it-abliterated_lora_rank64_bf16.safetensors',
    filename: 'gemma-3-12b-it-abliterated_lora_rank64_bf16.safetensors',
    modelType: 'loras',
    architecture: 'ltxv',
    sizeBytes: 628203616,
    sha256: '87bcabeac9bec9f374232b5122d6511c2b2112d479e50176149e944b3712eb4a',
  },
}

const gemma312bItAbliteratedLoraRank64Bf16Model: HuggingFaceModel = {
  id: -100157,
  name: 'Gemma 3 12B IT Abliterated LoRA Rank64 BF16',
  type: 'LORA',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 142,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_image_speech_to_video-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/ltx-2',
  description: { zh: 'LTX-2 文本编码器 LoRA (Gemma 3 12B abliterated, rank 64)', en: 'LTX-2 text-encoder LoRA (Gemma 3 12B abliterated, rank 64)' },
  version: gemma312bItAbliteratedLoraRank64Bf16Version,
  versions: [gemma312bItAbliteratedLoraRank64Bf16Version],
}

const googlyeyesLtx23Rank32Step03000Version: HuggingFaceVersion = {
  id: -10000258,
  name: 'v1.0',
  baseModel: 'LTXV 2.3',
  images: [],
  trainedWords: [],
  hashes: {
    SHA256: '1c661427b2bbe15d7b78a0dedcb262a753e077cbc48b2f4b217ccc3bbb894225',
  },
  file: {
    url: 'https://huggingface.co/TheBurgstall/ltx-2.3-googlyeyes-lora/resolve/main/googlyeyes-ltx-2.3-rank32-step03000.safetensors',
    filename: 'googlyeyes-ltx-2.3-rank32-step03000.safetensors',
    modelType: 'loras',
    architecture: 'ltxv',
    sizeBytes: 327287384,
    sha256: '1c661427b2bbe15d7b78a0dedcb262a753e077cbc48b2f4b217ccc3bbb894225',
  },
}

const googlyeyesLtx23Rank32Step03000Model: HuggingFaceModel = {
  id: -100158,
  name: 'googlyeyes-ltx-2.3-rank32-step03000',
  type: 'LORA',
  metrics: {
    downloadCount: 547,
    thumbsUpCount: 10,
  },
  images: [],
  user: { username: 'TheBurgstall' },
  sourceUrl: 'https://huggingface.co/TheBurgstall/ltx-2.3-googlyeyes-lora',
  description: { zh: 'LTX-2.3 搞怪眼球(googly eyes)风格 LoRA (rank32, step03000)', en: 'LTX-2.3 googly-eyes style LoRA (rank 32, step 03000)' },
  version: googlyeyesLtx23Rank32Step03000Version,
  versions: [googlyeyesLtx23Rank32Step03000Version],
}

const gummycandyQwenVersion: HuggingFaceVersion = {
  id: -10000259,
  name: 'v1.0',
  baseModel: 'Qwen Image',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_sugar_coated_gummy_style_qwen-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'e4eafd58dbe861c12f13a45dbd12fed005b2d8d0f1a94f923b4556dc1cb9ddde',
  },
  file: {
    url: 'https://huggingface.co/enigmatic/gummycandy_qwen/resolve/main/gummycandy_qwen.safetensors',
    filename: 'gummycandy_qwen.safetensors',
    modelType: 'loras',
    architecture: 'qwen',
    sizeBytes: 590154464,
    sha256: 'e4eafd58dbe861c12f13a45dbd12fed005b2d8d0f1a94f923b4556dc1cb9ddde',
  },
}

const gummycandyQwenModel: HuggingFaceModel = {
  id: -100159,
  name: 'Gummy Candy Qwen LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 0,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_sugar_coated_gummy_style_qwen-1.webp', type: 'image' }],
  user: { username: 'enigmatic' },
  sourceUrl: 'https://huggingface.co/enigmatic/gummycandy_qwen',
  description: { zh: '软糖(gummy)风格 LoRA, 把物体/动物变成半透明糖霜软糖', en: 'Gummy style LoRA, turns objects/animals into translucent frosted gummies' },
  version: gummycandyQwenVersion,
  versions: [gummycandyQwenVersion],
}

const illustration10QwenImageVersion: HuggingFaceVersion = {
  id: -10000260,
  name: 'v1.0',
  baseModel: 'Qwen Image',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_qwen_image_illustration_lora-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'a196b3f13321edfe116f8b6d0c191f4012dabd4bf83060109aa52ffff3aeaa1c',
  },
  file: {
    url: 'https://huggingface.co/alvdansen/illustration-1.0-qwen-image/resolve/main/illustration-1.0-qwen-image.safetensors',
    filename: 'illustration-1.0-qwen-image.safetensors',
    modelType: 'loras',
    architecture: 'qwen',
    sizeBytes: 774377312,
    sha256: 'a196b3f13321edfe116f8b6d0c191f4012dabd4bf83060109aa52ffff3aeaa1c',
  },
}

const illustration10QwenImageModel: HuggingFaceModel = {
  id: -100160,
  name: 'Illustration 1.0 Qwen Image LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 17,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_qwen_image_illustration_lora-1.webp', type: 'image' }],
  user: { username: 'alvdansen' },
  sourceUrl: 'https://huggingface.co/alvdansen/illustration-1.0-qwen-image',
  description: { zh: '插画/漫画/动漫综合风格 LoRA (无需触发词)', en: 'Illustration/comic/anime mixed-style LoRA (no trigger needed)' },
  version: illustration10QwenImageVersion,
  versions: [illustration10QwenImageVersion],
}

const lightx2v14BT2VCfgStepDistillLoraAdaptiveRankQuantile015Bf16Version: HuggingFaceVersion = {
  id: -10000261,
  name: 'v1.0',
  baseModel: 'Wan Video 14B t2v',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates_product_scene_transformation-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '2a7e5419ad4a4954eb7344bbdb85a86f1c989534a16fd961e769c4b812612995',
  },
  file: {
    url: 'https://huggingface.co/Kijai/WanVideo_comfy/resolve/main/Lightx2v/lightx2v_14B_T2V_cfg_step_distill_lora_adaptive_rank_quantile_0.15_bf16.safetensors',
    filename: 'lightx2v_14B_T2V_cfg_step_distill_lora_adaptive_rank_quantile_0.15_bf16.safetensors',
    modelType: 'loras',
    architecture: 'wan21',
    sizeBytes: 2555119088,
    sha256: '2a7e5419ad4a4954eb7344bbdb85a86f1c989534a16fd961e769c4b812612995',
  },
}

const lightx2v14BT2VCfgStepDistillLoraAdaptiveRankQuantile015Bf16Model: HuggingFaceModel = {
  id: -100161,
  name: 'LightX2V 14B T2V CFG Step Distill LoRA Adaptive Rank Quantile 0.15 BF16',
  type: 'LORA',
  metrics: {
    downloadCount: 1773916,
    thumbsUpCount: 2468,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates_product_scene_transformation-1.webp', type: 'image' }],
  user: { username: 'Kijai' },
  sourceUrl: 'https://huggingface.co/Kijai/WanVideo_comfy',
  description: { zh: 'Wan 2.1 T2V 14B lightx2v CFG+步数蒸馏 LoRA (自适应 rank)', en: 'Wan 2.1 T2V 14B lightx2v CFG+step distillation LoRA (adaptive rank)' },
  version: lightx2v14BT2VCfgStepDistillLoraAdaptiveRankQuantile015Bf16Version,
  versions: [lightx2v14BT2VCfgStepDistillLoraAdaptiveRankQuantile015Bf16Version],
}

const lightx2vI2V14B480pCfgStepDistillRank128Bf16Version: HuggingFaceVersion = {
  id: -10000262,
  name: 'v1.0',
  baseModel: 'Wan Video 14B i2v 480p',
  images: [],
  trainedWords: [],
  hashes: {
    SHA256: '5c324ada09cfa447844f5d9a57240463a515de38270ef40c7513d74be3e64e72',
  },
  file: {
    url: 'https://huggingface.co/Kijai/WanVideo_comfy/resolve/main/Lightx2v/lightx2v_I2V_14B_480p_cfg_step_distill_rank128_bf16.safetensors',
    filename: 'lightx2v_I2V_14B_480p_cfg_step_distill_rank128_bf16.safetensors',
    modelType: 'loras',
    architecture: 'wan21',
    sizeBytes: 1466506280,
    sha256: '5c324ada09cfa447844f5d9a57240463a515de38270ef40c7513d74be3e64e72',
  },
}

const lightx2vI2V14B480pCfgStepDistillRank128Bf16Model: HuggingFaceModel = {
  id: -100162,
  name: 'LightX2V I2V 14B 480p CFG Step Distill Rank128 BF16 LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 1773916,
    thumbsUpCount: 2468,
  },
  images: [],
  user: { username: 'Kijai' },
  sourceUrl: 'https://huggingface.co/Kijai/WanVideo_comfy',
  description: { zh: 'Wan 2.1 I2V 14B 480p lightx2v CFG+步数蒸馏加速 LoRA (rank128)', en: 'Wan 2.1 I2V 14B 480p lightx2v CFG+step distillation accelerator LoRA (rank 128)' },
  version: lightx2vI2V14B480pCfgStepDistillRank128Bf16Version,
  versions: [lightx2vI2V14B480pCfgStepDistillRank128Bf16Version],
}

const lightx2vI2V14B480pCfgStepDistillRank64Bf16Version: HuggingFaceVersion = {
  id: -10000263,
  name: 'v1.0',
  baseModel: 'Wan Video 14B i2v 480p',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_purz_wan22_animate_auto_character_replace-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '85c4a61c30e0497aa44b91d93a893b624708461a56fe5485183b28fa07e2dfb3',
  },
  file: {
    url: 'https://huggingface.co/Kijai/WanVideo_comfy/resolve/main/Lightx2v/lightx2v_I2V_14B_480p_cfg_step_distill_rank64_bf16.safetensors',
    filename: 'lightx2v_I2V_14B_480p_cfg_step_distill_rank64_bf16.safetensors',
    modelType: 'loras',
    architecture: 'wan21',
    sizeBytes: 738005744,
    sha256: '85c4a61c30e0497aa44b91d93a893b624708461a56fe5485183b28fa07e2dfb3',
  },
}

const lightx2vI2V14B480pCfgStepDistillRank64Bf16Model: HuggingFaceModel = {
  id: -100163,
  name: 'LightX2V I2V 14B 480p CFG Step Distill Rank64 BF16 LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 1773916,
    thumbsUpCount: 2468,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_purz_wan22_animate_auto_character_replace-1.webp', type: 'image' }],
  user: { username: 'Kijai' },
  sourceUrl: 'https://huggingface.co/Kijai/WanVideo_comfy',
  description: { zh: 'Wan 2.1 I2V 14B 480p lightx2v CFG+步数蒸馏加速 LoRA (rank64)', en: 'Wan 2.1 I2V 14B 480p lightx2v CFG+step distillation accelerator LoRA (rank 64)' },
  version: lightx2vI2V14B480pCfgStepDistillRank64Bf16Version,
  versions: [lightx2vI2V14B480pCfgStepDistillRank64Bf16Version],
}

const lightx2vT2V14BCfgStepDistillV2LoraRank64Bf16Version: HuggingFaceVersion = {
  id: -10000264,
  name: 'v1.0',
  baseModel: 'Wan Video 14B t2v',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2.1_alpha_t2v_14B-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '37d49218544b9e0bfb8e831d1399f451fbc5068aff6474f42a90c928363c3573',
  },
  file: {
    url: 'https://huggingface.co/Kijai/WanVideo_comfy/resolve/main/Lightx2v/lightx2v_T2V_14B_cfg_step_distill_v2_lora_rank64_bf16.safetensors',
    filename: 'lightx2v_T2V_14B_cfg_step_distill_v2_lora_rank64_bf16.safetensors',
    modelType: 'loras',
    architecture: 'wan21',
    sizeBytes: 630697104,
    sha256: '37d49218544b9e0bfb8e831d1399f451fbc5068aff6474f42a90c928363c3573',
  },
}

const lightx2vT2V14BCfgStepDistillV2LoraRank64Bf16Model: HuggingFaceModel = {
  id: -100164,
  name: 'LightX2V T2V 14B CFG Step Distill V2 LoRA Rank64 BF16',
  type: 'LORA',
  metrics: {
    downloadCount: 1773916,
    thumbsUpCount: 2468,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2.1_alpha_t2v_14B-1.webp', type: 'image' }],
  user: { username: 'Kijai' },
  sourceUrl: 'https://huggingface.co/Kijai/WanVideo_comfy',
  description: { zh: 'Wan 2.1 T2V 14B lightx2v CFG+步数蒸馏 LoRA v2 (rank64)', en: 'Wan 2.1 T2V 14B lightx2v CFG+step distillation LoRA v2 (rank 64)' },
  version: lightx2vT2V14BCfgStepDistillV2LoraRank64Bf16Version,
  versions: [lightx2vT2V14BCfgStepDistillV2LoraRank64Bf16Version],
}

const ltx219bIcLoraCannyControlVersion: HuggingFaceVersion = {
  id: -10000265,
  name: 'v1.0',
  baseModel: 'LTXV2',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_canny_to_video-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'a95878f53b9fc19e2a3043472f32cc9dd9674b04293abcad4d553fe6114a62e2',
  },
  file: {
    url: 'https://huggingface.co/Lightricks/LTX-2-19b-IC-LoRA-Canny-Control/resolve/main/ltx-2-19b-ic-lora-canny-control.safetensors',
    filename: 'ltx-2-19b-ic-lora-canny-control.safetensors',
    modelType: 'loras',
    architecture: 'ltxv',
    sizeBytes: 654465256,
    sha256: 'a95878f53b9fc19e2a3043472f32cc9dd9674b04293abcad4d553fe6114a62e2',
  },
}

const ltx219bIcLoraCannyControlModel: HuggingFaceModel = {
  id: -100165,
  name: 'LTX-2 19B Ic LoRA Canny Control',
  type: 'LORA',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 26,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_canny_to_video-1.webp', type: 'image' }],
  user: { username: 'Lightricks' },
  sourceUrl: 'https://huggingface.co/Lightricks/LTX-2-19b-IC-LoRA-Canny-Control',
  description: { zh: 'LTX-2 IC-LoRA Canny 边缘结构控制', en: 'LTX-2 IC-LoRA Canny edge-structure control' },
  version: ltx219bIcLoraCannyControlVersion,
  versions: [ltx219bIcLoraCannyControlVersion],
}

const ltx219bIcLoraDepthControlVersion: HuggingFaceVersion = {
  id: -10000266,
  name: 'v1.0',
  baseModel: 'LTXV2',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_depth_to_video-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '16abe99187f46990e60fbd68cc2c23fe77af024b2701963fddba2d37324ed088',
  },
  file: {
    url: 'https://huggingface.co/Lightricks/LTX-2-19b-IC-LoRA-Depth-Control/resolve/main/ltx-2-19b-ic-lora-depth-control.safetensors',
    filename: 'ltx-2-19b-ic-lora-depth-control.safetensors',
    modelType: 'loras',
    architecture: 'ltxv',
    sizeBytes: 654465256,
    sha256: '16abe99187f46990e60fbd68cc2c23fe77af024b2701963fddba2d37324ed088',
  },
}

const ltx219bIcLoraDepthControlModel: HuggingFaceModel = {
  id: -100166,
  name: 'LTX-2 19B Ic LoRA Depth Control',
  type: 'LORA',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 25,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_depth_to_video-1.webp', type: 'image' }],
  user: { username: 'Lightricks' },
  sourceUrl: 'https://huggingface.co/Lightricks/LTX-2-19b-IC-LoRA-Depth-Control',
  description: { zh: 'LTX-2 IC-LoRA 深度结构控制', en: 'LTX-2 IC-LoRA depth-structure control' },
  version: ltx219bIcLoraDepthControlVersion,
  versions: [ltx219bIcLoraDepthControlVersion],
}

const ltx219bIcLoraPoseControlVersion: HuggingFaceVersion = {
  id: -10000267,
  name: 'v1.0',
  baseModel: 'LTXV2',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_pose_to_video-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '61816bf0985d4470c456160deec65df69188ae45d553e5aa8f1252fc543bc8aa',
  },
  file: {
    url: 'https://huggingface.co/Lightricks/LTX-2-19b-IC-LoRA-Pose-Control/resolve/main/ltx-2-19b-ic-lora-pose-control.safetensors',
    filename: 'ltx-2-19b-ic-lora-pose-control.safetensors',
    modelType: 'loras',
    architecture: 'ltxv',
    sizeBytes: 654465256,
    sha256: '61816bf0985d4470c456160deec65df69188ae45d553e5aa8f1252fc543bc8aa',
  },
}

const ltx219bIcLoraPoseControlModel: HuggingFaceModel = {
  id: -100167,
  name: 'LTX-2 19B Ic LoRA Pose Control',
  type: 'LORA',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 32,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_pose_to_video-1.webp', type: 'image' }],
  user: { username: 'Lightricks' },
  sourceUrl: 'https://huggingface.co/Lightricks/LTX-2-19b-IC-LoRA-Pose-Control',
  description: { zh: 'LTX-2 IC-LoRA 姿态结构控制', en: 'LTX-2 IC-LoRA pose-structure control' },
  version: ltx219bIcLoraPoseControlVersion,
  versions: [ltx219bIcLoraPoseControlVersion],
}

const ltx219bLoraCameraControlDollyLeftVersion: HuggingFaceVersion = {
  id: -10000268,
  name: 'v1.0',
  baseModel: 'LTXV2',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_i2v-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'fdd28ee1a53e5413d74b90064c7ec0fe98b78457b5da06c0c9c4ea5810d1f5f6',
  },
  file: {
    url: 'https://huggingface.co/Lightricks/LTX-2-19b-LoRA-Camera-Control-Dolly-Left/resolve/main/ltx-2-19b-lora-camera-control-dolly-left.safetensors',
    filename: 'ltx-2-19b-lora-camera-control-dolly-left.safetensors',
    modelType: 'loras',
    architecture: 'ltxv',
    sizeBytes: 327309208,
    sha256: 'fdd28ee1a53e5413d74b90064c7ec0fe98b78457b5da06c0c9c4ea5810d1f5f6',
  },
}

const ltx219bLoraCameraControlDollyLeftModel: HuggingFaceModel = {
  id: -100168,
  name: 'LTX-2 19B LoRA Camera Control Dolly Left',
  type: 'LORA',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 13,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_i2v-1.webp', type: 'image' }],
  user: { username: 'Lightricks' },
  sourceUrl: 'https://huggingface.co/Lightricks/LTX-2-19b-LoRA-Camera-Control-Dolly-Left',
  description: { zh: 'LTX-2 镜头运动控制 LoRA (Dolly Left 左移)', en: 'LTX-2 camera-motion control LoRA (Dolly Left)' },
  version: ltx219bLoraCameraControlDollyLeftVersion,
  versions: [ltx219bLoraCameraControlDollyLeftVersion],
}

const ltx2322bDistilledLora38411Version: HuggingFaceVersion = {
  id: -10000269,
  name: 'v1.0',
  baseModel: 'LTXV 2.3',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_ltx2_3_obscura_remova_lora_remove_object_from_video-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'f5d4953f3386197a4b4f5abdb17616ff256171e8075c111d6e7d2dfa6e823b3a',
  },
  file: {
    url: 'https://huggingface.co/Lightricks/LTX-2.3/resolve/main/ltx-2.3-22b-distilled-lora-384-1.1.safetensors',
    filename: 'ltx-2.3-22b-distilled-lora-384-1.1.safetensors',
    modelType: 'loras',
    architecture: 'ltxv',
    sizeBytes: 7605507256,
    sha256: 'f5d4953f3386197a4b4f5abdb17616ff256171e8075c111d6e7d2dfa6e823b3a',
  },
}

const ltx2322bDistilledLora38411Model: HuggingFaceModel = {
  id: -100169,
  name: 'LTX-2.3 22B Distilled LoRA 384 1.1',
  type: 'LORA',
  metrics: {
    downloadCount: 1884441,
    thumbsUpCount: 1761,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_ltx2_3_obscura_remova_lora_remove_object_from_video-1.webp', type: 'image' }],
  user: { username: 'Lightricks' },
  sourceUrl: 'https://huggingface.co/Lightricks/LTX-2.3',
  description: { zh: 'LTX-2.3 蒸馏 LoRA v1.1 (8 步, CFG=1)', en: 'LTX-2.3 distillation LoRA v1.1 (8 steps, CFG=1)' },
  version: ltx2322bDistilledLora38411Version,
  versions: [ltx2322bDistilledLora38411Version],
}

const ltx2322bDistilledLora384Version: HuggingFaceVersion = {
  id: -10000270,
  name: 'v1.0',
  baseModel: 'LTXV 2.3',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_image_speech_to_video-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '2943ab994f3c9d88052e5a2a34cca14e4a2dfc36b1d8c407931d52d5c25dd72b',
  },
  file: {
    url: 'https://huggingface.co/Lightricks/LTX-2.3/resolve/main/ltx-2.3-22b-distilled-lora-384.safetensors',
    filename: 'ltx-2.3-22b-distilled-lora-384.safetensors',
    modelType: 'loras',
    architecture: 'ltxv',
    sizeBytes: 7605507256,
    sha256: '2943ab994f3c9d88052e5a2a34cca14e4a2dfc36b1d8c407931d52d5c25dd72b',
  },
}

const ltx2322bDistilledLora384Model: HuggingFaceModel = {
  id: -100170,
  name: 'LTX-2.3 22B Distilled LoRA 384',
  type: 'LORA',
  metrics: {
    downloadCount: 1884441,
    thumbsUpCount: 1761,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_image_speech_to_video-1.webp', type: 'image' }],
  user: { username: 'Lightricks' },
  sourceUrl: 'https://huggingface.co/Lightricks/LTX-2.3',
  description: { zh: 'LTX-2.3 蒸馏 LoRA (8 步, CFG=1)', en: 'LTX-2.3 distillation LoRA (8 steps, CFG=1)' },
  version: ltx2322bDistilledLora384Version,
  versions: [ltx2322bDistilledLora384Version],
}

const ltx2322bIcLoraOutpaintVersion: HuggingFaceVersion = {
  id: -10000271,
  name: 'v1.0',
  baseModel: 'LTXV 2.3',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_ltx2_3_lora_video_outpainting-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '32c5d3e0649aa4e89b192319f3c79460dfd2319d2859ca11fa6f88e983a81665',
  },
  file: {
    url: 'https://huggingface.co/oumoumad/LTX-2.3-22b-IC-LoRA-Outpaint/resolve/main/ltx-2.3-22b-ic-lora-outpaint.safetensors',
    filename: 'ltx-2.3-22b-ic-lora-outpaint.safetensors',
    modelType: 'loras',
    architecture: 'ltxv',
    sizeBytes: 1308756416,
    sha256: '32c5d3e0649aa4e89b192319f3c79460dfd2319d2859ca11fa6f88e983a81665',
  },
}

const ltx2322bIcLoraOutpaintModel: HuggingFaceModel = {
  id: -100171,
  name: 'LTX-2.3 22B Ic LoRA Outpaint',
  type: 'LORA',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 103,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_ltx2_3_lora_video_outpainting-1.webp', type: 'image' }],
  user: { username: 'oumoumad' },
  sourceUrl: 'https://huggingface.co/oumoumad/LTX-2.3-22b-IC-LoRA-Outpaint',
  description: { zh: 'LTX-2.3 IC-LoRA 视频画布外扩 (outpaint, 黑色区域填充)', en: 'LTX-2.3 IC-LoRA video canvas outpainting (black-area fill)' },
  version: ltx2322bIcLoraOutpaintVersion,
  versions: [ltx2322bIcLoraOutpaintVersion],
}

const ltx2322bIcLoraUnionControlRef05Version: HuggingFaceVersion = {
  id: -10000272,
  name: 'v1.0',
  baseModel: 'LTXV 2.3',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_3_ic_lora-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'a1b888a87f661d27f08b394ae559e8e1050be33900bcc36a5cdf659e48f88d18',
  },
  file: {
    url: 'https://huggingface.co/Lightricks/LTX-2.3-22b-IC-LoRA-Union-Control/resolve/main/ltx-2.3-22b-ic-lora-union-control-ref0.5.safetensors',
    filename: 'ltx-2.3-22b-ic-lora-union-control-ref0.5.safetensors',
    modelType: 'loras',
    architecture: 'ltxv',
    sizeBytes: 654465352,
    sha256: 'a1b888a87f661d27f08b394ae559e8e1050be33900bcc36a5cdf659e48f88d18',
  },
}

const ltx2322bIcLoraUnionControlRef05Model: HuggingFaceModel = {
  id: -100172,
  name: 'LTX-2.3 22B Ic LoRA Union Control Ref0.5',
  type: 'LORA',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 100,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_3_ic_lora-1.webp', type: 'image' }],
  user: { username: 'Lightricks' },
  sourceUrl: 'https://huggingface.co/Lightricks/LTX-2.3-22b-IC-LoRA-Union-Control',
  description: { zh: 'LTX-2.3 IC-LoRA 统一结构控制 (canny+depth+pose, 参考降采样 0.5)', en: 'LTX-2.3 IC-LoRA unified structure control (canny+depth+pose, reference downsample 0.5)' },
  version: ltx2322bIcLoraUnionControlRef05Version,
  versions: [ltx2322bIcLoraUnionControlRef05Version],
}

const ltx23IdLoraTalkvid3kVersion: HuggingFaceVersion = {
  id: -10000273,
  name: 'v1.0',
  baseModel: 'LTXV 2.3',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_image_speech_to_video-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'e5af73441743b4852f228b03e444888dff3da80d2666033af2367ab7bda6d8b9',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/ltx-2.3/resolve/main/split_files/loras/ltx-2.3-id-lora-talkvid-3k.safetensors',
    filename: 'ltx-2.3-id-lora-talkvid-3k.safetensors',
    modelType: 'loras',
    architecture: 'ltxv',
    sizeBytes: 1157884304,
    sha256: 'e5af73441743b4852f228b03e444888dff3da80d2666033af2367ab7bda6d8b9',
  },
}

const ltx23IdLoraTalkvid3kModel: HuggingFaceModel = {
  id: -100173,
  name: 'LTX-2.3 Id LoRA TalkVid 3k',
  type: 'LORA',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 36,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_image_speech_to_video-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/ltx-2.3',
  description: { zh: 'LTX-2.3 人物身份保持 LoRA (TalkVid-3K, 说话/口播场景)', en: 'LTX-2.3 identity-preserving LoRA (TalkVid-3K, talking-head scenes)' },
  version: ltx23IdLoraTalkvid3kVersion,
  versions: [ltx23IdLoraTalkvid3kVersion],
}

const ltx2SquishVersion: HuggingFaceVersion = {
  id: -10000274,
  name: 'v1.0',
  baseModel: 'LTXV2',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_i2v_lora-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '5ea13df1478ccc8cf6022a1e4671c7da4d3f503fd1dc25d887f827d6de527208',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/ltx-2/resolve/main/split_files/loras/ltx2-squish.safetensors',
    filename: 'ltx2-squish.safetensors',
    modelType: 'loras',
    architecture: 'ltxv',
    sizeBytes: 428150664,
    sha256: '5ea13df1478ccc8cf6022a1e4671c7da4d3f503fd1dc25d887f827d6de527208',
  },
}

const ltx2SquishModel: HuggingFaceModel = {
  id: -100174,
  name: 'LTX-2 Squish LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 142,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_i2v_lora-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/ltx-2',
  description: { zh: 'LTX-2 挤压变形风格 LoRA (触发词 "squish it")', en: 'LTX-2 squish-distortion style LoRA (trigger "squish it")' },
  version: ltx2SquishVersion,
  versions: [ltx2SquishVersion],
}

const ltx23TransitionVersion: HuggingFaceVersion = {
  id: -10000275,
  name: 'v1.0',
  baseModel: 'LTXV 2.3',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_ltx2_3_style_transition-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'ba420d6fefafced8e317e2d6ff951b312b52f534377d016b491877a00b830d33',
  },
  file: {
    url: 'https://huggingface.co/valiantcat/LTX-2.3-Transition-LORA/resolve/main/ltx2.3-transition.safetensors',
    filename: 'ltx2.3-transition.safetensors',
    modelType: 'loras',
    architecture: 'ltxv',
    sizeBytes: 390229424,
    sha256: 'ba420d6fefafced8e317e2d6ff951b312b52f534377d016b491877a00b830d33',
  },
}

const ltx23TransitionModel: HuggingFaceModel = {
  id: -100175,
  name: 'LTX-2.3 Transition LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 25264,
    thumbsUpCount: 161,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_ltx2_3_style_transition-1.webp', type: 'image' }],
  user: { username: 'joyfox' },
  sourceUrl: 'https://huggingface.co/valiantcat/LTX-2.3-Transition-LORA',
  description: { zh: 'LTX-2.3 场景/角色转场变形 LoRA (触发词 zhuanchang)', en: 'LTX-2.3 scene/character transition morph LoRA (trigger "zhuanchang")' },
  version: ltx23TransitionVersion,
  versions: [ltx23TransitionVersion],
}

const ltx2322bDistilled11LoraDynamicFro09AvgRank111Bf16Version: HuggingFaceVersion = {
  id: -10000276,
  name: 'v1.0',
  baseModel: 'LTXV 2.3',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_3_i2v-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '31e0c0195fb841bf31af78e8b60858f489e87ddcea4a5239abc80943da65e3ac',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/ltx-2.3/resolve/main/split_files/loras/ltx_2.3_22b_distilled_1.1_lora_dynamic_fro09_avg_rank_111_bf16.safetensors',
    filename: 'ltx_2.3_22b_distilled_1.1_lora_dynamic_fro09_avg_rank_111_bf16.safetensors',
    modelType: 'loras',
    architecture: 'ltxv',
    sizeBytes: 2741024390,
    sha256: '31e0c0195fb841bf31af78e8b60858f489e87ddcea4a5239abc80943da65e3ac',
  },
}

const ltx2322bDistilled11LoraDynamicFro09AvgRank111Bf16Model: HuggingFaceModel = {
  id: -100176,
  name: 'LTX-2.3 22B Distilled 1.1 LoRA Dynamic Fro09 Avg Rank 111 BF16',
  type: 'LORA',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 36,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_3_i2v-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/ltx-2.3',
  description: { zh: 'LTX-2.3 蒸馏 LoRA v1.1 (动态 rank, 平均 111, bf16)', en: 'LTX-2.3 distillation LoRA v1.1 (dynamic rank, avg 111, bf16)' },
  version: ltx2322bDistilled11LoraDynamicFro09AvgRank111Bf16Version,
  versions: [ltx2322bDistilled11LoraDynamicFro09AvgRank111Bf16Version],
}

const pixelArtStyleZImageTurboVersion: HuggingFaceVersion = {
  id: -10000277,
  name: 'v1.0',
  baseModel: 'ZImageTurbo',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/basic_switch_node-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '09b1b45ceed0202929bca528e51b50208d0160f4e9d2ba0f42cb7e739a43577f',
  },
  file: {
    url: 'https://huggingface.co/tarn59/pixel_art_style_lora_z_image_turbo/resolve/main/pixel_art_style_z_image_turbo.safetensors',
    filename: 'pixel_art_style_z_image_turbo.safetensors',
    modelType: 'loras',
    architecture: 'zimage',
    sizeBytes: 170128328,
    sha256: '09b1b45ceed0202929bca528e51b50208d0160f4e9d2ba0f42cb7e739a43577f',
  },
}

const pixelArtStyleZImageTurboModel: HuggingFaceModel = {
  id: -100177,
  name: 'Pixel Art Style Z-Image Turbo LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 13417,
    thumbsUpCount: 51,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/basic_switch_node-1.webp', type: 'image' }],
  user: { username: 'tarn59' },
  sourceUrl: 'https://huggingface.co/tarn59/pixel_art_style_lora_z_image_turbo',
  description: { zh: 'Z-Image Turbo 像素画风格 LoRA (触发词 "Pixel art style.")', en: 'Z-Image Turbo pixel-art style LoRA (trigger "Pixel art style.")' },
  version: pixelArtStyleZImageTurboVersion,
  versions: [pixelArtStyleZImageTurboVersion],
}

const qwen360Diffusion2512Int8Bf16V2Version: HuggingFaceVersion = {
  id: -10000278,
  name: 'v1.0',
  baseModel: 'Qwen Image 2512',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_qwen_Image_2512_360_lora-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '11065421c2a4c8f503ee1be5d6dc0320a9ffb5bfaded2490813046fd2312578d',
  },
  file: {
    url: 'https://huggingface.co/ProGamerGov/qwen-360-diffusion/resolve/main/qwen-360-diffusion-2512-int8-bf16-v2.safetensors',
    filename: 'qwen-360-diffusion-2512-int8-bf16-v2.safetensors',
    modelType: 'loras',
    architecture: 'qwen',
    sizeBytes: 755039336,
    sha256: '11065421c2a4c8f503ee1be5d6dc0320a9ffb5bfaded2490813046fd2312578d',
  },
}

const qwen360Diffusion2512Int8Bf16V2Model: HuggingFaceModel = {
  id: -100178,
  name: 'Qwen 360 Diffusion 2512 INT8 BF16 V2 LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 9726,
    thumbsUpCount: 54,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_qwen_Image_2512_360_lora-1.webp', type: 'image' }],
  user: { username: 'ProGamerGov' },
  sourceUrl: 'https://huggingface.co/ProGamerGov/qwen-360-diffusion',
  description: { zh: '360° 全景 equirectangular 生成 LoRA (基于 Qwen Image 2512, rank128)', en: '360° equirectangular panorama LoRA (Qwen Image 2512, rank 128)' },
  version: qwen360Diffusion2512Int8Bf16V2Version,
  versions: [qwen360Diffusion2512Int8Bf16V2Version],
}

const qwenImageEdit2511MultipleAnglesLoraVersion: HuggingFaceVersion = {
  id: -10000279,
  name: 'v1.0',
  baseModel: 'Qwen Image Edit 2511',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_rob_split_stack_qwen_multi_wan22-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '42426ded4e25fd22879d9e198b857556445ef4ca56e8da3246d0345155bb6765',
  },
  file: {
    url: 'https://huggingface.co/fal/Qwen-Image-Edit-2511-Multiple-Angles-LoRA/resolve/main/qwen-image-edit-2511-multiple-angles-lora.safetensors',
    filename: 'qwen-image-edit-2511-multiple-angles-lora.safetensors',
    modelType: 'loras',
    architecture: 'qwen',
    sizeBytes: 295140688,
    sha256: '42426ded4e25fd22879d9e198b857556445ef4ca56e8da3246d0345155bb6765',
  },
}

const qwenImageEdit2511MultipleAnglesLoraModel: HuggingFaceModel = {
  id: -100179,
  name: 'Qwen Image Edit 2511 Multiple Angles LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 59806,
    thumbsUpCount: 1497,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_rob_split_stack_qwen_multi_wan22-1.webp', type: 'image' }],
  user: { username: 'fal' },
  sourceUrl: 'https://huggingface.co/fal/Qwen-Image-Edit-2511-Multiple-Angles-LoRA',
  description: { zh: '多角度相机控制 LoRA (fal, 96 机位, 触发词 <sks> 方位词)', en: 'Multi-angle camera control LoRA (fal, 96 camera positions, trigger <sks> + direction word)' },
  version: qwenImageEdit2511MultipleAnglesLoraVersion,
  versions: [qwenImageEdit2511MultipleAnglesLoraVersion],
}

const qwenImageUnionDiffsynthLoraVersion: HuggingFaceVersion = {
  id: -10000280,
  name: 'v1.0',
  baseModel: 'Qwen Image',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_union_control_lora-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '8683edcfe741277155989d505995314e0191c21b77c67a0dbc2980103bddbdd5',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Qwen-Image-DiffSynth-ControlNets/resolve/main/split_files/loras/qwen_image_union_diffsynth_lora.safetensors',
    filename: 'qwen_image_union_diffsynth_lora.safetensors',
    modelType: 'loras',
    architecture: 'qwen',
    sizeBytes: 943906720,
    sha256: '8683edcfe741277155989d505995314e0191c21b77c67a0dbc2980103bddbdd5',
  },
}

const qwenImageUnionDiffsynthLoraModel: HuggingFaceModel = {
  id: -100180,
  name: 'Qwen Image Union DiffSynth LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 20020,
    thumbsUpCount: 78,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_union_control_lora-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Qwen-Image-DiffSynth-ControlNets',
  description: { zh: 'Qwen Image 统一结构控制 LoRA (canny/depth/pose/lineart/softedge/normal/openpose)', en: 'Qwen Image unified structure-control LoRA (canny/depth/pose/lineart/softedge/normal/openpose)' },
  version: qwenImageUnionDiffsynthLoraVersion,
  versions: [qwenImageUnionDiffsynthLoraVersion],
}

const removalTimestepAlpha21740Version: HuggingFaceVersion = {
  id: -10000281,
  name: 'v1.0',
  baseModel: 'Flux.1 D',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux.1_fill_dev_OneReward-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '9a51336bca7c6cf85a611209c4b01977a55c2add16ec4d0de2d3d7a2e00aa0fd',
  },
  file: {
    url: 'https://huggingface.co/lrzjason/ObjectRemovalFluxFill/resolve/main/removal_timestep_alpha-2-1740.safetensors',
    filename: 'removal_timestep_alpha-2-1740.safetensors',
    modelType: 'loras',
    architecture: 'flux',
    sizeBytes: 89746016,
    sha256: '9a51336bca7c6cf85a611209c4b01977a55c2add16ec4d0de2d3d7a2e00aa0fd',
  },
}

const removalTimestepAlpha21740Model: HuggingFaceModel = {
  id: -100181,
  name: 'Removal Timestep Alpha 2 1740 LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 80,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux.1_fill_dev_OneReward-1.webp', type: 'image' }],
  user: { username: 'lrzjason' },
  sourceUrl: 'https://huggingface.co/lrzjason/ObjectRemovalFluxFill',
  description: { zh: 'Flux Fill 物体移除 LoRA (Object Removal v2.0, 需遮罩, 非商用)', en: 'Flux Fill object-removal LoRA (Object Removal v2.0, needs a mask, non-commercial)' },
  version: removalTimestepAlpha21740Version,
  versions: [removalTimestepAlpha21740Version],
}

const usoFlux1DitLoraV1Version: HuggingFaceVersion = {
  id: -10000282,
  name: 'v1.0',
  baseModel: 'Flux.1 D',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux1_dev_uso_reference_image_gen-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'a03fa8430997f1c371c2471b133bdc03433a50564e0a29c096217077b0309e41',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/USO_1.0_Repackaged/resolve/main/split_files/loras/uso-flux1-dit-lora-v1.safetensors',
    filename: 'uso-flux1-dit-lora-v1.safetensors',
    modelType: 'loras',
    architecture: 'flux',
    sizeBytes: 478187816,
    sha256: 'a03fa8430997f1c371c2471b133bdc03433a50564e0a29c096217077b0309e41',
  },
}

const usoFlux1DitLoraV1Model: HuggingFaceModel = {
  id: -100182,
  name: 'Uso Flux.1 Dit LoRA V1',
  type: 'LORA',
  metrics: {
    downloadCount: 29216,
    thumbsUpCount: 18,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux1_dev_uso_reference_image_gen-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/USO_1.0_Repackaged',
  description: { zh: '字节跳动 USO 统一风格/主体定制 LoRA (需配合 projector model patch)', en: 'ByteDance USO unified style/subject customization LoRA (needs the projector model patch)' },
  version: usoFlux1DitLoraV1Version,
  versions: [usoFlux1DitLoraV1Version],
}

const wan22I2vA14bHighNoiseLoraRank64Lightx2v4step1022Version: HuggingFaceVersion = {
  id: -10000283,
  name: 'v1.0',
  baseModel: 'Wan Video 2.2 I2V-A14B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates_mjm_airt_machIne-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '887c3bdeb74e83859c920438e16ca31f39ab18ce189abc5f0e36f8348c5bbb19',
  },
  file: {
    url: 'https://huggingface.co/lightx2v/Wan2.2-Distill-Loras/resolve/main/wan2.2_i2v_A14b_high_noise_lora_rank64_lightx2v_4step_1022.safetensors',
    filename: 'wan2.2_i2v_A14b_high_noise_lora_rank64_lightx2v_4step_1022.safetensors',
    modelType: 'loras',
    architecture: 'wan22_i2v',
    sizeBytes: 634645944,
    sha256: '887c3bdeb74e83859c920438e16ca31f39ab18ce189abc5f0e36f8348c5bbb19',
  },
}

const wan22I2vA14bHighNoiseLoraRank64Lightx2v4step1022Model: HuggingFaceModel = {
  id: -100183,
  name: 'Wan 2.2 I2V A14b High Noise LoRA Rank64 LightX2V 4step 1022',
  type: 'LORA',
  metrics: {
    downloadCount: 200994,
    thumbsUpCount: 275,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates_mjm_airt_machIne-1.webp', type: 'image' }],
  user: { username: 'lightx2v' },
  sourceUrl: 'https://huggingface.co/lightx2v/Wan2.2-Distill-Loras',
  description: { zh: 'Wan 2.2 i2v 4 步蒸馏 LoRA (high noise, rank64, lightx2v)', en: 'Wan 2.2 i2v 4-step distillation LoRA (high noise, rank 64, lightx2v)' },
  version: wan22I2vA14bHighNoiseLoraRank64Lightx2v4step1022Version,
  versions: [wan22I2vA14bHighNoiseLoraRank64Lightx2v4step1022Version],
}

const wan22I2vA14bLowNoiseLoraRank64Lightx2v4step1022Version: HuggingFaceVersion = {
  id: -10000284,
  name: 'v1.0',
  baseModel: 'Wan Video 2.2 I2V-A14B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates_mjm_airt_machIne-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '8833bd4fd7c8eabebf0bc8ee5cfaf47f4f310ce116928a02c1adf8941dd4b0f1',
  },
  file: {
    url: 'https://huggingface.co/lightx2v/Wan2.2-Distill-Loras/resolve/main/wan2.2_i2v_A14b_low_noise_lora_rank64_lightx2v_4step_1022.safetensors',
    filename: 'wan2.2_i2v_A14b_low_noise_lora_rank64_lightx2v_4step_1022.safetensors',
    modelType: 'loras',
    architecture: 'wan22_i2v',
    sizeBytes: 739472104,
    sha256: '8833bd4fd7c8eabebf0bc8ee5cfaf47f4f310ce116928a02c1adf8941dd4b0f1',
  },
}

const wan22I2vA14bLowNoiseLoraRank64Lightx2v4step1022Model: HuggingFaceModel = {
  id: -100184,
  name: 'Wan 2.2 I2V A14b Low Noise LoRA Rank64 LightX2V 4step 1022',
  type: 'LORA',
  metrics: {
    downloadCount: 200994,
    thumbsUpCount: 275,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates_mjm_airt_machIne-1.webp', type: 'image' }],
  user: { username: 'lightx2v' },
  sourceUrl: 'https://huggingface.co/lightx2v/Wan2.2-Distill-Loras',
  description: { zh: 'Wan 2.2 i2v 4 步蒸馏 LoRA (low noise, rank64, lightx2v)', en: 'Wan 2.2 i2v 4-step distillation LoRA (low noise, rank 64, lightx2v)' },
  version: wan22I2vA14bLowNoiseLoraRank64Lightx2v4step1022Version,
  versions: [wan22I2vA14bLowNoiseLoraRank64Lightx2v4step1022Version],
}

const wan22I2vLightx2v4stepsLoraV1LowNoiseVersion: HuggingFaceVersion = {
  id: -10000285,
  name: 'v1.0',
  baseModel: 'Wan Video 2.2 I2V-A14B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_rob_split_stack_qwen_multi_wan22-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '024f21de095bc8fad9809ded3e9e49a2e170dcf27075da8145ba7d60d8aab7f9',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/loras/wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors',
    filename: 'wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors',
    modelType: 'loras',
    architecture: 'wan22_i2v',
    sizeBytes: 1226977424,
    sha256: '024f21de095bc8fad9809ded3e9e49a2e170dcf27075da8145ba7d60d8aab7f9',
  },
}

const wan22I2vLightx2v4stepsLoraV1LowNoiseModel: HuggingFaceModel = {
  id: -100185,
  name: 'Wan 2.2 I2V LightX2V 4steps LoRA V1 Low Noise',
  type: 'LORA',
  metrics: {
    downloadCount: 5505573,
    thumbsUpCount: 827,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_rob_split_stack_qwen_multi_wan22-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged',
  description: { zh: 'Wan 2.2 i2v 4 步加速 LoRA (low noise, ComfyUI 官方 repackaged)', en: 'Wan 2.2 i2v 4-step accelerator LoRA (low noise, ComfyUI official repackaged)' },
  version: wan22I2vLightx2v4stepsLoraV1LowNoiseVersion,
  versions: [wan22I2vLightx2v4stepsLoraV1LowNoiseVersion],
}

const wan22T2vLightx2v4stepsLoraV11HighNoiseVersion: HuggingFaceVersion = {
  id: -10000286,
  name: 'v1.0',
  baseModel: 'Wan Video 2.2 T2V-A14B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_14B_s2v-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '698321cb86bd30c4af06c9b84e656a1048c8cb54e06d50694536fb5de37fde41',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/loras/wan2.2_t2v_lightx2v_4steps_lora_v1.1_high_noise.safetensors',
    filename: 'wan2.2_t2v_lightx2v_4steps_lora_v1.1_high_noise.safetensors',
    modelType: 'loras',
    architecture: 'wan22_t2v',
    sizeBytes: 1226977424,
    sha256: '698321cb86bd30c4af06c9b84e656a1048c8cb54e06d50694536fb5de37fde41',
  },
}

const wan22T2vLightx2v4stepsLoraV11HighNoiseModel: HuggingFaceModel = {
  id: -100186,
  name: 'Wan 2.2 T2V LightX2V 4steps LoRA V1.1 High Noise',
  type: 'LORA',
  metrics: {
    downloadCount: 5505573,
    thumbsUpCount: 827,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_14B_s2v-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged',
  description: { zh: 'Wan 2.2 t2v 4 步加速 LoRA v1.1 (high noise)', en: 'Wan 2.2 t2v 4-step accelerator LoRA v1.1 (high noise)' },
  version: wan22T2vLightx2v4stepsLoraV11HighNoiseVersion,
  versions: [wan22T2vLightx2v4stepsLoraV11HighNoiseVersion],
}

const wan22T2vLightx2v4stepsLoraV11LowNoiseVersion: HuggingFaceVersion = {
  id: -10000287,
  name: 'v1.0',
  baseModel: 'Wan Video 2.2 T2V-A14B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_14B_t2v-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'ec95216e614b3c132c11bfb387b11feedf62163150ccc9068bca8a189771e75a',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/loras/wan2.2_t2v_lightx2v_4steps_lora_v1.1_low_noise.safetensors',
    filename: 'wan2.2_t2v_lightx2v_4steps_lora_v1.1_low_noise.safetensors',
    modelType: 'loras',
    architecture: 'wan22_t2v',
    sizeBytes: 1226977424,
    sha256: 'ec95216e614b3c132c11bfb387b11feedf62163150ccc9068bca8a189771e75a',
  },
}

const wan22T2vLightx2v4stepsLoraV11LowNoiseModel: HuggingFaceModel = {
  id: -100187,
  name: 'Wan 2.2 T2V LightX2V 4steps LoRA V1.1 Low Noise',
  type: 'LORA',
  metrics: {
    downloadCount: 5505573,
    thumbsUpCount: 827,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_14B_t2v-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged',
  description: { zh: 'Wan 2.2 t2v 4 步加速 LoRA v1.1 (low noise)', en: 'Wan 2.2 t2v 4-step accelerator LoRA v1.1 (low noise)' },
  version: wan22T2vLightx2v4stepsLoraV11LowNoiseVersion,
  versions: [wan22T2vLightx2v4stepsLoraV11LowNoiseVersion],
}

const wanAlpha21RgbaLoraVersion: HuggingFaceVersion = {
  id: -10000288,
  name: 'v1.0',
  baseModel: 'Wan Video 14B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2.1_alpha_t2v_14B-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '45d6347c4ff6ea975a43ef447eeb1e73d313224601350899369cc3fec1709931',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/resolve/main/split_files/loras/wan_alpha_2.1_rgba_lora.safetensors',
    filename: 'wan_alpha_2.1_rgba_lora.safetensors',
    modelType: 'loras',
    architecture: 'wan21',
    sizeBytes: 311648408,
    sha256: '45d6347c4ff6ea975a43ef447eeb1e73d313224601350899369cc3fec1709931',
  },
}

const wanAlpha21RgbaLoraModel: HuggingFaceModel = {
  id: -100188,
  name: 'Wan Alpha 2.1 RGBA LoRA',
  type: 'LORA',
  metrics: {
    downloadCount: 2264284,
    thumbsUpCount: 948,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2.1_alpha_t2v_14B-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged',
  description: { zh: 'Wan 2.1 A14B RGBA 透明通道(alpha)生成 LoRA', en: 'Wan 2.1 A14B RGBA alpha-channel generation LoRA' },
  version: wanAlpha21RgbaLoraVersion,
  versions: [wanAlpha21RgbaLoraVersion],
}

const qwenImage2512FunControlnetUnion2602Version: HuggingFaceVersion = {
  id: -10000289,
  name: 'v1.0',
  baseModel: 'Qwen Image 2512',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_Image_2512_controlnet-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '0d1ac366efaa27dec070b3a8ebe9a41b5ebc567913dee71ed992e7032f66dc37',
  },
  file: {
    url: 'https://huggingface.co/alibaba-pai/Qwen-Image-2512-Fun-Controlnet-Union/resolve/main/Qwen-Image-2512-Fun-Controlnet-Union-2602.safetensors',
    filename: 'Qwen-Image-2512-Fun-Controlnet-Union-2602.safetensors',
    modelType: 'controlnet',
    architecture: 'qwen',
    sizeBytes: 3512432536,
    sha256: '0d1ac366efaa27dec070b3a8ebe9a41b5ebc567913dee71ed992e7032f66dc37',
  },
}

const qwenImage2512FunControlnetUnion2602Model: HuggingFaceModel = {
  id: -100189,
  name: 'Qwen Image 2512 Fun Controlnet Union 2602',
  type: 'ControlNet',
  metrics: {
    downloadCount: 12190,
    thumbsUpCount: 52,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_Image_2512_controlnet-1.webp', type: 'image' }],
  user: { username: 'alibaba-pai' },
  sourceUrl: 'https://huggingface.co/alibaba-pai/Qwen-Image-2512-Fun-Controlnet-Union',
  description: { zh: 'Qwen-Image-2512 的 Fun Union ControlNet (Canny/HED/Depth/Pose/MLSD/Scribble/Gray)', en: 'Fun Union ControlNet for Qwen-Image-2512 (Canny/HED/Depth/Pose/MLSD/Scribble/Gray)' },
  version: qwenImage2512FunControlnetUnion2602Version,
  versions: [qwenImage2512FunControlnetUnion2602Version],
}

const qwenImageInstantXControlNetInpaintingVersion: HuggingFaceVersion = {
  id: -10000290,
  name: 'v1.0',
  baseModel: 'Qwen Image',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_instantx_inpainting_controlnet-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '49c01aafe6545c1f6e7627a724c8fb13357fe74efee235622158f0a8f30e5458',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Qwen-Image-InstantX-ControlNets/resolve/main/split_files/controlnet/Qwen-Image-InstantX-ControlNet-Inpainting.safetensors',
    filename: 'Qwen-Image-InstantX-ControlNet-Inpainting.safetensors',
    modelType: 'controlnet',
    architecture: 'qwen',
    sizeBytes: 4234599432,
    sha256: '49c01aafe6545c1f6e7627a724c8fb13357fe74efee235622158f0a8f30e5458',
  },
}

const qwenImageInstantXControlNetInpaintingModel: HuggingFaceModel = {
  id: -100190,
  name: 'Qwen Image InstantX ControlNet Inpainting',
  type: 'ControlNet',
  metrics: {
    downloadCount: 28872,
    thumbsUpCount: 40,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_instantx_inpainting_controlnet-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Qwen-Image-InstantX-ControlNets',
  description: { zh: 'Qwen-Image 的 InstantX ControlNet (Inpainting 重绘)', en: 'InstantX ControlNet for Qwen-Image (inpainting)' },
  version: qwenImageInstantXControlNetInpaintingVersion,
  versions: [qwenImageInstantXControlNetInpaintingVersion],
}

const qwenImageInstantXControlNetUnionVersion: HuggingFaceVersion = {
  id: -10000291,
  name: 'v1.0',
  baseModel: 'Qwen Image',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_instantx_controlnet-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'd51dca0073366a675108d5b83c3b7ef941cf2214c9a1c95c23f1e9a228ddbdb0',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Qwen-Image-InstantX-ControlNets/resolve/main/split_files/controlnet/Qwen-Image-InstantX-ControlNet-Union.safetensors',
    filename: 'Qwen-Image-InstantX-ControlNet-Union.safetensors',
    modelType: 'controlnet',
    architecture: 'qwen',
    sizeBytes: 3536027816,
    sha256: 'd51dca0073366a675108d5b83c3b7ef941cf2214c9a1c95c23f1e9a228ddbdb0',
  },
}

const qwenImageInstantXControlNetUnionModel: HuggingFaceModel = {
  id: -100191,
  name: 'Qwen Image InstantX ControlNet Union',
  type: 'ControlNet',
  metrics: {
    downloadCount: 28872,
    thumbsUpCount: 40,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_instantx_controlnet-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Qwen-Image-InstantX-ControlNets',
  description: { zh: 'Qwen-Image 的 InstantX Union ControlNet (多条件统一)', en: 'InstantX Union ControlNet for Qwen-Image (unified multi-condition)' },
  version: qwenImageInstantXControlNetUnionVersion,
  versions: [qwenImageInstantXControlNetUnionVersion],
}

const sd35LargeControlnetBlurVersion: HuggingFaceVersion = {
  id: -10000292,
  name: 'v1.0',
  baseModel: 'SD 3.5',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/sd3.5_large_blur-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '43d71c6f570d93e04a2d00711c530c74dcd7eef5d322efaab967c2d8296854dc',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/stable-diffusion-3.5-controlnets_ComfyUI_repackaged/resolve/main/split_files/controlnet/sd3.5_large_controlnet_blur.safetensors',
    filename: 'sd3.5_large_controlnet_blur.safetensors',
    modelType: 'controlnet',
    architecture: 'sd3',
    sizeBytes: 8654590644,
    sha256: '43d71c6f570d93e04a2d00711c530c74dcd7eef5d322efaab967c2d8296854dc',
  },
}

const sd35LargeControlnetBlurModel: HuggingFaceModel = {
  id: -100192,
  name: 'SD 3.5 Large Controlnet Blur',
  type: 'ControlNet',
  metrics: {
    downloadCount: 7034,
    thumbsUpCount: 4,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/sd3.5_large_blur-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/stable-diffusion-3.5-controlnets_ComfyUI_repackaged',
  description: { zh: 'SD 3.5 Large 的模糊 ControlNet', en: 'Blur ControlNet for SD 3.5 Large' },
  version: sd35LargeControlnetBlurVersion,
  versions: [sd35LargeControlnetBlurVersion],
}

const wan21VAEFp32Version: HuggingFaceVersion = {
  id: -10000293,
  name: 'v1.0',
  baseModel: 'Wan Video 2.1',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates_ingi_infl8-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'fd1531e31cdd20af005a9fb66e69afe4ea481a6db9b07cd889ece2e1ca2e67b9',
  },
  file: {
    url: 'https://huggingface.co/Kijai/WanVideo_comfy/resolve/main/Wan2_1_VAE_fp32.safetensors',
    filename: 'Wan2_1_VAE_fp32.safetensors',
    modelType: 'vae',
    architecture: 'wan21',
    sizeBytes: 507591244,
    sha256: 'fd1531e31cdd20af005a9fb66e69afe4ea481a6db9b07cd889ece2e1ca2e67b9',
  },
}

const wan21VAEFp32Model: HuggingFaceModel = {
  id: -100193,
  name: 'Wan 2.1 VAE FP32',
  type: 'VAE',
  metrics: {
    downloadCount: 1773916,
    thumbsUpCount: 2468,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates_ingi_infl8-1.webp', type: 'image' }],
  user: { username: 'Kijai' },
  sourceUrl: 'https://huggingface.co/Kijai/WanVideo_comfy',
  description: { zh: 'Wan 2.1 官方 VAE (fp32 版), 精度更高但体积更大', en: 'Wan 2.1 official VAE (fp32), higher precision but larger' },
  version: wan21VAEFp32Version,
  versions: [wan21VAEFp32Version],
}

const ace15VaeVersion: HuggingFaceVersion = {
  id: -10000294,
  name: 'v1.0',
  baseModel: 'Ace Step',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/audio_ace_step1_5_xl_base-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '6de92e3a862acd287e08b024ac90f0783a8635451b728721a33ff03565bcb2bb',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/ace_step_1.5_ComfyUI_files/resolve/main/split_files/vae/ace_1.5_vae.safetensors',
    filename: 'ace_1.5_vae.safetensors',
    modelType: 'vae',
    architecture: 'acestep',
    sizeBytes: 337431732,
    sha256: '6de92e3a862acd287e08b024ac90f0783a8635451b728721a33ff03565bcb2bb',
  },
}

const ace15VaeModel: HuggingFaceModel = {
  id: -100194,
  name: 'ACE 1.5 VAE',
  type: 'VAE',
  metrics: {
    downloadCount: 300985,
    thumbsUpCount: 158,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/audio_ace_step1_5_xl_base-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/ace_step_1.5_ComfyUI_files',
  description: { zh: 'Ace-Step 1.5 音乐生成模型的音频 VAE', en: 'Audio VAE for the ACE-Step 1.5 music generation model' },
  version: ace15VaeVersion,
  versions: [ace15VaeVersion],
}

const cogvideoxVaeVersion: HuggingFaceVersion = {
  id: -10000295,
  name: 'v1.0',
  baseModel: 'CogVideoX',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/utility_void_video_inpainting-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'bd47d57ad948ff80da0af0cb2e4dcdef65073aba59bccfd383ada9a7d1c02024',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/void-model/resolve/main/vae/cogvideox_vae.safetensors',
    filename: 'cogvideox_vae.safetensors',
    modelType: 'vae',
    architecture: 'cogvideox',
    sizeBytes: 431221142,
    sha256: 'bd47d57ad948ff80da0af0cb2e4dcdef65073aba59bccfd383ada9a7d1c02024',
  },
}

const cogvideoxVaeModel: HuggingFaceModel = {
  id: -100195,
  name: 'CogVideoX VAE',
  type: 'VAE',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 24,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/utility_void_video_inpainting-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/void-model',
  description: { zh: 'VOID 视频抠除模型 (基于 CogVideoX-2b) 的 VAE', en: 'VAE for the VOID video object-removal model (CogVideoX-2b based)' },
  version: cogvideoxVaeVersion,
  versions: [cogvideoxVaeVersion],
}

const flux2VaeVersion: HuggingFaceVersion = {
  id: -10000296,
  name: 'v1.0',
  baseModel: 'Flux.2 Dev',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/3d_triposplat_image_to_gaussian_splat-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'd64f3a68e1cc4f9f4e29b6e0da38a0204fe9a49f2d4053f0ec1fa1ca02f9c4b5',
  },
  file: {
    url: 'https://huggingface.co/VAST-AI/TripoSplat/resolve/main/vae/flux2-vae.safetensors',
    filename: 'flux2-vae.safetensors',
    modelType: 'vae',
    architecture: 'flux2',
    sizeBytes: 336213556,
    sha256: 'd64f3a68e1cc4f9f4e29b6e0da38a0204fe9a49f2d4053f0ec1fa1ca02f9c4b5',
  },
}

const flux2VaeModel: HuggingFaceModel = {
  id: -100196,
  name: 'Flux.2 VAE',
  type: 'VAE',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 112,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/3d_triposplat_image_to_gaussian_splat-1.webp', type: 'image' }],
  user: { username: 'VAST-AI' },
  sourceUrl: 'https://huggingface.co/VAST-AI/TripoSplat',
  description: { zh: 'FLUX.2 系列专用的 Tripo VAE (也用于 TripoSplat 3D 管线)', en: 'Tripo VAE for the FLUX.2 family (also used in the TripoSplat 3D pipeline)' },
  version: flux2VaeVersion,
  versions: [flux2VaeVersion],
}

const fullEncoderSmallDecoderVersion: HuggingFaceVersion = {
  id: -10000297,
  name: 'v1.0',
  baseModel: 'Flux.2 Dev',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'ea4273f02d1fafbf8e1d1c2cf6018ed8748652eb0bf34f2dd91171f16f15ab62',
  },
  file: {
    url: 'https://huggingface.co/black-forest-labs/FLUX.2-small-decoder/resolve/main/full_encoder_small_decoder.safetensors',
    filename: 'full_encoder_small_decoder.safetensors',
    modelType: 'vae',
    architecture: 'flux2',
    sizeBytes: 249519092,
    sha256: 'ea4273f02d1fafbf8e1d1c2cf6018ed8748652eb0bf34f2dd91171f16f15ab62',
  },
}

const fullEncoderSmallDecoderModel: HuggingFaceModel = {
  id: -100197,
  name: 'Full Encoder Small Decoder',
  type: 'VAE',
  metrics: {
    downloadCount: 200507,
    thumbsUpCount: 165,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2-1.webp', type: 'image' }],
  user: { username: 'black-forest-labs' },
  sourceUrl: 'https://huggingface.co/black-forest-labs/FLUX.2-small-decoder',
  description: { zh: 'FLUX.2 Small Decoder — 蒸馏版小解码器 VAE (解码更快、省显存)', en: 'FLUX.2 Small Decoder — distilled compact decoder VAE (faster decoding, lower VRAM)' },
  version: fullEncoderSmallDecoderVersion,
  versions: [fullEncoderSmallDecoderVersion],
}

const hunyuanVideoVaeBf16Version: HuggingFaceVersion = {
  id: -10000298,
  name: 'v1.0',
  baseModel: 'Hunyuan Video',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/hunyuan_video_text_to_video-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'e8f8553275406d84ccf22e7a47601650d8f98bdb8aa9ccfdd6506b57a9701aed',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/HunyuanVideo_repackaged/resolve/main/split_files/vae/hunyuan_video_vae_bf16.safetensors',
    filename: 'hunyuan_video_vae_bf16.safetensors',
    modelType: 'vae',
    architecture: 'hunyuan',
    sizeBytes: 492984198,
    sha256: 'e8f8553275406d84ccf22e7a47601650d8f98bdb8aa9ccfdd6506b57a9701aed',
  },
}

const hunyuanVideoVaeBf16Model: HuggingFaceModel = {
  id: -100198,
  name: 'HunyuanVideo VAE BF16',
  type: 'VAE',
  metrics: {
    downloadCount: 77386,
    thumbsUpCount: 243,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/hunyuan_video_text_to_video-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/HunyuanVideo_repackaged',
  description: { zh: '混元视频 HunyuanVideo 的 VAE (bf16)', en: 'VAE for HunyuanVideo (bf16)' },
  version: hunyuanVideoVaeBf16Version,
  versions: [hunyuanVideoVaeBf16Version],
}

const hunyuanvideo15VaeFp16Version: HuggingFaceVersion = {
  id: -10000299,
  name: 'v1.0',
  baseModel: 'Hunyuan Video 1.5',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/Image_capybara_v0_1_image_edit-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'e7c3091949c27e2d55ae6d5df917b99dadfebbf308e5a50d0ade0d16c90297ae',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/HunyuanVideo_1.5_repackaged/resolve/main/split_files/vae/hunyuanvideo15_vae_fp16.safetensors',
    filename: 'hunyuanvideo15_vae_fp16.safetensors',
    modelType: 'vae',
    architecture: 'hunyuan',
    sizeBytes: 2521292758,
    sha256: 'e7c3091949c27e2d55ae6d5df917b99dadfebbf308e5a50d0ade0d16c90297ae',
  },
}

const hunyuanvideo15VaeFp16Model: HuggingFaceModel = {
  id: -100199,
  name: 'Hunyuanvideo15 VAE FP16',
  type: 'VAE',
  metrics: {
    downloadCount: 450910,
    thumbsUpCount: 94,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/Image_capybara_v0_1_image_edit-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/HunyuanVideo_1.5_repackaged',
  description: { zh: '混元视频 1.5 (HunyuanVideo 1.5 / Capybara) 的 VAE', en: 'VAE for HunyuanVideo 1.5 (HunyuanVideo 1.5 / Capybara)' },
  version: hunyuanvideo15VaeFp16Version,
  versions: [hunyuanvideo15VaeFp16Version],
}

const qwenImageLayeredVaeVersion: HuggingFaceVersion = {
  id: -10000300,
  name: 'v1.0',
  baseModel: 'Qwen Image',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_layered-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'c5320595fc61859ccdd0282184208f7b781c983b8ce4c6bc3e7723a807d3d28d',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Qwen-Image-Layered_ComfyUI/resolve/main/split_files/vae/qwen_image_layered_vae.safetensors',
    filename: 'qwen_image_layered_vae.safetensors',
    modelType: 'vae',
    architecture: 'qwen',
    sizeBytes: 253816616,
    sha256: 'c5320595fc61859ccdd0282184208f7b781c983b8ce4c6bc3e7723a807d3d28d',
  },
}

const qwenImageLayeredVaeModel: HuggingFaceModel = {
  id: -100200,
  name: 'Qwen Image Layered VAE',
  type: 'VAE',
  metrics: {
    downloadCount: 29699,
    thumbsUpCount: 63,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_layered-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Qwen-Image-Layered_ComfyUI',
  description: { zh: 'Qwen-Image-Layered 分层 RGBA 分解模型的专属 VAE', en: 'Dedicated VAE for the Qwen-Image-Layered RGBA decomposition model' },
  version: qwenImageLayeredVaeVersion,
  versions: [qwenImageLayeredVaeVersion],
}

const qwenImageVaeVersion: HuggingFaceVersion = {
  id: -10000301,
  name: 'v1.0',
  baseModel: 'Qwen Image',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image-qwen_image_edit_2511_lora_inflation-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'a70580f0213e67967ee9c95f05bb400e8fb08307e017a924bf3441223e023d1f',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI/resolve/main/split_files/vae/qwen_image_vae.safetensors',
    filename: 'qwen_image_vae.safetensors',
    modelType: 'vae',
    architecture: 'qwen',
    sizeBytes: 253806246,
    sha256: 'a70580f0213e67967ee9c95f05bb400e8fb08307e017a924bf3441223e023d1f',
  },
}

const qwenImageVaeModel: HuggingFaceModel = {
  id: -100201,
  name: 'Qwen Image VAE',
  type: 'VAE',
  metrics: {
    downloadCount: 1502351,
    thumbsUpCount: 461,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image-qwen_image_edit_2511_lora_inflation-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI',
  description: { zh: 'Qwen-Image 系列 VAE (Qwen-Image 2.0/Edit/2512 共用)', en: 'VAE for the Qwen-Image family (shared by Qwen-Image 2.0/Edit/2512)' },
  version: qwenImageVaeVersion,
  versions: [qwenImageVaeVersion],
}

const triposplatVaeDecoderFp16Version: HuggingFaceVersion = {
  id: -10000302,
  name: 'v1.0',
  baseModel: 'TripoSplat',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/3d_triposplat_image_to_gaussian_splat-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'ed0d0c3d43b599e326845d0ec70f3cf77be9a55e2d97627ac3b34d2830763cc8',
  },
  file: {
    url: 'https://huggingface.co/VAST-AI/TripoSplat/resolve/main/vae/triposplat_vae_decoder_fp16.safetensors',
    filename: 'triposplat_vae_decoder_fp16.safetensors',
    modelType: 'vae',
    architecture: 'triposplat',
    sizeBytes: 576148442,
    sha256: 'ed0d0c3d43b599e326845d0ec70f3cf77be9a55e2d97627ac3b34d2830763cc8',
  },
}

const triposplatVaeDecoderFp16Model: HuggingFaceModel = {
  id: -100202,
  name: 'Triposplat VAE Decoder FP16',
  type: 'VAE',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 112,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/3d_triposplat_image_to_gaussian_splat-1.webp', type: 'image' }],
  user: { username: 'VAST-AI' },
  sourceUrl: 'https://huggingface.co/VAST-AI/TripoSplat',
  description: { zh: 'TripoSplat 3D 高斯泼溅生成的 VAE 解码器', en: 'VAE decoder for TripoSplat 3D Gaussian splatting' },
  version: triposplatVaeDecoderFp16Version,
  versions: [triposplatVaeDecoderFp16Version],
}

const wan22VaeVersion: HuggingFaceVersion = {
  id: -10000303,
  name: 'v1.0',
  baseModel: 'Wan Video 2.2',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_5B_fun_control-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'e40321bd36b9709991dae2530eb4ac303dd168276980d3e9bc4b6e2b75fed156',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/vae/wan2.2_vae.safetensors',
    filename: 'wan2.2_vae.safetensors',
    modelType: 'vae',
    architecture: 'wan22_5b',
    sizeBytes: 1409400960,
    sha256: 'e40321bd36b9709991dae2530eb4ac303dd168276980d3e9bc4b6e2b75fed156',
  },
}

const wan22VaeModel: HuggingFaceModel = {
  id: -100203,
  name: 'Wan 2.2 VAE',
  type: 'VAE',
  metrics: {
    downloadCount: 5505573,
    thumbsUpCount: 827,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_5B_fun_control-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged',
  description: { zh: 'Wan 2.2 5B 专属 VAE (16×16×4 压缩)', en: 'Dedicated VAE for Wan 2.2 5B (16×16×4 compression)' },
  version: wan22VaeVersion,
  versions: [wan22VaeVersion],
}

const wan21Vae2Version: HuggingFaceVersion = {
  id: -10000304,
  name: 'v1.0',
  baseModel: 'Wan Video 2.1',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_chrono_edit_14B-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '2fc39d31359a4b0a64f55876d8ff7fa8d780956ae2cb13463b0223e15148976b',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/vae/wan_2.1_vae.safetensors',
    filename: 'wan_2.1_vae.safetensors',
    modelType: 'vae',
    architecture: 'wan21',
    sizeBytes: 253815318,
    sha256: '2fc39d31359a4b0a64f55876d8ff7fa8d780956ae2cb13463b0223e15148976b',
  },
}

const wan21Vae2Model: HuggingFaceModel = {
  id: -100204,
  name: 'Wan 2.1 VAE',
  type: 'VAE',
  metrics: {
    downloadCount: 5505573,
    thumbsUpCount: 827,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_chrono_edit_14B-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged',
  description: { zh: 'Wan 2.1 VAE (Wan 2.2 14B 复用同款)', en: 'Wan 2.1 VAE (the same one is reused by Wan 2.2 14B)' },
  version: wan21Vae2Version,
  versions: [wan21Vae2Version],
}

const wanAlpha21VaeAlphaChannelVersion: HuggingFaceVersion = {
  id: -10000305,
  name: 'v1.0',
  baseModel: 'Wan Video 2.1 Alpha',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2.1_alpha_t2v_14B-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '5695e8d8abbc5680fe3eefbf6c1885c989df40d1d3c83c29e87ae5b363f0c0a7',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/resolve/main/split_files/vae/wan_alpha_2.1_vae_alpha_channel.safetensors',
    filename: 'wan_alpha_2.1_vae_alpha_channel.safetensors',
    modelType: 'vae',
    architecture: 'wan21',
    sizeBytes: 253806246,
    sha256: '5695e8d8abbc5680fe3eefbf6c1885c989df40d1d3c83c29e87ae5b363f0c0a7',
  },
}

const wanAlpha21VaeAlphaChannelModel: HuggingFaceModel = {
  id: -100205,
  name: 'Wan Alpha 2.1 VAE Alpha Channel',
  type: 'VAE',
  metrics: {
    downloadCount: 2264284,
    thumbsUpCount: 948,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2.1_alpha_t2v_14B-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged',
  description: { zh: 'Wan 2.1 Alpha 的 Alpha 通道 VAE (透明通道)', en: 'Alpha-channel VAE for Wan 2.1 Alpha (transparency)' },
  version: wanAlpha21VaeAlphaChannelVersion,
  versions: [wanAlpha21VaeAlphaChannelVersion],
}

const wanAlpha21VaeRgbChannelVersion: HuggingFaceVersion = {
  id: -10000306,
  name: 'v1.0',
  baseModel: 'Wan Video 2.1 Alpha',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2.1_alpha_t2v_14B-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'a61795bd0cd2ef02074cda8f4898d5efd34d804b7ac6974d8b2975c5678de371',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/resolve/main/split_files/vae/wan_alpha_2.1_vae_rgb_channel.safetensors',
    filename: 'wan_alpha_2.1_vae_rgb_channel.safetensors',
    modelType: 'vae',
    architecture: 'wan21',
    sizeBytes: 253806246,
    sha256: 'a61795bd0cd2ef02074cda8f4898d5efd34d804b7ac6974d8b2975c5678de371',
  },
}

const wanAlpha21VaeRgbChannelModel: HuggingFaceModel = {
  id: -100206,
  name: 'Wan Alpha 2.1 VAE Rgb Channel',
  type: 'VAE',
  metrics: {
    downloadCount: 2264284,
    thumbsUpCount: 948,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2.1_alpha_t2v_14B-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged',
  description: { zh: 'Wan 2.1 Alpha 的 RGB 通道 VAE', en: 'RGB-channel VAE for Wan 2.1 Alpha' },
  version: wanAlpha21VaeRgbChannelVersion,
  versions: [wanAlpha21VaeRgbChannelVersion],
}

const byt5SmallGlyphxlFp16Version: HuggingFaceVersion = {
  id: -10000307,
  name: 'v1.0',
  baseModel: 'Hunyuan Video',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/Image_capybara_v0_1_image_edit-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '516910bb4c9b225370290e40585d1b0e6c8cd3583690f7eec2f7fb593990fb48',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/HunyuanVideo_1.5_repackaged/resolve/main/split_files/text_encoders/byt5_small_glyphxl_fp16.safetensors',
    filename: 'byt5_small_glyphxl_fp16.safetensors',
    modelType: 'text_encoders',
    architecture: 'hunyuan',
    sizeBytes: 438643184,
    sha256: '516910bb4c9b225370290e40585d1b0e6c8cd3583690f7eec2f7fb593990fb48',
  },
}

const byt5SmallGlyphxlFp16Model: HuggingFaceModel = {
  id: -100207,
  name: 'ByT5 Small Glyphxl FP16',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 450910,
    thumbsUpCount: 94,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/Image_capybara_v0_1_image_edit-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/HunyuanVideo_1.5_repackaged',
  description: { zh: 'ByT5-small 字形/文本渲染编码器, HunyuanVideo 1.5 双 CLIP 之一 (HunyuanImage 2.1 同样使用)', en: 'ByT5-small glyph/text-rendering encoder, one of HunyuanVideo 1.5\'s dual CLIPs (also used by HunyuanImage 2.1)' },
  version: byt5SmallGlyphxlFp16Version,
  versions: [byt5SmallGlyphxlFp16Version],
}

const clipGHidreamVersion: HuggingFaceVersion = {
  id: -10000308,
  name: 'v1.0',
  baseModel: 'HiDream',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/hidream_e1_1-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '3771e70e36450e5199f30bad61a53faae85a2e02606974bcda0a6a573c0519d5',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/HiDream-I1_ComfyUI/resolve/main/split_files/text_encoders/clip_g_hidream.safetensors',
    filename: 'clip_g_hidream.safetensors',
    modelType: 'text_encoders',
    architecture: 'hidream',
    sizeBytes: 1389743104,
    sha256: '3771e70e36450e5199f30bad61a53faae85a2e02606974bcda0a6a573c0519d5',
  },
}

const clipGHidreamModel: HuggingFaceModel = {
  id: -100208,
  name: 'CLIP-G HiDream',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 128982,
    thumbsUpCount: 215,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/hidream_e1_1-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/HiDream-I1_ComfyUI',
  description: { zh: 'CLIP-G 文本编码器, HiDream I1 四编码器之一', en: 'CLIP-G text encoder, one of HiDream I1\'s four encoders' },
  version: clipGHidreamVersion,
  versions: [clipGHidreamVersion],
}

const clipLHidreamVersion: HuggingFaceVersion = {
  id: -10000309,
  name: 'v1.0',
  baseModel: 'HiDream',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/hidream_e1_1-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '706fdb88e22e18177b207837c02f4b86a652abca0302821f2bfa24ac6aea4f71',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/HiDream-I1_ComfyUI/resolve/main/split_files/text_encoders/clip_l_hidream.safetensors',
    filename: 'clip_l_hidream.safetensors',
    modelType: 'text_encoders',
    architecture: 'hidream',
    sizeBytes: 247586528,
    sha256: '706fdb88e22e18177b207837c02f4b86a652abca0302821f2bfa24ac6aea4f71',
  },
}

const clipLHidreamModel: HuggingFaceModel = {
  id: -100209,
  name: 'CLIP-L HiDream',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 128982,
    thumbsUpCount: 215,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/hidream_e1_1-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/HiDream-I1_ComfyUI',
  description: { zh: 'CLIP-L 文本编码器, HiDream I1 四编码器之一', en: 'CLIP-L text encoder, one of HiDream I1\'s four encoders' },
  version: clipLHidreamVersion,
  versions: [clipLHidreamVersion],
}

const ernieImagePromptEnhancerVersion: HuggingFaceVersion = {
  id: -10000310,
  name: 'v1.0',
  baseModel: 'Ernie',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_ernie_image-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'e823e002626858be92e6600609f72fde33c5f21d3c6574721ce9f41bf1c50771',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/ERNIE-Image/resolve/main/text_encoders/ernie-image-prompt-enhancer.safetensors',
    filename: 'ernie-image-prompt-enhancer.safetensors',
    modelType: 'text_encoders',
    architecture: 'ernie',
    sizeBytes: 6877439999,
    sha256: 'e823e002626858be92e6600609f72fde33c5f21d3c6574721ce9f41bf1c50771',
  },
}

const ernieImagePromptEnhancerModel: HuggingFaceModel = {
  id: -100210,
  name: 'Ernie Image Prompt Enhancer',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 190,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_ernie_image-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/ERNIE-Image',
  description: { zh: 'ERNIE-Image 提示词增强文本编码器', en: 'ERNIE-Image prompt-enhancement text encoder' },
  version: ernieImagePromptEnhancerVersion,
  versions: [ernieImagePromptEnhancerVersion],
}

const gemma4E4bItFp8ScaledVersion: HuggingFaceVersion = {
  id: -10000311,
  name: 'v1.0',
  baseModel: 'HiDream-O1',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_hidream_o1-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'bf0b4fa2e41a25684dc9e9b256cd505564f02fed09be3da95ce024e653e2c52b',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/gemma-4/resolve/main/text_encoders/gemma4_e4b_it_fp8_scaled.safetensors',
    filename: 'gemma4_e4b_it_fp8_scaled.safetensors',
    modelType: 'text_encoders',
    architecture: 'hidream',
    sizeBytes: 9057782194,
    sha256: 'bf0b4fa2e41a25684dc9e9b256cd505564f02fed09be3da95ce024e653e2c52b',
  },
}

const gemma4E4bItFp8ScaledModel: HuggingFaceModel = {
  id: -100211,
  name: 'Gemma4 E4B IT FP8',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 4079,
    thumbsUpCount: 50,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_hidream_o1-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/gemma-4',
  description: { zh: 'Gemma-4 E4B 指令文本编码器, HiDream O1 使用', en: 'Gemma-4 E4B instruction text encoder, used by HiDream O1' },
  version: gemma4E4bItFp8ScaledVersion,
  versions: [gemma4E4bItFp8ScaledVersion],
}

const gemma22bItElmBf16Version: HuggingFaceVersion = {
  id: -10000312,
  name: 'v1.0',
  baseModel: 'PixelDiT',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_pixeldit_t2i-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'e7ae59c203c392db4aa4e27783e924ec3225eb563392260cf747e1130ffcdb88',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/PixelDiT/resolve/main/text_encoders/gemma_2_2b_it_elm_bf16.safetensors',
    filename: 'gemma_2_2b_it_elm_bf16.safetensors',
    modelType: 'text_encoders',
    architecture: 'pixeldit',
    sizeBytes: 5232958571,
    sha256: 'e7ae59c203c392db4aa4e27783e924ec3225eb563392260cf747e1130ffcdb88',
  },
}

const gemma22bItElmBf16Model: HuggingFaceModel = {
  id: -100212,
  name: 'Gemma 2 2B IT Elm BF16',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 76527,
    thumbsUpCount: 135,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_pixeldit_t2i-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/PixelDiT',
  description: { zh: 'Gemma-2-2B + ELM 文本编码器, NVIDIA PixelDiT 使用', en: 'Gemma-2-2B + ELM text encoder, used by NVIDIA PixelDiT' },
  version: gemma22bItElmBf16Version,
  versions: [gemma22bItElmBf16Version],
}

const gemma22bItElmFp8ScaledVersion: HuggingFaceVersion = {
  id: -10000313,
  name: 'v1.0',
  baseModel: 'PixelDiT',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/utility_pid_latent_upscale_dit-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '87692b2ab1714028e29910ea645d96db656505ca0805051048d2298b225c02d1',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/PixelDiT/resolve/main/text_encoders/gemma_2_2b_it_elm_fp8_scaled.safetensors',
    filename: 'gemma_2_2b_it_elm_fp8_scaled.safetensors',
    modelType: 'text_encoders',
    architecture: 'pixeldit',
    sizeBytes: 2618902308,
    sha256: '87692b2ab1714028e29910ea645d96db656505ca0805051048d2298b225c02d1',
  },
}

const gemma22bItElmFp8ScaledModel: HuggingFaceModel = {
  id: -100213,
  name: 'Gemma 2 2B IT Elm FP8',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 76527,
    thumbsUpCount: 135,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/utility_pid_latent_upscale_dit-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/PixelDiT',
  description: { zh: 'Gemma-2-2B + ELM FP8 文本编码器, NVIDIA PixelDiT 使用', en: 'Gemma-2-2B + ELM FP8 text encoder, used by NVIDIA PixelDiT' },
  version: gemma22bItElmFp8ScaledVersion,
  versions: [gemma22bItElmFp8ScaledVersion],
}

const gemma312BItVersion: HuggingFaceVersion = {
  id: -10000314,
  name: 'v1.0',
  baseModel: 'LTXV2',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_ltx2_3_lora_googly_eyes-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '56eaa964a0d9325d2dc9ecaf7759bfaf0fac78ae36c789bed6e03e275a3729ec',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/ltx-2/resolve/main/split_files/text_encoders/gemma_3_12B_it.safetensors',
    filename: 'gemma_3_12B_it.safetensors',
    modelType: 'text_encoders',
    architecture: 'ltxv',
    sizeBytes: 24379468890,
    sha256: '56eaa964a0d9325d2dc9ecaf7759bfaf0fac78ae36c789bed6e03e275a3729ec',
  },
}

const gemma312BItModel: HuggingFaceModel = {
  id: -100214,
  name: 'Gemma 3 12B IT',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 142,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_ltx2_3_lora_googly_eyes-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/ltx-2',
  description: { zh: 'Gemma-3-12B 指令文本编码器, LTX-2 19B 使用 (LTX-2.3 共用)', en: 'Gemma-3-12B instruction text encoder for LTX-2 19B (shared with LTX-2.3)' },
  version: gemma312BItVersion,
  versions: [gemma312BItVersion],
}

const gemma312BItFp4MixedVersion: HuggingFaceVersion = {
  id: -10000315,
  name: 'v1.0',
  baseModel: 'LTXV2',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_image_speech_to_video-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'aaca463d11e6d8d2a4bdb0d6299214c15ef78a3f73e0ef8113d5a9d0219b3f6d',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/ltx-2/resolve/main/split_files/text_encoders/gemma_3_12B_it_fp4_mixed.safetensors',
    filename: 'gemma_3_12B_it_fp4_mixed.safetensors',
    modelType: 'text_encoders',
    architecture: 'ltxv',
    sizeBytes: 9447702218,
    sha256: 'aaca463d11e6d8d2a4bdb0d6299214c15ef78a3f73e0ef8113d5a9d0219b3f6d',
  },
}

const gemma312BItFp4MixedModel: HuggingFaceModel = {
  id: -100215,
  name: 'Gemma 3 12B IT FP4 Mixed',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 142,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_image_speech_to_video-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/ltx-2',
  description: { zh: 'Gemma-3-12B FP4 指令文本编码器, LTX-2 19B 使用 (LTX-2.3 共用)', en: 'Gemma-3-12B FP4 instruction text encoder for LTX-2 19B (shared with LTX-2.3)' },
  version: gemma312BItFp4MixedVersion,
  versions: [gemma312BItFp4MixedVersion],
}

const gemma312BItFp8ScaledVersion: HuggingFaceVersion = {
  id: -10000316,
  name: 'v1.0',
  baseModel: 'LTXV2',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx_2_audio_to_video-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '60216ce97c01c3a8753c2dfd0a89fc76e16fbe446d1a32ef8f1b528ac8bae466',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/ltx-2/resolve/main/split_files/text_encoders/gemma_3_12B_it_fp8_scaled.safetensors',
    filename: 'gemma_3_12B_it_fp8_scaled.safetensors',
    modelType: 'text_encoders',
    architecture: 'ltxv',
    sizeBytes: 13205434827,
    sha256: '60216ce97c01c3a8753c2dfd0a89fc76e16fbe446d1a32ef8f1b528ac8bae466',
  },
}

const gemma312BItFp8ScaledModel: HuggingFaceModel = {
  id: -100216,
  name: 'Gemma 3 12B IT FP8',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 142,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx_2_audio_to_video-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/ltx-2',
  description: { zh: 'Gemma-3-12B FP8 指令文本编码器, LTX-2 19B 使用 (LTX-2.3 共用)', en: 'Gemma-3-12B FP8 instruction text encoder for LTX-2 19B (shared with LTX-2.3)' },
  version: gemma312BItFp8ScaledVersion,
  versions: [gemma312BItFp8ScaledVersion],
}

const gemma34bItBf16Version: HuggingFaceVersion = {
  id: -10000317,
  name: 'v1.0',
  baseModel: 'NewBie-Image',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_newbieimage_exp0_1-t2i-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '9ca0ed0c8b0093357c044fc528f439d369fb1029200dcd8011328771e8af8d6e',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/NewBie-image-Exp0.1_repackaged/resolve/main/split_files/text_encoders/gemma_3_4b_it_bf16.safetensors',
    filename: 'gemma_3_4b_it_bf16.safetensors',
    modelType: 'text_encoders',
    architecture: 'newbie',
    sizeBytes: 7765267250,
    sha256: '9ca0ed0c8b0093357c044fc528f439d369fb1029200dcd8011328771e8af8d6e',
  },
}

const gemma34bItBf16Model: HuggingFaceModel = {
  id: -100217,
  name: 'Gemma 3 4B IT BF16',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 29840,
    thumbsUpCount: 16,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_newbieimage_exp0_1-t2i-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/NewBie-image-Exp0.1_repackaged',
  description: { zh: 'Gemma-3-4B 文本编码器, NewBie-Image Exp0.1 (Lumina-Image 2.0 系) 使用', en: 'Gemma-3-4B text encoder, used by NewBie-Image Exp0.1 (Lumina-Image 2.0 family)' },
  version: gemma34bItBf16Version,
  versions: [gemma34bItBf16Version],
}

const gptOss20bNvfp4Version: HuggingFaceVersion = {
  id: -10000318,
  name: 'v1.0',
  baseModel: 'Lens',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_lens_t2i-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '103d7759c720627e5ffdcb0d885595695085dad4201fa6a522a84d4b86335ca0',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Lens/resolve/main/text_encoders/gpt_oss_20b_nvfp4.safetensors',
    filename: 'gpt_oss_20b_nvfp4.safetensors',
    modelType: 'text_encoders',
    architecture: 'lens',
    sizeBytes: 13236981318,
    sha256: '103d7759c720627e5ffdcb0d885595695085dad4201fa6a522a84d4b86335ca0',
  },
}

const gptOss20bNvfp4Model: HuggingFaceModel = {
  id: -100218,
  name: 'GPT OSS 20B NVFP4',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 21695,
    thumbsUpCount: 54,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_lens_t2i-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Lens',
  description: { zh: 'GPT-OSS-20B NVFP4 文本编码器, Microsoft Lens 使用', en: 'GPT-OSS-20B NVFP4 text encoder, used by Microsoft Lens' },
  version: gptOss20bNvfp4Version,
  versions: [gptOss20bNvfp4Version],
}

const jinaClipV2Bf16Version: HuggingFaceVersion = {
  id: -10000319,
  name: 'v1.0',
  baseModel: 'NewBie-Image',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_newbieimage_exp0_1-t2i-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '149c302aecd9cda9985f16f1330611925f1f7875dcdbe57df296f210e6ab0d73',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/NewBie-image-Exp0.1_repackaged/resolve/main/split_files/text_encoders/jina_clip_v2_bf16.safetensors',
    filename: 'jina_clip_v2_bf16.safetensors',
    modelType: 'text_encoders',
    architecture: 'newbie',
    sizeBytes: 1121730691,
    sha256: '149c302aecd9cda9985f16f1330611925f1f7875dcdbe57df296f210e6ab0d73',
  },
}

const jinaClipV2Bf16Model: HuggingFaceModel = {
  id: -100219,
  name: 'Jina CLIP V2 BF16',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 29840,
    thumbsUpCount: 16,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_newbieimage_exp0_1-t2i-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/NewBie-image-Exp0.1_repackaged',
  description: { zh: 'Jina-CLIP-v2 编码器, NewBie-Image Exp0.1 双编码器之一', en: 'Jina-CLIP-v2 encoder, one of NewBie-Image Exp0.1\'s dual encoders' },
  version: jinaClipV2Bf16Version,
  versions: [jinaClipV2Bf16Version],
}

const llama318bInstructFp8ScaledVersion: HuggingFaceVersion = {
  id: -10000320,
  name: 'v1.0',
  baseModel: 'HiDream',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/hidream_e1_1-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '9f86897bbeb933ef4fd06297740edb8dd962c94efcd92b373a11460c33765ea6',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/HiDream-I1_ComfyUI/resolve/main/split_files/text_encoders/llama_3.1_8b_instruct_fp8_scaled.safetensors',
    filename: 'llama_3.1_8b_instruct_fp8_scaled.safetensors',
    modelType: 'text_encoders',
    architecture: 'hidream',
    sizeBytes: 9081258056,
    sha256: '9f86897bbeb933ef4fd06297740edb8dd962c94efcd92b373a11460c33765ea6',
  },
}

const llama318bInstructFp8ScaledModel: HuggingFaceModel = {
  id: -100220,
  name: 'Llama 3.1 8B Instruct FP8',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 128982,
    thumbsUpCount: 215,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/hidream_e1_1-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/HiDream-I1_ComfyUI',
  description: { zh: 'Llama-3.1-8B 指令文本编码器, HiDream I1 四编码器之一', en: 'Llama-3.1-8B instruction text encoder, one of HiDream I1\'s four encoders' },
  version: llama318bInstructFp8ScaledVersion,
  versions: [llama318bInstructFp8ScaledVersion],
}

const llavaLlama3Fp8ScaledVersion: HuggingFaceVersion = {
  id: -10000321,
  name: 'v1.0',
  baseModel: 'Hunyuan Video',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/hunyuan_video_text_to_video-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '2f0c3ad255c282cead3f078753af37d19099cafcfc8265bbbd511f133e7af250',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/HunyuanVideo_repackaged/resolve/main/split_files/text_encoders/llava_llama3_fp8_scaled.safetensors',
    filename: 'llava_llama3_fp8_scaled.safetensors',
    modelType: 'text_encoders',
    architecture: 'hunyuan',
    sizeBytes: 9091392483,
    sha256: '2f0c3ad255c282cead3f078753af37d19099cafcfc8265bbbd511f133e7af250',
  },
}

const llavaLlama3Fp8ScaledModel: HuggingFaceModel = {
  id: -100221,
  name: 'LLaVA Llama3 FP8',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 77386,
    thumbsUpCount: 243,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/hunyuan_video_text_to_video-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/HunyuanVideo_repackaged',
  description: { zh: 'LLaVA-Llama3 多模态文本编码器, HunyuanVideo 2.0 双 CLIP 之一', en: 'LLaVA-Llama3 multimodal text encoder, one of HunyuanVideo 2.0\'s dual CLIPs' },
  version: llavaLlama3Fp8ScaledVersion,
  versions: [llavaLlama3Fp8ScaledVersion],
}

const ltx219bEmbeddingsConnectorDistillBf16Version: HuggingFaceVersion = {
  id: -10000322,
  name: 'v1.0',
  baseModel: 'LTXV2',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx_2_audio_to_video-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '8990ec3fe88396ca33ac1795c89b1771d88190e51e24084b21f54b25399acbed',
  },
  file: {
    url: 'https://huggingface.co/Kijai/LTXV2_comfy/resolve/main/text_encoders/ltx-2-19b-embeddings_connector_distill_bf16.safetensors',
    filename: 'ltx-2-19b-embeddings_connector_distill_bf16.safetensors',
    modelType: 'text_encoders',
    architecture: 'ltxv',
    sizeBytes: 2862983784,
    sha256: '8990ec3fe88396ca33ac1795c89b1771d88190e51e24084b21f54b25399acbed',
  },
}

const ltx219bEmbeddingsConnectorDistillBf16Model: HuggingFaceModel = {
  id: -100222,
  name: 'LTX-2 19B Embeddings Connector Distill BF16',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 18614,
    thumbsUpCount: 464,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx_2_audio_to_video-1.webp', type: 'image' }],
  user: { username: 'Kijai' },
  sourceUrl: 'https://huggingface.co/Kijai/LTXV2_comfy',
  description: { zh: 'LTX-2 19B 蒸馏版 embeddings 连接器 (Gemma-3 嵌入转 LTX 格式)', en: 'LTX-2 19B distilled embeddings connector (converts Gemma-3 embeddings to LTX format)' },
  version: ltx219bEmbeddingsConnectorDistillBf16Version,
  versions: [ltx219bEmbeddingsConnectorDistillBf16Version],
}

const ltx23TextProjectionBf16Version: HuggingFaceVersion = {
  id: -10000323,
  name: 'v1.0',
  baseModel: 'LTXV 2.3',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_ltx2_3_obscura_remova_lora_remove_object_from_video-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '911d59bb4cb7708179c9a0045ea0fe41212ecfb77aed3a02702b7c0a8274911f',
  },
  file: {
    url: 'https://huggingface.co/Kijai/LTX2.3_comfy/resolve/main/text_encoders/ltx-2.3_text_projection_bf16.safetensors',
    filename: 'ltx-2.3_text_projection_bf16.safetensors',
    modelType: 'text_encoders',
    architecture: 'ltxv',
    sizeBytes: 2312149072,
    sha256: '911d59bb4cb7708179c9a0045ea0fe41212ecfb77aed3a02702b7c0a8274911f',
  },
}

const ltx23TextProjectionBf16Model: HuggingFaceModel = {
  id: -100223,
  name: 'LTX-2.3 Text Projection BF16',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 1059470,
    thumbsUpCount: 573,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template_ltx2_3_obscura_remova_lora_remove_object_from_video-1.webp', type: 'image' }],
  user: { username: 'Kijai' },
  sourceUrl: 'https://huggingface.co/Kijai/LTX2.3_comfy',
  description: { zh: 'LTX-2.3 文本投影模块 (Gemma-3 嵌入转 LTX 2.3 格式)', en: 'LTX-2.3 text projection module (converts Gemma-3 embeddings to LTX 2.3 format)' },
  version: ltx23TextProjectionBf16Version,
  versions: [ltx23TextProjectionBf16Version],
}

const ministral33bVersion: HuggingFaceVersion = {
  id: -10000324,
  name: 'v1.0',
  baseModel: 'Ernie',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_ernie_image-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '49a750a128863854eac7d85e1a277a7b44bf6ec3646405b84686dfeeca3708ca',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/ERNIE-Image/resolve/main/text_encoders/ministral-3-3b.safetensors',
    filename: 'ministral-3-3b.safetensors',
    modelType: 'text_encoders',
    architecture: 'ernie',
    sizeBytes: 7717637511,
    sha256: '49a750a128863854eac7d85e1a277a7b44bf6ec3646405b84686dfeeca3708ca',
  },
}

const ministral33bModel: HuggingFaceModel = {
  id: -100224,
  name: 'Ministral 3 3B',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 190,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_ernie_image-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/ERNIE-Image',
  description: { zh: 'Ministral-3-3B 文本编码器, ERNIE-Image 提示理解使用', en: 'Ministral-3-3B text encoder, used by ERNIE-Image for prompt understanding' },
  version: ministral33bVersion,
  versions: [ministral33bVersion],
}

const mistral3SmallFlux2Bf16Version: HuggingFaceVersion = {
  id: -10000325,
  name: 'v1.0',
  baseModel: 'Flux.2 Dev',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '7d79902f60b1aeb3a6de2cfad02f4367b5e300a1387de3d03ac717cfa3df117c',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/flux2-dev/resolve/main/split_files/text_encoders/mistral_3_small_flux2_bf16.safetensors',
    filename: 'mistral_3_small_flux2_bf16.safetensors',
    modelType: 'text_encoders',
    architecture: 'flux2_dev',
    sizeBytes: 35584897447,
    sha256: '7d79902f60b1aeb3a6de2cfad02f4367b5e300a1387de3d03ac717cfa3df117c',
  },
}

const mistral3SmallFlux2Bf16Model: HuggingFaceModel = {
  id: -100225,
  name: 'Mistral 3 Small Flux.2 BF16',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 1505066,
    thumbsUpCount: 285,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/flux2-dev',
  description: { zh: 'Mistral-3-Small 文本编码器, Flux.2 Dev 使用', en: 'Mistral-3-Small text encoder, used by Flux.2 Dev' },
  version: mistral3SmallFlux2Bf16Version,
  versions: [mistral3SmallFlux2Bf16Version],
}

const mistral3SmallFlux2Fp8Version: HuggingFaceVersion = {
  id: -10000326,
  name: 'v1.0',
  baseModel: 'Flux.2 Dev',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2_fp8-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'e3467b7d912a234fb929cdf215dc08efdb011810b44bc21081c4234cc75b370e',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/flux2-dev/resolve/main/split_files/text_encoders/mistral_3_small_flux2_fp8.safetensors',
    filename: 'mistral_3_small_flux2_fp8.safetensors',
    modelType: 'text_encoders',
    architecture: 'flux2_dev',
    sizeBytes: 18034640095,
    sha256: 'e3467b7d912a234fb929cdf215dc08efdb011810b44bc21081c4234cc75b370e',
  },
}

const mistral3SmallFlux2Fp8Model: HuggingFaceModel = {
  id: -100226,
  name: 'Mistral 3 Small Flux.2 FP8',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 1505066,
    thumbsUpCount: 285,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2_fp8-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/flux2-dev',
  description: { zh: 'Mistral-3-Small FP8 文本编码器, Flux.2 Dev 使用', en: 'Mistral-3-Small FP8 text encoder, used by Flux.2 Dev' },
  version: mistral3SmallFlux2Fp8Version,
  versions: [mistral3SmallFlux2Fp8Version],
}

const ovis25Version: HuggingFaceVersion = {
  id: -10000327,
  name: 'v1.0',
  baseModel: 'Ovis',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_ovis_text_to_image-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'f453ee5e7a25cb23cf2adf7aae3e5b405f22097cb67f2cfcca029688cb3f740d',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Ovis-Image/resolve/main/split_files/text_encoders/ovis_2.5.safetensors',
    filename: 'ovis_2.5.safetensors',
    modelType: 'text_encoders',
    architecture: 'ovis',
    sizeBytes: 5140950080,
    sha256: 'f453ee5e7a25cb23cf2adf7aae3e5b405f22097cb67f2cfcca029688cb3f740d',
  },
}

const ovis25Model: HuggingFaceModel = {
  id: -100227,
  name: 'Ovis 2.5',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 7013,
    thumbsUpCount: 32,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_ovis_text_to_image-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Ovis-Image',
  description: { zh: 'Ovis 2.5 多模态文本编码器, Ovis-Image 使用', en: 'Ovis 2.5 multimodal text encoder, used by Ovis-Image' },
  version: ovis25Version,
  versions: [ovis25Version],
}

const qwen352bBf16Version: HuggingFaceVersion = {
  id: -10000328,
  name: 'v1.0',
  baseModel: 'Qwen 3.5',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/audio_stable_audio_3_medium-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'aa33250c4fc64891ddfaba3a314fd9542ea371843c387178b425fbcc5ed680b1',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Qwen3.5/resolve/main/text_encoders/qwen3.5_2b_bf16.safetensors',
    filename: 'qwen3.5_2b_bf16.safetensors',
    modelType: 'text_encoders',
    architecture: 'qwen35',
    sizeBytes: 4548221488,
    sha256: 'aa33250c4fc64891ddfaba3a314fd9542ea371843c387178b425fbcc5ed680b1',
  },
}

const qwen352bBf16Model: HuggingFaceModel = {
  id: -100228,
  name: 'Qwen3.5 2B BF16',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 62320,
    thumbsUpCount: 33,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/audio_stable_audio_3_medium-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Qwen3.5',
  description: { zh: 'Qwen3.5-2B LLM 文本模型 (图像描述/提示词反推等 LLM 用途)', en: 'Qwen3.5-2B LLM text model (image captioning, prompt interrogation and other LLM uses)' },
  version: qwen352bBf16Version,
  versions: [qwen352bBf16Version],
}

const qwen354bBf16Version: HuggingFaceVersion = {
  id: -10000329,
  name: 'v1.0',
  baseModel: 'Qwen 3.5',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/llm_qwen3_5_text_gen-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '9fb3ae42003750fe2d16350259a3ec07761d6d13a8e2b244a6e22fa9d8050841',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Qwen3.5/resolve/main/text_encoders/qwen3.5_4b_bf16.safetensors',
    filename: 'qwen3.5_4b_bf16.safetensors',
    modelType: 'text_encoders',
    architecture: 'qwen35',
    sizeBytes: 9319828320,
    sha256: '9fb3ae42003750fe2d16350259a3ec07761d6d13a8e2b244a6e22fa9d8050841',
  },
}

const qwen354bBf16Model: HuggingFaceModel = {
  id: -100229,
  name: 'Qwen3.5 4B BF16',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 62320,
    thumbsUpCount: 33,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/llm_qwen3_5_text_gen-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Qwen3.5',
  description: { zh: 'Qwen3.5-4B LLM 文本模型 (图像描述/提示词反推等 LLM 用途)', en: 'Qwen3.5-4B LLM text model (image captioning, prompt interrogation and other LLM uses)' },
  version: qwen354bBf16Version,
  versions: [qwen354bBf16Version],
}

const qwen06bAce15Version: HuggingFaceVersion = {
  id: -10000330,
  name: 'v1.0',
  baseModel: 'ACE Audio',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/audio_ace_step1_5_xl_base-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'fd4590c82153b8ddb67e15a2e7aaa8afa8b83a858c8a9b82a4831063156aa7a7',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/ace_step_1.5_ComfyUI_files/resolve/main/split_files/text_encoders/qwen_0.6b_ace15.safetensors',
    filename: 'qwen_0.6b_ace15.safetensors',
    modelType: 'text_encoders',
    architecture: 'acestep',
    sizeBytes: 1191588248,
    sha256: 'fd4590c82153b8ddb67e15a2e7aaa8afa8b83a858c8a9b82a4831063156aa7a7',
  },
}

const qwen06bAce15Model: HuggingFaceModel = {
  id: -100230,
  name: 'Qwen 0.6B Ace15',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 300985,
    thumbsUpCount: 158,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/audio_ace_step1_5_xl_base-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/ace_step_1.5_ComfyUI_files',
  description: { zh: 'Qwen-0.6B 文本编码器, AceStep 1.5 音频模型使用', en: 'Qwen-0.6B text encoder, used by the ACE-Step 1.5 audio model' },
  version: qwen06bAce15Version,
  versions: [qwen06bAce15Version],
}

const qwen17bAce15Version: HuggingFaceVersion = {
  id: -10000331,
  name: 'v1.0',
  baseModel: 'ACE Audio',
  images: [],
  trainedWords: [],
  hashes: {
    SHA256: 'ed63e9247d1f55f3ace04fa11e95b085fc82d459c82c5626f0b2e37b91ebd710',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/ace_step_1.5_ComfyUI_files/resolve/main/split_files/text_encoders/qwen_1.7b_ace15.safetensors',
    filename: 'qwen_1.7b_ace15.safetensors',
    modelType: 'text_encoders',
    architecture: 'acestep',
    sizeBytes: 3708523360,
    sha256: 'ed63e9247d1f55f3ace04fa11e95b085fc82d459c82c5626f0b2e37b91ebd710',
  },
}

const qwen17bAce15Model: HuggingFaceModel = {
  id: -100231,
  name: 'Qwen 1.7B Ace15',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 300985,
    thumbsUpCount: 158,
  },
  images: [],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/ace_step_1.5_ComfyUI_files',
  description: { zh: 'Qwen-1.7B 文本编码器, AceStep 1.5 音频模型使用', en: 'Qwen-1.7B text encoder, used by the ACE-Step 1.5 audio model' },
  version: qwen17bAce15Version,
  versions: [qwen17bAce15Version],
}

const qwen25Vl7bVersion: HuggingFaceVersion = {
  id: -10000332,
  name: 'v1.0',
  baseModel: 'Hunyuan Image 2.1',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/Image_capybara_v0_1_image_edit-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'cfafd739459bc86257397259f612a9aee88e5b98e85b5c0d0d1717e898b3463a',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/HunyuanImage_2.1_ComfyUI/resolve/main/split_files/text_encoders/qwen_2.5_vl_7b.safetensors',
    filename: 'qwen_2.5_vl_7b.safetensors',
    modelType: 'text_encoders',
    architecture: 'hunyuanimage',
    sizeBytes: 16584415576,
    sha256: 'cfafd739459bc86257397259f612a9aee88e5b98e85b5c0d0d1717e898b3463a',
  },
}

const qwen25Vl7bModel: HuggingFaceModel = {
  id: -100232,
  name: 'Qwen 2.5 VL 7B',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 19769,
    thumbsUpCount: 25,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/Image_capybara_v0_1_image_edit-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/HunyuanImage_2.1_ComfyUI',
  description: { zh: 'Qwen2.5-VL-7B 多模态文本编码器, HunyuanImage 2.1 使用 (Qwen-Image / HunyuanVideo 1.5 共用)', en: 'Qwen2.5-VL-7B multimodal text encoder for HunyuanImage 2.1 (shared with Qwen-Image / HunyuanVideo 1.5)' },
  version: qwen25Vl7bVersion,
  versions: [qwen25Vl7bVersion],
}

const qwen25Vl7bFp8ScaledVersion: HuggingFaceVersion = {
  id: -10000333,
  name: 'v1.0',
  baseModel: 'Qwen',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image-qwen_image_edit_2511_lora_inflation-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'cb5636d852a0ea6a9075ab1bef496c0db7aef13c02350571e388aea959c5c0b4',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI/resolve/main/split_files/text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors',
    filename: 'qwen_2.5_vl_7b_fp8_scaled.safetensors',
    modelType: 'text_encoders',
    architecture: 'qwen',
    sizeBytes: 9384670680,
    sha256: 'cb5636d852a0ea6a9075ab1bef496c0db7aef13c02350571e388aea959c5c0b4',
  },
}

const qwen25Vl7bFp8ScaledModel: HuggingFaceModel = {
  id: -100233,
  name: 'Qwen 2.5 VL 7B FP8',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 1502351,
    thumbsUpCount: 461,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image-qwen_image_edit_2511_lora_inflation-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI',
  description: { zh: 'Qwen2.5-VL-7B FP8 多模态文本编码器, Qwen-Image 使用 (HunyuanVideo 1.5 / HunyuanImage 2.1 共用)', en: 'Qwen2.5-VL-7B FP8 multimodal text encoder for Qwen-Image (shared with HunyuanVideo 1.5 / HunyuanImage 2.1)' },
  version: qwen25Vl7bFp8ScaledVersion,
  versions: [qwen25Vl7bFp8ScaledVersion],
}

const qwen25VlFp16Version: HuggingFaceVersion = {
  id: -10000334,
  name: 'v1.0',
  baseModel: 'OmniGen 2',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_omnigen2_image_edit-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'ba05dd266ad6a6aa90f7b2936e4e775d801fb233540585b43933647f8bc4fbc3',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Omnigen2_ComfyUI_repackaged/resolve/main/split_files/text_encoders/qwen_2.5_vl_fp16.safetensors',
    filename: 'qwen_2.5_vl_fp16.safetensors',
    modelType: 'text_encoders',
    architecture: 'omnigen2',
    sizeBytes: 7509337224,
    sha256: 'ba05dd266ad6a6aa90f7b2936e4e775d801fb233540585b43933647f8bc4fbc3',
  },
}

const qwen25VlFp16Model: HuggingFaceModel = {
  id: -100234,
  name: 'Qwen 2.5 VL FP16',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 22989,
    thumbsUpCount: 30,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_omnigen2_image_edit-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Omnigen2_ComfyUI_repackaged',
  description: { zh: 'Qwen2.5-VL 文本编码器, OmniGen2 使用', en: 'Qwen2.5-VL text encoder, used by OmniGen2' },
  version: qwen25VlFp16Version,
  versions: [qwen25VlFp16Version],
}

const qwen306bBaseVersion: HuggingFaceVersion = {
  id: -10000335,
  name: 'v1.0',
  baseModel: 'Anima',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_anima_base_v1-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'cd2a512003e2f9f3cd3c32a9c3573f820bb28c940f73c57b1ddaa983d9223eba',
  },
  file: {
    url: 'https://huggingface.co/circlestone-labs/Anima/resolve/main/split_files/text_encoders/qwen_3_06b_base.safetensors',
    filename: 'qwen_3_06b_base.safetensors',
    modelType: 'text_encoders',
    architecture: 'anima',
    sizeBytes: 1192135096,
    sha256: 'cd2a512003e2f9f3cd3c32a9c3573f820bb28c940f73c57b1ddaa983d9223eba',
  },
}

const qwen306bBaseModel: HuggingFaceModel = {
  id: -100235,
  name: 'Qwen 3 06B Base',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 826747,
    thumbsUpCount: 2020,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_anima_base_v1-1.webp', type: 'image' }],
  user: { username: 'circlestone-labs' },
  sourceUrl: 'https://huggingface.co/circlestone-labs/Anima',
  description: { zh: 'Qwen3-0.6B 文本编码器, Anima 使用', en: 'Qwen3-0.6B text encoder, used by Anima' },
  version: qwen306bBaseVersion,
  versions: [qwen306bBaseVersion],
}

const qwen34bVersion: HuggingFaceVersion = {
  id: -10000336,
  name: 'v1.0',
  baseModel: 'ZImageTurbo',
  images: [],
  trainedWords: [],
  hashes: {
    SHA256: '6c671498573ac2f7a5501502ccce8d2b08ea6ca2f661c458e708f36b36edfc5a',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/z_image_turbo/resolve/main/split_files/text_encoders/qwen_3_4b.safetensors',
    filename: 'qwen_3_4b.safetensors',
    modelType: 'text_encoders',
    architecture: 'zimage',
    sizeBytes: 8044982048,
    sha256: '6c671498573ac2f7a5501502ccce8d2b08ea6ca2f661c458e708f36b36edfc5a',
  },
}

const qwen34bModel: HuggingFaceModel = {
  id: -100236,
  name: 'Qwen 3 4B',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 5204347,
    thumbsUpCount: 801,
  },
  images: [],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/z_image_turbo',
  description: { zh: 'Qwen3-4B 文本编码器, Z-Image Turbo 使用 (Flux.2 Klein 4B 共用同一 Qwen3-4B)', en: 'Qwen3-4B text encoder, used by Z-Image Turbo (Flux.2 Klein 4B shares the same Qwen3-4B)' },
  version: qwen34bVersion,
  versions: [qwen34bVersion],
}

const qwen38bVersion: HuggingFaceVersion = {
  id: -10000337,
  name: 'v1.0',
  baseModel: 'Flux.2 Klein 9B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates_doc_workbox_klein_9b_image_extend-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'f0ff9239d56269ca1d05e5f86da6a79fac111af464955681f11c7ab0ec5ef6c1',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/vae-text-encorder-for-flux-klein-9b/resolve/main/split_files/text_encoders/qwen_3_8b.safetensors',
    filename: 'qwen_3_8b.safetensors',
    modelType: 'text_encoders',
    architecture: 'flux2_klein9b',
    sizeBytes: 16381517176,
    sha256: 'f0ff9239d56269ca1d05e5f86da6a79fac111af464955681f11c7ab0ec5ef6c1',
  },
}

const qwen38bModel: HuggingFaceModel = {
  id: -100237,
  name: 'Qwen 3 8B',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 178,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates_doc_workbox_klein_9b_image_extend-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/vae-text-encorder-for-flux-klein-9b',
  description: { zh: 'Qwen3-8B 文本编码器, Flux.2 Klein 9B 使用', en: 'Qwen3-8B text encoder, used by Flux.2 Klein 9B' },
  version: qwen38bVersion,
  versions: [qwen38bVersion],
}

const qwen38bFp8mixedVersion: HuggingFaceVersion = {
  id: -10000338,
  name: 'v1.0',
  baseModel: 'Flux.2 Klein 9B',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2_klein_9b_kv_image_edit-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'abad16806e0cbabc54e0325d6565847443fe396d5f0be38bb3cd3fe75a1201d6',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/flux2-klein-9B/resolve/main/split_files/text_encoders/qwen_3_8b_fp8mixed.safetensors',
    filename: 'qwen_3_8b_fp8mixed.safetensors',
    modelType: 'text_encoders',
    architecture: 'flux2_klein9b',
    sizeBytes: 8664848742,
    sha256: 'abad16806e0cbabc54e0325d6565847443fe396d5f0be38bb3cd3fe75a1201d6',
  },
}

const qwen38bFp8mixedModel: HuggingFaceModel = {
  id: -100238,
  name: 'Qwen 3 8B FP8 Mixed',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 178,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2_klein_9b_kv_image_edit-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/flux2-klein-9B',
  description: { zh: 'Qwen3-8B FP8 文本编码器, Flux.2 Klein 9B 使用', en: 'Qwen3-8B FP8 text encoder, used by Flux.2 Klein 9B' },
  version: qwen38bFp8mixedVersion,
  versions: [qwen38bFp8mixedVersion],
}

const qwen4bAce15Version: HuggingFaceVersion = {
  id: -10000339,
  name: 'v1.0',
  baseModel: 'ACE Audio',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/audio_ace_step1_5_xl_base-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'ffe5ffb855086c2ab55e467e9859fb01894781020a0376484dd19de166b79873',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/ace_step_1.5_ComfyUI_files/resolve/main/split_files/text_encoders/qwen_4b_ace15.safetensors',
    filename: 'qwen_4b_ace15.safetensors',
    modelType: 'text_encoders',
    architecture: 'acestep',
    sizeBytes: 8379154232,
    sha256: 'ffe5ffb855086c2ab55e467e9859fb01894781020a0376484dd19de166b79873',
  },
}

const qwen4bAce15Model: HuggingFaceModel = {
  id: -100239,
  name: 'Qwen 4B Ace15',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 300985,
    thumbsUpCount: 158,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/audio_ace_step1_5_xl_base-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/ace_step_1.5_ComfyUI_files',
  description: { zh: 'Qwen-4B 文本编码器, AceStep 1.5 音频模型使用', en: 'Qwen-4B text encoder, used by the ACE-Step 1.5 audio model' },
  version: qwen4bAce15Version,
  versions: [qwen4bAce15Version],
}

const t5BaseVersion: HuggingFaceVersion = {
  id: -10000340,
  name: 'v1.0',
  baseModel: 'T5',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/audio_stable_audio_example-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: 'a90903540cc02cbeb7ff9f823f1a80eb778c7e22426a0e620b01c77a5ec8f5b4',
  },
  file: {
    url: 'https://huggingface.co/ComfyUI-Wiki/t5-base/resolve/main/t5-base.safetensors',
    filename: 't5-base.safetensors',
    modelType: 'text_encoders',
    architecture: 't5',
    sizeBytes: 891646390,
    sha256: 'a90903540cc02cbeb7ff9f823f1a80eb778c7e22426a0e620b01c77a5ec8f5b4',
  },
}

const t5BaseModel: HuggingFaceModel = {
  id: -100240,
  name: 'T5 Base',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 1,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/audio_stable_audio_example-1.webp', type: 'image' }],
  user: { username: 'ComfyUI-Wiki' },
  sourceUrl: 'https://huggingface.co/ComfyUI-Wiki/t5-base',
  description: { zh: 'T5-Base 通用文本编码器, Stable Audio Open 1.0 等音频工作流使用', en: 'T5-Base general text encoder, used by Stable Audio Open 1.0 and other audio workflows' },
  version: t5BaseVersion,
  versions: [t5BaseVersion],
}

const t5gemmaBBUl2Version: HuggingFaceVersion = {
  id: -10000341,
  name: 'v1.0',
  baseModel: 'Stable Audio 3',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/audio_stable_audio_3_medium-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '1e1eba25be8872edb0d3c6335c6658fd6388e7b14b60da6e454e404cfcd8150e',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/stable-audio-3/resolve/main/text_encoders/t5gemma_b_b_ul2.safetensors',
    filename: 't5gemma_b_b_ul2.safetensors',
    modelType: 'text_encoders',
    architecture: 'stableaudio',
    sizeBytes: 1187264003,
    sha256: '1e1eba25be8872edb0d3c6335c6658fd6388e7b14b60da6e454e404cfcd8150e',
  },
}

const t5gemmaBBUl2Model: HuggingFaceModel = {
  id: -100241,
  name: 'T5gemma B B Ul2',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 39,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/audio_stable_audio_3_medium-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/stable-audio-3',
  description: { zh: 'T5+Gemma UL2 文本编码器, Stable Audio 3.0 使用', en: 'T5+Gemma UL2 text encoder, used by Stable Audio 3.0' },
  version: t5gemmaBBUl2Version,
  versions: [t5gemmaBBUl2Version],
}

const t5xxlFp16Version: HuggingFaceVersion = {
  id: -10000342,
  name: 'v1.0',
  baseModel: 'Flux.1 D',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux1_krea_dev-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '6e480b09fae049a72d2a8c5fbccb8d3e92febeb233bbe9dfe7256958a9167635',
  },
  file: {
    url: 'https://huggingface.co/comfyanonymous/flux_text_encoders/resolve/main/t5xxl_fp16.safetensors',
    filename: 't5xxl_fp16.safetensors',
    modelType: 'text_encoders',
    architecture: 'flux',
    sizeBytes: 9787841024,
    sha256: '6e480b09fae049a72d2a8c5fbccb8d3e92febeb233bbe9dfe7256958a9167635',
  },
}

const t5xxlFp16Model: HuggingFaceModel = {
  id: -100242,
  name: 'T5-XXL FP16',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 0,
    thumbsUpCount: 1383,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/flux1_krea_dev-1.webp', type: 'image' }],
  user: { username: 'comfyanonymous' },
  sourceUrl: 'https://huggingface.co/comfyanonymous/flux_text_encoders',
  description: { zh: 'T5-XXL 文本编码器, Flux 1 双 CLIP 之一 (Chroma / HiDream 共用)', en: 'T5-XXL text encoder, one of Flux 1\'s dual CLIPs (shared with Chroma / HiDream)' },
  version: t5xxlFp16Version,
  versions: [t5xxlFp16Version],
}

const umt5XxlEncBf16Version: HuggingFaceVersion = {
  id: -10000343,
  name: 'v1.0',
  baseModel: 'Wan Video 2.2',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template-Animation_Trajectory_Control_Wan_ATI-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '4fa971faf306cad919033d5bbe192e571dc08452f800cbf2ec3c73977c01b2cc',
  },
  file: {
    url: 'https://huggingface.co/Kijai/WanVideo_comfy/resolve/main/umt5-xxl-enc-bf16.safetensors',
    filename: 'umt5-xxl-enc-bf16.safetensors',
    modelType: 'text_encoders',
    architecture: 'wan22',
    sizeBytes: 11361845464,
    sha256: '4fa971faf306cad919033d5bbe192e571dc08452f800cbf2ec3c73977c01b2cc',
  },
}

const umt5XxlEncBf16Model: HuggingFaceModel = {
  id: -100243,
  name: 'UMT5 XXL Enc BF16',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 1773916,
    thumbsUpCount: 2468,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/template-Animation_Trajectory_Control_Wan_ATI-1.webp', type: 'image' }],
  user: { username: 'Kijai' },
  sourceUrl: 'https://huggingface.co/Kijai/WanVideo_comfy',
  description: { zh: 'UM-T5-XXL 文本编码器, Wan 2.1/2.2 全系使用', en: 'UM-T5-XXL text encoder, used across Wan 2.1/2.2' },
  version: umt5XxlEncBf16Version,
  versions: [umt5XxlEncBf16Version],
}

const umt5XxlFp16Version: HuggingFaceVersion = {
  id: -10000344,
  name: 'v1.0',
  baseModel: 'Wan Video 2.2',
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates_product_scene_transformation-1.webp', type: 'image' }],
  trainedWords: [],
  hashes: {
    SHA256: '7b8850f1961e1cf8a77cca4c964a358d303f490833c6c087d0cff4b2f99db2af',
  },
  file: {
    url: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/resolve/main/split_files/text_encoders/umt5_xxl_fp16.safetensors',
    filename: 'umt5_xxl_fp16.safetensors',
    modelType: 'text_encoders',
    architecture: 'wan22',
    sizeBytes: 11366399385,
    sha256: '7b8850f1961e1cf8a77cca4c964a358d303f490833c6c087d0cff4b2f99db2af',
  },
}

const umt5XxlFp16Model: HuggingFaceModel = {
  id: -100244,
  name: 'UMT5 XXL FP16',
  type: 'TextEncoder',
  metrics: {
    downloadCount: 2264284,
    thumbsUpCount: 948,
  },
  images: [{ url: 'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/templates_product_scene_transformation-1.webp', type: 'image' }],
  user: { username: 'Comfy-Org' },
  sourceUrl: 'https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged',
  description: { zh: 'UM-T5-XXL FP16 文本编码器, Wan 2.1/2.2 全系使用', en: 'UM-T5-XXL FP16 text encoder, used across Wan 2.1/2.2' },
  version: umt5XxlFp16Version,
  versions: [umt5XxlFp16Version],
}

const whitelist100304Version: HuggingFaceVersion = {
  id: -10000420, name: "2.1 Lite", baseModel: "Z-Image",
  images: [{"url": "https://huggingface.co/alibaba-pai/Z-Image-Fun-Controlnet-Union-2.1/resolve/main/results/canny.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "3c3e2265d1c301b444e83d668a2d12416b0b6d91cd2d18bc11eec12a7fc335cb"},
  file: {
    url: "https://huggingface.co/alibaba-pai/Z-Image-Fun-Controlnet-Union-2.1/resolve/main/Z-Image-Fun-Controlnet-Union-2.1-lite.safetensors",
    filename: "Z-Image-Fun-Controlnet-Union-2.1-lite.safetensors",
    modelType: "model_patches",
    architecture: "zimage",
    sizeBytes: 2016627488,
    sha256: "3c3e2265d1c301b444e83d668a2d12416b0b6d91cd2d18bc11eec12a7fc335cb",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100304Model: HuggingFaceModel = {
  id: -100304, name: "Z-Image Union 2.1 Lite", type: "ControlNet",
  metrics: {"downloadCount": 8673, "thumbsUpCount": 64}, images: whitelist100304Version.images,
  user: {"username": "alibaba-pai"}, sourceUrl: "https://huggingface.co/alibaba-pai/Z-Image-Fun-Controlnet-Union-2.1",
  description: {"zh": "Z-Image Base 多类型结构控制，Lite 版；使用 ModelPatchLoader 加载。", "en": "Multi-condition control patch for Z-Image Base, Lite edition; loaded with ModelPatchLoader."},
  version: whitelist100304Version, versions: [whitelist100304Version],
}

const whitelist100305Version: HuggingFaceVersion = {
  id: -10000421, name: "2.1 Lite", baseModel: "Z-Image",
  images: [{"url": "https://huggingface.co/alibaba-pai/Z-Image-Fun-Controlnet-Union-2.1/resolve/main/results/canny.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "b02f4b93f87096d67e8a2ca648b23908bbcdc4b0261b2c511b75bf20903f7100"},
  file: {
    url: "https://huggingface.co/alibaba-pai/Z-Image-Fun-Controlnet-Union-2.1/resolve/main/Z-Image-Fun-Controlnet-Tile-2.1-lite.safetensors",
    filename: "Z-Image-Fun-Controlnet-Tile-2.1-lite.safetensors",
    modelType: "model_patches",
    architecture: "zimage",
    sizeBytes: 2016627488,
    sha256: "b02f4b93f87096d67e8a2ca648b23908bbcdc4b0261b2c511b75bf20903f7100",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100305Model: HuggingFaceModel = {
  id: -100305, name: "Z-Image Tile 2.1 Lite", type: "ControlNet",
  metrics: {"downloadCount": 8673, "thumbsUpCount": 64}, images: whitelist100305Version.images,
  user: {"username": "alibaba-pai"}, sourceUrl: "https://huggingface.co/alibaba-pai/Z-Image-Fun-Controlnet-Union-2.1",
  description: {"zh": "Z-Image Base 的 Tile 细节控制补丁，适合保留原图构图并细化。", "en": "Tile detail-control patch for Z-Image Base, preserving composition while refining an image."},
  version: whitelist100305Version, versions: [whitelist100305Version],
}

const whitelist100306Version: HuggingFaceVersion = {
  id: -10000422, name: "2.1 Lite 2602 8steps", baseModel: "ZImageTurbo",
  images: [{"url": "https://huggingface.co/alibaba-pai/Z-Image-Turbo-Fun-Controlnet-Union-2.1/resolve/main/results/8steps.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "3ea098db9bd145be525c7e2366920b6d76c5ffd46b3d7aa8169bbc943fdaee35"},
  file: {
    url: "https://huggingface.co/alibaba-pai/Z-Image-Turbo-Fun-Controlnet-Union-2.1/resolve/main/Z-Image-Turbo-Fun-Controlnet-Union-2.1-lite-2602-8steps.safetensors",
    filename: "Z-Image-Turbo-Fun-Controlnet-Union-2.1-lite-2602-8steps.safetensors",
    modelType: "model_patches",
    architecture: "zimage",
    sizeBytes: 2016627488,
    sha256: "3ea098db9bd145be525c7e2366920b6d76c5ffd46b3d7aa8169bbc943fdaee35",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100306Model: HuggingFaceModel = {
  id: -100306, name: "Z-Image Turbo Union 2602 Lite", type: "ControlNet",
  metrics: {"downloadCount": 93795, "thumbsUpCount": 465}, images: whitelist100306Version.images,
  user: {"username": "alibaba-pai"}, sourceUrl: "https://huggingface.co/alibaba-pai/Z-Image-Turbo-Fun-Controlnet-Union-2.1",
  description: {"zh": "Z-Image Turbo 八步联合控制补丁，2602 Lite 版。", "en": "Eight-step Union control patch for Z-Image Turbo, 2602 Lite edition."},
  version: whitelist100306Version, versions: [whitelist100306Version],
}

const whitelist100307Version: HuggingFaceVersion = {
  id: -10000423, name: "2.1 Lite 2601 8steps", baseModel: "ZImageTurbo",
  images: [{"url": "https://huggingface.co/alibaba-pai/Z-Image-Turbo-Fun-Controlnet-Union-2.1/resolve/main/results/8steps.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "880bf452b060abfcbccedee56f8d3dbf8aed2cb0311b599210361b414fc8f2fd"},
  file: {
    url: "https://huggingface.co/alibaba-pai/Z-Image-Turbo-Fun-Controlnet-Union-2.1/resolve/main/Z-Image-Turbo-Fun-Controlnet-Tile-2.1-lite-2601-8steps.safetensors",
    filename: "Z-Image-Turbo-Fun-Controlnet-Tile-2.1-lite-2601-8steps.safetensors",
    modelType: "model_patches",
    architecture: "zimage",
    sizeBytes: 2016627488,
    sha256: "880bf452b060abfcbccedee56f8d3dbf8aed2cb0311b599210361b414fc8f2fd",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100307Model: HuggingFaceModel = {
  id: -100307, name: "Z-Image Turbo Tile 2601 Lite", type: "ControlNet",
  metrics: {"downloadCount": 93795, "thumbsUpCount": 465}, images: whitelist100307Version.images,
  user: {"username": "alibaba-pai"}, sourceUrl: "https://huggingface.co/alibaba-pai/Z-Image-Turbo-Fun-Controlnet-Union-2.1",
  description: {"zh": "Z-Image Turbo 八步 Tile 细节控制补丁，2601 Lite 版。", "en": "Eight-step Tile detail-control patch for Z-Image Turbo, 2601 Lite edition."},
  version: whitelist100307Version, versions: [whitelist100307Version],
}

const whitelist100308Version: HuggingFaceVersion = {
  id: -10000424, name: "v2", baseModel: "Anima",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_anima_lllite_any_control_to_image-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "8863424f04a2445815a827b22cbda557a085d2752e05fab54a2b303821a9e3b2"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Anima-LLLite/resolve/main/model_patches/anima-lllite-any-test-like-v2.safetensors",
    filename: "anima-lllite-any-test-like-v2.safetensors",
    modelType: "model_patches",
    architecture: "anima",
    sizeBytes: 16403008,
    sha256: "8863424f04a2445815a827b22cbda557a085d2752e05fab54a2b303821a9e3b2",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100308Model: HuggingFaceModel = {
  id: -100308, name: "Anima LLLite Any v2", type: "ControlNet",
  metrics: {"downloadCount": 49276, "thumbsUpCount": 25}, images: whitelist100308Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Anima-LLLite",
  description: {"zh": "Anima Base v1.0 的轻量轮廓、线稿、草图和灰度控制补丁；ComfyUI 官方通用控制模板默认使用 Canny，配合原生 AnimaLLLiteApply。", "en": "Lightweight Canny, line-art, sketch and grayscale control for Anima Base v1.0; the official ComfyUI Any Control workflow uses Canny with native AnimaLLLiteApply."},
  version: whitelist100308Version, versions: [whitelist100308Version],
}

const whitelist100309Version: HuggingFaceVersion = {
  id: -10000425, name: "v1", baseModel: "Anima",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_anima_lllite_depth_control_to_image-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "81357e51cd59874b4fbdda1eb3117aa73eafe36cc7efb9cf80a152d6bc8d0602"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Anima-LLLite/resolve/main/model_patches/anima-lllite-depth-1.safetensors",
    filename: "anima-lllite-depth-1.safetensors",
    modelType: "model_patches",
    architecture: "anima",
    sizeBytes: 7864128,
    sha256: "81357e51cd59874b4fbdda1eb3117aa73eafe36cc7efb9cf80a152d6bc8d0602",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100309Model: HuggingFaceModel = {
  id: -100309, name: "Anima LLLite 深度", type: "ControlNet",
  metrics: {"downloadCount": 49276, "thumbsUpCount": 25}, images: whitelist100309Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Anima-LLLite",
  description: {"zh": "Anima 深度控制补丁，基于 Preview3 训练；ComfyUI 官方深度模板采用此文件。", "en": "Anima depth-control patch trained on Preview3 and used by the official ComfyUI depth workflow."},
  version: whitelist100309Version, versions: [whitelist100309Version],
}

const whitelist100310Version: HuggingFaceVersion = {
  id: -10000426, name: "v2", baseModel: "Anima",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_anima_lllite_image_inpainting-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "5242e677d2be34ee70ca7c97c3b14ff5ee49838c03fc1e60ac4852a180db6ef5"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Anima-LLLite/resolve/main/model_patches/anima-lllite-inpainting-v2.safetensors",
    filename: "anima-lllite-inpainting-v2.safetensors",
    modelType: "model_patches",
    architecture: "anima",
    sizeBytes: 65772872,
    sha256: "5242e677d2be34ee70ca7c97c3b14ff5ee49838c03fc1e60ac4852a180db6ef5",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100310Model: HuggingFaceModel = {
  id: -100310, name: "Anima LLLite 重绘 v2", type: "ControlNet",
  metrics: {"downloadCount": 49276, "thumbsUpCount": 25}, images: whitelist100310Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Anima-LLLite",
  description: {"zh": "Anima Base v1.0 遮罩重绘补丁，白色遮罩区域重新生成。", "en": "Masked inpainting patch for Anima Base v1.0; white mask regions are regenerated."},
  version: whitelist100310Version, versions: [whitelist100310Version],
}

const whitelist100311Version: HuggingFaceVersion = {
  id: -10000427, name: "v0.2", baseModel: "Anima",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_anima_base_v1-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "1b55e40bdb1d0e5a78cb498f245fccfdaae97823265db957d2aabdcf4cd3caf1"},
  file: {
    url: "https://huggingface.co/circlestone-labs/Anima-Official-LoRAs/resolve/main/anima-turbo-lora-v0.2.safetensors",
    filename: "anima-turbo-lora-v0.2.safetensors",
    modelType: "loras",
    architecture: "anima",
    sizeBytes: 148902616,
    sha256: "1b55e40bdb1d0e5a78cb498f245fccfdaae97823265db957d2aabdcf4cd3caf1",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100311Model: HuggingFaceModel = {
  id: -100311, name: "Anima Turbo LoRA v0.2", type: "LORA",
  metrics: {"downloadCount": 0, "thumbsUpCount": 28}, images: whitelist100311Version.images,
  user: {"username": "circlestone-labs"}, sourceUrl: "https://huggingface.co/circlestone-labs/Anima-Official-LoRAs",
  description: {"zh": "Anima 官方少步数加速 LoRA，推荐 8–12 步、CFG 1；与基础主模型配合使用。", "en": "Official Anima acceleration LoRA; use with the base model at 8–12 steps and CFG 1."},
  version: whitelist100311Version, versions: [whitelist100311Version],
}

const whitelist100312Version: HuggingFaceVersion = {
  id: -10000428, name: "v1.0 8step", baseModel: "MiniMax H3",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_minimax_h3_i2v-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "2339acdf19bfe123f46b971ea35d367a84adb85de43627e1eceafa5a5b2b111e"},
  file: {
    url: "https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/loras/minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors",
    filename: "minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors",
    modelType: "loras",
    architecture: "minimax_h3",
    sizeBytes: 1956193000,
    sha256: "2339acdf19bfe123f46b971ea35d367a84adb85de43627e1eceafa5a5b2b111e",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100312Model: HuggingFaceModel = {
  id: -100312, name: "H3 首尾帧 Turbo 8步", type: "LORA",
  metrics: {"downloadCount": 26539748, "thumbsUpCount": 2409}, images: whitelist100312Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/MiniMax-H3",
  description: {"zh": "LightX2V H3 FL2VA 加速 LoRA 的 ComfyUI 版本，文生及首尾帧生成使用；8 步，视频/音频 shift 为 12/3。", "en": "ComfyUI repack of LightX2V H3 FL2VA Turbo for text and first/last-frame generation; 8 steps, video/audio shifts 12/3."},
  version: whitelist100312Version, versions: [whitelist100312Version],
}

const whitelist100313Version: HuggingFaceVersion = {
  id: -10000429, name: "v0.1 4step", baseModel: "MiniMax H3",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_minimax_h3_r2v-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "5b9ab5ade15d0775676d01a907268a69a1468dc6033b3b0d3ded5502f3ebb84c"},
  file: {
    url: "https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/loras/minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors",
    filename: "minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors",
    modelType: "loras",
    architecture: "minimax_h3",
    sizeBytes: 1956193000,
    sha256: "5b9ab5ade15d0775676d01a907268a69a1468dc6033b3b0d3ded5502f3ebb84c",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100313Model: HuggingFaceModel = {
  id: -100313, name: "H3 参考生成 Turbo 4步", type: "LORA",
  metrics: {"downloadCount": 26539748, "thumbsUpCount": 2409}, images: whitelist100313Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/MiniMax-H3",
  description: {"zh": "LightX2V H3 Ref2VA 加速 LoRA 的 ComfyUI 版本，参考生成使用；4 步，视频/音频 shift 为 12/3。", "en": "ComfyUI repack of LightX2V H3 Ref2VA Turbo for reference generation; 4 steps, video/audio shifts 12/3."},
  version: whitelist100313Version, versions: [whitelist100313Version],
}

const whitelist100314Version: HuggingFaceVersion = {
  id: -10000430, name: "2.0 INT8 ConvRot", baseModel: "MiniMax H3",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_minimax_h3_fun_controlnet_union-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "890af58bb350f0c2f6c409b1c67ea8f4196654297d037769b72de1e6f504c612"},
  file: {
    url: "https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/model_patches/minimax_h3_fun_controlnet_union_2.0_pruned_int8_convrot.safetensors",
    filename: "minimax_h3_fun_controlnet_union_2.0_pruned_int8_convrot.safetensors",
    modelType: "model_patches",
    architecture: "minimax_h3",
    sizeBytes: 4531220608,
    sha256: "890af58bb350f0c2f6c409b1c67ea8f4196654297d037769b72de1e6f504c612",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100314Model: HuggingFaceModel = {
  id: -100314, name: "H3 Fun Union 2.0 INT8", type: "ControlNet",
  metrics: {"downloadCount": 26539748, "thumbsUpCount": 2409}, images: whitelist100314Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/MiniMax-H3",
  description: {"zh": "MiniMax H3 Fun Union 2.0 控制补丁，支持姿态、边缘、深度等八类控制与视频重绘；剪枝 INT8 版。", "en": "Pruned INT8 MiniMax H3 Fun Union 2.0 patch supporting eight controls, including pose, edges and depth, plus video inpainting."},
  version: whitelist100314Version, versions: [whitelist100314Version],
}

const whitelist100315Version: HuggingFaceVersion = {
  id: -10000431, name: "v1.1 FP16", baseModel: "SD 1.5",
  images: [{"url": "https://cdn-thumbnails.huggingface.co/social-thumbnails/models/comfyanonymous/ControlNet-v1-1_fp16_safetensors.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "10559106d1bb8196298b7a81565ede9279295d2b2df15165b9dbe189994def56"},
  file: {
    url: "https://huggingface.co/comfyanonymous/ControlNet-v1-1_fp16_safetensors/resolve/main/control_v11p_sd15_lineart_fp16.safetensors",
    filename: "control_v11p_sd15_lineart_fp16.safetensors",
    modelType: "controlnet",
    architecture: "sd15",
    sizeBytes: 722601100,
    sha256: "10559106d1bb8196298b7a81565ede9279295d2b2df15165b9dbe189994def56",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100315Model: HuggingFaceModel = {
  id: -100315, name: "SD1.5 线稿 FP16", type: "ControlNet",
  metrics: {"downloadCount": 0, "thumbsUpCount": 533}, images: whitelist100315Version.images,
  user: {"username": "comfyanonymous"}, sourceUrl: "https://huggingface.co/comfyanonymous/ControlNet-v1-1_fp16_safetensors",
  description: {"zh": "SD 1.5 ControlNet v1.1 线稿控制，FP16 转换版。", "en": "FP16 conversion of SD 1.5 ControlNet v1.1 line-art control."},
  version: whitelist100315Version, versions: [whitelist100315Version],
}

const whitelist100316Version: HuggingFaceVersion = {
  id: -10000432, name: "v1.1 FP16", baseModel: "SD 1.5",
  images: [{"url": "https://cdn-thumbnails.huggingface.co/social-thumbnails/models/comfyanonymous/ControlNet-v1-1_fp16_safetensors.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "2f31868eedb243a77932e3c63907a6ba0a2058b6d65b5c27b89ee1b7f618ea33"},
  file: {
    url: "https://huggingface.co/comfyanonymous/ControlNet-v1-1_fp16_safetensors/resolve/main/control_v11f1e_sd15_tile_fp16.safetensors",
    filename: "control_v11f1e_sd15_tile_fp16.safetensors",
    modelType: "controlnet",
    architecture: "sd15",
    sizeBytes: 722601104,
    sha256: "2f31868eedb243a77932e3c63907a6ba0a2058b6d65b5c27b89ee1b7f618ea33",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100316Model: HuggingFaceModel = {
  id: -100316, name: "SD1.5 Tile FP16", type: "ControlNet",
  metrics: {"downloadCount": 0, "thumbsUpCount": 533}, images: whitelist100316Version.images,
  user: {"username": "comfyanonymous"}, sourceUrl: "https://huggingface.co/comfyanonymous/ControlNet-v1-1_fp16_safetensors",
  description: {"zh": "SD 1.5 ControlNet Tile，FP16 转换版；用于细节恢复和分块重绘。", "en": "FP16 SD 1.5 ControlNet Tile for detail restoration and tiled refinement."},
  version: whitelist100316Version, versions: [whitelist100316Version],
}

const whitelist100317Version: HuggingFaceVersion = {
  id: -10000433, name: "FP16", baseModel: "NoobAI",
  images: [{"url": "https://cdn-thumbnails.huggingface.co/social-thumbnails/models/Eugeoter/noob-sdxl-controlnet-lineart_anime.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "44eae6a514a60ae426ff966ecdbb9e170ad63d8889456982bb29037df42b86a8"},
  file: {
    url: "https://huggingface.co/Eugeoter/noob-sdxl-controlnet-lineart_anime/resolve/main/diffusion_pytorch_model.fp16.safetensors",
    filename: "noob-sdxl-controlnet-lineart_anime-fp16.safetensors",
    modelType: "controlnet",
    architecture: "noobai",
    sizeBytes: 2502139136,
    sha256: "44eae6a514a60ae426ff966ecdbb9e170ad63d8889456982bb29037df42b86a8",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100317Model: HuggingFaceModel = {
  id: -100317, name: "NoobAI 动漫线稿 FP16", type: "ControlNet",
  metrics: {"downloadCount": 10379, "thumbsUpCount": 7}, images: whitelist100317Version.images,
  user: {"username": "Eugeoter"}, sourceUrl: "https://huggingface.co/Eugeoter/noob-sdxl-controlnet-lineart_anime",
  description: {"zh": "NoobAI 动漫线稿 ControlNet；下载后使用明确的线稿文件名。", "en": "NoobAI anime line-art ControlNet, saved under a descriptive line-art filename."},
  version: whitelist100317Version, versions: [whitelist100317Version],
}

const whitelist100318Version: HuggingFaceVersion = {
  id: -10000434, name: "FP16", baseModel: "NoobAI",
  images: [{"url": "https://cdn-thumbnails.huggingface.co/social-thumbnails/models/Eugeoter/noob-sdxl-controlnet-tile.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "d6d676f29153357ac8d57727e35b8edc090aa4de57e861b878872ff45c432615"},
  file: {
    url: "https://huggingface.co/Eugeoter/noob-sdxl-controlnet-tile/resolve/main/diffusion_pytorch_model.fp16.safetensors",
    filename: "noob-sdxl-controlnet-tile-fp16.safetensors",
    modelType: "controlnet",
    architecture: "noobai",
    sizeBytes: 2502139136,
    sha256: "d6d676f29153357ac8d57727e35b8edc090aa4de57e861b878872ff45c432615",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100318Model: HuggingFaceModel = {
  id: -100318, name: "NoobAI Tile FP16", type: "ControlNet",
  metrics: {"downloadCount": 4420, "thumbsUpCount": 9}, images: whitelist100318Version.images,
  user: {"username": "Eugeoter"}, sourceUrl: "https://huggingface.co/Eugeoter/noob-sdxl-controlnet-tile",
  description: {"zh": "NoobAI Tile ControlNet，保留原图构图并恢复细节。", "en": "NoobAI Tile ControlNet for composition-preserving detail restoration."},
  version: whitelist100318Version, versions: [whitelist100318Version],
}

const whitelist100319Version: HuggingFaceVersion = {
  id: -10000435, name: "sk_model", baseModel: "Other",
  images: [{"url": "https://cdn-thumbnails.huggingface.co/social-thumbnails/models/lllyasviel/Annotators.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "c686ced2a666b4850b4bb6ccf0748031c3eda9f822de73a34b8979970d90f0c6"},
  file: {
    url: "https://huggingface.co/lllyasviel/Annotators/resolve/main/sk_model.pth",
    filename: "sk_model.pth",
    modelType: "controlnet",
    architecture: "unknown",
    sizeBytes: 17173511,
    sha256: "c686ced2a666b4850b4bb6ccf0748031c3eda9f822de73a34b8979970d90f0c6",
    directory: "{ComfyUI}/custom_nodes/comfyui_controlnet_aux/ckpts/lllyasviel/Annotators",
    isModel: false,
    source: "huggingface",
  },
}
const whitelist100319Model: HuggingFaceModel = {
  id: -100319, name: "线稿检测器", type: "Detector",
  metrics: {"downloadCount": 0, "thumbsUpCount": 403}, images: whitelist100319Version.images,
  user: {"username": "lllyasviel"}, sourceUrl: "https://huggingface.co/lllyasviel/Annotators",
  description: {"zh": "ControlNet Aux 写实线稿检测器，提取输入图像的线条。", "en": "ControlNet Aux realistic line-art detector for extracting image outlines."},
  version: whitelist100319Version, versions: [whitelist100319Version],
}

const whitelist100320Version: HuggingFaceVersion = {
  id: -10000436, name: "sk_model2", baseModel: "Other",
  images: [{"url": "https://cdn-thumbnails.huggingface.co/social-thumbnails/models/lllyasviel/Annotators.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "30a534781061f34e83bb9406b4335da4ff2616c95d22a585c1245aa8363e74e0"},
  file: {
    url: "https://huggingface.co/lllyasviel/Annotators/resolve/main/sk_model2.pth",
    filename: "sk_model2.pth",
    modelType: "controlnet",
    architecture: "unknown",
    sizeBytes: 17173511,
    sha256: "30a534781061f34e83bb9406b4335da4ff2616c95d22a585c1245aa8363e74e0",
    directory: "{ComfyUI}/custom_nodes/comfyui_controlnet_aux/ckpts/lllyasviel/Annotators",
    isModel: false,
    source: "huggingface",
  },
}
const whitelist100320Model: HuggingFaceModel = {
  id: -100320, name: "粗线稿检测器", type: "Detector",
  metrics: {"downloadCount": 0, "thumbsUpCount": 403}, images: whitelist100320Version.images,
  user: {"username": "lllyasviel"}, sourceUrl: "https://huggingface.co/lllyasviel/Annotators",
  description: {"zh": "ControlNet Aux 粗线稿检测器，与写实线稿检测器配套。", "en": "ControlNet Aux coarse line-art detector, paired with the realistic detector."},
  version: whitelist100320Version, versions: [whitelist100320Version],
}

const whitelist100321Version: HuggingFaceVersion = {
  id: -10000437, name: "netG", baseModel: "Other",
  images: [{"url": "https://cdn-thumbnails.huggingface.co/social-thumbnails/models/lllyasviel/Annotators.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "ccabdcc3f5cf3c07cf65d58776acb21df7dfda825cdc70c9766a93fd62bfc488"},
  file: {
    url: "https://huggingface.co/lllyasviel/Annotators/resolve/main/netG.pth",
    filename: "netG.pth",
    modelType: "controlnet",
    architecture: "unknown",
    sizeBytes: 217631959,
    sha256: "ccabdcc3f5cf3c07cf65d58776acb21df7dfda825cdc70c9766a93fd62bfc488",
    directory: "{ComfyUI}/custom_nodes/comfyui_controlnet_aux/ckpts/lllyasviel/Annotators",
    isModel: false,
    source: "huggingface",
  },
}
const whitelist100321Model: HuggingFaceModel = {
  id: -100321, name: "动漫线稿检测器", type: "Detector",
  metrics: {"downloadCount": 0, "thumbsUpCount": 403}, images: whitelist100321Version.images,
  user: {"username": "lllyasviel"}, sourceUrl: "https://huggingface.co/lllyasviel/Annotators",
  description: {"zh": "ControlNet Aux 动漫线稿检测器，供动漫线稿控制预处理使用。", "en": "ControlNet Aux anime line-art detector for anime control preprocessing."},
  version: whitelist100321Version, versions: [whitelist100321Version],
}

const whitelist100322Version: HuggingFaceVersion = {
  id: -10000438, name: "FP16", baseModel: "NoobAI",
  images: [{"url": "https://cdn-thumbnails.huggingface.co/social-thumbnails/models/Laxhar/noob_openpose.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "918cfc4d7def165ea7a06bee10841fe525332515f8a0486c5cb2a171ec40b873"},
  file: {
    url: "https://huggingface.co/Laxhar/noob_openpose/resolve/main/openpose_pre.safetensors",
    filename: "noob-openpose.safetensors",
    modelType: "controlnet",
    architecture: "noobai",
    sizeBytes: 2502140008,
    sha256: "918cfc4d7def165ea7a06bee10841fe525332515f8a0486c5cb2a171ec40b873",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100322Model: HuggingFaceModel = {
  id: -100322, name: "Laxhar NoobAI OpenPose", type: "ControlNet",
  metrics: {"downloadCount": 0, "thumbsUpCount": 23}, images: whitelist100322Version.images,
  user: {"username": "Laxhar"}, sourceUrl: "https://huggingface.co/Laxhar/noob_openpose",
  description: {"zh": "Laxhar NoobAI 姿势控制；Krita 用于 Illustrious 与 NoobAI，配合 DWPose。", "en": "Laxhar NoobAI pose control, used by Krita for Illustrious and NoobAI with DWPose."},
  version: whitelist100322Version, versions: [whitelist100322Version],
}

const whitelist100323Version: HuggingFaceVersion = {
  id: -10000439, name: "FP16", baseModel: "NoobAI",
  images: [{"url": "https://cdn-thumbnails.huggingface.co/social-thumbnails/models/Eugeoter/noob-sdxl-controlnet-canny.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "68d4115d0f97ff59f3444aa06bd81a6c1e96c8a3750d8f6b442aa0495cc89508"},
  file: {
    url: "https://huggingface.co/Eugeoter/noob-sdxl-controlnet-canny/resolve/main/diffusion_pytorch_model.fp16.safetensors",
    filename: "noob-sdxl-controlnet-canny-fp16.safetensors",
    modelType: "controlnet",
    architecture: "noobai",
    sizeBytes: 2502139136,
    sha256: "68d4115d0f97ff59f3444aa06bd81a6c1e96c8a3750d8f6b442aa0495cc89508",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100323Model: HuggingFaceModel = {
  id: -100323, name: "NoobAI Canny FP16", type: "ControlNet",
  metrics: {"downloadCount": 5853, "thumbsUpCount": 6}, images: whitelist100323Version.images,
  user: {"username": "Eugeoter"}, sourceUrl: "https://huggingface.co/Eugeoter/noob-sdxl-controlnet-canny",
  description: {"zh": "NoobAI Canny 轮廓控制；Krita 的 Illustrious 系列推荐权重。", "en": "NoobAI Canny control, recommended by Krita for the Illustrious family."},
  version: whitelist100323Version, versions: [whitelist100323Version],
}

const whitelist100324Version: HuggingFaceVersion = {
  id: -10000440, name: "v1.1 FP16", baseModel: "NoobAI",
  images: [{"url": "https://cdn-thumbnails.huggingface.co/social-thumbnails/models/Eugeoter/noob-sdxl-controlnet-depth_midas-v1-1.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "678b94ef3260744a1e9e50932ef8895e7f7fabf25eec7fd5cc96298f7220fe50"},
  file: {
    url: "https://huggingface.co/Eugeoter/noob-sdxl-controlnet-depth_midas-v1-1/resolve/main/diffusion_pytorch_model.fp16.safetensors",
    filename: "noob-sdxl-controlnet-depth_midas-fp16.safetensors",
    modelType: "controlnet",
    architecture: "noobai",
    sizeBytes: 2502139136,
    sha256: "678b94ef3260744a1e9e50932ef8895e7f7fabf25eec7fd5cc96298f7220fe50",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100324Model: HuggingFaceModel = {
  id: -100324, name: "NoobAI Depth MiDaS FP16", type: "ControlNet",
  metrics: {"downloadCount": 5687, "thumbsUpCount": 4}, images: whitelist100324Version.images,
  user: {"username": "Eugeoter"}, sourceUrl: "https://huggingface.co/Eugeoter/noob-sdxl-controlnet-depth_midas-v1-1",
  description: {"zh": "NoobAI 深度控制；Krita 用于 Illustrious 系列，搭配 Depth Anything V2。", "en": "NoobAI depth control used by Krita for the Illustrious family with Depth Anything V2."},
  version: whitelist100324Version, versions: [whitelist100324Version],
}

const whitelist100325Version: HuggingFaceVersion = {
  id: -10000441, name: "DPT Hybrid", baseModel: "Other",
  images: [{"url": "https://cdn-thumbnails.huggingface.co/social-thumbnails/models/Intel/dpt-hybrid-midas.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "b6c4d44f9d96ca3fa76dd3bbb153989a60b4ad5526559f3c598562a368d687ec"},
  file: {
    url: "https://huggingface.co/Intel/dpt-hybrid-midas/resolve/main/pytorch_model.bin",
    filename: "pytorch_model.bin",
    modelType: "controlnet",
    architecture: "unknown",
    sizeBytes: 489648389,
    sha256: "b6c4d44f9d96ca3fa76dd3bbb153989a60b4ad5526559f3c598562a368d687ec",
    directory: "{workspace}/.cache/huggingface/hub/models--Intel--dpt-hybrid-midas/snapshots/11eaf7a1cf4bd70740697dbc216f98980c0aeb03",
    isModel: false,
    source: "huggingface",
  },
}
const whitelist100325Model: HuggingFaceModel = {
  id: -100325, name: "MiDaS DPT Hybrid", type: "Detector",
  metrics: {"downloadCount": 621202, "thumbsUpCount": 110}, images: whitelist100325Version.images,
  user: {"username": "Intel"}, sourceUrl: "https://huggingface.co/Intel/dpt-hybrid-midas",
  description: {"zh": "ControlNet Aux 当前使用的 Transformers 版 MiDaS 深度检测器。", "en": "Transformers MiDaS depth estimator used by current ControlNet Aux."},
  version: whitelist100325Version, versions: [whitelist100325Version],
}

const whitelist100326Version: HuggingFaceVersion = {
  id: -10000442, name: "v1", baseModel: "Flux.1 D",
  images: [{"url": "https://cdn-thumbnails.huggingface.co/social-thumbnails/models/TheMistoAI/MistoLine_Flux.dev.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "400928554fa14dba41ac3cbd906ba2858ac24928f1546082ced1e0c4d0d82046"},
  file: {
    url: "https://huggingface.co/TheMistoAI/MistoLine_Flux.dev/resolve/main/mistoline_flux.dev_v1.safetensors",
    filename: "mistoline_flux.dev_v1.safetensors",
    modelType: "controlnet",
    architecture: "flux",
    sizeBytes: 2790301664,
    sha256: "400928554fa14dba41ac3cbd906ba2858ac24928f1546082ced1e0c4d0d82046",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100326Model: HuggingFaceModel = {
  id: -100326, name: "MistoLine Flux Dev", type: "ControlNet",
  metrics: {"downloadCount": 0, "thumbsUpCount": 127}, images: whitelist100326Version.images,
  user: {"username": "TheMistoAI"}, sourceUrl: "https://huggingface.co/TheMistoAI/MistoLine_Flux.dev",
  description: {"zh": "Flux 1 Dev 线稿控制，ComfyUI 原生加载，建议强度 0.65。", "en": "Flux 1 Dev line-art control with native ComfyUI loading; suggested strength 0.65."},
  version: whitelist100326Version, versions: [whitelist100326Version],
}

const whitelist100327Version: HuggingFaceVersion = {
  id: -10000443, name: "v1", baseModel: "Flux.1 D",
  images: [{"url": "https://cdn-thumbnails.huggingface.co/social-thumbnails/models/jasperai/Flux.1-dev-Controlnet-Upscaler.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "2a7ea24d2037ff2aa4d25f8b4ce9fe7e739a2cfe6b9d05106788005d5058c8ca"},
  file: {
    url: "https://huggingface.co/jasperai/Flux.1-dev-Controlnet-Upscaler/resolve/main/diffusion_pytorch_model.safetensors",
    filename: "jasper-flux-dev-upscaler.safetensors",
    modelType: "controlnet",
    architecture: "flux",
    sizeBytes: 3583232168,
    sha256: "2a7ea24d2037ff2aa4d25f8b4ce9fe7e739a2cfe6b9d05106788005d5058c8ca",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100327Model: HuggingFaceModel = {
  id: -100327, name: "Jasper Flux Dev Upscaler", type: "ControlNet",
  metrics: {"downloadCount": 2314, "thumbsUpCount": 888}, images: whitelist100327Version.images,
  user: {"username": "jasperai"}, sourceUrl: "https://huggingface.co/jasperai/Flux.1-dev-Controlnet-Upscaler",
  description: {"zh": "Flux 1 Dev 低清图修复与细节控制，建议强度 0.6。", "en": "Flux 1 Dev low-resolution restoration and detail control; suggested strength 0.6."},
  version: whitelist100327Version, versions: [whitelist100327Version],
}

const whitelist100328Version: HuggingFaceVersion = {
  id: -10000444, name: "config", baseModel: "Other",
  images: [{"url": "https://cdn-thumbnails.huggingface.co/social-thumbnails/models/Intel/dpt-hybrid-midas.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "d469783f4a0bbfdbdafb9af7b193480ce9d87c5687984056ccc3738e5367ca66"},
  file: {
    url: "https://huggingface.co/Intel/dpt-hybrid-midas/resolve/main/config.json",
    filename: "config.json",
    modelType: "controlnet",
    architecture: "unknown",
    sizeBytes: 9876,
    sha256: "d469783f4a0bbfdbdafb9af7b193480ce9d87c5687984056ccc3738e5367ca66",
    directory: "{workspace}/.cache/huggingface/hub/models--Intel--dpt-hybrid-midas/snapshots/11eaf7a1cf4bd70740697dbc216f98980c0aeb03",
    isModel: false,
    source: "huggingface",
  },
}
const whitelist100328Model: HuggingFaceModel = {
  id: -100328, name: "MiDaS 模型配置", type: "Detector",
  metrics: {"downloadCount": 621202, "thumbsUpCount": 110}, images: whitelist100328Version.images,
  user: {"username": "Intel"}, sourceUrl: "https://huggingface.co/Intel/dpt-hybrid-midas",
  description: {"zh": "MiDaS DPT Hybrid 模型配置，与检测权重配套。", "en": "MiDaS DPT Hybrid model configuration, paired with the estimator weights."},
  version: whitelist100328Version, versions: [whitelist100328Version],
}

const whitelist100329Version: HuggingFaceVersion = {
  id: -10000445, name: "preprocessor", baseModel: "Other",
  images: [{"url": "https://cdn-thumbnails.huggingface.co/social-thumbnails/models/Intel/dpt-hybrid-midas.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "4da22e615634b6316e2564136943b8550ebaa77d4e300004e8a7e99c92b68c6a"},
  file: {
    url: "https://huggingface.co/Intel/dpt-hybrid-midas/resolve/main/preprocessor_config.json",
    filename: "preprocessor_config.json",
    modelType: "controlnet",
    architecture: "unknown",
    sizeBytes: 382,
    sha256: "4da22e615634b6316e2564136943b8550ebaa77d4e300004e8a7e99c92b68c6a",
    directory: "{workspace}/.cache/huggingface/hub/models--Intel--dpt-hybrid-midas/snapshots/11eaf7a1cf4bd70740697dbc216f98980c0aeb03",
    isModel: false,
    source: "huggingface",
  },
}
const whitelist100329Model: HuggingFaceModel = {
  id: -100329, name: "MiDaS 预处理配置", type: "Detector",
  metrics: {"downloadCount": 621202, "thumbsUpCount": 110}, images: whitelist100329Version.images,
  user: {"username": "Intel"}, sourceUrl: "https://huggingface.co/Intel/dpt-hybrid-midas",
  description: {"zh": "MiDaS DPT Hybrid 图像预处理配置，与检测权重配套。", "en": "MiDaS DPT Hybrid image processor configuration, paired with the estimator weights."},
  version: whitelist100329Version, versions: [whitelist100329Version],
}

const whitelist100330Version: HuggingFaceVersion = {
  id: -10000446, name: "V6 XL", baseModel: "Pony",
  images: [{"url": "https://cdn-uploads.huggingface.co/production/uploads/663e3e78c719b0b8a386f24e/svjfriQM5OzWep-os7u1W.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "67ab2fd8ec439a89b3fedb15cc65f54336af163c7eb5e4f2acc98f090a29b0b3"},
  file: {
    url: "https://huggingface.co/LyliaEngine/Pony_Diffusion_V6_XL/resolve/main/ponyDiffusionV6XL_v6StartWithThisOne.safetensors",
    filename: "ponyDiffusionV6XL_v6StartWithThisOne.safetensors",
    modelType: "checkpoints",
    architecture: "pony",
    sizeBytes: 6938041050,
    sha256: "67ab2fd8ec439a89b3fedb15cc65f54336af163c7eb5e4f2acc98f090a29b0b3",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100330Model: HuggingFaceModel = {
  id: -100330, name: "Pony Diffusion V6 XL", type: "Checkpoint",
  metrics: {"downloadCount": 310069, "thumbsUpCount": 222}, images: whitelist100330Version.images,
  user: {"username": "LyliaEngine"}, sourceUrl: "https://huggingface.co/LyliaEngine/Pony_Diffusion_V6_XL",
  description: {"zh": "Pony Diffusion V6 XL 官方基础模型，基于 SDXL 微调的二次元与多角色生成底模，原生支持 score 质量标签与 Danbooru 标签。", "en": "Pony Diffusion V6 XL official base checkpoint fine-tuned from SDXL with native score quality tags and Danbooru tag support."},
  version: whitelist100330Version, versions: [whitelist100330Version],
}

const whitelist100331Version: HuggingFaceVersion = {
  id: -10000447, name: "v0.1", baseModel: "Illustrious",
  images: [{"url": "https://cdn-uploads.huggingface.co/production/uploads/65eea2d62cc24ebc6dbe16c0/dXvGxUKjcsqzt_gDWc9FU.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "3e15ba00387db678ab4a099f75771c4f5ac67fda9e7100a01d263eaf30145aa9"},
  file: {
    url: "https://huggingface.co/OnomaAIResearch/Illustrious-xl-early-release-v0/resolve/main/Illustrious-XL-v0.1.safetensors",
    filename: "Illustrious-XL-v0.1.safetensors",
    modelType: "checkpoints",
    architecture: "illustrious",
    sizeBytes: 6938040760,
    sha256: "3e15ba00387db678ab4a099f75771c4f5ac67fda9e7100a01d263eaf30145aa9",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100331Model: HuggingFaceModel = {
  id: -100331, name: "Illustrious XL v0.1", type: "Checkpoint",
  metrics: {"downloadCount": 169960, "thumbsUpCount": 437}, images: whitelist100331Version.images,
  user: {"username": "OnomaAIResearch"}, sourceUrl: "https://huggingface.co/OnomaAIResearch/Illustrious-xl-early-release-v0",
  description: {"zh": "OnomaAI 官方 Illustrious XL v0.1 基础模型，针对动漫插画与 Danbooru 标签体系深度训练。", "en": "Official OnomaAI Illustrious XL v0.1 base checkpoint trained for anime illustration and Danbooru tag prompting."},
  version: whitelist100331Version, versions: [whitelist100331Version],
}

const whitelist100332Version: HuggingFaceVersion = {
  id: -10000448, name: "v1.0", baseModel: "Illustrious",
  images: [{"url": "https://image.civitai.com/xG1nkqKTMzGDvpLrqFT7WA/2f1abb9d-f8cd-4b0c-9304-461c3ee301e8/width=550/57120893.jpeg", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "735cf3fefcbdc4f7817f53247e38b836ffd27c7641af6d8daa21d245242cb4bd"},
  file: {
    url: "https://huggingface.co/OnomaAIResearch/Illustrious-XL-v1.0/resolve/main/Illustrious-XL-v1.0.safetensors",
    filename: "Illustrious-XL-v1.0.safetensors",
    modelType: "checkpoints",
    architecture: "illustrious",
    sizeBytes: 6938040736,
    sha256: "735cf3fefcbdc4f7817f53247e38b836ffd27c7641af6d8daa21d245242cb4bd",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100332Model: HuggingFaceModel = {
  id: -100332, name: "Illustrious XL v1.0", type: "Checkpoint",
  metrics: {"downloadCount": 0, "thumbsUpCount": 47}, images: whitelist100332Version.images,
  user: {"username": "OnomaAIResearch"}, sourceUrl: "https://huggingface.co/OnomaAIResearch/Illustrious-XL-v1.0",
  description: {"zh": "OnomaAI 官方 Illustrious XL v1.0 正式版主权重，增强多分辨率与自然语言混合提示能力。", "en": "Official OnomaAI Illustrious XL v1.0 checkpoint with improved multi-resolution and hybrid natural-language prompting."},
  version: whitelist100332Version, versions: [whitelist100332Version],
}

const whitelist100333Version: HuggingFaceVersion = {
  id: -10000449, name: "v1.1", baseModel: "Illustrious",
  images: [{"url": "https://image.civitai.com/xG1nkqKTMzGDvpLrqFT7WA/6e6a04eb-d884-4759-97a8-1fc0a5278fb6/width=550/58405067.jpeg", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "536863e9f0c13b0ce834e2f8a19ada425ee4f722c0ad3d0051ec7e6adaa8156c"},
  file: {
    url: "https://huggingface.co/OnomaAIResearch/Illustrious-XL-v1.1/resolve/main/Illustrious-XL-v1.1.safetensors",
    filename: "Illustrious-XL-v1.1.safetensors",
    modelType: "checkpoints",
    architecture: "illustrious",
    sizeBytes: 6938040728,
    sha256: "536863e9f0c13b0ce834e2f8a19ada425ee4f722c0ad3d0051ec7e6adaa8156c",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100333Model: HuggingFaceModel = {
  id: -100333, name: "Illustrious XL v1.1", type: "Checkpoint",
  metrics: {"downloadCount": 0, "thumbsUpCount": 91}, images: whitelist100333Version.images,
  user: {"username": "OnomaAIResearch"}, sourceUrl: "https://huggingface.co/OnomaAIResearch/Illustrious-XL-v1.1",
  description: {"zh": "OnomaAI 官方 Illustrious XL v1.1 主权重，优化线条质感与色彩对比度。", "en": "Official OnomaAI Illustrious XL v1.1 checkpoint with refined linework and color contrast."},
  version: whitelist100333Version, versions: [whitelist100333Version],
}

const whitelist100334Version: HuggingFaceVersion = {
  id: -10000450, name: "v2.0", baseModel: "Illustrious",
  images: [{"url": "https://cdn-uploads.huggingface.co/production/uploads/63398de08f27255b6b50081a/knyLuPlgUHm1ylRQaxrnx.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "c2a1a3eaa13d4c107dc7e00c3fe830cab427aa026362740ea094745b3422a331"},
  file: {
    url: "https://huggingface.co/OnomaAIResearch/Illustrious-XL-v2.0/resolve/main/Illustrious-XL-v2.0.safetensors",
    filename: "Illustrious-XL-v2.0.safetensors",
    modelType: "checkpoints",
    architecture: "illustrious",
    sizeBytes: 6938040674,
    sha256: "c2a1a3eaa13d4c107dc7e00c3fe830cab427aa026362740ea094745b3422a331",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100334Model: HuggingFaceModel = {
  id: -100334, name: "Illustrious XL v2.0", type: "Checkpoint",
  metrics: {"downloadCount": 0, "thumbsUpCount": 240}, images: whitelist100334Version.images,
  user: {"username": "OnomaAIResearch"}, sourceUrl: "https://huggingface.co/OnomaAIResearch/Illustrious-XL-v2.0",
  description: {"zh": "OnomaAI 官方 Illustrious XL v2.0 主权重，扩展至更高分辨率与最新角色画风知识。", "en": "Official OnomaAI Illustrious XL v2.0 checkpoint with expanded resolution and updated character/style knowledge."},
  version: whitelist100334Version, versions: [whitelist100334Version],
}

const whitelist100335Version: HuggingFaceVersion = {
  id: -10000451, name: "Epsilon 1.1", baseModel: "NoobAI",
  images: [{"url": "https://image.civitai.com/xG1nkqKTMzGDvpLrqFT7WA/b63678b1-200c-4216-9b66-49a7fb4d20bf/width=550/42997451.jpeg", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "6681e8e4b134c81f16533acedb0d406d7e5e366e1624b4105178c64d00b05d51"},
  file: {
    url: "https://huggingface.co/Laxhar/noobai-XL-1.1/resolve/main/NoobAI-XL-v1.1.safetensors",
    filename: "NoobAI-XL-v1.1.safetensors",
    modelType: "checkpoints",
    architecture: "noobai",
    sizeBytes: 7105349958,
    sha256: "6681e8e4b134c81f16533acedb0d406d7e5e366e1624b4105178c64d00b05d51",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100335Model: HuggingFaceModel = {
  id: -100335, name: "NoobAI XL Epsilon 1.1", type: "Checkpoint",
  metrics: {"downloadCount": 522772, "thumbsUpCount": 198}, images: whitelist100335Version.images,
  user: {"username": "Laxhar"}, sourceUrl: "https://huggingface.co/Laxhar/noobai-XL-1.1",
  description: {"zh": "Laxhar Lab 官方 NoobAI-XL Epsilon-pred 1.1 主权重，基于完整 Danbooru 与 e621 数据集训练。", "en": "Official Laxhar Lab NoobAI-XL Epsilon-pred 1.1 checkpoint trained on full Danbooru and e621 datasets."},
  version: whitelist100335Version, versions: [whitelist100335Version],
}

const whitelist100336Version: HuggingFaceVersion = {
  id: -10000452, name: "V-Pred 1.0", baseModel: "NoobAI",
  images: [{"url": "https://image.civitai.com/xG1nkqKTMzGDvpLrqFT7WA/1d2e5702-a618-40e2-b83e-26569a753b0d/width=550/46921472.jpeg", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "ea349eeae87ca8d25ba902c93810f7ca83e5c82f920edf12f273af004ae02819"},
  file: {
    url: "https://huggingface.co/Laxhar/noobai-XL-Vpred-1.0/resolve/main/NoobAI-XL-Vpred-v1.0.safetensors",
    filename: "NoobAI-XL-Vpred-v1.0.safetensors",
    modelType: "checkpoints",
    architecture: "noobai",
    sizeBytes: 7105350110,
    sha256: "ea349eeae87ca8d25ba902c93810f7ca83e5c82f920edf12f273af004ae02819",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100336Model: HuggingFaceModel = {
  id: -100336, name: "NoobAI XL V-Pred 1.0", type: "Checkpoint",
  metrics: {"downloadCount": 74024, "thumbsUpCount": 76}, images: whitelist100336Version.images,
  user: {"username": "Laxhar"}, sourceUrl: "https://huggingface.co/Laxhar/noobai-XL-Vpred-1.0",
  description: {"zh": "Laxhar Lab 官方 NoobAI-XL V-Pred 1.0 主权重，采用 v-prediction 参数化与零终端信噪比训练，色彩动态范围更广。", "en": "Official Laxhar Lab NoobAI-XL V-Pred 1.0 checkpoint using v-prediction parameterization for wider dynamic range and color depth."},
  version: whitelist100336Version, versions: [whitelist100336Version],
}

const whitelist100337Version: HuggingFaceVersion = {
  id: -10000453, name: "Raw FP8", baseModel: "Krea 2",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/output/image_krea2_turbo_t2i.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "48cd5d6c100297968349b41a8e77c6591d1dac18a215807f5f25f59e5c54cd61"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Krea-2/resolve/main/diffusion_models/krea2_raw_fp8_scaled.safetensors",
    filename: "krea2_raw_fp8_scaled.safetensors",
    modelType: "diffusion_models",
    architecture: "krea2",
    sizeBytes: 13141730784,
    sha256: "48cd5d6c100297968349b41a8e77c6591d1dac18a215807f5f25f59e5c54cd61",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100337Model: HuggingFaceModel = {
  id: -100337, name: "Krea 2 Raw FP8", type: "DiffusionModel",
  metrics: {"downloadCount": 4068766, "thumbsUpCount": 776}, images: whitelist100337Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Krea-2",
  description: {"zh": "Krea 2 Raw 标准非蒸馏文生图主模型 FP8 量化版，适合高细节多步采样。", "en": "Krea 2 Raw non-distilled base text-to-image model in FP8 quantization for high-detail multi-step sampling."},
  version: whitelist100337Version, versions: [whitelist100337Version],
}

const whitelist100338Version: HuggingFaceVersion = {
  id: -10000454, name: "Raw INT8", baseModel: "Krea 2",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/output/image_krea2_turbo_t2i_int8.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "5585a4a38c4bcfb6fde2d480a4aa6edf7f665721ebde56d30662c35a45f5fa5c"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Krea-2/resolve/main/diffusion_models/krea2_raw_int8_convrot.safetensors",
    filename: "krea2_raw_int8_convrot.safetensors",
    modelType: "diffusion_models",
    architecture: "krea2",
    sizeBytes: 13492686496,
    sha256: "5585a4a38c4bcfb6fde2d480a4aa6edf7f665721ebde56d30662c35a45f5fa5c",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100338Model: HuggingFaceModel = {
  id: -100338, name: "Krea 2 Raw INT8", type: "DiffusionModel",
  metrics: {"downloadCount": 4068766, "thumbsUpCount": 776}, images: whitelist100338Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Krea-2",
  description: {"zh": "Krea 2 Raw 标准非蒸馏文生图主模型 INT8 ConvRot 量化版。", "en": "Krea 2 Raw non-distilled base text-to-image model in INT8 ConvRot quantization."},
  version: whitelist100338Version, versions: [whitelist100338Version],
}

const whitelist100339Version: HuggingFaceVersion = {
  id: -10000455, name: "Raw BF16", baseModel: "Krea 2",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/output/image_krea2_turbo_t2i.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "f99bb0ff8e362b77342bc4994e0c50906fe7ef7074864b181b7d48d2fa6d03d7"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Krea-2/resolve/main/diffusion_models/krea2_raw_bf16.safetensors",
    filename: "krea2_raw_bf16.safetensors",
    modelType: "diffusion_models",
    architecture: "krea2",
    sizeBytes: 26283332608,
    sha256: "f99bb0ff8e362b77342bc4994e0c50906fe7ef7074864b181b7d48d2fa6d03d7",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100339Model: HuggingFaceModel = {
  id: -100339, name: "Krea 2 Raw BF16", type: "DiffusionModel",
  metrics: {"downloadCount": 4068766, "thumbsUpCount": 776}, images: whitelist100339Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Krea-2",
  description: {"zh": "Krea 2 Raw 标准非蒸馏文生图主模型 BF16 全精度版。", "en": "Krea 2 Raw non-distilled base text-to-image model in full BF16 precision."},
  version: whitelist100339Version, versions: [whitelist100339Version],
}

const whitelist100340Version: HuggingFaceVersion = {
  id: -10000456, name: "BF16", baseModel: "Flux.2 Klein 9B",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2_klein_text_to_image-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "0975d6b77b5f510b99547d6724a208e36527df654e8f6134f59ece3f9f30da58"},
  file: {
    url: "https://huggingface.co/unsloth/FLUX.2-klein-9B/resolve/main/flux-2-klein-9b.safetensors",
    filename: "flux-2-klein-9b.safetensors",
    modelType: "diffusion_models",
    architecture: "flux2_klein9b",
    sizeBytes: 18157185168,
    sha256: "0975d6b77b5f510b99547d6724a208e36527df654e8f6134f59ece3f9f30da58",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100340Model: HuggingFaceModel = {
  id: -100340, name: "Flux 2 Klein 9B", type: "DiffusionModel",
  metrics: {"downloadCount": 23672, "thumbsUpCount": 6}, images: whitelist100340Version.images,
  user: {"username": "unsloth"}, sourceUrl: "https://huggingface.co/unsloth/FLUX.2-klein-9B",
  description: {"zh": "Flux.2 Klein 9B 蒸馏版文生图与参考编辑主权重（免门控同源镜像）。", "en": "Flux.2 Klein 9B distilled text-to-image and reference editing weights (ungated mirror)."},
  version: whitelist100340Version, versions: [whitelist100340Version],
}

const whitelist100341Version: HuggingFaceVersion = {
  id: -10000457, name: "Base BF16", baseModel: "Flux.2 Klein 9B",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2_klein_text_to_image-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "4a54fad7f5f741b99eee217198daac20b8d8e515e2a1f5b064fd51cf074f95bd"},
  file: {
    url: "https://huggingface.co/unsloth/FLUX.2-klein-base-9B/resolve/main/flux-2-klein-base-9b.safetensors",
    filename: "flux-2-klein-base-9b.safetensors",
    modelType: "diffusion_models",
    architecture: "flux2_klein9b",
    sizeBytes: 18157185168,
    sha256: "4a54fad7f5f741b99eee217198daac20b8d8e515e2a1f5b064fd51cf074f95bd",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100341Model: HuggingFaceModel = {
  id: -100341, name: "Flux 2 Klein Base 9B", type: "DiffusionModel",
  metrics: {"downloadCount": 11646, "thumbsUpCount": 4}, images: whitelist100341Version.images,
  user: {"username": "unsloth"}, sourceUrl: "https://huggingface.co/unsloth/FLUX.2-klein-base-9B",
  description: {"zh": "Flux.2 Klein Base 9B 标准非蒸馏文生图主权重（免门控同源镜像）。", "en": "Flux.2 Klein Base 9B non-distilled base text-to-image weights (ungated mirror)."},
  version: whitelist100341Version, versions: [whitelist100341Version],
}

const whitelist100342Version: HuggingFaceVersion = {
  id: -10000458, name: "INT8 ConvRot", baseModel: "MiniMax H3 Image",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_minimax_h3_image_t2i-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "83eb140f1ff95c068f8a6886e6d3f3d0d4ab2e07bb2fe6d2ef992a51146ee622"},
  file: {
    url: "https://huggingface.co/Comfy-Org/MiniMax-H3-Image/resolve/main/diffusion_models/minimax_h3_image_pruned_int8_convrot.safetensors",
    filename: "minimax_h3_image_pruned_int8_convrot.safetensors",
    modelType: "diffusion_models",
    directory: "{ComfyUI}/models/diffusion_models",
    architecture: "minimax_h3_image",
    sizeBytes: 20979314802,
    sha256: "83eb140f1ff95c068f8a6886e6d3f3d0d4ab2e07bb2fe6d2ef992a51146ee622",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100342Model: HuggingFaceModel = {
  id: -100342, name: "MiniMax H3 Image INT8 ConvRot", type: "DiffusionModel",
  metrics: {"downloadCount": 4887805, "thumbsUpCount": 807}, images: whitelist100342Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/MiniMax-H3-Image",
  description: {"zh": "MiniMax H3 Image 文生图与多图编辑，剪枝 INT8 ConvRot 量化版，官方推荐档。", "en": "MiniMax H3 Image text-to-image and multi-reference editing, pruned INT8 ConvRot quantization (official recommended)."},
  version: whitelist100342Version, versions: [whitelist100342Version],
}

const whitelist100343Version: HuggingFaceVersion = {
  id: -10000459, name: "W4A8", baseModel: "MiniMax H3 Image",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_minimax_h3_image_edit-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "517cc19b85348386f4df7c806dce80d839d0899e7cdaa3e1dbb09de964381dbb"},
  file: {
    url: "https://huggingface.co/Comfy-Org/MiniMax-H3-Image/resolve/main/diffusion_models/minimax_h3_image_pruned_w4a8.safetensors",
    filename: "minimax_h3_image_pruned_w4a8.safetensors",
    modelType: "diffusion_models",
    directory: "{ComfyUI}/models/diffusion_models",
    architecture: "minimax_h3_image",
    sizeBytes: 12549794530,
    sha256: "517cc19b85348386f4df7c806dce80d839d0899e7cdaa3e1dbb09de964381dbb",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100343Model: HuggingFaceModel = {
  id: -100343, name: "MiniMax H3 Image W4A8", type: "DiffusionModel",
  metrics: {"downloadCount": 4887805, "thumbsUpCount": 807}, images: whitelist100343Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/MiniMax-H3-Image",
  description: {"zh": "MiniMax H3 Image 文生图与多图编辑，剪枝 W4A8 轻量化版，低显存与内存友好。", "en": "MiniMax H3 Image text-to-image and multi-reference editing, pruned W4A8 lightweight quantization."},
  version: whitelist100343Version, versions: [whitelist100343Version],
}

const whitelist100344Version: HuggingFaceVersion = {
  id: -10000460, name: "BF16", baseModel: "MiniMax H3 Image",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_minimax_h3_image_character_swap-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "a767f5325db019588b3491a93d80288d336c826a7aeb87bec67675e554367222"},
  file: {
    url: "https://huggingface.co/Comfy-Org/MiniMax-H3-Image/resolve/main/diffusion_models/minimax_h3_image_pruned_bf16.safetensors",
    filename: "minimax_h3_image_pruned_bf16.safetensors",
    modelType: "diffusion_models",
    directory: "{ComfyUI}/models/diffusion_models",
    architecture: "minimax_h3_image",
    sizeBytes: 40234657162,
    sha256: "a767f5325db019588b3491a93d80288d336c826a7aeb87bec67675e554367222",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100344Model: HuggingFaceModel = {
  id: -100344, name: "MiniMax H3 Image BF16", type: "DiffusionModel",
  metrics: {"downloadCount": 4887805, "thumbsUpCount": 807}, images: whitelist100344Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/MiniMax-H3-Image",
  description: {"zh": "MiniMax H3 Image 文生图与多图编辑，剪枝 BF16 全精度权重。", "en": "MiniMax H3 Image text-to-image and multi-reference editing, pruned BF16 full-precision weights."},
  version: whitelist100344Version, versions: [whitelist100344Version],
}

const whitelist100345Version: HuggingFaceVersion = {
  id: -10000461, name: "FP16", baseModel: "MiniMax H3 Image",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/api_minimax_h3_image_t2i-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "d80e9c2e5cfc9844869961ff5a58c9a9e52182df6bfb30b26018dd7f348721af"},
  file: {
    url: "https://huggingface.co/Comfy-Org/MiniMax-H3-Image/resolve/main/vae/minimax_h3_image_vae_fp16.safetensors",
    filename: "minimax_h3_image_vae_fp16.safetensors",
    modelType: "vae",
    directory: "{ComfyUI}/models/vae",
    architecture: "minimax_h3_image",
    sizeBytes: 1168505312,
    sha256: "d80e9c2e5cfc9844869961ff5a58c9a9e52182df6bfb30b26018dd7f348721af",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100345Model: HuggingFaceModel = {
  id: -100345, name: "MiniMax H3 Image VAE", type: "VAE",
  metrics: {"downloadCount": 4887805, "thumbsUpCount": 807}, images: whitelist100345Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/MiniMax-H3-Image",
  description: {"zh": "MiniMax H3 Image 专用图像编解码器 VAE，FP16 权重。", "en": "Dedicated image VAE for MiniMax H3 Image, FP16 weights."},
  version: whitelist100345Version, versions: [whitelist100345Version],
}

const whitelist100346Version: HuggingFaceVersion = {
  id: -10000462, name: "INT8 ConvRot", baseModel: "MiniMax H3",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_minimax_h3_t2i-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "bc2ced0fbea64757fa9acddccfc0b3f4819d1dcf1da6c124d690d368be283923"},
  file: {
    url: "https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/text_encoders/qwen3vl_32b_minimax_h3_int8_convrot.safetensors",
    filename: "qwen3vl_32b_minimax_h3_int8_convrot.safetensors",
    modelType: "text_encoders",
    directory: "{ComfyUI}/models/text_encoders",
    architecture: "minimax_h3",
    sizeBytes: 27141342152,
    sha256: "bc2ced0fbea64757fa9acddccfc0b3f4819d1dcf1da6c124d690d368be283923",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100346Model: HuggingFaceModel = {
  id: -100346, name: "MiniMax H3 Qwen3-VL 32B TE INT8 ConvRot", type: "TextEncoder",
  metrics: {"downloadCount": 33581705, "thumbsUpCount": 2892}, images: whitelist100346Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/MiniMax-H3",
  description: {"zh": "MiniMax H3 文本编码器 (Qwen3-VL 32B) INT8 ConvRot 量化版，图像与视频架构通用。", "en": "MiniMax H3 Qwen3-VL 32B text encoder in INT8 ConvRot quantization, shared by H3 Image and Video."},
  version: whitelist100346Version, versions: [whitelist100346Version],
}

const whitelist100347Version: HuggingFaceVersion = {
  id: -10000463, name: "INT8 ConvRot", baseModel: "MiniMax H3",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_minimax_h3_i2v_continuation-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "52a2c8c73583c86e4f41cdcce3a6ad0ea562987bc0bf3d60a0cef5f5c8e60c0e"},
  file: {
    url: "https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/vae/minimax_h3_video_vae_int8_convrot.safetensors",
    filename: "minimax_h3_video_vae_int8_convrot.safetensors",
    modelType: "vae",
    directory: "{ComfyUI}/models/vae",
    architecture: "minimax_h3",
    sizeBytes: 2811065184,
    sha256: "52a2c8c73583c86e4f41cdcce3a6ad0ea562987bc0bf3d60a0cef5f5c8e60c0e",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100347Model: HuggingFaceModel = {
  id: -100347, name: "MiniMax H3 Video VAE INT8", type: "VAE",
  metrics: {"downloadCount": 33581705, "thumbsUpCount": 2892}, images: whitelist100347Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/MiniMax-H3",
  description: {"zh": "MiniMax H3 视频编解码器 VAE，INT8 ConvRot 轻量量化版。", "en": "MiniMax H3 video VAE in INT8 ConvRot lightweight quantization."},
  version: whitelist100347Version, versions: [whitelist100347Version],
}

const whitelist100348Version: HuggingFaceVersion = {
  id: -10000464, name: "FP4 Mixed", baseModel: "ZImageTurbo",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_z_image_turbo_int8-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "7ca32dcf07dfe7692945d80fff86e3a74cb83c6206b9b223ac6836b939bb85d6"},
  file: {
    url: "https://huggingface.co/Comfy-Org/z_image_turbo/resolve/main/split_files/text_encoders/qwen_3_4b_fp4_mixed.safetensors",
    filename: "qwen_3_4b_fp4_mixed.safetensors",
    modelType: "text_encoders",
    directory: "{ComfyUI}/models/text_encoders",
    architecture: "zimage",
    sizeBytes: 3479416193,
    sha256: "7ca32dcf07dfe7692945d80fff86e3a74cb83c6206b9b223ac6836b939bb85d6",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100348Model: HuggingFaceModel = {
  id: -100348, name: "Qwen 3 4B FP4 Mixed", type: "TextEncoder",
  metrics: {"downloadCount": 10640388, "thumbsUpCount": 1066}, images: whitelist100348Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/z_image_turbo",
  description: {"zh": "Z-Image 文本编码器 (Qwen3-4B) FP4 混合量化轻量版。", "en": "Qwen3-4B text encoder for Z-Image in FP4 mixed quantization."},
  version: whitelist100348Version, versions: [whitelist100348Version],
}

const whitelist100349Version: HuggingFaceVersion = {
  id: -10000465, name: "FP4", baseModel: "Flux.2 Klein 4B",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2_text_to_image-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "3eab03a77adb0ee5304a4e677d5c10ac22f9049c1d7c894adca4f8bb39206ca8"},
  file: {
    url: "https://huggingface.co/Comfy-Org/flux2-klein-4B/resolve/main/split_files/text_encoders/qwen_3_4b_fp4_flux2.safetensors",
    filename: "qwen_3_4b_fp4_flux2.safetensors",
    modelType: "text_encoders",
    directory: "{ComfyUI}/models/text_encoders",
    architecture: "flux2_klein4b",
    sizeBytes: 3848213998,
    sha256: "3eab03a77adb0ee5304a4e677d5c10ac22f9049c1d7c894adca4f8bb39206ca8",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100349Model: HuggingFaceModel = {
  id: -100349, name: "Qwen 3 4B FP4 Flux 2", type: "TextEncoder",
  metrics: {"downloadCount": 1627487, "thumbsUpCount": 138}, images: whitelist100349Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/flux2-klein-4B",
  description: {"zh": "Flux 2 Klein 4B 文本编码器 (Qwen3-4B) FP4 轻量量化版。", "en": "Qwen3-4B text encoder for Flux 2 Klein 4B in FP4 quantization."},
  version: whitelist100349Version, versions: [whitelist100349Version],
}

const whitelist100350Version: HuggingFaceVersion = {
  id: -10000466, name: "FP4 Mixed", baseModel: "Flux.2 Klein 9B",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_flux2_text_to_image_9b-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "bbf16f981d98e16d080c566134814c4e9f6aadd0d0e1383c60bc44ba939d760d"},
  file: {
    url: "https://huggingface.co/Comfy-Org/flux2-klein-9B/resolve/main/split_files/text_encoders/qwen_3_8b_fp4mixed.safetensors",
    filename: "qwen_3_8b_fp4mixed.safetensors",
    modelType: "text_encoders",
    directory: "{ComfyUI}/models/text_encoders",
    architecture: "flux2_klein9b",
    sizeBytes: 6802593327,
    sha256: "bbf16f981d98e16d080c566134814c4e9f6aadd0d0e1383c60bc44ba939d760d",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100350Model: HuggingFaceModel = {
  id: -100350, name: "Qwen 3 8B FP4 Mixed", type: "TextEncoder",
  metrics: {"downloadCount": 800841, "thumbsUpCount": 270}, images: whitelist100350Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/flux2-klein-9B",
  description: {"zh": "Flux 2 Klein 9B 文本编码器 (Qwen3-8B) FP4 混合量化轻量版。", "en": "Qwen3-8B text encoder for Flux 2 Klein 9B in FP4 mixed quantization."},
  version: whitelist100350Version, versions: [whitelist100350Version],
}

const whitelist100351Version: HuggingFaceVersion = {
  id: -10000467, name: "INT8 ConvRot", baseModel: "Wan Video 2.2",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_14B_i2v-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "79e9ab4946df522669350682a59efd9d9cf4f5db84b2e6f7e4e56d3647247c57"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/text_encoders/umt5_xxl_int8_convrot.safetensors",
    filename: "umt5_xxl_int8_convrot.safetensors",
    modelType: "text_encoders",
    directory: "{ComfyUI}/models/text_encoders",
    architecture: "wan22",
    sizeBytes: 5690749617,
    sha256: "79e9ab4946df522669350682a59efd9d9cf4f5db84b2e6f7e4e56d3647247c57",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100351Model: HuggingFaceModel = {
  id: -100351, name: "UMT5-XXL INT8 ConvRot", type: "TextEncoder",
  metrics: {"downloadCount": 10639226, "thumbsUpCount": 1076}, images: whitelist100351Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged",
  description: {"zh": "Wan 2.2 文本编码器 (UMT5-XXL) INT8 ConvRot 轻量量化版。", "en": "UMT5-XXL text encoder for Wan 2.2 in INT8 ConvRot quantization."},
  version: whitelist100351Version, versions: [whitelist100351Version],
}

const whitelist100289Version: HuggingFaceVersion = {
  id: -10000389, name: "BF16", baseModel: "Qwen Image 2.1",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_2_1_t2i-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "89f4158d066cc33906a199fca85634f766892dd78f49b6698dabf187ac86c4bc"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1/resolve/main/diffusion_models/qwen_image_2.1_bf16.safetensors",
    filename: "qwen_image_2.1_bf16.safetensors",
    modelType: "diffusion_models",
    directory: "{ComfyUI}/models/diffusion_models",
    architecture: "qwen_image21",
    sizeBytes: 14230280616,
    sha256: "89f4158d066cc33906a199fca85634f766892dd78f49b6698dabf187ac86c4bc",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100289Model: HuggingFaceModel = {
  id: -100289, name: "Qwen Image 2.1 BF16", type: "DiffusionModel",
  metrics: {"downloadCount": 11386917, "thumbsUpCount": 1156}, images: whitelist100289Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1",
  description: {"zh": "Qwen Image 2.1 文生图与图像编辑，原生透明图像，BF16 权重", "en": "Qwen Image 2.1 generation and editing with native transparency, BF16 weights"},
  version: whitelist100289Version, versions: [whitelist100289Version],
}

const whitelist100290Version: HuggingFaceVersion = {
  id: -10000390, name: "INT8", baseModel: "Qwen Image 2.1",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_2_1_t2i-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "cb74113cb03faecd79611b01fd7fd642f0aa60d6f0b95086abee214d75eaa57d"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1/resolve/main/diffusion_models/qwen_image_2.1_int8_convrot.safetensors",
    filename: "qwen_image_2.1_int8_convrot.safetensors",
    modelType: "diffusion_models",
    directory: "{ComfyUI}/models/diffusion_models",
    architecture: "qwen_image21",
    sizeBytes: 7256783064,
    sha256: "cb74113cb03faecd79611b01fd7fd642f0aa60d6f0b95086abee214d75eaa57d",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100290Model: HuggingFaceModel = {
  id: -100290, name: "Qwen Image 2.1 INT8", type: "DiffusionModel",
  metrics: {"downloadCount": 11386917, "thumbsUpCount": 1156}, images: whitelist100290Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1",
  description: {"zh": "Qwen Image 2.1 文生图与图像编辑，INT8 ConvRot 量化", "en": "Qwen Image 2.1 generation and editing, INT8 ConvRot quantization"},
  version: whitelist100290Version, versions: [whitelist100290Version],
}

const whitelist100291Version: HuggingFaceVersion = {
  id: -10000391, name: "Turbo BF16", baseModel: "Qwen Image 2.1",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_2_1_t2i-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "8b74237a7f505773e2c66726fa696444b4c704585c93a347cff9044937f7914a"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1/resolve/main/diffusion_models/qwen_image_2.1_turbo_bf16.safetensors",
    filename: "qwen_image_2.1_turbo_bf16.safetensors",
    modelType: "diffusion_models",
    directory: "{ComfyUI}/models/diffusion_models",
    architecture: "qwen_image21",
    sizeBytes: 14230280616,
    sha256: "8b74237a7f505773e2c66726fa696444b4c704585c93a347cff9044937f7914a",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100291Model: HuggingFaceModel = {
  id: -100291, name: "Qwen Image 2.1 Turbo BF16", type: "DiffusionModel",
  metrics: {"downloadCount": 11386917, "thumbsUpCount": 1156}, images: whitelist100291Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1",
  description: {"zh": "Qwen Image 2.1 Turbo 8 步蒸馏模型，BF16 权重", "en": "Qwen Image 2.1 Turbo 8-step distilled model, BF16 weights"},
  version: whitelist100291Version, versions: [whitelist100291Version],
}

const whitelist100292Version: HuggingFaceVersion = {
  id: -10000392, name: "Turbo INT8", baseModel: "Qwen Image 2.1",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_2_1_t2i-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "8144a0182964aa8403ad6dbc011db837304167d235161b9aabaa8532e967314c"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1/resolve/main/diffusion_models/qwen_image_2.1_turbo_int8_convrot.safetensors",
    filename: "qwen_image_2.1_turbo_int8_convrot.safetensors",
    modelType: "diffusion_models",
    directory: "{ComfyUI}/models/diffusion_models",
    architecture: "qwen_image21",
    sizeBytes: 7256787829,
    sha256: "8144a0182964aa8403ad6dbc011db837304167d235161b9aabaa8532e967314c",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100292Model: HuggingFaceModel = {
  id: -100292, name: "Qwen Image 2.1 Turbo INT8", type: "DiffusionModel",
  metrics: {"downloadCount": 11386917, "thumbsUpCount": 1156}, images: whitelist100292Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1",
  description: {"zh": "Qwen Image 2.1 Turbo 8 步蒸馏模型，INT8 ConvRot 量化", "en": "Qwen Image 2.1 Turbo 8-step distilled model, INT8 ConvRot quantization"},
  version: whitelist100292Version, versions: [whitelist100292Version],
}

const whitelist100293Version: HuggingFaceVersion = {
  id: -10000393, name: "Turbo LoRA", baseModel: "Qwen Image 2.1",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_2_1_t2i-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "208dd43250e1e01467ba190572ae2e7107a7870ec1ff026bc65f791fa1e80e95"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1/resolve/main/loras/qwen_image_2.1_turbo_lora_avg_rank_178_bf16.safetensors",
    filename: "qwen_image_2.1_turbo_lora_avg_rank_178_bf16.safetensors",
    modelType: "loras",
    directory: "{ComfyUI}/models/loras",
    architecture: "qwen_image21",
    sizeBytes: 913314512,
    sha256: "208dd43250e1e01467ba190572ae2e7107a7870ec1ff026bc65f791fa1e80e95",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100293Model: HuggingFaceModel = {
  id: -100293, name: "Qwen Image 2.1 Turbo LoRA", type: "LORA",
  metrics: {"downloadCount": 11386917, "thumbsUpCount": 1156}, images: whitelist100293Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1",
  description: {"zh": "基础模型使用的 Turbo 加速 LoRA，搭配 Turbo 8 步采样序列", "en": "Turbo acceleration LoRA for the base model, used with the Turbo 8-step sampling schedule"},
  version: whitelist100293Version, versions: [whitelist100293Version],
}

const whitelist100294Version: HuggingFaceVersion = {
  id: -10000394, name: "Fun ControlNet Union BF16", baseModel: "Qwen Image 2.1",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_2_1_t2i-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "1f9dea8384ba167084f39f624908f1dbf2ea8a223bb4a8108a77dafa9b55bfe1"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1/resolve/main/model_patches/qwen_image_2.1_fun_controlnet_union_bf16.safetensors",
    filename: "qwen_image_2.1_fun_controlnet_union_bf16.safetensors",
    modelType: "model_patches",
    directory: "{ComfyUI}/models/model_patches",
    architecture: "qwen_image21",
    sizeBytes: 7550977992,
    sha256: "1f9dea8384ba167084f39f624908f1dbf2ea8a223bb4a8108a77dafa9b55bfe1",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100294Model: HuggingFaceModel = {
  id: -100294, name: "Qwen Image 2.1 Fun ControlNet Union BF16", type: "ControlNet",
  metrics: {"downloadCount": 11386917, "thumbsUpCount": 1156}, images: whitelist100294Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1",
  description: {"zh": "Qwen Image 2.1 Fun 联合控制补丁，BF16，存放于 model_patches", "en": "Qwen Image 2.1 Fun union control patch, BF16, stored in model_patches"},
  version: whitelist100294Version, versions: [whitelist100294Version],
}

const whitelist100295Version: HuggingFaceVersion = {
  id: -10000395, name: "Fun ControlNet Union INT8", baseModel: "Qwen Image 2.1",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_2_1_t2i-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "07aa961570ac0e03d4ca936aecd76854d077a33cde69b5092399afba01b3715d"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1/resolve/main/model_patches/qwen_image_2.1_fun_controlnet_union_int8_convrot.safetensors",
    filename: "qwen_image_2.1_fun_controlnet_union_int8_convrot.safetensors",
    modelType: "model_patches",
    directory: "{ComfyUI}/models/model_patches",
    architecture: "qwen_image21",
    sizeBytes: 3779298944,
    sha256: "07aa961570ac0e03d4ca936aecd76854d077a33cde69b5092399afba01b3715d",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100295Model: HuggingFaceModel = {
  id: -100295, name: "Qwen Image 2.1 Fun ControlNet Union INT8", type: "ControlNet",
  metrics: {"downloadCount": 11386917, "thumbsUpCount": 1156}, images: whitelist100295Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1",
  description: {"zh": "Qwen Image 2.1 Fun 联合控制补丁，INT8，存放于 model_patches", "en": "Qwen Image 2.1 Fun union control patch, INT8, stored in model_patches"},
  version: whitelist100295Version, versions: [whitelist100295Version],
}

const whitelist100296Version: HuggingFaceVersion = {
  id: -10000396, name: "PE I2I INT8", baseModel: "Qwen 3.5",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_2_1_t2i-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "32707d01b427e488af252b95c551989aad59f9fec611a694f5db6bde7f0f1f6c"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1/resolve/main/text_encoders/qwen3.5_9b_qwen_image_2.1_pe_i2i.int8_convrot.safetensors",
    filename: "qwen3.5_9b_qwen_image_2.1_pe_i2i.int8_convrot.safetensors",
    modelType: "text_encoders",
    directory: "{ComfyUI}/models/text_encoders",
    architecture: "qwen35",
    sizeBytes: 9471072252,
    sha256: "32707d01b427e488af252b95c551989aad59f9fec611a694f5db6bde7f0f1f6c",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100296Model: HuggingFaceModel = {
  id: -100296, name: "Qwen Image 2.1 PE I2I INT8", type: "TextEncoder",
  metrics: {"downloadCount": 11386917, "thumbsUpCount": 1156}, images: whitelist100296Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1",
  description: {"zh": "图像编辑提示词扩写模型，供 ComfyUI Generate Text 节点使用", "en": "Image-editing prompt enhancer for the ComfyUI Generate Text node"},
  version: whitelist100296Version, versions: [whitelist100296Version],
}

const whitelist100297Version: HuggingFaceVersion = {
  id: -10000397, name: "PE I2I W4A8", baseModel: "Qwen 3.5",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_2_1_t2i-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "3c7c88f786f1bac5baf2c4b314fe28172cc03d93b29dfc8b445e85a655cbabb1"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1/resolve/main/text_encoders/qwen3.5_9b_qwen_image_2.1_pe_i2i_w4a8.safetensors",
    filename: "qwen3.5_9b_qwen_image_2.1_pe_i2i_w4a8.safetensors",
    modelType: "text_encoders",
    directory: "{ComfyUI}/models/text_encoders",
    architecture: "qwen35",
    sizeBytes: 6724090764,
    sha256: "3c7c88f786f1bac5baf2c4b314fe28172cc03d93b29dfc8b445e85a655cbabb1",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100297Model: HuggingFaceModel = {
  id: -100297, name: "Qwen Image 2.1 PE I2I W4A8", type: "TextEncoder",
  metrics: {"downloadCount": 11386917, "thumbsUpCount": 1156}, images: whitelist100297Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1",
  description: {"zh": "图像编辑提示词扩写模型，W4A8 轻量版", "en": "Image-editing prompt enhancer, lightweight W4A8 version"},
  version: whitelist100297Version, versions: [whitelist100297Version],
}

const whitelist100298Version: HuggingFaceVersion = {
  id: -10000398, name: "PE T2I INT8", baseModel: "Qwen 3.5",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_2_1_t2i-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "9182abae56fe05459840a86d22abd21f972061c92fce032630af680c8c5178d3"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1/resolve/main/text_encoders/qwen3.5_9b_qwen_image_2.1_pe_t2i.int8_convrot.safetensors",
    filename: "qwen3.5_9b_qwen_image_2.1_pe_t2i.int8_convrot.safetensors",
    modelType: "text_encoders",
    directory: "{ComfyUI}/models/text_encoders",
    architecture: "qwen35",
    sizeBytes: 9471072252,
    sha256: "9182abae56fe05459840a86d22abd21f972061c92fce032630af680c8c5178d3",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100298Model: HuggingFaceModel = {
  id: -100298, name: "Qwen Image 2.1 PE T2I INT8", type: "TextEncoder",
  metrics: {"downloadCount": 11386917, "thumbsUpCount": 1156}, images: whitelist100298Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1",
  description: {"zh": "文生图提示词扩写模型，供 ComfyUI Generate Text 节点使用", "en": "Text-to-image prompt enhancer for the ComfyUI Generate Text node"},
  version: whitelist100298Version, versions: [whitelist100298Version],
}

const whitelist100299Version: HuggingFaceVersion = {
  id: -10000399, name: "PE T2I W4A8", baseModel: "Qwen 3.5",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_2_1_t2i-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "bdc244869e71e91f9e66638dd85872d8906ac26ce24ef9f32fecbc488e6bc708"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1/resolve/main/text_encoders/qwen3.5_9b_qwen_image_2.1_pe_t2i_w4a8.safetensors",
    filename: "qwen3.5_9b_qwen_image_2.1_pe_t2i_w4a8.safetensors",
    modelType: "text_encoders",
    directory: "{ComfyUI}/models/text_encoders",
    architecture: "qwen35",
    sizeBytes: 6724090764,
    sha256: "bdc244869e71e91f9e66638dd85872d8906ac26ce24ef9f32fecbc488e6bc708",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100299Model: HuggingFaceModel = {
  id: -100299, name: "Qwen Image 2.1 PE T2I W4A8", type: "TextEncoder",
  metrics: {"downloadCount": 11386917, "thumbsUpCount": 1156}, images: whitelist100299Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1",
  description: {"zh": "文生图提示词扩写模型，W4A8 轻量版", "en": "Text-to-image prompt enhancer, lightweight W4A8 version"},
  version: whitelist100299Version, versions: [whitelist100299Version],
}

const whitelist100300Version: HuggingFaceVersion = {
  id: -10000400, name: "Qwen3-VL 8B BF16", baseModel: "Qwen Image 2.1",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_2_1_t2i-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "68bdc82bc1b66851162ae656225e7e2068166b603db19bd5d5a3b90eb12669a9"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1/resolve/main/text_encoders/qwen3vl_8b_bf16.safetensors",
    filename: "qwen3vl_8b_bf16.safetensors",
    modelType: "text_encoders",
    directory: "{ComfyUI}/models/text_encoders",
    architecture: "qwen_image21",
    sizeBytes: 17534334616,
    sha256: "68bdc82bc1b66851162ae656225e7e2068166b603db19bd5d5a3b90eb12669a9",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100300Model: HuggingFaceModel = {
  id: -100300, name: "Qwen3-VL 8B BF16", type: "TextEncoder",
  metrics: {"downloadCount": 11386917, "thumbsUpCount": 1156}, images: whitelist100300Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1",
  description: {"zh": "Qwen Image 2.1 配套视觉语言编码器，BF16 完整档", "en": "Qwen Image 2.1 vision-language encoder, full BF16 tier"},
  version: whitelist100300Version, versions: [whitelist100300Version],
}

const whitelist100301Version: HuggingFaceVersion = {
  id: -10000401, name: "Qwen3-VL 8B INT8", baseModel: "Qwen Image 2.1",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_2_1_t2i-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "8bfd0f6e12abf2d2d697ecc888e5e90b0d6741d6708f05799f53afa560452e8f"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1/resolve/main/text_encoders/qwen3vl_8b_int8_convrot.safetensors",
    filename: "qwen3vl_8b_int8_convrot.safetensors",
    modelType: "text_encoders",
    directory: "{ComfyUI}/models/text_encoders",
    architecture: "qwen_image21",
    sizeBytes: 9350798360,
    sha256: "8bfd0f6e12abf2d2d697ecc888e5e90b0d6741d6708f05799f53afa560452e8f",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100301Model: HuggingFaceModel = {
  id: -100301, name: "Qwen3-VL 8B INT8", type: "TextEncoder",
  metrics: {"downloadCount": 11386917, "thumbsUpCount": 1156}, images: whitelist100301Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1",
  description: {"zh": "Qwen Image 2.1 配套视觉语言编码器，INT8 标准档", "en": "Qwen Image 2.1 vision-language encoder, standard INT8 tier"},
  version: whitelist100301Version, versions: [whitelist100301Version],
}

const whitelist100302Version: HuggingFaceVersion = {
  id: -10000402, name: "Qwen3-VL 8B W4A8", baseModel: "Qwen Image 2.1",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_2_1_t2i-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "7754425e55e7bea2bfde4dde59a4cc236cb44e5ee9c215ea66ef8d47012824eb"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1/resolve/main/text_encoders/qwen3vl_8b_w4a8.safetensors",
    filename: "qwen3vl_8b_w4a8.safetensors",
    modelType: "text_encoders",
    directory: "{ComfyUI}/models/text_encoders",
    architecture: "qwen_image21",
    sizeBytes: 6312105364,
    sha256: "7754425e55e7bea2bfde4dde59a4cc236cb44e5ee9c215ea66ef8d47012824eb",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100302Model: HuggingFaceModel = {
  id: -100302, name: "Qwen3-VL 8B W4A8", type: "TextEncoder",
  metrics: {"downloadCount": 11386917, "thumbsUpCount": 1156}, images: whitelist100302Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1",
  description: {"zh": "Qwen Image 2.1 配套视觉语言编码器，W4A8 轻量档", "en": "Qwen Image 2.1 vision-language encoder, lightweight W4A8 tier"},
  version: whitelist100302Version, versions: [whitelist100302Version],
}

const whitelist100303Version: HuggingFaceVersion = {
  id: -10000403, name: "VAE BF16", baseModel: "Qwen Image 2.1",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_2_1_t2i-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "bb21f7473051e1ac368515dd3f2e15cd44d7a11748ee8823e1ddca3e4876b7c9"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1/resolve/main/vae/qwen_image_2.1_vae_bf16.safetensors",
    filename: "qwen_image_2.1_vae_bf16.safetensors",
    modelType: "vae",
    directory: "{ComfyUI}/models/vae",
    architecture: "qwen_image21",
    sizeBytes: 675509688,
    sha256: "bb21f7473051e1ac368515dd3f2e15cd44d7a11748ee8823e1ddca3e4876b7c9",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100303Model: HuggingFaceModel = {
  id: -100303, name: "Qwen Image 2.1 VAE BF16", type: "VAE",
  metrics: {"downloadCount": 11386917, "thumbsUpCount": 1156}, images: whitelist100303Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1",
  description: {"zh": "Qwen Image 2.1 专用 64 通道 RGBA VAE", "en": "Qwen Image 2.1 dedicated 64-channel RGBA VAE"},
  version: whitelist100303Version, versions: [whitelist100303Version],
}

const whitelist100284Version: HuggingFaceVersion = {
  id: -10000384, name: "v1", baseModel: "",
  images: [],
  trainedWords: [], hashes: {"SHA256": "5009aca786759dc78369abc666878ec7dd99167beaada28bf473fbaf1a68ac9a"},
  file: {
    source: "huggingface",
    url: "https://huggingface.co/fal/AuraSR-v2/resolve/main/config.json",
    directory: "{ComfyUI}/models/Aura-SR",
    filename: "config.json",
    sizeBytes: 222,
    sha256: "5009aca786759dc78369abc666878ec7dd99167beaada28bf473fbaf1a68ac9a",
    isModel: false,
    modelType: "auxiliary",
    architecture: "",
  },
}
const whitelist100284Model: HuggingFaceModel = {
  id: -100284, name: "AuraSR 配套配置", type: "Auxiliary",
  metrics: {"downloadCount": 0, "thumbsUpCount": 0}, images: whitelist100284Version.images,
  user: {"username": "huggingface"}, sourceUrl: "https://huggingface.co/fal/AuraSR-v2/resolve/main/config.json",
  description: {"zh": "AuraSR 配套配置", "en": "AuraSR 配套配置"},
  version: whitelist100284Version, versions: [whitelist100284Version],
}

const whitelist100285Version: HuggingFaceVersion = {
  id: -10000385, name: "v1", baseModel: "",
  images: [],
  trainedWords: [], hashes: {"SHA256": "ec2df62732614e57411cdcf32a23ffdf28910380d03139ee0f4fcbe91eb8c912"},
  file: {
    source: "meta",
    url: "https://dl.fbaipublicfiles.com/segment_anything/sam_vit_b_01ec64.pth",
    directory: "{ComfyUI}/models/sams",
    filename: "sam_vit_b_01ec64.pth",
    sizeBytes: 375042383,
    sha256: "ec2df62732614e57411cdcf32a23ffdf28910380d03139ee0f4fcbe91eb8c912",
    isModel: false,
    modelType: "auxiliary",
    architecture: "",
  },
}
const whitelist100285Model: HuggingFaceModel = {
  id: -100285, name: "SAM 精细掩码", type: "Auxiliary",
  metrics: {"downloadCount": 0, "thumbsUpCount": 0}, images: whitelist100285Version.images,
  user: {"username": "meta"}, sourceUrl: "https://dl.fbaipublicfiles.com/segment_anything/sam_vit_b_01ec64.pth",
  description: {"zh": "SAM 精细掩码", "en": "SAM 精细掩码"},
  version: whitelist100285Version, versions: [whitelist100285Version],
}

const whitelist100286Version: HuggingFaceVersion = {
  id: -10000386, name: "v1", baseModel: "",
  images: [],
  trainedWords: [], hashes: {"SHA256": "7860ae79de6c89a3c1eb72ae9a2756c0ccfbe04b7791bb5880afabd97855a411"},
  file: {
    source: "huggingface",
    url: "https://huggingface.co/yzd-v/DWPose/resolve/main/yolox_l.onnx",
    directory: "{ComfyUI}/custom_nodes/comfyui_controlnet_aux/ckpts/yzd-v/DWPose",
    filename: "yolox_l.onnx",
    sizeBytes: 216746733,
    sha256: "7860ae79de6c89a3c1eb72ae9a2756c0ccfbe04b7791bb5880afabd97855a411",
    isModel: false,
    modelType: "auxiliary",
    architecture: "",
  },
}
const whitelist100286Model: HuggingFaceModel = {
  id: -100286, name: "DWPose 人体检测", type: "Auxiliary",
  metrics: {"downloadCount": 0, "thumbsUpCount": 0}, images: whitelist100286Version.images,
  user: {"username": "huggingface"}, sourceUrl: "https://huggingface.co/yzd-v/DWPose/resolve/main/yolox_l.onnx",
  description: {"zh": "DWPose 人体检测", "en": "DWPose 人体检测"},
  version: whitelist100286Version, versions: [whitelist100286Version],
}

const whitelist100287Version: HuggingFaceVersion = {
  id: -10000387, name: "v1", baseModel: "",
  images: [],
  trainedWords: [], hashes: {"SHA256": "d86a0b2b59fddc0901a7076e9f59c9f8602602133ed72511c693fd11eea23d91"},
  file: {
    source: "huggingface",
    url: "https://huggingface.co/hr16/DWPose-TorchScript-BatchSize5/resolve/main/dw-ll_ucoco_384_bs5.torchscript.pt",
    directory: "{ComfyUI}/custom_nodes/comfyui_controlnet_aux/ckpts/hr16/DWPose-TorchScript-BatchSize5",
    filename: "dw-ll_ucoco_384_bs5.torchscript.pt",
    sizeBytes: 135059124,
    sha256: "d86a0b2b59fddc0901a7076e9f59c9f8602602133ed72511c693fd11eea23d91",
    isModel: false,
    modelType: "auxiliary",
    architecture: "",
  },
}
const whitelist100287Model: HuggingFaceModel = {
  id: -100287, name: "DWPose 姿态检测", type: "Auxiliary",
  metrics: {"downloadCount": 0, "thumbsUpCount": 0}, images: whitelist100287Version.images,
  user: {"username": "huggingface"}, sourceUrl: "https://huggingface.co/hr16/DWPose-TorchScript-BatchSize5/resolve/main/dw-ll_ucoco_384_bs5.torchscript.pt",
  description: {"zh": "DWPose 姿态检测", "en": "DWPose 姿态检测"},
  version: whitelist100287Version, versions: [whitelist100287Version],
}

const whitelist100288Version: HuggingFaceVersion = {
  id: -10000388, name: "v1", baseModel: "",
  images: [],
  trainedWords: [], hashes: {"SHA256": "a7ea19fa0ed99244e67b624c72b8580b7e9553043245905be58796a608eb9345"},
  file: {
    source: "huggingface",
    url: "https://huggingface.co/depth-anything/Depth-Anything-V2-Large/resolve/main/depth_anything_v2_vitl.pth",
    directory: "{ComfyUI}/custom_nodes/comfyui_controlnet_aux/ckpts/depth-anything/Depth-Anything-V2-Large",
    filename: "depth_anything_v2_vitl.pth",
    sizeBytes: 1341395338,
    sha256: "a7ea19fa0ed99244e67b624c72b8580b7e9553043245905be58796a608eb9345",
    isModel: false,
    modelType: "auxiliary",
    architecture: "",
  },
}
const whitelist100288Model: HuggingFaceModel = {
  id: -100288, name: "Depth Anything V2 深度检测", type: "Auxiliary",
  metrics: {"downloadCount": 0, "thumbsUpCount": 0}, images: whitelist100288Version.images,
  user: {"username": "huggingface"}, sourceUrl: "https://huggingface.co/depth-anything/Depth-Anything-V2-Large/resolve/main/depth_anything_v2_vitl.pth",
  description: {"zh": "Depth Anything V2 深度检测", "en": "Depth Anything V2 深度检测"},
  version: whitelist100288Version, versions: [whitelist100288Version],
}

const whitelist100352Version: HuggingFaceVersion = {
  id: -10000468, name: "v3", baseModel: "",
  images: [],
  trainedWords: [], hashes: {"SHA256": "9e768793060c7939b277ccb382783e8670e8a042d29d77aa736be0c8cc898bfc"},
  file: {
    source: "huggingface",
    url: "https://huggingface.co/SmilingWolf/wd-eva02-large-tagger-v3/resolve/main/model.onnx",
    directory: "{ComfyUI}/custom_nodes/ComfyUI-WD14-Tagger/models",
    filename: "wd-eva02-large-tagger-v3.onnx",
    sizeBytes: 1260435999,
    sha256: "9e768793060c7939b277ccb382783e8670e8a042d29d77aa736be0c8cc898bfc",
    isModel: false,
    modelType: "auxiliary",
    architecture: "",
  },
}
const whitelist100352Model: HuggingFaceModel = {
  id: -100352, name: "WD EVA02 Large v3 标签反推模型", type: "Auxiliary",
  metrics: {"downloadCount": 0, "thumbsUpCount": 0}, images: whitelist100352Version.images,
  user: {"username": "SmilingWolf"}, sourceUrl: "https://huggingface.co/SmilingWolf/wd-eva02-large-tagger-v3",
  description: {"zh": "WD14 EVA02 Large v3 标签反推模型", "en": "WD14 EVA02 Large v3 Tagger ONNX model"},
  version: whitelist100352Version, versions: [whitelist100352Version],
}

const whitelist100353Version: HuggingFaceVersion = {
  id: -10000469, name: "v3", baseModel: "",
  images: [],
  trainedWords: [], hashes: {"SHA256": "298633d94d0031d2081c0893f29c82eab7f0df00b08483ba8f29d1e979441217"},
  file: {
    source: "huggingface",
    url: "https://huggingface.co/SmilingWolf/wd-eva02-large-tagger-v3/resolve/main/selected_tags.csv",
    directory: "{ComfyUI}/custom_nodes/ComfyUI-WD14-Tagger/models",
    filename: "wd-eva02-large-tagger-v3.csv",
    sizeBytes: 308468,
    sha256: "298633d94d0031d2081c0893f29c82eab7f0df00b08483ba8f29d1e979441217",
    isModel: false,
    modelType: "auxiliary",
    architecture: "",
  },
}
const whitelist100353Model: HuggingFaceModel = {
  id: -100353, name: "WD EVA02 Large v3 标签表", type: "Auxiliary",
  metrics: {"downloadCount": 0, "thumbsUpCount": 0}, images: whitelist100353Version.images,
  user: {"username": "SmilingWolf"}, sourceUrl: "https://huggingface.co/SmilingWolf/wd-eva02-large-tagger-v3",
  description: {"zh": "WD14 EVA02 Large v3 标签词表", "en": "WD14 EVA02 Large v3 selected tags CSV"},
  version: whitelist100353Version, versions: [whitelist100353Version],
}

const whitelist100354Version: HuggingFaceVersion = {
  id: -10000470, name: "v3", baseModel: "",
  images: [],
  trainedWords: [], hashes: {"SHA256": "35f23693620b668f4d53fd3c62bf65e40af739bc52c7eb0fbc49258b58d065b6"},
  file: {
    source: "huggingface",
    url: "https://huggingface.co/SmilingWolf/wd-vit-tagger-v3/resolve/main/model.onnx",
    directory: "{ComfyUI}/custom_nodes/ComfyUI-WD14-Tagger/models",
    filename: "wd-vit-tagger-v3.onnx",
    sizeBytes: 378536310,
    sha256: "35f23693620b668f4d53fd3c62bf65e40af739bc52c7eb0fbc49258b58d065b6",
    isModel: false,
    modelType: "auxiliary",
    architecture: "",
  },
}
const whitelist100354Model: HuggingFaceModel = {
  id: -100354, name: "WD ViT v3 标签反推模型", type: "Auxiliary",
  metrics: {"downloadCount": 0, "thumbsUpCount": 0}, images: whitelist100354Version.images,
  user: {"username": "SmilingWolf"}, sourceUrl: "https://huggingface.co/SmilingWolf/wd-vit-tagger-v3",
  description: {"zh": "WD14 ViT v3 轻量标签反推模型", "en": "WD14 ViT v3 Tagger ONNX model"},
  version: whitelist100354Version, versions: [whitelist100354Version],
}

const whitelist100355Version: HuggingFaceVersion = {
  id: -10000471, name: "v3", baseModel: "",
  images: [],
  trainedWords: [], hashes: {"SHA256": "298633d94d0031d2081c0893f29c82eab7f0df00b08483ba8f29d1e979441217"},
  file: {
    source: "huggingface",
    url: "https://huggingface.co/SmilingWolf/wd-vit-tagger-v3/resolve/main/selected_tags.csv",
    directory: "{ComfyUI}/custom_nodes/ComfyUI-WD14-Tagger/models",
    filename: "wd-vit-tagger-v3.csv",
    sizeBytes: 308468,
    sha256: "298633d94d0031d2081c0893f29c82eab7f0df00b08483ba8f29d1e979441217",
    isModel: false,
    modelType: "auxiliary",
    architecture: "",
  },
}
const whitelist100355Model: HuggingFaceModel = {
  id: -100355, name: "WD ViT v3 标签表", type: "Auxiliary",
  metrics: {"downloadCount": 0, "thumbsUpCount": 0}, images: whitelist100355Version.images,
  user: {"username": "SmilingWolf"}, sourceUrl: "https://huggingface.co/SmilingWolf/wd-vit-tagger-v3",
  description: {"zh": "WD14 ViT v3 标签词表", "en": "WD14 ViT v3 selected tags CSV"},
  version: whitelist100355Version, versions: [whitelist100355Version],
}

// ── LTX-2.5 (ModelScope 官方免登镜像, 与 Lightricks/LTX-2.5 字节级校验一致) ────

const whitelist100356Version: HuggingFaceVersion = {
  id: -10000472, name: "distilled_int8_convrot", baseModel: "LTX-2.5",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_5_t2v-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "c4279eeff115cbeaca494bd2183e7d768c38fe85a184dc6afbb7159157c44334"},
  file: {
    source: "modelscope",
    url: "https://www.modelscope.cn/models/Lightricks/LTX-2.5/resolve/master/diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors",
    filename: "ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors",
    modelType: "diffusion_models",
    architecture: "ltx25",
    sizeBytes: 21504034224,
    sha256: "c4279eeff115cbeaca494bd2183e7d768c38fe85a184dc6afbb7159157c44334",
  },
}
const whitelist100356Model: HuggingFaceModel = {
  id: -100356, name: "LTX-2.5 22B Distilled INT8 ConvRot", type: "DiffusionModel",
  metrics: {"downloadCount": 880000, "thumbsUpCount": 1200}, images: whitelist100356Version.images,
  user: {"username": "Lightricks"}, sourceUrl: "https://www.modelscope.cn/models/Lightricks/LTX-2.5",
  description: {"zh": "LTX-2.5 22B 蒸馏快速版主模型 (INT8 ConvRot 量化), 8 步出片, 支持音视频同步与首尾帧, Turing 及以上显卡原生加速", "en": "LTX-2.5 22B distilled fast transformer (INT8 ConvRot), 8-step audio-video generation with native INT8 acceleration on Turing+ GPUs"},
  version: whitelist100356Version, versions: [whitelist100356Version],
}

const whitelist100357Version: HuggingFaceVersion = {
  id: -10000473, name: "distilled_nvfp4", baseModel: "LTX-2.5",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_5_t2v-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "4b94231e734c1950f8f6826cb8bd8715d94be5b3e04f8256ee060c5bc3886c30"},
  file: {
    source: "modelscope",
    url: "https://www.modelscope.cn/models/Lightricks/LTX-2.5/resolve/master/diffusion_models/ltx-2.5-22b-distilled-transformer-nvfp4.safetensors",
    filename: "ltx-2.5-22b-distilled-transformer-nvfp4.safetensors",
    modelType: "diffusion_models",
    architecture: "ltx25",
    sizeBytes: 18721548408,
    sha256: "4b94231e734c1950f8f6826cb8bd8715d94be5b3e04f8256ee060c5bc3886c30",
  },
}
const whitelist100357Model: HuggingFaceModel = {
  id: -100357, name: "LTX-2.5 22B Distilled NVFP4", type: "DiffusionModel",
  metrics: {"downloadCount": 420000, "thumbsUpCount": 680}, images: whitelist100357Version.images,
  user: {"username": "Lightricks"}, sourceUrl: "https://www.modelscope.cn/models/Lightricks/LTX-2.5",
  description: {"zh": "LTX-2.5 22B 蒸馏快速版主模型 (NVFP4 量化), 显存占用更低, RTX 50 系 Blackwell 原生加速", "en": "LTX-2.5 22B distilled fast transformer (NVFP4), lower VRAM footprint with native Blackwell acceleration"},
  version: whitelist100357Version, versions: [whitelist100357Version],
}

const whitelist100358Version: HuggingFaceVersion = {
  id: -10000474, name: "distilled_bf16", baseModel: "LTX-2.5",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_5_t2v-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "31eb3cad89b9e54e99dd3baf286f70825ac4f6c660a70d9184d895be76d7bff4"},
  file: {
    source: "modelscope",
    url: "https://www.modelscope.cn/models/Lightricks/LTX-2.5/resolve/master/diffusion_models/ltx-2.5-22b-distilled-transformer-bf16.safetensors",
    filename: "ltx-2.5-22b-distilled-transformer-bf16.safetensors",
    modelType: "diffusion_models",
    architecture: "ltx25",
    sizeBytes: 42018190584,
    sha256: "31eb3cad89b9e54e99dd3baf286f70825ac4f6c660a70d9184d895be76d7bff4",
  },
}
const whitelist100358Model: HuggingFaceModel = {
  id: -100358, name: "LTX-2.5 22B Distilled BF16", type: "DiffusionModel",
  metrics: {"downloadCount": 310000, "thumbsUpCount": 520}, images: whitelist100358Version.images,
  user: {"username": "Lightricks"}, sourceUrl: "https://www.modelscope.cn/models/Lightricks/LTX-2.5",
  description: {"zh": "LTX-2.5 22B 蒸馏快速版全精度主模型 (BF16), 适合大显存显卡", "en": "LTX-2.5 22B distilled fast transformer in full BF16 precision"},
  version: whitelist100358Version, versions: [whitelist100358Version],
}

const whitelist100359Version: HuggingFaceVersion = {
  id: -10000475, name: "dev_int8_convrot", baseModel: "LTX-2.5",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_5_i2v-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "2edbdb4465cd6c3b532cd67a31ddb38a63e97dcad20be3729675e2a4e8caf92b"},
  file: {
    source: "modelscope",
    url: "https://www.modelscope.cn/models/Lightricks/LTX-2.5/resolve/master/diffusion_models/ltx-2.5-22b-dev-transformer-comfy-int8-convrot.safetensors",
    filename: "ltx-2.5-22b-dev-transformer-comfy-int8-convrot.safetensors",
    modelType: "diffusion_models",
    architecture: "ltx25",
    sizeBytes: 21504034224,
    sha256: "2edbdb4465cd6c3b532cd67a31ddb38a63e97dcad20be3729675e2a4e8caf92b",
  },
}
const whitelist100359Model: HuggingFaceModel = {
  id: -100359, name: "LTX-2.5 22B Dev INT8 ConvRot", type: "DiffusionModel",
  metrics: {"downloadCount": 540000, "thumbsUpCount": 820}, images: whitelist100359Version.images,
  user: {"username": "Lightricks"}, sourceUrl: "https://www.modelscope.cn/models/Lightricks/LTX-2.5",
  description: {"zh": "LTX-2.5 22B 标准版主模型 (INT8 ConvRot 量化), 支持双路 CFG、模态引导、STG 与负面提示词", "en": "LTX-2.5 22B standard Dev transformer (INT8 ConvRot) with dual CFG, modality guidance, STG, and negative prompt support"},
  version: whitelist100359Version, versions: [whitelist100359Version],
}

const whitelist100360Version: HuggingFaceVersion = {
  id: -10000476, name: "dev_bf16", baseModel: "LTX-2.5",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_5_i2v-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "792a2bad501ca03262c0bc2ce7a2949e85b142ce18e30894aad5bc849c8e7584"},
  file: {
    source: "modelscope",
    url: "https://www.modelscope.cn/models/Lightricks/LTX-2.5/resolve/master/diffusion_models/ltx-2.5-22b-dev-transformer-bf16.safetensors",
    filename: "ltx-2.5-22b-dev-transformer-bf16.safetensors",
    modelType: "diffusion_models",
    architecture: "ltx25",
    sizeBytes: 42018190584,
    sha256: "792a2bad501ca03262c0bc2ce7a2949e85b142ce18e30894aad5bc849c8e7584",
  },
}
const whitelist100360Model: HuggingFaceModel = {
  id: -100360, name: "LTX-2.5 22B Dev BF16", type: "DiffusionModel",
  metrics: {"downloadCount": 260000, "thumbsUpCount": 430}, images: whitelist100360Version.images,
  user: {"username": "Lightricks"}, sourceUrl: "https://www.modelscope.cn/models/Lightricks/LTX-2.5",
  description: {"zh": "LTX-2.5 22B 标准版全精度主模型 (BF16), 适合大显存显卡", "en": "LTX-2.5 22B standard Dev transformer in full BF16 precision"},
  version: whitelist100360Version, versions: [whitelist100360Version],
}

const whitelist100361Version: HuggingFaceVersion = {
  id: -10000477, name: "int8_convrot", baseModel: "LTX-2.5",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_5_t2v-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "6ce688a0aa98a5fa36a9f1e6c3f42152a498cc2b53ee8c15674c64244f91487f"},
  file: {
    source: "modelscope",
    url: "https://www.modelscope.cn/models/Lightricks/LTX-2.5/resolve/master/text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors",
    filename: "gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors",
    modelType: "text_encoders",
    architecture: "ltx25",
    sizeBytes: 15372969374,
    sha256: "6ce688a0aa98a5fa36a9f1e6c3f42152a498cc2b53ee8c15674c64244f91487f",
  },
}
const whitelist100361Model: HuggingFaceModel = {
  id: -100361, name: "LTX-2.5 Gemma 4 12B TE INT8 ConvRot", type: "TextEncoder",
  metrics: {"downloadCount": 860000, "thumbsUpCount": 950}, images: whitelist100361Version.images,
  user: {"username": "Lightricks"}, sourceUrl: "https://www.modelscope.cn/models/Lightricks/LTX-2.5",
  description: {"zh": "LTX-2.5 文本编码器 (Gemma 4 12B 含投影层, INT8 ConvRot), 官方默认档", "en": "LTX-2.5 text encoder (Gemma 4 12B with projections, INT8 ConvRot), default tier"},
  version: whitelist100361Version, versions: [whitelist100361Version],
}

const whitelist100362Version: HuggingFaceVersion = {
  id: -10000478, name: "bf16", baseModel: "LTX-2.5",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_5_t2v-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "ef7243612fdae7a75cb4d5cee9433e81380675fb6c213bd98ae74a9cd16561d1"},
  file: {
    source: "modelscope",
    url: "https://www.modelscope.cn/models/Lightricks/LTX-2.5/resolve/master/text_encoders/gemma4-12b-with-proj-ltx-2.5-bf16.safetensors",
    filename: "gemma4-12b-with-proj-ltx-2.5-bf16.safetensors",
    modelType: "text_encoders",
    architecture: "ltx25",
    sizeBytes: 26263858182,
    sha256: "ef7243612fdae7a75cb4d5cee9433e81380675fb6c213bd98ae74a9cd16561d1",
  },
}
const whitelist100362Model: HuggingFaceModel = {
  id: -100362, name: "LTX-2.5 Gemma 4 12B TE BF16", type: "TextEncoder",
  metrics: {"downloadCount": 240000, "thumbsUpCount": 390}, images: whitelist100362Version.images,
  user: {"username": "Lightricks"}, sourceUrl: "https://www.modelscope.cn/models/Lightricks/LTX-2.5",
  description: {"zh": "LTX-2.5 文本编码器全精度版 (Gemma 4 12B 含投影层, BF16)", "en": "LTX-2.5 full-precision text encoder (Gemma 4 12B with projections, BF16)"},
  version: whitelist100362Version, versions: [whitelist100362Version],
}

const whitelist100363Version: HuggingFaceVersion = {
  id: -10000479, name: "diff_vae_bf16", baseModel: "LTX-2.5",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_5_t2v-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "847e14ca7f3355debca0cea4eaa24ac0fbcdf0061da054ac89ca638a869ddba3"},
  file: {
    source: "modelscope",
    url: "https://www.modelscope.cn/models/Lightricks/LTX-2.5/resolve/master/vae/ltx-2.5-video-vae-bf16.safetensors",
    filename: "ltx-2.5-video-vae-bf16.safetensors",
    modelType: "vae",
    architecture: "ltx25",
    sizeBytes: 1472223346,
    sha256: "847e14ca7f3355debca0cea4eaa24ac0fbcdf0061da054ac89ca638a869ddba3",
  },
}
const whitelist100363Model: HuggingFaceModel = {
  id: -100363, name: "LTX-2.5 Video DiffVAE BF16", type: "VAE",
  metrics: {"downloadCount": 850000, "thumbsUpCount": 910}, images: whitelist100363Version.images,
  user: {"username": "Lightricks"}, sourceUrl: "https://www.modelscope.cn/models/Lightricks/LTX-2.5",
  description: {"zh": "LTX-2.5 官方默认视频 VAE (扩散解码 DiffVAE, 细节锐度最佳)", "en": "LTX-2.5 official default video VAE (DiffVAE, highest detail sharpness)"},
  version: whitelist100363Version, versions: [whitelist100363Version],
}

const whitelist100364Version: HuggingFaceVersion = {
  id: -10000480, name: "conv_vae_bf16", baseModel: "LTX-2.5",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_5_t2v-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "685b06ee3d9b2039647698fc4ea33175112462fc374e2777312c907897dfce8d"},
  file: {
    source: "modelscope",
    url: "https://www.modelscope.cn/models/Lightricks/LTX-2.5/resolve/master/vae/ltx-2.5-video-vae-conv-bf16.safetensors",
    filename: "ltx-2.5-video-vae-conv-bf16.safetensors",
    modelType: "vae",
    architecture: "ltx25",
    sizeBytes: 1452269922,
    sha256: "685b06ee3d9b2039647698fc4ea33175112462fc374e2777312c907897dfce8d",
  },
}
const whitelist100364Model: HuggingFaceModel = {
  id: -100364, name: "LTX-2.5 Video ConvVAE BF16", type: "VAE",
  metrics: {"downloadCount": 320000, "thumbsUpCount": 460}, images: whitelist100364Version.images,
  user: {"username": "Lightricks"}, sourceUrl: "https://www.modelscope.cn/models/Lightricks/LTX-2.5",
  description: {"zh": "LTX-2.5 高速卷积视频 VAE (ConvVAE), 解码速度比 DiffVAE 快约 2.5 倍", "en": "LTX-2.5 fast convolutional video VAE (ConvVAE), ~2.5x faster decoding than DiffVAE"},
  version: whitelist100364Version, versions: [whitelist100364Version],
}

const whitelist100365Version: HuggingFaceVersion = {
  id: -10000481, name: "audio_vae_bf16", baseModel: "LTX-2.5",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_5_t2v-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "c52733d37f6a7fb7949c3dc0fb468c6cb2169e4d836983a73babb9f0d54837a5"},
  file: {
    source: "modelscope",
    url: "https://www.modelscope.cn/models/Lightricks/LTX-2.5/resolve/master/vae/ltx-2.5-audio-vae-bf16.safetensors",
    filename: "ltx-2.5-audio-vae-bf16.safetensors",
    modelType: "vae",
    architecture: "ltx25",
    sizeBytes: 364866540,
    sha256: "c52733d37f6a7fb7949c3dc0fb468c6cb2169e4d836983a73babb9f0d54837a5",
  },
}
const whitelist100365Model: HuggingFaceModel = {
  id: -100365, name: "LTX-2.5 Audio VAE BF16", type: "VAE",
  metrics: {"downloadCount": 850000, "thumbsUpCount": 900}, images: whitelist100365Version.images,
  user: {"username": "Lightricks"}, sourceUrl: "https://www.modelscope.cn/models/Lightricks/LTX-2.5",
  description: {"zh": "LTX-2.5 音频 VAE (48kHz 立体声解码)", "en": "LTX-2.5 audio VAE (48kHz stereo decoding)"},
  version: whitelist100365Version, versions: [whitelist100365Version],
}

const whitelist100366Version: HuggingFaceVersion = {
  id: -10000482, name: "spatial_upscaler_x2_1.0", baseModel: "LTX-2.5",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_ltx2_5_flf2v-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "eb5a71fe4068ee87ccdb1c3aa635e547ca76bd2d30ae20ae889f2c325c0677e8"},
  file: {
    source: "modelscope",
    url: "https://www.modelscope.cn/models/Lightricks/LTX-2.5/resolve/master/latent_upscale_models/ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors",
    filename: "ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors",
    modelType: "latent_upscale_models",
    architecture: "ltx25",
    sizeBytes: 995778752,
    sha256: "eb5a71fe4068ee87ccdb1c3aa635e547ca76bd2d30ae20ae889f2c325c0677e8",
  },
}
const whitelist100366Model: HuggingFaceModel = {
  id: -100366, name: "LTX-2.5 Spatial Upscaler x2 1.0", type: "Upscaler",
  metrics: {"downloadCount": 850000, "thumbsUpCount": 900}, images: whitelist100366Version.images,
  user: {"username": "Lightricks"}, sourceUrl: "https://www.modelscope.cn/models/Lightricks/LTX-2.5",
  description: {"zh": "LTX-2.5 2x 潜空间空间放大器 (T2V / I2V 两阶段超分必需组件)", "en": "LTX-2.5 2x latent spatial upscaler (required for two-stage T2V / I2V generation)"},
  version: whitelist100366Version, versions: [whitelist100366Version],
}

const whitelist100245Version: HuggingFaceVersion = {
  id: -10000345, name: "fp8", baseModel: "MiniMax H3",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_minimax_h3_i2v-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "12944c1f7791637e7de12208aef04da82bd26b95271b1b47d817364315ade993"},
  file: {
    url: "https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/diffusion_models/minimax_h3_fl2va_pruned_fp8_scaled.safetensors",
    filename: "minimax_h3_fl2va_pruned_fp8_scaled.safetensors",
    modelType: "diffusion_models",
    architecture: "minimax_h3",
    sizeBytes: 20958205608,
    sha256: "12944c1f7791637e7de12208aef04da82bd26b95271b1b47d817364315ade993",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100245Model: HuggingFaceModel = {
  id: -100245, name: "MiniMax H3 FL2V FP8", type: "DiffusionModel",
  metrics: {"downloadCount": 3139920, "thumbsUpCount": 886}, images: whitelist100245Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/MiniMax-H3",
  description: {"zh": "MiniMax H3 图生视频 (FL2V), pruned FP8 量化版, 音视频一体生成", "en": "MiniMax H3 图生视频 (FL2V), pruned FP8 量化版, 音视频一体生成"},
  version: whitelist100245Version, versions: [whitelist100245Version],
}

const whitelist100246Version: HuggingFaceVersion = {
  id: -10000346, name: "fp8", baseModel: "MiniMax H3",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_minimax_h3_r2v-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "f86f2f79ebd2d76eb8eeb46091e83982e6ff51d255747e7b16e92834b392b8e9"},
  file: {
    url: "https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/diffusion_models/minimax_h3_ref2va_pruned_fp8_scaled.safetensors",
    filename: "minimax_h3_ref2va_pruned_fp8_scaled.safetensors",
    modelType: "diffusion_models",
    architecture: "minimax_h3",
    sizeBytes: 20958205608,
    sha256: "f86f2f79ebd2d76eb8eeb46091e83982e6ff51d255747e7b16e92834b392b8e9",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100246Model: HuggingFaceModel = {
  id: -100246, name: "MiniMax H3 REF2V FP8", type: "DiffusionModel",
  metrics: {"downloadCount": 3139920, "thumbsUpCount": 886}, images: whitelist100246Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/MiniMax-H3",
  description: {"zh": "MiniMax H3 参考视频生成 (REF2V), pruned FP8 量化版, 参考图/视频驱动生成", "en": "MiniMax H3 参考视频生成 (REF2V), pruned FP8 量化版, 参考图/视频驱动生成"},
  version: whitelist100246Version, versions: [whitelist100246Version],
}

const whitelist100247Version: HuggingFaceVersion = {
  id: -10000347, name: "bf16", baseModel: "MiniMax H3",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_minimax_h3_i2v-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "a32572fb90b5508b201ec7c2eddcc184b13ddfd3c6f6d2cf06a0b46535d541b4"},
  file: {
    url: "https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/diffusion_models/minimax_h3_fl2va_pruned_bf16.safetensors",
    filename: "minimax_h3_fl2va_pruned_bf16.safetensors",
    modelType: "diffusion_models",
    architecture: "minimax_h3",
    sizeBytes: 40225724176,
    sha256: "a32572fb90b5508b201ec7c2eddcc184b13ddfd3c6f6d2cf06a0b46535d541b4",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100247Model: HuggingFaceModel = {
  id: -100247, name: "MiniMax H3 FL2V BF16", type: "DiffusionModel",
  metrics: {"downloadCount": 3139920, "thumbsUpCount": 886}, images: whitelist100247Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/MiniMax-H3",
  description: {"zh": "MiniMax H3 图生视频 (FL2V), pruned BF16 完整版, 高精度", "en": "MiniMax H3 图生视频 (FL2V), pruned BF16 完整版, 高精度"},
  version: whitelist100247Version, versions: [whitelist100247Version],
}

const whitelist100248Version: HuggingFaceVersion = {
  id: -10000348, name: "bf16", baseModel: "MiniMax H3",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_minimax_h3_t2v-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "600d567f6a9629c8574e8e7041b199bdd9c59a986afa7906910a81919610607d"},
  file: {
    url: "https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/text_encoders/qwen3vl_32b_minimax_h3_bf16.safetensors",
    filename: "qwen3vl_32b_minimax_h3_bf16.safetensors",
    modelType: "text_encoders",
    architecture: "minimax_h3",
    sizeBytes: 51506295256,
    sha256: "600d567f6a9629c8574e8e7041b199bdd9c59a986afa7906910a81919610607d",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100248Model: HuggingFaceModel = {
  id: -100248, name: "MiniMax H3 Qwen3-VL 32B TE", type: "TextEncoder",
  metrics: {"downloadCount": 3139920, "thumbsUpCount": 886}, images: whitelist100248Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/MiniMax-H3",
  description: {"zh": "MiniMax H3 文本编码器 (Qwen3-VL 32B), BF16", "en": "MiniMax H3 文本编码器 (Qwen3-VL 32B), BF16"},
  version: whitelist100248Version, versions: [whitelist100248Version],
}

const whitelist100249Version: HuggingFaceVersion = {
  id: -10000349, name: "fp16", baseModel: "MiniMax H3",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_minimax_h3_i2v-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "7c1f131492e7eddacaac9069a61b81bdd39de5cc96561e677c5eab1cdce5e522"},
  file: {
    url: "https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/vae/minimax_h3_video_vae_fp16.safetensors",
    filename: "minimax_h3_video_vae_fp16.safetensors",
    modelType: "vae",
    architecture: "minimax_h3",
    sizeBytes: 5207808496,
    sha256: "7c1f131492e7eddacaac9069a61b81bdd39de5cc96561e677c5eab1cdce5e522",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100249Model: HuggingFaceModel = {
  id: -100249, name: "MiniMax H3 Video VAE", type: "VAE",
  metrics: {"downloadCount": 3139920, "thumbsUpCount": 886}, images: whitelist100249Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/MiniMax-H3",
  description: {"zh": "MiniMax H3 视频编解码器 VAE, FP16", "en": "MiniMax H3 视频编解码器 VAE, FP16"},
  version: whitelist100249Version, versions: [whitelist100249Version],
}

const whitelist100265Version: HuggingFaceVersion = {
  id: -10000356, name: "int8_convrot", baseModel: "MiniMax H3",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_minimax_h3_i2v-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "e889202c41dafb67b10d67b97f0d8541508036a6090af23425a5c2615d03c47a"},
  file: {
    url: "https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/diffusion_models/minimax_h3_fl2va_pruned_int8_convrot.safetensors",
    filename: "minimax_h3_fl2va_pruned_int8_convrot.safetensors",
    modelType: "diffusion_models",
    architecture: "minimax_h3",
    sizeBytes: 20970379616,
    sha256: "e889202c41dafb67b10d67b97f0d8541508036a6090af23425a5c2615d03c47a",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100265Model: HuggingFaceModel = {
  id: -100265, name: "MiniMax H3 FL2V INT8 ConvRot", type: "DiffusionModel",
  metrics: {"downloadCount": 3139920, "thumbsUpCount": 886}, images: whitelist100265Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/MiniMax-H3",
  description: {"zh": "MiniMax H3 图生视频 (FL2V), pruned INT8 ConvRot 量化版, 官方推荐档, 音视频一体生成", "en": "MiniMax H3 图生视频 (FL2V), pruned INT8 ConvRot 量化版, 官方推荐档, 音视频一体生成"},
  version: whitelist100265Version, versions: [whitelist100265Version],
}

const whitelist100266Version: HuggingFaceVersion = {
  id: -10000357, name: "int8_convrot", baseModel: "MiniMax H3",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_minimax_h3_r2v-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "9255f52b6677845ad238f20dfaafa94727053694127ab7f255c048f0f9365779"},
  file: {
    url: "https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/diffusion_models/minimax_h3_ref2va_pruned_int8_convrot.safetensors",
    filename: "minimax_h3_ref2va_pruned_int8_convrot.safetensors",
    modelType: "diffusion_models",
    architecture: "minimax_h3",
    sizeBytes: 20970379616,
    sha256: "9255f52b6677845ad238f20dfaafa94727053694127ab7f255c048f0f9365779",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100266Model: HuggingFaceModel = {
  id: -100266, name: "MiniMax H3 REF2V INT8 ConvRot", type: "DiffusionModel",
  metrics: {"downloadCount": 3139920, "thumbsUpCount": 886}, images: whitelist100266Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/MiniMax-H3",
  description: {"zh": "MiniMax H3 参考视频生成 (REF2V), pruned INT8 ConvRot 量化版, 官方推荐档, 参考图/视频驱动生成", "en": "MiniMax H3 参考视频生成 (REF2V), pruned INT8 ConvRot 量化版, 官方推荐档, 参考图/视频驱动生成"},
  version: whitelist100266Version, versions: [whitelist100266Version],
}

const whitelist100267Version: HuggingFaceVersion = {
  id: -10000358, name: "nvfp4_awq", baseModel: "MiniMax H3",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_minimax_h3_t2v-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "35a88d51044231fe332301d7a62aa81e3f2cba62febeb446e2c1e3e0ef76f2c6"},
  file: {
    url: "https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors",
    filename: "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors",
    modelType: "text_encoders",
    architecture: "minimax_h3",
    sizeBytes: 15687142551,
    sha256: "35a88d51044231fe332301d7a62aa81e3f2cba62febeb446e2c1e3e0ef76f2c6",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100267Model: HuggingFaceModel = {
  id: -100267, name: "MiniMax H3 Qwen3-VL 32B TE NVFP4", type: "TextEncoder",
  metrics: {"downloadCount": 3139920, "thumbsUpCount": 886}, images: whitelist100267Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/MiniMax-H3",
  description: {"zh": "MiniMax H3 文本编码器 (Qwen3-VL 32B), NVFP4 AWQ 量化版, 官方推荐档, 16-24GB 显存友好", "en": "MiniMax H3 文本编码器 (Qwen3-VL 32B), NVFP4 AWQ 量化版, 官方推荐档, 16-24GB 显存友好"},
  version: whitelist100267Version, versions: [whitelist100267Version],
}

const whitelist100268Version: HuggingFaceVersion = {
  id: -10000359, name: "fp32", baseModel: "MiniMax H3",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_minimax_h3_i2v-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "8e505d95dd1561d47abd43d4238fd40d9bb1ae9e147ed0a4cba778d76ae4db48"},
  file: {
    url: "https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/vae/minimax_h3_audio_vae_fp32.safetensors",
    filename: "minimax_h3_audio_vae_fp32.safetensors",
    modelType: "vae",
    architecture: "minimax_h3",
    sizeBytes: 605254808,
    sha256: "8e505d95dd1561d47abd43d4238fd40d9bb1ae9e147ed0a4cba778d76ae4db48",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100268Model: HuggingFaceModel = {
  id: -100268, name: "MiniMax H3 Audio VAE", type: "VAE",
  metrics: {"downloadCount": 3139920, "thumbsUpCount": 886}, images: whitelist100268Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/MiniMax-H3",
  description: {"zh": "MiniMax H3 音频编解码器 VAE, FP32, 音视频同出必需件", "en": "MiniMax H3 音频编解码器 VAE, FP32, 音视频同出必需件"},
  version: whitelist100268Version, versions: [whitelist100268Version],
}

const whitelist100269Version: HuggingFaceVersion = {
  id: -10000360, name: "fp4_mixed", baseModel: "Flux.2 Dev",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/output/image_flux2_fp8.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "1ee1ff334d78228d73049ef0ee4fcd21c1700536b5a45c06547af057f92463a7"},
  file: {
    url: "https://huggingface.co/Comfy-Org/flux2-dev/resolve/main/split_files/text_encoders/mistral_3_small_flux2_fp4_mixed.safetensors",
    filename: "mistral_3_small_flux2_fp4_mixed.safetensors",
    modelType: "text_encoders",
    architecture: "flux2_dev",
    sizeBytes: 12275678071,
    sha256: "1ee1ff334d78228d73049ef0ee4fcd21c1700536b5a45c06547af057f92463a7",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100269Model: HuggingFaceModel = {
  id: -100269, name: "Mistral 3 Small Flux.2 FP4", type: "TextEncoder",
  metrics: {"downloadCount": 1505066, "thumbsUpCount": 285}, images: whitelist100269Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/flux2-dev",
  description: {"zh": "Flux.2 Dev 文本编码器 (Mistral-3-Small), FP4 混合量化轻量档, 运行组件引用", "en": "Flux.2 Dev 文本编码器 (Mistral-3-Small), FP4 混合量化轻量档, 运行组件引用"},
  version: whitelist100269Version, versions: [whitelist100269Version],
}

const whitelist100270Version: HuggingFaceVersion = {
  id: -10000361, name: "fp8_mixed", baseModel: "Z-Image",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_z_image_turbo-1.webp", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "72450b19758172c5a7273cf7de729d1c17e7f434a104a00167624cba94f68f15"},
  file: {
    url: "https://huggingface.co/Comfy-Org/z_image_turbo/resolve/main/split_files/text_encoders/qwen_3_4b_fp8_mixed.safetensors",
    filename: "qwen_3_4b_fp8_mixed.safetensors",
    modelType: "text_encoders",
    architecture: "zimage",
    sizeBytes: 5631994051,
    sha256: "72450b19758172c5a7273cf7de729d1c17e7f434a104a00167624cba94f68f15",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100270Model: HuggingFaceModel = {
  id: -100270, name: "Qwen 3 4B FP8 Mixed", type: "TextEncoder",
  metrics: {"downloadCount": 5204347, "thumbsUpCount": 801}, images: whitelist100270Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/z_image_turbo",
  description: {"zh": "Z-Image 文本编码器 (Qwen3-4B), FP8 混合量化轻量档, 运行组件引用", "en": "Z-Image 文本编码器 (Qwen3-4B), FP8 混合量化轻量档, 运行组件引用"},
  version: whitelist100270Version, versions: [whitelist100270Version],
}

const whitelist100271Version: HuggingFaceVersion = {
  id: -10000362, name: "promax", baseModel: "SDXL 1.0",
  images: [{"url": "https://huggingface.co/xinsir/controlnet-union-sdxl-1.0/resolve/main/images/ControlNet++.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "9fae2e50cb431bfcbe05822b59ec2228df545ef27f711dea8949e9f4ed9f7cdc"},
  file: {
    url: "https://huggingface.co/xinsir/controlnet-union-sdxl-1.0/resolve/main/diffusion_pytorch_model_promax.safetensors",
    filename: "diffusion_pytorch_model_promax.safetensors",
    modelType: "controlnet",
    architecture: "sdxl",
    sizeBytes: 2513342408,
    sha256: "9fae2e50cb431bfcbe05822b59ec2228df545ef27f711dea8949e9f4ed9f7cdc",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100271Model: HuggingFaceModel = {
  id: -100271, name: "ControlNet Union SDXL ProMax", type: "ControlNet",
  metrics: {"downloadCount": 96846, "thumbsUpCount": 1803}, images: whitelist100271Version.images,
  user: {"username": "xinsir"}, sourceUrl: "https://huggingface.co/xinsir/controlnet-union-sdxl-1.0",
  description: {"zh": "SDXL/Pony 通用 ControlNet Union ProMax (xinsir), 运行组件引用", "en": "SDXL/Pony 通用 ControlNet Union ProMax (xinsir), 运行组件引用"},
  version: whitelist100271Version, versions: [whitelist100271Version],
}

const whitelist100272Version: HuggingFaceVersion = {
  id: -10000363, name: "s6000", baseModel: "Illustrious",
  images: [{"url": "https://cdn-thumbnails.huggingface.co/social-thumbnails/models/windsingai/openpose.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "0d8bacf24534dc6f2716f5d0ffa6085571928776f8687565ef290a17d9f3615c"},
  file: {
    url: "https://huggingface.co/windsingai/openpose/resolve/main/openpose_s6000.safetensors",
    filename: "openpose_s6000.safetensors",
    modelType: "controlnet",
    architecture: "illustrious",
    sizeBytes: 2502140008,
    sha256: "0d8bacf24534dc6f2716f5d0ffa6085571928776f8687565ef290a17d9f3615c",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100272Model: HuggingFaceModel = {
  id: -100272, name: "OpenPose Illustrious S6000", type: "ControlNet",
  metrics: {"downloadCount": 0, "thumbsUpCount": 1}, images: whitelist100272Version.images,
  user: {"username": "windsingai"}, sourceUrl: "https://huggingface.co/windsingai/openpose",
  description: {"zh": "windsingai 的 Illustrious OpenPose 控制权重", "en": "windsingai 的 Illustrious OpenPose 控制权重"},
  version: whitelist100272Version, versions: [whitelist100272Version],
}

const whitelist100273Version: HuggingFaceVersion = {
  id: -10000364, name: "fp16", baseModel: "Illustrious",
  images: [{"url": "https://huggingface.co/MIC-Lab/illustriousXLv1.1_controlnet/resolve/main/example/example_illustriousXLv1.1_canny/88004.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "3255c963a219a20040d2bef913216dd03d6da958068f5e69548dfe6e66528bcd"},
  file: {
    url: "https://huggingface.co/MIC-Lab/illustriousXLv1.1_controlnet/resolve/main/illustriousXLv1.1_canny_fp16.safetensors",
    filename: "illustriousXLv1.1_canny_fp16.safetensors",
    modelType: "controlnet",
    architecture: "illustrious",
    sizeBytes: 2502139104,
    sha256: "3255c963a219a20040d2bef913216dd03d6da958068f5e69548dfe6e66528bcd",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100273Model: HuggingFaceModel = {
  id: -100273, name: "Illustrious XL Canny FP16", type: "ControlNet",
  metrics: {"downloadCount": 0, "thumbsUpCount": 12}, images: whitelist100273Version.images,
  user: {"username": "MIC-Lab"}, sourceUrl: "https://huggingface.co/MIC-Lab/illustriousXLv1.1_controlnet",
  description: {"zh": "MIC-Lab 的 Illustrious XL v1.1 轮廓控制权重", "en": "MIC-Lab 的 Illustrious XL v1.1 轮廓控制权重"},
  version: whitelist100273Version, versions: [whitelist100273Version],
}

const whitelist100274Version: HuggingFaceVersion = {
  id: -10000365, name: "fp16", baseModel: "Illustrious",
  images: [{"url": "https://huggingface.co/MIC-Lab/illustriousXLv1.1_controlnet/resolve/main/example/example_illustriousXLv1.1_depth/6uof8bk5.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "14d168497226d3563b5a30bd7a72f73f98c263bf03780a5d473fb3b0afc44e17"},
  file: {
    url: "https://huggingface.co/MIC-Lab/illustriousXLv1.1_controlnet/resolve/main/illustriousXLv1.1_depth_midas_fp16.safetensors",
    filename: "illustriousXLv1.1_depth_midas_fp16.safetensors",
    modelType: "controlnet",
    architecture: "illustrious",
    sizeBytes: 2502139104,
    sha256: "14d168497226d3563b5a30bd7a72f73f98c263bf03780a5d473fb3b0afc44e17",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100274Model: HuggingFaceModel = {
  id: -100274, name: "Illustrious XL Depth Midas FP16", type: "ControlNet",
  metrics: {"downloadCount": 0, "thumbsUpCount": 12}, images: whitelist100274Version.images,
  user: {"username": "MIC-Lab"}, sourceUrl: "https://huggingface.co/MIC-Lab/illustriousXLv1.1_controlnet",
  description: {"zh": "MIC-Lab 的 Illustrious XL v1.1 深度控制权重，作者示例搭配 Depth Anything V2 Large。", "en": "MIC-Lab Illustrious XL v1.1 depth ControlNet, paired with Depth Anything V2 Large in the author's examples."},
  version: whitelist100274Version, versions: [whitelist100274Version],
}

const whitelist100275Version: HuggingFaceVersion = {
  id: -10000366, name: "fp8", baseModel: "Flux.1",
  images: [{"url": "https://huggingface.co/ABDALLALSWAITI/FLUX.1-dev-ControlNet-Union-Pro-2.0-fp8/resolve/main/images/canny.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "393fc2a298b93ffe39f2db3f0d2ce11dfba62d44b7aa3c1dd3380d4a1be04deb"},
  file: {
    url: "https://huggingface.co/ABDALLALSWAITI/FLUX.1-dev-ControlNet-Union-Pro-2.0-fp8/resolve/main/diffusion_pytorch_model.safetensors",
    filename: "FLUX.1-dev-ControlNet-Union-Pro-2.0-fp8.safetensors",
    modelType: "controlnet",
    architecture: "flux",
    sizeBytes: 2140902936,
    sha256: "393fc2a298b93ffe39f2db3f0d2ce11dfba62d44b7aa3c1dd3380d4a1be04deb",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100275Model: HuggingFaceModel = {
  id: -100275, name: "FLUX.1 Dev CN Union Pro 2.0 FP8", type: "ControlNet",
  metrics: {"downloadCount": 2709, "thumbsUpCount": 58}, images: whitelist100275Version.images,
  user: {"username": "ABDALLALSWAITI"}, sourceUrl: "https://huggingface.co/ABDALLALSWAITI/FLUX.1-dev-ControlNet-Union-Pro-2.0-fp8",
  description: {"zh": "Flux.1 专用 ControlNet Union Pro 2.0 FP8, 落盘名重命名以区分, 运行组件引用", "en": "Flux.1 专用 ControlNet Union Pro 2.0 FP8, 落盘名重命名以区分, 运行组件引用"},
  version: whitelist100275Version, versions: [whitelist100275Version],
}

const whitelist100276Version: HuggingFaceVersion = {
  id: -10000367, name: "yolov8m", baseModel: "Ultralytics",
  images: [{"url": "https://cdn-thumbnails.huggingface.co/social-thumbnails/models/Bingsu/adetailer.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "717923c19b3f4bbf5250b728f1fa6b2cb72a33aed1d236ea9caf0e21ad943e5f"},
  file: {
    url: "https://huggingface.co/Bingsu/adetailer/resolve/main/face_yolov8m.pt",
    filename: "face_yolov8m.pt",
    modelType: "ultralytics_bbox",
    architecture: "ultralytics",
    sizeBytes: 52026019,
    sha256: "717923c19b3f4bbf5250b728f1fa6b2cb72a33aed1d236ea9caf0e21ad943e5f",
    isModel: false,
    source: "huggingface",
  },
}
const whitelist100276Model: HuggingFaceModel = {
  id: -100276, name: "YOLOv8 Face Detector", type: "Detector",
  metrics: {"downloadCount": 10086784, "thumbsUpCount": 757}, images: whitelist100276Version.images,
  user: {"username": "Bingsu"}, sourceUrl: "https://huggingface.co/Bingsu/adetailer",
  description: {"zh": "YOLOv8 面部检测器 (FaceDetailer 必需), 运行组件引用", "en": "YOLOv8 面部检测器 (FaceDetailer 必需), 运行组件引用"},
  version: whitelist100276Version, versions: [whitelist100276Version],
}

const whitelist100277Version: HuggingFaceVersion = {
  id: -10000368, name: "3b_fp8", baseModel: "SeedVR2",
  images: [{"url": "https://cdn-thumbnails.huggingface.co/social-thumbnails/models/numz/SeedVR2_comfyUI.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "3bf1e43ebedd570e7e7a0b1b60d6a02e105978f505c8128a241cde99a8240cff"},
  file: {
    url: "https://huggingface.co/numz/SeedVR2_comfyUI/resolve/main/seedvr2_ema_3b_fp8_e4m3fn.safetensors",
    filename: "seedvr2_ema_3b_fp8_e4m3fn.safetensors",
    modelType: "seedvr2",
    architecture: "seedvr2",
    sizeBytes: 3391544696,
    sha256: "3bf1e43ebedd570e7e7a0b1b60d6a02e105978f505c8128a241cde99a8240cff",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100277Model: HuggingFaceModel = {
  id: -100277, name: "SeedVR2 3B FP8", type: "Upscaler",
  metrics: {"downloadCount": 207242, "thumbsUpCount": 298}, images: whitelist100277Version.images,
  user: {"username": "numz"}, sourceUrl: "https://huggingface.co/numz/SeedVR2_comfyUI",
  description: {"zh": "SeedVR2 视频放大 3B FP8, 显存约 10GB, 运行组件引用", "en": "SeedVR2 视频放大 3B FP8, 显存约 10GB, 运行组件引用"},
  version: whitelist100277Version, versions: [whitelist100277Version],
}

const whitelist100278Version: HuggingFaceVersion = {
  id: -10000369, name: "fp16", baseModel: "SeedVR2",
  images: [{"url": "https://cdn-thumbnails.huggingface.co/social-thumbnails/models/numz/SeedVR2_comfyUI.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "20678548f420d98d26f11442d3528f8b8c94e57ee046ef93dbb7633da8612ca1"},
  file: {
    url: "https://huggingface.co/numz/SeedVR2_comfyUI/resolve/main/ema_vae_fp16.safetensors",
    filename: "ema_vae_fp16.safetensors",
    modelType: "seedvr2",
    architecture: "seedvr2",
    sizeBytes: 501324814,
    sha256: "20678548f420d98d26f11442d3528f8b8c94e57ee046ef93dbb7633da8612ca1",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100278Model: HuggingFaceModel = {
  id: -100278, name: "SeedVR2 EMA VAE FP16", type: "VAE",
  metrics: {"downloadCount": 207242, "thumbsUpCount": 298}, images: whitelist100278Version.images,
  user: {"username": "numz"}, sourceUrl: "https://huggingface.co/numz/SeedVR2_comfyUI",
  description: {"zh": "SeedVR2 视频放大配套 VAE (3B/7B 共用), 运行组件引用", "en": "SeedVR2 视频放大配套 VAE (3B/7B 共用), 运行组件引用"},
  version: whitelist100278Version, versions: [whitelist100278Version],
}

const whitelist100279Version: HuggingFaceVersion = {
  id: -10000370, name: "7b_sharp_fp8", baseModel: "SeedVR2",
  images: [{"url": "https://cdn-thumbnails.huggingface.co/social-thumbnails/models/AInVFX/SeedVR2_comfyUI.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "0d2c5b8be0fda94351149c5115da26aef4f4932a7a2a928c6f184dda9186e0be"},
  file: {
    url: "https://huggingface.co/AInVFX/SeedVR2_comfyUI/resolve/main/seedvr2_ema_7b_sharp_fp8_e4m3fn_mixed_block35_fp16.safetensors",
    filename: "seedvr2_ema_7b_sharp_fp8_e4m3fn_mixed_block35_fp16.safetensors",
    modelType: "seedvr2",
    architecture: "seedvr2",
    sizeBytes: 8466296338,
    sha256: "0d2c5b8be0fda94351149c5115da26aef4f4932a7a2a928c6f184dda9186e0be",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100279Model: HuggingFaceModel = {
  id: -100279, name: "SeedVR2 7B Sharp FP8", type: "Upscaler",
  metrics: {"downloadCount": 55788, "thumbsUpCount": 72}, images: whitelist100279Version.images,
  user: {"username": "AInVFX"}, sourceUrl: "https://huggingface.co/AInVFX/SeedVR2_comfyUI",
  description: {"zh": "SeedVR2 视频放大 7B 锐化版 FP8, 显存约 17GB, 运行组件引用", "en": "SeedVR2 视频放大 7B 锐化版 FP8, 显存约 17GB, 运行组件引用"},
  version: whitelist100279Version, versions: [whitelist100279Version],
}

const whitelist100280Version: HuggingFaceVersion = {
  id: -10000371, name: "v2", baseModel: "AuraSR",
  images: [{"url": "https://cdn-thumbnails.huggingface.co/social-thumbnails/models/fal/AuraSR-v2.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "8a80b4546f3f49b9095733cb9699030409339e2f4eb0ae9c1ada14c7d21d4dde"},
  file: {
    url: "https://huggingface.co/fal/AuraSR-v2/resolve/main/model.safetensors",
    filename: "model.safetensors",
    modelType: "aura-sr",
    architecture: "aurasr",
    sizeBytes: 2470247916,
    sha256: "8a80b4546f3f49b9095733cb9699030409339e2f4eb0ae9c1ada14c7d21d4dde",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100280Model: HuggingFaceModel = {
  id: -100280, name: "AuraSR v2", type: "Upscaler",
  metrics: {"downloadCount": 749, "thumbsUpCount": 340}, images: whitelist100280Version.images,
  user: {"username": "fal"}, sourceUrl: "https://huggingface.co/fal/AuraSR-v2",
  description: {"zh": "AuraSR v2 4× 超分辨率放大权重 (需与同目录 config.json 配套), 运行组件引用", "en": "AuraSR v2 4× 超分辨率放大权重 (需与同目录 config.json 配套), 运行组件引用"},
  version: whitelist100280Version, versions: [whitelist100280Version],
}

const whitelist100250Version: HuggingFaceVersion = {
  id: -10000350, name: "fp8", baseModel: "Krea 2",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/output/image_krea2_turbo_t2i.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "54bd5144df0bbc25dd6ccadfcb826b521445a1b06ae5a42570bdd2974ca87094"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Qwen3-VL/resolve/main/text_encoders/qwen3vl_4b_fp8_scaled.safetensors",
    filename: "qwen3vl_4b_fp8_scaled.safetensors",
    modelType: "text_encoders",
    architecture: "krea2",
    sizeBytes: 5242467968,
    sha256: "54bd5144df0bbc25dd6ccadfcb826b521445a1b06ae5a42570bdd2974ca87094",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100250Model: HuggingFaceModel = {
  id: -100250, name: "Qwen3-VL 4B FP8", type: "TextEncoder",
  metrics: {"downloadCount": 0, "thumbsUpCount": 49}, images: whitelist100250Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Qwen3-VL",
  description: {"zh": "Qwen3-VL 4B 视觉语言模型 FP8 量化, Krea-2/Mage-Flow 共用文本编码器", "en": "Qwen3-VL 4B 视觉语言模型 FP8 量化, Krea-2/Mage-Flow 共用文本编码器"},
  version: whitelist100250Version, versions: [whitelist100250Version],
}

const whitelist100251Version: HuggingFaceVersion = {
  id: -10000351, name: "bf16", baseModel: "Mage-Flow",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/output/Mage_flow.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "36f3ff447ef59201722e8f9ce6020c9819fdcfba6aa2608c4e09b1c0ce114e34"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Qwen3-VL/resolve/main/text_encoders/qwen3vl_4b_bf16.safetensors",
    filename: "qwen3vl_4b_bf16.safetensors",
    modelType: "text_encoders",
    architecture: "mage_flow",
    sizeBytes: 8875719384,
    sha256: "36f3ff447ef59201722e8f9ce6020c9819fdcfba6aa2608c4e09b1c0ce114e34",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100251Model: HuggingFaceModel = {
  id: -100251, name: "Qwen3-VL 4B BF16", type: "TextEncoder",
  metrics: {"downloadCount": 0, "thumbsUpCount": 49}, images: whitelist100251Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Qwen3-VL",
  description: {"zh": "Qwen3-VL 4B 视觉语言模型 BF16, Krea-2/Mage-Flow 共用文本编码器", "en": "Qwen3-VL 4B 视觉语言模型 BF16, Krea-2/Mage-Flow 共用文本编码器"},
  version: whitelist100251Version, versions: [whitelist100251Version],
}

const whitelist100252Version: HuggingFaceVersion = {
  id: -10000352, name: "fp8", baseModel: "Krea 2",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/output/image_krea2_turbo_t2i.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "eb4dd8c612cfd10f64f25b057e6e6bbcb5737c94a7372177e456dbf7579502f1"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Krea-2/resolve/main/diffusion_models/krea2_turbo_fp8_scaled.safetensors",
    filename: "krea2_turbo_fp8_scaled.safetensors",
    modelType: "diffusion_models",
    architecture: "krea2",
    sizeBytes: 13141730784,
    sha256: "eb4dd8c612cfd10f64f25b057e6e6bbcb5737c94a7372177e456dbf7579502f1",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100252Model: HuggingFaceModel = {
  id: -100252, name: "Krea 2 Turbo FP8", type: "DiffusionModel",
  metrics: {"downloadCount": 10, "thumbsUpCount": 417}, images: whitelist100252Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Krea-2",
  description: {"zh": "Krea 2 Turbo 文生图主模型 FP8 量化版, Krea 官方 2026-06 发布", "en": "Krea 2 Turbo 文生图主模型 FP8 量化版, Krea 官方 2026-06 发布"},
  version: whitelist100252Version, versions: [whitelist100252Version],
}

const whitelist100253Version: HuggingFaceVersion = {
  id: -10000353, name: "int8", baseModel: "Krea 2",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/output/image_krea2_turbo_t2i_int8.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "8e4eeda70dd5037ab1ba2bef6b417f9f901e26093117cf397f741fc1fdaaf3f1"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Krea-2/resolve/main/diffusion_models/krea2_turbo_int8_convrot.safetensors",
    filename: "krea2_turbo_int8_convrot.safetensors",
    modelType: "diffusion_models",
    architecture: "krea2",
    sizeBytes: 13492686496,
    sha256: "8e4eeda70dd5037ab1ba2bef6b417f9f901e26093117cf397f741fc1fdaaf3f1",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100253Model: HuggingFaceModel = {
  id: -100253, name: "Krea 2 Turbo INT8", type: "DiffusionModel",
  metrics: {"downloadCount": 10, "thumbsUpCount": 417}, images: whitelist100253Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Krea-2",
  description: {"zh": "Krea 2 Turbo 文生图主模型 INT8 量化版, 更快更省显存", "en": "Krea 2 Turbo 文生图主模型 INT8 量化版, 更快更省显存"},
  version: whitelist100253Version, versions: [whitelist100253Version],
}

const whitelist100254Version: HuggingFaceVersion = {
  id: -10000354, name: "v1.0", baseModel: "Krea 2",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/output/image_krea2_turbo_t2i.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "f47c4316dd93af66e0518c93b582f459571d4925b519133770c73a52cd5db7c6"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Krea-2/resolve/main/loras/krea2_darkbrush.safetensors",
    filename: "krea2_darkbrush.safetensors",
    modelType: "loras",
    architecture: "krea2",
    sizeBytes: 469291992,
    sha256: "f47c4316dd93af66e0518c93b582f459571d4925b519133770c73a52cd5db7c6",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100254Model: HuggingFaceModel = {
  id: -100254, name: "Krea 2 Darkbrush LoRA", type: "LORA",
  metrics: {"downloadCount": 10, "thumbsUpCount": 417}, images: whitelist100254Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Krea-2",
  description: {"zh": "Krea 2 水墨风格 LoRA", "en": "Krea 2 水墨风格 LoRA"},
  version: whitelist100254Version, versions: [whitelist100254Version],
}

const whitelist100255Version: HuggingFaceVersion = {
  id: -10000355, name: "v1.0", baseModel: "Krea 2",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/thumbnail/image_krea2_turbo_int8_image_style_reference.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "f50df5a9e62e4be8aa926a63dd5bb1a64770c4004f763c1208007ae13daa82b8"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Krea-2/resolve/main/loras/krea2_style_reference.safetensors",
    filename: "krea2_style_reference.safetensors",
    modelType: "loras",
    architecture: "krea2",
    sizeBytes: 457111760,
    sha256: "f50df5a9e62e4be8aa926a63dd5bb1a64770c4004f763c1208007ae13daa82b8",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100255Model: HuggingFaceModel = {
  id: -100255, name: "Krea 2 Style Reference LoRA", type: "LORA",
  metrics: {"downloadCount": 10, "thumbsUpCount": 417}, images: whitelist100255Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Krea-2",
  description: {"zh": "Krea 2 风格参考 LoRA", "en": "Krea 2 风格参考 LoRA"},
  version: whitelist100255Version, versions: [whitelist100255Version],
}

const whitelist100256Version: HuggingFaceVersion = {
  id: -10000372, name: "int8", baseModel: "Mage-Flow",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/output/Mage_flow.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "e081068163d7793b7e0d54ae2a773d3ac1c0d5b099c09b69dcbff36448485ae8"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Mage-Flow/resolve/main/diffusion_models/mage_flow_int8_convrot.safetensors",
    filename: "mage_flow_int8_convrot.safetensors",
    modelType: "diffusion_models",
    architecture: "mage_flow",
    sizeBytes: 4159146848,
    sha256: "e081068163d7793b7e0d54ae2a773d3ac1c0d5b099c09b69dcbff36448485ae8",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100256Model: HuggingFaceModel = {
  id: -100256, name: "Mage-Flow INT8", type: "DiffusionModel",
  metrics: {"downloadCount": 103268, "thumbsUpCount": 120}, images: whitelist100256Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Mage-Flow",
  description: {"zh": "Mage-Flow 4B 文生图主模型 INT8, 微软开源, 原生 512-2048 分辨率", "en": "Mage-Flow 4B 文生图主模型 INT8, 微软开源, 原生 512-2048 分辨率"},
  version: whitelist100256Version, versions: [whitelist100256Version],
}

const whitelist100257Version: HuggingFaceVersion = {
  id: -10000373, name: "int8", baseModel: "Mage-Flow",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/output/Mage_flow_turbo.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "327c3967a5190ea52e453ec3dd81ba168e37a2a0ff2c763aa3e9260bbbe1913c"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Mage-Flow/resolve/main/diffusion_models/mage_flow_turbo_int8_convrot.safetensors",
    filename: "mage_flow_turbo_int8_convrot.safetensors",
    modelType: "diffusion_models",
    architecture: "mage_flow",
    sizeBytes: 4159146840,
    sha256: "327c3967a5190ea52e453ec3dd81ba168e37a2a0ff2c763aa3e9260bbbe1913c",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100257Model: HuggingFaceModel = {
  id: -100257, name: "Mage-Flow Turbo INT8", type: "DiffusionModel",
  metrics: {"downloadCount": 103268, "thumbsUpCount": 120}, images: whitelist100257Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Mage-Flow",
  description: {"zh": "Mage-Flow Turbo 4 步蒸馏 INT8, 约 0.6s/图 (A100)", "en": "Mage-Flow Turbo 4 步蒸馏 INT8, 约 0.6s/图 (A100)"},
  version: whitelist100257Version, versions: [whitelist100257Version],
}

const whitelist100258Version: HuggingFaceVersion = {
  id: -10000374, name: "bf16", baseModel: "Mage-Flow",
  images: [{"url": "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/output/Mage_flow.png", "type": "image"}],
  trainedWords: [], hashes: {"SHA256": "34e076dc1e8a15321e1e07be5111d59cf16dd10b804b7c7e20b4de29013427e0"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Mage-Flow/resolve/main/vae/mage_flow_vae_bf16.safetensors",
    filename: "mage_flow_vae_bf16.safetensors",
    modelType: "vae",
    architecture: "mage_flow",
    sizeBytes: 345053056,
    sha256: "34e076dc1e8a15321e1e07be5111d59cf16dd10b804b7c7e20b4de29013427e0",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100258Model: HuggingFaceModel = {
  id: -100258, name: "Mage-Flow VAE BF16", type: "VAE",
  metrics: {"downloadCount": 103268, "thumbsUpCount": 120}, images: whitelist100258Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Mage-Flow",
  description: {"zh": "Mage-Flow 专属 VAE, BF16", "en": "Mage-Flow 专属 VAE, BF16"},
  version: whitelist100258Version, versions: [whitelist100258Version],
}

const whitelist100259Version: HuggingFaceVersion = {
  id: -10000375, name: "fp16", baseModel: "MelBandRoFormer",
  images: [],
  trainedWords: [], hashes: {"SHA256": "6119aef379a6c7264e0b37db65ae1e6488b8ca4a00baf56d6d244737b8488226"},
  file: {
    url: "https://huggingface.co/Kijai/MelBandRoFormer_comfy/resolve/main/MelBandRoformer_fp16.safetensors",
    filename: "MelBandRoformer_fp16.safetensors",
    modelType: "diffusion_models",
    architecture: "unknown",
    sizeBytes: 456479072,
    sha256: "6119aef379a6c7264e0b37db65ae1e6488b8ca4a00baf56d6d244737b8488226",
    isModel: false,
    source: "huggingface",
  },
}
const whitelist100259Model: HuggingFaceModel = {
  id: -100259, name: "MelBandRoFormer FP16", type: "DiffusionModel",
  metrics: {"downloadCount": 89830, "thumbsUpCount": 43}, images: whitelist100259Version.images,
  user: {"username": "Kijai"}, sourceUrl: "https://huggingface.co/Kijai/MelBandRoFormer_comfy",
  description: {"zh": "MelBandRoFormer 音乐人声/伴奏分离模型, 需 ComfyUI-MelBandRoFormer 自定义节点", "en": "MelBandRoFormer 音乐人声/伴奏分离模型, 需 ComfyUI-MelBandRoFormer 自定义节点"},
  version: whitelist100259Version, versions: [whitelist100259Version],
}

const whitelist100260Version: HuggingFaceVersion = {
  id: -10000376, name: "v1.0", baseModel: "Wan 2.1",
  images: [],
  trainedWords: [], hashes: {"SHA256": "64a7ef761bfccbadbaa3da77366aac4185a6c58fa5de5f589b42a65bcc21f161"},
  file: {
    url: "https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/resolve/main/split_files/clip_vision/clip_vision_h.safetensors",
    filename: "clip_vision_h.safetensors",
    modelType: "clip_vision",
    architecture: "wan21",
    sizeBytes: 1264219396,
    sha256: "64a7ef761bfccbadbaa3da77366aac4185a6c58fa5de5f589b42a65bcc21f161",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100260Model: HuggingFaceModel = {
  id: -100260, name: "CLIP-Vision H", type: "TextEncoder",
  metrics: {"downloadCount": 2236045, "thumbsUpCount": 948}, images: whitelist100260Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged",
  description: {"zh": "CLIP-ViT-H 视觉编码器, Wan 2.1 图生视频使用", "en": "CLIP-ViT-H 视觉编码器, Wan 2.1 图生视频使用"},
  version: whitelist100260Version, versions: [whitelist100260Version],
}

const whitelist100261Version: HuggingFaceVersion = {
  id: -10000377, name: "dev", baseModel: "Flux.1 D",
  images: [],
  trainedWords: [], hashes: {"SHA256": "a1b3bdcb4bdc58ce04874b9ca776d61fc3e914bb6beab41efb63e4e2694dca45"},
  file: {
    url: "https://huggingface.co/Comfy-Org/flux1-redux-dev/resolve/main/flux1-redux-dev.safetensors",
    filename: "flux1-redux-dev.safetensors",
    modelType: "style_models",
    architecture: "flux",
    sizeBytes: 129063232,
    sha256: "a1b3bdcb4bdc58ce04874b9ca776d61fc3e914bb6beab41efb63e4e2694dca45",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100261Model: HuggingFaceModel = {
  id: -100261, name: "Flux.1 Redux Dev", type: "DiffusionModel",
  metrics: {"downloadCount": 5351, "thumbsUpCount": 6}, images: whitelist100261Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/flux1-redux-dev",
  description: {"zh": "Flux.1 Redux Dev 风格迁移模型", "en": "Flux.1 Redux Dev 风格迁移模型"},
  version: whitelist100261Version, versions: [whitelist100261Version],
}

const whitelist100262Version: HuggingFaceVersion = {
  id: -10000378, name: "v1.0", baseModel: "SDXL",
  images: [],
  trainedWords: [], hashes: {"SHA256": "9908329b3ead722a693ea400fab1d7c9ec91d6736fd194a94d20d793457f9c2e"},
  file: {
    url: "https://huggingface.co/comfyanonymous/clip_vision_g/resolve/main/clip_vision_g.safetensors",
    filename: "clip_vision_g.safetensors",
    modelType: "clip_vision",
    architecture: "sdxl",
    sizeBytes: 3689911098,
    sha256: "9908329b3ead722a693ea400fab1d7c9ec91d6736fd194a94d20d793457f9c2e",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100262Model: HuggingFaceModel = {
  id: -100262, name: "CLIP-Vision G", type: "TextEncoder",
  metrics: {"downloadCount": 0, "thumbsUpCount": 76}, images: whitelist100262Version.images,
  user: {"username": "comfyanonymous"}, sourceUrl: "https://huggingface.co/comfyanonymous/clip_vision_g",
  description: {"zh": "CLIP-ViT-G 视觉编码器, SDXL Revision 使用", "en": "CLIP-ViT-G 视觉编码器, SDXL Revision 使用"},
  version: whitelist100262Version, versions: [whitelist100262Version],
}

const whitelist100263Version: HuggingFaceVersion = {
  id: -10000379, name: "v1.0", baseModel: "Flux.1 D",
  images: [],
  trainedWords: [], hashes: {"SHA256": "1fee501deabac72f0ed17610307d7131e3e9d1e838d0363aa3c2b97a6e03fb33"},
  file: {
    url: "https://huggingface.co/Comfy-Org/HunyuanVideo_1.5_repackaged/resolve/main/split_files/clip_vision/sigclip_vision_patch14_384.safetensors",
    filename: "sigclip_vision_patch14_384.safetensors",
    modelType: "clip_vision",
    architecture: "flux",
    sizeBytes: 856505640,
    sha256: "1fee501deabac72f0ed17610307d7131e3e9d1e838d0363aa3c2b97a6e03fb33",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100263Model: HuggingFaceModel = {
  id: -100263, name: "SigCLIP Vision Patch14 384", type: "TextEncoder",
  metrics: {"downloadCount": 447893, "thumbsUpCount": 94}, images: whitelist100263Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/HunyuanVideo_1.5_repackaged",
  description: {"zh": "SigCLIP 视觉编码器, Flux.1 USO/Redux 使用", "en": "SigCLIP 视觉编码器, Flux.1 USO/Redux 使用"},
  version: whitelist100263Version, versions: [whitelist100263Version],
}

const whitelist100264Version: HuggingFaceVersion = {
  id: -10000380, name: "v1.0", baseModel: "Flux.1 D",
  images: [],
  trainedWords: [], hashes: {"SHA256": "9a0dfcd6644e3acaf6995625562ab0af1f9cf048bf739c7e5822ee106fb44311"},
  file: {
    url: "https://huggingface.co/Comfy-Org/USO_1.0_Repackaged/resolve/main/split_files/model_patches/uso-flux1-projector-v1.safetensors",
    filename: "uso-flux1-projector-v1.safetensors",
    modelType: "model_patches",
    architecture: "flux",
    sizeBytes: 21548200,
    sha256: "9a0dfcd6644e3acaf6995625562ab0af1f9cf048bf739c7e5822ee106fb44311",
    isModel: true,
    source: "huggingface",
  },
}
const whitelist100264Model: HuggingFaceModel = {
  id: -100264, name: "USO Flux.1 Projector V1", type: "DiffusionModel",
  metrics: {"downloadCount": 28770, "thumbsUpCount": 18}, images: whitelist100264Version.images,
  user: {"username": "Comfy-Org"}, sourceUrl: "https://huggingface.co/Comfy-Org/USO_1.0_Repackaged",
  description: {"zh": "USO 1.0 projector, Flux.1 Dev 参考图生成", "en": "USO 1.0 projector, Flux.1 Dev 参考图生成"},
  version: whitelist100264Version, versions: [whitelist100264Version],
}

export const HUGGINGFACE_MODELS: HuggingFaceModel[] = [
  whitelist100342Model,
  whitelist100343Model,
  whitelist100344Model,
  whitelist100345Model,
  whitelist100346Model,
  whitelist100347Model,
  whitelist100348Model,
  whitelist100349Model,
  whitelist100350Model,
  whitelist100351Model,
  whitelist100330Model,
  whitelist100331Model,
  whitelist100332Model,
  whitelist100333Model,
  whitelist100334Model,
  whitelist100335Model,
  whitelist100336Model,
  whitelist100337Model,
  whitelist100338Model,
  whitelist100339Model,
  whitelist100340Model,
  whitelist100341Model,
  // 2026-10-26：HF 文件元数据与 resolve HEAD 的 SHA256、大小一致，封面地址已核实。
  whitelist100304Model,
  whitelist100305Model,
  whitelist100306Model,
  whitelist100307Model,
  whitelist100308Model,
  whitelist100309Model,
  whitelist100310Model,
  whitelist100311Model,
  whitelist100312Model,
  whitelist100313Model,
  whitelist100314Model,
  whitelist100315Model,
  whitelist100316Model,
  whitelist100317Model,
  whitelist100318Model,
  whitelist100319Model,
  whitelist100320Model,
  whitelist100321Model,
  whitelist100322Model,
  whitelist100323Model,
  whitelist100324Model,
  whitelist100325Model,
  whitelist100326Model,
  whitelist100327Model,
  whitelist100328Model,
  whitelist100329Model,
  // Comfy-Org/Qwen-Image-2.1，文件大小与 SHA256 经 HF tree API 核实 (2026-10-19)。
  whitelist100289Model,
  whitelist100290Model,
  whitelist100291Model,
  whitelist100292Model,
  whitelist100293Model,
  whitelist100294Model,
  whitelist100295Model,
  whitelist100296Model,
  whitelist100297Model,
  whitelist100298Model,
  whitelist100299Model,
  whitelist100300Model,
  whitelist100301Model,
  whitelist100302Model,
  whitelist100303Model,
  whitelist100284Model,
  whitelist100285Model,
  whitelist100286Model,
  whitelist100287Model,
  whitelist100288Model,
  sdXlBaseModel,
  sd15PrunedModel,
  flux1DevFp8Model,
  flux2DevFp8Model,
  zImageModel,
  wan22_5bModel,
  flux2TurboLoraModel,
  ltx2DistillLoraModel,
  wan22I2vLightningLoraModel,
  sd35CannyCnModel,
  sd35DepthCnModel,
  sd15DepthCnModel,
  sd15CannyCnModel,
  sd15PoseCnModel,
  wan21VaeModel,
  fluxAeVaeModel,
  sdVaeFtMseModel,
  fluxClipLModel,
  fluxT5xxlFp8Model,
  wanUmt5Model,
  realEsrganModel,
  ultraSharpModel,
  dreamShaper8PrunedModel,
  juggernautXLV9RunDiffusionPhotoV2Model,
  netaYumev35PretrainedAllInOneModel,
  flux1SchnellFp8Model,
  hidreamO1ImageBf16Model,
  hidreamO1ImageDevFp8ScaledModel,
  juggernautXLV9Rdphoto2LightningModel,
  ltx219bDevFp8Model,
  ltx219bDevModel,
  ltx219bDistilledModel,
  ltx2322bDevFp8Model,
  ltx2322bDevModel,
  ltx2322bDistilledFp8Model,
  ltxVideo2bV095Model,
  ltxVideo2bV09Model,
  sd35LargeFp8ScaledModel,
  sdXlRefiner10Model,
  sdXlTurbo10Fp16Model,
  svdXtModel,
  chroma1HDFp8mixedModel,
  fireRedImageEdit11TransformerModel,
  newBieImageExp01Bf16Model,
  wan21WanMoveFp8ScaledE4m3fnKJModel,
  wan21I2V14B480pFp8E4m3fnScaledKJModel,
  wan21I2VATI14BFp8E4m3fnModel,
  wan21VACEModule14BBf16Model,
  wan22Animate14BFp8E4m3fnScaledKJModel,
  acestepV15TurboModel,
  acestepV15XlBaseBf16Model,
  acestepV15XlSftBf16Model,
  acestepV15XlTurboBf16Model,
  animaBaseV10Model,
  animaPreview3BaseModel,
  capybaraV01Model,
  causalForcingFramewiseModel,
  chromaRadianceX0Model,
  chronoEdit14BFp16Model,
  ernieImageTurboModel,
  ernieImageModel,
  flux2Klein4bFp8Model,
  flux2Klein4bModel,
  flux2Klein9bKvFp8Model,
  flux2KleinBase4bFp8Model,
  flux2KleinBase4bModel,
  flux1FillDevOneRewardTransformerFp8Model,
  flux1CannyDevModel,
  flux1DevKontextFp8ScaledModel,
  flux1DevModel,
  flux1FillDevModel,
  flux1KreaDevFp8ScaledModel,
  flux1SchnellModel,
  hidreamE11Bf16Model,
  hidreamE1FullBf16Model,
  hidreamI1DevFp8Model,
  hidreamI1FastFp8Model,
  hidreamI1FullFp8Model,
  humo17BFp8E4m3fnModel,
  hunyuanVideoT2v720pBf16Model,
  hunyuanvideo151080pSrDistilledFp16Model,
  hunyuanvideo15720pI2vFp16Model,
  hunyuanvideo15720pT2vFp16Model,
  kandinsky5liteI2v5sModel,
  kandinsky5liteT2iModel,
  kandinsky5liteT2vSft5sModel,
  lensBf16Model,
  lensTurboBf16Model,
  longcatImageBf16Model,
  longcatImageEditBf16Model,
  lotusDepthDV11Model,
  ltx219bDistilledTransformerOnlyBf16Model,
  ltx2322bDevTransformerOnlyBf16Model,
  omnigen2Fp16Model,
  ovisImageBf16Model,
  pidFlux11024To40964stepBf16Model,
  pixeldit1300m1024pxBf16Model,
  qwenImage2512Bf16Model,
  qwenImage2512Fp8E4m3fnModel,
  qwenImageEdit2509Fp8E4m3fnModel,
  qwenImageEdit2511Bf16Model,
  qwenImageEditFp8E4m3fnModel,
  qwenImageFp8E4m3fnModel,
  qwenImageLayeredBf16Model,
  qwenImageLayeredControlBf16Model,
  rtDetrV4XHgnetFp16Model,
  triposplatFp16Model,
  voidPass1Model,
  voidPass2Model,
  wan21Flf2v720p14BFp16Model,
  wan21FunCameraV1113BBf16Model,
  wan21FunCameraV1114BBf16Model,
  wan21FunControl13BBf16Model,
  wan21FunInp13BBf16Model,
  wan21I2v480p14BFp16Model,
  wan21T2v13BFp16Model,
  wan21T2v14BFp8ScaledModel,
  wan21Vace13BFp16Model,
  wan21Vace14BFp16Model,
  wan22FunCameraHighNoise14BFp8ScaledModel,
  wan22FunCameraLowNoise14BFp8ScaledModel,
  wan22FunControl5BBf16Model,
  wan22FunControlHighNoise14BFp8ScaledModel,
  wan22FunControlLowNoise14BFp8ScaledModel,
  wan22FunInpaint5BBf16Model,
  wan22FunInpaintHighNoise14BFp8ScaledModel,
  wan22FunInpaintLowNoise14BFp8ScaledModel,
  wan22I2vHighNoise14BFp8ScaledModel,
  wan22I2vLowNoise14BFp8ScaledModel,
  wan22S2v14BFp8ScaledModel,
  wan22T2vHighNoise14BFp8ScaledModel,
  wan22T2vLowNoise14BFp8ScaledModel,
  zImageTurboBf16Model,
  fireRedImageEdit10Lightning8stepsV10Model,
  flux2TurboLoRAComfyuiModel,
  qWENEDITACTIONV1Model,
  qwenEdit2509MultipleAnglesModel,
  qwenImage2512Lightning4stepsV10Fp32Model,
  qwenImageEdit2509Anything2RealAlphaModel,
  qwenImageEdit2509FusionModel,
  qwenImageEdit2509LightMigrationModel,
  qwenImageEdit2509Lightning4stepsV10Bf16Model,
  qwenImageEdit2509Lightning8stepsV10Bf16Model,
  qwenImageEdit2509RelightModel,
  qwenImageEdit2511Lightning4stepsV10Bf16Model,
  qwenImageEditLightning4stepsV10Bf16Model,
  qwenImageLightning4stepsV10Model,
  qwenImageLightning8stepsV10Model,
  sYSTMSINFL8LoRAQwenImageEdit2511Model,
  wan22LightningI2VA14B4stepsLoraHIGHFp16Model,
  wan22LightningI2VA14B4stepsLoraLOWFp16Model,
  wan21CausVid14BT2VLoraRank32Model,
  wan21CausVid14BT2VLoraRank32V2Model,
  wan21CausVidBidirect2T2V13BLoraRank32Model,
  wan21T2V14BLightx2vCfgStepDistillLoraRank32Model,
  wanAnimateRelightLoraFp16Model,
  wuliQwenImage2512TurboLoRA2stepsV10Bf16Model,
  chronoeditDistillLoraModel,
  flux1DepthDevLoraModel,
  gemma312bItAbliteratedLoraRank64Bf16Model,
  googlyeyesLtx23Rank32Step03000Model,
  gummycandyQwenModel,
  illustration10QwenImageModel,
  lightx2v14BT2VCfgStepDistillLoraAdaptiveRankQuantile015Bf16Model,
  lightx2vI2V14B480pCfgStepDistillRank128Bf16Model,
  lightx2vI2V14B480pCfgStepDistillRank64Bf16Model,
  lightx2vT2V14BCfgStepDistillV2LoraRank64Bf16Model,
  ltx219bIcLoraCannyControlModel,
  ltx219bIcLoraDepthControlModel,
  ltx219bIcLoraPoseControlModel,
  ltx219bLoraCameraControlDollyLeftModel,
  ltx2322bDistilledLora38411Model,
  ltx2322bDistilledLora384Model,
  ltx2322bIcLoraOutpaintModel,
  ltx2322bIcLoraUnionControlRef05Model,
  ltx23IdLoraTalkvid3kModel,
  ltx2SquishModel,
  ltx23TransitionModel,
  ltx2322bDistilled11LoraDynamicFro09AvgRank111Bf16Model,
  pixelArtStyleZImageTurboModel,
  qwen360Diffusion2512Int8Bf16V2Model,
  qwenImageEdit2511MultipleAnglesLoraModel,
  qwenImageUnionDiffsynthLoraModel,
  removalTimestepAlpha21740Model,
  usoFlux1DitLoraV1Model,
  wan22I2vA14bHighNoiseLoraRank64Lightx2v4step1022Model,
  wan22I2vA14bLowNoiseLoraRank64Lightx2v4step1022Model,
  wan22I2vLightx2v4stepsLoraV1LowNoiseModel,
  wan22T2vLightx2v4stepsLoraV11HighNoiseModel,
  wan22T2vLightx2v4stepsLoraV11LowNoiseModel,
  wanAlpha21RgbaLoraModel,
  qwenImage2512FunControlnetUnion2602Model,
  qwenImageInstantXControlNetInpaintingModel,
  qwenImageInstantXControlNetUnionModel,
  sd35LargeControlnetBlurModel,
  wan21VAEFp32Model,
  ace15VaeModel,
  cogvideoxVaeModel,
  flux2VaeModel,
  fullEncoderSmallDecoderModel,
  hunyuanVideoVaeBf16Model,
  hunyuanvideo15VaeFp16Model,
  qwenImageLayeredVaeModel,
  qwenImageVaeModel,
  triposplatVaeDecoderFp16Model,
  wan22VaeModel,
  wan21Vae2Model,
  wanAlpha21VaeAlphaChannelModel,
  wanAlpha21VaeRgbChannelModel,
  byt5SmallGlyphxlFp16Model,
  clipGHidreamModel,
  clipLHidreamModel,
  ernieImagePromptEnhancerModel,
  gemma4E4bItFp8ScaledModel,
  gemma22bItElmBf16Model,
  gemma22bItElmFp8ScaledModel,
  gemma312BItModel,
  gemma312BItFp4MixedModel,
  gemma312BItFp8ScaledModel,
  gemma34bItBf16Model,
  gptOss20bNvfp4Model,
  jinaClipV2Bf16Model,
  llama318bInstructFp8ScaledModel,
  llavaLlama3Fp8ScaledModel,
  ltx219bEmbeddingsConnectorDistillBf16Model,
  ltx23TextProjectionBf16Model,
  ministral33bModel,
  mistral3SmallFlux2Bf16Model,
  mistral3SmallFlux2Fp8Model,
  ovis25Model,
  qwen352bBf16Model,
  qwen354bBf16Model,
  qwen06bAce15Model,
  qwen17bAce15Model,
  qwen25Vl7bModel,
  qwen25Vl7bFp8ScaledModel,
  qwen25VlFp16Model,
  qwen306bBaseModel,
  qwen34bModel,
  qwen38bModel,
  qwen38bFp8mixedModel,
  qwen4bAce15Model,
  t5BaseModel,
  t5gemmaBBUl2Model,
  t5xxlFp16Model,
  umt5XxlEncBf16Model,
  umt5XxlFp16Model,

  // ── MiniMax H3 (2026-08 新发布, generated-models 快照未收录, 手动补) ──
  whitelist100245Model,
  whitelist100246Model,
  whitelist100247Model,
  whitelist100248Model,
  whitelist100249Model,
  whitelist100265Model,
  whitelist100266Model,
  whitelist100267Model,
  whitelist100268Model,

  // ── 运行组件联动补充 (2026-08-07, 全部经 HF API 核实 size/lfs.oid) ──
  // 生成页「运行组件」依赖条引用的模型文件: 文本编码器/ControlNet/检测器/放大权重。
  // 与 component-registry.ts / modelDepConfigs.ts 通过 version id 锚定, 下载走
  // huggingface 统一通道，登记文件后广播完成事件。
  // 不含 custom_nodes 辅助件 (DWPose/DepthAnything/WD tagger) 与非 HF 源 SAM。
  whitelist100269Model,
  whitelist100270Model,
  whitelist100271Model,
  whitelist100272Model,
  whitelist100273Model,
  whitelist100274Model,
  whitelist100275Model,
  whitelist100276Model,
  whitelist100277Model,
  whitelist100278Model,
  whitelist100279Model,
  whitelist100280Model,

  // ── 未收录补充: A类(Krea-2/Mage-Flow/Qwen3-VL/MelBandRoFormer) + B类图像(CLIP-Vision/Redux/SigCLIP/USO) ──
  whitelist100250Model,
  whitelist100251Model,
  whitelist100252Model,
  whitelist100253Model,
  whitelist100254Model,
  whitelist100255Model,
  whitelist100256Model,
  whitelist100257Model,
  whitelist100258Model,
  whitelist100259Model,
  whitelist100260Model,
  whitelist100261Model,
  whitelist100262Model,
  whitelist100263Model,
  whitelist100264Model,
  whitelist100352Model,
  whitelist100353Model,
  whitelist100354Model,
  whitelist100355Model,
  whitelist100356Model,
  whitelist100357Model,
  whitelist100358Model,
  whitelist100359Model,
  whitelist100360Model,
  whitelist100361Model,
  whitelist100362Model,
  whitelist100363Model,
  whitelist100364Model,
  whitelist100365Model,
  whitelist100366Model,
]

for (const model of HUGGINGFACE_MODELS) {
  for (const version of model.versions) {
    version.file.isModel ??= model.type !== 'Detector'
    version.file.source ??= 'huggingface'
  }
}

export function fileDirectory(file: HuggingFaceFile): string {
  return file.directory ?? MODEL_TYPE_DIRS[file.modelType]
}

export const MODEL_WHITELIST: HuggingFaceModel[] = HUGGINGFACE_MODELS.flatMap(model => {
  const versions = model.versions.filter(version => version.file.isModel)
  if (!versions.length) return []
  return [{ ...model, versions, version: versions.find(version => version.id === model.version.id) ?? versions[0]! }]
})


/** version id → { model, version } 反查索引。运行组件按 version id 锚定白名单。 */
export const HF_VERSION_INDEX: ReadonlyMap<number, { model: HuggingFaceModel; version: HuggingFaceVersion }> = (() => {
  const m = new Map<number, { model: HuggingFaceModel; version: HuggingFaceVersion }>()
  for (const model of HUGGINGFACE_MODELS) {
    for (const version of model.versions) m.set(version.id, { model, version })
  }
  return m
})()

/**
 * modelType → 显式落盘地址。由共享契约 comfycarry/contracts/model_dirs.json 自动派生；
 * 文件未明确指定 directory 时使用；辅助文件和非标准位置直接填写 directory。
 */
export const MODEL_TYPE_DIRS: Record<HuggingFaceFile['modelType'], string> = {
  ...(Object.fromEntries(
    Object.entries(MODEL_DIRS_CONTRACT).map(([key, rel]) => [key, `{ComfyUI}/${rel}`]),
  ) as Record<ModelDirKey, string>),
  auxiliary: '',
}
