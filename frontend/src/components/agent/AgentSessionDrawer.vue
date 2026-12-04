<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import MsIcon from '@/components/ui/MsIcon.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useAgentStore } from '@/stores/agent'
import type { AgentSessionSummary } from '@/types/agent'
import { formatShortTime, toEpochMs } from './agentImageUtils'

defineOptions({ name: 'AgentSessionDrawer' })

const props = withDefaults(defineProps<{
  open: boolean
  mobile?: boolean
}>(), {
  mobile: false,
})

const emit = defineEmits<{
  close: []
  created: []
  selected: [sessionId: string]
}>()

const { t, locale } = useI18n({ useScope: 'global' })
const agentStore = useAgentStore()

const drawerRef = ref<HTMLElement | null>(null)
const editingId = ref<string | null>(null)
const editingTitle = ref('')
const renameInputRef = ref<HTMLInputElement | HTMLInputElement[] | null>(null)
const confirmDeleteId = ref<string | null>(null)
const deletingId = ref<string | null>(null)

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

function formatTime(session: AgentSessionSummary): string {
  return formatShortTime(
    session.updated_at || session.created_at,
    locale.value,
    t('agent.sessions.created_just_now'),
  )
}

async function onCreateSession() {
  const created = await agentStore.createSession()
  if (created) {
    emit('created')
    emit('close')
  }
}

async function onSelectSession(session: AgentSessionSummary) {
  if (editingId.value === session.id || confirmDeleteId.value === session.id) return
  confirmDeleteId.value = null
  await agentStore.selectSession(session.id)
  emit('selected', session.id)
  emit('close')
}

async function startRename(session: AgentSessionSummary) {
  confirmDeleteId.value = null
  editingId.value = session.id
  editingTitle.value = session.title || ''
  await nextTick()
  const el = Array.isArray(renameInputRef.value) ? renameInputRef.value[0] : renameInputRef.value
  el?.focus()
  el?.select()
}

function cancelRename() {
  editingId.value = null
  editingTitle.value = ''
}

async function commitRename(session: AgentSessionSummary) {
  if (editingId.value !== session.id) return
  const next = editingTitle.value.trim()
  editingId.value = null
  if (!next || next === session.title) return
  await agentStore.renameSession(session.id, next)
}

function requestDelete(session: AgentSessionSummary) {
  editingId.value = null
  confirmDeleteId.value = session.id
}

function cancelDelete() {
  confirmDeleteId.value = null
}

async function confirmDelete(session: AgentSessionSummary) {
  if (deletingId.value) return
  deletingId.value = session.id
  try {
    await agentStore.deleteSession(session.id)
    if (confirmDeleteId.value === session.id) {
      confirmDeleteId.value = null
    }
  } finally {
    deletingId.value = null
  }
}

