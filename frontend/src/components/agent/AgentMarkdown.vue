<script setup lang="ts">
import { computed, defineComponent, h, nextTick, onBeforeUnmount, onMounted, ref, watch, type Component } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  ImageRenderer,
  LinkRenderer,
  Markdown,
  useContext,
  type CodeOptions,
  type ControlsConfig,
  type HardenOptions,
  type LinkOptions,
  type UIComponents,
} from 'vue-stream-markdown'
import 'vue-stream-markdown/index.css'
import { useFileViewerStore } from '@/stores/fileViewer'
import { buildRawFileUrl, isAbsoluteFilePath, parseFileLink, resolveRelativePath } from './viewer/artifactUtils'
import AgentMarkdownModal from './AgentMarkdownModal.vue'
import { handleMarkdownCopy } from './markdownClipboard'

defineOptions({ name: 'AgentMarkdown' })

const props = withDefaults(defineProps<{
  content: string
  streaming?: boolean
  /** 预览独立 Markdown 文件时传入其所在目录，供相对链接（如 ./sub.md）解析跳转。 */
  baseDir?: string
}>(), {
  streaming: false,
  baseDir: undefined,
})

const { locale } = useI18n({ useScope: 'global' })
const fileViewerStore = useFileViewerStore()

const rootRef = ref<HTMLDivElement | null>(null)

const markdownLocale = computed<'zh-CN' | 'en-US'>(() =>
  String(locale.value || '').toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US',
)

const hardenOptions: HardenOptions = {
  allowedLinkPrefixes: ['*'],
  allowedImagePrefixes: ['*'],
  allowedProtocols: ['http:', 'https:', 'mailto:'],
  allowDataImages: true,
  defaultOrigin: typeof window !== 'undefined' ? window.location.origin : '',
}

const linkOptions: LinkOptions = {
  favicon: false,
  safetyCheck: false,
}

const codeOptions: CodeOptions = {
  variant: 'classic',
  stickyHeader: false,
  languageIcon: true,
  languageName: true,
  lineNumbers: false,
}

const controls: ControlsConfig = {
  code: {
    copy: true,
    collapse: true,
    fullscreen: true,
    download: false,
  },
  table: {
    copy: true,
    fullscreen: true,
    download: false,
  },
  image: {
    preview: true,
    download: true,
    carousel: true,
    flip: false,
    rotate: false,
  },
}

const EmptySpin = defineComponent({
  name: 'EmptySpin',
  render: () => null,
})

const uiComponents: Partial<UIComponents> = {
  Modal: AgentMarkdownModal,
  Spin: EmptySpin,
}

function isLocalMarkdownHref(rawHref: string): boolean {
  const href = rawHref.trim()
  if (!href || href.startsWith('#')) return false
  if (/^(?:https?|mailto|tel|irc|ircs|xmpp|javascript|vbscript|data|blob):/i.test(href)) {
    return false
  }
  return true
}

// 接管 Markdown <a> 渲染：在 hardenOptions 拦截 file:// 或改写相对路径之前识别本地链接，
// 剥离原生 href 跳转并打上 data-local-link，外部链接与页内锚点原样交回 LinkRenderer。
const LocalAwareLink = defineComponent({
  name: 'AgentMarkdownLocalAwareLink',
  inheritAttrs: false,
  props: {
    href: { type: String, default: '' },
    node: { type: Object, required: true },
    nodeKey: { type: String, required: true },
    loading: { type: Boolean, default: false },
  },
  setup(linkProps, { slots }) {
    return () => {
      const rawHref = (linkProps.href || '').trim()
      if (!isLocalMarkdownHref(rawHref)) {
        return h(
          LinkRenderer as unknown as Component,
          {
            node: linkProps.node,
            nodeKey: linkProps.nodeKey,
            loading: linkProps.loading,
          },
          slots,
        )
      }

      const openLocal = () => {
        if (linkProps.loading) return
        void fileViewerStore.openFileLink(rawHref, { baseDir: props.baseDir })
      }

      return h(
        'a',
        {
          class: 'agent-md-local-link',
          'data-local-link': rawHref,
          role: 'link',
          tabindex: 0,
          title: rawHref,
          onClick: (event: MouseEvent) => {
            if (event.defaultPrevented || event.button !== 0 || linkProps.loading) return
            event.preventDefault()
            event.stopPropagation()
            openLocal()
          },
          onKeydown: (event: KeyboardEvent) => {
            if (event.key !== 'Enter' || event.defaultPrevented || linkProps.loading) return
            event.preventDefault()
            event.stopPropagation()
            openLocal()
          },
        },
        slots.default?.(),
      )
    }
  },
})

