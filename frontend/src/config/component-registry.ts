/**
 * component-registry.ts — 运行组件权威表
 *
 * "运行组件" = 拆分形态 (UNet + TE + VAE) 的模型所需的文本编码器与 VAE 文件。
 * 本文件是唯一定义源, modelDepConfigs.ts 的依赖行从此派生。
 * 主权重 (UNet) 不在此表: 按项目惯例由用户在 unet 选择器中自选, 不做推荐/预下载。
 *
 * 文件事实单一来源: 每个组件通过 hfVersionId 锚定 HF 白名单
 * (huggingface-models.ts) 条目, filename/url/bytes/directory/sha256 全部派生,
 * 本文件不再手抄。白名单缺锚点会在模块加载时抛错 (fail-fast)。
 *
 * 视频架构 (Wan 2.2) 额外引入 "lightning" 加速件 slot (LoRA, 落 loras/ 目录),
 * 以及条件 slot 机制: 带 `requiredWhen: 'fast'` 的文件仅在"速度=快速"时计入必需集。
 */

import { HF_VERSION_INDEX, fileDirectory } from './huggingface-models'
import { MODEL_VARIANTS } from './model-types'

export type ComponentTier = 'standard' | 'lite' | 'full'

export type ComponentSlot = 'clip' | 'clip2' | 'vae' | 'audio_vae' | 'spatial_upscaler' | 'lightning' | 'reference'

/**
 * 条件必需谓词。
 * - `'fast'` = 仅"速度=快速"档时必需 (Lightning 加速件)
 * - `'fast_non_flf2v'` = 仅"速度=快速"且非首尾帧 (FLF2V) 时必需 (LTX-2.5 空间放大器)
 * - `'ref'` = 仅参考图模式必需
 * - 缺省 (undefined) = 无条件必需 (普通 TE/VAE)
 *
 * 声明式而非函数式: 枚举可被序列化/快照。
 */
export type RequiredWhen = 'fast' | 'fast_non_flf2v' | 'ref'

export interface ComponentContext {
  fast?: boolean
  mode?: string
  isFlf2v?: boolean
}

export interface ComponentFile {
  readonly id: string
  readonly label: string
  readonly tier: ComponentTier
  readonly requiredWhen?: RequiredWhen
  readonly hfVersionId: number

  readonly filename: string
  readonly url: string
  readonly bytes: number
  readonly directory: string
  readonly sha256: string
}

export interface ArchComponents {
  arch: string
  slots: Partial<Record<ComponentSlot, ComponentFile[]>>
}

function hf(
  id: string,
  label: string,
  hfVersionId: number,
  tier: ComponentTier,
  requiredWhen?: RequiredWhen,
): ComponentFile {
  const hit = HF_VERSION_INDEX.get(hfVersionId)
  if (!hit) throw new Error(`component-registry: 白名单版本 ${hfVersionId} 不存在 (组件 ${id})`)
  const file = hit.version.file
  const directory = fileDirectory(file)
  if (!directory) throw new Error(`component-registry: modelType ${file.modelType} 无目录映射 (组件 ${id})`)
  return {
    id, label, tier, hfVersionId,
    ...(requiredWhen ? { requiredWhen } : {}),
    filename: file.filename,
    url: file.url,
    bytes: file.sizeBytes,
    directory,
    sha256: file.sha256,
  }
}

// ── 共享常量 (多架构复用同一文件, 必须用同一个常量对象) ────────────────────────

const QWEN_IMAGE_VAE = hf('qwen_image_vae', 'Qwen Image VAE', -10000301, 'standard')
const QWEN_IMAGE21_COMPONENTS: ArchComponents['slots'] = {
  lightning: [hf('qwen_image21_turbo', 'Qwen Image 2.1 Turbo', -10000393, 'standard', 'fast')],
  clip: [
    hf('qwen_image21_te', 'Qwen3-VL 8B INT8', -10000401, 'standard'),
    hf('qwen_image21_te_lite', 'Qwen3-VL 8B W4A8', -10000402, 'lite'),
    hf('qwen_image21_te_full', 'Qwen3-VL 8B BF16', -10000400, 'full'),
  ],
  vae: [hf('qwen_image21_vae', 'Qwen Image 2.1 VAE', -10000403, 'standard')],
}
const AE_VAE = hf('flux_ae', 'Flux AE', -10000113, 'standard')
const FLUX2_VAE = hf('flux2_vae', 'Flux2 VAE', -10000296, 'standard')
const FLUX2_SMALL_DECODER_VAE = hf('flux2_vae_small_decoder', 'Flux2 Small Decoder VAE', -10000297, 'lite')

