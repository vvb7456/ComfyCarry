import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import { useApiFetch } from '@/composables/useApiFetch'

export interface BackgroundStopReason {
  code: string
  /** 上游 (ComfyUI / Provider) 的原文 */
  detail: string
  /** 我们自己判定的错误, 由前端翻译 (见 utils/apiError.ts) */
  error_key?: string
  error_params?: Record<string, unknown>
}

export interface BackgroundRunPolicy {
  max_iterations?: number
  min_free_disk_gb?: number
}

interface BackgroundRunResponse {
  state: 'idle' | 'running'
  iteration: number
  max_iterations: number
  started_at: number | null
  stop_reason: BackgroundStopReason | null
  stopped_comfyui?: boolean
}

const POLL_INTERVAL_MS = 5000
const API_BASE = '/api/generate/background'

/**
 * 手动停止后的「静默窗」。
 *
 * 停止会让后端 interrupt 当前 prompt, ComfyUI 随即发 execution_interrupted;
 * 而 /stop 的响应一回来本地 state 就已经是 idle 了 —— 两者谁先到是竞态,
 * 单靠 `state === 'running'` 守卫会时灵时不灵。用一个时间窗兜住这段。
 */
const STOP_QUIET_MS = 3000

export const useBackgroundRunStore = defineStore('backgroundRun', () => {
  const { get, post, postResult } = useApiFetch()

  const state = ref<'idle' | 'running'>('idle')
  const iteration = ref(0)
  const maxIterations = ref(0)
  const startedAt = ref<number | null>(null)
  const stopReason = ref<BackgroundStopReason | null>(null)

  let pollTimer: ReturnType<typeof setInterval> | null = null

  function apply(resp: BackgroundRunResponse) {
    state.value = resp.state
    iteration.value = resp.iteration
    maxIterations.value = resp.max_iterations
    startedAt.value = resp.started_at
    stopReason.value = resp.stop_reason
  }

  async function refresh() {
    // 5s 轮询: 失败静默 (状态由浮动条呈现, 不逐次弹错误)
    const d = await get<BackgroundRunResponse>(API_BASE, { silent: true })
    if (d) apply(d)
  }

  async function start(
    payload: Record<string, unknown>,
    policy: BackgroundRunPolicy,
    opts?: { silent?: boolean },
  ): Promise<{ ok: boolean; httpError?: boolean; error?: string }> {
    const res = await postResult<BackgroundRunResponse>(`${API_BASE}/start`, { payload, policy }, opts)
    if (!res.ok || !res.data) {
      return { ok: false, httpError: true, error: res.error || undefined }
    }
    apply(res.data)
    return { ok: res.data.state === 'running' }
  }

  /** 最近一次手动停止的时刻; 仅供 recentlyStopped() 判窗, 不需要响应式 */
  let stoppedAt = 0

  /** 是否处于停止后的静默窗内 —— 供 SSE 侧决定要不要抑制 toast */
  function recentlyStopped() {
    return Date.now() - stoppedAt < STOP_QUIET_MS
  }

  async function stopDetailed(): Promise<{ ok: boolean; stoppedComfyui: boolean }> {
    stoppedAt = Date.now()
    const d = await post<BackgroundRunResponse>(`${API_BASE}/stop`)
    if (!d) return { ok: false, stoppedComfyui: false }
    apply(d)
    return { ok: true, stoppedComfyui: Boolean(d.stopped_comfyui) }
  }

  /** @returns 是否成功停止 (非 2xx 已由 useApiFetch 提示) */
  async function stop(): Promise<boolean> {
    const res = await stopDetailed()
    return res.ok
  }

  async function dismiss() {
    const d = await post<BackgroundRunResponse>(`${API_BASE}/dismiss`)
    if (d) apply(d)
  }

  function startPolling() {
    if (pollTimer) return
    pollTimer = setInterval(() => {
      if (document.hidden) return
      refresh()
    }, POLL_INTERVAL_MS)
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
  }

  watch(state, (s) => {
    if (s === 'running') startPolling()
    else stopPolling()
  })

  function onVisibilityChange() {
    if (!document.hidden) refresh()
  }
  document.addEventListener('visibilitychange', onVisibilityChange)

  function dispose() {
    stopPolling()
    document.removeEventListener('visibilitychange', onVisibilityChange)
  }

  return {
    state,
    iteration,
    maxIterations,
    startedAt,
    stopReason,
    refresh,
    start,
    stop,
    stopDetailed,
    dismiss,
    dispose,
    recentlyStopped,
  }
})
