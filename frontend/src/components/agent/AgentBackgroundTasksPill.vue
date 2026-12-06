<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { autoUpdate, flip, offset, shift, useFloating } from '@floating-ui/vue'
import MsIcon from '@/components/ui/MsIcon.vue'
import { useEscapeLayer } from '@/composables/useEscapeStack'
import { usePopoverDismiss } from '@/composables/usePopoverDismiss'
import { useToast } from '@/composables/useToast'
import {
  formatTaskElapsed,
  tailLines,
  useBackgroundTaskPanel,
} from '@/composables/agent/useBackgroundTaskPanel'
import type { IconName } from '@/config/icon-codepoints'
import { useAgentStore } from '@/stores/agent'
import type { AgentBackgroundTask, AgentBackgroundTaskKind } from '@/types/agent'

defineOptions({ name: 'AgentBackgroundTasksPill' })

const emit = defineEmits<{
  autoClosed: []
}>()

const { locale } = useI18n({ useScope: 'global' })
const isZh = computed(() => String(locale.value || '').toLowerCase().startsWith('zh'))
const agentStore = useAgentStore()
const { toast } = useToast({ scope: 'agent' })

const anchorRef = ref<HTMLElement | null>(null)
const panelRef = ref<HTMLElement | null>(null)
const backBtnRef = ref<HTMLButtonElement | null>(null)
const shellOutputRef = ref<HTMLElement | null>(null)
const rowElById = new Map<string, HTMLElement>()

function setRowEl(taskId: string, el: unknown) {
  if (el instanceof HTMLElement) rowElById.set(taskId, el)
  else rowElById.delete(taskId)
}

const panel = useBackgroundTaskPanel({
  sessionId: () => agentStore.activeSessionId,
  tasks: () => agentStore.activeBackgroundTasks,
  fetchLiveStatus: (taskId) => agentStore.fetchLiveTaskStatus(taskId),
  cancelTask: (taskId) => agentStore.cancelBackgroundTask(taskId),
  onAutoClosed: () => emit('autoClosed'),
})

const { floatingStyles, isPositioned, update: updateFloatingPosition } = useFloating(anchorRef, panelRef, {
  placement: 'top-start',
  strategy: 'fixed',
  whileElementsMounted: autoUpdate,
  middleware: [
    offset(8),
    flip({ padding: 8 }),
    shift({ padding: 8 }),
  ],
})

const popoverStyle = computed(() => ({
  ...floatingStyles.value,
  visibility: isPositioned.value ? ('visible' as const) : ('hidden' as const),
}))

// Close teleported popover immediately if the host widget collapses (v-show hides the anchor).
watch(
  () => agentStore.open,
  (isOpen) => {
    if (!isOpen && panel.open.value) {
      panel.closePanel()
    }
  },
)

// Keep floating position aligned and manage focus across list <-> detail transitions (OpenCode activity-chips.tsx).
watch(
  () => [panel.open.value, panel.view.value, panel.selectedId.value] as const,
  async ([isOpen, nextView], [, prevView, prevSelectedId]) => {
    if (!isOpen) return
    await nextTick()
    updateFloatingPosition()
    if (nextView === 'detail') {
      backBtnRef.value?.focus()
    } else if (prevView === 'detail') {
      const targetRow = (prevSelectedId && rowElById.get(prevSelectedId))
        || panelRef.value?.querySelector<HTMLElement>('[role="menuitem"]')
      targetRow?.focus()
    }
  },
)

// When a task finishes while focus was on the Stop button in detail view, keep focus on the Back button.
watch(
  () => panel.detailStage.value,
  async (stage) => {
    if (stage !== 'ended' || !panel.open.value || panel.view.value !== 'detail') return
    await nextTick()
    const active = document.activeElement
    if (!active || active === document.body || !active.isConnected) {
      backBtnRef.value?.focus()
    }
  },
)

useEscapeLayer({
  priority: 'popover',
  enabled: () => panel.open.value,
  elements: () => [anchorRef.value, panelRef.value],
  onEscape: () => {
    if (panel.view.value === 'detail') {
      panel.backToList()
    } else {
      panel.closePanel()
    }
  },
})

usePopoverDismiss({
  enabled: () => panel.open.value,
  elements: () => [anchorRef.value, panelRef.value],
  onDismiss: () => panel.closePanel(),
})