function onDocKeydown(event: KeyboardEvent) {
  if (!props.open || event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  if (editingId.value) {
    cancelRename()
    return
  }
  if (confirmDeleteId.value) {
    cancelDelete()
    return
  }
  emit('close')
}

function onDocPointerDown(event: PointerEvent) {
  if (!props.open) return
  const target = event.target as HTMLElement | null
  if (!target) return
  if (drawerRef.value?.contains(target)) return
  if (target.closest('.session-drawer-backdrop')) return
  if (target.closest('[data-popover-trigger="sessions"]')) return
  emit('close')
}

function bindListeners(active: boolean) {
  if (active) {
    document.addEventListener('keydown', onDocKeydown, true)
    document.addEventListener('pointerdown', onDocPointerDown, true)
  } else {
    document.removeEventListener('keydown', onDocKeydown, true)
    document.removeEventListener('pointerdown', onDocPointerDown, true)
  }
}

watch(
  () => props.open,
  (isOpen) => {
    bindListeners(isOpen)
    if (!isOpen) {
      editingId.value = null
      editingTitle.value = ''
      confirmDeleteId.value = null
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  bindListeners(false)
})
</script>

<template>
  <Transition name="drawer-slide">
    <div v-if="props.open" class="session-drawer-layer">
      <div
        class="session-drawer-backdrop"
        aria-hidden="true"
        @click.stop="emit('close')"
      />
      <aside
        ref="drawerRef"
        class="session-drawer"
        :class="{ 'is-mobile': props.mobile }"
        role="dialog"
        aria-modal="true"
        :aria-label="t('agent.sessions.title')"
      >
        <div class="drawer-header">
          <h3 class="drawer-title">{{ t('agent.service.sessions.title') }}</h3>
          <BaseButton
            :size="props.mobile ? 'md' : 'sm'"
            variant="ghost"
            icon-only
            class="drawer-close-btn"
            :aria-label="t('common.btn.close')"
            @click="emit('close')"
          >
            <MsIcon name="close" size="sm" />
          </BaseButton>
        </div>

        <div class="drawer-new-wrap">
          <button
            type="button"
            class="drawer-new-btn"
            @click="onCreateSession"
          >
            <MsIcon name="add" size="xs" />
            <span>{{ t('agent.new_session') }}</span>
          </button>
        </div>

        <div class="drawer-body">
          <div v-if="agentStore.sessionsLoading && !sortedSessions.length" class="drawer-empty">
            <MsIcon name="progress_activity" size="sm" class="is-spin" />
          </div>

          <div v-else-if="!sortedSessions.length" class="drawer-empty">
            <p>{{ t('agent.sessions.empty') }}</p>
          </div>

          <ul v-else class="session-list" role="listbox" :aria-label="t('agent.sessions.title')">
            <li
              v-for="s in sortedSessions"
              :key="s.id"
              class="session-item"
              :class="{
                'is-active': s.id === agentStore.activeSessionId,
                'is-editing': editingId === s.id,
                'is-confirming': confirmDeleteId === s.id,
              }"
              role="option"
              :aria-selected="s.id === agentStore.activeSessionId"
              @click="onSelectSession(s)"
            >
              <span
                v-if="isRunning(s)"
                class="running-dot"
                :title="t('agent.sessions.running')"
                aria-hidden="true"
              />

              <template v-if="editingId === s.id">
                <input
                  ref="renameInputRef"
                  v-model="editingTitle"
                  type="text"
                  class="rename-input"
                  :placeholder="t('agent.sessions.rename_placeholder')"
                  @click.stop
                  @keydown.enter.stop.prevent="commitRename(s)"
                  @keydown.esc.stop.prevent="cancelRename"
                  @blur="commitRename(s)"
                />
              </template>

              <template v-else>
                <div class="session-main">
                  <span class="session-title" :title="displayTitle(s)">
                    {{ displayTitle(s) }}
                  </span>
                  <span
                    v-if="typeof s.message_count === 'number' && s.message_count > 0"
                    class="session-count"
                    :title="t('agent.service.sessions.messages_count', { count: s.message_count })"
                  >
                    {{ s.message_count }}
                  </span>
                </div>

                <span v-if="confirmDeleteId !== s.id" class="session-time">
                  {{ formatTime(s) }}
                </span>

                <div
                  v-if="confirmDeleteId === s.id"
                  class="session-confirm-actions"
                  @click.stop
                >
                  <button
                    type="button"
                    class="row-icon-btn row-icon-btn--confirm"
                    :disabled="deletingId === s.id"
                    :aria-label="t('common.btn.confirm')"
                    :title="t('agent.sessions.delete')"
                    @click="confirmDelete(s)"
                  >
                    <MsIcon
                      :name="deletingId === s.id ? 'progress_activity' : 'check'"
                      size="xs"
                      :class="{ 'is-spin': deletingId === s.id }"
                    />
                  </button>
                  <button
                    type="button"
                    class="row-icon-btn"
                    :disabled="deletingId === s.id"
                    :aria-label="t('common.btn.cancel')"
                    :title="t('common.btn.cancel')"
                    @click="cancelDelete"
                  >
                    <MsIcon name="close" size="xs" />
                  </button>
                </div>

                <div v-else class="session-hover-actions" @click.stop>
                  <button
                    type="button"
                    class="row-icon-btn"
                    :aria-label="t('agent.sessions.rename')"
                    :title="t('agent.sessions.rename')"
                    @click="startRename(s)"
                  >
                    <MsIcon name="edit" size="xs" />
                  </button>
                  <button
                    type="button"
                    class="row-icon-btn row-icon-btn--danger"
                    :aria-label="t('agent.sessions.delete')"
                    :title="t('agent.sessions.delete')"
                    @click="requestDelete(s)"
                  >
                    <MsIcon name="delete" size="xs" />
                  </button>
                </div>
              </template>
            </li>
          </ul>
        </div>
      </aside>
    </div>
  </Transition>
</template>

<style scoped>
.session-drawer-layer {
  position: absolute;
  inset: 0;
  z-index: 32;
}

.session-drawer-backdrop {
  position: absolute;
  inset: 0;
  background: var(--overlay-light);
}

.session-drawer {
  position: absolute;
  inset: 0 auto 0 0;
  width: min(272px, 84%);
  display: flex;
  flex-direction: column;
  background: var(--bg3);
  border-right: 1px solid color-mix(in srgb, var(--bd) 80%, transparent);
  box-shadow: 12px 0 32px color-mix(in srgb, var(--bg) 55%, transparent);
  overflow: hidden;
}

:global([data-theme="light"]) .session-drawer {
  box-shadow: 12px 0 32px color-mix(in srgb, var(--t1) 12%, transparent);
}

.drawer-header {
  flex-shrink: 0;
  min-height: 42px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 8px 0 14px;
  border-bottom: 1px solid color-mix(in srgb, var(--bd) 55%, transparent);
}

.session-drawer.is-mobile .drawer-header {
  min-height: calc(46px + env(safe-area-inset-top));
  padding-top: env(safe-area-inset-top);
}

.drawer-title {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--t1);
  line-height: 1.2;
}

