import type { IconName } from '@/config/icon-codepoints'
import type { AgentImageAttachment } from '@/types/agent'

export const ALLOWED_IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/bmp', 'image/gif'])
export const MAX_IMAGE_BYTES = 50 * 1024 * 1024
export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024

const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|bmp|gif)$/i
const VIDEO_EXT_RE = /\.(?:mp4|webm|mov|mkv|avi)$/i
const AUDIO_EXT_RE = /\.(?:mp3|wav|ogg|flac|m4a|aac)$/i
const ARCHIVE_EXT_RE = /\.(?:zip|tar|gz|tgz|7z|rar)$/i

export function isImageAttachment(
  att: Pick<AgentImageAttachment, 'mime_type' | 'name' | 'uploaded_filename' | 'data'> | null | undefined,
): boolean {
  if (!att) return false
  const mime = (att.mime_type || '').split(';')[0]!.trim().toLowerCase()
  if (ALLOWED_IMAGE_MIME.has(mime)) return true
  if (mime && mime !== 'application/octet-stream') return false
  const probe = att.name || att.uploaded_filename || att.data || ''
  return IMAGE_EXT_RE.test(probe.split(/[?#]/)[0] || '')
}

export function getAttachmentIcon(
  att: Pick<AgentImageAttachment, 'mime_type' | 'name' | 'uploaded_filename' | 'data'>,
): IconName {
  if (isImageAttachment(att)) return 'image'
  const mime = (att.mime_type || '').toLowerCase()
  const probe = (att.name || att.uploaded_filename || att.data || '').split(/[?#]/)[0] || ''
  if (mime.startsWith('video/') || VIDEO_EXT_RE.test(probe)) return 'videocam'
  if (mime.startsWith('audio/') || AUDIO_EXT_RE.test(probe)) return 'music_note'
  if (ARCHIVE_EXT_RE.test(probe) || mime.includes('zip') || mime.includes('compressed')) return 'inventory_2'
  return 'description'
}

export function formatAttachmentSize(bytes?: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return ''
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace(/\.0$/, '')} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`
}

export function resolveImageSrc(img: AgentImageAttachment | string): string {
  if (typeof img === 'string') return img
  if (img.preview_url) return img.preview_url
  const raw = (img.data || '').trim()
  if (!raw) return ''
  if (/^(?:data:|https?:\/\/|blob:|\/)/i.test(raw)) return raw
  const mime = img.mime_type || 'image/png'
  return `data:${mime};base64,${raw}`
}

export function extractImagesFromResult(result: unknown): string[] {
  if (!result || typeof result !== 'object') return []
  const urls: string[] = []
  const seen = new Set<string>()
  const push = (val: unknown) => {
    if (typeof val !== 'string') return
    const s = val.trim()
    if (!s || seen.has(s)) return
    if (/^(?:data:image\/|https?:\/\/.+\.(?:png|jpe?g|webp|gif)(?:[?#].*)?$|\/api\/comfyui\/view\?)/i.test(s)) {
      seen.add(s)
      urls.push(s)
    }
  }

  const walk = (node: unknown, depth: number) => {
    if (depth > 3 || !node) return
    if (typeof node === 'string') {
      push(node)
      return
    }
    if (Array.isArray(node)) {
      for (const item of node.slice(0, 12)) walk(item, depth + 1)
      return
    }
    if (typeof node === 'object') {
      const obj = node as Record<string, unknown>
      if (typeof obj.image_url === 'string') push(obj.image_url)
      if (typeof obj.preview_url === 'string') push(obj.preview_url)
      if (typeof obj.url === 'string') push(obj.url)
      if (Array.isArray(obj.images)) {
        for (const item of obj.images.slice(0, 8)) {
          if (item && typeof item === 'object') {
            const o = item as Record<string, unknown>
            if (typeof o.data === 'string') {
              const src = resolveImageSrc({
                data: o.data,
                mime_type: typeof o.mime_type === 'string' ? o.mime_type : 'image/png',
                preview_url: typeof o.preview_url === 'string' ? o.preview_url : undefined,
              })
              if (src && !seen.has(src)) {
                seen.add(src)
                urls.push(src)
              }
            } else {
              walk(o, depth + 1)
            }
          } else {
            walk(item, depth + 1)
          }
        }
      }
      if (Array.isArray(obj.outputs)) walk(obj.outputs, depth + 1)
    }
  }

  walk(result, 0)
  return urls
}

export function revokeAttachmentPreview(
  att?: Pick<AgentImageAttachment, 'preview_url'> | null,
): void {
  const url = att?.preview_url
  if (!url || !url.startsWith('blob:')) return
  try {
    URL.revokeObjectURL(url)
  } catch {
    // ignore
  }
}

export function revokeAttachmentPreviews(
  list?: ReadonlyArray<Pick<AgentImageAttachment, 'preview_url'>> | null,
): void {
  if (!list?.length) return
  for (const item of list) {
    revokeAttachmentPreview(item)
  }
}

export function fileToPendingUpload(file: File): AgentImageAttachment {
  const mime = file.type || 'application/octet-stream'
  const isImg = mime.startsWith('image/') || (!file.type && IMAGE_EXT_RE.test(file.name || ''))
  const previewUrl = isImg && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
    ? URL.createObjectURL(file)
    : undefined
  return {
    data: previewUrl || '',
    mime_type: mime,
    name: file.name || 'file',
    size: file.size,
    file,
    ...(previewUrl ? { preview_url: previewUrl } : {}),
  }
}

export function fileToAttachment(file: File): Promise<AgentImageAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : ''
      if (!dataUrl) {
        reject(new Error('Failed to read image'))
        return
      }
      const marker = ';base64,'
      const markerIdx = dataUrl.indexOf(marker)
      const mime = dataUrl.startsWith('data:') && markerIdx > 5
        ? dataUrl.slice(5, markerIdx)
        : (file.type || 'image/png')
      const base64 = markerIdx >= 0 ? dataUrl.slice(markerIdx + marker.length) : dataUrl
      // 预览改用轻量 ObjectURL，避免在 data 与 preview_url 中存双份大体积 base64
      const previewUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? URL.createObjectURL(file)
        : undefined
      resolve({
        data: base64,
        mime_type: mime,
        name: file.name || 'image.png',
        ...(previewUrl ? { preview_url: previewUrl } : {}),
      })
    }
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read image'))
    reader.readAsDataURL(file)
  })
}

export function toEpochMs(ts: number | string | undefined | null): number {
  if (ts === undefined || ts === null || ts === '') return 0
  if (typeof ts === 'number') {
    if (!Number.isFinite(ts) || ts <= 0) return 0
    return ts < 1e12 ? ts * 1000 : ts
  }
  const trimmed = ts.trim()
  if (!trimmed) return 0
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed)
    if (!Number.isFinite(n) || n <= 0) return 0
    return n < 1e12 ? n * 1000 : n
  }
  const parsed = Date.parse(trimmed)
  return Number.isFinite(parsed) ? parsed : 0
}

export function formatShortTime(
  ts: number | string | undefined | null,
  locale: string,
  justNowLabel: string,
): string {
  const ms = toEpochMs(ts)
  if (!ms) return ''
  const diff = Date.now() - ms
  if (diff >= 0 && diff < 45_000) return justNowLabel
  const date = new Date(ms)
  const now = new Date()
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  }
  return date.toLocaleDateString(locale, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}
