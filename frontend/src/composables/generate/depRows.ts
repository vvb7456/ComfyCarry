import type { DepRow } from './useDependencyStatus'
import {
  requiredComponents,
  requiredLoras,
  componentsForSlot,
  COMPONENT_FILENAMES,
  type ComponentFile,
  type ComponentContext,
  type ComponentSlot,
} from '@/config/component-registry'
import { HF_VERSION_INDEX } from '@/config/huggingface-models'

export type SelectableComponentSlot = 'clip' | 'clip2' | 'vae' | 'audio_vae'

export interface ComponentSlotResolution {
  /** 高级设置各槽位当前选中的文件名（空串表示未选） */
  selected?: Partial<Record<SelectableComponentSlot, string>>
  /** 本机 ComfyUI 已扫描到的可用文件名列表（来自 options.clips / options.vaes / options.latentUpscaleModels） */
  available?: {
    clips?: readonly string[]
    vaes?: readonly string[]
    latentUpscaleModels?: readonly string[]
  }
}

const SELECTABLE_SLOTS: ReadonlySet<ComponentSlot> = new Set(['clip', 'clip2', 'vae', 'audio_vae'])
const ALL_SLOTS: readonly ComponentSlot[] = ['clip', 'clip2', 'vae', 'audio_vae', 'spatial_upscaler', 'lightning', 'reference']

function basename(name: string): string {
  return name.includes('/') ? name.slice(name.lastIndexOf('/') + 1) : name
}

function matchLocal(list: readonly string[], filename: string): string | undefined {
  return list.find(name => name === filename || name.endsWith('/' + filename))
}

function slotOf(arch: string, f: ComponentFile): ComponentSlot | undefined {
  return ALL_SLOTS.find(slot => componentsForSlot(arch, slot).some(x => x.id === f.id))
}

function rowFromComponent(
  arch: string,
  slot: ComponentSlot | undefined,
  f: ComponentFile,
  t: (key: string) => string,
  opts?: { filename?: string; installed?: boolean },
): DepRow {
  return {
    id: f.id,
    label: f.label,
    hint: roleText(arch, slot, t),
    bytes: f.bytes,
    required: true,
    ...(opts?.installed ? { installed: true } : {}),
    files: [{
      filename: opts?.filename ?? f.filename,
      url: f.url,
      directory: f.directory,
      hf: HF_VERSION_INDEX.get(f.hfVersionId),
    }],
    meta: f,
  }
}

/**
 * 运行组件 (拆分形态的 UNet 外挂件) → 依赖行。
 *
 * 依赖状态机与展示组件都是通用的, 架构相关的知识 (哪个文件是文本编码器/VAE/
 * 加速件) 在这里一次性折进行的 hint, 组件侧不再认识 registry。
 *
 * 传入 resolution 时，对用户可在高级设置切换的槽位 (clip/clip2/vae/audio_vae)：
 * 只要用户已选定本机存在的有效文件，或本机已装同槽任一官方档位，即直接识别为已就绪，
 * 不再强迫补下 standard 档；条件 LoRA (lightning/reference) 保持严格校验。
 */
export function componentDepRows(
  arch: string,
  ctx: ComponentContext | undefined,
  t: (key: string) => string,
  packaging: 'checkpoint' | 'split' = 'split',
  resolution?: ComponentSlotResolution,
): DepRow[] {
  const files = packaging === 'split' ? requiredComponents(arch, undefined, ctx) : requiredLoras(arch, ctx)
  const rows: DepRow[] = []

  for (const f of files) {
    const slot = slotOf(arch, f)
    if (slot === 'spatial_upscaler' && resolution?.available?.latentUpscaleModels) {
      const localName = matchLocal(resolution.available.latentUpscaleModels, f.filename)
      rows.push(rowFromComponent(arch, slot, f, t, localName ? { filename: localName, installed: true } : undefined))
      continue
    }
    if (packaging !== 'split' || !resolution || !slot || !SELECTABLE_SLOTS.has(slot)) {
      rows.push(rowFromComponent(arch, slot, f, t))
      continue
    }

    const selectableSlot = slot as SelectableComponentSlot
    const localList = (selectableSlot === 'clip' || selectableSlot === 'clip2')
      ? (resolution.available?.clips ?? [])
      : (resolution.available?.vaes ?? [])
    const picked = resolution.selected?.[selectableSlot]?.trim() || ''
    const pickedExists = !!picked && localList.includes(picked)
    const slotAlts = componentsForSlot(arch, selectableSlot)

    if (pickedExists) {
      const pickedBase = basename(picked)
      const matchedAlt = slotAlts.find(alt => alt.filename === pickedBase)
      if (matchedAlt) {
        rows.push(rowFromComponent(arch, slot, matchedAlt, t, { filename: picked, installed: true }))
        continue
      }
      // 命中其他架构/槽位的官方文件时不视为本槽位已满足，避免跨架构误选掩盖缺失组件
      const isOtherKnownOfficial = COMPONENT_FILENAMES.has(pickedBase)
        || [...HF_VERSION_INDEX.values()].some(entry => entry.version.file.filename === pickedBase)
      if (!isOtherKnownOfficial) {
        // 用户显式选用了本机自定义文件（不在白名单中），该槽位已满足，不再强制要求下载标准档
        continue
      }
    }

    let installedAlt: { file: ComponentFile; localName: string } | undefined
    for (const alt of slotAlts) {
      const localName = matchLocal(localList, alt.filename)
      if (localName) {
        installedAlt = { file: alt, localName }
        break
      }
    }
    if (installedAlt) {
      rows.push(rowFromComponent(arch, slot, installedAlt.file, t, {
        filename: installedAlt.localName,
        installed: true,
      }))
      continue
    }

    rows.push(rowFromComponent(arch, slot, f, t))
  }

  return rows
}

function roleText(arch: string, slot: ComponentSlot | undefined, t: (key: string) => string): string {
  if (slot === 'clip') {
    // 该架构有 clip2 → 本件是"文本编码器 1", 否则是唯一的"文本编码器"
    return componentsForSlot(arch, 'clip2').length > 0
      ? t('generate.components.role_text_encoder_1')
      : t('generate.components.role_text_encoder')
  }
  if (slot === 'clip2') return t('generate.components.role_text_encoder_2')
  if (slot === 'vae') return t('generate.components.role_vae')
  if (slot === 'audio_vae') return t('generate.components.role_audio_vae')
  if (slot === 'spatial_upscaler') return t('generate.components.role_spatial_upscaler')
  if (slot === 'lightning') return t('generate.components.fast_files_hint')
  if (slot === 'reference') return t('generate.components.ref_files_hint')
  return ''
}
