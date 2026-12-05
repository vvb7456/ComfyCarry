import type { LineRange } from '@/components/agent/diff/types'

export type ArtifactKind =
  | 'markdown'
  | 'code'
  | 'image'
  | 'svg'
  | 'video'
  | 'audio'
  | 'pdf'
  | 'html'
  | 'table'
  | 'binary'

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  opus: 'audio/ogg',
  weba: 'audio/webm',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  ogv: 'video/ogg',
  mkv: 'video/x-matroska',
  pdf: 'application/pdf',
  html: 'text/html',
  htm: 'text/html',
  md: 'text/markdown',
  markdown: 'text/markdown',
  mdx: 'text/markdown',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
}

const BINARY_EXTS = new Set([
  'safetensors', 'ckpt', 'pt', 'pth', 'bin', 'onnx', 'gguf', 'pkl', 'pickle',
  'zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar', 'zst',
  'exe', 'dll', 'so', 'dylib', 'wasm', 'pyc', 'pyo', 'class', 'o', 'a',
  'ttf', 'otf', 'woff', 'woff2', 'eot',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'sqlite', 'db',
])

const CODE_LANG_BY_EXT: Record<string, string> = {
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'tsx',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'jsx',
  vue: 'vue',
  py: 'python',
  pyw: 'python',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  ps1: 'powershell',
  json: 'json',
  jsonc: 'jsonc',
  json5: 'jsonc',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'toml',
  ini: 'ini',
  cfg: 'ini',
  conf: 'ini',
  env: 'ini',
  properties: 'ini',
  css: 'css',
  scss: 'css',
  less: 'css',
  html: 'html',
  htm: 'html',
  xml: 'xml',
  svg: 'xml',
  md: 'markdown',
  markdown: 'markdown',
  mdx: 'markdown',
  sql: 'sql',
  rs: 'rust',
  go: 'go',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  diff: 'diff',
  patch: 'diff',
  log: 'log',
  dockerfile: 'docker',
  nginx: 'nginx',
  csv: 'plaintext',
  tsv: 'plaintext',
  txt: 'plaintext',
}

export function getExtension(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? ''
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return ''
  return name.slice(dot + 1).toLowerCase()
}

export function getDirAndName(path: string): { dir: string; name: string } {
  const trimmed = path.replace(/[/\\]+$/, '')
  const idx = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  if (idx < 0) return { dir: '', name: trimmed }
  return {
    dir: trimmed.slice(0, idx + 1),
    name: trimmed.slice(idx + 1),
  }
}

export function getDirectoryPath(path: string): string {
  const trimmed = path.replace(/[/\\]+$/, '')
  const idx = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  if (idx < 0) return ''
  if (idx === 0) return '/'
  return trimmed.slice(0, idx)
}

export function detectArtifactMime(path: string): string | undefined {
  return MIME_BY_EXT[getExtension(path)]
}

export function detectArtifactKind(path: string): ArtifactKind {
  const ext = getExtension(path)
  if (BINARY_EXTS.has(ext)) return 'binary'
  const mime = MIME_BY_EXT[ext]
  if (!mime) return 'code'
  if (mime === 'image/svg+xml') return 'svg'
  if (mime === 'application/pdf') return 'pdf'
  if (mime === 'text/html') return 'html'
  if (mime === 'text/markdown') return 'markdown'
  if (mime === 'text/csv' || mime === 'text/tab-separated-values') return 'table'
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('audio/')) return 'audio'
  if (mime.startsWith('video/')) return 'video'
  return 'code'
}

export function isStreamingMediaKind(kind: ArtifactKind): boolean {
  return kind === 'image' || kind === 'video' || kind === 'audio' || kind === 'pdf'
}

export function isPreviewToggleableKind(kind: ArtifactKind): boolean {
  return kind === 'markdown' || kind === 'svg' || kind === 'table' || kind === 'html'
}

export function detectCodeLanguage(path: string): string {
  const { name } = getDirAndName(path)
  const lower = name.toLowerCase()
  if (lower === 'dockerfile' || lower.startsWith('dockerfile.')) return 'docker'
  if (lower === '.env' || lower.startsWith('.env.')) return 'ini'
  if (lower === '.bashrc' || lower === '.zshrc' || lower === '.profile') return 'bash'
  const ext = getExtension(path)
  return CODE_LANG_BY_EXT[ext] ?? 'plaintext'
}

export function buildRawFileUrl(path: string, opts?: { mtime?: number; download?: boolean }): string {
  const params = new URLSearchParams({ path })
  if (opts?.mtime !== undefined && Number.isFinite(opts.mtime)) {
    params.set('v', String(opts.mtime))
  }
  if (opts?.download) {
    params.set('download', '1')
  }
  return `/api/files/raw?${params.toString()}`
}

export interface ParsedFileLink {
  path: string
  selection?: LineRange
  isExternal: boolean
}

