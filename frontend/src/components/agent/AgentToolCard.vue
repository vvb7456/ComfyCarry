<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import MsIcon from '@/components/ui/MsIcon.vue'
import DiffChangesBadge from '@/components/agent/diff/DiffChangesBadge.vue'
import DiffViewer from '@/components/agent/diff/DiffViewer.vue'
import { splitFilePath } from '@/components/agent/diff/diffUtils'
import { useDisclosure } from '@/composables/agent/useDisclosure'
import {
  extractToolFilePath,
  extractToolIntent,
  extractToolSubtitle,
  formatAsyncFinishLabel,
  formatToolActionPhrase,
  formatToolResultBadge,
  getToolMeta,
} from '@/composables/agent/useToolRegistry'
import type { IconName } from '@/config/icon-codepoints'
import { useCopyFeedback } from '@/composables/useCopyFeedback'
import { useFileViewerStore } from '@/stores/fileViewer'
import type { AgentPendingConfirm, AgentToolCall } from '@/types/agent'
import { extractImagesFromResult, resolveImageSrc } from './agentImageUtils'

defineOptions({ name: 'AgentToolCard' })

const LONG_SUBTITLE_THRESHOLD = 56

const props = withDefaults(defineProps<{
  toolCall: AgentToolCall
  pendingConfirm?: AgentPendingConfirm
  open?: boolean
}>(), {
  open: undefined,
})

const emit = defineEmits<{
  'update:open': [open: boolean]
  previewImage: [images: string[], index: number]
  imageLoad: []
}>()

const { t, locale } = useI18n({ useScope: 'global' })
const fileViewerStore = useFileViewerStore()

const { copiedKey: copiedBlock, copy: copyBlockWithFeedback } = useCopyFeedback<'error' | 'output'>()
const outputScrollRef = ref<HTMLElement | null>(null)
let outputPinned = true

const effectiveStatus = computed(() =>
  props.pendingConfirm ? 'pending_confirm' : props.toolCall.status,
)

const isError = computed(() => effectiveStatus.value === 'error')
const isRunning = computed(() => effectiveStatus.value === 'running')

const toolMeta = computed(() =>
  getToolMeta(props.toolCall.name, props.pendingConfirm?.args ?? props.toolCall.args),
)

const fileDiff = computed(() => props.toolCall.file_diff)
const filePath = computed(() => extractToolFilePath(props.toolCall))
const isFileTool = computed(() =>
  Boolean(filePath.value && (toolMeta.value.isFileEdit || toolMeta.value.isFileRead || fileDiff.value)),
)

const isZh = computed(() => String(locale.value || '').toLowerCase().startsWith('zh'))

const hasExplicitIntent = computed(() =>
  Boolean(extractToolIntent(props.pendingConfirm?.args ?? props.toolCall.args)),
)

const displayLabel = computed(() => {
  if (props.toolCall.is_async_finish && props.toolCall.label) {
    return formatAsyncFinishLabel(props.toolCall.label, effectiveStatus.value, isZh.value)
  }
  return formatToolActionPhrase(
    props.toolCall.name,
    props.pendingConfirm?.args ?? props.toolCall.args,
    {
      running: isRunning.value,
      isZh: isZh.value,
      fallbackLabel: props.pendingConfirm?.label || props.toolCall.label,
    },
  )
})

const resultBadgeText = computed(() => {
  if (isError.value || effectiveStatus.value === 'denied') return ''
  return formatToolResultBadge(props.toolCall.result_summary, isZh.value)
})

const labelTitle = computed(() => {
  const lbl = displayLabel.value
  return lbl !== props.toolCall.name ? `${lbl} (${props.toolCall.name})` : lbl
})

const fullSubtitle = computed(() => {
  if (filePath.value) return filePath.value
  if (hasExplicitIntent.value) return ''
  return extractToolSubtitle(
    props.toolCall,
    props.pendingConfirm?.args ?? props.toolCall.args,
    240,
  )
})

