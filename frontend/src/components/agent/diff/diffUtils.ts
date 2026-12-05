import {
  parseDiffFromFile,
  parsePatchFiles,
  processFile,
  Virtualizer,
  type FileDiffMetadata,
  type VirtualFileMetrics,
} from '@pierre/diffs'
import type { DiffItem } from './types'

export const MAX_DIFF_CHANGED_LINES = 500
export const LARGE_FILE_BYTES = 500_000
export const VIRTUALIZE_LINE_THRESHOLD = 200
export const DEFAULT_HUNK_CONTEXT = 4

export const VIRTUAL_METRICS: Partial<VirtualFileMetrics> = {
  lineHeight: 22,
  hunkSeparatorHeight: 24,
  spacing: 0,
}

const DIFF_CACHE_LIMIT = 24
const fileDiffCache = new Map<string, FileDiffMetadata>()

function fnv1aHash(input: string): string {
  let hash = 0x811c9dc5
  const step = input.length > 8192 ? Math.ceil(input.length / 4096) : 1
  for (let i = 0; i < input.length; i += step) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return `${input.length}:${(hash >>> 0).toString(36)}`
}

function cachedFileDiff(key: string, build: () => FileDiffMetadata): FileDiffMetadata {
  const hit = fileDiffCache.get(key)
  if (hit) {
    fileDiffCache.delete(key)
    fileDiffCache.set(key, hit)
    return hit
  }

  const value = build()
  fileDiffCache.set(key, value)
  while (fileDiffCache.size > DIFF_CACHE_LIMIT) {
    const oldest = fileDiffCache.keys().next().value
    if (oldest === undefined) break
    fileDiffCache.delete(oldest)
  }
  return value
}

function emptyFileDiff(file: string): FileDiffMetadata {
  return parseDiffFromFile({ name: file, contents: '' }, { name: file, contents: '' })
}

function splitPatch(patch: string) {
  const start = patch.search(/^@@ /m)
  const header = start === -1 ? patch : patch.slice(0, start)
  const body = start === -1 ? '' : patch.slice(start)

  try {
    const hunks = body
      ? (processFile(`--- a\n+++ a\n${body}`, { isGitDiff: false, throwOnError: true })?.hunks ?? [])
      : []
    return { header, body, hunks }
  } catch {
    return undefined
  }
}

function completePatch(patch: string) {
  const parsed = splitPatch(patch)
  if (!parsed) return undefined

  if (
    !parsed.header.startsWith('diff --git ') &&
    !/^--- [^\n]*\t\r?\n\+\+\+ [^\n]*\t(?:\r?\n|$)/m.test(parsed.header)
  ) {
    return undefined
  }

  if (parsed.hunks.length !== 1) return undefined
  const hunk = parsed.hunks[0]
  if (!hunk) return undefined

  if (
    hunk.deletionStart + (hunk.deletionCount ? 0 : 1) > 1 ||
    hunk.additionStart + (hunk.additionCount ? 0 : 1) > 1
  ) {
    return undefined
  }

  const lines: string[] = []
  const before: Array<{ text: string; newline: boolean }> = []
  const after: Array<{ text: string; newline: boolean }> = []
  let previous: '-' | '+' | ' ' | undefined

  for (const line of parsed.body.split('\n').slice(1)) {
    if (before.length >= hunk.deletionCount && after.length >= hunk.additionCount && !line.startsWith('\\')) break
    lines.push(line)

    if (line.startsWith('\\')) {
      if (previous === '-' || previous === ' ') {
        const last = before[before.length - 1]
        if (last) last.newline = false
      }
      if (previous === '+' || previous === ' ') {
        const last = after[after.length - 1]
        if (last) last.newline = false
      }
      continue
    }

    if (line.startsWith('-')) {
      before.push({ text: line.slice(1), newline: true })
      previous = '-'
      continue
    }

    if (line.startsWith('+')) {
      after.push({ text: line.slice(1), newline: true })
      previous = '+'
      continue
    }

    before.push({ text: line.slice(1), newline: true })
    after.push({ text: line.slice(1), newline: true })
    previous = ' '
  }

  const joinLines = (items: Array<{ text: string; newline: boolean }>) =>
    items.map((item) => item.text + (item.newline ? '\n' : '')).join('')

  return { before: joinLines(before), after: joinLines(after), lines }
}