function resolveLocalMarkdownImageUrl(rawSrc: string, baseDir?: string): string | null {
  const src = rawSrc.trim()
  if (!src || src.startsWith('#') || src.startsWith('//')) return null
  if (/^(?:https?|data|blob|javascript|vbscript|mailto|tel):/i.test(src)) return null
  if (src.startsWith('/api/')) return null

  const parsed = parseFileLink(src)
  if (!parsed.path || parsed.isExternal) return null
  const resolved = isAbsoluteFilePath(parsed.path)
    ? parsed.path
    : baseDir
      ? resolveRelativePath(baseDir, parsed.path)
      : parsed.path
  return buildRawFileUrl(resolved)
}

function collectMarkdownImageSources(nodes: readonly unknown[], baseDir?: string): string[] {
  const out: string[] = []
  const walk = (list: readonly unknown[]) => {
    for (const item of list) {
      if (!Array.isArray(item) || item.length < 2) continue
      const [tag, attrs, ...children] = item
      if (tag === 'img' && attrs && typeof attrs === 'object' && typeof (attrs as Record<string, unknown>).src === 'string') {
        const raw = (attrs as Record<string, unknown>).src as string
        if (raw) {
          out.push(resolveLocalMarkdownImageUrl(raw, baseDir) ?? raw)
        }
      }
      if (children.length > 0) walk(children)
    }
  }
  walk(nodes)
  return out
}

let cachedImageNodes: readonly unknown[] | null = null
let cachedImageBaseDir: string | undefined
let cachedImageSources: string[] = []

function getCachedMarkdownImageSources(nodes: readonly unknown[], baseDir?: string): string[] {
  if (nodes === cachedImageNodes && baseDir === cachedImageBaseDir) {
    return cachedImageSources
  }
  cachedImageNodes = nodes
  cachedImageBaseDir = baseDir
  cachedImageSources = collectMarkdownImageSources(nodes, baseDir)
  return cachedImageSources
}

// 接管 Markdown <img> 渲染：在 hardenOptions 用 defaultOrigin 改写相对路径之前，
// 将工作区本地/相对图片路径映射为后端安全文件预览接口 /api/files/raw，同时保留 ImageRenderer 内置缩放与灯箱。
const LocalAwareImage = defineComponent({
  name: 'AgentMarkdownLocalAwareImage',
  inheritAttrs: false,
  props: {
    src: { type: String, default: '' },
    node: { type: [Object, Array], required: true },
    nodeKey: { type: String, required: true },
    loading: { type: Boolean, default: false },
  },
  setup(imgProps) {
    const mdCtx = useContext()
    const sources = computed(() =>
      getCachedMarkdownImageSources(mdCtx.documentNodes.value ?? [], props.baseDir),
    )
    return () => {
      const nodeVal = imgProps.node as unknown
      const rawSrc = Array.isArray(nodeVal) && nodeVal[1] && typeof nodeVal[1] === 'object'
        ? String((nodeVal[1] as Record<string, unknown>).src ?? imgProps.src ?? '')
        : (imgProps.src || '')
      const rewritten = resolveLocalMarkdownImageUrl(rawSrc, props.baseDir)
      const nextNode = rewritten && Array.isArray(nodeVal) && nodeVal[1] && typeof nodeVal[1] === 'object'
        ? [nodeVal[0], { ...(nodeVal[1] as Record<string, unknown>), src: rewritten }, ...nodeVal.slice(2)]
        : imgProps.node
      const resolvedSources = sources.value

      return h(ImageRenderer as unknown as Component, {
        node: nextNode,
        nodeKey: imgProps.nodeKey,
        loading: imgProps.loading,
        ...(resolvedSources.length > 0 ? { sources: resolvedSources } : {}),
      })
    }
  },
})

const markdownComponents: Record<string, Component> = {
  a: LocalAwareLink,
  img: LocalAwareImage,
}

