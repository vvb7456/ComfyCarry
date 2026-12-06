<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import MsIcon from '@/components/ui/MsIcon.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useToast } from '@/composables/useToast'
import { useEscapeLayer } from '@/composables/useEscapeStack'
import { isImeEvent, useArrivalGuard } from '@/composables/agent/useArrivalGuard'
import { useAgentStore } from '@/stores/agent'

defineOptions({ name: 'AgentConfirmDock' })

const props = defineProps<{
  mobile?: boolean
}>()

const { t } = useI18n({ useScope: 'global' })
const { toast } = useToast()
const agentStore = useAgentStore()

const cardRef = ref<HTMLElement | null>(null)
const { arm: armArrivalGuard } = useArrivalGuard(cardRef)

const activeConfirm = computed(() => agentStore.activeConfirmation)
const totalCount = computed(() => agentStore.activeConfirmations.length)

const displayLabel = computed(() => {
  const c = activeConfirm.value
  if (!c) return ''
  return c.label || c.tool
})

const labelTitle = computed(() => {
  const c = activeConfirm.value
  if (!c) return ''
  const lbl = c.label || c.tool
  return lbl !== c.tool ? `${lbl} (${c.tool})` : lbl
})

const previewText = computed(() => {
  const args = activeConfirm.value?.args
  if (!args || typeof args !== 'object') return ''
  const keys = Object.keys(args).filter(k => args[k] !== undefined && args[k] !== null && args[k] !== '')
  if (!keys.length) return ''

  const cmdVal = typeof args.command === 'string'
    ? args.command.trim()
    : (typeof args.cmd === 'string' ? args.cmd.trim() : '')

  const restEntries = keys
    .filter(k => !(cmdVal && (k === 'command' || k === 'cmd')))
    .map(k => [k, args[k]] as const)

  let extra = ''
  if (restEntries.length) {
    const allPrimitive = restEntries.every(([, v]) =>
      typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean',
    )
    if (allPrimitive && restEntries.length <= 6) {
      extra = restEntries
        .map(([k, v]) => `${k}: ${String(v)}`)
        .join('\n')
    } else {
      try {
        extra = JSON.stringify(Object.fromEntries(restEntries), null, 2)
      } catch {
        extra = String(args)
      }
    }
  }

  if (cmdVal && extra) return `$ ${cmdVal}\n\n${extra}`
  if (cmdVal) return `$ ${cmdVal}`
  return extra
})

const submittingDecision = ref<'allow' | 'allow_always' | 'deny' | null>(null)

function focusDock() {
  const card = cardRef.value
  if (!card || card.closest('[inert]')) return
  const active = document.activeElement
  const shouldFocusDock =
    !active
    || active === document.body
    || active === document.documentElement
    || Boolean(active.closest('[data-agent-takeover-allow], .agent-shell'))
  if (shouldFocusDock) {
    card.focus({ preventScroll: true })
  }
}

defineExpose({ focusDock })

watch(
  () => activeConfirm.value?.call_id,
  (callId) => {
    submittingDecision.value = null
    if (!callId) return
    void nextTick(() => {
      armArrivalGuard(cardRef.value)
      focusDock()
    })
  },
  { immediate: true },
)

const isSubmitting = computed(() => {
  const current = activeConfirm.value
  if (!current) return false
  return Boolean(
    current.submitting
    || agentStore.isConfirmResponding(current.call_id)
    || submittingDecision.value,
  )
})

async function onConfirm(decision: 'allow' | 'allow_always' | 'deny') {
  const current = activeConfirm.value
  if (!current || isSubmitting.value) return
  const lockedCallId = current.call_id
  submittingDecision.value = decision
  try {
    const ok = await agentStore.submitConfirmation(lockedCallId, decision)
    if (!ok) {
      toast(agentStore.lastError || t('agent.service.msg.action_failed'), 'error')
    }
  } finally {
    if (activeConfirm.value?.call_id === lockedCallId || !activeConfirm.value) {
      submittingDecision.value = null
    }
  }
}

function onCardKeydown(event: KeyboardEvent) {
  if (!activeConfirm.value || isSubmitting.value || event.defaultPrevented || isImeEvent(event)) return
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.shiftKey && !event.altKey) {
    event.preventDefault()
    if (!event.repeat) void onConfirm('allow')
  }
}

useEscapeLayer({
  priority: 'drawer',
  enabled: () => Boolean(activeConfirm.value),
  elements: () => [cardRef.value],
  onEscape: () => {
    const active = document.activeElement
    if (!cardRef.value || !(active instanceof Node) || !cardRef.value.contains(active)) {
      return false
    }
    void onConfirm('deny')
  },
})
</script>

