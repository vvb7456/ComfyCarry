<script setup lang="ts">
import {
  areOptionsEqual,
  FileDiff,
  VirtualizedFileDiff,
  type FileDiffMetadata,
  type FileDiffOptions,
  type Virtualizer,
} from '@pierre/diffs'
import type { WorkerPoolManager } from '@pierre/diffs/worker'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import MsIcon from '@/components/ui/MsIcon.vue'
import {
  acquireVirtualizer,
  DEFAULT_HUNK_CONTEXT,
  diffExpectsRows,
  isLargeFileDiff,
  MAX_DIFF_CHANGED_LINES,
  resolveFileDiff,
  shouldVirtualizeDiff,
  VIRTUAL_METRICS,
  type AcquiredVirtualizer,
} from './diffUtils'
import {
  applyHostThemeScheme,
  createDefaultDiffOptions,
  getCurrentThemeScheme,
  observeThemeScheme,
  PIERRE_STYLE_VARIABLES,
  type ThemeScheme,
} from './pierreTheme'
import { getWorkerPool, POOL_INIT_TIMEOUT_MS, readPoolState } from './pierreWorker'
import type { DiffItem, DiffStyle } from './types'

defineOptions({ name: 'DiffViewer' })

const props = withDefaults(defineProps<{
  diff: DiffItem
  mode?: 'compact' | 'review'
  diffStyle?: DiffStyle
  expandUnchanged?: boolean
  contextLines?: number
  maxChangedLines?: number
  forceRender?: boolean
  disableLineNumbers?: boolean
  overflow?: 'wrap' | 'scroll'
  maxHeight?: string
  scrollToFirstChange?: boolean
}>(), {
  mode: 'review',
  diffStyle: 'unified',
  expandUnchanged: false,
  maxChangedLines: MAX_DIFF_CHANGED_LINES,
  forceRender: false,
  disableLineNumbers: false,
  overflow: 'wrap',
  scrollToFirstChange: false,
})

const emit = defineEmits<{
  rendered: []
  force: []
}>()

const { locale } = useI18n({ useScope: 'global' })
const isZh = computed(() => String(locale.value || '').toLowerCase().startsWith('zh'))

const containerRef = ref<HTMLDivElement | null>(null)
const localForced = ref(false)
const scheme = ref<ThemeScheme>(getCurrentThemeScheme())

watch(
  () => [props.diff.path, props.diff.patch, props.diff.before, props.diff.after],
  () => {
    localForced.value = false
  },
)

const effectiveContext = computed(() => {
  if (typeof props.contextLines === 'number' && props.contextLines >= 0) return props.contextLines
  return props.mode === 'compact' ? 1 : DEFAULT_HUNK_CONTEXT
})

const effectiveDiffStyle = computed<DiffStyle>(() =>
  props.mode === 'compact' ? 'unified' : props.diffStyle,
)

const changedLines = computed(() => Math.max(0, props.diff.additions) + Math.max(0, props.diff.deletions))

const isTooLarge = computed(
  () =>
    !props.forceRender &&
    !localForced.value &&
    changedLines.value > props.maxChangedLines,
)

const resolvedMeta = computed<FileDiffMetadata | null>(() => {
  if (isTooLarge.value) return null
  return resolveFileDiff(props.diff, effectiveContext.value)
})

const effectiveExpandUnchanged = computed(
  () => props.mode === 'review' && props.expandUnchanged && !(resolvedMeta.value?.isPartial ?? true),
)

const hasRenderableDiff = computed(() => {
  if (!resolvedMeta.value) return false
  return diffExpectsRows(resolvedMeta.value, effectiveExpandUnchanged.value)
})

const isLargePayload = computed(() => (resolvedMeta.value ? isLargeFileDiff(resolvedMeta.value) : false))

const shouldVirtualize = computed(() =>
  resolvedMeta.value ? shouldVirtualizeDiff(resolvedMeta.value) : false,
)