const headerSubtitle = computed(() => {
  if (filePath.value) {
    const { dir, name } = splitFilePath(filePath.value)
    return dir ? `${dir}${name}` : name
  }
  if (hasExplicitIntent.value) return ''
  return extractToolSubtitle(
    props.toolCall,
    props.pendingConfirm?.args ?? props.toolCall.args,
    88,
  )
})

const hasLongSubtitle = computed(() =>
  !fileDiff.value && fullSubtitle.value.length > LONG_SUBTITLE_THRESHOLD,
)

const durationText = computed(() => {
  const ms = props.toolCall.duration_ms
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return ''
  if (ms < 1000) return `${Math.round(ms)}ms`
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`
})

const stepIcon = computed<{ name: IconName; cls: string; spin?: boolean; title: string } | null>(() => {
  switch (effectiveStatus.value) {
    case 'running':
      return {
        name: 'progress_activity',
        cls: 'is-running',
        spin: true,
        title: t('agent.tool.status_running'),
      }
    case 'pending_confirm':
      return {
        name: 'shield',
        cls: 'is-pending',
        title: t('agent.tool.status_pending'),
      }
    case 'error':
      return {
        name: 'error_outline',
        cls: 'is-error',
        title: t('agent.tool.status_error'),
      }
    case 'denied':
      return {
        name: 'cancel',
        cls: 'is-denied',
        title: t('agent.tool.status_denied'),
      }
    default:
      return null
  }
})

const effectiveArgs = computed<Record<string, unknown> | undefined>(() =>
  props.pendingConfirm?.args ?? props.toolCall.args,
)

const semanticArgs = computed<{ command: string; extra: string }>(() => {
  const args = effectiveArgs.value
  if (!args || typeof args !== 'object') return { command: '', extra: '' }
  const keys = Object.keys(args).filter(k => args[k] !== undefined && args[k] !== null && args[k] !== '')
  if (!keys.length) return { command: '', extra: '' }

  const cmdVal = typeof args.command === 'string'
    ? args.command.trim()
    : (typeof args.cmd === 'string' ? args.cmd.trim() : '')

  const restEntries = keys
    .filter(k => k !== 'intent' && !(cmdVal && (k === 'command' || k === 'cmd')))
    .map(k => [k, args[k]] as const)

  if (!restEntries.length) {
    return { command: cmdVal, extra: '' }
  }

  const allPrimitive = restEntries.every(([, v]) =>
    typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean',
  )
  if (allPrimitive && restEntries.length <= 6) {
    const lines = restEntries.map(([k, v]) => {
      const raw = String(v)
      const val = raw.length > 600 ? `${raw.slice(0, 600)}…` : raw
      return `${k}: ${val}`
    })
    return { command: cmdVal, extra: lines.join('\n') }
  }

  try {
    const restObj = Object.fromEntries(restEntries)
    const json = JSON.stringify(restObj, null, 2)
    return {
      command: cmdVal,
      extra: json.length > 3000 ? `${json.slice(0, 3000)}\n…` : json,
    }
  } catch {
    return { command: cmdVal, extra: String(args) }
  }
})

const rawOutputText = computed(() => {
  if (props.toolCall.status === 'running' && props.toolCall.partial_output) {
    return props.toolCall.partial_output
  }
  const res = props.toolCall.result
  if (res === undefined || res === null) return props.toolCall.partial_output || ''
  if (typeof res === 'string') return res
  try {
    return JSON.stringify(res, null, 2)
  } catch {
    return String(res)
  }
})

const formattedOutput = computed(() => {
  const raw = rawOutputText.value
  if (!raw) return ''
  if (props.toolCall.status === 'running' && props.toolCall.partial_output) {
    return raw.length > 6000 ? `…\n${raw.slice(-6000)}` : raw
  }
  return raw.length > 6000 ? `${raw.slice(0, 6000)}\n…` : raw
})

const toolImages = computed<string[]>(() => {
  const out: string[] = []
  const seen = new Set<string>()
  const add = (src: string) => {
    if (src && !seen.has(src)) {
      seen.add(src)
      out.push(src)
    }
  }
  if (props.toolCall.images?.length) {
    for (const img of props.toolCall.images) add(resolveImageSrc(img))
  }
  for (const url of extractImagesFromResult(props.toolCall.result)) {
    add(url)
  }
  return out
})

const hasDetails = computed(() =>
  Boolean(
    fileDiff.value
    || semanticArgs.value.command
    || semanticArgs.value.extra
    || formattedOutput.value
    || props.toolCall.error
    || hasLongSubtitle.value,
  ),
)

const disclosure = useDisclosure({
  open: () => props.open,
  defaultOpen: () => false,
  defer: true,
  queue: 'deferred',
  locked: () => !hasDetails.value,
  pending: () => isRunning.value && !hasDetails.value,
  allowOpenWhilePending: true,
  onOpenChange: (next) => emit('update:open', next),
})

function onOutputScroll() {
  const el = outputScrollRef.value
  if (!el) return
  outputPinned = el.scrollHeight - el.clientHeight - el.scrollTop <= 24
}

watch(
  [() => props.toolCall.partial_output, () => disclosure.open.value, () => disclosure.mounted.value],
  ([, isOpen, isMounted]) => {
    if (!isOpen || !isMounted || !isRunning.value) return
    if (!outputPinned) return
    void nextTick(() => {
      const el = outputScrollRef.value
      if (el) el.scrollTop = el.scrollHeight
    })
  },
)

watch(isRunning, (running) => {
  if (running) outputPinned = true
})

const showHeaderSubtitle = computed(() => {
  if (!headerSubtitle.value) return false
  // Move long non-file subtitles into expanded body so truncated text is never lost.
  if (disclosure.open.value && hasLongSubtitle.value && !isFileTool.value) return false
  return true
})

const imageGridClass = computed(() => {
  const n = toolImages.value.length
  if (n <= 1) return 'is-single'
  if (n === 2) return 'is-two'
  return 'is-grid'
})

function openInViewer() {
  if (!filePath.value) return
  void fileViewerStore.openFileLink(filePath.value)
}

function openInReview() {
  if (!fileDiff.value) return
  fileViewerStore.openReview([fileDiff.value], fileDiff.value.path)
}

async function copyOutput(kind: 'error' | 'output') {
  const text = kind === 'error'
    ? (props.toolCall.error || '')
    : (rawOutputText.value || semanticArgs.value.command)
  await copyBlockWithFeedback(kind, text)
}
</script>

<template>
  <div
    class="tool-step"
    :class="[
      `tool-step--${effectiveStatus}`,
      { 'is-expanded': disclosure.open.value, 'has-actions': isFileTool || Boolean(fileDiff) },
    ]"
  >
    <div class="tool-step-header">
      <component
        :is="hasDetails ? 'button' : 'div'"
        :type="hasDetails ? 'button' : undefined"
        class="tool-step-row"
        :class="{ 'is-clickable': hasDetails }"
        :aria-expanded="hasDetails ? disclosure.open.value : undefined"
        @click="hasDetails && disclosure.toggle()"
      >
        <span
          v-if="stepIcon"
          class="tool-step-icon"
          :class="stepIcon.cls"
          :title="stepIcon.title"
        >
          <MsIcon :name="stepIcon.name" size="xxs" :class="{ 'is-spin': stepIcon.spin }" />
        </span>

        <span class="tool-step-label" :title="labelTitle">
          {{ displayLabel }}
        </span>

        <span
          v-if="showHeaderSubtitle"
          class="tool-step-summary"
          :class="{ 'is-file-link': isFileTool }"
          :title="fullSubtitle"
          @click="isFileTool ? ($event.stopPropagation(), openInViewer()) : undefined"
        >
          {{ headerSubtitle }}
        </span>

        <DiffChangesBadge
          v-if="fileDiff"
          :additions="fileDiff.additions"
          :deletions="fileDiff.deletions"
          :status="fileDiff.status"
          compact
        />

        <span v-if="isError" class="tool-error-badge">
          {{ t('agent.tool.status_error') }}
        </span>

        <span v-if="resultBadgeText" class="tool-step-result-meta">
          {{ resultBadgeText }}
        </span>

        <span v-if="durationText" class="tool-step-duration">
          {{ durationText }}
        </span>

        <MsIcon
          v-if="hasDetails"
          name="chevron_right"
          size="xxs"
          class="tool-step-chevron"
          :class="{ 'is-open': disclosure.open.value, 'is-always-visible': isError }"
        />
      </component>

      <!-- Sibling quick actions placed outside the trigger button to forbid nested buttons. -->
      <div v-if="isFileTool || fileDiff" class="tool-step-actions">
        <button
          v-if="isFileTool"
          type="button"
          class="tool-action-btn"
          :title="t('agent.viewer.open_in_viewer')"
          :aria-label="t('agent.viewer.open_in_viewer')"
          @click="openInViewer"
        >
          <MsIcon name="open_in_new" size="xxs" />
        </button>

        <button
          v-if="fileDiff"
          type="button"
          class="tool-action-btn tool-action-btn--review"
          :title="t('agent.diff.view_changes')"
          @click="openInReview"
        >
          <span>{{ t('agent.diff.review_btn') }}</span>
        </button>
      </div>
    </div>

    <!-- Deferred mount body: zero CSS height collapse animation. -->
    <div v-if="disclosure.open.value && disclosure.mounted.value && hasDetails" class="tool-detail-wrap">
      <div v-if="fileDiff" class="tool-diff-inline">
        <DiffViewer
          :diff="fileDiff"
          mode="compact"
          :context-lines="1"
          max-height="260px"
        />
      </div>

      <div
        v-if="!fileDiff || toolCall.error"
        class="tool-detail-panel"
      >
        <div v-if="hasLongSubtitle && !semanticArgs.command" class="tool-detail-block">
          <div class="tool-detail-label">{{ displayLabel }}</div>
          <pre class="tool-detail-code"><code>{{ fullSubtitle }}</code></pre>
        </div>

        <div v-if="semanticArgs.command" class="tool-detail-block">
          <div class="tool-detail-label">{{ t('agent.tool.command') }}</div>
          <pre class="tool-detail-code"><code>$ {{ semanticArgs.command }}</code></pre>
        </div>

        <div v-if="semanticArgs.extra && !fileDiff" class="tool-detail-block">
          <div class="tool-detail-label">{{ t('agent.tool.args') }}</div>
          <pre class="tool-detail-code"><code>{{ semanticArgs.extra }}</code></pre>
        </div>

        <div v-if="toolCall.error" class="tool-detail-block tool-detail-block--error">
          <div class="tool-detail-label">{{ t('agent.tool.error') }}</div>
          <div class="tool-output-grid">
            <pre class="tool-detail-code tool-output-scroll" data-scrollable><code>{{ toolCall.error }}</code></pre>
            <button
              type="button"
              class="tool-copy-sticky"
              :class="{ 'is-positive': copiedBlock === 'error' }"
              :title="copiedBlock === 'error' ? t('agent.message.copied') : t('agent.message.copy_code')"
              @click="copyOutput('error')"
            >
              <MsIcon :name="copiedBlock === 'error' ? 'check' : 'content_copy'" size="xxs" />
            </button>
          </div>
        </div>

        <div v-if="formattedOutput && !fileDiff" class="tool-detail-block">
          <div class="tool-detail-label">{{ t('agent.tool.output') }}</div>
          <div class="tool-output-grid">
            <pre
              ref="outputScrollRef"
              class="tool-detail-code tool-output-scroll"
              data-scrollable
              @scroll.passive="onOutputScroll"
            ><code>{{ formattedOutput }}</code></pre>
            <button
              type="button"
              class="tool-copy-sticky"
              :class="{ 'is-positive': copiedBlock === 'output' }"
              :title="copiedBlock === 'output' ? t('agent.message.copied') : t('agent.message.copy_code')"
              @click="copyOutput('output')"
            >
              <MsIcon :name="copiedBlock === 'output' ? 'check' : 'content_copy'" size="xxs" />
            </button>
          </div>
        </div>
      </div>
    </div>

    <div v-if="toolImages.length" class="tool-images" :class="imageGridClass">
      <button
        v-for="(src, idx) in toolImages"
        :key="`${src.slice(0, 48)}-${idx}`"
        type="button"
        class="tool-thumb-btn"
        :title="t('agent.message.view_image')"
        @click="emit('previewImage', toolImages, idx)"
      >
        <img :src="src" alt="" loading="lazy" @load="emit('imageLoad')" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.tool-step {
  --tool-muted: var(--read-muted);
  --tool-hover: var(--read-hover);
  --tool-hairline: color-mix(in srgb, var(--read-bd) 75%, transparent);
  --tool-accent: var(--read-link);
  display: flex;
  flex-direction: column;
  min-width: 0;
}

:global([data-theme="light"]) .tool-step {
  --tool-accent: var(--ac);
}

.tool-step-header {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  max-width: 100%;
}

.tool-step-row {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 100%;
  min-height: 28px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 6px;
  margin-block: -5px;
  margin-left: -6px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--tool-muted);
  font: inherit;
  font-size: 13px;
  line-height: 18px;
  letter-spacing: -0.01em;
  text-align: left;
  cursor: default;
  transition: color 0.14s ease;
}

.tool-step-row.is-clickable {
  cursor: pointer;
}

.tool-step-row.is-clickable:hover {
  color: var(--t1);
}

.tool-step-row.is-clickable:focus-visible {
  outline: 2px solid var(--ac);
  outline-offset: -1px;
}

.tool-step-icon {
  flex-shrink: 0;
  width: 14px;
  height: 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--tool-muted);
}

.tool-step-icon :deep(.ms) {
  font-size: 14px;
  vertical-align: 0;
  font-variation-settings: 'FILL' 0, 'wght' 350, 'GRAD' 0, 'opsz' 16;
}

.tool-step-icon.is-running {
  color: var(--tool-accent);
}

.tool-step-icon.is-pending {
  color: var(--amber);
}

.tool-step-icon.is-error {
  color: var(--red);
}

.tool-step-icon.is-denied {
  color: var(--tool-muted);
}

.tool-step-label {
  flex-shrink: 0;
  font-weight: 450;
  color: var(--tool-muted);
  white-space: nowrap;
  transition: color 0.14s ease;
}

.tool-step--running .tool-step-label {
  color: var(--t2);
}

.tool-step--error .tool-step-label {
  color: var(--tool-muted);
}

.tool-step-row.is-clickable:hover .tool-step-label {
  color: var(--t2);
}

.tool-step-summary {
  flex: 0 1 auto;
  min-width: 0;
  color: var(--t1);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tool-step-summary.is-file-link {
  color: var(--msg-link, var(--tool-accent));
  cursor: pointer;
}

.tool-step-summary.is-file-link:hover {
  text-decoration: underline;
  text-underline-offset: 2px;
}

.tool-error-badge {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--red) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--red) 38%, transparent);
  color: var(--red);
  font-size: var(--text-xxs);
  font-weight: 600;
  line-height: 1.3;
  white-space: nowrap;
}

.tool-step-result-meta {
  flex-shrink: 0;
  font-size: var(--text-xxs);
  color: var(--tool-muted);
  white-space: nowrap;
}

.tool-step-duration {
  flex-shrink: 0;
  font-family: var(--font-tabular);
  font-variant-numeric: tabular-nums;
  font-size: var(--text-xxs);
  color: var(--tool-muted);
}

.tool-step-chevron {
  flex-shrink: 0;
  color: var(--tool-muted);
  opacity: 0.75;
  transform: rotate(0deg);
  transition: transform 0.16s ease, opacity 0.14s ease, color 0.14s ease;
}

.tool-step-header:hover .tool-step-chevron,
.tool-step-row:focus-visible .tool-step-chevron,
.tool-step-chevron.is-open,
.tool-step-chevron.is-always-visible {
  opacity: 1;
}

.tool-step-header:hover .tool-step-chevron {
  color: var(--t2);
}

.tool-step-chevron.is-open {
  transform: rotate(90deg);
}

.tool-step-actions {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  opacity: 0;
  transition: opacity 0.14s ease;
}

.tool-step-header:hover .tool-step-actions,
.tool-step-header:focus-within .tool-step-actions,
.tool-step.is-expanded .tool-step-actions {
  opacity: 1;
}

@media (hover: none) {
  .tool-step-actions {
    opacity: 1;
  }
}

.tool-action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  height: 22px;
  min-width: 22px;
  padding: 0 4px;
  border: 1px solid transparent;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--tool-muted);
  font: inherit;
  font-size: var(--text-xxs);
  font-weight: 500;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease;
}

.tool-action-btn:hover {
  background: var(--tool-hover);
  color: var(--t1);
  border-color: var(--tool-hairline);
}

.tool-action-btn--review {
  padding: 0 7px;
  color: var(--msg-link, var(--tool-accent));
}

.tool-detail-wrap {
  margin: 4px 0 6px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.tool-diff-inline {
  border-radius: var(--r-sm);
  border: 1px solid var(--tool-hairline);
  overflow: hidden;
  min-width: 0;
}

.tool-detail-panel {
  border-radius: var(--r-sm);
  border: 1px solid var(--tool-hairline);
  background: var(--read-code-bg);
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.tool-detail-block {
  padding: 7px 10px;
  min-width: 0;
}

.tool-detail-block + .tool-detail-block {
  border-top: 1px solid var(--tool-hairline);
}

.tool-detail-label {
  font-size: var(--text-xxs);
  font-weight: 600;
  color: var(--tool-muted);
  margin-bottom: 3px;
}

.tool-detail-block--error .tool-detail-label,
.tool-detail-block--error .tool-detail-code {
  color: var(--red);
}

.tool-output-grid {
  display: grid;
  min-width: 0;
}

.tool-output-grid > .tool-output-scroll {
  grid-area: 1 / 1;
  max-height: 240px;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-right: 30px;
}

.tool-output-grid > .tool-copy-sticky {
  grid-area: 1 / 1;
  justify-self: end;
  align-self: start;
  position: sticky;
  top: 4px;
  z-index: var(--z-local, 1);
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--tool-hairline);
  border-radius: var(--r-sm);
  background: color-mix(in srgb, var(--bg2) 86%, transparent);
  color: var(--tool-muted);
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.14s ease, color 0.14s ease, border-color 0.14s ease;
}

.tool-output-grid:hover > .tool-copy-sticky,
.tool-output-grid:focus-within > .tool-copy-sticky,
.tool-copy-sticky.is-positive {
  opacity: 1;
}

.tool-copy-sticky:hover {
  color: var(--t1);
  border-color: color-mix(in srgb, var(--ac) 45%, var(--bd));
}

.tool-copy-sticky.is-positive {
  color: var(--msg-positive, var(--green));
}

.tool-detail-code {
  margin: 0;
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  line-height: 1.48;
  color: var(--t2);
  white-space: pre-wrap;
  word-break: break-word;
}

.tool-images {
  margin: 6px 0 4px;
  display: grid;
  gap: 6px;
}

.tool-images.is-single {
  grid-template-columns: minmax(0, 220px);
}

.tool-images.is-two {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  max-width: 260px;
}

.tool-images.is-grid {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  max-width: 300px;
}

.tool-thumb-btn {
  padding: 0;
  border: 1px solid var(--tool-hairline);
  border-radius: var(--r-md);
  background: var(--bg-in);
  overflow: hidden;
  cursor: zoom-in;
  display: block;
  transition: border-color 0.15s ease;
}

.tool-thumb-btn:hover {
  border-color: color-mix(in srgb, var(--ac) 60%, var(--bd));
}

.tool-images.is-single .tool-thumb-btn img {
  display: block;
  width: 100%;
  max-height: 200px;
  object-fit: cover;
}

.tool-images.is-two .tool-thumb-btn,
.tool-images.is-grid .tool-thumb-btn {
  aspect-ratio: 1;
}

.tool-images.is-two .tool-thumb-btn img,
.tool-images.is-grid .tool-thumb-btn img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.is-spin {
  animation: spin 1s linear infinite;
}

@media (prefers-reduced-motion: reduce) {
  .is-spin {
    animation: none;
  }
  .tool-step-chevron,
  .tool-step-row,
  .tool-step-actions,
  .tool-copy-sticky {
    transition: none;
  }
}
</style>