// 对齐 OpenCode markdown-inline-code-kind.ts：常见无后缀文件名白名单
const EXTENSIONLESS_FILENAMES = new Set([
  'CHANGELOG',
  'CODEOWNERS',
  'Containerfile',
  'Dockerfile',
  'Gemfile',
  'Justfile',
  'LICENSE',
  'Makefile',
  'Procfile',
  'README',
  'Rakefile',
  'Vagrantfile',
])

function inlineCodeKind(text: string): 'path' | 'url' | undefined {
  if (/^https?:\/\//i.test(text)) return 'url'
  if (!text || /\s/.test(text)) return undefined
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) && !/^file:\/\//i.test(text)) return undefined
  if (/[{}<>"'`;=|&*,]/.test(text)) return undefined
  if (/^[\\/]{2}/.test(text)) return undefined

  const parsed = parseFileLink(text)
  if (!parsed.path || parsed.isExternal) return undefined
  if (EXTENSIONLESS_FILENAMES.has(parsed.path)) return 'path'
  if (/[./\\]/.test(parsed.path) && /[a-z]/i.test(parsed.path)) return 'path'
  return undefined
}

// 仅保守匹配明确以 /workspace/ 或 /content/ 开头的裸文本绝对路径，不误伤普通口语文本（无 lookbehind，兼容全版本 Safari）。
const BARE_ABS_PATH_RE = /(^|[\s(\[（【《“"'])(\/(?:workspace|content)\/[^\s<>()[\]{}"'`,;!?，。；！？、]+)/g

function trimBarePathMatch(raw: string): string {
  return raw.replace(/[.)\]}>]+$/, '')
}

function toCheckPath(rawText: string, baseDir?: string): string | null {
  const parsed = parseFileLink(rawText)
  if (!parsed.path || parsed.isExternal) return null
  if (isAbsoluteFilePath(parsed.path)) return parsed.path
  return baseDir ? resolveRelativePath(baseDir, parsed.path) : parsed.path
}

let scanSeq = 0
let scanAbort: AbortController | null = null
let scanRaf: number | undefined
let domObserver: MutationObserver | null = null
let decoratingDom = false

function stopDomObserver(): void {
  if (domObserver) {
    domObserver.disconnect()
    domObserver = null
  }
}

function startDomObserver(): void {
  stopDomObserver()
  const root = rootRef.value
  if (!root || props.streaming || typeof MutationObserver === 'undefined') return
  domObserver = new MutationObserver(() => {
    if (decoratingDom || props.streaming) return
    schedulePathScan()
  })
  domObserver.observe(root, { childList: true, subtree: true })
}

function cancelPathScan(): void {
  scanSeq += 1
  if (scanRaf !== undefined) {
    cancelAnimationFrame(scanRaf)
    scanRaf = undefined
  }
  scanAbort?.abort()
  scanAbort = null
}

function collectBarePathTextNodes(root: HTMLElement): Array<{ node: Text; matches: Array<{ start: number; end: number; raw: string; checkPath: string }> }> {
  const results: Array<{ node: Text; matches: Array<{ start: number; end: number; raw: string; checkPath: string }> }> = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement
      if (!parent) return NodeFilter.FILTER_REJECT
      if (parent.closest('pre, code, a, button, script, style, [data-local-path]')) {
        return NodeFilter.FILTER_REJECT
      }
      if (!parent.closest('p, li, td, th, blockquote')) {
        return NodeFilter.FILTER_SKIP
      }
      return NodeFilter.FILTER_ACCEPT
    },
  })

  let current = walker.nextNode()
  while (current) {
    const textNode = current as Text
    const value = textNode.nodeValue ?? ''
    if (value.includes('/workspace/') || value.includes('/content/')) {
      BARE_ABS_PATH_RE.lastIndex = 0
      const matches: Array<{ start: number; end: number; raw: string; checkPath: string }> = []
      let match = BARE_ABS_PATH_RE.exec(value)
      while (match) {
        const prefixLen = match[1]?.length ?? 0
        const raw = trimBarePathMatch(match[2] ?? '')
        const checkPath = raw ? toCheckPath(raw, props.baseDir) : null
        if (raw && checkPath) {
          const start = match.index + prefixLen
          matches.push({
            start,
            end: start + raw.length,
            raw,
            checkPath,
          })
        }
        match = BARE_ABS_PATH_RE.exec(value)
      }
      if (matches.length > 0) results.push({ node: textNode, matches })
    }
    current = walker.nextNode()
  }

  return results
}

