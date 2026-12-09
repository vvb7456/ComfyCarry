import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAgentStore } from '@/stores/agent'
import type { AgentSessionSummary } from '@/types/agent'
import { formatShortTime, toEpochMs } from '@/components/agent/agentImageUtils'

export function useAgentSessionList() {
  const { t, locale } = useI18n({ useScope: 'global' })
  const agentStore = useAgentStore()

  const sortedSessions = computed(() =>
    [...agentStore.sessions].sort(
      (a, b) => toEpochMs(b.updated_at || b.created_at) - toEpochMs(a.updated_at || a.created_at),
    ),
  )

  function isRunning(session: AgentSessionSummary): boolean {
    return agentStore.runningSessionIds.has(session.id) || Boolean(session.running)
  }

  function displayTitle(session: AgentSessionSummary): string {
    return session.title?.trim() || t('agent.sessions.untitled')
  }

  function formatSessionTime(session: AgentSessionSummary): string {
    return formatShortTime(
      session.updated_at || session.created_at,
      locale.value,
      t('agent.sessions.created_just_now'),
    )
  }

  return {
    sortedSessions,
    isRunning,
    displayTitle,
    formatSessionTime,
  }
}
