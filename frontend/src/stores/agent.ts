import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { useApiFetch, redirectToLogin } from '@/composables/useApiFetch'
import { useToast } from '@/composables/useToast'
import i18n from '@/i18n/vue-i18n'
import { executeUiTool } from '@/services/agentBridge'
import { apiErrorText } from '@/utils/apiError'
import {
  findCatalogModel,
  hasConfiguredAgentConfig,
  normalizeAgentConfig,
} from '@/utils/agentConfig'
import { playAgentSound, sendAgentNotification } from '@/utils/agentNotify'
import { revokeAttachmentPreview, revokeAttachmentPreviews } from '@/components/agent/agentImageUtils'
import {
  createDefaultAgentConfig,
  getDefaultThinkingLevel,
  getSelectableThinkingLevels,
  normalizeAgentMode,
  type AgentCatalogModel,
  type AgentConfig,
  type AgentContextStats,
  type AgentContextUsage,
  type AgentHealthResponse,
  type AgentImageAttachment,
  type AgentMessage,
  type AgentMode,
  type AgentModelCatalog,
  type AgentPendingConfirm,
  type AgentPromptsResponse,
  type AgentQueueMode,
  type AgentQueuedMessages,
  type AgentSessionDetail,
  type AgentSessionSummary,
  type AgentSseEvent,
  type AgentStatusNotice,
  type AgentTakeoverState,
  type AgentTestRequest,
  type AgentTestResponse,
  type AgentThinkingLevel,
  type AgentToolCall,
  type AgentToolCategory,
  type AgentToolMeta,
  type AgentToolsResponse,
  type AgentTreeNode,
  type AgentTreeResponse,
} from '@/types/agent'

const TAKEOVER_WATCHDOG_MS = 20_000
const MAX_HANDLED_UI_CALL_IDS = 500
const BASH_TOOL_NAMES = new Set(['bash', 'read', 'edit', 'write', 'grep', 'find'])

function classifyToolCategory(toolName: string): AgentToolCategory {
  if (toolName.startsWith('ui_')) return 'ui'
  if (BASH_TOOL_NAMES.has(toolName)) return 'bash'
  return 'native'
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
  if (!raw || typeof raw !== 'object') return { steering: [], follow_up: [] }
  const obj = raw as Record<string, unknown>
  const steering = Array.isArray(obj.steering)
    ? obj.steering.map(item => String(item ?? '').trim()).filter(Boolean)
    : []
  const follow_up = Array.isArray(obj.follow_up)
    ? obj.follow_up.map(item => String(item ?? '').trim()).filter(Boolean)
    : []
  return { steering, follow_up }
}

