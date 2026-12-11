<script setup lang="ts">
import { computed, nextTick, ref, toRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { autoUpdate, flip, offset, shift, useFloating } from '@floating-ui/vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useEscapeLayer } from '@/composables/useEscapeStack'
import { usePopoverDismiss } from '@/composables/usePopoverDismiss'
import { useAgentStore } from '@/stores/agent'
import type { AgentCatalogModel } from '@/types/agent'
import './composerPopoverTransition.css'

defineOptions({ name: 'AgentContextPopover' })

const props = defineProps<{
  open: boolean
  effectiveModelInfo: AgentCatalogModel | null
  isRunning: boolean
}>()

const emit = defineEmits<{
  toggle: []
  close: []
}>()

const { t } = useI18n({ useScope: 'global' })
const agentStore = useAgentStore()

const CONTEXT_RING_RADIUS = 6
const CONTEXT_RING_CIRCUMFERENCE = 2 * Math.PI * CONTEXT_RING_RADIUS

const isOpen = toRef(props, 'open')
const contextTriggerRef = ref<HTMLButtonElement | null>(null)
const contextMenuRef = ref<HTMLElement | null>(null)

const {
  floatingStyles: contextMenuStyles,
  isPositioned: contextMenuIsPositioned,
  update: updateContextMenuPosition,
} = useFloating(contextTriggerRef, contextMenuRef, {
  open: isOpen,
  placement: 'top-end',
  strategy: 'fixed',
  transform: false,
  middleware: [
    offset(6),
    flip({
      fallbackPlacements: ['bottom-end', 'top-start', 'bottom-start'],
      padding: 8,
    }),
    shift({
      padding: 8,
    }),
  ],
  whileElementsMounted: autoUpdate,
})

const contextMenuCombinedStyle = computed(() => {
  const base = contextMenuStyles.value
  if (props.open && !contextMenuIsPositioned.value) {
    return { ...base, visibility: 'hidden' as const }
  }
  return base
})

let openSeq = 0

watch(isOpen, async (open) => {
  const seq = ++openSeq
  if (!open) return
  await nextTick()
  if (!props.open || seq !== openSeq) return
  void updateContextMenuPosition()
})

usePopoverDismiss({
  enabled: isOpen,
  elements: () => [contextTriggerRef.value, contextMenuRef.value],
  onDismiss: () => emit('close'),
  provideParent: false,
})

useEscapeLayer({
  priority: 'popover',
  enabled: isOpen,
  elements: () => [contextTriggerRef.value, contextMenuRef.value],
  onEscape: () => emit('close'),
})

function formatCompactCount(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (value < 1000) return String(Math.round(value))
  if (value < 1_000_000) {
    const k = value / 1000
    const formatted = k >= 100 ? Math.round(k).toString() : k.toFixed(1).replace(/\.0$/, '')
    return `${formatted}k`
  }
  return `${(value / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}M`
}

function formatCostUsd(cost: number): string {
  if (!Number.isFinite(cost) || cost <= 0) return ''
  if (cost < 0.0001) return '<$0.0001'
  if (cost < 0.01) return `$${cost.toFixed(4)}`
  if (cost < 1) return `$${cost.toFixed(3)}`
  return `$${cost.toFixed(2)}`
}

function formatSpeed(tps: number): string {
  if (!Number.isFinite(tps) || tps <= 0) return ''
  const rounded = tps >= 100 ? Math.round(tps).toString() : tps.toFixed(1).replace(/\.0$/, '')
  return `${rounded} tok/s`
}

function formatLatencyMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return ''
  if (ms < 1000) return `${Math.round(ms)} ms`
  const sec = ms / 1000
  const formatted = sec >= 10 ? sec.toFixed(1).replace(/\.0$/, '') : sec.toFixed(2).replace(/\.?0+$/, '')
  return `${formatted} s`
}

const effectiveContextWindow = computed(() =>
  agentStore.activeContextUsage?.context_window || props.effectiveModelInfo?.context_window || 0,
)

const contextPercent = computed(() => {
  const usage = agentStore.activeContextUsage
  if (usage) {
    if (typeof usage.percent === 'number' && Number.isFinite(usage.percent)) {
      return Math.min(100, Math.max(0, usage.percent))
    }
    if (typeof usage.tokens === 'number' && Number.isFinite(usage.tokens) && effectiveContextWindow.value > 0) {
      return Math.min(100, Math.max(0, (usage.tokens / effectiveContextWindow.value) * 100))
    }
  }
  return 0
})

const contextPercentLabel = computed(() => {
  const usage = agentStore.activeContextUsage
  if (usage && usage.percent === null && usage.tokens === null) {
    return '—'
  }
  const pct = contextPercent.value
  const rounded = pct > 0 && pct < 1 ? 1 : Math.round(pct)
  return `${rounded}%`
})

const contextTone = computed<'normal' | 'warn' | 'danger'>(() => {
  if (contextPercent.value > 85) return 'danger'
  if (contextPercent.value >= 65) return 'warn'
  return 'normal'
})

