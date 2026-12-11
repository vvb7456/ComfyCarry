<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import MsIcon from '@/components/ui/MsIcon.vue'
import { useToast } from '@/composables/useToast'
import { useAgentStore } from '@/stores/agent'
import type { AgentImageAttachment } from '@/types/agent'

defineOptions({ name: 'AgentQueueTray' })

const emit = defineEmits<{
  restoreDraft: [payload: {
    sourceSessionId: string | null
    text: string
    images: AgentImageAttachment[]
  }]
}>()

const { t } = useI18n({ useScope: 'global' })
const { toast } = useToast()
const agentStore = useAgentStore()

const clearingQueue = ref(false)
const busyQueueId = ref<string | null>(null)

interface DisplayQueuedItem {
  key: string
  id: string
  hasId: boolean
  kind: 'steer' | 'followUp'
  text: string
  imageCount: number
}

const queuedItems = computed<DisplayQueuedItem[]>(() => {
  const q = agentStore.activeQueued
  if (Array.isArray(q.items) && q.items.length > 0) {
    return q.items.map((item) => ({
      key: item.id,
      id: item.id,
      hasId: true,
      kind: item.kind,
      text: item.text,
      imageCount: item.image_count ?? 0,
    }))
  }
  const out: DisplayQueuedItem[] = []
  q.steering.forEach((s, idx) => {
    if (s) out.push({ key: `s-${idx}`, id: '', hasId: false, kind: 'steer', text: s, imageCount: 0 })
  })
  q.follow_up.forEach((f, idx) => {
    if (f) out.push({ key: `f-${idx}`, id: '', hasId: false, kind: 'followUp', text: f, imageCount: 0 })
  })
  return out
})

const showQueuedPanel = computed(() => agentStore.activeSessionRunning && queuedItems.value.length > 0)

async function onClearQueue() {
  if (clearingQueue.value) return
  clearingQueue.value = true
  try {
    const ok = await agentStore.clearSessionQueue()
    if (!ok && agentStore.lastError) toast(agentStore.lastError, 'error')
  } finally {
    clearingQueue.value = false
  }
}

async function onPromoteQueueItem(item: DisplayQueuedItem) {
  if (!item.hasId || busyQueueId.value || clearingQueue.value) return
  busyQueueId.value = item.id
  try {
    const res = await agentStore.promoteQueueItem(item.id)
    if (!res.ok && res.error) toast(res.error, 'error')
  } finally {
    busyQueueId.value = null
  }
}

async function onWithdrawQueueItem(item: DisplayQueuedItem) {
  if (!item.hasId || busyQueueId.value || clearingQueue.value) return
  const sourceSessionId = agentStore.activeSessionId
  busyQueueId.value = item.id
  try {
    const res = await agentStore.removeQueueItem(item.id)
    if (!res.ok) {
      if (res.error) toast(res.error, 'error')
      return
    }
    emit('restoreDraft', {
      sourceSessionId,
      text: res.removed?.text ?? '',
      images: res.removed?.images ?? [],
    })
  } finally {
    busyQueueId.value = null
  }
}

async function onRemoveQueueItem(item: DisplayQueuedItem) {
  if (!item.hasId || busyQueueId.value || clearingQueue.value) return
  busyQueueId.value = item.id
  try {
    const res = await agentStore.removeQueueItem(item.id)
    if (!res.ok && res.error) toast(res.error, 'error')
  } finally {
    busyQueueId.value = null
  }
}
</script>