const MAX_LINE_NUMBER = 1_000_000
const LINE_HASH_SUFFIX = /^(.*?)#L(\d+)(?:C\d+)?(?:-L?(\d+)(?:C\d+)?)?$/i
const LINE_COLON_SUFFIX = /^(.*?):(\d+)(?::\d+)?(?:-(\d+)(?::\d+)?)?:?$/

function toLineRange(first: number, second: number): LineRange | undefined {
  if (
    !Number.isSafeInteger(first) ||
    !Number.isSafeInteger(second) ||
    first < 1 ||
    second < 1 ||
    first > MAX_LINE_NUMBER ||
    second > MAX_LINE_NUMBER
  ) {
    return undefined
  }
  return { start: Math.min(first, second), end: Math.max(first, second) }
}

function parsePathLineSuffix(input: string): { path: string; selection?: LineRange } {
  const hashMatch = input.match(LINE_HASH_SUFFIX)
  if (hashMatch) {
    const first = Number(hashMatch[2])
    const second = hashMatch[3] ? Number(hashMatch[3]) : first
    return { path: hashMatch[1] ?? '', selection: toLineRange(first, second) }
  }

  const colonMatch = input.match(LINE_COLON_SUFFIX)
  if (colonMatch && !/^[a-z]:?$/i.test(colonMatch[1] ?? '')) {
    const first = Number(colonMatch[2])
    const second = colonMatch[3] ? Number(colonMatch[3]) : first
    return { path: colonMatch[1] ?? '', selection: toLineRange(first, second) }
  }

  return { path: input, selection: undefined }
}

function decodePathSafely(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export function normalizePosixPath(input: string, decode = false): string {
  const withoutProtocol = input
    .replace(/^file:\/\/(?:localhost)?/i, '')
    .replace(/^\/([a-z]:\/)/i, '$1')
  const decoded = decode ? decodePathSafely(withoutProtocol) : withoutProtocol
  const trimmed = decoded.replace(/^\.\//, '').replace(/\/+$/, '')
  if (!trimmed) return ''

  const rootMarker = ['{workspace}', '{ComfyUI}'].find(
    (m) => trimmed === m || trimmed.startsWith(`${m}/`),
  )
  const prefix = rootMarker ? `${rootMarker}/` : trimmed.startsWith('/') ? '/' : ''
  const rest = rootMarker
    ? trimmed.slice(rootMarker.length).replace(/^\/+/, '')
    : prefix
      ? trimmed.slice(1)
      : trimmed

  const out: string[] = []
  for (const part of rest.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (out.length > 0 && out[out.length - 1] !== '..') {
        out.pop()
      } else if (!prefix) {
        out.push('..')
      }
      continue
    }
    out.push(part)
  }

  if (rootMarker) {
    return out.length > 0 ? `${rootMarker}/${out.join('/')}` : rootMarker
  }
  return `${prefix}${out.join('/')}`
}

export function isAbsoluteFilePath(path: string): boolean {
  return (
    path.startsWith('/') ||
    path.startsWith('{workspace}') ||
    path.startsWith('{ComfyUI}') ||
    /^[a-z]:\//i.test(path)
  )
}

export function resolveRelativePath(baseDir: string, href: string): string {
  const target = href.replace(/\\/g, '/')
  if (isAbsoluteFilePath(target)) return normalizePosixPath(target)
  const dir = baseDir.replace(/\\/g, '/').replace(/\/+$/, '')
  if (!dir) return normalizePosixPath(target)
  return normalizePosixPath(`${dir}/${target}`)
}

export function parseFileLink(rawHref: string): ParsedFileLink {
  const raw = rawHref.trim().replace(/\\/g, '/')
  if (!raw || raw.startsWith('#')) {
    return { path: '', isExternal: false }
  }

  if (/^(?:https?|mailto|tel|javascript|data|blob):/i.test(raw)) {
    return { path: raw, isExternal: true }
  }

  const isFileUrl = /^file:\/\//i.test(raw)
  const extracted = parsePathLineSuffix(raw)
  let rawPath = extracted.path
  let selection = extracted.selection

  if (isFileUrl) {
    if (!selection && rawPath === raw) {
      const withoutFrag = raw.replace(/(\.[a-z0-9]+)#[^/.]*$/i, '$1')
      const withoutQuery = withoutFrag.split('?', 1)[0] ?? ''
      const retried = parsePathLineSuffix(withoutQuery)
      rawPath = retried.path
      selection = retried.selection
    } else {
      rawPath = rawPath.split('?', 1)[0] ?? ''
    }
  } else {
    rawPath = rawPath.split('?', 1)[0] ?? ''
    if (!selection && rawPath.includes('#')) {
      rawPath = rawPath.split('#', 1)[0] ?? ''
    }
  }

  // 拒绝 UNC 网络共享路径 //host/share
  if (/^file:\/\/(?!(?:localhost)?\/)/i.test(raw) || rawPath.startsWith('//')) {
    return { path: '', isExternal: false }
  }

  return {
    path: normalizePosixPath(rawPath, isFileUrl),
    selection,
    isExternal: false,
  }
}

export interface ParsedDelimitedTable {
  rows: string[][]
  total: number
  columns: number
  truncated: boolean
}

/** RFC 4180 CSV/TSV 解析器，支持引号内换行、逗号与双引号转义；超出 limit 行仅计数不保留。 */
export function parseDelimited(text: string, delimiter: string, limit = 1000): ParsedDelimitedTable {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  let total = 0

  const endRow = () => {
    row.push(field)
    field = ''
    const blank = row.length === 1 && row[0] === ''
    if (!blank) {
      total += 1
      if (rows.length < limit) rows.push(row)
    }
    row = []
  }

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (quoted) {
      if (ch !== '"') {
        field += ch
        continue
      }
      if (text[i + 1] === '"') {
        field += '"'
        i += 1
        continue
      }
      quoted = false
      continue
    }

    if (ch === '"' && field === '') {
      quoted = true
      continue
    }

    if (ch === delimiter) {
      row.push(field)
      field = ''
      continue
    }

    if (ch === '\r') continue

    if (ch === '\n') {
      endRow()
      continue
    }

    field += ch
  }

  if (field !== '' || row.length > 0) endRow()
  const columns = rows.reduce((max, r) => Math.max(max, r.length), 0)

  return { rows, total, columns, truncated: total > rows.length }
}

export interface FrontmatterProperty {
  key: string
  value: string
  code: boolean
}

const FRONTMATTER_RE = /^\uFEFF?---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)??---[ \t]*(?:\r?\n|$)/
const YAML_INLINE_COMMENT_RE = /(?:^|\s)#/