const contextDashOffset = computed(() =>
  CONTEXT_RING_CIRCUMFERENCE * (1 - contextPercent.value / 100),
)

const contextTokenSummary = computed(() => {
  const usage = agentStore.activeContextUsage
  const win = effectiveContextWindow.value
  const usedText = usage
    ? (typeof usage.tokens === 'number' ? formatCompactCount(usage.tokens) : '—')
    : '0'
  if (win > 0) {
    return `${usedText} / ${formatCompactCount(win)}`
  }
  return usedText
})

const contextIoSummary = computed(() => {
  const stats = agentStore.activeContextUsage?.stats
  if (!stats) return ''
  if (stats.input_tokens === undefined && stats.output_tokens === undefined) return ''
  const totalInput =
    (stats.input_tokens ?? 0)
    + (stats.cache_read_tokens ?? 0)
    + (stats.cache_write_tokens ?? 0)
  return `${formatCompactCount(totalInput)} / ${formatCompactCount(stats.output_tokens ?? 0)}`
})

const contextCacheHitText = computed(() => {
  const stats = agentStore.activeContextUsage?.stats
  if (!stats) return ''
  const cacheRead = stats.cache_read_tokens ?? 0
  const totalInput =
    (stats.input_tokens ?? 0)
    + cacheRead
    + (stats.cache_write_tokens ?? 0)
  if (totalInput <= 0) return ''
  if (cacheRead <= 0) return '0%'
  const pct = Math.min(100, (cacheRead / totalInput) * 100)
  const pctText = pct >= 10
    ? `${Math.round(pct)}%`
    : `${pct.toFixed(1).replace(/\.0$/, '')}%`
  return `${pctText} (${formatCompactCount(cacheRead)})`
})

const contextSpeedText = computed(() => {
  const tps = agentStore.activeContextUsage?.stats?.tokens_per_second
  return typeof tps === 'number' ? formatSpeed(tps) : ''
})

const contextTtftText = computed(() => {
  const ttft = agentStore.activeContextUsage?.stats?.ttft_ms
  return typeof ttft === 'number' ? formatLatencyMs(ttft) : ''
})

const contextMessageCount = computed(() =>
  agentStore.activeContextUsage?.stats?.message_count ?? agentStore.messages.length,
)

const contextCostText = computed(() => {
  const cost = agentStore.activeContextUsage?.stats?.total_cost ?? 0
  return cost > 0 ? formatCostUsd(cost) : ''
})

const canCompact = computed(() =>
  Boolean(
    agentStore.activeSessionId
    && agentStore.messages.length > 0
    && !props.isRunning
    && !agentStore.activeSessionCompacting,
  ),
)

async function onCompactContext() {
  if (!canCompact.value) return
  await agentStore.compactSession()
}
</script>

<template>
  <button
    ref="contextTriggerRef"
    type="button"
    class="context-ring-btn"
    :class="[
      `is-${contextTone}`,
      { 'is-open': open, 'is-compacting': agentStore.activeSessionCompacting },
    ]"
    :aria-expanded="open"
    aria-haspopup="dialog"
    :aria-label="t('agent.context.ring_title', { percent: contextPercentLabel })"
    :title="t('agent.context.ring_title', { percent: contextPercentLabel })"
    @pointerdown.prevent
    @click="emit('toggle')"
  >
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      class="context-ring-svg"
      aria-hidden="true"
    >
      <circle
        class="context-ring-track"
        cx="8"
        cy="8"
        :r="CONTEXT_RING_RADIUS"
        stroke-width="2"
        fill="none"
      />
      <circle
        v-if="contextPercent > 0"
        class="context-ring-arc"
        cx="8"
        cy="8"
        :r="CONTEXT_RING_RADIUS"
        stroke-width="2"
        :stroke-dasharray="CONTEXT_RING_CIRCUMFERENCE"
        :stroke-dashoffset="contextDashOffset"
        stroke-linecap="round"
        fill="none"
        transform="rotate(-90 8 8)"
      />
    </svg>
  </button>

  <!-- 上下文占用详情浮层（Teleport to body + @floating-ui/vue） -->
  <Teleport to="body">
    <Transition name="menu-pop">
      <div
        v-if="open"
        ref="contextMenuRef"
        data-agent-takeover-allow
        class="context-popover"
        :style="contextMenuCombinedStyle"
        role="dialog"
        :aria-label="t('agent.context.title')"
      >
        <div class="context-popover-head">
          <span class="context-popover-title">{{ t('agent.context.title') }}</span>
          <span class="context-popover-pct" :class="`is-${contextTone}`">{{ contextPercentLabel }}</span>
        </div>

        <div
          class="context-popover-bar"
          role="progressbar"
          :aria-valuenow="Math.round(contextPercent)"
          aria-valuemin="0"
          aria-valuemax="100"
        >
          <div
            class="context-popover-bar-fill"
            :class="`is-${contextTone}`"
            :style="{ width: `${contextPercent}%` }"
          />
        </div>

        <dl class="context-popover-stats">
          <div class="context-stat-row">
            <dt>{{ t('agent.context.tokens') }}</dt>
            <dd>{{ contextTokenSummary }}</dd>
          </div>
          <div v-if="contextIoSummary" class="context-stat-row">
            <dt>{{ t('agent.context.io') }}</dt>
            <dd>{{ contextIoSummary }}</dd>
          </div>
          <div v-if="contextCacheHitText" class="context-stat-row">
            <dt>{{ t('agent.context.cache_hit') }}</dt>
            <dd>{{ contextCacheHitText }}</dd>
          </div>
          <div v-if="contextSpeedText" class="context-stat-row">
            <dt>{{ t('agent.context.speed') }}</dt>
            <dd>{{ contextSpeedText }}</dd>
          </div>
          <div v-if="contextTtftText" class="context-stat-row">
            <dt>{{ t('agent.context.ttft') }}</dt>
            <dd>{{ contextTtftText }}</dd>
          </div>
          <div class="context-stat-row">
            <dt>{{ t('agent.context.messages') }}</dt>
            <dd>{{ contextMessageCount }}</dd>
          </div>
          <div v-if="contextCostText" class="context-stat-row">
            <dt>{{ t('agent.context.cost') }}</dt>
            <dd>{{ contextCostText }}</dd>
          </div>
        </dl>

        <div class="context-popover-footer">
          <BaseButton
            size="sm"
            variant="default"
            class="context-compact-btn"
            :loading="agentStore.activeSessionCompacting"
            :disabled="!canCompact"
            @click="onCompactContext"
          >
            {{ t('agent.context.compact_btn') }}
          </BaseButton>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.context-ring-btn {
  width: 28px;
  height: 28px;
  padding: 0;
  flex-shrink: 0;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--t2);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background .14s ease, opacity .14s ease;
}