const KIND_ORDER: AgentBackgroundTaskKind[] = [
  'shell',
  'generation',
  'interrogate',
  'preprocess',
  'download',
  'plugin_queue',
  'comfyui_ready',
]

function kindIcon(kind: AgentBackgroundTaskKind): IconName {
  switch (kind) {
    case 'shell': return 'terminal'
    case 'generation':
    case 'interrogate':
    case 'preprocess': return 'image'
    case 'download': return 'download'
    case 'plugin_queue': return 'extension'
    case 'comfyui_ready': return 'restart_alt'
  }
}

function kindShortLabel(kind: AgentBackgroundTaskKind): string {
  const zh = isZh.value
  switch (kind) {
    case 'shell': return zh ? '终端' : 'Shell'
    case 'generation': return zh ? '生图' : 'Generate'
    case 'interrogate': return zh ? '反推' : 'Tagging'
    case 'preprocess': return zh ? '预处理' : 'Preprocess'
    case 'download': return zh ? '下载' : 'Download'
    case 'plugin_queue': return zh ? '插件' : 'Plugin'
    case 'comfyui_ready': return zh ? '重启' : 'Restart'
  }
}

function formatGroupSegment(kind: AgentBackgroundTaskKind, count: number): string {
  const zh = isZh.value
  if (zh) return `${count} 个${kindShortLabel(kind)}`
  switch (kind) {
    case 'shell': return count === 1 ? '1 shell' : `${count} shells`
    case 'generation': return count === 1 ? '1 generation' : `${count} generations`
    case 'interrogate': return count === 1 ? '1 tagging job' : `${count} tagging jobs`
    case 'preprocess': return count === 1 ? '1 preprocess job' : `${count} preprocess jobs`
    case 'download': return count === 1 ? '1 download' : `${count} downloads`
    case 'plugin_queue': return count === 1 ? '1 plugin task' : `${count} plugin tasks`
    case 'comfyui_ready': return count === 1 ? '1 restart' : `${count} restarts`
  }
}

const summarySegments = computed<string[]>(() => {
  const counts = new Map<AgentBackgroundTaskKind, number>()
  const list = agentStore.activeBackgroundTasks
  if (list.length > 0) {
    for (const t of list) {
      counts.set(t.kind, (counts.get(t.kind) ?? 0) + 1)
    }
  } else if (panel.activeDetailTask.value) {
    counts.set(panel.activeDetailTask.value.kind, 1)
  }
  const out: string[] = []
  for (const k of KIND_ORDER) {
    const n = counts.get(k) ?? 0
    if (n > 0) out.push(formatGroupSegment(k, n))
  }
  return out
})

const summaryPrefix = computed(() =>
  summarySegments.value.length > 1
    ? `${summarySegments.value.slice(0, -1).join(' · ')} · `
    : '',
)

const summaryTail = computed(() =>
  summarySegments.value[summarySegments.value.length - 1] ?? '',
)

function taskTitle(task: AgentBackgroundTask): string {
  if (task.kind === 'shell' && task.command) return task.command.trim()
  return task.label || task.id
}

function taskElapsed(task: AgentBackgroundTask): string {
  const endAt = task.status === 'running'
    ? panel.now.value
    : (task.finished_at ?? (task.started_at + (task.duration_ms ?? 0)))
  return formatTaskElapsed(task.started_at, endAt)
}

const detailTask = computed(() => panel.liveStatus.value ?? panel.activeDetailTask.value)

const detailShellTail = computed(() => {
  const live = panel.liveStatus.value
  if (!live || live.kind !== 'shell') return ''
  return tailLines(live.output_tail || '', 14)
})

