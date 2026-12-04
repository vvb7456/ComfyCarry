<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import SectionHeader from '@/components/ui/SectionHeader.vue'
import ListRow from '@/components/ui/ListRow.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseModal from '@/components/ui/BaseModal.vue'
import BaseInput from '@/components/form/BaseInput.vue'
import FormField from '@/components/form/FormField.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import MsIcon from '@/components/ui/MsIcon.vue'
import { useAgentStore } from '@/stores/agent'
import { useConfirm } from '@/composables/useConfirm'
import { useToast } from '@/composables/useToast'
import type { AgentSessionSummary } from '@/types/agent'
import { formatShortTime, toEpochMs } from '@/components/agent/agentImageUtils'

defineOptions({ name: 'AgentSessionsSection' })

const { t, locale } = useI18n({ useScope: 'global' })
const agentStore = useAgentStore()
const { confirm } = useConfirm()
const { toast } = useToast()

const busySessionId = ref<string | null>(null)
const clearingIdle = ref(false)

const renameOpen = ref(false)
const renameTarget = ref<AgentSessionSummary | null>(null)
const renameTitle = ref('')
const renameSaving = ref(false)

const sortedSessions = computed(() =>
  [...agentStore.sessions].sort(
    (a, b) => toEpochMs(b.updated_at || b.created_at) - toEpochMs(a.updated_at || a.created_at),
  ),
)

const idleSessions = computed(() =>
  sortedSessions.value.filter(s => !isRunning(s)),
)

function isRunning(session: AgentSessionSummary): boolean {
  return agentStore.runningSessionIds.has(session.id) || Boolean(session.running)
}

function displayTitle(session: AgentSessionSummary): string {
  return session.title?.trim() || t('agent.sessions.untitled')
}

function sessionFacts(session: AgentSessionSummary): string[] {
  const facts: string[] = []
  if (session.model) {
    facts.push(session.model)
  }
  if (typeof session.message_count === 'number') {
    facts.push(t('agent.service.sessions.messages_count', { count: session.message_count }))
  }
  if (session.mode === 'bash') {
    facts.push(t(`agent.mode.${session.mode}`))
  }
  const ts = formatShortTime(
    session.updated_at || session.created_at,
    locale.value,
    t('agent.sessions.created_just_now'),
  )
  if (ts) facts.push(ts)
  return facts
}

async function openInWidget(session: AgentSessionSummary) {
  busySessionId.value = session.id
  try {
    await agentStore.selectSession(session.id)
    agentStore.setOpen(true)
  } finally {
    busySessionId.value = null
  }
}

function startRename(session: AgentSessionSummary) {
  renameTarget.value = session
  renameTitle.value = session.title || ''
  renameOpen.value = true
}

async function submitRename() {
  const target = renameTarget.value
  const next = renameTitle.value.trim()
  if (!target || !next) return
  if (next === target.title) {
    renameOpen.value = false
    return
  }
  renameSaving.value = true
  try {
    const ok = await agentStore.renameSession(target.id, next)
    if (ok) {
      renameOpen.value = false
    } else {
      toast(agentStore.lastError || t('agent.service.sessions.rename_failed'), 'error')
    }
  } finally {
    renameSaving.value = false
  }
}

async function deleteSession(session: AgentSessionSummary) {
  const ok = await confirm({
    title: t('agent.sessions.delete_confirm_title'),
    message: t('agent.sessions.delete_confirm_msg', { title: displayTitle(session) }),
    confirmText: t('agent.sessions.delete'),
    variant: 'danger',
  })
  if (!ok) return
  busySessionId.value = session.id
  try {
    await agentStore.deleteSession(session.id)
  } finally {
    busySessionId.value = null
  }
}