interface InstanceSpec {
  virtualizer: Virtualizer | undefined
  workerPool: WorkerPoolManager | undefined
  hunkSeparators: 'simple' | 'line-info-basic'
  fileDiff: FileDiffMetadata
}

let pierreInstance: FileDiff<undefined, undefined> | undefined
let currentSpec: InstanceSpec | undefined
let acquiredVirtualizer: AcquiredVirtualizer | undefined
let timedOutPool: WorkerPoolManager | undefined
let renderAttempt = 0
let poolTimer: ReturnType<typeof setTimeout> | undefined
let rowsTimer: ReturnType<typeof setTimeout> | undefined
let rowsObserver: MutationObserver | undefined
let settleRaf: number | undefined
let stopThemeObserver: (() => void) | undefined
let disposed = false
let lastAutoScrolledKey: string | null = null

const ROWS_READY_TIMEOUT_MS = 2_000

function cancelPendingAsync(): void {
  if (poolTimer !== undefined) {
    clearTimeout(poolTimer)
    poolTimer = undefined
  }
  if (rowsTimer !== undefined) {
    clearTimeout(rowsTimer)
    rowsTimer = undefined
  }
  rowsObserver?.disconnect()
  rowsObserver = undefined
  if (settleRaf !== undefined) {
    cancelAnimationFrame(settleRaf)
    settleRaf = undefined
  }
}

function getDiffHost(): HTMLElement | undefined {
  const el = containerRef.value?.querySelector('diffs-container')
  return el instanceof HTMLElement ? el : undefined
}

function releaseVirtualizer(): void {
  acquiredVirtualizer?.release()
  acquiredVirtualizer = undefined
}

function cleanupPierre(): void {
  cancelPendingAsync()
  pierreInstance?.cleanUp()
  pierreInstance = undefined
  currentSpec = undefined
  if (containerRef.value) containerRef.value.innerHTML = ''
}

function buildOptions(): FileDiffOptions<undefined, undefined> {
  const hunkSeparators: 'simple' | 'line-info-basic' =
    props.mode === 'compact' || resolvedMeta.value?.isPartial ? 'simple' : 'line-info-basic'

  return createDefaultDiffOptions({
    diffStyle: effectiveDiffStyle.value,
    themeType: scheme.value,
    expandUnchanged: effectiveExpandUnchanged.value,
    hunkSeparators,
    disableLineNumbers: props.disableLineNumbers,
    overflow: props.overflow,
    large: isLargePayload.value,
  })
}

function needsReset(prev: InstanceSpec, next: InstanceSpec): boolean {
  if (prev.virtualizer !== next.virtualizer || prev.workerPool !== next.workerPool) return true
  if (next.virtualizer === undefined) return false
  return prev.hunkSeparators !== next.hunkSeparators || prev.fileDiff !== next.fileDiff
}

function findScrollContainer(): HTMLElement | null {
  let cur = containerRef.value?.parentElement ?? null
  while (cur) {
    const oy = window.getComputedStyle(cur).overflowY
    if (oy === 'auto' || oy === 'scroll') return cur
    cur = cur.parentElement
  }
  return null
}