:global([data-theme="light"]) .drawer-close-btn:hover {
  background: var(--bg);
}

.drawer-new-wrap {
  flex-shrink: 0;
  padding: 8px 8px 4px;
}

.drawer-new-btn {
  width: 100%;
  height: 32px;
  padding: 0 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border-radius: var(--r-sm);
  border: 1px solid color-mix(in srgb, var(--bd) 85%, transparent);
  background: color-mix(in srgb, var(--bg4) 45%, transparent);
  color: var(--t1);
  font: inherit;
  font-size: var(--text-xs);
  font-weight: 500;
  cursor: pointer;
  transition: background .14s ease, border-color .14s ease, color .14s ease;
}

:global([data-theme="light"]) .drawer-new-btn {
  background: var(--bg-in);
}

.drawer-new-btn:hover {
  border-color: color-mix(in srgb, var(--ac) 50%, var(--bd));
  background: color-mix(in srgb, var(--ac) 10%, var(--bg3));
  color: var(--ac2);
}

:global([data-theme="light"]) .drawer-new-btn:hover {
  color: var(--ac);
}

.drawer-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 4px 6px 8px;
}

.drawer-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--sp-2);
  padding: 28px 12px;
  color: var(--t3);
  font-size: var(--text-xs);
  text-align: center;
}

.drawer-empty p {
  margin: 0;
}

.session-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.session-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 7px;
  height: 38px;
  padding: 0 8px;
  border-radius: var(--r-sm);
  cursor: pointer;
  color: var(--t1);
  transition: background .12s ease;
}

.session-item:hover {
  background: var(--bg4);
}

:global([data-theme="light"]) .session-item:hover {
  background: var(--bg);
}

.session-item.is-active {
  background: color-mix(in srgb, var(--ac) 10%, transparent);
}