async function clearIdleSessions() {
  const targets = idleSessions.value
  if (!targets.length || clearingIdle.value) return
  const ok = await confirm({
    title: t('agent.service.sessions.clear_idle_confirm_title'),
    message: t('agent.service.sessions.clear_idle_confirm_msg', { count: targets.length }),
    confirmText: t('agent.service.sessions.clear_idle'),
    variant: 'danger',
  })
  if (!ok) return
  clearingIdle.value = true
  try {
    const hadActive = Boolean(agentStore.activeSessionId)
    let deleted = 0
    for (const s of targets) {
      const done = await agentStore.deleteSession(s.id, { skipAutoSelect: true })
      if (done) deleted += 1
    }
    if (hadActive && !agentStore.activeSessionId && agentStore.sessions[0]) {
      await agentStore.selectSession(agentStore.sessions[0].id)
    }
    if (deleted > 0) {
      toast(t('agent.service.sessions.cleared_idle', { count: deleted }), 'success')
    }
  } finally {
    clearingIdle.value = false
  }
}
</script>

<template>
  <div class="agent-sessions">
    <SectionHeader icon="history">
      {{ t('agent.service.sessions.title') }}
      <span class="agent-sessions__count">{{ sortedSessions.length }}</span>
      <template v-if="idleSessions.length" #actions>
        <BaseButton
          size="sm"
          variant="ghost"
          :loading="clearingIdle"
          :disabled="clearingIdle || busySessionId !== null"
          @click="clearIdleSessions"
        >
          <MsIcon name="delete_sweep" /> {{ t('agent.service.sessions.clear_idle') }}
        </BaseButton>
      </template>
    </SectionHeader>

    <ul v-if="sortedSessions.length" class="list-plain">
      <ListRow
        v-for="session in sortedSessions"
        :key="session.id"
        icon="chat_bubble"
        :title="displayTitle(session)"
        :title-tooltip="session.id"
        :status="isRunning(session) ? { tone: 'running', text: t('agent.sessions.running') } : undefined"
        :facts="sessionFacts(session)"
      >
        <template #actions>
          <BaseButton
            variant="ghost"
            size="sm"
            icon-only
            :title="t('agent.service.sessions.open_in_chat')"
            :aria-label="t('agent.service.sessions.open_in_chat')"
            :loading="busySessionId === session.id"
            :disabled="clearingIdle || (busySessionId !== null && busySessionId !== session.id)"
            @click="openInWidget(session)"
          >
            <MsIcon name="open_in_new" />
          </BaseButton>
          <BaseButton
            variant="ghost"
            size="sm"
            icon-only
            :title="t('agent.sessions.rename')"
            :aria-label="t('agent.sessions.rename')"
            :disabled="clearingIdle || busySessionId !== null"
            @click="startRename(session)"
          >
            <MsIcon name="edit" />
          </BaseButton>
          <BaseButton
            variant="danger"
            size="sm"
            icon-only
            :title="t('agent.sessions.delete')"
            :aria-label="t('agent.sessions.delete')"
            :disabled="clearingIdle || busySessionId !== null"
            @click="deleteSession(session)"
          >
            <MsIcon name="delete" />
          </BaseButton>
        </template>
      </ListRow>
    </ul>

    <EmptyState
      v-else
      density="compact"
      icon="history"
      :message="t('agent.sessions.empty')"
    />

    <BaseModal
      v-model="renameOpen"
      :title="t('agent.sessions.rename')"
      icon="edit"
      size="sm"
    >
      <form @submit.prevent="submitRename">
        <FormField :label="t('agent.service.sessions.title_label')" density="compact">
          <BaseInput
            v-model="renameTitle"
            :placeholder="t('agent.sessions.rename_placeholder')"
          />
        </FormField>
      </form>
      <template #footer>
        <BaseButton @click="renameOpen = false">
          {{ t('common.btn.cancel') }}
        </BaseButton>
        <BaseButton
          variant="primary"
          :loading="renameSaving"
          :disabled="!renameTitle.trim()"
          @click="submitRename"
        >
          {{ t('common.btn.confirm') }}
        </BaseButton>
      </template>
    </BaseModal>
  </div>
</template>

<style scoped>
.agent-sessions__count {
  margin-left: 2px;
  font-size: var(--text-sm);
  font-weight: 400;
  color: var(--t3);
  font-family: var(--font-tabular);
}
</style>