function scrollToFirstChangedLineIfNeeded(): void {
  if (!props.scrollToFirstChange || props.mode !== 'review') return
  const targetLine = props.diff.first_changed_line
  if (typeof targetLine !== 'number' || !Number.isFinite(targetLine) || targetLine <= 0) return

  const key = `${props.diff.path}::${effectiveExpandUnchanged.value ? 'expand' : 'collapse'}`
  if (lastAutoScrolledKey === key) return

  const scroller = findScrollContainer()
  if (!scroller) return

  const shadow = getDiffHost()?.shadowRoot
  const lineEl =
    shadow?.querySelector<HTMLElement>(`[data-line="${targetLine}"][data-line-type="change-addition"]`)
    ?? shadow?.querySelector<HTMLElement>(`[data-line="${targetLine}"][data-line-type="change-deletion"]`)
    ?? shadow?.querySelector<HTMLElement>(`[data-line="${targetLine}"]`)
  if (lineEl) {
    const scrollerRect = scroller.getBoundingClientRect()
    const lineRect = lineEl.getBoundingClientRect()
    const nextTop = scroller.scrollTop + (lineRect.top - scrollerRect.top) - Math.round(scroller.clientHeight * 0.22)
    scroller.scrollTo({ top: Math.max(0, nextTop), behavior: 'auto' })
    lastAutoScrolledKey = key
    return
  }

  if (
    pierreInstance
    && 'getLinePosition' in pierreInstance
    && typeof (pierreInstance as VirtualizedFileDiff<undefined, undefined>).getLinePosition === 'function'
  ) {
    const side = props.diff.status === 'deleted' ? 'deletions' : 'additions'
    const pos = (pierreInstance as VirtualizedFileDiff<undefined, undefined>).getLinePosition(targetLine, side)
    if (pos && typeof pos.top === 'number') {
      const hostRect = containerRef.value?.getBoundingClientRect()
      const scrollerRect = scroller.getBoundingClientRect()
      const hostOffset = hostRect ? scroller.scrollTop + (hostRect.top - scrollerRect.top) : 0
      const nextTop = hostOffset + pos.top - Math.round(scroller.clientHeight * 0.22)
      scroller.scrollTo({ top: Math.max(0, nextTop), behavior: 'auto' })
      lastAutoScrolledKey = key
    }
  }
}

function watchRenderedRows(attempt: number): void {
  const finish = () => {
    if (disposed || attempt !== renderAttempt) return
    rowsObserver?.disconnect()
    rowsObserver = undefined
    if (rowsTimer !== undefined) {
      clearTimeout(rowsTimer)
      rowsTimer = undefined
    }
    settleRaf = requestAnimationFrame(() => {
      settleRaf = undefined
      if (disposed || attempt !== renderAttempt) return
      applyHostThemeScheme(getDiffHost(), scheme.value)
      scrollToFirstChangedLineIfNeeded()
      emit('rendered')
    })
  }

  const hasRows = (root: ShadowRoot | null | undefined) =>
    root != null && root.querySelector('[data-line]') != null

  const root = getDiffHost()?.shadowRoot
  if (hasRows(root)) {
    finish()
    return
  }

  rowsTimer = setTimeout(() => {
    rowsTimer = undefined
    finish()
  }, ROWS_READY_TIMEOUT_MS)

  const watchShadow = (shadow: ShadowRoot) => {
    rowsObserver?.disconnect()
    rowsObserver = new MutationObserver(() => {
      if (hasRows(shadow)) finish()
    })
    rowsObserver.observe(shadow, { childList: true, subtree: true })
  }

  if (root) {
    watchShadow(root)
    return
  }

  const container = containerRef.value
  if (!container) return

  rowsObserver = new MutationObserver(() => {
    const nextRoot = getDiffHost()?.shadowRoot
    if (!nextRoot) return
    if (hasRows(nextRoot)) {
      finish()
      return
    }
    watchShadow(nextRoot)
  })
  rowsObserver.observe(container, { childList: true, subtree: true })
}

