import { computed, onBeforeUnmount, reactive, ref, watch, type ComputedRef, type MaybeRefOrGetter, toValue } from 'vue'
import type { AgentBackgroundTask, AgentLiveTaskStatus } from '@/types/agent'

const STOP_TIMEOUT_MS = 10_000
const ENDING_SETTLE_TIMEOUT_MS = 5_000
const SHELL_POLL_MS = 1_000
const JOB_POLL_MS = 1_500
const MAX_LIVE_CACHE = 32

// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE_RE = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1B\\))/g

export function stripAnsi(text: string): string {
  if (!text) return ''
  return text.replace(ANSI_ESCAPE_RE, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

export function tailLines(text: string, maxLines = 14): string {
  const clean = stripAnsi(text)
  if (!clean) return ''
  const lines = clean.split('\n')
  if (lines.length > 1 && lines[lines.length - 1] === '') {
    lines.pop()
  }
  if (lines.length <= maxLines) return lines.join('\n')
  return lines.slice(-maxLines).join('\n')
}

export function formatTaskElapsed(startedAt: number, endAt: number): string {
  const totalSec = Math.max(0, Math.floor((endAt - startedAt) / 1000))
  if (totalSec < 60) return `${totalSec}s`
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  if (mins < 60) return `${mins}m ${String(secs).padStart(2, '0')}s`
  const hrs = Math.floor(mins / 60)
  const remMins = mins % 60
  return `${hrs}h ${String(remMins).padStart(2, '0')}m`
}

export type BackgroundPanelView = 'list' | 'detail'
export type DetailStage = 'live' | 'ending' | 'ended'

export interface UseBackgroundTaskPanelOptions {
  sessionId: MaybeRefOrGetter<string | null>
  tasks: MaybeRefOrGetter<readonly AgentBackgroundTask[]>
  fetchLiveStatus: (taskId: string) => Promise<AgentLiveTaskStatus | null>
  cancelTask: (taskId: string) => Promise<{ ok: boolean; error?: string }>
  onAutoClosed?: () => void
}

/**
 * Port of OpenCode's `shell-panel-machine.ts`:
 * - Single pill popover switching cleanly between `list` and in-place `detail`
 * - Cross-open/close `stopping` lock with 10s safety timeout
 * - `ending -> ended` retention when a task finishes while open in detail view
 * - Single 1s elapsed timer only while popover is open with running tasks
 */
export function useBackgroundTaskPanel(options: UseBackgroundTaskPanelOptions) {
  const open = ref(false)
  const view = ref<BackgroundPanelView>('list')
  const selectedId = ref<string | null>(null)
  const heldTask = ref<AgentBackgroundTask | null>(null)
  const detailStage = ref<DetailStage>('live')
  const liveStatus = ref<AgentLiveTaskStatus | null>(null)
  const detailLoading = ref(false)
  const now = ref(Date.now())
  const shouldAnimateEnter = ref(false)

  // Task id -> cached live snapshot so reopening or switching detail avoids flashing empty output.
  const liveCache = new Map<string, AgentLiveTaskStatus>()

  function cacheLiveStatus(taskId: string, status: AgentLiveTaskStatus) {
    liveCache.delete(taskId)
    liveCache.set(taskId, status)
    while (liveCache.size > MAX_LIVE_CACHE) {
      const oldest = liveCache.keys().next().value
      if (oldest === undefined) break
      liveCache.delete(oldest)
    }
  }

  // Task id -> monotonic stopping attempt token (survives panel close/reopen)
  const stoppingAttempts = reactive<Record<string, number>>({})
  const stopTimers = new Map<string, ReturnType<typeof setTimeout>>()
  let tickTimer: ReturnType<typeof setInterval> | null = null
  let pollTimer: ReturnType<typeof setTimeout> | null = null
  let endingTimer: ReturnType<typeof setTimeout> | null = null
  let pollAttempt = 0
  let lastSessionId: string | null = null
  let prevTaskCount = 0

  const runningTasks: ComputedRef<readonly AgentBackgroundTask[]> = computed(() => toValue(options.tasks))

  const activeDetailTask = computed<AgentBackgroundTask | null>(() => {
    const id = selectedId.value
    if (!id) return null
    const live = runningTasks.value.find(t => t.id === id)
    if (live) return live
    if (heldTask.value && heldTask.value.id === id) return heldTask.value
    return null
  })

  const visibleCount = computed(() => {
    const running = runningTasks.value.length
    if (running > 0) return running
    if (open.value && view.value === 'detail' && heldTask.value) return 1
    return 0
  })

  function clearPoll() {
    if (pollTimer) {
      clearTimeout(pollTimer)
      pollTimer = null
    }
  }

  function clearEndingTimer() {
    if (endingTimer) {
      clearTimeout(endingTimer)
      endingTimer = null
    }
  }

  function stopTicker() {
    if (tickTimer) {
      clearInterval(tickTimer)
      tickTimer = null
    }
  }

  function syncTicker() {
    const needsTick = open.value && (
      runningTasks.value.length > 0
      || (view.value === 'detail' && detailStage.value !== 'ended')
    )
    if (needsTick) {
      now.value = Date.now()
      if (!tickTimer) {
        tickTimer = setInterval(() => {
          now.value = Date.now()
        }, 1000)
      }
    } else {
      stopTicker()
    }
  }

  function clearStopping(taskId: string) {
    delete stoppingAttempts[taskId]
    const timer = stopTimers.get(taskId)
    if (timer) {
      clearTimeout(timer)
      stopTimers.delete(taskId)
    }
  }

  function isStopping(taskId: string): boolean {
    return stoppingAttempts[taskId] !== undefined
  }

  function releaseHeldDetail() {
    clearPoll()
    clearEndingTimer()
    pollAttempt += 1
    view.value = 'list'
    selectedId.value = null
    heldTask.value = null
    detailStage.value = 'live'
    liveStatus.value = null
    detailLoading.value = false
  }

  function openPanel() {
    if (visibleCount.value === 0) return
    releaseHeldDetail()
    open.value = true
    now.value = Date.now()
    syncTicker()
  }

  function closePanel() {
    if (!open.value) return
    open.value = false
    releaseHeldDetail()
    stopTicker()
  }

  function togglePanel() {
    if (open.value) closePanel()
    else openPanel()
  }

  function backToList() {
    releaseHeldDetail()
    if (runningTasks.value.length === 0) {
      open.value = false
      stopTicker()
      options.onAutoClosed?.()
    } else {
      syncTicker()
    }
  }

  async function pollDetailOnce(taskId: string, token: number, isFinalSettle = false) {
    const fetched = await options.fetchLiveStatus(taskId)
    if (token !== pollAttempt || selectedId.value !== taskId || !open.value) return
    detailLoading.value = false
    if (fetched) {
      cacheLiveStatus(taskId, fetched)
      liveStatus.value = fetched
      if (fetched.status !== 'running') {
        heldTask.value = fetched
        detailStage.value = 'ended'
        clearEndingTimer()
        clearPoll()
        clearStopping(taskId)
        syncTicker()
        return
      }
    }
    if (isFinalSettle) {
      detailStage.value = 'ended'
      clearEndingTimer()
      clearPoll()
      syncTicker()
      return
    }
    const kind = liveStatus.value?.kind ?? activeDetailTask.value?.kind ?? 'shell'
    const delay = kind === 'shell' ? SHELL_POLL_MS : JOB_POLL_MS
    clearPoll()
    pollTimer = setTimeout(() => {
      void pollDetailOnce(taskId, token, false)
    }, delay)
  }

  function selectTask(task: AgentBackgroundTask) {
    clearPoll()
    clearEndingTimer()
    pollAttempt += 1
    const token = pollAttempt
    selectedId.value = task.id
    heldTask.value = { ...task }
    detailStage.value = task.status === 'running' ? 'live' : 'ended'
    const cached = liveCache.get(task.id) ?? null
    liveStatus.value = cached
    detailLoading.value = cached === null
    view.value = 'detail'
    open.value = true
    syncTicker()
    void pollDetailOnce(task.id, token, task.status !== 'running')
  }

  async function stopTask(taskId: string): Promise<{ ok: boolean; error?: string }> {
    if (isStopping(taskId)) return { ok: true }
    const attempt = (stoppingAttempts[taskId] ?? 0) + 1
    stoppingAttempts[taskId] = attempt
    const prevTimer = stopTimers.get(taskId)
    if (prevTimer) clearTimeout(prevTimer)
    stopTimers.set(
      taskId,
      setTimeout(() => {
        if (stoppingAttempts[taskId] === attempt) {
          clearStopping(taskId)
        }
      }, STOP_TIMEOUT_MS),
    )

    try {
      const res = await options.cancelTask(taskId)
      if (!res.ok) {
        if (stoppingAttempts[taskId] === attempt) clearStopping(taskId)
      }
      return res
    } catch (e: unknown) {
      if (stoppingAttempts[taskId] === attempt) clearStopping(taskId)
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  }

  // Track session changes to suppress entrance fade when switching into a session with existing tasks.
  watch(
    () => toValue(options.sessionId),
    (sid) => {
      if (sid === lastSessionId) return
      lastSessionId = sid
      closePanel()
      shouldAnimateEnter.value = false
      prevTaskCount = runningTasks.value.length
    },
    { immediate: true },
  )

  watch(
    runningTasks,
    (list) => {
      const ids = new Set(list.map(t => t.id))

      // Clean up stopping locks for tasks that have already left the running set.
      for (const taskId of Object.keys(stoppingAttempts)) {
        if (!ids.has(taskId)) clearStopping(taskId)
      }

      // First appearance fade only when transitioning 0 -> >0 inside the same session.
      if (prevTaskCount === 0 && list.length > 0) {
        shouldAnimateEnter.value = true
      } else if (list.length === 0) {
        shouldAnimateEnter.value = false
      }
      prevTaskCount = list.length

      // Keep detail view alive in `ending -> ended` when the inspected task finishes.
      if (open.value && view.value === 'detail' && selectedId.value) {
        const sid = selectedId.value
        const live = list.find(t => t.id === sid)
        if (live) {
          heldTask.value = { ...live }
        } else if (detailStage.value === 'live') {
          detailStage.value = 'ending'
          clearPoll()
          pollAttempt += 1
          const token = pollAttempt
          clearEndingTimer()
          endingTimer = setTimeout(() => {
            if (selectedId.value === sid && detailStage.value === 'ending') {
              detailStage.value = 'ended'
              syncTicker()
            }
          }, ENDING_SETTLE_TIMEOUT_MS)
          void pollDetailOnce(sid, token, true)
        }
      } else if (open.value && view.value === 'list' && list.length === 0) {
        open.value = false
        stopTicker()
        options.onAutoClosed?.()
      }

      syncTicker()
    },
    { deep: false },
  )

  onBeforeUnmount(() => {
    clearPoll()
    clearEndingTimer()
    stopTicker()
    for (const timer of stopTimers.values()) clearTimeout(timer)
    stopTimers.clear()
    liveCache.clear()
  })

  return {
    open,
    view,
    selectedId,
    activeDetailTask,
    detailStage,
    liveStatus,
    detailLoading,
    now,
    shouldAnimateEnter,
    visibleCount,
    isStopping,
    openPanel,
    closePanel,
    togglePanel,
    backToList,
    selectTask,
    stopTask,
  }
}