const detailProgressRows = computed<Array<{ label: string; value: string }>>(() => {
  const live = panel.liveStatus.value
  if (!live || live.kind === 'shell') return []
  const rows: Array<{ label: string; value: string }> = []
  const zh = isZh.value
  if (live.summary) {
    rows.push({ label: zh ? '状态' : 'Status', value: live.summary })
  }
  const extra = live.live
  if (extra && typeof extra === 'object') {
    const obj = extra as Record<string, unknown>
    if (typeof obj.progress === 'number') {
      rows.push({ label: zh ? '进度' : 'Progress', value: `${Math.round(obj.progress)}%` })
    } else if (obj.progress && typeof obj.progress === 'object') {
      const p = obj.progress as Record<string, unknown>
      if (typeof p.percent === 'number') {
        rows.push({ label: zh ? '进度' : 'Progress', value: `${Math.round(p.percent)}%` })
      }
    }
    if (typeof obj.speed === 'string' && obj.speed) {
      rows.push({ label: zh ? '速度' : 'Speed', value: obj.speed })
    }
    if (typeof obj.done_count === 'number' && typeof obj.total_count === 'number') {
      rows.push({ label: zh ? '队列' : 'Queue', value: `${obj.done_count} / ${obj.total_count}` })
    }
    if (typeof obj.class_type === 'string' && obj.class_type) {
      rows.push({ label: zh ? '当前节点' : 'Node', value: obj.class_type })
    }
  }
  return rows
})

const endedBadge = computed<{ text: string; tone: 'ok' | 'danger' | 'muted' } | null>(() => {
  if (panel.detailStage.value !== 'ended') return null
  const task = detailTask.value
  if (!task) return null
  const zh = isZh.value
  if (task.status === 'done') {
    return { text: zh ? '已完成' : 'Completed', tone: 'ok' }
  }
  if (task.status === 'cancelled') {
    return { text: zh ? '已停止' : 'Stopped', tone: 'muted' }
  }
  if (task.status === 'lost') {
    return { text: zh ? '已失联' : 'Lost', tone: 'muted' }
  }
  if (typeof task.exit_code === 'number' && task.exit_code !== 0) {
    return { text: zh ? `退出码 ${task.exit_code}` : `Exit ${task.exit_code}`, tone: 'danger' }
  }
  return { text: zh ? '失败' : 'Failed', tone: 'danger' }
})

watch(detailShellTail, async () => {
  if (panel.view.value !== 'detail') return
  await nextTick()
  const el = shellOutputRef.value
  if (el) el.scrollTop = el.scrollHeight
})

async function onStopClick(taskId: string, event?: Event) {
  event?.stopPropagation()
  const res = await panel.stopTask(taskId)
  if (!res.ok) {
    toast(res.error || (isZh.value ? '停止后台任务失败' : 'Failed to stop task'), 'error')
  }
}
</script>

