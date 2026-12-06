import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { useToast } from '@/composables/useToast'
import { apiErrorText, httpStatusFallback, networkErrorText, type ApiErrorBody } from '@/utils/apiError'
import type { DiffItem, LineRange } from '@/components/agent/diff/types'
import {
  buildRawFileUrl,
  detectArtifactKind,
  detectArtifactMime,
  getDirAndName,
  isAbsoluteFilePath,
  isPreviewToggleableKind,
  isStreamingMediaKind,
  normalizePosixPath,
  parseFileLink,
  resolveRelativePath,
  type ArtifactKind,
} from '@/components/agent/viewer/artifactUtils'

export const REVIEW_TAB_ID = 'review'

const MAX_CACHE_ENTRIES = 30
const MAX_CACHE_BYTES = 20 * 1024 * 1024
const MAX_EXISTS_CACHE_ENTRIES = 1000
const EXISTS_BATCH_LIMIT = 200
const LINK_OPEN_TIMEOUT_MS = 30_000

export type ViewerTabKind = 'file' | 'review'

export type ReviewSource =
  | { kind: 'turn'; sessionId: string; turnId: string }
  | { kind: 'tool' }

export type TabViewMode = 'preview' | 'source'

export interface ViewerTab {
  id: string
  kind: ViewerTabKind
  /** 仅 kind === 'file' 时有值 */
  path?: string
  name: string
  dir?: string
  preview: boolean
  unseen: boolean
}

export interface TabViewState {
  scrollTop: number
  scrollLeft: number
  selectedRange: LineRange | null
  viewMode: TabViewMode
  notFound: boolean
  unseen: boolean
}

export interface LoadedFileContent {
  path: string
  kind: ArtifactKind
  mimeType?: string
  text?: string
  rawUrl: string
  isBinary: boolean
  size: number
  mtime: number
}

export type FileContentEntry =
  | { status: 'loading'; attempt: number; silent: boolean; rerun: boolean }
  | { status: 'ready'; content: LoadedFileContent; stale: boolean }
  | { status: 'refreshing'; content: LoadedFileContent; attempt: number; silent: boolean; rerun: boolean }
  | { status: 'missing'; error: string }
  | { status: 'error'; error: string }

export interface FileExistsResult {
  exists: boolean
  resolved?: string
  is_file?: boolean
  size?: number
  mtime?: number
}

export interface OpenFileOptions {
  preview?: boolean
  background?: boolean
  selection?: LineRange | null
  viewMode?: TabViewMode
  forceReload?: boolean
}

export interface OpenFileLinkOptions {
  baseDir?: string
  preview?: boolean
  background?: boolean
  viewMode?: TabViewMode
  silent?: boolean
}

export interface OpenFileLinkResult {
  ok: boolean
  path?: string
  reason?: 'invalid' | 'external' | 'not_found' | 'aborted' | 'stale' | 'error'
}

export function fileTabId(path: string): string {
  return `file:${path}`
}

function approxContentBytes(content: LoadedFileContent): number {
  const textBytes = content.text ? content.text.length * 2 : 0
  return Math.max(512, textBytes)
}

function defaultViewModeForPath(path: string): TabViewMode {
  const kind = detectArtifactKind(path)
  if (kind === 'code' || kind === 'binary') return 'source'
  return isPreviewToggleableKind(kind) || isStreamingMediaKind(kind) ? 'preview' : 'source'
}

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true
  return typeof err === 'object' && err !== null && 'name' in err && (err as { name?: unknown }).name === 'AbortError'
}

