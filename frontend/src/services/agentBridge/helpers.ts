import { MODEL_TYPES } from '@/config/model-types'
import { HF_VERSION_INDEX, fileDirectory } from '@/config/huggingface-models'
import { joinFilePath } from '@/utils/filePath'
import type { GenerateReadyState } from '@/services/agentBridge'

export const VALID_IMAGE_FORMATS = new Set(['png', 'jpeg', 'jpg', 'webp', 'tiff', 'bmp'])

export function asString(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined
}

export function asNumber(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v)
    if (Number.isFinite(n)) return n
  }
  return undefined
}

export function asBoolean(v: unknown): boolean | undefined {
  return typeof v === 'boolean' ? v : undefined
}

export function asRecord(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined
}

export function describeNotReady(state: GenerateReadyState): string {
  if (state.stateFailed) return 'Failed to load generate workspace state from server.'
  if (state.gateState === 'offline') return 'ComfyUI is offline. Please start ComfyUI first.'
  if (state.gateState === 'starting') return 'ComfyUI is still starting up. Please try again shortly.'
  if (state.gateState === 'error') return 'Failed to check ComfyUI status.'
  return 'Generate page is still loading options and workspace state (timed out).'
}

export function findWhitelistDownloadHint(path: string): { sha256?: string; url?: string; size_mb?: number } {
  for (const entry of HF_VERSION_INDEX.values()) {
    const f = entry.version.file
    const dir = fileDirectory(f)
    if (!dir) continue
    if (joinFilePath(dir, f.filename) === path) {
      return {
        ...(f.sha256 ? { sha256: f.sha256 } : { url: f.url }),
        ...(f.sizeBytes ? { size_mb: Math.round(f.sizeBytes / (1024 * 1024)) } : {}),
      }
    }
  }
  return {}
}

export function matchResolutionPreset(
  config: (typeof MODEL_TYPES)[string] | undefined,
  width: number,
  height: number,
  isVideo: boolean,
): string {
  const candidate = `${width}x${height}`
  if (!config) return 'custom'
  if (isVideo) {
    const presets = config.videoDefaults?.presets
    if (presets) {
      for (const tier of Object.values(presets)) {
        for (const dims of Object.values(tier as Record<string, { width?: number; height?: number }>)) {
          if (dims && dims.width === width && dims.height === height) {
            return candidate
          }
        }
      }
    }
    return 'custom'
  }
  return config.resolutions.some(r => r.value === candidate) ? candidate : 'custom'
}