.context-ring-btn:hover,
.context-ring-btn.is-open {
  background: var(--bg4);
}

:global([data-theme="light"]) .context-ring-btn:hover,
:global([data-theme="light"]) .context-ring-btn.is-open {
  background: var(--bg);
}

.context-ring-svg {
  display: block;
}

.context-ring-track {
  stroke: color-mix(in srgb, var(--bd) 80%, transparent);
}

.context-ring-arc {
  stroke: var(--ac);
  transition: stroke-dashoffset .28s ease, stroke .2s ease;
}

.context-ring-btn.is-warn .context-ring-arc {
  stroke: var(--amber);
}

.context-ring-btn.is-danger .context-ring-arc {
  stroke: var(--red);
}

.context-ring-btn.is-compacting .context-ring-svg {
  animation: context-pulse 1.2s ease-in-out infinite;
}

@keyframes context-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.45; }
}

@media (prefers-reduced-motion: reduce) {
  .context-ring-arc {
    transition: none;
  }
  .context-ring-btn.is-compacting .context-ring-svg {
    animation: none;
  }
}
</style>

<style>
.context-popover {
  position: fixed;
  z-index: var(--z-popover);
  display: flex;
  flex-direction: column;
  border-radius: var(--r-lg);
  border: 1px solid var(--bd-surface);
  background: var(--bg3);
  box-shadow: var(--sh-popover);
  color: var(--t1);
  width: min(252px, calc(100vw - 16px));
  padding: 12px;
  gap: 10px;
}

.context-popover .context-popover-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.context-popover .context-popover-title {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--t1);
}

.context-popover .context-popover-pct {
  font-family: var(--font-tabular);
  font-variant-numeric: tabular-nums;
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--t2);
}

.context-popover .context-popover-pct.is-warn {
  color: var(--amber);
}

.context-popover .context-popover-pct.is-danger {
  color: var(--red);
}

.context-popover .context-popover-bar {
  width: 100%;
  height: 4px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--bd) 75%, transparent);
  overflow: hidden;
}

.context-popover .context-popover-bar-fill {
  height: 100%;
  border-radius: inherit;
  background: var(--ac);
  transition: width .24s ease, background .2s ease;
}

.context-popover .context-popover-bar-fill.is-warn {
  background: var(--amber);
}

.context-popover .context-popover-bar-fill.is-danger {
  background: var(--red);
}

.context-popover .context-popover-stats {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.context-popover .context-stat-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  font-size: var(--text-xs);
  line-height: 1.35;
}

.context-popover .context-stat-row dt {
  margin: 0;
  color: var(--t3);
  white-space: nowrap;
}

.context-popover .context-stat-row dd {
  margin: 0;
  color: var(--t1);
  font-family: var(--font-tabular);
  font-variant-numeric: tabular-nums;
  text-align: right;
  white-space: nowrap;
}

.context-popover .context-popover-footer {
  padding-top: 8px;
  border-top: 1px solid color-mix(in srgb, var(--bd) 55%, transparent);
}

.context-popover .context-compact-btn {
  width: 100%;
}
</style>