function splitHunk(lines: string[], context: number): string {
  const rows: Array<{ line: string; marker?: string }> = []
  for (const line of lines) {
    if (line.startsWith('\\')) {
      const prev = rows[rows.length - 1]
      if (prev) prev.marker = line
      continue
    }
    rows.push({ line })
  }

  const changes: number[] = []
  for (let i = 0; i < rows.length; i++) {
    if (!rows[i]!.line.startsWith(' ')) changes.push(i)
  }

  const ranges: Array<{ start: number; end: number }> = []
  for (const idx of changes) {
    const start = Math.max(0, idx - context)
    const end = Math.min(rows.length - 1, idx + context)
    const prev = ranges[ranges.length - 1]
    if (prev && start <= prev.end + 1) {
      prev.end = end
    } else {
      ranges.push({ start, end })
    }
  }

  const positions: Array<{ old: number; new: number }> = [{ old: 0, new: 0 }]
  for (const row of rows) {
    const curr = positions[positions.length - 1]!
    positions.push({
      old: curr.old + (row.line.startsWith('+') ? 0 : 1),
      new: curr.new + (row.line.startsWith('-') ? 0 : 1),
    })
  }

  return ranges
    .map((range) => {
      const start = positions[range.start]!
      const end = positions[range.end + 1]!
      const oldCount = end.old - start.old
      const newCount = end.new - start.new
      const body = rows
        .slice(range.start, range.end + 1)
        .map((row) => (row.marker ? `${row.line}\n${row.marker}` : row.line))
        .join('\n')
      return `@@ -${oldCount === 0 ? start.old : start.old + 1},${oldCount} +${newCount === 0 ? start.new : start.new + 1},${newCount} @@\n${body}`
    })
    .join('\n')
}