<template>
  <Transition name="confirm-dock">
    <div
      v-if="activeConfirm"
      class="confirm-dock-wrap"
      :class="{ 'is-mobile': props.mobile }"
    >
      <div
        :key="activeConfirm.call_id"
        ref="cardRef"
        class="confirm-dock-card"
        role="alertdialog"
        tabindex="-1"
        :aria-label="t('agent.tool.confirm_title')"
        @keydown="onCardKeydown"
      >
        <div class="confirm-dock-header">
          <span class="confirm-dock-badge" aria-hidden="true">
            <MsIcon name="shield" size="xs" />
          </span>
          <div class="confirm-dock-heading">
            <span class="confirm-dock-title">{{ t('agent.tool.confirm_title') }}</span>
            <span class="confirm-dock-tool" :title="labelTitle">{{ displayLabel }}</span>
          </div>
          <span v-if="totalCount > 1" class="confirm-dock-count">1 / {{ totalCount }}</span>
        </div>

        <pre
          v-if="previewText"
          class="confirm-dock-preview"
          data-scrollable
        ><code>{{ previewText }}</code></pre>

        <div class="confirm-dock-actions">
          <BaseButton
            size="sm"
            variant="ghost"
            :loading="submittingDecision === 'deny'"
            :disabled="isSubmitting && submittingDecision !== 'deny'"
            @click="onConfirm('deny')"
          >
            {{ t('agent.tool.confirm_deny') }}
          </BaseButton>
          <BaseButton
            size="sm"
            variant="default"
            :loading="submittingDecision === 'allow_always'"
            :disabled="isSubmitting && submittingDecision !== 'allow_always'"
            @click="onConfirm('allow_always')"
          >
            {{ t('agent.tool.confirm_allow_always') }}
          </BaseButton>
          <BaseButton
            size="sm"
            variant="primary"
            :loading="submittingDecision === 'allow'"
            :disabled="isSubmitting && submittingDecision !== 'allow'"
            @click="onConfirm('allow')"
          >
            <MsIcon name="check" size="xs" />
            {{ t('agent.tool.confirm_allow') }}
          </BaseButton>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.confirm-dock-wrap {
  flex-shrink: 0;
  padding: 8px 16px 12px;
  background: transparent;
}

.confirm-dock-wrap.is-mobile {
  padding: 6px 10px calc(10px + env(safe-area-inset-bottom, 0px));
}

.confirm-dock-card {
  width: 100%;
  max-width: var(--agent-chat-max-w, 100%);
  margin: 0 auto;
  padding: 12px 14px;
  border-radius: var(--r-lg);
  background: var(--bg3);
  border: 1px solid color-mix(in srgb, var(--bd) 85%, transparent);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.22);
  display: flex;
  flex-direction: column;
  gap: 10px;
  outline: none;
}

:global([data-theme="light"]) .confirm-dock-card {
  background: var(--bg3);
  border-color: var(--bd);
  box-shadow: var(--sh);
}

.confirm-dock-header {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-width: 0;
}

.confirm-dock-badge {
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  border-radius: var(--r-sm);
  background: color-mix(in srgb, var(--amber) 14%, transparent);
  color: var(--amber);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-top: 1px;
}

.confirm-dock-heading {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.confirm-dock-title {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--t1);
  line-height: 1.35;
}

.confirm-dock-tool {
  font-size: var(--text-xs);
  color: var(--t2);
  line-height: 1.4;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.confirm-dock-count {
  flex-shrink: 0;
  font-family: var(--font-tabular);
  font-variant-numeric: tabular-nums;
  font-size: var(--text-xxs);
  color: var(--t3);
  padding: 2px 6px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--bd) 45%, transparent);
}

.confirm-dock-preview {
  margin: 0;
  padding: 8px 10px;
  border-radius: var(--r-md);
  background: var(--bg-in);
  border: 1px solid color-mix(in srgb, var(--bd) 65%, transparent);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  line-height: 1.5;
  color: var(--t1);
  max-height: 200px;
  overflow-y: auto;
  overflow-x: auto;
  white-space: pre-wrap;
  word-break: break-word;
}

.confirm-dock-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.confirm-dock-enter-active,
.confirm-dock-leave-active {
  transition: opacity 0.16s ease, transform 0.18s cubic-bezier(0.22, 1, 0.36, 1);
}

.confirm-dock-enter-from,
.confirm-dock-leave-to {
  opacity: 0;
  transform: translateY(6px);
}

@media (prefers-reduced-motion: reduce) {
  .confirm-dock-enter-active,
  .confirm-dock-leave-active {
    transition: none;
  }
}
</style>