function drawNow(
  fileDiff: FileDiffMetadata,
  workerPool: WorkerPoolManager | undefined,
  attempt: number,
): void {
  const container = containerRef.value
  if (!container || disposed || attempt !== renderAttempt) return

  const options = buildOptions()
  const useVirtual = shouldVirtualize.value

  if (useVirtual && !acquiredVirtualizer) {
    acquiredVirtualizer = acquireVirtualizer(container)
  } else if (!useVirtual && acquiredVirtualizer) {
    // 必须先清理依赖旧 virtualizer 的实例，再释放引用计数。
    cleanupPierre()
    releaseVirtualizer()
  }

  const virtualizer = useVirtual ? acquiredVirtualizer?.virtualizer : undefined
  const hunkSeparators = (options.hunkSeparators === 'simple' ? 'simple' : 'line-info-basic') as
    | 'simple'
    | 'line-info-basic'

  const nextSpec: InstanceSpec = {
    virtualizer,
    workerPool,
    hunkSeparators,
    fileDiff,
  }

  if (pierreInstance && currentSpec && needsReset(currentSpec, nextSpec)) {
    pierreInstance.cleanUp()
    pierreInstance = undefined
    currentSpec = undefined
  }

  let forceRender = false
  if (pierreInstance) {
    forceRender = !areOptionsEqual(pierreInstance.options, options)
    pierreInstance.setOptions(options)
  } else {
    container.innerHTML = ''
    pierreInstance = virtualizer
      ? new VirtualizedFileDiff<undefined, undefined>(options, virtualizer, VIRTUAL_METRICS, workerPool)
      : new FileDiff<undefined, undefined>(options, workerPool)
  }

  currentSpec = nextSpec
  pierreInstance.render({
    fileDiff,
    forceRender,
    lineAnnotations: [],
    containerWrapper: container,
  })
  applyHostThemeScheme(getDiffHost(), scheme.value)

  if (diffExpectsRows(fileDiff, effectiveExpandUnchanged.value)) {
    watchRenderedRows(attempt)
  } else {
    emit('rendered')
  }
}

function scheduleRender(): void {
  if (disposed) return
  cancelPendingAsync()

  const fileDiff = resolvedMeta.value
  if (!fileDiff || isTooLarge.value || !hasRenderableDiff.value || !containerRef.value) {
    cleanupPierre()
    releaseVirtualizer()
    return
  }

  renderAttempt += 1
  const attempt = renderAttempt

  const pool = getWorkerPool(isLargePayload.value ? 'none' : 'word-line')
  const poolState = readPoolState(pool)

  if (poolState === 'ready') {
    if (timedOutPool === pool) timedOutPool = undefined
    drawNow(fileDiff, pool, attempt)
    return
  }

  if (poolState === 'initializing' && pool && pool !== timedOutPool) {
    // 虚拟化模式下先等待 Worker 就绪，避免空容器导致锚点跳动；超时 10s 降级主线程防挂死。
    if (shouldVirtualize.value) {
      poolTimer = setTimeout(() => {
        poolTimer = undefined
        if (disposed || attempt !== renderAttempt) return
        timedOutPool = pool
        drawNow(fileDiff, undefined, attempt)
      }, POOL_INIT_TIMEOUT_MS)

      void pool.initialize().then(
        () => {
          if (disposed || attempt !== renderAttempt) return
          if (poolTimer !== undefined) {
            clearTimeout(poolTimer)
            poolTimer = undefined
          }
          drawNow(fileDiff, pool, attempt)
        },
        () => {
          if (disposed || attempt !== renderAttempt) return
          if (poolTimer !== undefined) {
            clearTimeout(poolTimer)
            poolTimer = undefined
          }
          timedOutPool = pool
          drawNow(fileDiff, undefined, attempt)
        },
      )
      return
    }

    // 非虚拟化小文件：若 Worker 尚未就绪也设 10s 超时兜底，防止 Worker 卡死时一直空白。
    poolTimer = setTimeout(() => {
      poolTimer = undefined
      if (disposed || attempt !== renderAttempt) return
      if (!getDiffHost()?.shadowRoot?.querySelector('[data-line]')) {
        timedOutPool = pool
        drawNow(fileDiff, undefined, attempt)
      }
    }, POOL_INIT_TIMEOUT_MS)

    drawNow(fileDiff, pool, attempt)
    return
  }

  // Worker 不可用或已超时，降级到主线程高亮。
  drawNow(fileDiff, undefined, attempt)
}

function handleForceRender(): void {
  localForced.value = true
  emit('force')
}