function trimContext(patch: string, context: number): string {
  if (context >= DEFAULT_HUNK_CONTEXT) return patch
  const lines = patch.split('\n')
  const out: string[] = []
  let skip = 0

  for (let index = 0; index < lines.length; index++) {
    if (index < skip) continue
    const line = lines[index]!
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/.exec(line)
    if (!header) {
      out.push(line)
      continue
    }

    let end = lines.length
    for (let at = index + 1; at < lines.length; at++) {
      if (!/^[ +\-\\]/.test(lines[at]!)) {
        end = at
        break
      }
    }

    const body = lines.slice(index + 1, end)
    const first = body.findIndex((row) => row.startsWith('+') || row.startsWith('-'))
    let last = -1
    for (let i = body.length - 1; i >= 0; i--) {
      if (body[i]!.startsWith('+') || body[i]!.startsWith('-')) {
        last = i
        break
      }
    }

    const lead = first === -1 ? 0 : Math.max(0, first - context)
    const tail = last === -1 ? [] : body.slice(last + 1)
    let tailCtxSeen = 0
    const keepTail: string[] = []
    for (const row of tail) {
      if (row.startsWith('\\')) {
        if (tailCtxSeen <= context) keepTail.push(row)
        continue
      }
      if (row.startsWith(' ')) {
        tailCtxSeen += 1
        if (tailCtxSeen <= context) keepTail.push(row)
      }
    }

    const totalTailCtx = tail.filter((r) => r.startsWith(' ')).length
    const keptTailCtx = keepTail.filter((r) => r.startsWith(' ')).length
    const dropTail = totalTailCtx - keptTailCtx
    const kept = first === -1 ? body : [...body.slice(lead, last + 1), ...keepTail]
    const shrink = first === -1 ? 0 : lead + dropTail
    const oldStart = Number(header[1]) + (first === -1 ? 0 : lead)
    const newStart = Number(header[3]) + (first === -1 ? 0 : lead)
    const oldCount = Math.max(0, Number(header[2] ?? 1) - shrink)
    const newCount = Math.max(0, Number(header[4] ?? 1) - shrink)

    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@${header[5] ?? ''}`, ...kept)
    skip = index + 1 + body.length
  }

  return out.join('\n')
}

function partialFileDiff(file: string, patch: string): FileDiffMetadata | undefined {
  const parsed = splitPatch(patch)
  if (!parsed) return undefined

  if (/^(?:Index:|diff(?: -r \w+)+|---|\+\+\+)\s/m.test(parsed.header)) {
    const result = parsePatchFiles(patch)[0]?.files[0]
    if (result) {
      result.name = file
      return result
    }
  }

  if (!parsed.hunks.length) return undefined

  const wrapped = `Index: ${file}\n===================================================================\n--- ${file}\t\n+++ ${file}\t\n${patch}`
  const result = parsePatchFiles(wrapped)[0]?.files[0]
  if (result) result.name = file
  return result
}

export function resolveFileDiff(diff: DiffItem, context = DEFAULT_HUNK_CONTEXT): FileDiffMetadata {
  const file = diff.path || 'untitled'

  if (typeof diff.patch === 'string' && diff.patch.length > 0) {
    const key = context === DEFAULT_HUNK_CONTEXT ? `patch\0${file}\0${diff.patch}` : `patch\0${file}\0${diff.patch}\0${context}`
    return cachedFileDiff(key, () => {
      const complete = completePatch(diff.patch!)
      let meta: FileDiffMetadata
      if (complete) {
        meta =
          processFile(`--- a\n+++ a\n${splitHunk(complete.lines, context)}`, {
            isGitDiff: false,
            oldFile: { name: file, contents: complete.before },
            newFile: { name: file, contents: complete.after },
          }) ?? emptyFileDiff(file)
        meta.name = file
      } else {
        meta = partialFileDiff(file, trimContext(diff.patch!, context)) ?? emptyFileDiff(file)
      }
      meta.cacheKey = fnv1aHash(key)
      return meta
    })
  }

  const before = diff.before ?? ''
  const after = diff.after ?? ''
  if (!before && !after) return emptyFileDiff(file)

  const key = `content\0${file}\0${before}\0${after}`
  return cachedFileDiff(key, () => {
    const meta = parseDiffFromFile({ name: file, contents: before }, { name: file, contents: after })
    meta.cacheKey = fnv1aHash(key)
    return meta
  })
}

export function isLargeFileDiff(fileDiff: FileDiffMetadata): boolean {
  const delChars = fileDiff.deletionCharacterCount || fileDiff.deletionLines.reduce((sum, s) => sum + s.length, 0)
  const addChars = fileDiff.additionCharacterCount || fileDiff.additionLines.reduce((sum, s) => sum + s.length, 0)
  return Math.max(delChars, addChars) > LARGE_FILE_BYTES
}

export function shouldVirtualizeDiff(fileDiff: FileDiffMetadata): boolean {
  return Math.max(fileDiff.additionLines.length, fileDiff.deletionLines.length) > VIRTUALIZE_LINE_THRESHOLD
}

export function diffExpectsRows(fileDiff: FileDiffMetadata, expandUnchanged: boolean): boolean {
  if (fileDiff.hunks.length > 0) return true
  if (expandUnchanged && fileDiff.additionLines.length + fileDiff.deletionLines.length > 0) return true
  return false
}

export function splitFilePath(path: string): { dir: string; name: string } {
  const clean = path.replace(/[/\\]+$/, '')
  const idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'))
  if (idx < 0) return { dir: '', name: clean }
  return {
    dir: clean.slice(0, idx + 1),
    name: clean.slice(idx + 1),
  }
}

interface VirtualizerEntry {
  virtualizer: Virtualizer
  refs: number
}

const virtualizerCache = new WeakMap<Document | HTMLElement, VirtualizerEntry>()

function isScrollableOverflow(value: string): boolean {
  return value === 'auto' || value === 'scroll' || value === 'overlay'
}

function findScrollRoot(container: HTMLElement): HTMLElement | undefined {
  let node = container.parentElement
  while (node) {
    const style = getComputedStyle(node)
    if (isScrollableOverflow(style.overflowY)) return node
    node = node.parentElement
  }
  return undefined
}

export interface AcquiredVirtualizer {
  virtualizer: Virtualizer
  release: () => void
}

/** 按最近滚动容器共享引用计数的 Virtualizer，最后一个使用者销毁时自动 cleanUp。 */
export function acquireVirtualizer(container: HTMLElement): AcquiredVirtualizer | undefined {
  if (typeof document === 'undefined') return undefined

  const scrollRoot = findScrollRoot(container)
  const key: Document | HTMLElement = scrollRoot ?? document
  let entry = virtualizerCache.get(key)

  if (!entry) {
    const virtualizer = new Virtualizer()
    virtualizer.setup(key, scrollRoot ?? undefined)
    entry = { virtualizer, refs: 0 }
    virtualizerCache.set(key, entry)
  }

  entry.refs += 1
  let released = false

  return {
    virtualizer: entry.virtualizer,
    release() {
      if (released) return
      released = true
      const current = virtualizerCache.get(key)
      if (!current) return
      current.refs -= 1
      if (current.refs > 0) return
      current.virtualizer.cleanUp()
      virtualizerCache.delete(key)
    },
  }
}
