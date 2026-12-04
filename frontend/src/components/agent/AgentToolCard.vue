<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import MsIcon from '@/components/ui/MsIcon.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import type { IconName } from '@/config/icon-codepoints'
import type { AgentPendingConfirm, AgentToolCall } from '@/types/agent'
import { useToast } from '@/composables/useToast'
import { useAgentStore } from '@/stores/agent'
import { extractImagesFromResult, resolveImageSrc } from './agentImageUtils'

defineOptions({ name: 'AgentToolCard' })

const props = defineProps<{
  toolCall: AgentToolCall
  pendingConfirm?: AgentPendingConfirm
}>()

const emit = defineEmits<{
  previewImage: [images: string[], index: number]
  imageLoad: []
}>()

const { t } = useI18n({ useScope: 'global' })
const { toast } = useToast()
const agentStore = useAgentStore()

const expanded = ref(false)

const showConfirmPanel = computed(() =>
  Boolean(props.pendingConfirm) || props.toolCall.status === 'pending_confirm',
)

const confirmCallId = computed(() => props.pendingConfirm?.call_id || props.toolCall.call_id)
const confirmSubmitting = computed(() => Boolean(props.pendingConfirm?.submitting))

const stepIcon = computed<{ name: IconName; cls: string; spin?: boolean; title: string } | null>(() => {
  switch (props.toolCall.status) {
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

const displayLabel = computed(() =>
  props.pendingConfirm?.label || props.toolCall.label || props.toolCall.name,
)

const labelTitle = computed(() => {
  const lbl = displayLabel.value
  return lbl !== props.toolCall.name ? `${lbl} (${props.toolCall.name})` : lbl
})

const durationText = computed(() => {
  const ms = props.toolCall.duration_ms
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return ''
  if (ms < 1000) return `${Math.round(ms)}ms`
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`
})

const effectiveArgs = computed<Record<string, unknown> | undefined>(() =>
  props.pendingConfirm?.args ?? props.toolCall.args,
)

const argsSummary = computed(() => {
  const args = effectiveArgs.value
  if (!args || typeof args !== 'object') return ''
  const preferredKeys = [
    'command', 'cmd', 'path', 'file_path', 'route', 'query',
    'prompt', 'url', 'model', 'service', 'name',
  ]
  for (const key of preferredKeys) {
    const v = args[key]
    if (typeof v === 'string' && v.trim()) {
      const compact = v.replace(/\s+/g, ' ').trim()
      return compact.length > 84 ? `${compact.slice(0, 84)}…` : compact
    }
  }
  const entries = Object.entries(args).filter(([, v]) => v !== undefined && v !== null && v !== '')
  if (!entries.length) return ''
  const parts = entries.slice(0, 2).map(([k, v]) => {
    const str = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : JSON.stringify(v)
    const short = str.length > 32 ? `${str.slice(0, 32)}…` : str
    return `${k}=${short}`
  })
  return parts.join(' · ')
})

/** 语义化展示命令/关键参数，避免裸倾倒大段 JSON */
const semanticArgs = computed<{ command: string; extra: string }>(() => {
  const args = effectiveArgs.value
  if (!args || typeof args !== 'object') return { command: '', extra: '' }
  const keys = Object.keys(args).filter(k => args[k] !== undefined && args[k] !== null && args[k] !== '')
  if (!keys.length) return { command: '', extra: '' }

  const cmdVal = typeof args.command === 'string'
    ? args.command.trim()
    : (typeof args.cmd === 'string' ? args.cmd.trim() : '')

  const restEntries = keys
    .filter(k => !(cmdVal && (k === 'command' || k === 'cmd')))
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

const confirmPreview = computed(() => {
  const { command, extra } = semanticArgs.value
  if (command && extra) return `$ ${command}\n\n${extra}`
  if (command) return `$ ${command}`
  return extra
})

const formattedOutput = computed(() => {
  if (props.toolCall.status === 'running' && props.toolCall.partial_output) {
    const partial = props.toolCall.partial_output
    return partial.length > 4000 ? `…\n${partial.slice(-4000)}` : partial
  }
  const res = props.toolCall.result
  if (res === undefined || res === null) return props.toolCall.partial_output || ''
  if (typeof res === 'string') {
    return res.length > 4000 ? `${res.slice(0, 4000)}\n…` : res
  }
  try {
    const str = JSON.stringify(res, null, 2)
    return str.length > 4000 ? `${str.slice(0, 4000)}\n…` : str
  } catch {
    return String(res)
  }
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
  Boolean(semanticArgs.value.command || semanticArgs.value.extra || formattedOutput.value || props.toolCall.error),
)

const imageGridClass = computed(() => {
  const n = toolImages.value.length
  if (n <= 1) return 'is-single'
  if (n === 2) return 'is-two'
  return 'is-grid'
})

async function onConfirm(decision: 'allow' | 'deny') {
  if (confirmSubmitting.value) return
  const ok = await agentStore.submitConfirmation(confirmCallId.value, decision)
  if (!ok) {
    toast(agentStore.lastError || t('agent.service.msg.action_failed'), 'error')
  }
}
</script>

<template>
  <!-- 高优先级交互式审批卡（仅待确认态突出呈现，审批后立即收敛为普通单行步骤） -->
  <div
    v-if="showConfirmPanel"
    class="tool-confirm-card"
    role="alert"
  >
    <div class="tool-confirm-header">
      <MsIcon name="shield" size="xs" class="tool-confirm-icon" />
      <div class="tool-confirm-titles">
        <div class="tool-confirm-name" :title="labelTitle">{{ displayLabel }}</div>
        <div class="tool-confirm-hint">
          {{ pendingConfirm?.summary || t('agent.tool.confirm_hint') }}
        </div>
      </div>
    </div>

    <pre v-if="confirmPreview" class="tool-confirm-preview"><code>{{ confirmPreview }}</code></pre>

    <div class="tool-confirm-actions">
      <BaseButton
        size="sm"
        variant="default"
        class="tool-confirm-deny"
        :disabled="confirmSubmitting"
        @click="onConfirm('deny')"
      >
        {{ t('agent.tool.confirm_deny') }}
      </BaseButton>
      <BaseButton
        size="sm"
        variant="primary"
        class="tool-confirm-allow"
        :loading="confirmSubmitting"
        @click="onConfirm('allow')"
      >
        <MsIcon name="check" size="xs" />
        {{ t('agent.tool.confirm_allow') }}
      </BaseButton>
    </div>
  </div>

  <!-- 紧凑单行步骤行（高 26~28px，无外框套娃卡） -->
  <div
    v-else
    class="tool-step"
    :class="[`tool-step--${toolCall.status}`, { 'is-expanded': expanded }]"
  >
    <component
      :is="hasDetails ? 'button' : 'div'"
      :type="hasDetails ? 'button' : undefined"
      class="tool-step-row"
      :class="{ 'is-clickable': hasDetails }"
      :aria-expanded="hasDetails ? expanded : undefined"
      @click="hasDetails && (expanded = !expanded)"
    >
      <span class="tool-step-label" :title="labelTitle">
        {{ displayLabel }}
      </span>

      <span v-if="argsSummary" class="tool-step-summary" :title="argsSummary">
        {{ argsSummary }}
      </span>

      <span v-if="durationText" class="tool-step-duration">
        {{ durationText }}
      </span>

      <span
        v-if="stepIcon"
        class="tool-step-icon"
        :class="stepIcon.cls"
        :title="stepIcon.title"
      >
        <MsIcon :name="stepIcon.name" size="xxs" :class="{ 'is-spin': stepIcon.spin }" />
      </span>

      <MsIcon
        v-if="hasDetails"
        name="chevron_right"
        size="xxs"
        class="tool-step-chevron"
        :class="{ 'is-open': expanded }"
      />
    </component>

    <!-- 行下缩进轻详情面板（单层无套娃边框） -->
    <div v-if="expanded && hasDetails" class="tool-detail-panel">
      <div v-if="semanticArgs.command" class="tool-detail-block">
        <div class="tool-detail-label">{{ t('agent.tool.command') }}</div>
        <pre class="tool-detail-code"><code>$ {{ semanticArgs.command }}</code></pre>
      </div>
      <div v-if="semanticArgs.extra" class="tool-detail-block">
        <div class="tool-detail-label">{{ t('agent.tool.args') }}</div>
        <pre class="tool-detail-code"><code>{{ semanticArgs.extra }}</code></pre>
      </div>
      <div v-if="toolCall.error" class="tool-detail-block tool-detail-block--error">
        <div class="tool-detail-label">{{ t('agent.tool.error') }}</div>
        <pre class="tool-detail-code"><code>{{ toolCall.error }}</code></pre>
      </div>
      <div v-if="formattedOutput" class="tool-detail-block">
        <div class="tool-detail-label">{{ t('agent.tool.output') }}</div>
        <pre class="tool-detail-code"><code>{{ formattedOutput }}</code></pre>
      </div>
    </div>

    <!-- 工具内嵌成品图缩略图网格 -->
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
  --tool-muted: color-mix(in srgb, var(--t2) 60%, var(--t3));
  --tool-hover: color-mix(in srgb, var(--bg4) 55%, transparent);
  --tool-hairline: color-mix(in srgb, var(--bd) 60%, transparent);
  --tool-accent: var(--ac2);
  display: flex;
  flex-direction: column;
  min-width: 0;
}

:global([data-theme="light"]) .tool-step {
  --tool-muted: var(--t3);
  --tool-hover: var(--bg);
  --tool-hairline: color-mix(in srgb, var(--bd) 72%, transparent);
  --tool-accent: var(--ac);
}

.tool-step-row {
  align-self: flex-start;
  width: auto;
  max-width: 100%;
  min-height: 26px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 6px;
  margin: 0 0 0 -6px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--t2);
  font: inherit;
  font-size: var(--text-xs);
  line-height: 1.35;
  text-align: left;
  cursor: default;
  min-width: 0;
  transition: background .14s ease, color .14s ease;
}

.tool-step-row.is-clickable {
  cursor: pointer;
}

.tool-step-row.is-clickable:hover {
  background: var(--tool-hover);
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
  flex: 0 1 auto;
  min-width: 0;
  font-weight: 500;
  color: var(--t2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: color .14s ease;
}

.tool-step-row:has(.tool-step-summary) .tool-step-label {
  flex-shrink: 0;
  max-width: 14rem;
}

.tool-step--running .tool-step-label {
  color: var(--t1);
}

.tool-step--error .tool-step-label {
  color: var(--red);
}

.tool-step-row.is-clickable:hover .tool-step-label {
  color: var(--t1);
}

.tool-step--error .tool-step-row.is-clickable:hover .tool-step-label {
  color: var(--red);
}

.tool-step-summary {
  flex: 0 1 auto;
  min-width: 0;
  color: var(--tool-muted);
  font-family: var(--font-mono);
  font-size: 0.72rem;
  overflow: hidden;
  text-overflow: ellipsis;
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
  transform: rotate(0deg);
  transition: transform .18s ease, color .14s ease;
}

.tool-step-chevron.is-open {
  transform: rotate(90deg);
}

.tool-step-row.is-clickable:hover .tool-step-chevron,
.tool-step-row.is-clickable:focus-visible .tool-step-chevron {
  color: var(--t2);
}

.is-spin {
  animation: spin 1s linear infinite;
}

/* ── 行下缩进轻详情面板（单层无套娃） ────────────────────── */
.tool-detail-panel {
  margin: 4px 0 6px;
  border-radius: var(--r-sm);
  border: 1px solid var(--tool-hairline);
  background: var(--bg-in);
  max-height: 180px;
  overflow: auto;
  display: flex;
  flex-direction: column;
}

.tool-detail-block {
  padding: 7px 10px;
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

.tool-detail-code {
  margin: 0;
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  line-height: 1.48;
  color: var(--t2);
  white-space: pre-wrap;
  word-break: break-word;
}

/* ── 工具内嵌成品图网格 ─────────────────────────────────── */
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
  transition: border-color .15s ease;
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

/* ── 高优先级交互式审批卡 ───────────────────────────────── */
.tool-confirm-card {
  margin: 4px 0;
  padding: 11px 12px;
  border-radius: var(--r-md);
  background: var(--bg3);
  border: 1px solid color-mix(in srgb, var(--amber) 55%, var(--bd));
  border-left: 3px solid var(--amber);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.tool-confirm-header {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}

.tool-confirm-icon {
  flex-shrink: 0;
  color: var(--amber);
  margin-top: 1px;
}

.tool-confirm-titles {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.tool-confirm-name {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--t1);
  line-height: 1.35;
}

.tool-confirm-hint {
  font-size: var(--text-xs);
  color: var(--t2);
  line-height: 1.45;
}

.tool-confirm-preview {
  margin: 0;
  padding: 8px 10px;
  border-radius: var(--r-sm);
  background: var(--bg-in);
  border: 1px solid color-mix(in srgb, var(--bd) 70%, transparent);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  line-height: 1.5;
  color: var(--t1);
  max-height: 120px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
}

.tool-confirm-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

/* 审批主按钮在深浅双主题下保持清晰实底主色 */
.tool-confirm-allow {
  background: var(--ac);
  border-color: var(--ac);
  color: var(--t-inv);
}

.tool-confirm-allow:hover:not(:disabled) {
  background: color-mix(in srgb, var(--ac) 88%, var(--t1));
  border-color: color-mix(in srgb, var(--ac) 88%, var(--t1));
}

.tool-confirm-deny {
  background: transparent;
  border-color: var(--bd);
  color: var(--t2);
}

.tool-confirm-deny:hover:not(:disabled) {
  background: var(--bg4);
  color: var(--t1);
}

:global([data-theme="light"]) .tool-confirm-deny:hover:not(:disabled) {
  background: var(--bg);
}

@media (prefers-reduced-motion: reduce) {
  .is-spin {
    animation: none;
  }
  .tool-step-chevron,
  .tool-step-row {
    transition: none;
  }
}
</style>