function decorateBarePathNode(
  textNode: Text,
  matches: Array<{ start: number; end: number; raw: string; checkPath: string }>,
  existingSet: ReadonlySet<string>,
): void {
  const valid = matches.filter((m) => existingSet.has(m.checkPath))
  if (valid.length === 0 || !textNode.parentNode) return

  const value = textNode.nodeValue ?? ''
  const frag = document.createDocumentFragment()
  let cursor = 0

  for (const item of valid) {
    if (item.start < cursor) continue
    if (item.start > cursor) {
      frag.appendChild(document.createTextNode(value.slice(cursor, item.start)))
    }
    const span = document.createElement('span')
    span.className = 'agent-md-bare-path'
    span.dataset.localPath = item.raw
    span.setAttribute('role', 'link')
    span.setAttribute('tabindex', '0')
    span.title = item.raw
    span.textContent = item.raw
    frag.appendChild(span)
    cursor = item.end
  }

  if (cursor < value.length) {
    frag.appendChild(document.createTextNode(value.slice(cursor)))
  }

  textNode.parentNode.replaceChild(frag, textNode)
}

function toSafeExternalUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed.href
  } catch {
    return null
  }
}

async function runPathScan(): Promise<void> {
  const root = rootRef.value
  if (!root || props.streaming) return

  cancelPathScan()
  const seq = scanSeq
  const controller = new AbortController()
  scanAbort = controller

  // 1. 扫描反引号行内代码片段（识别外部 URL 与本地路径，命中缓存则同步标记避免闪烁）
  const codeTargets: Array<{ el: HTMLElement; raw: string; checkPath: string }> = []
  const uncachedSet = new Set<string>()
  const cachedExisting = new Set<string>()

  const codeNodes = root.querySelectorAll<HTMLElement>(':not(pre) > code')
  for (const codeEl of codeNodes) {
    if (codeEl.closest('a, button')) {
      delete codeEl.dataset.localPath
      delete codeEl.dataset.externalUrl
      codeEl.removeAttribute('role')
      codeEl.removeAttribute('tabindex')
      continue
    }

    const raw = (codeEl.textContent ?? '').trim()
    const kind = inlineCodeKind(raw)
    if (kind === 'url') {
      const safeUrl = toSafeExternalUrl(raw)
      delete codeEl.dataset.localPath
      if (safeUrl) {
        codeEl.dataset.externalUrl = safeUrl
        codeEl.setAttribute('role', 'link')
        codeEl.setAttribute('tabindex', '0')
        codeEl.title = safeUrl
      } else {
        delete codeEl.dataset.externalUrl
        codeEl.removeAttribute('role')
        codeEl.removeAttribute('tabindex')
      }
      continue
    }

    delete codeEl.dataset.externalUrl
    if (kind !== 'path') {
      delete codeEl.dataset.localPath
      codeEl.removeAttribute('role')
      codeEl.removeAttribute('tabindex')
      continue
    }

    const checkPath = toCheckPath(raw, props.baseDir)
    if (!checkPath) continue

    const cached = fileViewerStore.getCachedExists(checkPath, props.baseDir)
    if (cached) {
      if (cached.exists && cached.is_file !== false) {
        codeEl.dataset.localPath = raw
        codeEl.setAttribute('role', 'link')
        codeEl.setAttribute('tabindex', '0')
        codeEl.title = raw
        cachedExisting.add(checkPath)
      } else {
        delete codeEl.dataset.localPath
        codeEl.removeAttribute('role')
        codeEl.removeAttribute('tabindex')
      }
      continue
    }

    codeTargets.push({ el: codeEl, raw, checkPath })
    uncachedSet.add(checkPath)
  }

  // 2. 保守扫描段落内明确的 /workspace/ 与 /content/ 裸路径
  const bareTargets = collectBarePathTextNodes(root)
  for (const item of bareTargets) {
    for (const m of item.matches) {
      const cached = fileViewerStore.getCachedExists(m.checkPath, props.baseDir)
      if (cached) {
        if (cached.exists && cached.is_file !== false) cachedExisting.add(m.checkPath)
      } else {
        uncachedSet.add(m.checkPath)
      }
    }
  }

  if (cachedExisting.size > 0) {
    decoratingDom = true
    try {
      for (const target of bareTargets) {
        if (target.node.isConnected) {
          decorateBarePathNode(target.node, target.matches, cachedExisting)
        }
      }
    } finally {
      // MutationObserver 回调在微任务中触发，复位标志前必须同步排空自身改动产生的记录，避免二次全树扫描。
      domObserver?.takeRecords()
      decoratingDom = false
    }
  }

  if (uncachedSet.size === 0) return

  const candidates = Array.from(uncachedSet)
  try {
    const results = await fileViewerStore.checkPathsExist(candidates, props.baseDir, controller.signal)
    if (seq !== scanSeq || controller.signal.aborted || !rootRef.value) return

    const existing = new Set<string>(cachedExisting)
    for (const [key, res] of Object.entries(results)) {
      if (res.exists && res.is_file !== false) existing.add(key)
    }
    if (existing.size === 0) return

    for (const target of codeTargets) {
      if (!target.el.isConnected || target.el.closest('a')) continue
      if (!existing.has(target.checkPath)) continue
      target.el.dataset.localPath = target.raw
      target.el.setAttribute('role', 'link')
      target.el.setAttribute('tabindex', '0')
      target.el.title = target.raw
    }

    decoratingDom = true
    try {
      for (const target of bareTargets) {
        if (!target.node.isConnected) continue
        decorateBarePathNode(target.node, target.matches, existing)
      }
    } finally {
      domObserver?.takeRecords()
      decoratingDom = false
    }
  } catch {
    // AbortError 或网络异常静默跳过，不干扰正文渲染。
  } finally {
    if (scanAbort === controller) scanAbort = null
  }
}