onMounted(() => {
  stopThemeObserver = observeThemeScheme((nextScheme) => {
    scheme.value = nextScheme
    pierreInstance?.setThemeType(nextScheme)
    applyHostThemeScheme(getDiffHost(), nextScheme)
  })
  scheduleRender()
})

watch(
  [
    resolvedMeta,
    effectiveDiffStyle,
    effectiveExpandUnchanged,
    isTooLarge,
    () => props.disableLineNumbers,
    () => props.overflow,
    () => props.mode,
  ],
  async () => {
    await nextTick()
    scheduleRender()
  },
)

onBeforeUnmount(() => {
  disposed = true
  stopThemeObserver?.()
  stopThemeObserver = undefined
  // 严格按序销毁：先销毁 Pierre 实例再释放共享 Virtualizer。
  cleanupPierre()
  releaseVirtualizer()
})
</script>

<template>
  <div
    class="diff-viewer"
    :class="[`is-${props.mode}`, { 'has-max-height': Boolean(props.maxHeight) }]"
    :style="props.maxHeight ? { maxHeight: props.maxHeight } : undefined"
  >
    <div v-if="isTooLarge" class="diff-gate">
      <MsIcon name="warning" size="sm" color="var(--amber)" />
      <div class="diff-gate-body">
        <div class="diff-gate-title">
          {{ isZh ? 'Diff 过大，默认跳过渲染以防止页面卡顿' : 'Diff is too large to render automatically' }}
        </div>
        <div class="diff-gate-meta">
          {{
            isZh
              ? `共 ${changedLines.toLocaleString()} 行变更（超过 ${props.maxChangedLines.toLocaleString()} 行阈值）`
              : `${changedLines.toLocaleString()} changed lines (exceeds ${props.maxChangedLines.toLocaleString()} line limit)`
          }}
        </div>
      </div>
      <button type="button" class="diff-gate-btn" @click="handleForceRender">
        {{ isZh ? '点击强制渲染' : 'Render anyway' }}
      </button>
    </div>

    <div v-else-if="!hasRenderableDiff" class="diff-empty">
      <MsIcon name="description" size="sm" />
      <span>{{ isZh ? '无文本差异可展示（空变更或二进制文件）' : 'No textual diff to display' }}</span>
    </div>

    <div
      v-else
      ref="containerRef"
      class="diff-viewer-host"
      dir="ltr"
      :style="PIERRE_STYLE_VARIABLES"
    />
  </div>
</template>

<style scoped>
.diff-viewer {
  position: relative;
  width: 100%;
  min-width: 0;
  background: var(--bg-in);
  color: var(--t1);
}

.diff-viewer.is-compact {
  border-radius: var(--r-sm);
  border: 1px solid color-mix(in srgb, var(--bd) 70%, transparent);
  overflow: hidden;
}

.diff-viewer.has-max-height {
  overflow-y: auto;
}

.diff-viewer-host {
  width: 100%;
  min-width: 0;
  user-select: text;
}

.diff-gate {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  padding: var(--sp-3) var(--sp-4);
  background: color-mix(in srgb, var(--bg2) 70%, var(--bg-in));
  border-radius: var(--r-sm);
  flex-wrap: wrap;
}

.diff-gate-body {
  flex: 1;
  min-width: 180px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.diff-gate-title {
  font-size: var(--text-sm);
  font-weight: 500;
  color: var(--t1);
}

.diff-gate-meta {
  font-size: var(--text-xs);
  color: var(--t2);
}

.diff-gate-btn {
  padding: 5px 12px;
  border-radius: var(--r-sm);
  border: 1px solid var(--bd);
  background: var(--bg3);
  color: var(--t1);
  font-size: var(--text-xs);
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.14s ease, border-color 0.14s ease;
}

.diff-gate-btn:hover {
  background: var(--bg4);
  border-color: var(--ac);
}

.diff-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--sp-2);
  padding: var(--sp-5) var(--sp-4);
  color: var(--t3);
  font-size: var(--text-xs);
}
</style>