const T5XXL_FP8 = hf('t5xxl_fp8', 'T5-XXL FP8', -10000116, 'standard')
const T5XXL_FP16 = hf('t5xxl_fp16', 'T5-XXL FP16', -10000342, 'full')

// Z-Image Qwen3-4B: zimage.clip 与 flux2klein4b.clip 同文件 (sha 一致, 锚定同一条目)。
// 白名单条目仓库为 z_image_turbo; 旧 klein-4b 仓库副本内容完全相同, 装过一个即等于装过另一个。
const ZIMAGE_QWEN3_4B = hf('zimage_te', 'Qwen3-4B', -10000336, 'standard')
const ZIMAGE_QWEN3_4B_FP8 = hf('zimage_te_lite', 'Qwen3-4B FP8', -10000361, 'lite')
const ZIMAGE_QWEN3_4B_FP4 = hf('zimage_te_fp4', 'Qwen3-4B FP4', -10000464, 'lite')
const FLUX2_QWEN3_4B_FP4 = hf('klein4b_te_fp4', 'Qwen3-4B FP4 Flux 2', -10000465, 'lite')

// ── Wan 2.2 视频组件 (Comfy-Org/Wan_2.1_ComfyUI_repackaged 等) ──────────────
// 三条目 (wan22_i2v / wan22_t2v / wan22_5b) 共享 UMT5-XXL 文本编码器;
// 14B 两档用 Wan 2.1 VAE (含 bf16/fp32 官方替代件), 5B 用 wan2.2_vae (1.41GB, 16×16×4 压缩)。
const WAN_UMT5_XXL_FP8 = hf('wan_umt5_xxl_fp8', 'UMT5-XXL FP8', -10000117, 'standard')
const WAN_UMT5_XXL_INT8 = hf('wan_umt5_xxl_int8', 'UMT5-XXL INT8', -10000467, 'lite')
const WAN_UMT5_XXL_FP16 = hf('wan_umt5_xxl_fp16', 'UMT5-XXL FP16', -10000344, 'full')
const WAN_UMT5_XXL_BF16 = hf('wan_umt5_xxl_bf16', 'UMT5-XXL BF16', -10000343, 'full')
const WAN_UMT5_SLOTS = [WAN_UMT5_XXL_FP8, WAN_UMT5_XXL_INT8, WAN_UMT5_XXL_FP16, WAN_UMT5_XXL_BF16]
const WAN_21_VAE = hf('wan_2_1_vae', 'Wan 2.1 VAE', -10000304, 'standard')
const WAN_21_VAE_BF16 = hf('wan_2_1_vae_bf16', 'Wan 2.1 VAE BF16', -10000112, 'full')
const WAN_21_VAE_FP32 = hf('wan_2_1_vae_fp32', 'Wan 2.1 VAE FP32', -10000293, 'full')
const WAN_21_VAE_SLOTS = [WAN_21_VAE, WAN_21_VAE_BF16, WAN_21_VAE_FP32]
const WAN22_VAE = hf('wan2_2_vae', 'Wan 2.2 VAE', -10000303, 'standard')

// Lightning 加速 LoRA: 仅"速度=快速"档必需 (requiredWhen:'fast'); 落 models/loras/。
// i2v 与 t2v 的加速件不通用 (文件名含 i2v/t2v 前缀); 5B 无加速件。各 1.23 GB。
const WAN22_I2V_LIGHTNING_HI = hf('wan22_i2v_lightning_hi', 'I2V Lightning High', -10000109, 'standard', 'fast')
const WAN22_I2V_LIGHTNING_LO = hf('wan22_i2v_lightning_lo', 'I2V Lightning Low', -10000285, 'standard', 'fast')
const WAN22_T2V_LIGHTNING_HI = hf('wan22_t2v_lightning_hi', 'T2V Lightning High', -10000286, 'standard', 'fast')
const WAN22_T2V_LIGHTNING_LO = hf('wan22_t2v_lightning_lo', 'T2V Lightning Low', -10000287, 'standard', 'fast')

