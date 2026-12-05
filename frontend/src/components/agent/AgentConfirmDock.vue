<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import MsIcon from '@/components/ui/MsIcon.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useToast } from '@/composables/useToast'
import { useAgentStore } from '@/stores/agent'

defineOptions({ name: 'AgentConfirmDock' })

const props = defineProps<{
  mobile?: boolean
}>()

const { t } = useI18n({ useScope: 'global' })
const { toast } = useToast()
const agentStore = useAgentStore()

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

watch(
  () => activeConfirm.value?.call_id,
  () => {
    submittingDecision.value = null
  },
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
        class="confirm-dock-card"
        role="alert"
      >
        <div class="confirm-dock-header">
          <MsIcon name="shield" size="xs" class="confirm-dock-icon" />
          <span class="confirm-dock-title">{{ t('agent.tool.confirm_title') }}</span>
          <span class="confirm-dock-tool" :title="labelTitle">{{ displayLabel }}</span>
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
            variant="default"
            class="confirm-dock-secondary"
            :loading="submittingDecision === 'deny'"
            :disabled="isSubmitting && submittingDecision !== 'deny'"
            @click="onConfirm('deny')"
          >
            {{ t('agent.tool.confirm_deny') }}
          </BaseButton>
          <BaseButton
            size="sm"
            variant="default"
            class="confirm-dock-secondary"
            :loading="submittingDecision === 'allow_always'"
            :disabled="isSubmitting && submittingDecision !== 'allow_always'"
            @click="onConfirm('allow_always')"
          >
            {{ t('agent.tool.confirm_allow_always') }}
          </BaseButton>
          <BaseButton
            size="sm"
            variant="primary"
            class="confirm-dock-allow"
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
  padding: 6px 16px 2px;
  background: transparent;
}

.confirm-dock-wrap.is-mobile {
  padding: 6px 10px 2px;
}

.confirm-dock-card {
  width: 100%;
  max-width: var(--agent-chat-max-w, 100%);
  margin: 0 auto;
  padding: 10px 12px;
  border-radius: var(--r-lg);
  background: var(--bg3);
  border: 1px solid color-mix(in srgb, var(--amber) 55%, var(--bd));
  border-left: 3px solid var(--amber);
  box-shadow: 0 -2px 12px rgba(0, 0, 0, 0.14);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

:global([data-theme="light"]) .confirm-dock-card {
  background: var(--bg2);
  box-shadow: 0 -2px 10px rgba(0, 0, 0, 0.06);
}

.confirm-dock-header {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.confirm-dock-icon {
  flex-shrink: 0;
  color: var(--amber);
}

.confirm-dock-title {
  flex-shrink: 0;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--t1);
  line-height: 1.35;
}

.confirm-dock-tool {
  flex: 1;
  min-width: 0;
  font-size: var(--text-xs);
  color: var(--t2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.confirm-dock-count {
  flex-shrink: 0;
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--t3);
}

.confirm-dock-preview {
  margin: 0;
  padding: 7px 10px;
  border-radius: var(--r-sm);
  background: var(--bg-in);
  border: 1px solid color-mix(in srgb, var(--bd) 70%, transparent);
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
  gap: 8px;
}

.confirm-dock-allow {
  background: var(--ac);
  border-color: var(--ac);
  color: var(--t-inv);
}

.confirm-dock-allow:hover:not(:disabled) {
  background: color-mix(in srgb, var(--ac) 88%, var(--t1));
  border-color: color-mix(in srgb, var(--ac) 88%, var(--t1));
}

.confirm-dock-secondary {
  background: transparent;
  border-color: var(--bd);
  color: var(--t2);
}

.confirm-dock-secondary:hover:not(:disabled) {
  background: var(--bg4);
  color: var(--t1);
}

:global([data-theme="light"]) .confirm-dock-secondary:hover:not(:disabled) {
  background: var(--bg);
}

.confirm-dock-enter-active,
.confirm-dock-leave-active {
  transition: opacity .16s ease, transform .18s cubic-bezier(0.22, 1, 0.36, 1);
}

.confirm-dock-enter-from,
.confirm-dock-leave-to {
  opacity: 0;
  transform: translateY(8px);
}

@media (prefers-reduced-motion: reduce) {
  .confirm-dock-enter-active,
  .confirm-dock-leave-active {
    transition: none;
  }
}
</style>