function schedulePathScan(): void {
  if (props.streaming) {
    cancelPathScan()
    return
  }
  if (scanRaf !== undefined) cancelAnimationFrame(scanRaf)
  scanRaf = requestAnimationFrame(() => {
    scanRaf = undefined
    void runPathScan()
  })
}

function activateInlineTarget(el: HTMLElement, event: Event): boolean {
  if (el.closest('a')) return false
  const externalUrl = el.dataset.externalUrl?.trim()
  if (externalUrl) {
    event.preventDefault()
    event.stopPropagation()
    window.open(externalUrl, '_blank', 'noopener,noreferrer')
    return true
  }
  const rawPath = el.dataset.localPath?.trim()
  if (rawPath) {
    event.preventDefault()
    event.stopPropagation()
    void fileViewerStore.openFileLink(rawPath, { baseDir: props.baseDir })
    return true
  }
  return false
}

function handleRootClick(event: MouseEvent): void {
  if (event.defaultPrevented || event.button !== 0) return
  const target = event.target
  if (!(target instanceof Element)) return

  const hitEl = target.closest<HTMLElement>('[data-local-path], [data-external-url]')
  if (!hitEl) return
  activateInlineTarget(hitEl, event)
}

function handleRootKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter' || event.defaultPrevented) return
  const target = event.target
  if (!(target instanceof HTMLElement)) return
  if (!target.hasAttribute('data-local-path') && !target.hasAttribute('data-external-url')) return
  activateInlineTarget(target, event)
}

function handleRootCopy(event: ClipboardEvent): void {
  handleMarkdownCopy(event, rootRef.value)
}

watch(
  [() => props.content, () => props.streaming, () => props.baseDir],
  async ([, streaming]) => {
    if (streaming) {
      stopDomObserver()
      cancelPathScan()
      return
    }
    await nextTick()
    startDomObserver()
    schedulePathScan()
  },
)

onMounted(() => {
  if (!props.streaming) {
    startDomObserver()
    schedulePathScan()
  }
})

onBeforeUnmount(() => {
  stopDomObserver()
  cancelPathScan()
  cachedImageNodes = null
  cachedImageSources = []
})
</script>

<template>
  <div
    ref="rootRef"
    class="agent-markdown"
    @click="handleRootClick"
    @keydown="handleRootKeydown"
    @copy="handleRootCopy"
  >
    <Markdown
      :content="props.content"
      :mode="props.streaming ? 'streaming' : 'static'"
      :locale="markdownLocale"
      :harden-options="hardenOptions"
      :link-options="linkOptions"
      :code-options="codeOptions"
      :controls="controls"
      :components="markdownComponents"
      :ui-components="uiComponents"
      :previewers="false"
      :enable-animate="false"
      @end="schedulePathScan"
    />
  </div>