// ── MiniMax H3 (FL2V / Image) 组件 (白名单锚点已就绪) ───────────────────────
// clip = Qwen3-VL 32B，图像与视频共用同一份文本编码器权重；NVFP4 AWQ 作标准档，INT8 ConvRot / BF16 作高配档。
const H3_QWEN3VL_32B_NVFP4 = hf('minimax_h3_te', 'Qwen3-VL 32B NVFP4', -10000358, 'standard')
const H3_QWEN3VL_32B_INT8 = hf('minimax_h3_te_int8', 'Qwen3-VL 32B INT8', -10000462, 'full')
const H3_QWEN3VL_32B_BF16 = hf('minimax_h3_te_bf16', 'Qwen3-VL 32B BF16', -10000348, 'full')
const H3_TE_SLOTS = [H3_QWEN3VL_32B_NVFP4, H3_QWEN3VL_32B_INT8, H3_QWEN3VL_32B_BF16]
const H3_VIDEO_VAE = hf('minimax_h3_video_vae', 'H3 Video VAE', -10000349, 'standard')
const H3_VIDEO_VAE_INT8 = hf('minimax_h3_video_vae_int8', 'H3 Video VAE INT8', -10000463, 'lite')
const H3_VIDEO_VAE_SLOTS = [H3_VIDEO_VAE, H3_VIDEO_VAE_INT8]
const H3_AUDIO_VAE = hf('minimax_h3_audio_vae', 'H3 Audio VAE', -10000359, 'standard')
const H3_IMAGE_VAE = hf('minimax_h3_image_vae', 'H3 Image VAE', -10000461, 'standard')

const LTX25_TE_INT8 = hf('ltx25_te', 'Gemma 4 12B INT8 ConvRot', -10000477, 'standard')
const LTX25_TE_BF16 = hf('ltx25_te_bf16', 'Gemma 4 12B BF16', -10000478, 'full')
const LTX25_VIDEO_DIFF_VAE = hf('ltx25_video_vae', 'LTX-2.5 Video DiffVAE', -10000479, 'standard')
const LTX25_VIDEO_CONV_VAE = hf('ltx25_video_vae_conv', 'LTX-2.5 Video ConvVAE', -10000480, 'lite')
const LTX25_AUDIO_VAE = hf('ltx25_audio_vae', 'LTX-2.5 Audio VAE', -10000481, 'standard')
const LTX25_SPATIAL_UPSCALER = hf('ltx25_spatial_upscaler', 'LTX-2.5 Spatial Upscaler x2', -10000482, 'standard', 'fast_non_flf2v')

// 约定: 每个 slot 的数组按 tier 排序, standard 档必须排第一 (派生函数默认取它)。