.session-item.is-active:hover {
  background: color-mix(in srgb, var(--ac) 14%, transparent);
}

.session-item.is-confirming {
  background: color-mix(in srgb, var(--red) 10%, transparent);
  cursor: default;
}

.running-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--green);
  animation: pulse 1.8s ease-in-out infinite;
}

.session-main {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: baseline;
  gap: 5px;
}

.session-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--text-xs);
  font-weight: 500;
  color: var(--t1);
}

.session-item.is-active .session-title {
  font-weight: 600;
  color: var(--ac2);
}

:global([data-theme="light"]) .session-item.is-active .session-title {
  color: var(--ac);
}

.session-count {
  flex-shrink: 0;
  font-size: var(--text-xxs);
  font-family: var(--font-tabular);
  color: var(--t3);
}

.session-time {
  flex-shrink: 0;
  font-size: var(--text-xxs);
  font-family: var(--font-tabular);
  color: var(--t3);
  white-space: nowrap;
  transition: opacity .12s ease;
}

.session-hover-actions {
  position: absolute;
  right: 4px;
  top: 50%;
  transform: translateY(-50%);
  display: flex;
  align-items: center;
  gap: 2px;
  padding-left: 14px;
  border-radius: var(--r-sm);
  opacity: 0;
  pointer-events: none;
  background: linear-gradient(90deg, transparent, var(--bg4) 24%);
  transition: opacity .12s ease;
}

:global([data-theme="light"]) .session-hover-actions {
  background: linear-gradient(90deg, transparent, var(--bg) 24%);
}

.session-item.is-active .session-hover-actions {
  background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--ac) 14%, var(--bg3)) 24%);
}

.session-item:hover .session-time,
.session-item:focus-within .session-time {
  opacity: 0;
}

.session-item:hover .session-hover-actions,
.session-item:focus-within .session-hover-actions {
  opacity: 1;
  pointer-events: auto;
}

.session-confirm-actions {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 2px;
}

.row-icon-btn {
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--t2);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background .12s ease, color .12s ease;
}

.row-icon-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--t1) 10%, transparent);
  color: var(--t1);
}

.row-icon-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.row-icon-btn--danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--red) 14%, transparent);
  color: var(--red);
}

.row-icon-btn--confirm {
  background: color-mix(in srgb, var(--red) 16%, transparent);
  color: var(--red);
}

.row-icon-btn--confirm:hover:not(:disabled) {
  background: var(--red);
  color: var(--t-inv);
}

.rename-input {
  flex: 1;
  min-width: 0;
  height: 26px;
  padding: 0 7px;
  border-radius: var(--r-xs);
  border: 1px solid var(--bd-f);
  background: var(--bg-in);
  color: var(--t1);
  font: inherit;
  font-size: var(--text-xs);
  outline: none;
}

.is-spin {
  animation: spin 1s linear infinite;
}

@media (hover: none) {
  .session-time {
    display: none;
  }
  .session-hover-actions {
    position: static;
    transform: none;
    padding-left: 0;
    opacity: 1;
    pointer-events: auto;
    background: transparent !important;
  }
}

.drawer-slide-enter-active,
.drawer-slide-leave-active {
  transition: opacity .18s ease;
}

.drawer-slide-enter-active .session-drawer,
.drawer-slide-leave-active .session-drawer {
  transition: transform .22s cubic-bezier(.22, 1, .36, 1);
}

.drawer-slide-enter-from,
.drawer-slide-leave-to {
  opacity: 0;
}

.drawer-slide-enter-from .session-drawer,
.drawer-slide-leave-to .session-drawer {
  transform: translateX(-100%);
}

@media (prefers-reduced-motion: reduce) {
  .running-dot {
    animation: none;
  }
  .drawer-slide-enter-active,
  .drawer-slide-leave-active,
  .drawer-slide-enter-active .session-drawer,
  .drawer-slide-leave-active .session-drawer {
    transition: none;
  }
}
</style>
