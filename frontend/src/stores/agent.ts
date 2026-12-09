import { defineStore } from 'pinia'
import { computed, ref, watch, type Ref } from 'vue'
import { useApiFetch, redirectToLogin } from '@/composables/useApiFetch'
import { useToast } from '@/composables/useToast'
import i18n from '@/i18n/vue-i18n'
import { executeUiTool, getTurnContextHint, refreshViews } from '@/services/agentBridge'
import { apiErrorText, httpStatusFallback } from '@/utils/apiError'
import {
  findCatalogModel,
  hasConfiguredAgentConfig,
  normalizeAgentConfig,
} from '@/utils/agentConfig'
import { playAgentSound, sendAgentNotification } from '@/utils/agentNotify'
import { revokeAttachmentPreview, revokeAttachmentPreviews } from '@/components/agent/agentImageUtils'
import {
  IDLE_TURN_PHASE,
  viewTurnPhase,
  type TurnPhaseView,
} from '@/composables/agent/turnPhaseMachine'
import {
  projectTimeline,
  type TimelineProjectionResult,
  type TimelineRow,
} from '@/composables/agent/timelineProjection'
import {
  classifyToolCategory,
  extractToolFilePath,
  getToolMeta,
} from '@/composables/agent/useToolRegistry'
import {
  createDefaultAgentConfig,
  getDefaultThinkingLevel,
  getSelectableThinkingLevels,
  normalizeAgentMode,
  type AgentAgentsMdResponse,
  type AgentBackgroundTask,
  type AgentBackgroundTaskKind,
  type AgentBackgroundTaskStatus,
  type AgentCatalogModel,
  type AgentConfig,
  type AgentContextStats,
  type AgentContextUsage,
  type AgentFileChangedEvent,
  type AgentFileDiff,
  type AgentFileDiffStatus,
  type AgentHealthResponse,
  type AgentImageAttachment,
  type AgentLiveTaskStatus,
  type AgentMessage,
  type AgentMode,
  type AgentModelCatalog,
  type AgentPendingConfirm,
  type AgentPendingQuestion,
  type AgentQuestionDraft,
  type AgentQuestionOption,
  type AgentQueueMode,
  type AgentQueuedItem,
  type AgentQueuedMessages,
  type AgentSessionDetail,
  type AgentSessionStatus,
  type AgentSessionSummary,
  type AgentSseEvent,
  type AgentStatusNotice,
  type AgentTakeoverState,
  type AgentThinkingLevel,
  type AgentToolCall,
  type AgentToolMeta,
  type AgentToolsResponse,
  type AgentTreeNode,
  type AgentTreeResponse,
  type AgentUploadedAttachment,
} from '@/types/agent'

const TAKEOVER_WATCHDOG_MS = 20_000
const MAX_HANDLED_UI_CALL_IDS = 500
const MAX_HANDLED_FINISH_TASK_IDS = 200
const SSE_BATCH_INTERVAL_MS = 16
const SSE_HEARTBEAT_TIMEOUT_MS = 25_000
const FOREGROUND_RESYNC_THRESHOLD_MS = 20_000
const CONFIRM_REPLY_TIMEOUT_MS = 15_000
const QUESTION_REPLY_TIMEOUT_MS = 30_000
const REPLIED_CACHE_LIMIT = 256
const QUESTION_DRAFT_CACHE_LIMIT = 100

interface ReplyLockState {
  status: 'idle' | 'responding' | 'replied'
  attempt: number
}

interface PendingDeltaBatch {
  thinking: string
  text: string
  toolUpdates: Map<string, { mode: 'replace' | 'append'; value: string }>
}

interface ActiveTakeoverEntry {
  summary: string
  started_at: number
}

function makeLocalId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function toTimestampMs(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim()) {
    const num = Number(v)
    if (Number.isFinite(num)) return num
    const parsed = Date.parse(v)
    if (Number.isFinite(parsed)) return parsed
  }
  return 0
}

function extractTreeInfo(raw: unknown): { nodes: AgentTreeNode[] | null; leafId?: string | null } {
  if (Array.isArray(raw)) {
    return { nodes: raw as AgentTreeNode[] }
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>
    const nodes = Array.isArray(obj.nodes) ? (obj.nodes as AgentTreeNode[]) : null
    const leafId = typeof obj.leaf_id === 'string' || obj.leaf_id === null
      ? (obj.leaf_id as string | null)
      : undefined
    return { nodes, leafId }
  }
  return { nodes: null }
}

function normalizeFileDiff(raw: unknown): AgentFileDiff | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const obj = raw as Record<string, unknown>
  const path = typeof obj.path === 'string' ? obj.path.trim() : ''
  const patch = typeof obj.patch === 'string' ? obj.patch : ''
  if (!path || !patch) return undefined
  const status: AgentFileDiffStatus =
    obj.status === 'added' || obj.status === 'deleted' || obj.status === 'modified'
      ? obj.status
      : 'modified'
  const additions =
    typeof obj.additions === 'number' && Number.isFinite(obj.additions)
      ? Math.max(0, Math.floor(obj.additions))
      : 0
  const deletions =
    typeof obj.deletions === 'number' && Number.isFinite(obj.deletions)
      ? Math.max(0, Math.floor(obj.deletions))
      : 0
  const firstChangedLine =
    typeof obj.first_changed_line === 'number' && Number.isFinite(obj.first_changed_line)
      ? obj.first_changed_line
      : undefined
  return {
    path,
    status,
    patch,
    additions,
    deletions,
    ...(firstChangedLine !== undefined ? { first_changed_line: firstChangedLine } : {}),
  }
}

function normalizeContextUsage(raw: unknown): AgentContextUsage | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  const tokens = typeof obj.tokens === 'number' && Number.isFinite(obj.tokens)
    ? obj.tokens
    : (obj.tokens === null ? null : 0)
  const contextWindow = typeof obj.context_window === 'number' && Number.isFinite(obj.context_window)
    ? obj.context_window
    : 0
  let percent: number | null = typeof obj.percent === 'number' && Number.isFinite(obj.percent)
    ? Math.min(100, Math.max(0, obj.percent))
    : null
  if (percent === null && typeof tokens === 'number' && contextWindow > 0) {
    percent = Math.min(100, Math.max(0, (tokens / contextWindow) * 100))
  }
  let stats: AgentContextStats | undefined
  if (obj.stats && typeof obj.stats === 'object') {
    const s = obj.stats as Record<string, unknown>
    stats = {
      ...(typeof s.input_tokens === 'number' && Number.isFinite(s.input_tokens) ? { input_tokens: s.input_tokens } : {}),
      ...(typeof s.output_tokens === 'number' && Number.isFinite(s.output_tokens) ? { output_tokens: s.output_tokens } : {}),
      ...(typeof s.cache_read_tokens === 'number' && Number.isFinite(s.cache_read_tokens) ? { cache_read_tokens: s.cache_read_tokens } : {}),
      ...(typeof s.cache_write_tokens === 'number' && Number.isFinite(s.cache_write_tokens) ? { cache_write_tokens: s.cache_write_tokens } : {}),
      ...(typeof s.total_cost === 'number' && Number.isFinite(s.total_cost) ? { total_cost: s.total_cost } : {}),
      ...(typeof s.message_count === 'number' && Number.isFinite(s.message_count) ? { message_count: s.message_count } : {}),
      ...(typeof s.tool_call_count === 'number' && Number.isFinite(s.tool_call_count) ? { tool_call_count: s.tool_call_count } : {}),
      ...(typeof s.ttft_ms === 'number' && Number.isFinite(s.ttft_ms) ? { ttft_ms: s.ttft_ms } : {}),
      ...(typeof s.tokens_per_second === 'number' && Number.isFinite(s.tokens_per_second) ? { tokens_per_second: s.tokens_per_second } : {}),
      ...(typeof s.duration_ms === 'number' && Number.isFinite(s.duration_ms) ? { duration_ms: s.duration_ms } : {}),
    }
  }
  return {
    tokens,
    context_window: contextWindow,
    percent,
    ...(stats ? { stats } : {}),
  }
}

function normalizeQueuedMessages(raw: unknown): AgentQueuedMessages {
  if (!raw || typeof raw !== 'object') return { steering: [], follow_up: [], items: [] }
  const obj = raw as Record<string, unknown>
  const steering = Array.isArray(obj.steering)
    ? obj.steering.map(item => String(item ?? '').trim()).filter(Boolean)
    : []
  const follow_up = Array.isArray(obj.follow_up)
    ? obj.follow_up.map(item => String(item ?? '').trim()).filter(Boolean)
    : []
  const items: AgentQueuedItem[] = []
  if (Array.isArray(obj.items)) {
    for (const rawItem of obj.items) {
      if (!rawItem || typeof rawItem !== 'object') continue
      const rec = rawItem as Record<string, unknown>
      const id = typeof rec.id === 'string' ? rec.id.trim() : ''
      if (!id) continue
      const kind = rec.kind === 'followUp' ? 'followUp' : 'steer'
      const text = typeof rec.text === 'string' ? rec.text.trim() : ''
      const imageCount = typeof rec.image_count === 'number' && rec.image_count > 0
        ? Math.round(rec.image_count)
        : undefined
      items.push({ id, kind, text, ...(imageCount ? { image_count: imageCount } : {}) })
    }
  }
  return { steering, follow_up, items }
}

function pickSessionSummary(raw: Record<string, unknown>): AgentSessionSummary {
  const status: AgentSessionStatus =
    raw.status === 'running' || raw.status === 'compacting'
      ? raw.status
      : (raw.running === true ? 'running' : 'idle')
  return {
    id: String(raw.id ?? ''),
    title: typeof raw.title === 'string' ? raw.title : '',
    created_at: (typeof raw.created_at === 'number' || typeof raw.created_at === 'string') ? raw.created_at : 0,
    updated_at: (typeof raw.updated_at === 'number' || typeof raw.updated_at === 'string') ? raw.updated_at : 0,
    mode: normalizeAgentMode(raw.mode),
    provider: typeof raw.provider === 'string' ? raw.provider : '',
    model: typeof raw.model === 'string' ? raw.model : '',
    thinking: (typeof raw.thinking === 'string' ? raw.thinking : 'off') as AgentThinkingLevel,
    status,
    running: status === 'running',
    ...(typeof raw.message_count === 'number' ? { message_count: raw.message_count } : {}),
  }
}

function normalizeMessages(raw: unknown): AgentMessage[] {
  if (!Array.isArray(raw)) return []
  return raw.map((item, idx) => {
    const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
    const role = obj.role === 'user' || obj.role === 'assistant' || obj.role === 'system' || obj.role === 'tool'
      ? obj.role
      : 'assistant'
    const toolCalls: AgentToolCall[] | undefined = Array.isArray(obj.tool_calls)
      ? obj.tool_calls.map((tc, tIdx) => {
          const t = (tc && typeof tc === 'object' ? tc : {}) as Record<string, unknown>
          const name = String(t.name ?? t.tool ?? 'tool')
          const rawArgs = t.args ?? t.arguments
          const fileDiff = normalizeFileDiff(t.file_diff)
          return {
            call_id: String(t.call_id ?? t.id ?? `tc-${idx}-${tIdx}`),
            ...(typeof t.task_id === 'string' && t.task_id ? { task_id: t.task_id } : {}),
            name,
            label: typeof t.label === 'string' ? t.label : undefined,
            category: (t.category === 'ui' || t.category === 'bash' || t.category === 'native')
              ? t.category
              : classifyToolCategory(name),
            args: (rawArgs && typeof rawArgs === 'object' ? rawArgs as Record<string, unknown> : undefined),
            status: (t.status === 'running' || t.status === 'pending_confirm' || t.status === 'done' || t.status === 'error' || t.status === 'denied')
              ? t.status
              : (t.is_error ? 'error' : 'done'),
            started_at: typeof t.started_at === 'number' ? t.started_at : Date.now(),
            ended_at: typeof t.ended_at === 'number' ? t.ended_at : undefined,
            duration_ms: typeof t.duration_ms === 'number' ? t.duration_ms : undefined,
            partial_output: typeof t.partial_output === 'string' ? t.partial_output : undefined,
            result: t.result,
            error: typeof t.error === 'string' ? t.error : undefined,
            images: Array.isArray(t.images) ? (t.images as AgentImageAttachment[]) : undefined,
            ...(fileDiff ? { file_diff: fileDiff } : {}),
            ...(t.is_async_finish === true ? { is_async_finish: true } : {}),
          }
        })
      : undefined

    const entryId = typeof obj.entry_id === 'string'
      ? obj.entry_id
      : (typeof obj.id === 'string' ? obj.id : undefined)

    const rawText = typeof obj.text === 'string' ? obj.text : (typeof obj.content === 'string' ? obj.content : '')
    let text = rawText
    let error = typeof obj.error === 'string' ? obj.error : undefined
    if (!error && obj.is_error === true) {
      if (/^\[Error\]\s*/i.test(rawText)) {
        error = rawText.replace(/^\[Error\]\s*/i, '').trim() || i18n.global.t('agent.err.run_failed')
        text = ''
      } else if (!rawText.trim()) {
        error = i18n.global.t('agent.err.run_failed')
        text = ''
      } else {
        error = i18n.global.t('agent.tool.status_error')
      }
    }

    const rawThinking = typeof obj.thinking === 'string' ? obj.thinking : undefined
    const thinking = rawThinking && rawThinking.trim() ? rawThinking : undefined

    return {
      id: String(obj.id ?? obj.entry_id ?? `msg-${idx}`),
      role,
      ...(obj.kind === 'task_finish' ? { kind: 'task_finish' as const } : {}),
      text,
      thinking,
      thinking_collapsed: typeof obj.thinking_collapsed === 'boolean' ? obj.thinking_collapsed : true,
      thinking_streaming: false,
      images: Array.isArray(obj.images) ? (obj.images as AgentImageAttachment[]) : undefined,
      tool_calls: toolCalls,
      timestamp: toTimestampMs(obj.timestamp) || Date.now(),
      streaming: false,
      aborted: Boolean(obj.aborted),
      error,
      entry_id: entryId,
    }
  })
}

function revokeMessageBlobUrls(msgs?: ReadonlyArray<AgentMessage> | null) {
  if (!msgs?.length) return
  for (const msg of msgs) {
    if (msg.images?.length) {
      for (const img of msg.images) {
        if (img.preview_url?.startsWith('blob:')) {
          revokeAttachmentPreview(img)
          delete img.preview_url
        }
      }
    }
    if (msg.tool_calls?.length) {
      for (const tc of msg.tool_calls) {
        if (tc.images?.length) {
          for (const img of tc.images) {
            if (img.preview_url?.startsWith('blob:')) {
              revokeAttachmentPreview(img)
              delete img.preview_url
            }
          }
        }
      }
    }
  }
}

function pruneRepliedRecord(
  record: Readonly<Record<string, ReplyLockState>>,
): Record<string, ReplyLockState> {
  const repliedKeys: string[] = []
  for (const [id, st] of Object.entries(record)) {
    if (st.status === 'replied') repliedKeys.push(id)
  }
  if (repliedKeys.length <= REPLIED_CACHE_LIMIT) return { ...record }
  const drop = new Set(repliedKeys.slice(0, repliedKeys.length - REPLIED_CACHE_LIMIT))
  const next: Record<string, ReplyLockState> = {}
  for (const [id, st] of Object.entries(record)) {
    if (!drop.has(id)) next[id] = st
  }
  return next
}

async function readSseStream(
  response: Response,
  onEvent: (ev: AgentSseEvent) => void,
  signal?: AbortSignal,
  onActivity?: () => void,
): Promise<void> {
  if (!response.body) return
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let eventType = 'message'
  let eventId: number | undefined
  let dataLines: string[] = []

  const dispatch = () => {
    if (!dataLines.length) {
      eventType = 'message'
      eventId = undefined
      return
    }
    const rawData = dataLines.join('\n')
    let parsed: Record<string, unknown> = {}
    try {
      const json = JSON.parse(rawData)
      parsed = json && typeof json === 'object' && !Array.isArray(json)
        ? (json as Record<string, unknown>)
        : { value: json }
    } catch {
      parsed = { raw: rawData }
    }
    onEvent({
      seq: eventId ?? (typeof parsed.seq === 'number' ? parsed.seq : undefined),
      type: eventType !== 'message' ? eventType : String(parsed.type ?? 'message'),
      data: parsed,
    })
    eventType = 'message'
    eventId = undefined
    dataLines = []
  }

  try {
    while (true) {
      if (signal?.aborted) break
      const { value, done } = await reader.read()
      if (done) break
      // Any received byte (including keepalive comments) refreshes the silence watchdog.
      onActivity?.()
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        if (line === '') {
          dispatch()
          continue
        }
        if (line.startsWith(':')) continue
        const colon = line.indexOf(':')
        const field = colon === -1 ? line : line.slice(0, colon)
        const val = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '')
        if (field === 'event') {
          eventType = val || 'message'
        } else if (field === 'id') {
          const n = Number(val)
          if (Number.isFinite(n)) eventId = n
        } else if (field === 'data') {
          dataLines.push(val)
        }
      }
    }
    if (buffer.trim()) {
      const colon = buffer.indexOf(':')
      if (colon !== -1 && buffer.slice(0, colon) === 'data') {
        dataLines.push(buffer.slice(colon + 1).replace(/^ /, ''))
      }
    }
    dispatch()
  } finally {
    try { reader.releaseLock() } catch { /* ignore */ }
  }
}