<template>
  <div v-if="panel.visibleCount.value > 0" class="bg-tasks-lane">
    <div class="bg-tasks-lane__inner">
      <button
        ref="anchorRef"
        type="button"
        class="bg-tasks-pill"
        :class="{ 'is-open': panel.open.value, 'is-entering': panel.shouldAnimateEnter.value }"
        :aria-expanded="panel.open.value"
        @click="panel.togglePanel()"
      >
        <span class="bg-radar" aria-hidden="true">
          <span class="bg-radar__ring" />
          <span class="bg-radar__core" />
        </span>
        <span class="bg-tasks-pill__text">
          <span v-if="summaryPrefix" class="bg-tasks-pill__prefix">{{ summaryPrefix }}</span>
          <span class="bg-tasks-pill__tail">{{ summaryTail }}</span>
        </span>
      </button>
    </div>

    <Teleport to="body">
      <div
        v-if="panel.open.value"
        ref="panelRef"
        class="bg-tasks-popover"
        :class="`bg-tasks-popover--${panel.view.value}`"
        :style="popoverStyle"
        data-agent-takeover-allow
        role="dialog"
        :aria-label="isZh ? '后台任务' : 'Background tasks'"
      >
        <!-- List View -->
        <div v-if="panel.view.value === 'list'" class="bg-tasks-list" role="menu" data-scrollable>
          <div
            v-for="task in agentStore.activeBackgroundTasks"
            :key="task.id"
            :ref="el => setRowEl(task.id, el)"
            class="bg-task-row"
            :class="{ 'is-stopping': panel.isStopping(task.id) }"
            role="menuitem"
            tabindex="0"
            @click="panel.selectTask(task)"
            @keydown.enter.prevent="panel.selectTask(task)"
            @keydown.space.prevent="panel.selectTask(task)"
            @keydown.delete.prevent="onStopClick(task.id)"
            @keydown.backspace.prevent="onStopClick(task.id)"
          >
            <MsIcon :name="kindIcon(task.kind)" size="xxs" class="bg-task-row__icon" />
            <span class="bg-task-row__kind">{{ kindShortLabel(task.kind) }}</span>
            <span
              class="bg-task-row__title"
              :class="{ 'is-mono': task.kind === 'shell' }"
              :title="taskTitle(task)"
            >
              {{ taskTitle(task) }}
            </span>

            <div class="bg-task-row__end">
              <span class="bg-task-row__elapsed">{{ taskElapsed(task) }}</span>
              <button
                type="button"
                class="bg-task-row__stop"
                tabindex="-1"
                :disabled="panel.isStopping(task.id)"
                :aria-busy="panel.isStopping(task.id)"
                :title="isZh ? '停止任务' : 'Stop task'"
                :aria-label="isZh ? '停止任务' : 'Stop task'"
                @pointerdown.prevent.stop
                @pointerup.stop
                @click.stop="onStopClick(task.id, $event)"
              >
                <MsIcon
                  :name="panel.isStopping(task.id) ? 'progress_activity' : 'stop'"
                  size="xxs"
                  :class="{ 'is-spin': panel.isStopping(task.id) }"
                />
              </button>
            </div>
          </div>
        </div>

        <!-- In-place Detail View -->
        <div v-else-if="detailTask" class="bg-task-detail">
          <div class="bg-task-detail__hdr">
            <button
              ref="backBtnRef"
              type="button"
              class="bg-task-detail__back"
              :title="isZh ? '返回列表' : 'Back to list'"
              :aria-label="isZh ? '返回列表' : 'Back to list'"
              @click="panel.backToList()"
            >
              <MsIcon name="arrow_back" size="xxs" />
            </button>

            <span
              class="bg-task-detail__title"
              :class="{ 'is-mono': detailTask.kind === 'shell' }"
              :title="taskTitle(detailTask)"
            >
              {{ taskTitle(detailTask) }}
            </span>

            <span class="bg-task-detail__elapsed">{{ taskElapsed(detailTask) }}</span>

            <span
              v-if="endedBadge"
              class="bg-task-detail__badge"
              :class="`is-${endedBadge.tone}`"
            >
              {{ endedBadge.text }}
            </span>

            <button
              v-else
              type="button"
              class="bg-task-detail__stop"
              :disabled="panel.isStopping(detailTask.id) || panel.detailStage.value === 'ending'"
              :aria-busy="panel.isStopping(detailTask.id) || panel.detailStage.value === 'ending'"
              :title="isZh ? '停止任务' : 'Stop task'"
              :aria-label="isZh ? '停止任务' : 'Stop task'"
              @click="onStopClick(detailTask.id, $event)"
            >
              <MsIcon
                :name="(panel.isStopping(detailTask.id) || panel.detailStage.value === 'ending') ? 'progress_activity' : 'stop'"
                size="xxs"
                :class="{ 'is-spin': panel.isStopping(detailTask.id) || panel.detailStage.value === 'ending' }"
              />
              <span>{{ isZh ? '停止' : 'Stop' }}</span>
            </button>
          </div>

          <div
            v-if="detailTask.kind === 'shell'"
            ref="shellOutputRef"
            class="bg-task-detail__terminal"
            data-scrollable
          >
            <pre><code>{{ detailShellTail || (panel.detailLoading.value ? (isZh ? '正在获取输出…' : 'Loading output…') : (isZh ? '(暂无输出)' : '(No output yet)')) }}</code></pre>
          </div>

          <div v-else class="bg-task-detail__info" data-scrollable>
            <div v-if="detailProgressRows.length === 0" class="bg-task-detail__empty">
              {{ detailTask.summary || (isZh ? '正在后台运行中…' : 'Running in background…') }}
            </div>
            <div
              v-for="(item, idx) in detailProgressRows"
              :key="idx"
              class="bg-task-detail__kv"
            >
              <span class="bg-task-detail__k">{{ item.label }}</span>
              <span class="bg-task-detail__v">{{ item.value }}</span>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.bg-tasks-lane {
  /* Port of OpenCode SessionComposerLane: floats out of flow right above the composer dock
     so tasks appearing/disappearing never resize the dock or jump the message timeline. */
  position: absolute;
  left: 0;
  right: 0;
  bottom: 100%;
  z-index: 15;
  padding: 0 16px 8px;
  pointer-events: none;
}

.bg-tasks-lane__inner {
  width: 100%;
  max-width: var(--agent-chat-max-w, 100%);
  margin: 0 auto;
  display: flex;
  align-items: flex-end;
  justify-content: flex-start;
  gap: 8px;
}