function pickSessionSummary(raw: Record<string, unknown>): AgentSessionSummary {
  return {
    id: String(raw.id ?? ''),
    title: typeof raw.title === 'string' ? raw.title : '',
    created_at: (typeof raw.created_at === 'number' || typeof raw.created_at === 'string') ? raw.created_at : 0,
    updated_at: (typeof raw.updated_at === 'number' || typeof raw.updated_at === 'string') ? raw.updated_at : 0,
    mode: normalizeAgentMode(raw.mode),
    provider: typeof raw.provider === 'string' ? raw.provider : '',
    model: typeof raw.model === 'string' ? raw.model : '',
    thinking: (typeof raw.thinking === 'string' ? raw.thinking : 'off') as AgentThinkingLevel,
    ...(typeof raw.running === 'boolean' ? { running: raw.running } : {}),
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
          return {
            call_id: String(t.call_id ?? t.id ?? `tc-${idx}-${tIdx}`),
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
        error = rawText.replace(/^\[Error\]\s*/i, '').trim() || 'Agent run failed'
        text = ''
      } else if (!rawText.trim()) {
        error = 'Agent run failed'
        text = ''
      } else {
        error = i18n.global.t('agent.tool.status_error')
      }
    }

    return {
      id: String(obj.id ?? obj.entry_id ?? `msg-${idx}`),
      role,
      text,
      thinking: typeof obj.thinking === 'string' ? obj.thinking : undefined,
      thinking_collapsed: typeof obj.thinking_collapsed === 'boolean' ? obj.thinking_collapsed : true,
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

async function readSseStream(
  response: Response,
  onEvent: (ev: AgentSseEvent) => void,
  signal?: AbortSignal,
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
  const { toast } = useToast()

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

  const prompts = ref<AgentPromptsResponse | null>(null)
  const promptsLoading = ref(false)
  const promptsError = ref('')

  const toolsMeta = ref<AgentToolMeta[]>([])
  const toolsLoading = ref(false)
  const toolsError = ref('')

  // ── 会话与树形历史 ─────────────────────────────────────────
  const sessions = ref<AgentSessionSummary[]>([])
  const sessionsLoaded = ref(false)
  const sessionsLoading = ref(false)
  const activeSessionId = ref<string | null>(null)
  const messagesBySession = ref<Record<string, AgentMessage[]>>({})
  const treeNodes = ref<AgentTreeNode[]>([])
  const leafId = ref<string | null>(null)
  const treeLoading = ref(false)

  // ── 运行态、上下文用量、队列、状态提示、待确认与接管遮罩 ──
  const runningSessionIds = ref<Set<string>>(new Set())
  const compactingSessionIds = ref<Set<string>>(new Set())
  const contextUsageBySession = ref<Record<string, AgentContextUsage>>({})
  const queuedBySession = ref<Record<string, AgentQueuedMessages>>({})
  const statusNoticeBySession = ref<Record<string, AgentStatusNotice | null>>({})
  const sessionLockBySession = ref<Record<string, 'disconnected' | 'in_use'>>({})
  const pendingConfirmations = ref<AgentPendingConfirm[]>([])
  const takeover = ref<AgentTakeoverState>({
    active: false,
    session_id: null,
    summary: '',
    started_at: null,
  })
  const lastError = ref('')

  const streamControllers = new Map<string, AbortController>()
  // 后端在 run_end 后仍可能短暂保持 SSE 打开以推送首轮标题，记录已结束 run 的控制器避免被误判为仍在运行
  const endedStreamControllers = new WeakSet<AbortController>()
  const lastSeqBySession = new Map<string, number>()
  const activeAssistantMsgBySession = new Map<string, string>()
  const pendingTurnSplitBySession = new Set<string>()
  const runErrorNotifiedBySession = new Set<string>()
  const handledUiCallIds = new Set<string>()
  let takeoverWatchdog: ReturnType<typeof setTimeout> | null = null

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

  function hasActiveRunStream(sessionId: string): boolean {
    const ctrl = streamControllers.get(sessionId)
    return Boolean(ctrl && !endedStreamControllers.has(ctrl))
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

  const isTakeoverActive = computed(() => takeover.value.active)

  const activeConfirmations = computed(() =>
    activeSessionId.value
      ? pendingConfirmations.value.filter(c => c.session_id === activeSessionId.value)
      : [],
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

  // ── 接管遮罩看门狗 ─────────────────────────────────────────
  function clearTakeoverWatchdog() {
    if (takeoverWatchdog) {
      clearTimeout(takeoverWatchdog)
      takeoverWatchdog = null
    }
  }

  function releaseTakeover(onlySessionId?: string) {
    if (onlySessionId && takeover.value.session_id && takeover.value.session_id !== onlySessionId) {
      return
    }
    clearTakeoverWatchdog()
    takeover.value = {
      active: false,
      session_id: null,
      summary: '',
      started_at: null,
    }
  }

  function armTakeover(sessionId: string, summary: string) {
    // 只有当前正在前台查看的会话可以激活接管遮罩
    if (activeSessionId.value !== sessionId) return
    clearTakeoverWatchdog()
    takeover.value = {
      active: true,
      session_id: sessionId,
      summary: summary || '',
      started_at: takeover.value.started_at ?? Date.now(),
    }
    takeoverWatchdog = setTimeout(() => {
      releaseTakeover(sessionId)
    }, TAKEOVER_WATCHDOG_MS)
  }

  function bumpTakeoverWatchdog(sessionId: string) {
    if (!takeover.value.active || takeover.value.session_id !== sessionId) return
    clearTakeoverWatchdog()
    takeoverWatchdog = setTimeout(() => {
      releaseTakeover(sessionId)
    }, TAKEOVER_WATCHDOG_MS)
  }

  // ── 运行态集合辅助 ─────────────────────────────────────────
  function markSessionRunning(sessionId: string, running: boolean) {
    const next = new Set(runningSessionIds.value)
    if (running) next.add(sessionId)
    else next.delete(sessionId)
    runningSessionIds.value = next
    const summary = sessions.value.find(s => s.id === sessionId)
    if (summary) summary.running = running
  }

  function markSessionCompacting(sessionId: string, compacting: boolean) {
    const next = new Set(compactingSessionIds.value)
    if (compacting) next.add(sessionId)
    else next.delete(sessionId)
    compactingSessionIds.value = next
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

  function ensureStreamingAssistantMessage(sessionId: string, opts?: { splitIfPending?: boolean }): AgentMessage {
    const list = getSessionMessages(sessionId)
    if (opts?.splitIfPending && pendingTurnSplitBySession.has(sessionId)) {
      pendingTurnSplitBySession.delete(sessionId)
      const prevId = activeAssistantMsgBySession.get(sessionId)
      if (prevId) {
        const prevMsg = list.find(m => m.id === prevId)
        if (prevMsg) {
          prevMsg.streaming = false
          if (prevMsg.thinking) prevMsg.thinking_collapsed = true
        }
        activeAssistantMsgBySession.delete(sessionId)
      }
    }
    const existingId = activeAssistantMsgBySession.get(sessionId)
    if (existingId) {
      const found = list.find(m => m.id === existingId)
      if (found) return found
    }
    const msg: AgentMessage = {
      id: makeLocalId('ast'),
      role: 'assistant',
      text: '',
      thinking: '',
      thinking_collapsed: false,
      tool_calls: [],
      timestamp: Date.now(),
      streaming: true,
    }
    list.push(msg)
    activeAssistantMsgBySession.set(sessionId, msg.id)
    return msg
  }

  function isEmptyAssistantMessage(msg: AgentMessage): boolean {
    return (
      msg.role === 'assistant'
      && !msg.text
      && !msg.thinking
      && !(msg.images && msg.images.length > 0)
      && !(msg.tool_calls && msg.tool_calls.length > 0)
      && !msg.error
      && !msg.aborted
    )
  }

  function finalizeStreamingMessage(
    sessionId: string,
    opts?: { aborted?: boolean; error?: string; cleanEnd?: boolean; createIfMissing?: boolean },
  ) {
    const list = getSessionMessages(sessionId)
    const existingId = activeAssistantMsgBySession.get(sessionId)
    let msg = existingId
      ? list.find(m => m.id === existingId)
      : undefined
    if (!msg && opts?.createIfMissing) {
      msg = ensureStreamingAssistantMessage(sessionId)
    }
    if (msg) {
      msg.streaming = false
      if (opts?.aborted) msg.aborted = true
      if (opts?.error) msg.error = opts.error
      msg.thinking_collapsed = true
      if (msg.tool_calls?.length) {
        const now = Date.now()
        for (const tc of msg.tool_calls) {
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
    activeAssistantMsgBySession.delete(sessionId)
    pendingTurnSplitBySession.delete(sessionId)
  }

  // ── 浮窗控制 ───────────────────────────────────────────────
  function setOpen(value: boolean) {
    open.value = value
    if (value) unreadCount.value = 0
  }

  function toggleOpen() {
    setOpen(!open.value)
  }

  function clearUnread() {
    unreadCount.value = 0
  }

  // ── 健康 / 服务控制 / 配置 / 模型目录 / 提示词 / 工具 ───────
  async function loadHealth(): Promise<AgentHealthResponse | null> {
    const res = await getResult<AgentHealthResponse>('/api/agent/health', { silent: true })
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
        const res = await getResult<AgentConfig | { config?: AgentConfig; data?: AgentConfig }>('/api/agent/config', { silent: true })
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
    const res = await putResult<AgentConfig | { ok?: boolean; config?: AgentConfig; data?: AgentConfig }>(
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

  async function loadPrompts(): Promise<AgentPromptsResponse | null> {
    promptsLoading.value = true
    promptsError.value = ''
    try {
      const res = await getResult<AgentPromptsResponse>('/api/agent/prompts', { silent: true })
      if (!res.ok || !res.data) {
        promptsError.value = res.error || `HTTP ${res.status}`
        return null
      }
      prompts.value = res.data
      return res.data
    } finally {
      promptsLoading.value = false
    }
  }

  async function loadTools(): Promise<AgentToolMeta[]> {
    toolsLoading.value = true
    toolsError.value = ''
    try {
      const res = await getResult<AgentToolsResponse>('/api/agent/tools', { silent: true })
      if (!res.ok || !res.data) {
        toolsError.value = res.error || `HTTP ${res.status}`
        return toolsMeta.value
      }
      toolsMeta.value = Array.isArray(res.data.tools) ? res.data.tools : []
      return toolsMeta.value
    } finally {
      toolsLoading.value = false
    }
  }

  async function testConnection(req: AgentTestRequest): Promise<AgentTestResponse> {
    const res = await postResult<AgentTestResponse, AgentTestResponse>(
      '/api/agent/test',
      req as unknown as Record<string, unknown>,
      { silent: true },
    )
    if (res.ok && res.data) {
      return res.data
    }
    return {
      ok: false,
      latency_ms: res.errorData?.latency_ms,
      error: res.errorData?.error || res.error || `HTTP ${res.status}`,
      error_key: res.errorData?.error_key,
      error_params: res.errorData?.error_params,
    }
  }

  // ── 会话 CRUD 与版本树 ─────────────────────────────────────
  async function loadSessions(): Promise<AgentSessionSummary[]> {
    sessionsLoading.value = true
    try {
      const res = await getResult<{ sessions?: AgentSessionSummary[] } | AgentSessionSummary[]>('/api/agent/sessions', { silent: true })
      if (!res.ok || !res.data) return sessions.value
      const list = Array.isArray(res.data) ? res.data : (res.data.sessions ?? [])
      sessions.value = list
        .map(item => pickSessionSummary(item as unknown as Record<string, unknown>))
        .sort(
          (a, b) => toTimestampMs(b.updated_at || b.created_at) - toTimestampMs(a.updated_at || a.created_at),
        )
      const running = new Set<string>()
      for (const s of sessions.value) {
        if (s.running || hasActiveRunStream(s.id)) running.add(s.id)
      }
      for (const [sid, ctrl] of streamControllers.entries()) {
        if (!endedStreamControllers.has(ctrl)) running.add(sid)
      }
      runningSessionIds.value = running
      sessionsLoaded.value = true
      return sessions.value
    } finally {
      sessionsLoading.value = false
    }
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
    releaseTakeover()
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
      lastError.value = res.error || 'Failed to create session'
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

  function applySessionDetail(sessionId: string, detail: Record<string, unknown>) {
    const sessionObj = (detail.session && typeof detail.session === 'object'
      ? detail.session
      : null) as Record<string, unknown> | null

    if (sessionObj && typeof sessionObj.id === 'string' && sessionObj.id) {
      const summary = pickSessionSummary(sessionObj)
      const idx = sessions.value.findIndex(s => s.id === summary.id)
      if (idx >= 0) sessions.value[idx] = summary
      else sessions.value = [summary, ...sessions.value]
    }

    const rawUsage = sessionObj?.context_usage ?? detail.context_usage
    const parsedUsage = normalizeContextUsage(rawUsage)
    if (parsedUsage) {
      contextUsageBySession.value[sessionId] = parsedUsage
    }

    const rawMessages = detail.messages ?? sessionObj?.messages
    if (!hasActiveRunStream(sessionId)) {
      replaceSessionMessages(sessionId, normalizeMessages(rawMessages))
    }

    if (activeSessionId.value === sessionId) {
      const treeInfo = extractTreeInfo(detail.tree ?? sessionObj?.tree)
      if (treeInfo.nodes !== null) {
        treeNodes.value = treeInfo.nodes
      }

      const rawLeafId = detail.leaf_id !== undefined
        ? detail.leaf_id
        : (sessionObj?.leaf_id !== undefined ? sessionObj.leaf_id : treeInfo.leafId)
      if (typeof rawLeafId === 'string' || rawLeafId === null) {
        leafId.value = rawLeafId
      }
    }

    const isRunning = Boolean(detail.running ?? sessionObj?.running)
    const rawLastSeq = detail.last_seq ?? sessionObj?.last_seq
    if (typeof rawLastSeq === 'number' && rawLastSeq > 0) {
      lastSeqBySession.set(sessionId, rawLastSeq)
    } else if (isRunning && rawLastSeq === 0 && !hasActiveRunStream(sessionId)) {
      lastSeqBySession.set(sessionId, 0)
    }

    markSessionRunning(sessionId, isRunning || hasActiveRunStream(sessionId))

    const rawQueued = sessionObj?.queued ?? detail.queued
    if (rawQueued !== undefined) {
      queuedBySession.value[sessionId] = normalizeQueuedMessages(rawQueued)
    } else if (!isRunning) {
      queuedBySession.value[sessionId] = { steering: [], follow_up: [] }
    }

    return { isRunning }
  }

  async function selectSession(
    sessionId: string,
    opts?: { awaitAttachConnect?: boolean },
  ): Promise<boolean> {
    if (activeSessionId.value && activeSessionId.value !== sessionId) {
      revokeMessageBlobUrls(messagesBySession.value[activeSessionId.value])
      // 切换会话时立刻解除前台 UI 接管遮罩（原会话若在后台运行则继续运行）
      releaseTakeover()
    }
    activeSessionId.value = sessionId
    clearSessionLock(sessionId)
    const res = await getResult<AgentSessionDetail | Record<string, unknown>>(
      `/api/agent/sessions/${encodeURIComponent(sessionId)}`,
      { silent: true },
    )
    if (!res.ok || !res.data) {
      lastError.value = res.error || 'Failed to load session'
      return false
    }
    const { isRunning } = applySessionDetail(sessionId, res.data as Record<string, unknown>)
    if (isRunning && !hasActiveRunStream(sessionId)) {
      if (opts?.awaitAttachConnect) {
        await new Promise<void>((resolve) => {
          void attachSessionEvents(sessionId, { onConnectSettled: resolve })
        })
      } else {
        void attachSessionEvents(sessionId)
      }
    }
    return true
  }

  async function refreshLockedSession(sessionId = activeSessionId.value): Promise<boolean> {
    if (!sessionId) return false
    const existing = streamControllers.get(sessionId)
    if (existing) {
      existing.abort()
      streamControllers.delete(sessionId)
    }
    clearSessionLock(sessionId)
    const ok = await selectSession(sessionId, { awaitAttachConnect: true })
    if (!ok) {
      setSessionLock(sessionId, 'disconnected')
    }
    return ok
  }

  async function refreshSessionSnapshot(sessionId: string): Promise<void> {
    if (hasActiveRunStream(sessionId) || runningSessionIds.value.has(sessionId)) return
    const res = await getResult<AgentSessionDetail | Record<string, unknown>>(
      `/api/agent/sessions/${encodeURIComponent(sessionId)}`,
      { silent: true },
    )
    if (!res.ok || !res.data) return
    if (hasActiveRunStream(sessionId) || runningSessionIds.value.has(sessionId)) return
    applySessionDetail(sessionId, res.data as Record<string, unknown>)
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
      lastError.value = res.error || 'Failed to update session'
      return false
    }
    const updated = (res.data?.session ?? res.data) as (Partial<AgentSessionSummary> & { permission?: unknown }) | undefined
    const target = sessions.value.find(s => s.id === sessionId)
    if (target) {
      const cleanedUpdated = updated ? { ...updated } : {}
      delete cleanedUpdated.permission
      if (cleanedUpdated.mode !== undefined) {
        cleanedUpdated.mode = normalizeAgentMode(cleanedUpdated.mode)
      }
      Object.assign(target, patch, cleanedUpdated)
    }
    return true
  }

  async function deleteSession(
    sessionId: string,
    opts?: { skipAutoSelect?: boolean },
  ): Promise<boolean> {
    if (runningSessionIds.value.has(sessionId)) {
      await abortRun(sessionId)
    }
    const res = await delResult(`/api/agent/sessions/${encodeURIComponent(sessionId)}`, undefined, { silent: true })
    if (!res.ok) {
      lastError.value = res.error || 'Failed to delete session'
      return false
    }
    revokeMessageBlobUrls(messagesBySession.value[sessionId])
    sessions.value = sessions.value.filter(s => s.id !== sessionId)
    delete messagesBySession.value[sessionId]
    delete contextUsageBySession.value[sessionId]
    delete queuedBySession.value[sessionId]
    delete statusNoticeBySession.value[sessionId]
    clearSessionLock(sessionId)
    lastSeqBySession.delete(sessionId)
    activeAssistantMsgBySession.delete(sessionId)
    pendingTurnSplitBySession.delete(sessionId)
    runErrorNotifiedBySession.delete(sessionId)
    pendingConfirmations.value = pendingConfirmations.value.filter(c => c.session_id !== sessionId)
    markSessionRunning(sessionId, false)
    markSessionCompacting(sessionId, false)
    if (activeSessionId.value === sessionId) {
      releaseTakeover(sessionId)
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

  async function navigateTree(
    targetId: string,
    sessionId = activeSessionId.value,
  ): Promise<{ ok: boolean; editorText?: string }> {
    if (!sessionId) return { ok: false }
    if (runningSessionIds.value.has(sessionId)) {
      await abortRun(sessionId)
    }
    const res = await postResult<{
      messages?: unknown[]
      leaf_id?: string | null
      nodes?: AgentTreeNode[]
      tree?: AgentTreeNode[] | AgentTreeResponse
      context_usage?: AgentContextUsage | null
      editor_text?: string
    }>(
      `/api/agent/sessions/${encodeURIComponent(sessionId)}/navigate`,
      { target_id: targetId, abort_running: true },
      { silent: true },
    )
    if (!res.ok || !res.data) {
      lastError.value = res.error || 'Failed to navigate session tree'
      return { ok: false }
    }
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
    return {
      ok: true,
      ...(typeof res.data.editor_text === 'string' ? { editorText: res.data.editor_text } : {}),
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

    bumpTakeoverWatchdog(sessionId)
    const outcome = await executeUiTool(tool, args)
    bumpTakeoverWatchdog(sessionId)

    try {
      const res = await fetch(`/api/agent/tool-results/${encodeURIComponent(callId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ok: outcome.ok,
          ...(outcome.result !== undefined ? { result: outcome.result } : {}),
          ...(outcome.error ? { error: outcome.error } : {}),
        }),
      })
      if (res.status === 401) {
        redirectToLogin()
      }
    } catch {
      // 网络中断由后端回执超时兜底
    }
  }

  function handleSseEvent(sessionId: string, ev: AgentSseEvent) {
    if (typeof ev.seq === 'number') {
      const prev = lastSeqBySession.get(sessionId) ?? 0
      const isReplayablePending = ev.seq === prev && (ev.type === 'ui_tool_call' || ev.type === 'confirm_request')
      if (ev.seq < prev || (ev.seq === prev && !isReplayablePending)) return
      lastSeqBySession.set(sessionId, ev.seq)
    }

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
                  ...(typeof img.preview_url === 'string' && img.preview_url ? { preview_url: img.preview_url } : {}),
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

      case 'thinking_delta': {
        const msg = ensureStreamingAssistantMessage(sessionId, { splitIfPending: true })
        const delta = String(data.delta ?? data.text ?? '')
        msg.thinking = (msg.thinking || '') + delta
        msg.thinking_collapsed = false
        bumpTakeoverWatchdog(sessionId)
        break
      }

      case 'text_delta': {
        const msg = ensureStreamingAssistantMessage(sessionId, { splitIfPending: true })
        const delta = String(data.delta ?? data.text ?? '')
        msg.text += delta
        if (msg.thinking && !msg.thinking_collapsed) {
          msg.thinking_collapsed = true
        }
        bumpTakeoverWatchdog(sessionId)
        break
      }

      case 'tool_start': {
        const msg = ensureStreamingAssistantMessage(sessionId)
        msg.thinking_collapsed = true
        const callId = String(data.call_id ?? data.id ?? makeLocalId('tc'))
        const name = String(data.tool ?? data.name ?? 'tool')
        const rawArgs = data.args ?? data.arguments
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
              args: rawArgs && typeof rawArgs === 'object' ? (rawArgs as Record<string, unknown>) : undefined,
              status: 'running',
              started_at: Date.now(),
            },
          ]
        } else {
          existing.status = 'running'
          if (typeof data.label === 'string' && data.label) existing.label = data.label
        }
        bumpTakeoverWatchdog(sessionId)
        break
      }

      case 'tool_update': {
        const msg = ensureStreamingAssistantMessage(sessionId)
        const callId = String(data.call_id ?? data.id ?? '')
        const tc = msg.tool_calls?.find(t => t.call_id === callId)
        if (tc) {
          if (typeof data.text === 'string') {
            tc.partial_output = data.text
          } else {
            const chunk = String(data.delta ?? data.output ?? '')
            tc.partial_output = (tc.partial_output || '') + chunk
          }
        }
        bumpTakeoverWatchdog(sessionId)
        break
      }

      case 'tool_end': {
        const msg = ensureStreamingAssistantMessage(sessionId)
        const callId = String(data.call_id ?? data.id ?? '')
        const tc = msg.tool_calls?.find(t => t.call_id === callId)
        const now = Date.now()
        if (tc) {
          const ok = data.ok !== false && !data.is_error
          tc.status = data.denied ? 'denied' : (ok ? 'done' : 'error')
          tc.ended_at = now
          tc.duration_ms = typeof data.duration_ms === 'number' ? data.duration_ms : (now - tc.started_at)
          if (data.result !== undefined) tc.result = data.result
          if (typeof data.error === 'string') tc.error = data.error
          if (Array.isArray(data.images)) tc.images = data.images as AgentImageAttachment[]
        }
        // 工具完成后同步清理对应待确认项
        if (callId) {
          pendingConfirmations.value = pendingConfirmations.value.filter(c => c.call_id !== callId)
        }
        bumpTakeoverWatchdog(sessionId)
        break
      }

      case 'ui_tool_call': {
        void handleUiToolCall(sessionId, data)
        break
      }

      case 'confirm_request': {
        // 等待用户确认时先解除接管遮罩，避免遮挡用户操作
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
        const hasExisting = activeAssistantMsgBySession.has(sessionId)
        const hasText = typeof data.text === 'string' && data.text.length > 0
        const hasThinking = typeof data.thinking === 'string' && data.thinking.length > 0
        const hasImages = Array.isArray(data.images) && data.images.length > 0
        if (!hasExisting && !hasText && !hasThinking && !hasImages) {
          break
        }
        const msg = ensureStreamingAssistantMessage(sessionId, {
          splitIfPending: hasText || hasThinking || hasImages,
        })
        const isToolUseTurn = data.stop_reason === 'toolUse'
        if (hasText && !msg.text) {
          msg.text = data.text as string
        }
        if (hasThinking && !msg.thinking) {
          msg.thinking = data.thinking as string
        }
        if (typeof data.entry_id === 'string') {
          msg.entry_id = data.entry_id
        }
        msg.thinking_collapsed = true
        if (hasImages) {
          msg.images = data.images as AgentImageAttachment[]
        }
        // pi 流中工具调用前会先发 message_complete(stop_reason: 'toolUse')，保持气泡活跃承接本轮 tool_start/tool_end，
        // 同时标记待分轮，下一轮若有新的 thinking_delta/text_delta 到来则开启新的连续助手消息。
        if (isToolUseTurn) {
          pendingTurnSplitBySession.add(sessionId)
        } else {
          msg.streaming = false
          activeAssistantMsgBySession.delete(sessionId)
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

      case 'run_error': {
        const errText = String(data.error ?? data.message ?? 'Agent run failed')
        lastError.value = errText
        finalizeStreamingMessage(sessionId, { error: errText, createIfMissing: true })
        releaseTakeover(sessionId)
        markSessionRunning(sessionId, false)
        markSessionCompacting(sessionId, false)
        statusNoticeBySession.value[sessionId] = null
        queuedBySession.value[sessionId] = { steering: [], follow_up: [] }
        pendingConfirmations.value = pendingConfirmations.value.filter(c => c.session_id !== sessionId)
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
        releaseTakeover(sessionId)
        markSessionRunning(sessionId, false)
        markSessionCompacting(sessionId, false)
        statusNoticeBySession.value[sessionId] = null
        queuedBySession.value[sessionId] = { steering: [], follow_up: [] }
        pendingConfirmations.value = pendingConfirmations.value.filter(c => c.session_id !== sessionId)
        if (!data.idle && !data.aborted && !hadError) {
          notifyRunOutcome(sessionId, 'done')
        }
        void loadSessions()
        if (!data.idle && activeSessionId.value === sessionId && !streamControllers.has(sessionId)) {
          void refreshSessionSnapshot(sessionId)
        }
        break
      }
    }
  }

  // ── 发送消息 / 重连事件流 / 插话 / 中止 / 确认 ─────────────
  async function sendMessage(payload: {
    text: string
    images?: AgentImageAttachment[]
    mode?: AgentMode
    provider?: string
    model?: string
    thinking?: AgentThinkingLevel
  }): Promise<{ ok: boolean; error?: string; streamStarted?: boolean }> {
    const trimmed = payload.text.trim()
    const images = payload.images ?? []
    if (!trimmed && images.length === 0) {
      return { ok: false, error: 'Empty message', streamStarted: false }
    }

    // 视觉能力前置校验：按实际请求使用的 provider/model 精确查找模型，避免草稿切模型时误判
    const resolvedProvider = payload.provider ?? activeProviderId.value
    const resolvedModel = payload.model ?? activeModelId.value
    const targetModelInfo = findModelInfo(resolvedProvider, resolvedModel)
    if (images.length > 0 && targetModelInfo && targetModelInfo.vision === false) {
      const err = 'Current model does not support vision/image inputs.'
      lastError.value = err
      return { ok: false, error: err, streamStarted: false }
    }

    let sessionId = activeSessionId.value
    if (!sessionId) {
      const created = await createSession({
        mode: payload.mode,
        provider: payload.provider,
        model: payload.model,
        thinking: payload.thinking,
      })
      if (!created) return { ok: false, error: lastError.value || 'Failed to create session', streamStarted: false }
      sessionId = created.id
    }

    if (runningSessionIds.value.has(sessionId)) {
      return await steer(trimmed, config.value.queue_mode ?? 'steer', images)
    }

    const list = getSessionMessages(sessionId)
    const userMsgId = makeLocalId('usr')
    list.push({
      id: userMsgId,
      role: 'user',
      text: trimmed,
      images: images.length ? images : undefined,
      timestamp: Date.now(),
    })

    const prevController = streamControllers.get(sessionId)
    if (prevController) {
      prevController.abort()
    }
    clearSessionLock(sessionId)
    const controller = new AbortController()
    streamControllers.set(sessionId, controller)
    lastSeqBySession.set(sessionId, 0)
    runErrorNotifiedBySession.delete(sessionId)
    markSessionRunning(sessionId, true)
    lastError.value = ''

    let streamStarted = false
    let sawRunEnd = false

    const removeUnsentUserMessage = () => {
      const idx = list.findIndex(m => m.id === userMsgId)
      if (idx >= 0) list.splice(idx, 1)
    }

    try {
      const res = await fetch(`/api/agent/sessions/${encodeURIComponent(sessionId)}/runs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        signal: controller.signal,
        body: JSON.stringify({
          text: trimmed,
          ...(images.length
            ? {
                images: images.map(img => ({
                  data: img.data,
                  mime_type: img.mime_type,
                  ...(img.name ? { name: img.name } : {}),
                })),
              }
            : {}),
          mode: normalizeAgentMode(payload.mode ?? activeMode.value),
          provider: payload.provider ?? activeProviderId.value,
          model: payload.model ?? activeModelId.value,
          thinking: payload.thinking ?? activeThinking.value,
        }),
      })

      if (res.status === 401) {
        removeUnsentUserMessage()
        redirectToLogin()
        return { ok: false, error: 'Unauthorized', streamStarted: false }
      }

      if (!res.ok) {
        removeUnsentUserMessage()
        const errBody = await res.json().catch(() => null) as { error?: string; message?: string } | null
        const errMsg = errBody?.error || errBody?.message || `HTTP ${res.status}`
        lastError.value = errMsg
        return { ok: false, error: errMsg, streamStarted: false }
      }

      streamStarted = true
      await readSseStream(
        res,
        (ev) => {
          if (ev.type === 'run_end') {
            endedStreamControllers.add(controller)
            if (!ev.data.idle) sawRunEnd = true
          }
          handleSseEvent(sessionId, ev)
        },
        controller.signal,
      )
      if (!endedStreamControllers.has(controller) && !controller.signal.aborted) {
        setSessionLock(sessionId, 'disconnected')
      }
      return { ok: true, streamStarted: true }
    } catch (e: unknown) {
      if (controller.signal.aborted) {
        return { ok: true, streamStarted }
      }
      const errMsg = e instanceof Error ? e.message : String(e)
      lastError.value = errMsg
      if (!streamStarted) {
        removeUnsentUserMessage()
        return { ok: false, error: errMsg, streamStarted: false }
      }
      setSessionLock(sessionId, 'disconnected')
      return { ok: false, error: errMsg, streamStarted: true }
    } finally {
      if (streamControllers.get(sessionId) === controller) {
        streamControllers.delete(sessionId)
        finalizeStreamingMessage(sessionId)
        releaseTakeover(sessionId)
        if (!sessionLockBySession.value[sessionId]) {
          markSessionRunning(sessionId, false)
        }
        markSessionCompacting(sessionId, false)
        statusNoticeBySession.value[sessionId] = null
        queuedBySession.value[sessionId] = { steering: [], follow_up: [] }
        pendingConfirmations.value = pendingConfirmations.value.filter(c => c.session_id !== sessionId)
        if (sawRunEnd && activeSessionId.value === sessionId) {
          void refreshSessionSnapshot(sessionId)
        }
      }
    }
  }

  async function attachSessionEvents(
    sessionId: string,
    opts?: { onConnectSettled?: () => void },
  ): Promise<void> {
    let connectSettled = false
    const notifyConnectSettled = () => {
      if (connectSettled) return
      connectSettled = true
      opts?.onConnectSettled?.()
    }
    if (hasActiveRunStream(sessionId)) {
      notifyConnectSettled()
      return
    }
    const prevController = streamControllers.get(sessionId)
    if (prevController) {
      prevController.abort()
    }
    const controller = new AbortController()
    streamControllers.set(sessionId, controller)
    const afterSeq = lastSeqBySession.get(sessionId) ?? 0
    let sawRunEnd = false

    try {
      const qs = new URLSearchParams({
        after_seq: String(afterSeq),
      })
      const res = await fetch(
        `/api/agent/sessions/${encodeURIComponent(sessionId)}/events?${qs.toString()}`,
        {
          headers: { Accept: 'text/event-stream' },
          signal: controller.signal,
        },
      )
      if (res.status === 401) {
        notifyConnectSettled()
        redirectToLogin()
        return
      }
      if (res.status === 409) {
        setSessionLock(sessionId, 'in_use')
        markSessionRunning(sessionId, true)
        notifyConnectSettled()
        return
      }
      if (!res.ok) {
        setSessionLock(sessionId, 'disconnected')
        notifyConnectSettled()
        return
      }
      clearSessionLock(sessionId)
      notifyConnectSettled()
      await readSseStream(
        res,
        (ev) => {
          if (ev.type === 'run_end') {
            endedStreamControllers.add(controller)
            if (!ev.data.idle) sawRunEnd = true
          }
          handleSseEvent(sessionId, ev)
        },
        controller.signal,
      )
      if (!endedStreamControllers.has(controller) && !controller.signal.aborted) {
        setSessionLock(sessionId, 'disconnected')
      }
    } catch {
      notifyConnectSettled()
      if (!controller.signal.aborted) {
        setSessionLock(sessionId, 'disconnected')
      }
    } finally {
      notifyConnectSettled()
      if (streamControllers.get(sessionId) === controller) {
        streamControllers.delete(sessionId)
        finalizeStreamingMessage(sessionId)
        releaseTakeover(sessionId)
        if (!sessionLockBySession.value[sessionId]) {
          markSessionRunning(sessionId, false)
        }
        markSessionCompacting(sessionId, false)
        statusNoticeBySession.value[sessionId] = null
        queuedBySession.value[sessionId] = { steering: [], follow_up: [] }
        pendingConfirmations.value = pendingConfirmations.value.filter(c => c.session_id !== sessionId)
        if (sawRunEnd && activeSessionId.value === sessionId) {
          void refreshSessionSnapshot(sessionId)
        }
      }
    }
  }

  async function steer(
    text: string,
    behavior: AgentQueueMode = config.value.queue_mode ?? 'steer',
    images: AgentImageAttachment[] = [],
  ): Promise<{ ok: boolean; error?: string }> {
    const sessionId = activeSessionId.value
    if (!sessionId) return { ok: false, error: 'No active session' }
    const trimmed = text.trim()
    if (!trimmed && images.length === 0) return { ok: false, error: 'Empty message' }

    const res = await postResult(
      `/api/agent/sessions/${encodeURIComponent(sessionId)}/steer`,
      {
        text: trimmed,
        behavior,
        ...(images.length
          ? { images: images.map(i => ({ data: i.data, mime_type: i.mime_type, name: i.name })) }
          : {}),
      },
      { silent: true },
    )
    if (!res.ok) {
      return { ok: false, error: res.error || `HTTP ${res.status}` }
    }
    revokeAttachmentPreviews(images)
    return { ok: true }
  }

  async function abortRun(sessionId = activeSessionId.value): Promise<void> {
    if (!sessionId) {
      releaseTakeover()
      return
    }
    releaseTakeover(sessionId)
    clearSessionLock(sessionId)
    runErrorNotifiedBySession.delete(sessionId)
    pendingConfirmations.value = pendingConfirmations.value.filter(c => c.session_id !== sessionId)

    const ctrl = streamControllers.get(sessionId)
    if (ctrl) {
      ctrl.abort()
      streamControllers.delete(sessionId)
    }

    markSessionRunning(sessionId, false)
    markSessionCompacting(sessionId, false)
    statusNoticeBySession.value[sessionId] = null
    queuedBySession.value[sessionId] = { steering: [], follow_up: [] }
    finalizeStreamingMessage(sessionId, { aborted: true })

    await postResult(`/api/agent/sessions/${encodeURIComponent(sessionId)}/abort`, {}, { silent: true })
  }

  async function compactSession(
    sessionId = activeSessionId.value,
    customInstructions?: string,
  ): Promise<{ ok: boolean; error?: string }> {
    if (!sessionId) return { ok: false, error: 'No active session' }
    if (runningSessionIds.value.has(sessionId) || compactingSessionIds.value.has(sessionId)) {
      return { ok: false, error: 'Session is busy' }
    }

    markSessionCompacting(sessionId, true)
    statusNoticeBySession.value[sessionId] = { kind: 'compacting' }

    try {
      const trimmed = customInstructions?.trim()
      const res = await postResult<{
        ok?: boolean
        session_id?: string
        context_usage?: AgentContextUsage | null
        messages?: unknown[]
        tree?: AgentTreeNode[] | AgentTreeResponse
        nodes?: AgentTreeNode[]
        leaf_id?: string | null
        error?: string
      }>(
        `/api/agent/sessions/${encodeURIComponent(sessionId)}/compact`,
        trimmed ? { custom_instructions: trimmed } : {},
        { silent: true },
      )

      if (!res.ok || !res.data || res.data.ok === false) {
        const errMsg = res.data?.error || res.error || `HTTP ${res.status}`
        lastError.value = errMsg
        toast(i18n.global.t('agent.context.compact_failed', { error: errMsg }), 'error')
        return { ok: false, error: errMsg }
      }

      if (Array.isArray(res.data.messages)) {
        replaceSessionMessages(sessionId, normalizeMessages(res.data.messages))
      }
      if (res.data.context_usage !== undefined) {
        const parsedUsage = normalizeContextUsage(res.data.context_usage)
        if (parsedUsage) {
          contextUsageBySession.value[sessionId] = parsedUsage
        }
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

      toast(i18n.global.t('agent.context.compact_done'), 'info')
      return { ok: true }
    } finally {
      markSessionCompacting(sessionId, false)
      if (statusNoticeBySession.value[sessionId]?.kind === 'compacting') {
        statusNoticeBySession.value[sessionId] = null
      }
    }
  }

  async function clearSessionQueue(sessionId = activeSessionId.value): Promise<boolean> {
    if (!sessionId) return false
    const res = await postResult<{ ok?: boolean }>(
      `/api/agent/sessions/${encodeURIComponent(sessionId)}/queue/clear`,
      {},
      { silent: true },
    )
    if (!res.ok) {
      lastError.value = res.error || `HTTP ${res.status}`
      return false
    }
    queuedBySession.value[sessionId] = { steering: [], follow_up: [] }
    return true
  }

  async function stopAndTakeOver(): Promise<void> {
    const targetSession = takeover.value.session_id ?? activeSessionId.value
    releaseTakeover()
    if (targetSession) {
      await abortRun(targetSession)
    }
  }

  async function submitConfirmation(
    callId: string,
    decision: 'allow' | 'deny',
    reason?: string,
  ): Promise<boolean> {
    const item = pendingConfirmations.value.find(c => c.call_id === callId)
    if (item) item.submitting = true
    const res = await postResult(
      `/api/agent/confirmations/${encodeURIComponent(callId)}`,
      { decision, ...(reason ? { reason } : {}) },
      { silent: true },
    )
    if (res.ok) {
      pendingConfirmations.value = pendingConfirmations.value.filter(c => c.call_id !== callId)
      if (item) {
        const list = getSessionMessages(item.session_id)
        for (const m of list) {
          const tc = m.tool_calls?.find(t => t.call_id === callId)
          if (tc) {
            tc.status = decision === 'allow' ? 'running' : 'denied'
            break
          }
        }
      }
      return true
    }
    lastError.value = res.error || `HTTP ${res.status}`
    if (item) item.submitting = false
    return false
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
    prompts,
    promptsLoading,
    promptsError,
    toolsMeta,
    toolsLoading,
    toolsError,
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
    activeConfirmations,
    takeover,
    lastError,

    // Computed
    currentSession,
    activeSessionRunning,
    activeSessionCompacting,
    activeContextUsage,
    activeQueued,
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

    // Actions
    setOpen,
    toggleOpen,
    clearUnread,
    loadHealth,
    startService,
    stopService,
    restartService,
    loadConfig,
    saveConfig,
    loadCatalog,
    loadPrompts,
    loadTools,
    testConnection,
    loadSessions,
    createSession,
    selectSession,
    refreshLockedSession,
    renameSession,
    updateSessionSettings,
    deleteSession,
    loadTree,
    navigateTree,
    handleSseEvent,
    sendMessage,
    attachSessionEvents,
    steer,
    abortRun,
    compactSession,
    clearSessionQueue,
    stopAndTakeOver,
    releaseTakeover,
    submitConfirmation,
  }
})