function readFrontmatterProperty(head: string, rest: string[]): FrontmatterProperty | undefined {
  const match = /^([^\s:][^:]*?):(?:[ \t]+(.*))?$/.exec(head)
  if (!match) return undefined
  const key = match[1]!
  const value = (match[2] ?? '').trim()

  let lastNonEmpty = -1
  for (let i = rest.length - 1; i >= 0; i--) {
    if (rest[i]!.trim()) {
      lastNonEmpty = i
      break
    }
  }
  const block = rest.slice(0, lastNonEmpty + 1)

  if (/^["']/.test(value)) {
    const quoted = /^"([^"\\]*)"$|^'([^']*)'$/.exec(value)
    if (!quoted || block.length > 0) return undefined
    return { key, value: quoted[1] ?? quoted[2] ?? '', code: false }
  }

  if (YAML_INLINE_COMMENT_RE.test(value)) return undefined
  if (block.length === 0) return { key, value, code: false }

  const indents = block.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length)
  const indent = indents.length > 0 ? Math.min(...indents) : 0
  const lines = block.map((l) => l.slice(indent))

  if (/^\|[+-]?\d?$/.test(value)) {
    return { key, value: lines.join('\n'), code: false }
  }

  if (value) {
    const folded = /^>[+-]?\d?$/.test(value)
    if (!folded && lines.some((l) => YAML_INLINE_COMMENT_RE.test(l))) return undefined
    const words = [folded ? '' : value, ...lines.map((l) => l.trim())].filter(Boolean)
    return { key, value: words.join(' '), code: false }
  }

  return { key, value: lines.join('\n'), code: true }
}

function parseFrontmatterProperties(yaml: string): FrontmatterProperty[] | undefined {
  const lines = yaml.split('\n').filter((line) => !line.startsWith('#'))
  const starts: number[] = []
  for (let i = 0; i < lines.length; i++) {
    if (/^[^\s-]|^-[^\s]/.test(lines[i]!)) starts.push(i)
  }
  if (starts.length === 0) return undefined
  if (lines.slice(0, starts[0]).some((line) => line.trim())) return undefined

  const props: FrontmatterProperty[] = []
  for (let i = 0; i < starts.length; i++) {
    const start = starts[i]!
    const end = starts[i + 1]
    const prop = readFrontmatterProperty(lines[start]!, lines.slice(start + 1, end))
    if (!prop) return undefined
    props.push(prop)
  }
  return props
}

export function splitFrontmatter(text: string): { properties?: FrontmatterProperty[]; body: string } {
  const match = FRONTMATTER_RE.exec(text)
  if (!match) return { body: text }

  const body = text.slice(match[0].length)
  const yaml = (match[1] ?? '').replace(/\r\n?/g, '\n')
  if (!yaml.trim()) return { body }

  const properties = parseFrontmatterProperties(yaml)
  if (properties) return { properties, body }

  let longest = 0
  for (const run of yaml.matchAll(/`+/g)) {
    if (run[0].length > longest) longest = run[0].length
  }
  const fence = '`'.repeat(Math.max(3, longest + 1))
  const block = `${fence}yaml\n${yaml}\n${fence}`
  return { body: body.trim() ? `${block}\n\n${body}` : block }
}