.bg-tasks-pill {
  pointer-events: auto;
  height: 32px;
  max-width: 100%;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 0 10px 0 8px;
  border: 1px solid color-mix(in srgb, var(--bd) 85%, transparent);
  border-radius: var(--r-md);
  background: var(--bg3);
  color: var(--t2);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.22);
  font: inherit;
  font-size: var(--text-xs);
  line-height: 1;
  cursor: pointer;
  transition: background 0.14s ease, border-color 0.14s ease;
}

:global([data-theme="light"]) .bg-tasks-pill {
  border-color: var(--bd);
  box-shadow: var(--sh);
}

.bg-tasks-pill:hover,
.bg-tasks-pill.is-open {
  background: var(--bg4);
  border-color: color-mix(in srgb, var(--ac) 40%, var(--bd));
}

:global([data-theme="light"]) .bg-tasks-pill:hover,
:global([data-theme="light"]) .bg-tasks-pill.is-open {
  background: var(--bg);
}

@media (max-width: 767px) {
  .bg-tasks-lane {
    padding: 0 10px 8px;
  }
}

.bg-tasks-pill.is-entering {
  animation: bg-pill-fade-in 0.15s ease-out;
}

@keyframes bg-pill-fade-in {
  from { opacity: 0; transform: translateY(3px); }
  to { opacity: 1; transform: translateY(0); }
}

.bg-radar {
  position: relative;
  width: 12px;
  height: 12px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.bg-radar__core {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--ac2, var(--ac));
}

.bg-radar__ring {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  border: 1.5px solid var(--ac2, var(--ac));
  opacity: 0.7;
  animation: bg-radar-pulse 1.8s ease-out infinite;
}

@keyframes bg-radar-pulse {
  0% { transform: scale(0.5); opacity: 0.75; }
  100% { transform: scale(1.35); opacity: 0; }
}

.bg-tasks-pill__text {
  display: inline-flex;
  align-items: baseline;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
}

.bg-tasks-pill__prefix {
  flex-shrink: 0;
  color: var(--t3);
}

.bg-tasks-pill__tail {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--t1);
  font-weight: 500;
}

@media (hover: none) {
  .bg-tasks-pill {
    min-height: 40px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .bg-radar__ring,
  .bg-tasks-pill.is-entering {
    animation: none;
  }
}
</style>

<style>
.bg-tasks-popover {
  z-index: var(--z-popover, 700);
  border-radius: var(--r-lg);
  border: 1px solid color-mix(in srgb, var(--bd) 85%, transparent);
  background: var(--bg3);
  color: var(--t1);
  box-shadow: var(--sh);
  padding: 4px;
  animation: bg-popover-in 0.15s ease-out;
}

[data-theme="light"] .bg-tasks-popover {
  border-color: var(--bd);
  box-shadow: 0 12px 32px color-mix(in srgb, var(--t1) 10%, transparent), var(--sh);
}

@keyframes bg-popover-in {
  from { opacity: 0; transform: translateY(4px) scale(0.98); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}

.bg-tasks-popover--list {
  min-width: 248px;
  max-width: min(360px, calc(100vw - 24px));
}

.bg-tasks-popover--detail {
  width: min(540px, calc(100vw - 24px));
}

.bg-tasks-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 260px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.bg-task-row {
  display: grid;
  grid-template-columns: 16px auto minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 6px;
  min-height: 28px;
  padding: 2px 6px;
  border-radius: var(--r-sm);
  font-size: var(--text-xs);
  cursor: pointer;
  transition: background 0.12s ease;
}

.bg-task-row:hover,
.bg-task-row:focus-visible {
  background: var(--bg4);
  outline: none;
}

[data-theme="light"] .bg-task-row:hover,
[data-theme="light"] .bg-task-row:focus-visible {
  background: var(--bg);
}

.bg-task-row__icon {
  color: var(--t3);
  flex-shrink: 0;
}

.bg-task-row__kind {
  color: var(--t3);
  font-size: 12px;
  white-space: nowrap;
}

.bg-task-row__title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--t1);
}

.bg-task-row__title.is-mono {
  font-family: var(--font-mono);
  font-size: 12px;
}

.bg-task-row__end {
  display: grid;
  align-items: center;
  justify-items: end;
}