</template>

<style>
/* 将 vue-stream-markdown 的主题变量映射到 ComfyCarry 暗/亮色体系；
   不使用 scoped，确保 teleport 到 body 的浮层（Tooltip、下拉菜单、图片缩放）保持同一套配色。 */
.stream-markdown.dark,
.stream-markdown.light {
  --background: var(--read-code-bg);
  --foreground: var(--read-fg);
  --card: var(--read-bg);
  --card-foreground: var(--read-fg);
  --popover: var(--read-surface);
  --popover-foreground: var(--read-fg);
  --primary: var(--read-link);
  --primary-foreground: var(--t-inv);
  --secondary: var(--read-bubble);
  --secondary-foreground: var(--read-fg);
  --muted: var(--read-inline-code);
  --muted-foreground: var(--t2);
  --accent: var(--read-hover);
  --accent-foreground: var(--t1);
  --destructive: var(--red);
  --border: var(--read-bd);
  --input: var(--read-bd);
  --ring: var(--ac);
  --font-mono: 'IBM Plex Mono', ui-monospace, 'Cascadia Code', 'Segoe UI Mono', Menlo, Consolas, monospace;
  --md-table-hdr-bg: var(--read-code-hdr);
  --md-table-row-hover: var(--read-hover);
}

/* 聊天气泡与窗口内最大化视图共用：所有字号层级均随 --agent-font-size 等比缩放 */
.agent-markdown .stream-markdown {
  --text-xs-fontSize: calc(var(--agent-font-size, var(--text-base)) * 0.82);
  --text-xs-lineHeight: 1.4;
  --text-sm-fontSize: calc(var(--agent-font-size, var(--text-base)) * 0.9);
  --text-sm-lineHeight: 1.5;
  --text-base-fontSize: var(--agent-font-size, var(--text-base));
  --text-base-lineHeight: 1.72;
  --text-lg-fontSize: calc(var(--agent-font-size, var(--text-base)) * 1.06);
  --text-lg-lineHeight: 1.45;
  --text-xl-fontSize: calc(var(--agent-font-size, var(--text-base)) * 1.14);
  --text-xl-lineHeight: 1.4;
  --text-2xl-fontSize: calc(var(--agent-font-size, var(--text-base)) * 1.24);
  --text-2xl-lineHeight: 1.35;
  --text-3xl-fontSize: calc(var(--agent-font-size, var(--text-base)) * 1.34);
  --text-3xl-lineHeight: 1.3;

  font-size: var(--agent-font-size, var(--text-base));
  line-height: 1.72;
  white-space: normal;
}

.agent-markdown .stream-markdown p {
  margin-block: 0.68em;
}

.agent-markdown .stream-markdown [data-stream-markdown="list-item-content"] > p:first-child,
.agent-markdown .stream-markdown li > p:first-child,
.agent-markdown .stream-markdown blockquote > p:first-child {
  margin-top: 0;
}

.agent-markdown .stream-markdown [data-stream-markdown="list-item-content"] > p:last-child,
.agent-markdown .stream-markdown li > p:last-child,
.agent-markdown .stream-markdown blockquote > p:last-child {
  margin-bottom: 0;
}

.agent-markdown .stream-markdown [data-stream-markdown="list-marker"] {
  line-height: 1.72;
}

.agent-markdown .stream-markdown h1,
.agent-markdown .stream-markdown h2,
.agent-markdown .stream-markdown h3,
.agent-markdown .stream-markdown h4,
.agent-markdown .stream-markdown h5,
.agent-markdown .stream-markdown h6 {
  margin-top: 1.15em;
  margin-bottom: 0.45em;
  color: var(--t1);
}

.agent-markdown .stream-markdown strong {
  color: var(--t1);
}

.agent-markdown .stream-markdown a:not(.agent-md-local-link):not(.agent-md-bare-path) {
  text-decoration-color: color-mix(in srgb, currentColor 45%, transparent);
  text-underline-offset: 2px;
  transition: text-decoration-color 0.12s ease;
}