export const useAgentStore = defineStore('agent', () => {
  const { getResult, postResult, putResult, patchResult, delResult } = useApiFetch()
  const { toast } = useToast({ scope: 'agent' })

  // ── 浮窗显隐与未读 ─────────────────────────────────────────
  const open = ref(false)
  const unreadCount = ref(0)

  // ── 服务健康、配置、模型目录、提示词与工具元数据 ──────────
  const health = ref<AgentHealthResponse | null>(null)
  const config = ref<AgentConfig>(createDefaultAgentConfig())
  const configLoaded = ref(false)
  const configLoading = ref(false)

  const catalog = ref<AgentModelCatalog | null>(null)
  const catalogLoading = ref(false)
  const catalogError = ref('')

  const agentsMd = ref<AgentAgentsMdResponse | null>(null)
  const agentsMdLoading = ref(false)

  const toolsMeta = ref<AgentToolMeta[]>([])
  const toolsLoading = ref(false)

  // ── 会话与树形历史 ─────────────────────────────────────────
  const sessions = ref<AgentSessionSummary[]>([])
  const sessionsLoaded = ref(false)
  const sessionsLoading = ref(false)
  const activeSessionId = ref<string | null>(null)
  const messagesBySession = ref<Record<string, AgentMessage[]>>({})
  const treeNodes = ref<AgentTreeNode[]>([])
  const leafId = ref<string | null>(null)
  const treeLoading = ref(false)

  // ── 运行态、上下文用量、队列、状态提示、待确认与跨会话接管 ──
  const runningSessionIds = ref<Set<string>>(new Set())
  const compactingSessionIds = ref<Set<string>>(new Set())
  const contextUsageBySession = ref<Record<string, AgentContextUsage>>({})
  const queuedBySession = ref<Record<string, AgentQueuedMessages>>({})
  const statusNoticeBySession = ref<Record<string, AgentStatusNotice | null>>({})
  const sessionLockBySession = ref<Record<string, 'disconnected' | 'in_use'>>({})
  const pendingConfirmations = ref<AgentPendingConfirm[]>([])
  const pendingQuestions = ref<AgentPendingQuestion[]>([])
  const takeoversBySession = ref<Record<string, ActiveTakeoverEntry>>({})
  const lastError = ref('')

  // TOCTOU shown?.id locks + double-click reply locks for confirmations & questions
  const lockedConfirmIdBySession = ref<Record<string, string | null>>({})
  const lockedQuestionIdBySession = ref<Record<string, string | null>>({})
  const confirmReplyStateByCallId = ref<Record<string, ReplyLockState>>({})
  const questionReplyStateByCallId = ref<Record<string, ReplyLockState>>({})
  const activeAssistantMsgIdBySession = ref<Record<string, string | null>>({})

  // Internal runtime maps (non-reactive hot paths)
  const lastSeqBySession = new Map<string, number>()
  const pendingTurnSplitBySession = new Set<string>()
  const runErrorNotifiedBySession = new Set<string>()
  const handledUiCallIds = new Set<string>()
  const handledFinishTaskIds = new Set<string>()
  const takeoverWatchdogs = new Map<string, ReturnType<typeof setTimeout>>()
  const inflightResyncBySession = new Map<string, Promise<boolean>>()
  const reconcilingBuffersBySession = new Map<string, AgentSseEvent[]>()

  // 16ms SSE delta batching per session
  const pendingDeltasBySession = new Map<string, PendingDeltaBatch>()
  const deltaFlushTimers = new Map<string, ReturnType<typeof setTimeout>>()

  // Per-call reply timers for confirm / question timeout protection
  const replyTimers = new Map<string, ReturnType<typeof setTimeout>>()

  // LRU cache of unanswered question drafts across session switches / dock unmounts
  const questionDraftCache = new Map<string, AgentQuestionDraft>()

  // File change notification hooks (consumed by fileViewerStore without circular import)
  const fileChangedListeners = new Set<(event: AgentFileChangedEvent) => void>()

  // Previous timeline rows cache per session for stabilizeGroupKey
  const previousTimelineRowsBySession = new Map<string, readonly TimelineRow[]>()

  // Background tasks per session
  const backgroundTasksBySession = ref<Record<string, AgentBackgroundTask[]>>({})

  function normalizeBackgroundTaskKind(raw: unknown): AgentBackgroundTaskKind {
    if (
      raw === 'shell'
      || raw === 'generation'
      || raw === 'interrogate'
      || raw === 'preprocess'
      || raw === 'download'
      || raw === 'plugin_queue'
      || raw === 'comfyui_ready'
    ) {
      return raw
    }
    return 'shell'
  }

  function normalizeBackgroundTaskStatus(raw: unknown): AgentBackgroundTaskStatus {
    if (
      raw === 'running'
      || raw === 'done'
      || raw === 'error'
      || raw === 'cancelled'
      || raw === 'lost'
    ) {
      return raw
    }
    return 'running'
  }

  function normalizeBackgroundTask(raw: unknown, fallbackSessionId?: string): AgentBackgroundTask | null {
    if (!raw || typeof raw !== 'object') return null
    const obj = raw as Record<string, unknown>
    const id = typeof obj.id === 'string' && obj.id
      ? obj.id
      : (typeof obj.task_id === 'string' && obj.task_id ? obj.task_id : '')
    if (!id) return null
    const sessionId = typeof obj.session_id === 'string' && obj.session_id
      ? obj.session_id
      : (fallbackSessionId || '')
    if (!sessionId) return null
    const startedAt = typeof obj.started_at === 'number' && Number.isFinite(obj.started_at)
      ? obj.started_at
      : Date.now()
    return {
      id,
      session_id: sessionId,
      call_id: typeof obj.call_id === 'string' ? obj.call_id : '',
      tool_name: typeof obj.tool_name === 'string' && obj.tool_name
        ? obj.tool_name
        : (typeof obj.tool === 'string' && obj.tool ? obj.tool : 'bg_task'),
      label: typeof obj.label === 'string' && obj.label ? obj.label : id,
      kind: normalizeBackgroundTaskKind(obj.kind),
      ...(typeof obj.target_id === 'string' && obj.target_id ? { target_id: obj.target_id } : {}),
      ...(typeof obj.command === 'string' && obj.command ? { command: obj.command } : {}),
      status: normalizeBackgroundTaskStatus(obj.status),
      started_at: startedAt,
      ...(typeof obj.finished_at === 'number' && Number.isFinite(obj.finished_at) ? { finished_at: obj.finished_at } : {}),
      ...(typeof obj.duration_ms === 'number' && Number.isFinite(obj.duration_ms) ? { duration_ms: obj.duration_ms } : {}),
      summary: typeof obj.summary === 'string' ? obj.summary : '',
      ...(typeof obj.exit_code === 'number' || obj.exit_code === null ? { exit_code: obj.exit_code as number | null } : {}),
      ...(obj.result !== undefined ? { result: obj.result } : {}),
    }
  }

  function sortTasksOldestFirst(tasks: AgentBackgroundTask[]): AgentBackgroundTask[] {
    return [...tasks].sort((a, b) => (a.started_at - b.started_at) || a.id.localeCompare(b.id))
  }

  function setSessionBackgroundTasks(sessionId: string, tasks: AgentBackgroundTask[]) {
    const running = sortTasksOldestFirst(tasks.filter(t => t.status === 'running'))
    backgroundTasksBySession.value = {
      ...backgroundTasksBySession.value,
      [sessionId]: running,
    }
  }

  function applyTaskStart(sessionId: string, data: Record<string, unknown>) {
    const task = normalizeBackgroundTask(data, sessionId)
    if (!task || task.status !== 'running') return
    const current = backgroundTasksBySession.value[sessionId] ?? []
    const idx = current.findIndex(t => t.id === task.id)
    const next = idx >= 0
      ? current.map((t, i) => (i === idx ? task : t))
      : [...current, task]
    setSessionBackgroundTasks(sessionId, next)
  }

  function removeBackgroundTask(sessionId: string, taskId: string) {
    if (!taskId) return
    const current = backgroundTasksBySession.value[sessionId]
    if (!current || !current.some(t => t.id === taskId)) return
    setSessionBackgroundTasks(sessionId, current.filter(t => t.id !== taskId))
  }

  async function fetchLiveTaskStatus(taskId: string): Promise<AgentLiveTaskStatus | null> {
    if (!taskId) return null
    const res = await getResult<{ ok?: boolean; task?: Record<string, unknown> }>(
      `/api/agent/tasks/${encodeURIComponent(taskId)}`,
      { silent: true },
    )
    if (!res.ok || !res.data?.task) return null
    const raw = res.data.task
    const base = normalizeBackgroundTask(raw, activeSessionId.value ?? undefined)
    if (!base) return null
    return {
      ...base,
      ...(typeof raw.elapsed_s === 'number' ? { elapsed_s: raw.elapsed_s } : {}),
      ...(typeof raw.output_tail === 'string' ? { output_tail: raw.output_tail } : {}),
      ...(raw.live !== undefined ? { live: raw.live } : {}),
    }
  }

  async function cancelBackgroundTask(taskId: string, sessionId = activeSessionId.value): Promise<{ ok: boolean; error?: string }> {
    if (!taskId) return { ok: false, error: 'Invalid task id' }
    const res = await postResult<{ ok?: boolean; task?: Record<string, unknown>; error?: string }>(
      `/api/agent/tasks/${encodeURIComponent(taskId)}/cancel`,
      undefined,
      { silent: true },
    )
    if (!res.ok) {
      return { ok: false, error: res.error || `HTTP ${res.status}` }
    }
    const sid = (typeof res.data?.task?.session_id === 'string' && res.data.task.session_id)
      || sessionId
      || ''
    if (sid) removeBackgroundTask(sid, taskId)
    return { ok: true }
  }

  const activeBackgroundTasks = computed<AgentBackgroundTask[]>(() => {
    const sid = activeSessionId.value
    if (!sid) return []
    return backgroundTasksBySession.value[sid] ?? []
  })

  const eventConnId = ref<string | null>(null)
  let eventStreamController: AbortController | null = null
  let eventStreamReconnectTimer: ReturnType<typeof setTimeout> | null = null
  let eventStreamHeartbeatTimer: ReturnType<typeof setTimeout> | null = null
  let eventStreamReconnectDelayMs = 500
  let eventStreamHadDisconnect = false
  let eventStreamWanted = false
  let lastEventStreamActivityAt = 0
  let pageLifecycleInstalled = false
  const eventConnReadyResolvers: Array<(connId: string | null) => void> = []

  function onFileChanged(listener: (event: AgentFileChangedEvent) => void): () => void {
    fileChangedListeners.add(listener)
    return () => {
      fileChangedListeners.delete(listener)
    }
  }

  function emitFileChanged(event: AgentFileChangedEvent) {
    for (const listener of fileChangedListeners) {
      try {
        listener(event)
      } catch {
        // isolate subscriber errors
      }
    }
  }

  function getQuestionDraft(callId: string): AgentQuestionDraft | undefined {
    const cached = questionDraftCache.get(callId)
    if (!cached) return undefined
    return {
      selected: [...cached.selected],
      custom_text: cached.custom_text,
      custom_selected: cached.custom_selected,
    }
  }

  function setQuestionDraft(callId: string, draft: AgentQuestionDraft) {
    questionDraftCache.delete(callId)
    questionDraftCache.set(callId, {
      selected: [...draft.selected],
      custom_text: draft.custom_text,
      custom_selected: draft.custom_selected,
    })
    if (questionDraftCache.size > QUESTION_DRAFT_CACHE_LIMIT) {
      const oldest = questionDraftCache.keys().next()
      if (!oldest.done) questionDraftCache.delete(oldest.value)
    }
  }

  function clearQuestionDraft(callId: string) {
    questionDraftCache.delete(callId)
  }

  function isConfirmResponding(callId: string): boolean {
    const st = confirmReplyStateByCallId.value[callId]
    return Boolean(st && st.status !== 'idle')
  }

  function isQuestionResponding(callId: string): boolean {
    const st = questionReplyStateByCallId.value[callId]
    return Boolean(st && st.status !== 'idle')
  }

  function isConfirmReplied(callId: string): boolean {
    return confirmReplyStateByCallId.value[callId]?.status === 'replied'
  }

  function isQuestionReplied(callId: string): boolean {
    return questionReplyStateByCallId.value[callId]?.status === 'replied'
  }

  function clearReplyTimer(key: string) {
    const timer = replyTimers.get(key)
    if (timer) {
      clearTimeout(timer)
      replyTimers.delete(key)
    }
  }

  function shouldSendDesktopNotification(): boolean {
    if (!config.value.ui?.notify_enabled) return false
    const hidden = typeof document !== 'undefined' && document.hidden
    return hidden || !open.value
  }

  function sessionDisplayName(sessionId: string): string {
    const title = sessions.value.find(s => s.id === sessionId)?.title?.trim()
    return title || i18n.global.t('agent.sessions.untitled')
  }

  function focusSessionFromNotification(sessionId: string) {
    if (activeSessionId.value !== sessionId) {
      void selectSession(sessionId)
    }
    setOpen(true)
  }

  function notifyRunOutcome(sessionId: string, kind: 'done' | 'error', detail?: string) {
    if (config.value.ui?.sound_enabled) {
      playAgentSound(kind)
    }
    if (!shouldSendDesktopNotification()) return
    const title = kind === 'done'
      ? i18n.global.t('agent.notify.done_title')
      : i18n.global.t('agent.notify.error_title')
    const rawBody = kind === 'error' && detail?.trim()
      ? detail.trim()
      : i18n.global.t(kind === 'done' ? 'agent.notify.done_body' : 'agent.notify.error_body', {
          session: sessionDisplayName(sessionId),
        })
    const body = rawBody.length > 140 ? `${rawBody.slice(0, 140)}…` : rawBody
    sendAgentNotification({
      title,
      body,
      tag: `agent-run-${sessionId}`,
      onClick: () => focusSessionFromNotification(sessionId),
    })
  }

  function notifyPendingConfirm(sessionId: string, callId: string, label: string, summary?: string) {
    if (!shouldSendDesktopNotification()) return
    const rawBody = summary?.trim() || i18n.global.t('agent.notify.confirm_body', { tool: label })
    const body = rawBody.length > 140 ? `${rawBody.slice(0, 140)}…` : rawBody
    sendAgentNotification({
      title: i18n.global.t('agent.notify.confirm_title'),
      body,
      tag: `agent-confirm-${callId}`,
      onClick: () => focusSessionFromNotification(sessionId),
    })
  }

  // ── Computed ───────────────────────────────────────────────
  const currentSession = computed<AgentSessionSummary | null>(() =>
    sessions.value.find(s => s.id === activeSessionId.value) ?? null,
  )

  const messages = computed<AgentMessage[]>(() =>
    activeSessionId.value ? (messagesBySession.value[activeSessionId.value] ?? []) : [],
  )

  const activeSessionRunning = computed(() =>
    Boolean(activeSessionId.value && runningSessionIds.value.has(activeSessionId.value)),
  )

  const activeSessionCompacting = computed(() =>
    Boolean(activeSessionId.value && compactingSessionIds.value.has(activeSessionId.value)),
  )

  const activeContextUsage = computed<AgentContextUsage | null>(() =>
    activeSessionId.value ? (contextUsageBySession.value[activeSessionId.value] ?? null) : null,
  )

  const activeQueued = computed<AgentQueuedMessages>(() =>
    activeSessionId.value
      ? (queuedBySession.value[activeSessionId.value] ?? { steering: [], follow_up: [] })
      : { steering: [], follow_up: [] },
  )

  const activeStatusNotice = computed<AgentStatusNotice | null>(() =>
    activeSessionId.value ? (statusNoticeBySession.value[activeSessionId.value] ?? null) : null,
  )

  const currentSessionLock = computed<'disconnected' | 'in_use' | null>(() =>
    activeSessionId.value ? (sessionLockBySession.value[activeSessionId.value] ?? null) : null,
  )

  function setSessionLock(sessionId: string, reason: 'disconnected' | 'in_use') {
    sessionLockBySession.value[sessionId] = reason
  }

  function clearSessionLock(sessionId: string) {
    if (sessionId in sessionLockBySession.value) {
      delete sessionLockBySession.value[sessionId]
    }
  }

  const hasAnyRunning = computed(() => runningSessionIds.value.size > 0)

  // Cross-session takeover: active whenever ANY session is running a UI takeover tool.
  const takeover = computed<AgentTakeoverState>(() => {
    const map = takeoversBySession.value
    const activeSid = activeSessionId.value
    if (activeSid && map[activeSid]) {
      const entry = map[activeSid]!
      return {
        active: true,
        session_id: activeSid,
        summary: entry.summary,
        started_at: entry.started_at,
      }
    }
    let latestSid: string | null = null
    let latestEntry: ActiveTakeoverEntry | null = null
    for (const [sid, entry] of Object.entries(map)) {
      if (!latestEntry || entry.started_at >= latestEntry.started_at) {
        latestSid = sid
        latestEntry = entry
      }
    }
    if (latestSid && latestEntry) {
      return {
        active: true,
        session_id: latestSid,
        summary: latestEntry.summary,
        started_at: latestEntry.started_at,
      }
    }
    return {
      active: false,
      session_id: null,
      summary: '',
      started_at: null,
    }
  })

  const isTakeoverActive = computed(() => takeover.value.active)

  // Raw visible confirmations/questions for active session (replied items leave immediately).
  const rawActiveConfirmations = computed(() => {
    const sid = activeSessionId.value
    if (!sid) return []
    return pendingConfirmations.value.filter(
      c => c.session_id === sid && !isConfirmReplied(c.call_id),
    )
  })

  const rawActiveQuestions = computed(() => {
    const sid = activeSessionId.value
    if (!sid) return []
    return pendingQuestions.value.filter(
      q => q.session_id === sid && !isQuestionReplied(q.call_id),
    )
  })

  // Maintain TOCTOU shown?.id lock synchronously whenever active list or session changes.
  watch(
    [activeSessionId, rawActiveConfirmations],
    ([sid, list]) => {
      if (!sid) return
      const currentLocked = lockedConfirmIdBySession.value[sid]
      if (currentLocked && list.some(c => c.call_id === currentLocked)) return
      lockedConfirmIdBySession.value[sid] = list[0]?.call_id ?? null
    },
    { immediate: true, flush: 'sync' },
  )

  watch(
    [activeSessionId, rawActiveQuestions],
    ([sid, list]) => {
      if (!sid) return
      const currentLocked = lockedQuestionIdBySession.value[sid]
      if (currentLocked && list.some(q => q.call_id === currentLocked)) return
      lockedQuestionIdBySession.value[sid] = list[0]?.call_id ?? null
    },
    { immediate: true, flush: 'sync' },
  )

  /** TOCTOU-locked confirmation currently shown on screen for the active session. */
  const activeConfirmation = computed<AgentPendingConfirm | null>(() => {
    const sid = activeSessionId.value
    if (!sid) return null
    const list = rawActiveConfirmations.value
    const lockedId = lockedConfirmIdBySession.value[sid]
    if (lockedId) {
      const found = list.find(c => c.call_id === lockedId)
      if (found) return found
    }
    return list[0] ?? null
  })

  /** TOCTOU-locked question currently shown on screen for the active session. */
  const activeQuestion = computed<AgentPendingQuestion | null>(() => {
    const sid = activeSessionId.value
    if (!sid) return null
    const list = rawActiveQuestions.value
    const lockedId = lockedQuestionIdBySession.value[sid]
    if (lockedId) {
      const found = list.find(q => q.call_id === lockedId)
      if (found) return found
    }
    return list[0] ?? null
  })

  // Ordered with the TOCTOU-locked item first so array consumers also respect the lock.
  const activeConfirmations = computed<AgentPendingConfirm[]>(() => {
    const list = rawActiveConfirmations.value
    const locked = activeConfirmation.value
    if (!locked || list[0]?.call_id === locked.call_id) return list
    return [locked, ...list.filter(c => c.call_id !== locked.call_id)]
  })

  const activeQuestions = computed<AgentPendingQuestion[]>(() => {
    const list = rawActiveQuestions.value
    const locked = activeQuestion.value
    if (!locked || list[0]?.call_id === locked.call_id) return list
    return [locked, ...list.filter(q => q.call_id !== locked.call_id)]
  })

  const activeTimeline = computed<TimelineProjectionResult>(() => {
    const sid = activeSessionId.value
    if (!sid) {
      return {
        rows: [],
        turns: [],
        activeTurnId: null,
        sessionPhase: IDLE_TURN_PHASE,
        sessionPhaseView: viewTurnPhase(IDLE_TURN_PHASE),
        turnPhaseById: new Map(),
        hasLiveThinking: false,
      }
    }
    const pendingConfirmCallIds = new Set(activeConfirmations.value.map(c => c.call_id))
    const result = projectTimeline({
      messages: messages.value,
      running: activeSessionRunning.value,
      statusNotice: activeStatusNotice.value,
      hasPendingConfirm: activeConfirmations.value.length > 0,
      hasPendingQuestion: activeQuestions.value.length > 0,
      pendingConfirmCallIds,
      activeAssistantMsgId: activeAssistantMsgIdBySession.value[sid] ?? null,
      previousRows: previousTimelineRowsBySession.get(sid),
    })
    previousTimelineRowsBySession.set(sid, result.rows)
    return result
  })

  const activeTurnPhaseView = computed<TurnPhaseView>(() =>
    activeTimeline.value.sessionPhaseView,
  )

  const configuredModels = computed<AgentCatalogModel[]>(() => {
    if (Array.isArray(catalog.value?.configured_models)) return catalog.value.configured_models
    if (!catalog.value?.providers?.length) return []
    return catalog.value.providers.filter(p => p.configured).flatMap(p => p.models)
  })

  const activeProviderId = computed(() =>
    currentSession.value?.provider || config.value.default_provider || '',
  )

  const activeModelId = computed(() =>
    currentSession.value?.model || config.value.default_model || '',
  )

  function findModelInfo(providerId?: string, modelId?: string): AgentCatalogModel | null {
    return findCatalogModel(catalog.value, providerId, modelId)
  }

  const defaultModelInfo = computed<AgentCatalogModel | null>(() =>
    findModelInfo(config.value.default_provider, config.value.default_model),
  )

  const activeModelInfo = computed<AgentCatalogModel | null>(() =>
    findModelInfo(activeProviderId.value, activeModelId.value),
  )

  const activeMode = computed<AgentMode>(() =>
    normalizeAgentMode(currentSession.value?.mode ?? config.value.default_mode),
  )

  const activeThinking = computed<AgentThinkingLevel>(() => {
    const info = activeModelInfo.value
    const sessionThinking = currentSession.value?.thinking
    if (sessionThinking) {
      if (!info) return sessionThinking
      const selectable = getSelectableThinkingLevels(info)
      if (selectable.length === 0 || selectable.includes(sessionThinking)) {
        return sessionThinking
      }
    }
    return getDefaultThinkingLevel(info)
  })

  const isConfigured = computed(() =>
    hasConfiguredAgentConfig(config.value, configuredModels.value),
  )

  // ── 跨会话接管看门狗 ───────────────────────────────────────
  function clearSessionTakeoverWatchdog(sessionId: string) {
    const timer = takeoverWatchdogs.get(sessionId)
    if (timer) {
      clearTimeout(timer)
      takeoverWatchdogs.delete(sessionId)
    }
  }

  function releaseTakeover(onlySessionId?: string) {
    if (onlySessionId) {
      clearSessionTakeoverWatchdog(onlySessionId)
      if (onlySessionId in takeoversBySession.value) {
        const next = { ...takeoversBySession.value }
        delete next[onlySessionId]
        takeoversBySession.value = next
      }
      return
    }
    for (const timer of takeoverWatchdogs.values()) {
      clearTimeout(timer)
    }
    takeoverWatchdogs.clear()
    takeoversBySession.value = {}
  }

  function armTakeover(sessionId: string, summary: string) {
    clearSessionTakeoverWatchdog(sessionId)
    const prev = takeoversBySession.value[sessionId]
    takeoversBySession.value = {
      ...takeoversBySession.value,
      [sessionId]: {
        summary: summary || prev?.summary || '',
        started_at: prev?.started_at ?? Date.now(),
      },
    }
    const timer = setTimeout(() => {
      releaseTakeover(sessionId)
    }, TAKEOVER_WATCHDOG_MS)
    takeoverWatchdogs.set(sessionId, timer)
  }

  function bumpTakeoverWatchdog(sessionId: string) {
    if (!(sessionId in takeoversBySession.value)) return
    clearSessionTakeoverWatchdog(sessionId)
    const timer = setTimeout(() => {
      releaseTakeover(sessionId)
    }, TAKEOVER_WATCHDOG_MS)
    takeoverWatchdogs.set(sessionId, timer)
  }

  // ── 运行态集合辅助 ─────────────────────────────────────────
  function markSessionRunning(sessionId: string, running: boolean) {
    const next = new Set(runningSessionIds.value)
    if (running) next.add(sessionId)
    else next.delete(sessionId)
    runningSessionIds.value = next
    const summary = sessions.value.find(s => s.id === sessionId)
    if (summary) {
      summary.running = running
      if (running) summary.status = 'running'
      else if (summary.status === 'running') summary.status = compactingSessionIds.value.has(sessionId) ? 'compacting' : 'idle'
    }
  }

  function markSessionCompacting(sessionId: string, compacting: boolean) {
    const next = new Set(compactingSessionIds.value)
    if (compacting) next.add(sessionId)
    else next.delete(sessionId)
    compactingSessionIds.value = next
    const summary = sessions.value.find(s => s.id === sessionId)
    if (summary) {
      if (compacting) summary.status = 'compacting'
      else if (summary.status === 'compacting') summary.status = runningSessionIds.value.has(sessionId) ? 'running' : 'idle'
    }
  }

  function getSessionMessages(sessionId: string): AgentMessage[] {
    if (!messagesBySession.value[sessionId]) {
      messagesBySession.value[sessionId] = []
    }
    return messagesBySession.value[sessionId]!
  }

  function replaceSessionMessages(sessionId: string, nextMessages: AgentMessage[]) {
    revokeMessageBlobUrls(messagesBySession.value[sessionId])
    messagesBySession.value[sessionId] = nextMessages
  }

  function setActiveAssistantMsgId(sessionId: string, msgId: string | null) {
    if (msgId) {
      activeAssistantMsgIdBySession.value[sessionId] = msgId
    } else {
      delete activeAssistantMsgIdBySession.value[sessionId]
    }
  }

  function closeThinkingOnMessage(msg: AgentMessage) {
    if (msg.thinking_streaming || (msg.thinking !== undefined && msg.thinking_completed_at === undefined)) {
      msg.thinking_streaming = false
      msg.thinking_completed_at = msg.thinking_completed_at ?? Date.now()
      msg.thinking_collapsed = true
    }
    if (msg.thinking !== undefined && !msg.thinking.trim()) {
      msg.thinking = undefined
    }
  }

  function ensureStreamingAssistantMessage(
    sessionId: string,
    opts?: { splitIfPending?: boolean },
  ): AgentMessage {
    const list = getSessionMessages(sessionId)
    const existingId = activeAssistantMsgIdBySession.value[sessionId]
    const existingMsg = existingId ? list.find(m => m.id === existingId) : undefined
    // Once a bubble has already executed tool calls, any subsequent thinking/text delta
    // belongs to a new LLM step even if pendingTurnSplitBySession was lost (e.g. SSE reconnect).
    const shouldSplit = Boolean(
      opts?.splitIfPending && (
        pendingTurnSplitBySession.has(sessionId)
        || Boolean(existingMsg?.tool_calls && existingMsg.tool_calls.length > 0)
      ),
    )
    if (shouldSplit) {
      pendingTurnSplitBySession.delete(sessionId)
      if (existingMsg) {
        existingMsg.streaming = false
        closeThinkingOnMessage(existingMsg)
      }
      setActiveAssistantMsgId(sessionId, null)
    } else if (existingMsg) {
      return existingMsg
    }
    const msg: AgentMessage = {
      id: makeLocalId('ast'),
      role: 'assistant',
      kind: 'chat',
      text: '',
      thinking: '',
      thinking_collapsed: false,
      thinking_streaming: false,
      tool_calls: [],
      timestamp: Date.now(),
      streaming: true,
    }
    list.push(msg)
    setActiveAssistantMsgId(sessionId, msg.id)
    return msg
  }

  function isEmptyAssistantMessage(msg: AgentMessage): boolean {
    return (
      msg.role === 'assistant'
      && msg.kind !== 'task_finish'
      && !msg.text
      && !(msg.thinking && msg.thinking.trim())
      && !(msg.images && msg.images.length > 0)
      && !(msg.tool_calls && msg.tool_calls.length > 0)
      && !msg.error
      && !msg.aborted
    )
  }

  function clearStaleStreamingFlags(sessionId: string) {
    const list = messagesBySession.value[sessionId]
    if (!list) return
    for (const msg of list) {
      if (msg.streaming) {
        msg.streaming = false
        closeThinkingOnMessage(msg)
      }
    }
    setActiveAssistantMsgId(sessionId, null)
    pendingTurnSplitBySession.delete(sessionId)
  }

  // ── 16ms SSE Delta 合帧队列 ────────────────────────────────
  function flushPendingDeltas(sessionId: string) {
    const timer = deltaFlushTimers.get(sessionId)
    if (timer) {
      clearTimeout(timer)
      deltaFlushTimers.delete(sessionId)
    }
    const batch = pendingDeltasBySession.get(sessionId)
    if (!batch) return
    pendingDeltasBySession.delete(sessionId)

    if (batch.thinking) {
      if (statusNoticeBySession.value[sessionId]?.kind === 'retrying') {
        statusNoticeBySession.value[sessionId] = null
      }
      const msg = ensureStreamingAssistantMessage(sessionId, { splitIfPending: true })
      if (msg.thinking_started_at === undefined) {
        msg.thinking_started_at = Date.now()
      }
      msg.thinking_completed_at = undefined
      msg.thinking_streaming = true
      msg.thinking = (msg.thinking || '') + batch.thinking
      msg.thinking_collapsed = false
      bumpTakeoverWatchdog(sessionId)
    }

    if (batch.text) {
      if (statusNoticeBySession.value[sessionId]?.kind === 'retrying') {
        statusNoticeBySession.value[sessionId] = null
      }
      const msg = ensureStreamingAssistantMessage(sessionId, { splitIfPending: true })
      closeThinkingOnMessage(msg)
      msg.text += batch.text
      bumpTakeoverWatchdog(sessionId)
    }

    if (batch.toolUpdates.size > 0) {
      const msg = ensureStreamingAssistantMessage(sessionId)
      for (const [callId, upd] of batch.toolUpdates.entries()) {
        const tc = msg.tool_calls?.find(t => t.call_id === callId)
        if (!tc) continue
        if (upd.mode === 'replace') {
          tc.partial_output = upd.value
        } else {
          tc.partial_output = (tc.partial_output || '') + upd.value
        }
      }
      bumpTakeoverWatchdog(sessionId)
    }
  }

  function clearPendingDeltas(sessionId: string) {
    const timer = deltaFlushTimers.get(sessionId)
    if (timer) {
      clearTimeout(timer)
      deltaFlushTimers.delete(sessionId)
    }
    pendingDeltasBySession.delete(sessionId)
  }

  function enqueueDeltaBatch(sessionId: string, ev: AgentSseEvent): boolean {
    if (ev.type !== 'thinking_delta' && ev.type !== 'text_delta' && ev.type !== 'tool_update') {
      return false
    }
    let batch = pendingDeltasBySession.get(sessionId)
    if (!batch) {
      batch = { thinking: '', text: '', toolUpdates: new Map() }
      pendingDeltasBySession.set(sessionId, batch)
    }
    const data = ev.data
    if (ev.type === 'thinking_delta') {
      batch.thinking += String(data.delta ?? data.text ?? '')
    } else if (ev.type === 'text_delta') {
      // If thinking was buffered before text in the same frame, flush thinking first so order stays intact.
      if (batch.thinking) {
        flushPendingDeltas(sessionId)
        batch = { thinking: '', text: '', toolUpdates: new Map() }
        pendingDeltasBySession.set(sessionId, batch)
      }
      batch.text += String(data.delta ?? data.text ?? '')
    } else {
      const callId = String(data.call_id ?? data.id ?? '')
      if (callId) {
        if (typeof data.text === 'string') {
          batch.toolUpdates.set(callId, { mode: 'replace', value: data.text })
        } else {
          const chunk = String(data.delta ?? data.output ?? '')
          const prev = batch.toolUpdates.get(callId)
          if (prev) {
            prev.value += chunk
          } else {
            batch.toolUpdates.set(callId, { mode: 'append', value: chunk })
          }
        }
      }
    }

    if (!deltaFlushTimers.has(sessionId)) {
      const timer = setTimeout(() => {
        deltaFlushTimers.delete(sessionId)
        flushPendingDeltas(sessionId)
      }, SSE_BATCH_INTERVAL_MS)
      deltaFlushTimers.set(sessionId, timer)
    }
    return true
  }

  // ── 异步后台任务 finish 处理（绝不拆裂活跃流式气泡）────────
  function applyTaskFinish(sessionId: string, data: Record<string, unknown>) {
    flushPendingDeltas(sessionId)
    const taskId = typeof data.task_id === 'string' ? data.task_id : ''
    const callId = typeof data.call_id === 'string' ? data.call_id : ''
    if (taskId) removeBackgroundTask(sessionId, taskId)
    const status = String(data.status ?? 'done')
    const label = String(data.label ?? data.tool ?? i18n.global.t('agent.tasks.title'))
    const durationMs = typeof data.duration_ms === 'number' && Number.isFinite(data.duration_ms)
      ? data.duration_ms
      : undefined
    const fileDiff = normalizeFileDiff(data.file_diff)
    const now = Date.now()

    const list = messagesBySession.value[sessionId]
    if (list) {
      for (const m of list) {
        if (!m.tool_calls?.length) continue
        for (const tc of m.tool_calls) {
          if ((taskId && tc.task_id === taskId) || (callId && tc.call_id === callId)) {
            tc.status = status === 'done' ? 'done' : (status === 'cancelled' ? 'denied' : 'error')
            tc.ended_at = now
            if (durationMs !== undefined) tc.duration_ms = durationMs
            if (data.result !== undefined) tc.result = data.result
            if (fileDiff) tc.file_diff = fileDiff
          }
        }
      }
    }

    if (fileDiff && status === 'done') {
      emitFileChanged({
        sessionId,
        callId: callId || (taskId ? `finish_${taskId}` : makeLocalId('fin_tc')),
        tool: typeof data.tool === 'string' && data.tool ? data.tool : 'bg_task',
        path: fileDiff.path,
        status: fileDiff.status,
        fileDiff,
        timestamp: now,
      })
    }

    if (taskId && handledFinishTaskIds.has(taskId)) return
    if (taskId) {
      handledFinishTaskIds.add(taskId)
      if (handledFinishTaskIds.size > MAX_HANDLED_FINISH_TASK_IDS) {
        const first = handledFinishTaskIds.values().next().value
        if (first) handledFinishTaskIds.delete(first)
      }
    }

    if (status === 'cancelled' || status === 'lost') return
    if (!messagesBySession.value[sessionId]) return

    const toolName = typeof data.tool === 'string' && data.tool ? data.tool : 'bg_task'
    const tcStatus: AgentToolCall['status'] = status === 'done' ? 'done' : 'error'
    const prefix = status === 'done' ? 'finish' : status
    const resultPayload = data.result !== undefined
      ? data.result
      : (typeof data.summary === 'string' && data.summary ? data.summary : undefined)

    const finishMsg: AgentMessage = {
      id: makeLocalId('fin'),
      role: 'assistant',
      kind: 'task_finish',
      text: '',
      tool_calls: [
        {
          call_id: taskId ? `finish_${taskId}` : makeLocalId('fin_tc'),
          name: toolName,
          label: `${prefix} · ${label}`,
          category: classifyToolCategory(toolName),
          status: tcStatus,
          is_async_finish: true,
          ...(resultPayload !== undefined ? { result: resultPayload } : {}),
          ...(tcStatus === 'error' && typeof data.summary === 'string' ? { error: data.summary } : {}),
          ...(fileDiff ? { file_diff: fileDiff } : {}),
          started_at: durationMs !== undefined ? Math.max(0, now - durationMs) : now,
          ended_at: now,
          ...(durationMs !== undefined ? { duration_ms: durationMs } : {}),
        },
      ],
      timestamp: now,
      streaming: false,
    }

    const sessionList = getSessionMessages(sessionId)
    const activeId = activeAssistantMsgIdBySession.value[sessionId]
    if (activeId) {
      // Insert ahead of the active streaming anchor so streaming text/tools stay unbroken at the tail.
      const activeIdx = sessionList.findIndex(m => m.id === activeId)
      if (activeIdx >= 0) {
        sessionList.splice(activeIdx, 0, finishMsg)
        return
      }
    }
    sessionList.push(finishMsg)
  }

  // ── 唯一持久 SSE 事件流 + 页面生命周期对账 ────────────────
  function resolveEventConnWaiters(connId: string | null) {
    if (eventConnReadyResolvers.length === 0) return
    const waiters = eventConnReadyResolvers.splice(0, eventConnReadyResolvers.length)
    for (const resolve of waiters) resolve(connId)
  }

  function resetEventHeartbeatTimer(controller: AbortController) {
    if (eventStreamHeartbeatTimer) {
      clearTimeout(eventStreamHeartbeatTimer)
      eventStreamHeartbeatTimer = null
    }
    if (eventStreamController !== controller || controller.signal.aborted) return
    eventStreamHeartbeatTimer = setTimeout(() => {
      if (eventStreamController === controller && !controller.signal.aborted) {
        controller.abort('heartbeat_timeout')
      }
    }, SSE_HEARTBEAT_TIMEOUT_MS)
  }

  function clearEventHeartbeatTimer() {
    if (eventStreamHeartbeatTimer) {
      clearTimeout(eventStreamHeartbeatTimer)
      eventStreamHeartbeatTimer = null
    }
  }

  function installPageLifecycleListeners() {
    if (pageLifecycleInstalled || typeof window === 'undefined' || typeof document === 'undefined') {
      return
    }
    pageLifecycleInstalled = true

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return
      const now = Date.now()
      if (
        eventStreamWanted
        && (!eventStreamController || (lastEventStreamActivityAt > 0 && now - lastEventStreamActivityAt >= FOREGROUND_RESYNC_THRESHOLD_MS))
      ) {
        reconnectGlobalEvents({ markDisconnected: true })
        return
      }
      if (activeSessionId.value && lastEventStreamActivityAt > 0 && now - lastEventStreamActivityAt >= FOREGROUND_RESYNC_THRESHOLD_MS) {
        void resyncSession(activeSessionId.value)
      }
    })

    window.addEventListener('online', () => {
      if (eventStreamWanted) {
        reconnectGlobalEvents({ markDisconnected: true })
      } else if (activeSessionId.value) {
        void resyncSession(activeSessionId.value)
      }
    })
  }

  function scheduleEventStreamReconnect() {
    if (!eventStreamWanted || eventStreamReconnectTimer) return
    const delay = eventStreamReconnectDelayMs
    eventStreamReconnectDelayMs = Math.min(4000, eventStreamReconnectDelayMs * 2)
    eventStreamReconnectTimer = setTimeout(() => {
      eventStreamReconnectTimer = null
      if (eventStreamWanted) connectGlobalEvents()
    }, delay)
  }

  function reconnectGlobalEvents(opts?: { markDisconnected?: boolean }) {
    clearEventHeartbeatTimer()
    eventConnId.value = null
    if (opts?.markDisconnected) {
      eventStreamHadDisconnect = true
    }
    if (eventStreamController) {
      const prev = eventStreamController
      eventStreamController = null
      prev.abort('reconnect')
    }
    if (eventStreamReconnectTimer) {
      clearTimeout(eventStreamReconnectTimer)
      eventStreamReconnectTimer = null
    }
    if (eventStreamWanted) {
      eventStreamReconnectDelayMs = 500
      connectGlobalEvents()
    }
  }

  async function ensureEventConnId(timeoutMs = 4000): Promise<string | null> {
    if (eventConnId.value) return eventConnId.value
    if (!eventStreamWanted) connectGlobalEvents()
    return new Promise<string | null>((resolve) => {
      if (eventConnId.value) {
        resolve(eventConnId.value)
        return
      }
      let settled = false
      const done = (id: string | null) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        const idx = eventConnReadyResolvers.indexOf(done)
        if (idx >= 0) eventConnReadyResolvers.splice(idx, 1)
        resolve(id)
      }
      const timer = setTimeout(() => done(eventConnId.value), timeoutMs)
      eventConnReadyResolvers.push(done)
    })
  }

  function handleIncomingUnifiedEvent(ev: AgentSseEvent) {
    lastEventStreamActivityAt = Date.now()
    const data = ev.data
    if (ev.type === 'heartbeat') return

    if (ev.type === 'connected') {
      const cid = typeof data.conn_id === 'string' && data.conn_id ? data.conn_id : null
      eventConnId.value = cid
      eventStreamReconnectDelayMs = 500
      resolveEventConnWaiters(cid)

      const nextRunning = new Set<string>()
      if (Array.isArray(data.active_sessions)) {
        for (const sid of data.active_sessions) {
          if (typeof sid === 'string' && sid) nextRunning.add(sid)
        }
      }
      runningSessionIds.value = nextRunning

      const nextCompacting = new Set<string>()
      if (Array.isArray(data.compacting_sessions)) {
        for (const sid of data.compacting_sessions) {
          if (typeof sid === 'string' && sid) nextCompacting.add(sid)
        }
      }
      compactingSessionIds.value = nextCompacting

      const wasDisconnected = eventStreamHadDisconnect
      eventStreamHadDisconnect = false
      if (activeSessionId.value && (wasDisconnected || nextRunning.has(activeSessionId.value) || nextCompacting.has(activeSessionId.value))) {
        void resyncSession(activeSessionId.value)
      }
      return
    }

    const sessionId = typeof data.session_id === 'string' ? data.session_id : ''
    if (!sessionId) return

    // Buffer ALL session-scoped events (including status/tasks/title/interactions) while snapshot reconciliation is in flight.
    const reconcileBuf = reconcilingBuffersBySession.get(sessionId)
    if (reconcileBuf) {
      reconcileBuf.push(ev)
      return
    }

    enqueueSseEvent(sessionId, ev)
  }

  function connectGlobalEvents() {
    eventStreamWanted = true
    installPageLifecycleListeners()
    if (typeof window === 'undefined' || typeof fetch === 'undefined') return
    if (eventStreamController) return
    if (eventStreamReconnectTimer) {
      clearTimeout(eventStreamReconnectTimer)
      eventStreamReconnectTimer = null
    }

    const controller = new AbortController()
    eventStreamController = controller
    lastEventStreamActivityAt = Date.now()
    resetEventHeartbeatTimer(controller)

    void (async () => {
      let shouldReconnect = true
      try {
        const res = await fetch('/api/agent/events', {
          headers: { Accept: 'text/event-stream' },
          signal: controller.signal,
        })
        if (res.status === 401) {
          shouldReconnect = false
          redirectToLogin()
          return
        }
        if (!res.ok) {
          eventStreamHadDisconnect = true
          return
        }
        resetEventHeartbeatTimer(controller)
        await readSseStream(
          res,
          (ev) => {
            resetEventHeartbeatTimer(controller)
            handleIncomingUnifiedEvent(ev)
          },
          controller.signal,
          () => {
            lastEventStreamActivityAt = Date.now()
            resetEventHeartbeatTimer(controller)
          },
        )
        eventStreamHadDisconnect = true
      } catch {
        if (!controller.signal.aborted || controller.signal.reason === 'heartbeat_timeout') {
          eventStreamHadDisconnect = true
        }
      } finally {
        if (eventStreamController === controller) {
          clearEventHeartbeatTimer()
          eventStreamController = null
          eventConnId.value = null
        }
        if (shouldReconnect && eventStreamWanted && controller.signal.reason !== 'disconnect' && controller.signal.reason !== 'reconnect') {
          eventStreamHadDisconnect = true
          scheduleEventStreamReconnect()
        }
      }
    })()
  }

  function disconnectGlobalEvents() {
    eventStreamWanted = false
    eventStreamReconnectDelayMs = 500
    eventStreamHadDisconnect = false
    clearEventHeartbeatTimer()
    if (eventStreamReconnectTimer) {
      clearTimeout(eventStreamReconnectTimer)
      eventStreamReconnectTimer = null
    }
    if (eventStreamController) {
      const ctrl = eventStreamController
      eventStreamController = null
      ctrl.abort('disconnect')
    }
    eventConnId.value = null
    resolveEventConnWaiters(null)
  }

  async function attachSession(
    sessionId: string,
    afterSeq = lastSeqBySession.get(sessionId) ?? 0,
  ): Promise<{ ok: boolean; status: number; code?: string; attached?: boolean; resyncRequired?: boolean }> {
    const connId = await ensureEventConnId()
    if (!connId) {
      setSessionLock(sessionId, 'disconnected')
      return { ok: false, status: 0, code: 'disconnected' }
    }
    const res = await postResult<{
      ok?: boolean
      status?: AgentSessionStatus
      attached?: boolean
      last_seq?: number
      resync_required?: boolean
      code?: string
      error?: string
    }>(
      `/api/agent/sessions/${encodeURIComponent(sessionId)}/attach`,
      { conn_id: connId, after_seq: afterSeq },
      { silent: true },
    )
    if (res.status === 409) {
      const code = (res.errorData as { code?: string } | undefined)?.code
      if (code === 'session_in_use') {
        setSessionLock(sessionId, 'in_use')
        markSessionRunning(sessionId, true)
        return { ok: false, status: 409, code }
      }
    }
    if (!res.ok || !res.data?.ok) {
      setSessionLock(sessionId, 'disconnected')
      return { ok: false, status: res.status }
    }
    clearSessionLock(sessionId)
    if (res.data.status === 'idle') {
      markSessionRunning(sessionId, false)
    } else if (res.data.status === 'running') {
      markSessionRunning(sessionId, true)
    }
    return {
      ok: true,
      status: 200,
      attached: Boolean(res.data.attached),
      resyncRequired: Boolean(res.data.resync_required),
    }
  }

  async function reconcileSession(
    sessionId: string,
    opts?: { markDisconnectedOnError?: boolean; setLoadError?: boolean },
  ): Promise<boolean> {
    if (!sessionId) return false
    const existing = inflightResyncBySession.get(sessionId)
    if (existing) {
      return existing
    }

    const task = (async (): Promise<boolean> => {
      let ok = false
      flushPendingDeltas(sessionId)
      clearStaleStreamingFlags(sessionId)
      clearSessionLock(sessionId)

      const buffer: AgentSseEvent[] = []
      reconcilingBuffersBySession.set(sessionId, buffer)
      let snapshotSeq = 0
      let isRunning = false
      try {
        const fetchSnapshot = async () => {
          const cid = eventConnId.value
          const qs = cid ? `?conn_id=${encodeURIComponent(cid)}` : ''
          return getResult<AgentSessionDetail>(
            `/api/agent/sessions/${encodeURIComponent(sessionId)}${qs}`,
            { silent: true },
          )
        }

        const res = await fetchSnapshot()
        if (!res.ok || !res.data) {
          if (opts?.setLoadError) {
            lastError.value = res.error || i18n.global.t('agent.err.session_load_failed')
          }
          if (opts?.markDisconnectedOnError && runningSessionIds.value.has(sessionId)) {
            setSessionLock(sessionId, 'disconnected')
          }
          return false
        }
        ok = true
        let applied = applySessionDetail(sessionId, res.data)
        snapshotSeq = applied.lastSeq
        isRunning = applied.isRunning

        if (applied.isRunning) {
          if (applied.inUseByOther) {
            setSessionLock(sessionId, 'in_use')
          } else {
            const attached = await attachSession(sessionId, snapshotSeq)
            if (attached.ok && attached.resyncRequired) {
              const res2 = await fetchSnapshot()
              if (res2.ok && res2.data) {
                applied = applySessionDetail(sessionId, res2.data)
                snapshotSeq = applied.lastSeq
                isRunning = applied.isRunning
              }
            }
          }
        }
      } finally {
        reconcilingBuffersBySession.delete(sessionId)
      }

      if (!ok) return false
      for (const bufferedEv of buffer) {
        if (typeof bufferedEv.seq === 'number') {
          // If snapshot is already idle, skip stale run-scoped events from the just-finished run.
          if (!isRunning || bufferedEv.seq <= snapshotSeq) continue
        }
        enqueueSseEvent(sessionId, bufferedEv)
      }
      return true
    })().finally(() => {
      inflightResyncBySession.delete(sessionId)
    })

    inflightResyncBySession.set(sessionId, task)
    return task
  }

  async function resyncSession(sessionId: string): Promise<void> {
    await reconcileSession(sessionId, { markDisconnectedOnError: true })
  }

  function finalizeStreamingMessage(
    sessionId: string,
    opts?: { aborted?: boolean; error?: string; cleanEnd?: boolean; createIfMissing?: boolean },
  ) {
    flushPendingDeltas(sessionId)
    const list = getSessionMessages(sessionId)
    const existingId = activeAssistantMsgIdBySession.value[sessionId]
    let msg = existingId ? list.find(m => m.id === existingId) : undefined
    if (!msg && opts?.createIfMissing) {
      msg = ensureStreamingAssistantMessage(sessionId)
    }
    if (msg) {
      msg.streaming = false
      if (opts?.aborted) msg.aborted = true
      if (opts?.error) msg.error = opts.error
      closeThinkingOnMessage(msg)
      if (msg.tool_calls?.length) {
        const now = Date.now()
        for (const tc of msg.tool_calls) {
          // Keep background tasks spinning until their task_finish event arrives.
          if (tc.status === 'running' && tc.task_id) {
            continue
          }
          if (tc.status === 'running' || tc.status === 'pending_confirm') {
            if (tc.status === 'pending_confirm') {
              tc.status = opts?.aborted ? 'denied' : 'error'
            } else {
              tc.status = opts?.cleanEnd && !opts?.aborted && !opts?.error ? 'done' : 'error'
            }
            tc.ended_at = now
            tc.duration_ms = Math.max(0, now - tc.started_at)
            if (opts?.error && !tc.error) {
              tc.error = opts.error
            }
          }
        }
      }
      if (isEmptyAssistantMessage(msg)) {
        const idx = list.indexOf(msg)
        if (idx >= 0) list.splice(idx, 1)
      }
    }
    setActiveAssistantMsgId(sessionId, null)
    pendingTurnSplitBySession.delete(sessionId)
  }

  // ── 浮窗控制 ───────────────────────────────────────────────
  function setOpen(value: boolean) {
    open.value = value
    if (value) unreadCount.value = 0
  }

  // ── 健康 / 服务控制 / 配置 / 模型目录 / 提示词 / 工具 ───────
  async function loadHealth(): Promise<AgentHealthResponse | null> {
    const res = await getResult<AgentHealthResponse>('/api/agent/status', { silent: true })
    if (res.ok && res.data) {
      health.value = res.data
      return res.data
    }
    health.value = { running: false, reason: res.error || 'unavailable' }
    return health.value
  }

  async function controlService(action: 'start' | 'stop' | 'restart'): Promise<{
    ok: boolean
    data?: AgentHealthResponse
    error?: string
  }> {
    const res = await postResult<AgentHealthResponse & { error?: string }>(
      `/api/agent/${action}`,
      {},
      { silent: true },
    )
    if (!res.ok) {
      return { ok: false, error: res.error || `HTTP ${res.status}` }
    }
    if (res.data && typeof res.data.running === 'boolean') {
      health.value = { ...(health.value ?? {}), ...res.data }
    }
    return { ok: true, data: res.data ?? undefined }
  }

  function startService() {
    return controlService('start')
  }

  function stopService() {
    return controlService('stop')
  }

  function restartService() {
    return controlService('restart')
  }

  let inflightLoadConfig: Promise<AgentConfig | null> | null = null

  async function loadConfig(): Promise<AgentConfig | null> {
    if (inflightLoadConfig) return inflightLoadConfig
    configLoading.value = true
    inflightLoadConfig = (async () => {
      try {
        const res = await getResult<AgentConfig | { config?: AgentConfig; data?: AgentConfig }>(
          '/api/agent/config',
          { silent: true },
        )
        if (!res.ok || !res.data) return null
        const raw = res.data as Record<string, unknown>
        const payload = (raw.config ?? raw.data ?? raw) as Partial<AgentConfig>
        config.value = normalizeAgentConfig(payload)
        configLoaded.value = true
        return config.value
      } finally {
        configLoading.value = false
        inflightLoadConfig = null
      }
    })()
    return inflightLoadConfig
  }

  async function saveConfig(
    nextConfig: Partial<AgentConfig>,
  ): Promise<{ ok: boolean; config?: AgentConfig; error?: string }> {
    const res = await patchResult<AgentConfig | { ok?: boolean; config?: AgentConfig; data?: AgentConfig }>(
      '/api/agent/config',
      nextConfig as Record<string, unknown>,
      { silent: true },
    )
    if (!res.ok) {
      return {
        ok: false,
        error: apiErrorText(res.errorData, res.error || `HTTP ${res.status}`),
      }
    }
    if (res.data) {
      const raw = res.data as Record<string, unknown>
      const payload = (raw.config ?? raw.data ?? raw) as Partial<AgentConfig>
      if (payload && ('providers' in payload || 'default_provider' in payload)) {
        config.value = normalizeAgentConfig(payload)
      } else {
        await loadConfig()
      }
    } else {
      await loadConfig()
    }
    configLoaded.value = true
    return { ok: true, config: config.value }
  }

  async function loadCatalog(opts?: { refresh?: boolean; includeNoTools?: boolean }): Promise<AgentModelCatalog | null> {
    catalogLoading.value = true
    catalogError.value = ''
    try {
      const params = new URLSearchParams()
      if (opts?.refresh) params.set('refresh', '1')
      if (opts?.includeNoTools) params.set('include_no_tools', '1')
      const qs = params.toString()
      const url = qs ? `/api/agent/models?${qs}` : '/api/agent/models'
      const res = await getResult<AgentModelCatalog>(url, { silent: true })
      if (!res.ok || !res.data) {
        catalogError.value = res.error || `HTTP ${res.status}`
        return null
      }
      catalog.value = res.data
      return res.data
    } finally {
      catalogLoading.value = false
    }
  }

  async function loadAgentsMd(): Promise<AgentAgentsMdResponse | null> {
    agentsMdLoading.value = true
    try {
      const res = await getResult<AgentAgentsMdResponse>('/api/agent/agents-md', { silent: true })
      if (!res.ok || !res.data) {
        return null
      }
      agentsMd.value = res.data
      return res.data
    } finally {
      agentsMdLoading.value = false
    }
  }

  async function saveAgentsMd(
    content: string,
  ): Promise<{ ok: boolean; data?: AgentAgentsMdResponse; error?: string }> {
    const res = await putResult<AgentAgentsMdResponse>(
      '/api/agent/agents-md',
      { content },
      { silent: true },
    )
    if (!res.ok || !res.data) {
      return { ok: false, error: res.error || `HTTP ${res.status}` }
    }
    agentsMd.value = res.data
    return { ok: true, data: res.data }
  }

  async function loadTools(): Promise<AgentToolMeta[]> {
    toolsLoading.value = true
    try {
      const res = await getResult<AgentToolsResponse>('/api/agent/tools', { silent: true })
      if (!res.ok || !res.data) {
        return toolsMeta.value
      }
      toolsMeta.value = Array.isArray(res.data.tools) ? res.data.tools : []
      return toolsMeta.value
    } finally {
      toolsLoading.value = false
    }
  }

  // ── 会话 CRUD 与版本树 ─────────────────────────────────────
  async function loadSessions(): Promise<AgentSessionSummary[]> {
    sessionsLoading.value = true
    try {
      const res = await getResult<{ sessions?: AgentSessionSummary[] } | AgentSessionSummary[]>(
        '/api/agent/sessions',
        { silent: true },
      )
      if (!res.ok || !res.data) return sessions.value
      const list = Array.isArray(res.data) ? res.data : (res.data.sessions ?? [])
      sessions.value = list
        .map(item => pickSessionSummary(item as unknown as Record<string, unknown>))
        .sort(
          (a, b) => toTimestampMs(b.updated_at || b.created_at) - toTimestampMs(a.updated_at || a.created_at),
        )
      const running = new Set<string>()
      const compacting = new Set<string>()
      for (const s of sessions.value) {
        if (s.status === 'compacting') compacting.add(s.id)
        else if (s.status === 'running' || s.running) running.add(s.id)
      }
      runningSessionIds.value = running
      compactingSessionIds.value = compacting
      sessionsLoaded.value = true
      return sessions.value
    } finally {
      sessionsLoading.value = false
    }
  }

  function startNewSession() {
    if (activeSessionId.value) {
      revokeMessageBlobUrls(messagesBySession.value[activeSessionId.value])
    }
    activeSessionId.value = null
    treeNodes.value = []
    leafId.value = null
  }

  async function createSession(opts?: {
    title?: string
    mode?: AgentMode
    provider?: string
    model?: string
    thinking?: AgentThinkingLevel
  }): Promise<AgentSessionSummary | null> {
    if (activeSessionId.value) {
      revokeMessageBlobUrls(messagesBySession.value[activeSessionId.value])
    }
    const provider = opts?.provider ?? config.value.default_provider ?? ''
    const model = opts?.model ?? config.value.default_model ?? ''
    const resolvedModelInfo = findModelInfo(provider, model)
    const thinking = opts?.thinking ?? getDefaultThinkingLevel(resolvedModelInfo)
    const body = {
      title: opts?.title || '',
      mode: normalizeAgentMode(opts?.mode ?? config.value.default_mode),
      provider,
      model,
      thinking,
    }
    const res = await postResult<{ session?: AgentSessionSummary } & Partial<AgentSessionSummary>>(
      '/api/agent/sessions',
      body,
      { silent: true },
    )
    if (!res.ok || !res.data) {
      lastError.value = res.error || i18n.global.t('agent.err.session_create_failed')
      return null
    }
    const created = pickSessionSummary((res.data.session ?? res.data) as unknown as Record<string, unknown>)
    sessions.value = [created, ...sessions.value.filter(s => s.id !== created.id)]
    activeSessionId.value = created.id
    messagesBySession.value[created.id] = []
    queuedBySession.value[created.id] = { steering: [], follow_up: [] }
    statusNoticeBySession.value[created.id] = null
    treeNodes.value = []
    leafId.value = null
    return created
  }

  function applySessionDetail(sessionId: string, detail: AgentSessionDetail) {
    const sessionObj = detail.session
    if (sessionObj?.id) {
      const summary = pickSessionSummary(sessionObj as unknown as Record<string, unknown>)
      const idx = sessions.value.findIndex(s => s.id === summary.id)
      if (idx >= 0) sessions.value[idx] = summary
      else sessions.value = [summary, ...sessions.value]
    }

    const parsedUsage = normalizeContextUsage(sessionObj?.context_usage)
    if (parsedUsage) {
      contextUsageBySession.value[sessionId] = parsedUsage
    }

    const rawActiveTasks = sessionObj?.active_tasks
    if (Array.isArray(rawActiveTasks)) {
      const parsedTasks: AgentBackgroundTask[] = []
      for (const rawTask of rawActiveTasks) {
        const parsed = normalizeBackgroundTask(rawTask, sessionId)
        if (parsed && parsed.status === 'running') parsedTasks.push(parsed)
      }
      setSessionBackgroundTasks(sessionId, parsedTasks)
    }

    const normalized = normalizeMessages(sessionObj?.messages)
    if (Array.isArray(rawActiveTasks) && rawActiveTasks.length > 0) {
      const activeByCallId = new Map<string, string>()
      for (const t of rawActiveTasks) {
        if (t && t.status === 'running' && t.call_id && t.id) {
          activeByCallId.set(t.call_id, t.id)
        }
      }
      if (activeByCallId.size > 0) {
        for (const m of normalized) {
          for (const tc of m.tool_calls ?? []) {
            const tid = activeByCallId.get(tc.call_id)
            if (tid) {
              tc.status = 'running'
              tc.task_id = tid
            }
          }
        }
      }
    }
    replaceSessionMessages(sessionId, normalized)

    if (activeSessionId.value === sessionId) {
      const treeInfo = extractTreeInfo(sessionObj?.tree)
      if (treeInfo.nodes !== null) {
        treeNodes.value = treeInfo.nodes
      }
      const rawLeafId = sessionObj?.leaf_id !== undefined ? sessionObj.leaf_id : treeInfo.leafId
      if (typeof rawLeafId === 'string' || rawLeafId === null) {
        leafId.value = rawLeafId
      }
    }

    const rawStatus = sessionObj?.status
    const status: AgentSessionStatus =
      rawStatus === 'running' || rawStatus === 'compacting'
        ? rawStatus
        : (sessionObj?.running ? 'running' : 'idle')
    const isRunning = status === 'running'
    const isCompacting = status === 'compacting'
    const inUseByOther = Boolean(sessionObj?.in_use_by_other)
    const rawLastSeq = sessionObj?.last_seq
    const lastSeq = typeof rawLastSeq === 'number' && Number.isFinite(rawLastSeq) && rawLastSeq > 0 ? rawLastSeq : 0
    lastSeqBySession.set(sessionId, lastSeq)

    markSessionRunning(sessionId, isRunning)
    markSessionCompacting(sessionId, isCompacting)

    if (isCompacting) {
      statusNoticeBySession.value[sessionId] = { kind: 'compacting' }
    } else if (isRunning && sessionObj?.retry_info) {
      const retry = sessionObj.retry_info
      statusNoticeBySession.value[sessionId] = {
        kind: 'retrying',
        ...(typeof retry.attempt === 'number' ? { attempt: retry.attempt } : {}),
        ...(typeof retry.max_attempts === 'number' ? { max_attempts: retry.max_attempts } : {}),
        ...(typeof retry.error_message === 'string' && retry.error_message ? { text: retry.error_message } : {}),
      }
    } else if (!isRunning) {
      statusNoticeBySession.value[sessionId] = null
    }

    if (sessionObj?.queued !== undefined) {
      queuedBySession.value[sessionId] = normalizeQueuedMessages(sessionObj.queued)
    } else if (!isRunning) {
      queuedBySession.value[sessionId] = { steering: [], follow_up: [] }
    }

    if (Array.isArray(sessionObj?.pending_confirmations)) {
      const others = pendingConfirmations.value.filter(c => c.session_id !== sessionId)
      const nextForSession: AgentPendingConfirm[] = []
      for (const rec of sessionObj.pending_confirmations) {
        if (!rec?.call_id || !rec.tool) continue
        const rawArgs = rec.arguments ?? rec.args
        nextForSession.push({
          call_id: rec.call_id,
          session_id: sessionId,
          tool: rec.tool,
          label: rec.label || rec.tool,
          category: (rec.category === 'ui' || rec.category === 'bash' || rec.category === 'native')
            ? rec.category
            : classifyToolCategory(rec.tool),
          args: rawArgs && typeof rawArgs === 'object' ? rawArgs : {},
          summary: rec.summary || '',
          created_at: Date.now(),
        })
      }
      pendingConfirmations.value = [...others, ...nextForSession]
    }

    if (Array.isArray(sessionObj?.pending_questions)) {
      const others = pendingQuestions.value.filter(q => q.session_id !== sessionId)
      const nextForSession: AgentPendingQuestion[] = []
      for (const rec of sessionObj.pending_questions) {
        if (!rec?.call_id || !rec.question) continue
        const options: AgentQuestionOption[] = Array.isArray(rec.options)
          ? rec.options
              .filter(o => Boolean(o && typeof o === 'object'))
              .map(o => ({
                label: String(o.label ?? '').trim(),
                ...(typeof o.description === 'string' && o.description.trim()
                  ? { description: o.description.trim() }
                  : {}),
              }))
              .filter(o => Boolean(o.label))
          : []
        nextForSession.push({
          call_id: rec.call_id,
          session_id: sessionId,
          question: rec.question,
          options,
          multi_select: Boolean(rec.multi_select),
          allow_custom: rec.allow_custom !== false,
          created_at: Date.now(),
        })
      }
      pendingQuestions.value = [...others, ...nextForSession]
    }

    const rawTakeover = sessionObj?.takeover
    if (isRunning && rawTakeover?.active) {
      armTakeover(sessionId, rawTakeover.summary || '')
    } else if (!isRunning) {
      releaseTakeover(sessionId)
    }

    return { isRunning, isCompacting, inUseByOther, lastSeq }
  }

  async function selectSession(sessionId: string): Promise<boolean> {
    if (activeSessionId.value && activeSessionId.value !== sessionId) {
      revokeMessageBlobUrls(messagesBySession.value[activeSessionId.value])
    }
    activeSessionId.value = sessionId
    return reconcileSession(sessionId, { setLoadError: true })
  }

  async function refreshLockedSession(sessionId = activeSessionId.value): Promise<boolean> {
    if (!sessionId) return false
    clearPendingDeltas(sessionId)
    clearStaleStreamingFlags(sessionId)
    clearSessionLock(sessionId)
    const ok = await selectSession(sessionId)
    if (!ok) {
      setSessionLock(sessionId, 'disconnected')
    }
    return ok
  }

  async function refreshSessionSnapshot(sessionId: string): Promise<void> {
    if (runningSessionIds.value.has(sessionId) || compactingSessionIds.value.has(sessionId)) return
    const res = await getResult<AgentSessionDetail>(
      `/api/agent/sessions/${encodeURIComponent(sessionId)}`,
      { silent: true },
    )
    if (!res.ok || !res.data) return
    if (runningSessionIds.value.has(sessionId) || compactingSessionIds.value.has(sessionId)) return
    applySessionDetail(sessionId, res.data)
  }

  async function renameSession(sessionId: string, title: string): Promise<boolean> {
    return updateSessionSettings(sessionId, { title })
  }

  async function updateSessionSettings(
    sessionId: string,
    patch: Partial<Pick<AgentSessionSummary, 'title' | 'mode' | 'provider' | 'model' | 'thinking'>>,
  ): Promise<boolean> {
    const res = await patchResult<{ session?: AgentSessionSummary } & Partial<AgentSessionSummary>>(
      `/api/agent/sessions/${encodeURIComponent(sessionId)}`,
      patch,
      { silent: true },
    )
    if (!res.ok) {
      lastError.value = res.error || i18n.global.t('agent.err.session_update_failed')
      return false
    }
    const updated = (res.data?.session ?? res.data) as Partial<AgentSessionSummary> | undefined
    const target = sessions.value.find(s => s.id === sessionId)
    if (target) {
      const cleanedUpdated = updated ? { ...updated } : {}
      if (cleanedUpdated.mode !== undefined) {
        cleanedUpdated.mode = normalizeAgentMode(cleanedUpdated.mode)
      }
      Object.assign(target, patch, cleanedUpdated)
    }
    return true
  }

  function resetSessionRunTransientState(sessionId: string) {
    releaseTakeover(sessionId)
    markSessionRunning(sessionId, false)
    markSessionCompacting(sessionId, false)
    statusNoticeBySession.value[sessionId] = null
    queuedBySession.value[sessionId] = { steering: [], follow_up: [] }
    for (const q of pendingQuestions.value) {
      if (q.session_id === sessionId) clearQuestionDraft(q.call_id)
    }
    pendingConfirmations.value = pendingConfirmations.value.filter(c => c.session_id !== sessionId)
    pendingQuestions.value = pendingQuestions.value.filter(q => q.session_id !== sessionId)
  }

  async function deleteSession(
    sessionId: string,
    opts?: { skipAutoSelect?: boolean },
  ): Promise<boolean> {
    const res = await delResult(
      `/api/agent/sessions/${encodeURIComponent(sessionId)}`,
      undefined,
      { silent: true },
    )
    if (!res.ok) {
      lastError.value = res.error || i18n.global.t('agent.err.session_delete_failed')
      return false
    }
    clearPendingDeltas(sessionId)
    revokeMessageBlobUrls(messagesBySession.value[sessionId])
    resetSessionRunTransientState(sessionId)
    sessions.value = sessions.value.filter(s => s.id !== sessionId)
    delete messagesBySession.value[sessionId]
    delete backgroundTasksBySession.value[sessionId]
    delete contextUsageBySession.value[sessionId]
    delete queuedBySession.value[sessionId]
    delete statusNoticeBySession.value[sessionId]
    delete lockedConfirmIdBySession.value[sessionId]
    delete lockedQuestionIdBySession.value[sessionId]
    setActiveAssistantMsgId(sessionId, null)
    clearSessionLock(sessionId)
    lastSeqBySession.delete(sessionId)
    reconcilingBuffersBySession.delete(sessionId)
    previousTimelineRowsBySession.delete(sessionId)
    pendingTurnSplitBySession.delete(sessionId)
    runErrorNotifiedBySession.delete(sessionId)

    if (activeSessionId.value === sessionId) {
      const next = opts?.skipAutoSelect ? undefined : sessions.value[0]
      if (next) {
        await selectSession(next.id)
      } else {
        activeSessionId.value = null
        treeNodes.value = []
        leafId.value = null
      }
    }
    return true
  }

  async function loadTree(sessionId = activeSessionId.value): Promise<AgentTreeResponse | null> {
    if (!sessionId) return null
    treeLoading.value = true
    try {
      const res = await getResult<AgentTreeResponse>(
        `/api/agent/sessions/${encodeURIComponent(sessionId)}/tree`,
        { silent: true },
      )
      if (!res.ok || !res.data) return null
      if (activeSessionId.value === sessionId) {
        leafId.value = res.data.leaf_id ?? null
        treeNodes.value = Array.isArray(res.data.nodes) ? res.data.nodes : []
      }
      return res.data
    } finally {
      treeLoading.value = false
    }
  }

  function clearLocalRunState(sessionId: string) {
    clearPendingDeltas(sessionId)
    clearSessionLock(sessionId)
    runErrorNotifiedBySession.delete(sessionId)
    clearStaleStreamingFlags(sessionId)
    resetSessionRunTransientState(sessionId)
  }

  interface RawRestoredImage {
    data?: string
    mime_type?: string
    name?: string
    uploaded_filename?: string
    preview_url?: string
    size?: number
    path?: string
  }

  function normalizeRestoredImages(raw?: RawRestoredImage[] | null): AgentImageAttachment[] {
    if (!Array.isArray(raw)) return []
    return raw
      .filter((img): img is RawRestoredImage & { data: string } => Boolean(img && typeof img.data === 'string' && img.data))
      .map(img => ({
        data: img.data,
        mime_type: img.mime_type || 'application/octet-stream',
        ...(img.name ? { name: img.name } : {}),
        ...(img.uploaded_filename ? { uploaded_filename: img.uploaded_filename } : {}),
        ...(img.preview_url ? { preview_url: img.preview_url } : {}),
        ...(typeof img.size === 'number' ? { size: img.size } : {}),
        ...(img.path ? { path: img.path } : {}),
      }))
  }

  async function navigateTree(
    targetId: string,
    sessionId = activeSessionId.value,
    opts?: { action?: 'edit_user' | 'switch_branch' },
  ): Promise<{
    ok: boolean
    prevLeafId?: string | null
    editorText?: string
    editorImages?: AgentImageAttachment[]
    error?: string
  }> {
    if (!sessionId) return { ok: false }
    const action = opts?.action ?? 'switch_branch'
    const res = await postResult<{
      messages?: unknown[]
      leaf_id?: string | null
      prev_leaf_id?: string | null
      nodes?: AgentTreeNode[]
      tree?: AgentTreeNode[] | AgentTreeResponse
      context_usage?: AgentContextUsage | null
      editor_text?: string
      editor_images?: RawRestoredImage[]
    }>(
      `/api/agent/sessions/${encodeURIComponent(sessionId)}/navigate`,
      { target_id: targetId, abort_running: true, action },
      { silent: true },
    )
    if (!res.ok || !res.data) {
      const errMsg = res.error || httpStatusFallback(res.status)
      lastError.value = errMsg
      return { ok: false, error: errMsg }
    }
    clearLocalRunState(sessionId)
    if (Array.isArray(res.data.messages)) {
      replaceSessionMessages(sessionId, normalizeMessages(res.data.messages))
    }
    if (res.data.context_usage !== undefined) {
      const parsedUsage = normalizeContextUsage(res.data.context_usage)
      if (parsedUsage) contextUsageBySession.value[sessionId] = parsedUsage
    }
    if (activeSessionId.value === sessionId) {
      const treeInfo = extractTreeInfo(res.data.tree)
      const nextLeaf = res.data.leaf_id !== undefined ? res.data.leaf_id : treeInfo.leafId
      if (typeof nextLeaf === 'string' || nextLeaf === null) {
        leafId.value = nextLeaf
      }
      const nextNodes = Array.isArray(res.data.nodes) ? res.data.nodes : treeInfo.nodes
      if (nextNodes !== null) {
        treeNodes.value = nextNodes
      } else {
        void loadTree(sessionId)
      }
    }
    const editorImages = normalizeRestoredImages(res.data.editor_images)
    return {
      ok: true,
      ...(res.data.prev_leaf_id !== undefined ? { prevLeafId: res.data.prev_leaf_id } : {}),
      ...(typeof res.data.editor_text === 'string' ? { editorText: res.data.editor_text } : {}),
      ...(editorImages.length > 0 ? { editorImages } : {}),
    }
  }

  // ── SSE 事件分发处理 ───────────────────────────────────────
  async function handleUiToolCall(sessionId: string, data: Record<string, unknown>) {
    const callId = String(data.call_id ?? '')
    const tool = String(data.tool ?? data.name ?? '')
    const args = (data.args && typeof data.args === 'object' ? data.args as Record<string, unknown> : {})
    if (!callId || !tool) return

    if (handledUiCallIds.has(callId)) return
    if (handledUiCallIds.size >= MAX_HANDLED_UI_CALL_IDS) {
      const oldest = handledUiCallIds.values().next().value
      if (oldest !== undefined) handledUiCallIds.delete(oldest)
    }
    handledUiCallIds.add(callId)

    const meta = getToolMeta(tool, args)
    if (meta.isUiTakeover) {
      armTakeover(sessionId, typeof data.summary === 'string' ? data.summary : '')
    } else {
      bumpTakeoverWatchdog(sessionId)
    }

    const outcome = await executeUiTool(tool, args)
    bumpTakeoverWatchdog(sessionId)

    // backend receipt timeout handles network failure
    await postResult(
      `/api/agent/tool-results/${encodeURIComponent(callId)}`,
      {
        ok: outcome.ok,
        ...(outcome.result !== undefined ? { result: outcome.result } : {}),
        ...(outcome.error ? { error: outcome.error } : {}),
      },
      { silent: true },
    )
  }

  function acceptSseSequence(sessionId: string, ev: AgentSseEvent): boolean {
    if (typeof ev.seq !== 'number') return true
    const prev = lastSeqBySession.get(sessionId) ?? 0
    if (ev.seq <= prev) return false
    lastSeqBySession.set(sessionId, ev.seq)
    return true
  }

  function enqueueSseEvent(sessionId: string, ev: AgentSseEvent) {
    if (!acceptSseSequence(sessionId, ev)) return
    if (enqueueDeltaBatch(sessionId, ev)) return
    if (ev.type === 'message_complete' && (typeof ev.data.text === 'string' || typeof ev.data.thinking === 'string')) {
      // Discard unapplied text/thinking deltas before applying the authoritative message snapshot.
      const batch = pendingDeltasBySession.get(sessionId)
      if (batch) {
        if (typeof ev.data.text === 'string' && ev.data.text.length > 0) batch.text = ''
        if (typeof ev.data.thinking === 'string' && ev.data.thinking.trim().length > 0) batch.thinking = ''
      }
    }
    flushPendingDeltas(sessionId)
    dispatchSseEvent(sessionId, ev)
  }

  function dispatchSseEvent(sessionId: string, ev: AgentSseEvent) {
    const data = ev.data
    switch (ev.type) {
      case 'run_start': {
        runErrorNotifiedBySession.delete(sessionId)
        markSessionRunning(sessionId, true)
        lastError.value = ''
        ensureStreamingAssistantMessage(sessionId)
        break
      }

      case 'user_message': {
        const text = typeof data.text === 'string'
          ? data.text
          : (typeof data.content === 'string' ? data.content : '')
        const rawImages: AgentImageAttachment[] = Array.isArray(data.images)
          ? data.images
              .filter((img): img is Record<string, unknown> => Boolean(img && typeof img === 'object'))
              .map((img) => {
                const rawData = typeof img.data === 'string' ? img.data : ''
                const mimeType = typeof img.mime_type === 'string'
                  ? img.mime_type
                  : (typeof img.mimeType === 'string' ? img.mimeType : 'image/png')
                return {
                  data: rawData,
                  mime_type: mimeType,
                  ...(typeof img.name === 'string' && img.name ? { name: img.name } : {}),
                  ...(typeof img.uploaded_filename === 'string' && img.uploaded_filename
                    ? { uploaded_filename: img.uploaded_filename }
                    : {}),
                  ...(typeof img.preview_url === 'string' && img.preview_url ? { preview_url: img.preview_url } : {}),
                  ...(typeof img.size === 'number' ? { size: img.size } : {}),
                  ...(typeof img.path === 'string' && img.path ? { path: img.path } : {}),
                }
              })
              .filter(img => Boolean(img.data))
          : []
        if (!text && rawImages.length === 0) break
        finalizeStreamingMessage(sessionId)
        getSessionMessages(sessionId).push({
          id: typeof data.id === 'string' && data.id ? data.id : makeLocalId('usr'),
          role: 'user',
          text,
          images: rawImages.length ? rawImages : undefined,
          timestamp: toTimestampMs(data.timestamp) || Date.now(),
          ...(typeof data.entry_id === 'string' ? { entry_id: data.entry_id } : {}),
        })
        bumpTakeoverWatchdog(sessionId)
        break
      }

      case 'user_entry': {
        const entryId = typeof data.entry_id === 'string' ? data.entry_id.trim() : ''
        if (!entryId) break
        const list = getSessionMessages(sessionId)
        for (let i = list.length - 1; i >= 0; i -= 1) {
          const item = list[i]
          if (item?.role === 'user') {
            if (!item.entry_id) {
              item.entry_id = entryId
            }
            break
          }
        }
        break
      }

      case 'tool_start': {
        if (statusNoticeBySession.value[sessionId]?.kind === 'retrying') {
          statusNoticeBySession.value[sessionId] = null
        }
        const msg = ensureStreamingAssistantMessage(sessionId)
        closeThinkingOnMessage(msg)
        const callId = String(data.call_id ?? data.id ?? makeLocalId('tc'))
        const name = String(data.tool ?? data.name ?? 'tool')
        const rawArgs = data.args ?? data.arguments
        const parsedArgs = rawArgs && typeof rawArgs === 'object' ? (rawArgs as Record<string, unknown>) : undefined
        const existing = msg.tool_calls?.find(t => t.call_id === callId)
        if (!existing) {
          msg.tool_calls = [
            ...(msg.tool_calls ?? []),
            {
              call_id: callId,
              name,
              label: typeof data.label === 'string' && data.label ? data.label : undefined,
              category: (data.category === 'ui' || data.category === 'bash' || data.category === 'native')
                ? data.category
                : classifyToolCategory(name),
              args: parsedArgs,
              status: 'running',
              started_at: Date.now(),
            },
          ]
        } else {
          existing.status = 'running'
          if (typeof data.label === 'string' && data.label) existing.label = data.label
        }
        if (getToolMeta(name, parsedArgs).isUiTakeover) {
          armTakeover(sessionId, typeof data.label === 'string' ? data.label : '')
        } else {
          bumpTakeoverWatchdog(sessionId)
        }
        break
      }

      case 'tool_end': {
        const msg = ensureStreamingAssistantMessage(sessionId)
        const callId = String(data.call_id ?? data.id ?? '')
        const tc = msg.tool_calls?.find(t => t.call_id === callId)
        const now = Date.now()
        const fileDiff = normalizeFileDiff(data.file_diff)
        if (tc) {
          const isBackground = data.background === true && typeof data.task_id === 'string'
          if (isBackground) {
            tc.status = 'running'
            tc.task_id = data.task_id as string
            if (data.result !== undefined) tc.result = data.result
          } else {
            const ok = data.ok !== false && !data.is_error
            tc.status = data.denied ? 'denied' : (ok ? 'done' : 'error')
            tc.ended_at = now
            tc.duration_ms = typeof data.duration_ms === 'number' ? data.duration_ms : (now - tc.started_at)
            if (data.result !== undefined) tc.result = data.result
            if (typeof data.error === 'string') tc.error = data.error
            if (Array.isArray(data.images)) tc.images = data.images as AgentImageAttachment[]
            if (fileDiff) tc.file_diff = fileDiff

            if (tc.status === 'done') {
              const meta = getToolMeta(tc.name, tc.args)
              if (meta.isFileEdit || fileDiff) {
                const changedPath = fileDiff?.path ?? extractToolFilePath(tc)
                if (changedPath) {
                  emitFileChanged({
                    sessionId,
                    callId: tc.call_id,
                    tool: tc.name,
                    path: changedPath,
                    status: fileDiff?.status ?? 'modified',
                    ...(fileDiff ? { fileDiff } : {}),
                    timestamp: now,
                  })
                }
              }
            }
          }
        }
        if (callId) {
          pendingConfirmations.value = pendingConfirmations.value.filter(c => c.call_id !== callId)
          pendingQuestions.value = pendingQuestions.value.filter(q => q.call_id !== callId)
          clearQuestionDraft(callId)
        }
        bumpTakeoverWatchdog(sessionId)
        break
      }

      case 'task_start': {
        applyTaskStart(sessionId, data)
        bumpTakeoverWatchdog(sessionId)
        break
      }

      case 'task_finish': {
        applyTaskFinish(sessionId, data)
        bumpTakeoverWatchdog(sessionId)
        break
      }

      case 'ui_tool_call': {
        void handleUiToolCall(sessionId, data)
        break
      }

      case 'view_refresh': {
        const rawScopes = data.scopes
        if (Array.isArray(rawScopes) && rawScopes.length > 0) {
          void refreshViews(rawScopes.map(v => String(v))).catch(() => {})
        }
        break
      }

      case 'confirm_request': {
        if (statusNoticeBySession.value[sessionId]?.kind === 'retrying') {
          statusNoticeBySession.value[sessionId] = null
        }
        releaseTakeover(sessionId)
        const callId = String(data.call_id ?? '')
        const tool = String(data.tool ?? data.name ?? 'tool')
        const rawArgs = data.args ?? data.arguments
        const parsedArgs = rawArgs && typeof rawArgs === 'object' ? (rawArgs as Record<string, unknown>) : undefined
        if (!callId) break
        const msg = ensureStreamingAssistantMessage(sessionId)
        const existingTc = msg.tool_calls?.find(t => t.call_id === callId)
        if (existingTc) {
          existingTc.status = 'pending_confirm'
          if (typeof data.label === 'string' && data.label) existingTc.label = data.label
        } else {
          msg.tool_calls = [
            ...(msg.tool_calls ?? []),
            {
              call_id: callId,
              name: tool,
              label: typeof data.label === 'string' && data.label ? data.label : undefined,
              category: classifyToolCategory(tool),
              args: parsedArgs,
              status: 'pending_confirm',
              started_at: Date.now(),
            },
          ]
        }
        if (!pendingConfirmations.value.some(c => c.call_id === callId)) {
          const confirmLabel = typeof data.label === 'string' && data.label ? data.label : undefined
          const confirmSummary = typeof data.summary === 'string' ? data.summary : undefined
          pendingConfirmations.value = [
            ...pendingConfirmations.value,
            {
              call_id: callId,
              session_id: sessionId,
              tool,
              label: confirmLabel,
              category: classifyToolCategory(tool),
              args: parsedArgs,
              summary: confirmSummary,
              created_at: Date.now(),
            },
          ]
          notifyPendingConfirm(sessionId, callId, confirmLabel || tool, confirmSummary)
        }
        break
      }

      case 'question_request': {
        if (statusNoticeBySession.value[sessionId]?.kind === 'retrying') {
          statusNoticeBySession.value[sessionId] = null
        }
        releaseTakeover(sessionId)
        const callId = String(data.call_id ?? '')
        const question = String(data.question ?? '').trim()
        const rawOpts = Array.isArray(data.options) ? data.options : []
        const options: AgentQuestionOption[] = rawOpts
          .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
          .map(o => ({
            label: String(o.label ?? '').trim(),
            ...(typeof o.description === 'string' && o.description.trim()
              ? { description: o.description.trim() }
              : {}),
          }))
          .filter(o => Boolean(o.label))
        if (!callId || !question) break
        if (!pendingQuestions.value.some(q => q.call_id === callId)) {
          pendingQuestions.value = [
            ...pendingQuestions.value,
            {
              call_id: callId,
              session_id: sessionId,
              question,
              options,
              multi_select: Boolean(data.multi_select),
              allow_custom: data.allow_custom !== false,
              created_at: Date.now(),
            },
          ]
        }
        break
      }

      case 'takeover_state': {
        const active = Boolean(data.active)
        if (active) {
          armTakeover(sessionId, typeof data.summary === 'string' ? data.summary : '')
        } else {
          releaseTakeover(sessionId)
        }
        break
      }

      case 'message_complete': {
        if (data.stop_reason === 'error') {
          break
        }
        const hasExisting = Boolean(activeAssistantMsgIdBySession.value[sessionId])
        const hasText = typeof data.text === 'string' && data.text.length > 0
        const hasThinking = typeof data.thinking === 'string' && data.thinking.trim().length > 0
        const hasImages = Array.isArray(data.images) && data.images.length > 0
        if (!hasExisting && !hasText && !hasThinking && !hasImages) {
          break
        }
        const msg = ensureStreamingAssistantMessage(sessionId, {
          splitIfPending: hasText || hasThinking || hasImages,
        })
        const isToolUseTurn = data.stop_reason === 'toolUse'
        if (hasText) {
          msg.text = data.text as string
        }
        if (hasThinking) {
          msg.thinking = data.thinking as string
        }
        if (typeof data.entry_id === 'string') {
          msg.entry_id = data.entry_id
        }
        closeThinkingOnMessage(msg)
        if (hasImages) {
          msg.images = data.images as AgentImageAttachment[]
        }
        // Pi emits message_complete(stop_reason: 'toolUse') before executing tool calls;
        // keep this bubble alive to receive tool_start/tool_end, splitting only when the next LLM step streams.
        if (isToolUseTurn) {
          pendingTurnSplitBySession.add(sessionId)
        } else {
          msg.streaming = false
          setActiveAssistantMsgId(sessionId, null)
          pendingTurnSplitBySession.delete(sessionId)
          if (isEmptyAssistantMessage(msg)) {
            const list = getSessionMessages(sessionId)
            const idx = list.indexOf(msg)
            if (idx >= 0) list.splice(idx, 1)
          } else if (!open.value && data.stop_reason !== 'aborted') {
            unreadCount.value += 1
          }
        }
        break
      }

      case 'context_usage': {
        const parsed = normalizeContextUsage(data)
        if (parsed) {
          contextUsageBySession.value[sessionId] = parsed
        }
        break
      }

      case 'compaction_start': {
        markSessionCompacting(sessionId, true)
        statusNoticeBySession.value[sessionId] = {
          kind: 'compacting',
          ...(typeof data.reason === 'string' && data.reason ? { text: data.reason } : {}),
        }
        bumpTakeoverWatchdog(sessionId)
        break
      }

      case 'compaction_end': {
        markSessionCompacting(sessionId, false)
        if (statusNoticeBySession.value[sessionId]?.kind === 'compacting') {
          statusNoticeBySession.value[sessionId] = null
        }
        if (data.context_usage !== undefined) {
          const parsedUsage = normalizeContextUsage(data.context_usage)
          if (parsedUsage) {
            contextUsageBySession.value[sessionId] = parsedUsage
          }
        }
        if (data.reason === 'manual') {
          const errMsg = typeof data.error_message === 'string' ? data.error_message : ''
          if (errMsg && !data.aborted) {
            lastError.value = errMsg
            toast(i18n.global.t('agent.context.compact_failed', { error: errMsg }), 'error')
          } else if (!data.aborted) {
            toast(i18n.global.t('agent.context.compact_done'), 'info')
            if (activeSessionId.value === sessionId) {
              void refreshSessionSnapshot(sessionId)
            }
          }
        }
        bumpTakeoverWatchdog(sessionId)
        break
      }

      case 'auto_retry_start': {
        const attempt = typeof data.attempt === 'number' && Number.isFinite(data.attempt) ? data.attempt : undefined
        const maxAttempts = typeof data.max_attempts === 'number' && Number.isFinite(data.max_attempts)
          ? data.max_attempts
          : undefined
        statusNoticeBySession.value[sessionId] = {
          kind: 'retrying',
          ...(attempt !== undefined ? { attempt } : {}),
          ...(maxAttempts !== undefined ? { max_attempts: maxAttempts } : {}),
          ...(typeof data.error_message === 'string' && data.error_message ? { text: data.error_message } : {}),
        }
        bumpTakeoverWatchdog(sessionId)
        break
      }

      case 'auto_retry_end': {
        if (statusNoticeBySession.value[sessionId]?.kind === 'retrying') {
          statusNoticeBySession.value[sessionId] = null
        }
        bumpTakeoverWatchdog(sessionId)
        break
      }

      case 'queue_update': {
        queuedBySession.value[sessionId] = normalizeQueuedMessages(data)
        break
      }

      case 'session_title_updated': {
        const targetId = typeof data.session_id === 'string' && data.session_id ? data.session_id : sessionId
        const nextTitle = typeof data.title === 'string' ? data.title.trim() : ''
        if (nextTitle) {
          const target = sessions.value.find(s => s.id === targetId)
          if (target) {
            target.title = nextTitle
          }
        }
        break
      }

      case 'session_status': {
        const status = data.status as AgentSessionStatus | undefined
        const wasLockedInUse = sessionLockBySession.value[sessionId] === 'in_use'
        if (status === 'running') {
          markSessionRunning(sessionId, true)
          markSessionCompacting(sessionId, false)
          if (data.retry && typeof data.retry === 'object') {
            const retry = data.retry as Record<string, unknown>
            statusNoticeBySession.value[sessionId] = {
              kind: 'retrying',
              ...(typeof retry.attempt === 'number' ? { attempt: retry.attempt } : {}),
              ...(typeof retry.max_attempts === 'number' ? { max_attempts: retry.max_attempts } : {}),
              ...(typeof retry.error_message === 'string' && retry.error_message ? { text: retry.error_message } : {}),
            }
          }
        } else if (status === 'compacting') {
          markSessionRunning(sessionId, false)
          markSessionCompacting(sessionId, true)
          statusNoticeBySession.value[sessionId] = { kind: 'compacting' }
        } else if (status === 'idle') {
          markSessionRunning(sessionId, false)
          markSessionCompacting(sessionId, false)
          if (statusNoticeBySession.value[sessionId]) {
            statusNoticeBySession.value[sessionId] = null
          }
          if (wasLockedInUse) {
            clearSessionLock(sessionId)
            if (activeSessionId.value === sessionId) {
              void resyncSession(sessionId)
            }
          }
        }
        break
      }

      case 'session_wakeup': {
        markSessionRunning(sessionId, true)
        if (activeSessionId.value === sessionId) {
          void resyncSession(sessionId)
        }
        break
      }

      case 'interaction_resolved': {
        const kind = data.kind
        const callIds = Array.isArray(data.call_ids)
          ? data.call_ids.filter((id): id is string => typeof id === 'string' && Boolean(id))
          : []
        if (callIds.length === 0) break
        const idSet = new Set(callIds)
        if (kind === 'confirm') {
          if (data.decision === 'allow_always') {
            config.value = { ...config.value, bash_confirm: false }
          }
          pendingConfirmations.value = pendingConfirmations.value.filter(c => !idSet.has(c.call_id))
          const nextStatus: AgentToolCall['status'] = (data.decision === 'deny' || typeof data.reason === 'string')
            ? 'denied'
            : 'running'
          const list = messagesBySession.value[sessionId]
          if (list) {
            for (const m of list) {
              for (const tc of m.tool_calls ?? []) {
                if (idSet.has(tc.call_id) && tc.status === 'pending_confirm') {
                  tc.status = nextStatus
                }
              }
            }
          }
        } else if (kind === 'question') {
          pendingQuestions.value = pendingQuestions.value.filter(q => !idSet.has(q.call_id))
          for (const id of callIds) {
            clearQuestionDraft(id)
          }
        }
        break
      }

      case 'run_error': {
        const errText = String(data.error ?? data.message ?? i18n.global.t('agent.err.run_failed'))
        lastError.value = errText
        finalizeStreamingMessage(sessionId, { error: errText, createIfMissing: true })
        resetSessionRunTransientState(sessionId)
        if (!runErrorNotifiedBySession.has(sessionId)) {
          runErrorNotifiedBySession.add(sessionId)
          notifyRunOutcome(sessionId, 'error', errText)
        }
        break
      }

      case 'run_end': {
        const hadError = runErrorNotifiedBySession.has(sessionId)
        runErrorNotifiedBySession.delete(sessionId)
        finalizeStreamingMessage(sessionId, { aborted: Boolean(data.aborted), cleanEnd: true })
        resetSessionRunTransientState(sessionId)
        clearSessionLock(sessionId)
        if (!data.aborted && !hadError) {
          notifyRunOutcome(sessionId, 'done')
        }
        void loadSessions()
        if (activeSessionId.value === sessionId) {
          void refreshSessionSnapshot(sessionId)
        }
        break
      }
    }
  }

  // ── 发送消息 / 重试 / 中止 / 压缩 / 队列 / 审批 ────────────
  async function uploadChatImages(
    images: AgentImageAttachment[],
  ): Promise<
    | { ok: true; attachments: AgentUploadedAttachment[]; displayImages: AgentImageAttachment[] }
    | { ok: false; error: string }
  > {
    const attachments: AgentUploadedAttachment[] = []
    const displayImages: AgentImageAttachment[] = []

    for (const img of images) {
      if (img.uploaded_filename) {
        attachments.push({
          filename: img.uploaded_filename,
          name: img.name,
          width: img.width,
          height: img.height,
          mime_type: img.mime_type,
          size: img.size,
          path: img.path,
        })
        displayImages.push(img)
        continue
      }
      if (!img.file) {
        displayImages.push(img)
        continue
      }

      const form = new FormData()
      form.append('file', img.file, img.name || img.file.name || 'file')
      const resp = await postResult<Record<string, unknown>>(
        '/api/agent/attachments',
        form,
        { silent: true },
      )
      if (resp.status === 401) {
        return { ok: false, error: 'Unauthorized' }
      }
      const json = resp.data
      if (!resp.ok || !json || typeof json.filename !== 'string' || !json.filename) {
        return {
          ok: false,
          error: resp.error || apiErrorText(json, httpStatusFallback(resp.status)),
        }
      }
      const filename = json.filename
      const width = typeof json.width === 'number' ? json.width : undefined
      const height = typeof json.height === 'number' ? json.height : undefined
      const size = typeof json.size === 'number' ? json.size : img.size
      const attPath = typeof json.path === 'string' ? json.path : undefined
      const resolvedMime = typeof json.mime_type === 'string' && json.mime_type
        ? json.mime_type
        : (img.mime_type || 'application/octet-stream')
      const previewApi = `/api/agent/attachments/${encodeURIComponent(filename)}`
      attachments.push({
        filename,
        name: img.name || img.file.name,
        width,
        height,
        size,
        path: attPath,
        mime_type: resolvedMime,
      })
      displayImages.push({
        data: previewApi,
        mime_type: resolvedMime,
        name: img.name || img.file.name || filename,
        preview_url: img.preview_url || previewApi,
        uploaded_filename: filename,
        width,
        height,
        size,
        path: attPath,
      })
    }

    return { ok: true, attachments, displayImages }
  }

  type SubmitMessageResult = {
    ok: boolean
    error?: string
    status?: 'started' | 'queued'
  }

  async function sendMessage(payload: {
    text: string
    images?: AgentImageAttachment[]
    behavior?: AgentQueueMode
    mode?: AgentMode
    provider?: string
    model?: string
    thinking?: AgentThinkingLevel
  }): Promise<SubmitMessageResult> {
    const trimmed = payload.text.trim()
    const images = payload.images ?? []
    if (!trimmed && images.length === 0) {
      return { ok: false, error: 'Empty message' }
    }

    // Upload attachments before lazily creating a new session so a failed upload never leaves an empty session behind.
    let uploadedAttachments: AgentUploadedAttachment[] = []
    let displayImages: AgentImageAttachment[] = images
    if (images.length > 0) {
      const up = await uploadChatImages(images)
      if (!up.ok) {
        lastError.value = up.error
        return { ok: false, error: up.error }
      }
      uploadedAttachments = up.attachments
      displayImages = up.displayImages
    }

    let sessionId = activeSessionId.value
    let createdFresh = false
    if (!sessionId) {
      const created = await createSession({
        mode: payload.mode,
        provider: payload.provider,
        model: payload.model,
        thinking: payload.thinking,
      })
      if (!created) {
        return {
          ok: false,
          error: lastError.value || i18n.global.t('agent.err.session_create_failed'),
        }
      }
      sessionId = created.id
      createdFresh = true
    }

    const connId = await ensureEventConnId()
    const inlineImages = uploadedAttachments.length === 0
      ? images.filter(img => !img.file && img.data)
      : []

    const list = getSessionMessages(sessionId)
    const optimisticUser = !runningSessionIds.value.has(sessionId)
    const userMsgId = makeLocalId('usr')
    if (optimisticUser) {
      list.push({
        id: userMsgId,
        role: 'user',
        text: trimmed,
        images: displayImages.length ? displayImages : undefined,
        timestamp: Date.now(),
      })
      lastSeqBySession.set(sessionId, 0)
      runErrorNotifiedBySession.delete(sessionId)
    }

    const removeOptimisticUser = (rollbackFreshSession: boolean) => {
      const idx = list.findIndex(m => m.id === userMsgId)
      if (idx >= 0) list.splice(idx, 1)
      if (rollbackFreshSession && createdFresh && list.length === 0) {
        createdFresh = false
        if (activeSessionId.value === sessionId) {
          activeSessionId.value = null
          treeNodes.value = []
          leafId.value = null
        }
        void deleteSession(sessionId, { skipAutoSelect: true })
      }
    }

    lastError.value = ''
    const res = await postResult<{
      ok?: boolean
      status?: 'started' | 'queued'
      behavior?: AgentQueueMode
      run_id?: string
      queued?: AgentQueuedMessages
      code?: string
      error?: string
    }>(
      `/api/agent/sessions/${encodeURIComponent(sessionId)}/messages`,
      {
        text: trimmed,
        ...(connId ? { conn_id: connId } : {}),
        ...(payload.behavior ? { behavior: payload.behavior } : { behavior: config.value.queue_mode ?? 'steer' }),
        ...(uploadedAttachments.length ? { attachments: uploadedAttachments } : {}),
        ...(inlineImages.length
          ? {
              images: inlineImages.map(img => ({
                data: img.data,
                mime_type: img.mime_type,
                ...(img.name ? { name: img.name } : {}),
              })),
            }
          : {}),
        ...(getTurnContextHint() ? { turn_context: getTurnContextHint() } : {}),
        mode: normalizeAgentMode(payload.mode ?? activeMode.value),
        provider: payload.provider ?? activeProviderId.value,
        model: payload.model ?? activeModelId.value,
        thinking: payload.thinking ?? activeThinking.value,
      },
      { silent: true },
    )

    if (!res.ok || !res.data?.ok) {
      removeOptimisticUser(true)
      const errCode = (res.errorData as { code?: string } | undefined)?.code
      if (res.status === 409 && errCode === 'session_in_use') {
        setSessionLock(sessionId, 'in_use')
        markSessionRunning(sessionId, true)
      }
      const errMsg = res.error || apiErrorText(res.errorData, httpStatusFallback(res.status))
      lastError.value = errMsg
      return { ok: false, error: errMsg }
    }

    clearSessionLock(sessionId)
    if (res.data.status === 'queued') {
      if (optimisticUser) removeOptimisticUser(false)
      if (res.data.queued) {
        queuedBySession.value[sessionId] = normalizeQueuedMessages(res.data.queued)
      }
      markSessionRunning(sessionId, true)
      revokeAttachmentPreviews(images)
      return { ok: true, status: 'queued' }
    }

    // Started a fresh run: if we didn't insert an optimistic bubble (e.g. run ended right before submit), insert now.
    if (!optimisticUser) {
      list.push({
        id: userMsgId,
        role: 'user',
        text: trimmed,
        images: displayImages.length ? displayImages : undefined,
        timestamp: Date.now(),
      })
      lastSeqBySession.set(sessionId, 0)
      runErrorNotifiedBySession.delete(sessionId)
    }
    markSessionRunning(sessionId, true)
    return { ok: true, status: 'started' }
  }

  async function retryLastRun(): Promise<SubmitMessageResult> {
    const sessionId = activeSessionId.value
    if (!sessionId) {
      return { ok: false, error: i18n.global.t('agent.err.no_active_session') }
    }
    if (runningSessionIds.value.has(sessionId) || compactingSessionIds.value.has(sessionId)) {
      return { ok: false, error: i18n.global.t('agent.err.session_busy') }
    }

    const list = getSessionMessages(sessionId)
    let removedMsg: AgentMessage | null = null
    const tail = list[list.length - 1]
    if (tail && tail.role === 'assistant' && tail.kind !== 'task_finish' && (tail.error || tail.aborted)) {
      removedMsg = list.pop() ?? null
    }

    const connId = await ensureEventConnId()
    lastSeqBySession.set(sessionId, 0)
    runErrorNotifiedBySession.delete(sessionId)
    lastError.value = ''

    const res = await postResult<{ ok?: boolean; status?: 'started' | 'queued'; error?: string }>(
      `/api/agent/sessions/${encodeURIComponent(sessionId)}/messages`,
      {
        retry: true,
        ...(connId ? { conn_id: connId } : {}),
        mode: normalizeAgentMode(activeMode.value),
        provider: activeProviderId.value,
        model: activeModelId.value,
        thinking: activeThinking.value,
      },
      { silent: true },
    )

    if (!res.ok || !res.data?.ok) {
      if (removedMsg) list.push(removedMsg)
      const errMsg = res.error || apiErrorText(res.errorData, httpStatusFallback(res.status))
      lastError.value = errMsg
      return { ok: false, error: errMsg }
    }

    markSessionRunning(sessionId, true)
    return { ok: true, status: 'started' }
  }

  async function abortRun(sessionId = activeSessionId.value): Promise<boolean> {
    if (!sessionId) {
      releaseTakeover()
      return false
    }
    const res = await postResult<{ ok?: boolean; aborted?: boolean; error?: string }>(
      `/api/agent/sessions/${encodeURIComponent(sessionId)}/abort`,
      {},
      { silent: true },
    )
    if (!res.ok) {
      const errMsg = res.error || httpStatusFallback(res.status)
      lastError.value = errMsg
      toast(errMsg, 'error')
      return false
    }
    if (res.data?.aborted === false) {
      clearLocalRunState(sessionId)
    }
    return true
  }

  async function compactSession(
    sessionId = activeSessionId.value,
    customInstructions?: string,
  ): Promise<{ ok: boolean; error?: string }> {
    if (!sessionId) return { ok: false, error: i18n.global.t('agent.err.no_active_session') }
    if (runningSessionIds.value.has(sessionId) || compactingSessionIds.value.has(sessionId)) {
      return { ok: false, error: i18n.global.t('agent.err.session_busy') }
    }

    const trimmed = customInstructions?.trim()
    const res = await postResult<{ ok?: boolean; status?: string; error?: string }>(
      `/api/agent/sessions/${encodeURIComponent(sessionId)}/compact`,
      trimmed ? { custom_instructions: trimmed } : {},
      { silent: true },
    )
    if (!res.ok || res.data?.ok === false) {
      const errMsg = res.data?.error || res.error || `HTTP ${res.status}`
      lastError.value = errMsg
      toast(i18n.global.t('agent.context.compact_failed', { error: errMsg }), 'error')
      return { ok: false, error: errMsg }
    }
    markSessionCompacting(sessionId, true)
    statusNoticeBySession.value[sessionId] = { kind: 'compacting' }
    return { ok: true }
  }

  async function clearSessionQueue(sessionId = activeSessionId.value): Promise<boolean> {
    if (!sessionId) return false
    const res = await delResult<{ ok?: boolean; queued?: AgentQueuedMessages }>(
      `/api/agent/sessions/${encodeURIComponent(sessionId)}/queue`,
      { silent: true },
    )
    if (!res.ok) {
      lastError.value = res.error || httpStatusFallback(res.status)
      return false
    }
    queuedBySession.value[sessionId] = res.data?.queued
      ? normalizeQueuedMessages(res.data.queued)
      : { steering: [], follow_up: [], items: [] }
    return true
  }

  async function removeQueueItem(
    itemId: string,
    sessionId = activeSessionId.value,
  ): Promise<{ ok: boolean; removed?: { text: string; images: AgentImageAttachment[] }; error?: string }> {
    if (!sessionId || !itemId) return { ok: false }
    const res = await delResult<{
      ok?: boolean
      removed?: {
        text?: string
        images?: RawRestoredImage[]
      }
      queued?: AgentQueuedMessages
    }>(
      `/api/agent/sessions/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(itemId)}`,
      { silent: true },
    )
    if (!res.ok || !res.data?.ok) {
      const errMsg = res.error || httpStatusFallback(res.status)
      lastError.value = errMsg
      return { ok: false, error: errMsg }
    }
    if (res.data.queued) {
      queuedBySession.value[sessionId] = normalizeQueuedMessages(res.data.queued)
    }
    const images = normalizeRestoredImages(res.data.removed?.images)
    return {
      ok: true,
      removed: {
        text: res.data.removed?.text ?? '',
        images,
      },
    }
  }

  async function promoteQueueItem(
    itemId: string,
    sessionId = activeSessionId.value,
  ): Promise<{ ok: boolean; error?: string }> {
    if (!sessionId || !itemId) return { ok: false }
    const res = await postResult<{ ok?: boolean; queued?: AgentQueuedMessages }>(
      `/api/agent/sessions/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(itemId)}/promote`,
      {},
      { silent: true },
    )
    if (!res.ok || !res.data?.ok) {
      const errMsg = res.error || httpStatusFallback(res.status)
      lastError.value = errMsg
      return { ok: false, error: errMsg }
    }
    if (res.data.queued) {
      queuedBySession.value[sessionId] = normalizeQueuedMessages(res.data.queued)
    }
    return { ok: true }
  }

  async function stopAndTakeOver(): Promise<void> {
    const targetSession = takeover.value.session_id ?? activeSessionId.value
    releaseTakeover(targetSession ?? undefined)
    if (targetSession) {
      await abortRun(targetSession)
    }
  }

  function acquireReplyLock(
    stateRef: Ref<Record<string, ReplyLockState>>,
    callId: string,
    timerKey: string,
    timeoutMs: number,
    timeoutMessage: string,
    item?: { submitting?: boolean },
  ) {
    const currentLock = stateRef.value[callId] ?? { status: 'idle', attempt: 0 }
    if (currentLock.status !== 'idle') return null

    const attempt = currentLock.attempt + 1
    stateRef.value = {
      ...stateRef.value,
      [callId]: { status: 'responding', attempt },
    }
    if (item) item.submitting = true

    const resetToIdle = () => {
      stateRef.value = {
        ...stateRef.value,
        [callId]: { status: 'idle', attempt },
      }
      if (item) item.submitting = false
    }

    clearReplyTimer(timerKey)
    replyTimers.set(
      timerKey,
      setTimeout(() => {
        const latest = stateRef.value[callId]
        if (latest?.status === 'responding' && latest.attempt === attempt) {
          resetToIdle()
          lastError.value = timeoutMessage
        }
      }, timeoutMs),
    )

    return {
      attempt,
      isStale: () => {
        const latest = stateRef.value[callId]
        return Boolean(latest && latest.attempt !== attempt)
      },
      resetToIdle,
      releaseTimer: () => clearReplyTimer(timerKey),
    }
  }

  async function submitConfirmation(
    callId: string,
    decision: 'allow' | 'allow_always' | 'deny',
    reason?: string,
  ): Promise<boolean> {
    const item = pendingConfirmations.value.find(c => c.call_id === callId)
    const lock = acquireReplyLock(
      confirmReplyStateByCallId,
      callId,
      `confirm:${callId}`,
      CONFIRM_REPLY_TIMEOUT_MS,
      i18n.global.t('agent.err.confirm_timeout'),
      item,
    )
    if (!lock) return false

    try {
      const res = await postResult<{ ok?: boolean; auto_allowed_call_ids?: string[] }>(
        `/api/agent/confirmations/${encodeURIComponent(callId)}`,
        { decision, ...(reason ? { reason } : {}) },
        { silent: true },
      )

      if (lock.isStale()) return false

      if (res.ok) {
        if (decision === 'allow_always') {
          config.value = { ...config.value, bash_confirm: false }
        }
        const resolvedIds = new Set<string>([callId, ...(res.data?.auto_allowed_call_ids ?? [])])
        const nextReplyMap: Record<string, ReplyLockState> = { ...confirmReplyStateByCallId.value }
        for (const id of resolvedIds) {
          nextReplyMap[id] = { status: 'replied', attempt: lock.attempt }
        }
        confirmReplyStateByCallId.value = pruneRepliedRecord(nextReplyMap)

        const resolvedItems = pendingConfirmations.value.filter(c => resolvedIds.has(c.call_id))
        pendingConfirmations.value = pendingConfirmations.value.filter(c => !resolvedIds.has(c.call_id))
        const nextStatus = decision === 'deny' ? 'denied' : 'running'
        for (const resolved of resolvedItems) {
          const list = getSessionMessages(resolved.session_id)
          for (const m of list) {
            const tc = m.tool_calls?.find(t => t.call_id === resolved.call_id)
            if (tc) {
              tc.status = nextStatus
              break
            }
          }
        }
        return true
      }

      if (res.status === 404) {
        pendingConfirmations.value = pendingConfirmations.value.filter(c => c.call_id !== callId)
        const expiredMsg = i18n.global.t('agent.err.confirm_expired')
        lastError.value = expiredMsg
        toast(expiredMsg, 'warning')
        return false
      }

      lastError.value = res.error || `HTTP ${res.status}`
      lock.resetToIdle()
      return false
    } finally {
      lock.releaseTimer()
    }
  }

  async function submitQuestionAnswer(
    callId: string,
    payload: { selected: string[]; custom_text?: string; cancelled?: boolean },
  ): Promise<boolean> {
    const item = pendingQuestions.value.find(q => q.call_id === callId)
    const lock = acquireReplyLock(
      questionReplyStateByCallId,
      callId,
      `question:${callId}`,
      QUESTION_REPLY_TIMEOUT_MS,
      i18n.global.t('agent.err.question_timeout'),
      item,
    )
    if (!lock) return false

    try {
      const res = await postResult(
        `/api/agent/questions/${encodeURIComponent(callId)}`,
        payload,
        { silent: true },
      )

      if (lock.isStale()) return false

      if (res.ok) {
        questionReplyStateByCallId.value = pruneRepliedRecord({
          ...questionReplyStateByCallId.value,
          [callId]: { status: 'replied', attempt: lock.attempt },
        })
        pendingQuestions.value = pendingQuestions.value.filter(q => q.call_id !== callId)
        clearQuestionDraft(callId)
        return true
      }

      if (res.status === 404) {
        pendingQuestions.value = pendingQuestions.value.filter(q => q.call_id !== callId)
        clearQuestionDraft(callId)
        const expiredMsg = i18n.global.t('agent.err.question_expired')
        lastError.value = expiredMsg
        toast(expiredMsg, 'warning')
        return false
      }

      lastError.value = res.error || `HTTP ${res.status}`
      lock.resetToIdle()
      return false
    } finally {
      lock.releaseTimer()
    }
  }

  return {
    // State
    open,
    unreadCount,
    health,
    config,
    configLoaded,
    configLoading,
    catalog,
    catalogLoading,
    catalogError,
    agentsMd,
    agentsMdLoading,
    toolsMeta,
    toolsLoading,
    sessions,
    sessionsLoaded,
    sessionsLoading,
    activeSessionId,
    messagesBySession,
    messages,
    treeNodes,
    leafId,
    treeLoading,
    runningSessionIds,
    compactingSessionIds,
    contextUsageBySession,
    queuedBySession,
    statusNoticeBySession,
    sessionLockBySession,
    pendingConfirmations,
    activeConfirmation,
    activeConfirmations,
    pendingQuestions,
    activeQuestion,
    activeQuestions,
    takeover,
    lastError,

    // Computed
    currentSession,
    activeSessionRunning,
    activeTurnPhaseView,
    activeTimeline,
    activeSessionCompacting,
    activeContextUsage,
    activeQueued,
    backgroundTasksBySession,
    activeBackgroundTasks,
    activeStatusNotice,
    currentSessionLock,
    hasAnyRunning,
    isTakeoverActive,
    configuredModels,
    activeProviderId,
    activeModelId,
    defaultModelInfo,
    activeModelInfo,
    activeMode,
    activeThinking,
    isConfigured,

    // Actions & Hooks
    setOpen,
    loadHealth,
    startService,
    stopService,
    restartService,
    loadConfig,
    saveConfig,
    loadCatalog,
    loadAgentsMd,
    saveAgentsMd,
    loadTools,
    loadSessions,
    startNewSession,
    createSession,
    selectSession,
    refreshLockedSession,
    resyncSession,
    renameSession,
    updateSessionSettings,
    deleteSession,
    loadTree,
    navigateTree,
    sendMessage,
    retryLastRun,
    abortRun,
    compactSession,
    clearSessionQueue,
    removeQueueItem,
    promoteQueueItem,
    stopAndTakeOver,
    submitConfirmation,
    submitQuestionAnswer,
    isConfirmResponding,
    isQuestionResponding,
    getQuestionDraft,
    setQuestionDraft,
    clearQuestionDraft,
    fetchLiveTaskStatus,
    cancelBackgroundTask,
    onFileChanged,
    connectGlobalEvents,
    disconnectGlobalEvents,
  }
})