const COMPONENT_REGISTRY: ArchComponents[] = [
  { arch: 'qwen_image21', slots: QWEN_IMAGE21_COMPONENTS },
  {
    arch: 'anima',
    slots: {
      lightning: [hf('anima_turbo', 'Anima Turbo v0.2', -10000427, 'standard', 'fast')],
      clip: [hf('anima_te', 'Qwen3 0.6B', -10000335, 'standard')],
      vae: [QWEN_IMAGE_VAE],
    },
  },
  {
    arch: 'krea2',
    slots: {
      reference: [hf('krea2_style_ref', 'Krea 2 Style Reference LoRA', -10000355, 'standard', 'ref')],
      clip: [
        hf('krea2_te', 'Qwen3-VL-4B FP8', -10000350, 'standard'),
        hf('krea2_te_full', 'Qwen3-VL-4B BF16', -10000351, 'full'),
      ],
      vae: [QWEN_IMAGE_VAE],
    },
  },
  {
    arch: 'zimage',
    slots: {
      clip: [ZIMAGE_QWEN3_4B, ZIMAGE_QWEN3_4B_FP8, ZIMAGE_QWEN3_4B_FP4],
      vae: [AE_VAE],
    },
  },
  {
    arch: 'flux1',
    slots: {
      clip: [hf('clip_l', 'CLIP-L', -10000115, 'standard')],
      clip2: [T5XXL_FP8, T5XXL_FP16],
      vae: [AE_VAE],
    },
  },
  {
    arch: 'chroma',
    slots: {
      clip: [T5XXL_FP8, T5XXL_FP16],
      vae: [AE_VAE],
    },
  },
  {
    arch: 'flux2klein4b',
    slots: {
      clip: [ZIMAGE_QWEN3_4B, ZIMAGE_QWEN3_4B_FP8, FLUX2_QWEN3_4B_FP4],
      vae: [FLUX2_VAE, FLUX2_SMALL_DECODER_VAE],
    },
  },
  {
    arch: 'flux2klein9b',
    slots: {
      clip: [
        hf('klein9b_te', 'Qwen3-8B FP8', -10000338, 'standard'),
        hf('klein9b_te_fp4', 'Qwen3-8B FP4', -10000466, 'lite'),
        hf('klein9b_te_full', 'Qwen3-8B', -10000337, 'full'),
      ],
      vae: [FLUX2_VAE, FLUX2_SMALL_DECODER_VAE],
    },
  },
  {
    arch: 'flux2dev',
    slots: {
      lightning: [hf('flux2dev_turbo', 'Flux 2 Dev Turbo v2', -10000107, 'standard', 'fast')],
      clip: [
        hf('flux2dev_te', 'Mistral-3-Small FP8', -10000326, 'standard'),
        hf('flux2dev_te_lite', 'Mistral-3-Small FP4', -10000360, 'lite'),
        hf('flux2dev_te_full', 'Mistral-3-Small BF16', -10000325, 'full'),
      ],
      vae: [FLUX2_VAE, FLUX2_SMALL_DECODER_VAE],
    },
  },
  // ── Wan 2.2 视频三条目 ──────────────────────────────────────────────────
  // 三条目共享 UMT5-XXL (text_encoders/); 14B 两档用 Wan 2.1 VAE, 5B 用 wan2.2_vae。
  // lightning 加速件: i2v/t2v 各 high/low 两件 (requiredWhen:'fast'), 5B 无。
  {
    arch: 'wan22_i2v',
    slots: {
      clip: WAN_UMT5_SLOTS,
      vae: WAN_21_VAE_SLOTS,
      lightning: [WAN22_I2V_LIGHTNING_HI, WAN22_I2V_LIGHTNING_LO],
    },
  },
  {
    arch: 'wan22_t2v',
    slots: {
      clip: WAN_UMT5_SLOTS,
      vae: WAN_21_VAE_SLOTS,
      lightning: [WAN22_T2V_LIGHTNING_HI, WAN22_T2V_LIGHTNING_LO],
    },
  },
  {
    arch: 'wan22_5b',
    slots: {
      clip: WAN_UMT5_SLOTS,
      vae: [WAN22_VAE],
    },
  },
  {
    arch: 'minimax_h3_image',
    slots: {
      clip: H3_TE_SLOTS,
      vae: [H3_IMAGE_VAE],
    },
  },
  {
    arch: 'minimax_h3',
    slots: {
      lightning: [hf('h3_fl2va_turbo', 'H3 FL2VA Turbo 8-step', -10000428, 'standard', 'fast')],
      clip: H3_TE_SLOTS,
      vae: H3_VIDEO_VAE_SLOTS,
      audio_vae: [H3_AUDIO_VAE],
    },
  },
  // minimax_h3_ref (Ref2VA 参考生成): 运行组件与 minimax_h3 完全相同,
  // 复用同一批 hf() 常量对象 (不重复创建, 保持 _ARCH_INDEX 单实例语义)。
  {
    arch: 'minimax_h3_ref',
    slots: {
      lightning: [hf('h3_ref2va_turbo', 'H3 Ref2VA Turbo 4-step', -10000429, 'standard', 'fast')],
      clip: H3_TE_SLOTS,
      vae: H3_VIDEO_VAE_SLOTS,
      audio_vae: [H3_AUDIO_VAE],
    },
  },
  {
    arch: 'ltx25',
    slots: {
      clip: [LTX25_TE_INT8, LTX25_TE_BF16],
      vae: [LTX25_VIDEO_DIFF_VAE, LTX25_VIDEO_CONV_VAE],
      audio_vae: [LTX25_AUDIO_VAE],
      spatial_upscaler: [LTX25_SPATIAL_UPSCALER],
    },
  },
]

const _ARCH_INDEX: Map<string, ArchComponents> = (() => {
  const m = new Map<string, ArchComponents>()
  for (const entry of COMPONENT_REGISTRY) m.set(entry.arch, entry)
  for (const [arch, { base }] of Object.entries(MODEL_VARIANTS)) {
    const entry = m.get(base)
    if (entry && !m.has(arch)) m.set(arch, { ...entry, arch })
  }
  return m
})()