.agent-markdown .stream-markdown a:not(.agent-md-local-link):not(.agent-md-bare-path):hover {
  text-decoration-color: currentColor;
}

.agent-markdown .stream-markdown blockquote {
  margin-block: 0.65em;
  font-style: normal;
  border-left-width: 2px;
}

.agent-markdown .stream-markdown hr {
  margin-block: 0.9em;
}

.agent-markdown .stream-markdown ul,
.agent-markdown .stream-markdown ol {
  margin-block: 0.55em;
  line-height: 1.72;
}

.agent-markdown .stream-markdown li {
  padding-block: 0.16em;
}

.agent-markdown .stream-markdown ul li::marker,
.agent-markdown .stream-markdown [data-stream-markdown="list-marker"] {
  color: var(--muted-foreground);
}

/* GFM 任务列表去掉多余的圆点前缀，并对齐主题勾选色 */
.agent-markdown .stream-markdown ul:has(> li > input[type="checkbox"]),
.agent-markdown .stream-markdown ul:has(> li > p > input[type="checkbox"]) {
  list-style: none;
  padding-left: 2px;
}

.agent-markdown .stream-markdown li input[type="checkbox"] {
  accent-color: var(--ac);
}

/* 行内代码按当前所在元素（正文/标题/表格）比例缩放，避免标题里的行内代码显得过小 */
.agent-markdown .stream-markdown :not(pre) > code {
  font-size: 0.88em;
  padding: 1px 5px;
  border-radius: var(--r-xs);
}

/* 本地文件链接与经后端确认存在的可点击路径 */
.agent-markdown .agent-md-local-link,
.agent-markdown .agent-md-bare-path {
  color: var(--msg-link, var(--primary));
  text-decoration: underline;
  text-decoration-color: color-mix(in srgb, var(--msg-link, var(--primary)) 45%, transparent);
  text-underline-offset: 2px;
  cursor: pointer;
  overflow-wrap: anywhere;
  transition: color 0.12s ease, text-decoration-color 0.12s ease;
}

.agent-markdown .agent-md-local-link:hover,
.agent-markdown .agent-md-bare-path:hover {
  color: var(--msg-link, var(--primary));
  text-decoration-color: currentColor;
}

.agent-markdown .stream-markdown :not(pre) > code[data-local-path],
.agent-markdown .stream-markdown :not(pre) > code[data-external-url] {
  color: var(--msg-link, var(--primary));
  background: transparent;
  padding: 0;
  border: 0;
  border-radius: 0;
  text-decoration: underline;
  text-decoration-color: color-mix(in srgb, var(--msg-link, var(--primary)) 45%, transparent);
  text-underline-offset: 2px;
  cursor: pointer;
  transition: color 0.12s ease, text-decoration-color 0.12s ease;
}

.agent-markdown .stream-markdown :not(pre) > code[data-local-path]:hover,
.agent-markdown .stream-markdown :not(pre) > code[data-external-url]:hover {
  color: var(--msg-link, var(--primary));
  text-decoration-color: currentColor;
}

/* 工具按钮更紧凑，适配聊天窄栏 */
.agent-markdown .stream-markdown [data-stream-markdown="button"] {
  padding: 4px 5px;
  border-radius: var(--r-xs);
}

/* ── 代码块 ───────────────────────────────────────────────── */
.agent-markdown .stream-markdown [data-stream-markdown="code-block"] {
  margin-block: 0.7em;
  border-radius: var(--r-md);
}

.agent-markdown .stream-markdown [data-stream-markdown="code-block-header"] {
  padding: 4px 8px 4px 12px;
  background-color: var(--md-table-hdr-bg);
}

.agent-markdown .stream-markdown pre[data-stream-markdown="code"] {
  padding: 10px 12px;
  white-space: pre;
  color: var(--foreground) !important;
  line-height: 1.55;
}

.agent-markdown .stream-markdown [data-stream-markdown="code-line"] {
  min-height: 1.45em;
}

/* 代码高亮由 Shiki 着色，背景统一使用面板代码底色而非 Shiki 主题自带白/黑底 */
.stream-markdown .shiki,
.stream-markdown.dark .shiki {
  background-color: transparent !important;
}

.stream-markdown .shiki span,
.stream-markdown.dark .shiki span {
  background-color: transparent !important;
}