export const useFileViewerStore = defineStore('fileViewer', () => {
  const { toast } = useToast({ scope: 'agent' })

  const panelOpen = ref(false)
  const tabs = ref<ViewerTab[]>([])
  const activeTabId = ref<string | null>(null)
  const previewTabId = ref<string | null>(null)

  const contents = ref<Record<string, FileContentEntry>>({})
  const viewStates = ref<Record<string, TabViewState>>({})

  const reviewDiffs = ref<DiffItem[]>([])
  const reviewActiveFile = ref<string | null>(null)
  const reviewFocusSeq = ref(0)
  const reviewSource = ref<ReviewSource | null>(null)

  // LRU 内容预算追踪（仅记录 ready / refreshing 占用）
  const lruBytes = new Map<string, number>()
  let totalCachedBytes = 0

  // 批量存在性检查缓存（仅缓存 HTTP 200 成功响应，绝不缓存取消或网络异常负结果）
  const existsCache = new Map<string, FileExistsResult>()

  // 正在进行的单文件读取 AbortController
  const fileAbortMap = new Map<string, AbortController>()
  let contentAttemptSeq = 0

  // link-open-machine 单调递增 attempt 与活跃控制器，防止过期异步乱序
  let linkOpenAttemptSeq = 0
  let activeLinkAbort: AbortController | null = null
  let activeLinkTimer: ReturnType<typeof setTimeout> | undefined

  const activeTab = computed<ViewerTab | null>(() => {
    if (!activeTabId.value) return null
    return tabs.value.find((t) => t.id === activeTabId.value) ?? null
  })

  const tabCount = computed(() => tabs.value.length)
  const hasTabs = computed(() => tabs.value.length > 0)
  const unseenCount = computed(() => tabs.value.filter((t) => t.unseen).length)

  function ensureViewState(key: string, path?: string): TabViewState {
    let state = viewStates.value[key]
    if (!state) {
      state = {
        scrollTop: 0,
        scrollLeft: 0,
        selectedRange: null,
        viewMode: path ? defaultViewModeForPath(path) : 'preview',
        notFound: false,
        unseen: false,
      }
      viewStates.value = { ...viewStates.value, [key]: state }
    }
    return state
  }

  function updateViewState(key: string, patch: Partial<TabViewState>, path?: string): void {
    const prev = ensureViewState(key, path)
    viewStates.value = {
      ...viewStates.value,
      [key]: { ...prev, ...patch },
    }
  }

  function lruTouch(path: string, bytes?: number): void {
    const prev = lruBytes.get(path)
    if (prev === undefined && bytes === undefined) return
    const next = bytes ?? prev ?? 0
    lruBytes.delete(path)
    lruBytes.set(path, next)
    totalCachedBytes += next - (prev ?? 0)
  }

  function lruRemove(path: string): void {
    const prev = lruBytes.get(path)
    if (prev === undefined) return
    lruBytes.delete(path)
    totalCachedBytes -= prev
  }

  function evictCacheIfNeeded(): void {
    const protectedPaths = new Set<string>()
    const current = activeTab.value
    if (current?.kind === 'file' && current.path) {
      protectedPaths.add(current.path)
    }
    for (const [path, entry] of Object.entries(contents.value)) {
      if (entry.status === 'loading' || entry.status === 'refreshing') {
        protectedPaths.add(path)
      }
    }

    const evicted: string[] = []
    let remaining = lruBytes.size

    while (remaining > 0 && (lruBytes.size > MAX_CACHE_ENTRIES || totalCachedBytes > MAX_CACHE_BYTES)) {
      remaining -= 1
      const oldest = lruBytes.keys().next().value
      if (oldest === undefined) break

      if (protectedPaths.has(oldest)) {
        lruTouch(oldest)
        continue
      }

      lruRemove(oldest)
      evicted.push(oldest)
    }

    if (evicted.length === 0) return
    const nextContents = { ...contents.value }
    for (const path of evicted) {
      delete nextContents[path]
    }
    contents.value = nextContents
  }

  function setEntry(path: string, entry: FileContentEntry): void {
    contents.value = { ...contents.value, [path]: entry }
  }

  function setTabFlag(tabId: string, patch: Partial<Pick<ViewerTab, 'preview' | 'unseen'>>): void {
    tabs.value = tabs.value.map((t) => (t.id === tabId ? { ...t, ...patch } : t))
  }

  function isPathOpened(path: string): boolean {
    const id = fileTabId(path)
    return tabs.value.some((t) => t.id === id)
  }

  function upsertFileTab(path: string, opts: { preview: boolean; background: boolean }): ViewerTab {
    const id = fileTabId(path)
    const { dir, name } = getDirAndName(path)
    const existing = tabs.value.find((t) => t.id === id)

    if (existing) {
      if (!opts.preview && existing.preview) {
        setTabFlag(id, { preview: false })
        if (previewTabId.value === id) previewTabId.value = null
      }
      if (!opts.background) {
        activeTabId.value = id
        panelOpen.value = true
        setTabFlag(id, { unseen: false })
        updateViewState(id, { unseen: false }, path)
      }
      return tabs.value.find((t) => t.id === id) ?? existing
    }

    const newTab: ViewerTab = {
      id,
      kind: 'file',
      path,
      name: name || path,
      dir,
      preview: opts.preview,
      unseen: opts.background,
    }

    if (opts.preview && previewTabId.value) {
      const idx = tabs.value.findIndex((t) => t.id === previewTabId.value)
      if (idx >= 0) {
        const next = [...tabs.value]
        next[idx] = newTab
        tabs.value = next
      } else {
        tabs.value = [...tabs.value, newTab]
      }
      previewTabId.value = id
    } else {
      tabs.value = [...tabs.value, newTab]
      if (opts.preview) previewTabId.value = id
    }

    ensureViewState(id, path)

    if (!opts.background) {
      activeTabId.value = id
      panelOpen.value = true
      setTabFlag(id, { unseen: false })
      updateViewState(id, { unseen: false }, path)
    }

    return newTab
  }

  async function fetchFileContent(path: string, signal: AbortSignal): Promise<
    | { ok: true; content: LoadedFileContent }
    | { ok: false; missing: boolean; error: string }
  > {
    const kind = detectArtifactKind(path)
    const mimeType = detectArtifactMime(path)

    // 图片/音视频/PDF 直连 /api/files/raw 流式加载，先用 /api/files/stat 获取元数据与 mtime。
    if (isStreamingMediaKind(kind)) {
      const statRes = await fetch(`/api/files/stat?path=${encodeURIComponent(path)}`, {
        method: 'GET',
        signal,
      })
      if (!statRes.ok) {
        const missing = statRes.status === 404
        return { ok: false, missing, error: httpStatusFallback(statRes.status) }
      }
      const stat = (await statRes.json()) as {
        exists?: boolean
        is_file?: boolean
        size?: number
        mtime?: number
        path?: string
      }
      if (!stat.exists || stat.is_file === false) {
        return { ok: false, missing: true, error: 'File not found' }
      }
      const resolvedPath = stat.path || path
      const mtime = typeof stat.mtime === 'number' ? stat.mtime : Date.now()
      return {
        ok: true,
        content: {
          path: resolvedPath,
          kind,
          mimeType,
          rawUrl: buildRawFileUrl(resolvedPath, { mtime }),
          isBinary: true,
          size: typeof stat.size === 'number' ? stat.size : 0,
          mtime,
        },
      }
    }

    // 已知二进制扩展名：无需读取正文，仅 stat 确认存在性与大小。
    if (kind === 'binary') {
      const statRes = await fetch(`/api/files/stat?path=${encodeURIComponent(path)}`, {
        method: 'GET',
        signal,
      })
      if (!statRes.ok) {
        return { ok: false, missing: statRes.status === 404, error: httpStatusFallback(statRes.status) }
      }
      const stat = (await statRes.json()) as {
        exists?: boolean
        is_file?: boolean
        size?: number
        mtime?: number
        path?: string
      }
      if (!stat.exists || stat.is_file === false) {
        return { ok: false, missing: true, error: 'File not found' }
      }
      const resolvedPath = stat.path || path
      const mtime = typeof stat.mtime === 'number' ? stat.mtime : Date.now()
      return {
        ok: true,
        content: {
          path: resolvedPath,
          kind: 'binary',
          mimeType,
          rawUrl: buildRawFileUrl(resolvedPath, { mtime }),
          isBinary: true,
          size: typeof stat.size === 'number' ? stat.size : 0,
          mtime,
        },
      }
    }

    // 文本/代码/Markdown/SVG/CSV/HTML：读取文本并兼容后端 NUL 嗅探返回的 is_binary 标记。
    const res = await fetch(`/api/files?path=${encodeURIComponent(path)}`, {
      method: 'GET',
      signal,
    })

    if (!res.ok) {
      let message = httpStatusFallback(res.status)
      try {
        const body = (await res.json()) as ApiErrorBody
        message = apiErrorText(body, message)
      } catch {
        // 忽略非 JSON 错误体
      }
      return { ok: false, missing: res.status === 404, error: message }
    }

    const data = (await res.json()) as {
      ok?: boolean
      is_binary?: boolean
      content?: string
      size?: number
      mtime?: number
      path?: string
    }

    const resolvedPath = data.path || path
    const mtime = typeof data.mtime === 'number' ? data.mtime : Date.now()
    const size = typeof data.size === 'number' ? data.size : (data.content?.length ?? 0)
    const rawUrl = buildRawFileUrl(resolvedPath, { mtime })

    if (data.is_binary) {
      return {
        ok: true,
        content: {
          path: resolvedPath,
          kind: 'binary',
          mimeType,
          rawUrl,
          isBinary: true,
          size,
          mtime,
        },
      }
    }

    return {
      ok: true,
      content: {
        path: resolvedPath,
        kind,
        mimeType,
        text: data.content ?? '',
        rawUrl,
        isBinary: false,
        size,
        mtime,
      },
    }
  }

  async function runFileLoad(
    path: string,
    shown: LoadedFileContent | undefined,
    silent: boolean,
  ): Promise<void> {
    contentAttemptSeq += 1
    const attempt = contentAttemptSeq

    setEntry(
      path,
      shown
        ? { status: 'refreshing', content: shown, attempt, silent, rerun: false }
        : { status: 'loading', attempt, silent, rerun: false },
    )

    const prevController = fileAbortMap.get(path)
    prevController?.abort()
    const controller = new AbortController()
    fileAbortMap.set(path, controller)

    try {
      const result = await fetchFileContent(path, controller.signal)
      const current = contents.value[path]
      if (!current || (current.status !== 'loading' && current.status !== 'refreshing')) return
      if (current.attempt !== attempt) return

      const prevShown = current.status === 'refreshing' ? current.content : undefined
      const tabId = fileTabId(path)

      if (result.ok) {
        lruTouch(path, approxContentBytes(result.content))
        evictCacheIfNeeded()

        if (current.rerun) {
          // 刷新期间又有新写入：先展示本次最新结果，再立即补刷一次。
          void runFileLoad(path, result.content, current.silent)
          return
        }

        setEntry(path, { status: 'ready', content: result.content, stale: false })
        if (viewStates.value[tabId]) {
          updateViewState(tabId, { notFound: false }, path)
        }
        return
      }

      // 失败但期间已有新变更请求：跳过报错直接补刷，同时保留旧内容。
      if (current.rerun) {
        void runFileLoad(path, prevShown, current.silent)
        return
      }

      if (result.missing) {
        lruRemove(path)
        setEntry(path, { status: 'missing', error: result.error })
        if (viewStates.value[tabId]) {
          updateViewState(tabId, { notFound: true }, path)
        }
        if (!current.silent && !isPathOpened(path)) {
          toast(result.error, 'error')
        }
        return
      }

      // 静默刷新失败时保留旧内容并标 stale，避免画面闪退。
      if (prevShown) {
        setEntry(path, { status: 'ready', content: prevShown, stale: true })
      } else {
        setEntry(path, { status: 'error', error: result.error })
      }
      if (!current.silent) {
        toast(result.error, 'error')
      }
    } catch (err: unknown) {
      if (isAbortError(err, controller.signal)) return
      const current = contents.value[path]
      if (!current || (current.status !== 'loading' && current.status !== 'refreshing')) return
      if (current.attempt !== attempt) return

      const prevShown = current.status === 'refreshing' ? current.content : undefined
      if (current.rerun) {
        void runFileLoad(path, prevShown, current.silent)
        return
      }

      const message = networkErrorText(err)
      if (prevShown) {
        setEntry(path, { status: 'ready', content: prevShown, stale: true })
      } else {
        setEntry(path, { status: 'error', error: message })
      }
      if (!current.silent) {
        toast(message, 'error')
      }
    } finally {
      if (fileAbortMap.get(path) === controller) {
        fileAbortMap.delete(path)
      }
    }
  }

  /** 按 OpenCode content-machine 语义触发加载：合并并发请求，刷新重叠时置 rerun 补刷。 */
  function loadFile(path: string, opts: { force?: boolean; silent?: boolean } = {}): Promise<void> {
    const normalized = normalizePosixPath(path)
    if (!normalized) return Promise.resolve()

    const force = opts.force ?? false
    const silent = opts.silent ?? false
    const entry = contents.value[normalized]

    if (entry?.status === 'loading' || entry?.status === 'refreshing') {
      const nextSilent = entry.silent && silent
      const nextRerun = entry.rerun || force
      if (nextSilent !== entry.silent || nextRerun !== entry.rerun) {
        setEntry(normalized, { ...entry, silent: nextSilent, rerun: nextRerun })
      }
      return Promise.resolve()
    }

    if (entry?.status === 'ready' && !entry.stale && !force) {
      lruTouch(normalized)
      return Promise.resolve()
    }

    const shown = entry?.status === 'ready' ? entry.content : undefined
    return runFileLoad(normalized, shown, silent)
  }

  function openFile(rawPath: string, opts: OpenFileOptions = {}): string | null {
    const path = normalizePosixPath(rawPath)
    if (!path) return null

    const tab = upsertFileTab(path, {
      preview: opts.preview ?? false,
      background: opts.background ?? false,
    })

    if (opts.selection !== undefined) {
      updateViewState(tab.id, { selectedRange: opts.selection }, path)
    }
    if (opts.viewMode) {
      updateViewState(tab.id, { viewMode: opts.viewMode }, path)
    } else if (opts.selection && isPreviewToggleableKind(detectArtifactKind(path))) {
      // 指定行号范围跳转时自动切至源码视图，确保 #Lstart-Lend 高亮定位可见。
      updateViewState(tab.id, { viewMode: 'source' }, path)
    }

    void loadFile(path, { force: opts.forceReload ?? false, silent: false })
    return tab.id
  }

  function existsCacheKey(path: string, baseDir?: string): string {
    return `${baseDir ?? ''}\0${path}`
  }

  function setExistsCache(key: string, result: FileExistsResult): void {
    existsCache.delete(key)
    existsCache.set(key, result)
    while (existsCache.size > MAX_EXISTS_CACHE_ENTRIES) {
      const oldest = existsCache.keys().next().value
      if (oldest === undefined) break
      existsCache.delete(oldest)
    }
  }

  function getCachedExists(path: string, baseDir?: string): FileExistsResult | undefined {
    return existsCache.get(existsCacheKey(path, baseDir))
  }

  function clearExistsCache(paths?: string[]): void {
    if (!paths) {
      existsCache.clear()
      return
    }
    const normalizedSet = new Set(paths.map((p) => normalizePosixPath(p)).filter(Boolean))
    for (const [key, value] of existsCache.entries()) {
      const rawPath = key.slice(key.indexOf('\0') + 1)
      if (
        normalizedSet.has(rawPath) ||
        normalizedSet.has(normalizePosixPath(rawPath)) ||
        (value.resolved && normalizedSet.has(normalizePosixPath(value.resolved)))
      ) {
        existsCache.delete(key)
      }
    }
  }

  /** 批量存在性校验（调用 POST /api/files/exists，自动分批且绝不缓存取消/网络错误）。 */
  async function checkPathsExist(
    paths: string[],
    baseDir?: string,
    signal?: AbortSignal,
  ): Promise<Record<string, FileExistsResult>> {
    const out: Record<string, FileExistsResult> = {}
    const uncached: string[] = []
    const seenUncached = new Set<string>()

    for (const raw of paths) {
      if (!raw) continue
      const cached = existsCache.get(existsCacheKey(raw, baseDir))
      if (cached) {
        out[raw] = cached
      } else if (!seenUncached.has(raw)) {
        seenUncached.add(raw)
        uncached.push(raw)
      }
    }

    if (uncached.length === 0) return out

    for (let i = 0; i < uncached.length; i += EXISTS_BATCH_LIMIT) {
      const chunk = uncached.slice(i, i + EXISTS_BATCH_LIMIT)
      try {
        const res = await fetch('/api/files/exists', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            paths: chunk,
            ...(baseDir ? { base_dir: baseDir } : {}),
          }),
          signal,
        })
        if (!res.ok) continue
        const data = (await res.json()) as {
          ok?: boolean
          results?: Record<string, FileExistsResult>
        }
        if (!data.ok || !data.results) continue
        for (const p of chunk) {
          const item = data.results[p]
          if (!item) continue
          out[p] = item
          setExistsCache(existsCacheKey(p, baseDir), item)
        }
      } catch (err: unknown) {
        // 中断或网络异常绝不写入负缓存。
        if (isAbortError(err, signal)) throw err
      }
    }

    return out
  }

  function clearActiveLinkAttempt(): void {
    if (activeLinkTimer !== undefined) {
      clearTimeout(activeLinkTimer)
      activeLinkTimer = undefined
    }
    activeLinkAbort?.abort()
    activeLinkAbort = null
  }

  /** 统一文件链接打开入口：解析 file:// / #L / :line / baseDir，先校验存在再开 Tab，attempt 防乱序。 */
  async function openFileLink(
    rawHref: string,
    opts: OpenFileLinkOptions = {},
  ): Promise<OpenFileLinkResult> {
    const parsed = parseFileLink(rawHref)
    if (parsed.isExternal) return { ok: false, reason: 'external' }
    if (!parsed.path) return { ok: false, reason: 'invalid' }

    const candidate = isAbsoluteFilePath(parsed.path)
      ? parsed.path
      : opts.baseDir
        ? resolveRelativePath(opts.baseDir, parsed.path)
        : parsed.path

    clearActiveLinkAttempt()
    linkOpenAttemptSeq += 1
    const attempt = linkOpenAttemptSeq

    const controller = new AbortController()
    activeLinkAbort = controller
    activeLinkTimer = setTimeout(() => controller.abort(), LINK_OPEN_TIMEOUT_MS)

    try {
      const lookupBase = isAbsoluteFilePath(candidate) ? undefined : opts.baseDir
      const results = await checkPathsExist([candidate], lookupBase, controller.signal)
      if (attempt !== linkOpenAttemptSeq) return { ok: false, reason: 'stale' }

      const check = results[candidate]
      if (check?.exists && check.is_file !== false) {
        const resolvedPath = normalizePosixPath(check.resolved || candidate)
        openFile(resolvedPath, {
          preview: opts.preview ?? false,
          background: opts.background ?? false,
          selection: parsed.selection ?? null,
          viewMode: opts.viewMode,
        })
        return { ok: true, path: resolvedPath }
      }

      // 若对应文件已有打开的 Tab，切换到该 Tab 展示 Missing 态而非报错丢失上下文。
      const existingTab = tabs.value.find(
        (t) => t.kind === 'file' && (t.path === candidate || t.path === normalizePosixPath(candidate)),
      )
      if (existingTab?.path) {
        activeTabId.value = existingTab.id
        panelOpen.value = true
        void loadFile(existingTab.path, { force: true, silent: true })
        return { ok: true, path: existingTab.path }
      }

      if (!opts.silent) {
        toast(`文件不存在：${candidate}`, 'error')
      }
      return { ok: false, reason: 'not_found' }
    } catch (err: unknown) {
      if (attempt !== linkOpenAttemptSeq) return { ok: false, reason: 'stale' }
      if (isAbortError(err, controller.signal)) return { ok: false, reason: 'aborted' }
      if (!opts.silent) {
        toast(`打开文件失败：${candidate}`, 'error')
      }
      return { ok: false, reason: 'error' }
    } finally {
      if (attempt === linkOpenAttemptSeq) {
        if (activeLinkTimer !== undefined) {
          clearTimeout(activeLinkTimer)
          activeLinkTimer = undefined
        }
        activeLinkAbort = null
      }
    }
  }

  function openReview(
    diffItems: DiffItem[],
    focusPath?: string | null,
    opts: { background?: boolean; source?: ReviewSource | null } = {},
  ): void {
    reviewDiffs.value = diffItems
    reviewSource.value = opts.source ?? null
    if (focusPath && diffItems.some((d) => d.path === focusPath)) {
      reviewActiveFile.value = focusPath
    } else if (!reviewActiveFile.value || !diffItems.some((d) => d.path === reviewActiveFile.value)) {
      reviewActiveFile.value = diffItems[0]?.path ?? null
    }

    const exists = tabs.value.some((t) => t.id === REVIEW_TAB_ID)
    if (!exists) {
      const reviewTab: ViewerTab = {
        id: REVIEW_TAB_ID,
        kind: 'review',
        name: '变更审查',
        preview: false,
        unseen: Boolean(opts.background),
      }
      // Review 标签固定在最前，方便快速切回。
      tabs.value = [reviewTab, ...tabs.value]
      ensureViewState(REVIEW_TAB_ID)
    }

    if (!opts.background) {
      reviewFocusSeq.value += 1
      activeTabId.value = REVIEW_TAB_ID
      panelOpen.value = true
      setTabFlag(REVIEW_TAB_ID, { unseen: false })
      updateViewState(REVIEW_TAB_ID, { unseen: false })
    }
  }

  function updateReviewDiffs(diffItems: DiffItem[], focusPath?: string | null): void {
    reviewDiffs.value = diffItems
    if (focusPath && diffItems.some((d) => d.path === focusPath)) {
      reviewActiveFile.value = focusPath
    } else if (reviewActiveFile.value && !diffItems.some((d) => d.path === reviewActiveFile.value)) {
      reviewActiveFile.value = diffItems[0]?.path ?? null
    }
  }

  function setReviewActiveFile(path: string | null): void {
    reviewActiveFile.value = path
  }

  function activateTab(tabId: string): void {
    const tab = tabs.value.find((t) => t.id === tabId)
    if (!tab) return
    activeTabId.value = tabId
    panelOpen.value = true
    setTabFlag(tabId, { unseen: false })
    updateViewState(tabId, { unseen: false }, tab.path)
    if (tab.kind === 'file' && tab.path) {
      void loadFile(tab.path, { force: false, silent: false })
    }
  }

  function promoteTab(tabId: string): void {
    const tab = tabs.value.find((t) => t.id === tabId)
    if (!tab || !tab.preview) return
    setTabFlag(tabId, { preview: false })
    if (previewTabId.value === tabId) previewTabId.value = null
    if (tabId === REVIEW_TAB_ID) reviewSource.value = null
  }

  function closeTab(tabId: string): void {
    const idx = tabs.value.findIndex((t) => t.id === tabId)
    if (idx < 0) return

    const nextTabs = tabs.value.filter((t) => t.id !== tabId)
    tabs.value = nextTabs
    if (previewTabId.value === tabId) previewTabId.value = null
    if (tabId === REVIEW_TAB_ID) reviewSource.value = null

    if (activeTabId.value === tabId) {
      const fallback = nextTabs[idx - 1] ?? nextTabs[idx] ?? nextTabs[0] ?? null
      activeTabId.value = fallback?.id ?? null
      if (fallback) {
        setTabFlag(fallback.id, { unseen: false })
        updateViewState(fallback.id, { unseen: false }, fallback.path)
      } else {
        panelOpen.value = false
      }
    }
  }

  function closeOtherTabs(keepTabId: string): void {
    const kept = tabs.value.find((t) => t.id === keepTabId)
    if (!kept) return
    tabs.value = [kept]
    if (previewTabId.value && previewTabId.value !== keepTabId) {
      previewTabId.value = null
    }
    if (keepTabId !== REVIEW_TAB_ID) {
      reviewSource.value = null
    }
    activeTabId.value = keepTabId
    setTabFlag(keepTabId, { unseen: false })
    updateViewState(keepTabId, { unseen: false }, kept.path)
  }

  function closeAllTabs(): void {
    tabs.value = []
    activeTabId.value = null
    previewTabId.value = null
    panelOpen.value = false
    reviewSource.value = null
  }

  function setPanelOpen(open: boolean): void {
    panelOpen.value = open
  }

  function togglePanel(): void {
    panelOpen.value = !panelOpen.value
  }

  /**
   * 供 Agent 写/改文件后调用：
   * - 清理存在性缓存；
   * - 对已缓存或已打开的对应文件触发静默刷新（refreshing 保留旧内容与滚动位置，并发写入置 rerun 补刷）；
   * - 对后台非激活 Tab 标未读蓝点（unseen）。
   */
  function invalidatePaths(paths: string[]): void {
    if (!paths.length) return
    clearExistsCache(paths)

    const resolvedTargets = new Set<string>()
    for (const raw of paths) {
      const normalized = normalizePosixPath(raw)
      if (!normalized) continue
      resolvedTargets.add(normalized)

      // 工具事件可能回传相对路径（如 src/app.py），而 Tab/缓存按后端 resolved 绝对路径存储；
      // 同步按路径段后缀匹配已打开或已缓存的绝对路径。
      if (!isAbsoluteFilePath(normalized)) {
        const suffix = `/${normalized}`
        for (const tab of tabs.value) {
          if (tab.kind === 'file' && tab.path && (tab.path === normalized || tab.path.endsWith(suffix))) {
            resolvedTargets.add(tab.path)
          }
        }
        for (const cachedPath of Object.keys(contents.value)) {
          if (cachedPath === normalized || cachedPath.endsWith(suffix)) {
            resolvedTargets.add(cachedPath)
          }
        }
      }
    }

    for (const normalized of resolvedTargets) {
      const tabId = fileTabId(normalized)
      const tab = tabs.value.find((t) => t.id === tabId)
      const hasContent = normalized in contents.value

      if (tab && activeTabId.value !== tabId) {
        setTabFlag(tabId, { unseen: true })
        updateViewState(tabId, { unseen: true }, normalized)
      }

      if (tab || hasContent) {
        void loadFile(normalized, { force: true, silent: true })
      }
    }
  }

  function setScrollPosition(tabId: string, scrollTop: number, scrollLeft = 0): void {
    const tab = tabs.value.find((t) => t.id === tabId)
    updateViewState(tabId, { scrollTop, scrollLeft }, tab?.path)
  }

  function setSelectedRange(tabId: string, range: LineRange | null): void {
    const tab = tabs.value.find((t) => t.id === tabId)
    updateViewState(tabId, { selectedRange: range }, tab?.path)
  }

  function setViewMode(tabId: string, mode: TabViewMode): void {
    const tab = tabs.value.find((t) => t.id === tabId)
    updateViewState(tabId, { viewMode: mode }, tab?.path)
  }

  function getViewState(tabId: string, path?: string): TabViewState {
    return ensureViewState(tabId, path)
  }

  function getFileEntry(path: string): FileContentEntry | undefined {
    return contents.value[normalizePosixPath(path)]
  }

  return {
    panelOpen,
    tabs,
    activeTabId,
    activeTab,
    previewTabId,
    tabCount,
    hasTabs,
    unseenCount,
    contents,
    viewStates,
    reviewDiffs,
    reviewActiveFile,
    reviewFocusSeq,
    reviewSource,

    openFile,
    openFileLink,
    openReview,
    updateReviewDiffs,
    setReviewActiveFile,
    loadFile,
    invalidatePaths,
    checkPathsExist,
    getCachedExists,
    clearExistsCache,

    activateTab,
    promoteTab,
    closeTab,
    closeOtherTabs,
    closeAllTabs,
    setPanelOpen,
    togglePanel,

    getViewState,
    getFileEntry,
    setScrollPosition,
    setSelectedRange,
    setViewMode,
  }
})