<template>
  <!-- 运行中排队插话/追问挂接托盘（贴附于输入盒上方） -->
  <div v-if="showQueuedPanel" class="queue-panel" role="status">
    <div v-if="queuedItems.length > 1" class="queue-panel__head">
      <span class="queue-panel__count">
        {{ t('agent.composer.queued_label', { count: queuedItems.length }) }}
      </span>
      <button
        type="button"
        class="queue-panel__clear-all"
        :disabled="clearingQueue || busyQueueId !== null"
        @pointerdown.prevent
        @click="onClearQueue"
      >
        {{ t('agent.composer.clear_queue') }}
      </button>
    </div>

    <div class="queue-panel__list">
      <div
        v-for="item in queuedItems"
        :key="item.key"
        class="queue-item"
        :class="{ 'is-busy': busyQueueId === item.id }"
      >
        <MsIcon
          :name="item.kind === 'steer' ? 'bolt' : 'schedule'"
          size="xxs"
          class="queue-item__icon"
          :class="`is-${item.kind}`"
          :title="item.kind === 'steer' ? t('agent.composer.queued_steer') : t('agent.composer.queued_followup')"
        />
        <span class="queue-item__text" :title="item.text">
          {{ item.text }}
        </span>
        <span v-if="item.imageCount > 0" class="queue-item__img-badge">
          <MsIcon name="attach_file" size="xxs" />
          <span>{{ item.imageCount }}</span>
        </span>

        <div class="queue-item__actions">
          <button
            v-if="item.hasId && item.kind === 'followUp'"
            type="button"
            class="queue-item__btn"
            :disabled="clearingQueue || busyQueueId !== null"
            :title="t('agent.composer.queue_promote')"
            :aria-label="t('agent.composer.queue_promote')"
            @pointerdown.prevent
            @click="onPromoteQueueItem(item)"
          >
            <MsIcon name="arrow_upward" size="xxs" />
          </button>
          <button
            v-if="item.hasId"
            type="button"
            class="queue-item__btn"
            :disabled="clearingQueue || busyQueueId !== null"
            :title="t('agent.composer.queue_withdraw')"
            :aria-label="t('agent.composer.queue_withdraw')"
            @pointerdown.prevent
            @click="onWithdrawQueueItem(item)"
          >
            <MsIcon name="undo" size="xxs" />
          </button>
          <button
            v-if="item.hasId"
            type="button"
            class="queue-item__btn"
            :disabled="clearingQueue || busyQueueId !== null"
            :title="t('agent.composer.queue_remove')"
            :aria-label="t('agent.composer.queue_remove')"
            @pointerdown.prevent
            @click="onRemoveQueueItem(item)"
          >
            <MsIcon name="close" size="xxs" />
          </button>
          <button
            v-else
            type="button"
            class="queue-item__btn"
            :disabled="clearingQueue"
            :title="t('agent.composer.clear_queue')"
            :aria-label="t('agent.composer.clear_queue')"
            @pointerdown.prevent
            @click="onClearQueue"
          >
            <MsIcon name="close" size="xxs" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.queue-panel {
  position: relative;
  z-index: 0;
  width: 100%;
  max-width: var(--agent-chat-max-w, 100%);
  margin: 0 auto -10px;
  padding: 6px 8px 14px;
  border: 1px solid var(--read-bd);
  border-bottom: 0;
  border-radius: var(--r-lg) var(--r-lg) 0 0;
  background: var(--read-code-hdr);
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 156px;
  overflow-y: auto;
}

.queue-panel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 4px 3px;
}

.queue-panel__count {
  font-size: var(--text-xxs);
  font-weight: 600;
  color: var(--t3);
}

.queue-panel__clear-all {
  padding: 1px 6px;
  border: 0;
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--t3);
  font: inherit;
  font-size: var(--text-xxs);
  cursor: pointer;
  transition: background .12s ease, color .12s ease;
}

.queue-panel__clear-all:hover:not(:disabled) {
  background: var(--bg4);
  color: var(--t1);
}

:global([data-theme="light"]) .queue-panel__clear-all:hover:not(:disabled) {
  background: var(--bg2);
}

.queue-panel__clear-all:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.queue-panel__list {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.queue-item {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 26px;
  padding: 2px 4px;
  border-radius: var(--r-sm);
  font-size: var(--text-xs);
  color: var(--t2);
  min-width: 0;
  transition: background .12s ease, opacity .12s ease;
}

.queue-item:hover {
  background: color-mix(in srgb, var(--bg4) 55%, transparent);
}

:global([data-theme="light"]) .queue-item:hover {
  background: color-mix(in srgb, var(--bg2) 65%, transparent);
}

.queue-item.is-busy {
  opacity: 0.55;
}

.queue-item__icon {
  flex-shrink: 0;
  color: var(--t3);
}

.queue-item__icon.is-steer {
  color: var(--ac2);
}

:global([data-theme="light"]) .queue-item__icon.is-steer {
  color: var(--ac);
}

.queue-item__text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--t2);
}

.queue-item__img-badge {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 1px 5px;
  border-radius: var(--r-xs);
  background: color-mix(in srgb, var(--bd) 40%, transparent);
  color: var(--t3);
  font-size: var(--text-xxs);
  font-family: var(--font-tabular);
  font-variant-numeric: tabular-nums;
}

.queue-item__actions {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  opacity: 0.45;
  transition: opacity .12s ease;
}

.queue-item:hover .queue-item__actions,
.queue-item:focus-within .queue-item__actions {
  opacity: 1;
}

@media (pointer: coarse) {
  .queue-item__actions {
    opacity: 1;
  }
}

.queue-item__btn {
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--t3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background .12s ease, color .12s ease;
}

.queue-item__btn:hover:not(:disabled) {
  background: var(--bg4);
  color: var(--t1);
}

:global([data-theme="light"]) .queue-item__btn:hover:not(:disabled) {
  background: var(--bg3);
}

.queue-item__btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
</style>