/* ── 表格 ─────────────────────────────────────────────────── */
.agent-markdown .stream-markdown [data-stream-markdown="table-wrapper"] {
  margin-block: 0.7em;
  gap: 4px;
}

/* 表格操作栏（复制 / 最大化）放在表格下方右对齐，平时柔和、悬停高亮 */
.agent-markdown .stream-markdown [data-stream-markdown="table-wrapper"] > [data-stream-markdown="table-controls"] {
  order: 2;
  opacity: 0.72;
  transition: opacity 0.14s ease;
}

.agent-markdown .stream-markdown [data-stream-markdown="table-wrapper"]:hover > [data-stream-markdown="table-controls"],
.agent-markdown .stream-markdown [data-stream-markdown="table-wrapper"]:focus-within > [data-stream-markdown="table-controls"] {
  opacity: 1;
}

/* 圆角和外边框落在横向滚动容器上，避免 border-collapse 导致圆角失效 */
.agent-markdown .stream-markdown [data-stream-markdown="table-inner-wrapper"] {
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  background: var(--card);
}

.agent-markdown .stream-markdown [data-stream-markdown="table"] {
  border: 0;
  border-radius: 0;
}

.agent-markdown .stream-markdown [data-stream-markdown="table"] thead {
  background-color: var(--md-table-hdr-bg);
}

/* 修复库默认给 tbody 加上 font-semibold + bg-muted/40 导致正文全部加粗发灰的问题 */
.agent-markdown .stream-markdown [data-stream-markdown="table"] tbody {
  font-weight: 400;
  background-color: transparent;
  border-top: 0;
  border-bottom: 0;
}

.agent-markdown .stream-markdown [data-stream-markdown="table"] th,
.agent-markdown .stream-markdown [data-stream-markdown="table"] td {
  padding: 6px 10px;
  vertical-align: top;
}

.agent-markdown .stream-markdown [data-stream-markdown="table"] th {
  font-weight: 600;
  color: var(--t2);
}

.agent-markdown .stream-markdown [data-stream-markdown="table"] tbody tr:last-child {
  border-bottom: 0;
}

.agent-markdown .stream-markdown [data-stream-markdown="table"] tbody tr:hover {
  background-color: var(--md-table-row-hover);
}

.agent-markdown .stream-markdown [data-stream-markdown="table"] th[align="center"],
.agent-markdown .stream-markdown [data-stream-markdown="table"] td[align="center"] {
  text-align: center;
}

.agent-markdown .stream-markdown [data-stream-markdown="table"] th[align="right"],
.agent-markdown .stream-markdown [data-stream-markdown="table"] td[align="right"] {
  text-align: right;
}

/* 最大化视图里的表格同样保留外框与圆角 */
.agent-markdown .stream-markdown [data-stream-markdown="table-fullscreen"] {
  padding: 12px;
}

.agent-markdown .stream-markdown [data-stream-markdown="table-fullscreen"] [data-stream-markdown="table"] {
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  background: var(--card);
}

/* ── 图片 ─────────────────────────────────────────────────── */
.agent-markdown .stream-markdown [data-stream-markdown="image-figure"] img {
  max-height: 300px;
  object-fit: contain;
  border-radius: var(--r-md);
  border: 1px solid var(--border);
}

/* ── 浮层 Tooltip 与下拉菜单（teleport 到 body，直接按 data 属性修饰） ── */
.stream-markdown[data-stream-markdown="tooltip"] {
  z-index: var(--z-tooltip, 950) !important;
  box-shadow: var(--sh);
  border-radius: var(--r-sm);
}

.stream-markdown[data-stream-markdown="dropdown"] {
  z-index: var(--z-popover, 700) !important;
}

.stream-markdown [data-stream-markdown="tooltip-overlay"] {
  font-family: var(--font-sans);
  font-size: var(--text-xs);
  line-height: 1.35;
  padding: 4px 8px;
}

.stream-markdown [data-stream-markdown="dropdown-overlay"] [data-stream-markdown="button"] {
  font-family: var(--font-sans);
  font-size: var(--text-xs) !important;
  line-height: 1.4 !important;
  padding: 5px 8px;
  min-width: 108px !important;
  color: var(--popover-foreground);
}
</style>