const TIER_ORDER: Record<ComponentTier, number> = { standard: 0, lite: 1, full: 2 }

export const ALL_COMPONENT_SLOTS: readonly ComponentSlot[] = ['clip', 'clip2', 'vae', 'audio_vae', 'spatial_upscaler', 'lightning', 'reference']

function isRequired(file: ComponentFile, ctx?: ComponentContext): boolean {
  if (!file.requiredWhen) return true
  if (file.requiredWhen === 'fast') return ctx?.fast === true
  if (file.requiredWhen === 'fast_non_flf2v') return ctx?.fast === true && !ctx?.isFlf2v
  if (file.requiredWhen === 'ref') return ctx?.mode === 'ref'
  return true
}

export function requiredComponents(
  arch: string,
  tier?: ComponentTier,
  ctx?: ComponentContext,
): ComponentFile[] {
  const entry = _ARCH_INDEX.get(arch)
  if (!entry) return []
  const result: ComponentFile[] = []
  for (const slot of ALL_COMPONENT_SLOTS) {
    const files = entry.slots[slot]
    if (!files || files.length === 0) continue

    const conditional = files.filter(f => f.requiredWhen)
    if (conditional.length > 0) {
      for (const f of conditional) {
        if (isRequired(f, ctx)) result.push(f)
      }
      continue
    }

    let chosen: ComponentFile | undefined
    if (tier) chosen = files.find(f => f.tier === tier)
    if (!chosen) chosen = files.find(f => f.tier === 'standard')
    if (!chosen) chosen = files[0]
    if (chosen) result.push(chosen)
  }
  return result
}

export function componentsForSlot(arch: string, slot: ComponentSlot): ComponentFile[] {
  const entry = _ARCH_INDEX.get(arch)
  if (!entry) return []
  const files = entry.slots[slot]
  if (!files || files.length === 0) return []
  return [...files].sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier])
}

export function requiredComponentsForSlot(
  arch: string,
  slot: ComponentSlot,
  ctx?: ComponentContext,
): ComponentFile[] {
  return componentsForSlot(arch, slot).filter(file => isRequired(file, ctx))
}

export function requiredLoras(arch: string, ctx?: ComponentContext): ComponentFile[] {
  return [
    ...requiredComponentsForSlot(arch, 'lightning', ctx),
    ...requiredComponentsForSlot(arch, 'reference', ctx),
  ]
}

export function archsUsingFile(filename: string): string[] {
  const result: string[] = []
  for (const entry of COMPONENT_REGISTRY) {
    let found = false
    for (const slot of ALL_COMPONENT_SLOTS) {
      const files = entry.slots[slot]
      if (!files) continue
      if (files.some(f => f.filename === filename)) {
        found = true
        break
      }
    }
    if (found) result.push(entry.arch)
  }
  return result
}

/**
 * 用途: 模型页隐藏 / LoRA 选择器同源过滤。
 * 加速件文件名必须在此集合内, 否则会泄漏进 LoRA 选择器。
 */
export const COMPONENT_FILENAMES: ReadonlySet<string> = (() => {
  const s = new Set<string>()
  for (const entry of COMPONENT_REGISTRY) {
    for (const slot of ALL_COMPONENT_SLOTS) {
      const files = entry.slots[slot]
      if (!files) continue
      for (const f of files) s.add(f.filename)
    }
  }
  return s
})()

/**
 * 剥掉量化/精度后缀得到家族词干, 用于"兼容版本"匹配。
 */
export function stemOf(filename: string): string {
  let s = filename.includes('/') ? filename.slice(filename.lastIndexOf('/') + 1) : filename
  s = s.includes('.') ? s.slice(0, s.lastIndexOf('.')) : s
  s = s.toLowerCase()
  const suffixRe = /(?:fp32|fp16|bf16|fp8|fp4|e4m3fn|e5m2|scaled|mixed|base|q\d+|int8|convrot|w4a8|gguf)$/
  const sepRe = /[_-]$/
  // 循环剥除: 'fp8mixed' 需要两轮 (先剥 'mixed', 再剥 'fp8' + 分隔符)
  let prev = ''
  while (prev !== s) {
    prev = s
    if (suffixRe.test(s)) s = s.replace(suffixRe, '')
    else break
    if (sepRe.test(s)) s = s.replace(sepRe, '')
  }
  return s
}
