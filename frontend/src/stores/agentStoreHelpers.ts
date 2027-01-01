import { revokeAttachmentPreview } from '@/components/agent/agentImageUtils'
import { classifyToolCategory } from '@/composables/agent/useToolRegistry'
import {
  normalizeAgentMode,
  type AgentContextStats,
  type AgentContextUsage,
  type AgentFileDiff,
  type AgentFileDiffStatus,
  type AgentImageAttachment,
  type AgentMessage,
  type AgentQueuedItem,
  type AgentQueuedMessages,
  type AgentSessionStatus,
  type AgentSessionSummary,
  type AgentSseEvent,
  type AgentThinkingLevel,
  type AgentToolCall,
  type AgentTreeNode,
} from '@/types/agent'

export const REPLIED_CACHE_LIMIT = 256

export interface ReplyLockState {
  status: 'idle' | 'responding' | 'replied'
  attempt: number
}

export function makeLocalId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export function isEmptyAssistantMessage(msg: AgentMessage): boolean {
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

/**
 * 按服务端真实落盘时序插入上下文压缩分割行：
 * - 新消息发起前触发自动压缩时，后端先落盘 compaction 再落盘本轮 user 消息，
 *   此时前端列表末尾是尚未收到 entry_id 的乐观 user 消息，应插在该 user 消息之前；
 * - 其余场景（重试前、工具调用间、回复后、手动压缩）追加在当前列表末尾。
 */
export function insertCompactionMessage(
  list: AgentMessage[],
  compactionMsg: AgentMessage,
  activeAssistantMsgId?: string | null,
): void {
  let insertIdx = list.length
  if (activeAssistantMsgId) {
    const activeIdx = list.findIndex(m => m.id === activeAssistantMsgId)
    if (activeIdx >= 0 && isEmptyAssistantMessage(list[activeIdx]!)) {
      insertIdx = activeIdx
    }
  }
  if (insertIdx > 0) {
    const prev = list[insertIdx - 1]
    if (prev && prev.role === 'user' && !prev.entry_id) {
      insertIdx -= 1
    }
  }
  list.splice(insertIdx, 0, compactionMsg)
}

export function toTimestampMs(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim()) {
    const num = Number(v)
    if (Number.isFinite(num)) return num
    const parsed = Date.parse(v)
    if (Number.isFinite(parsed)) return parsed
  }
  return 0
}

export function extractTreeInfo(raw: unknown): { nodes: AgentTreeNode[] | null; leafId?: string | null } {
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

export function normalizeFileDiff(raw: unknown): AgentFileDiff | undefined {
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

export function normalizeContextUsage(raw: unknown): AgentContextUsage | null {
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

export function normalizeQueuedMessages(raw: unknown): AgentQueuedMessages {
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

export function pickSessionSummary(raw: Record<string, unknown>): AgentSessionSummary {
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

export function normalizeAgentMessages(
  raw: unknown,
  translate: (key: string) => string = (k) => k,
): AgentMessage[] {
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
            ...(t.result_summary && typeof t.result_summary === 'object'
              ? { result_summary: t.result_summary as AgentToolCall['result_summary'] }
              : {}),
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
        error = rawText.replace(/^\[Error\]\s*/i, '').trim() || translate('agent.err.run_failed')
        text = ''
      } else if (!rawText.trim()) {
        error = translate('agent.err.run_failed')
        text = ''
      } else {
        error = translate('agent.tool.status_error')
      }
    }

    const rawThinking = typeof obj.thinking === 'string' ? obj.thinking : undefined
    const thinking = rawThinking && rawThinking.trim() ? rawThinking : undefined
    const rawThinkingDuration =
      typeof obj.thinking_duration_ms === 'number'
      && Number.isFinite(obj.thinking_duration_ms)
      && obj.thinking_duration_ms > 0
        ? obj.thinking_duration_ms
        : undefined

    const rawTokensBefore =
      typeof obj.tokens_before === 'number'
      && Number.isFinite(obj.tokens_before)
      && obj.tokens_before > 0
        ? Math.round(obj.tokens_before)
        : undefined
    const kind =
      obj.kind === 'task_finish' || obj.kind === 'compaction'
        ? obj.kind
        : undefined

    return {
      id: String(obj.id ?? obj.entry_id ?? `msg-${idx}`),
      role,
      ...(kind ? { kind } : {}),
      text,
      thinking,
      ...(rawThinkingDuration !== undefined ? { thinking_duration_ms: rawThinkingDuration } : {}),
      ...(rawTokensBefore !== undefined ? { tokens_before: rawTokensBefore } : {}),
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

export function revokeMessageBlobUrls(msgs?: ReadonlyArray<AgentMessage> | null) {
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

export function pruneRepliedRecord(
  record: Readonly<Record<string, ReplyLockState>>,
  limit = REPLIED_CACHE_LIMIT,
): Record<string, ReplyLockState> {
  const repliedKeys: string[] = []
  for (const [id, st] of Object.entries(record)) {
    if (st.status === 'replied') repliedKeys.push(id)
  }
  if (repliedKeys.length <= limit) return { ...record }
  const drop = new Set(repliedKeys.slice(0, repliedKeys.length - limit))
  const next: Record<string, ReplyLockState> = {}
  for (const [id, st] of Object.entries(record)) {
    if (!drop.has(id)) next[id] = st
  }
  return next
}

export async function readSseStream(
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