.bg-task-row__elapsed,
.bg-task-row__stop {
  grid-area: 1 / 1;
}

.bg-task-row__elapsed {
  font-family: var(--font-tabular);
  font-variant-numeric: tabular-nums;
  font-size: 11.5px;
  color: var(--t3);
  white-space: nowrap;
}

.bg-task-row__stop {
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 5px;
  background: color-mix(in srgb, var(--red) 14%, transparent);
  color: var(--red);
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.12s ease, background 0.12s ease;
}

.bg-task-row:hover .bg-task-row__elapsed,
.bg-task-row:focus-within .bg-task-row__elapsed,
.bg-task-row.is-stopping .bg-task-row__elapsed {
  opacity: 0;
}

.bg-task-row:hover .bg-task-row__stop,
.bg-task-row:focus-within .bg-task-row__stop,
.bg-task-row.is-stopping .bg-task-row__stop {
  opacity: 1;
  pointer-events: auto;
}

.bg-task-row__stop:hover:not(:disabled) {
  background: var(--red);
  color: var(--t-inv);
}

.bg-task-row__stop:disabled {
  cursor: wait;
  opacity: 0.85;
}

@media (hover: none) {
  .bg-task-row {
    min-height: 44px;
  }
  .bg-task-row__end {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .bg-task-row__elapsed,
  .bg-task-row__stop {
    grid-area: auto;
    opacity: 1;
    pointer-events: auto;
  }
  .bg-task-row__stop {
    width: 34px;
    height: 34px;
  }
}

.bg-task-detail {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 2px;
}

.bg-task-detail__hdr {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  min-width: 0;
}

.bg-task-detail__back {
  width: 26px;
  height: 26px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--t2);
  cursor: pointer;
}

.bg-task-detail__back:hover {
  background: var(--bg4);
  color: var(--t1);
}

[data-theme="light"] .bg-task-detail__back:hover {
  background: var(--bg);
}

.bg-task-detail__title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--t1);
}

.bg-task-detail__title.is-mono {
  font-family: var(--font-mono);
  font-size: 12px;
}

.bg-task-detail__elapsed {
  flex-shrink: 0;
  font-family: var(--font-tabular);
  font-variant-numeric: tabular-nums;
  font-size: 11.5px;
  color: var(--t3);
}

.bg-task-detail__stop {
  flex-shrink: 0;
  height: 24px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 8px;
  border: 1px solid color-mix(in srgb, var(--red) 35%, transparent);
  border-radius: 6px;
  background: color-mix(in srgb, var(--red) 12%, transparent);
  color: var(--red);
  font: inherit;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}

.bg-task-detail__stop:hover:not(:disabled) {
  background: var(--red);
  color: var(--t-inv);
}

.bg-task-detail__stop:disabled {
  opacity: 0.65;
  cursor: wait;
}

.bg-task-detail__badge {
  flex-shrink: 0;
  padding: 2px 7px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.3;
}

.bg-task-detail__badge.is-ok {
  background: color-mix(in srgb, var(--green) 14%, transparent);
  color: var(--green);
}

.bg-task-detail__badge.is-danger {
  background: color-mix(in srgb, var(--red) 14%, transparent);
  color: var(--red);
}

.bg-task-detail__badge.is-muted {
  background: color-mix(in srgb, var(--bd) 45%, transparent);
  color: var(--t2);
}

.bg-task-detail__terminal {
  max-height: 240px;
  overflow-y: auto;
  overscroll-behavior: contain;
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, var(--bd) 65%, transparent);
  background: var(--bg-in);
  padding: 8px 10px;
}

.bg-task-detail__terminal pre {
  margin: 0;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.5;
  color: var(--t1);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.bg-task-detail__info {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 220px;
  overflow-y: auto;
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, var(--bd) 65%, transparent);
  background: var(--bg-in);
  padding: 8px 10px;
  font-size: 12px;
}

.bg-task-detail__empty {
  color: var(--t2);
  line-height: 1.5;
}

.bg-task-detail__kv {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr);
  gap: 8px;
  align-items: baseline;
}

.bg-task-detail__k {
  color: var(--t3);
  font-size: 11.5px;
}

.bg-task-detail__v {
  color: var(--t1);
  word-break: break-word;
  line-height: 1.45;
}

@media (prefers-reduced-motion: reduce) {
  .bg-tasks-popover {
    animation: none;
  }
}
</style>
