<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import MsIcon from '@/components/ui/MsIcon.vue'

defineOptions({ name: 'AgentStatusLane' })

export interface StatusLaneNotice {
  kind: 'compacting' | 'retrying'
  text?: string
  attempt?: number
  maxAttempts?: number
}

const props = withDefaults(defineProps<{
  /** Strictly true ONLY in working phase (no active CoT, text stream, running tool, confirm/question, or retry). */
  showWorking: boolean
  /** Collapses the lane when a live Thinking row takes its place at the bottom of the turn (OpenCode status-line.tsx). */
  collapsed?: boolean
  notice?: StatusLaneNotice | null
}>(), {
  collapsed: false,
  notice: null,
})

const { t } = useI18n({ useScope: 'global' })

const noticeText = computed(() => {
  const n = props.notice
  if (!n) return ''
  if (n.kind === 'compacting') {
    return t('agent.status.compacting')
  }
  if (
    typeof n.attempt === 'number'
    && typeof n.maxAttempts === 'number'
    && n.maxAttempts > 0
  ) {
    return t('agent.status.retrying_progress', {
      attempt: n.attempt,
      max: n.maxAttempts,
    })
  }
  return n.text?.trim() || t('agent.status.retrying')
})
</script>

<template>
  <!-- Fixed-height lane prevents messages above from jumping when the working indicator appears/disappears,
       and collapses cleanly when a live Thinking row takes its slot. -->
  <div class="status-lane" :class="{ 'is-collapsed': collapsed && !noticeText }" aria-live="polite">
    <div v-if="noticeText" class="status-notice" role="status">
      <span class="status-notice__text">{{ noticeText }}</span>
      <MsIcon
        name="progress_activity"
        size="xxs"
        class="status-notice__spinner is-spin"
      />
    </div>

    <div
      v-else-if="showWorking"
      class="ast-waiting"
      role="status"
      :aria-label="t('common.loading')"
    >
      <span class="ast-waiting-dot" />
      <span class="ast-waiting-dot" />
      <span class="ast-waiting-dot" />
    </div>
  </div>
</template>

<style scoped>
.status-lane {
  flex-shrink: 0;
  height: 24px;
  min-height: 24px;
  display: flex;
  align-items: center;
}

.status-lane.is-collapsed {
  height: 0;
  min-height: 0;
  overflow: hidden;
}

.status-notice {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  color: var(--msg-muted, var(--t3));
  font-size: var(--text-xs);
  font-weight: 500;
  line-height: 1.35;
}

.status-notice__text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.status-notice__spinner {
  flex-shrink: 0;
  color: var(--msg-link, var(--ac2));
}

.ast-waiting {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 22px;
}

.ast-waiting-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--msg-muted, var(--t3));
  animation: waiting-pulse 1.2s ease-in-out infinite;
}

.ast-waiting-dot:nth-child(2) {
  animation-delay: 0.16s;
}

.ast-waiting-dot:nth-child(3) {
  animation-delay: 0.32s;
}

@keyframes waiting-pulse {
  0%, 80%, 100% {
    transform: scale(0.75);
    opacity: 0.35;
  }
  40% {
    transform: scale(1.05);
    opacity: 0.95;
  }
}

.is-spin {
  animation: spin 1s linear infinite;
}

@media (prefers-reduced-motion: reduce) {
  .is-spin,
  .ast-waiting-dot {
    animation: none;
  }
}
</style>
