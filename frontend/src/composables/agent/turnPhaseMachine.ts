import type {
  AgentMessage,
  AgentStatusNotice,
  AgentTurnPhaseStatus,
} from '@/types/agent'

export type TurnWaitingReason = 'confirm' | 'question'

export type TurnPhase =
  | { readonly status: 'idle' }
  | { readonly status: 'working' }
  | { readonly status: 'thinking'; readonly messageId: string }
  | { readonly status: 'streaming'; readonly messageId: string; readonly activeToolCallId?: string }
  | { readonly status: 'waiting'; readonly reason: TurnWaitingReason }
  | { readonly status: 'background_waiting' }
  | { readonly status: 'retrying'; readonly attempt: number; readonly maxAttempts?: number; readonly message?: string }
  | { readonly status: 'failed'; readonly error: string }
  | { readonly status: 'interrupted' }

export interface TurnPhaseView {
  readonly status: AgentTurnPhaseStatus
  /** True while the turn is actively running or blocked on user input/retry. */
  readonly live: boolean
  /** True when the turn has reached a terminal state (idle / failed / interrupted). */
  readonly settled: boolean
  /** Single gate for Copy button: hidden whenever phase is not idle. */
  readonly hideCopy: boolean
  /** True strictly when working with no active CoT, text stream, running tool, wait, or retry. */
  readonly showWorking: boolean
  readonly canRetry: boolean
  readonly thinkingMessageId?: string
  readonly streamingMessageId?: string
  readonly activeToolCallId?: string
  readonly waitingReason?: TurnWaitingReason
  readonly retry?: { readonly attempt: number; readonly maxAttempts?: number; readonly message?: string }
  readonly error?: string
}

export interface TurnPhaseDeriveInput {
  readonly running: boolean
  readonly messages: readonly AgentMessage[]
  readonly statusNotice?: AgentStatusNotice | null
  readonly hasPendingConfirm?: boolean
  readonly hasPendingQuestion?: boolean
  readonly hasRunningBackgroundTasks?: boolean
  readonly activeAssistantMsgId?: string | null
}

export const IDLE_TURN_PHASE: TurnPhase = Object.freeze({ status: 'idle' })

const WAITING_CONFIRM_PHASE: TurnPhase = Object.freeze({ status: 'waiting', reason: 'confirm' })
const WAITING_QUESTION_PHASE: TurnPhase = Object.freeze({ status: 'waiting', reason: 'question' })
const BACKGROUND_WAITING_PHASE: TurnPhase = Object.freeze({ status: 'background_waiting' })

export function viewTurnPhase(state: TurnPhase): TurnPhaseView {
  const settled =
    state.status === 'idle'
    || state.status === 'failed'
    || state.status === 'interrupted'

  return {
    status: state.status,
    live: !settled,
    settled,
    hideCopy: state.status !== 'idle',
    showWorking:
      state.status === 'working'
      || (state.status === 'streaming' && Boolean(state.activeToolCallId)),
    canRetry: state.status === 'failed' || state.status === 'interrupted',
    thinkingMessageId: state.status === 'thinking' ? state.messageId : undefined,
    streamingMessageId: state.status === 'streaming' ? state.messageId : undefined,
    activeToolCallId: state.status === 'streaming' ? state.activeToolCallId : undefined,
    waitingReason: state.status === 'waiting' ? state.reason : undefined,
    retry: state.status === 'retrying'
      ? { attempt: state.attempt, maxAttempts: state.maxAttempts, message: state.message }
      : undefined,
    error: state.status === 'failed' ? state.error : undefined,
  }
}

function isChatAssistantMessage(msg: AgentMessage): boolean {
  return msg.role === 'assistant' && msg.kind !== 'task_finish' && msg.kind !== 'compaction'
}

function findActiveStreamingMessage(
  messages: readonly AgentMessage[],
  activeAssistantMsgId?: string | null,
): AgentMessage | undefined {
  if (activeAssistantMsgId) {
    const byId = messages.find(m => m.id === activeAssistantMsgId && isChatAssistantMessage(m))
    if (byId) return byId
  }
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i]!
    if (msg.role === 'user') break
    if (isChatAssistantMessage(msg) && msg.streaming) return msg
  }
  return undefined
}

function findLastTurnAssistant(messages: readonly AgentMessage[]): AgentMessage | undefined {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i]!
    if (msg.role === 'user') break
    if (isChatAssistantMessage(msg)) return msg
  }
  return undefined
}

function hasVisibleToolCalls(msg: AgentMessage): boolean {
  const calls = msg.tool_calls
  if (!calls || calls.length === 0) return false
  return calls.some((tc) => {
    const lower = tc.name.toLowerCase()
    const isQuestion = lower === 'ask_user' || lower === 'question'
    return !(isQuestion && tc.status === 'running')
  })
}

function isActivelyThinking(msg: AgentMessage): boolean {
  if (!msg.streaming) return false
  if (msg.thinking_streaming === true) return true
  if (!msg.thinking) return false
  if (msg.thinking_completed_at !== undefined) return false
  if (msg.thinking_collapsed === true) return false
  if (msg.text.length > 0) return false
  if (hasVisibleToolCalls(msg)) return false
  return true
}

/**
 * Port of OpenCode `trailingThoughts`: while the turn is live, if the turn's
 * trailing non-empty content is a thought (even after `thinking_completed_at`
 * before the next tool/text arrives), it remains the active live Thinking row.
 */
function findTrailingLiveThoughtMessage(messages: readonly AgentMessage[]): AgentMessage | undefined {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i]!
    if (msg.role === 'user') break
    if (!isChatAssistantMessage(msg)) continue
    const hasText = msg.text.trim().length > 0
    const hasImages = Boolean(msg.images && msg.images.length > 0)
    const hasTools = hasVisibleToolCalls(msg)
    const hasThinking = Boolean(msg.thinking && msg.thinking.trim().length > 0) || msg.thinking_streaming === true
    if (!hasText && !hasImages && !hasTools && !hasThinking) continue
    if (hasText || hasImages || hasTools) return undefined
    return msg
  }
  return undefined
}

/**
 * Derive authoritative turn phase from a single turn's messages and live signals.
 * Guarantees `showWorking` is true ONLY when running with no active CoT, text stream,
 * foreground running tool, confirmation/question block, or retry banner.
 */
export function deriveTurnPhase(input: TurnPhaseDeriveInput): TurnPhase {
  const {
    running,
    messages,
    statusNotice,
    hasPendingConfirm = false,
    hasPendingQuestion = false,
    hasRunningBackgroundTasks = false,
    activeAssistantMsgId,
  } = input

  if (running) {
    if (statusNotice?.kind === 'retrying') {
      return {
        status: 'retrying',
        attempt: statusNotice.attempt ?? 1,
        ...(statusNotice.max_attempts !== undefined ? { maxAttempts: statusNotice.max_attempts } : {}),
        ...(statusNotice.text ? { message: statusNotice.text } : {}),
      }
    }

    if (hasPendingConfirm) return WAITING_CONFIRM_PHASE
    if (hasPendingQuestion) return WAITING_QUESTION_PHASE

    const activeMsg = findActiveStreamingMessage(messages, activeAssistantMsgId)
    if (activeMsg) {
      const runningTool = activeMsg.tool_calls?.find(
        tc => tc.status === 'running' && !tc.task_id && !tc.is_async_finish,
      )
      if (runningTool) {
        return {
          status: 'streaming',
          messageId: activeMsg.id,
          activeToolCallId: runningTool.call_id,
        }
      }

      if (isActivelyThinking(activeMsg)) {
        return { status: 'thinking', messageId: activeMsg.id }
      }

      if (activeMsg.text.length > 0) {
        return { status: 'streaming', messageId: activeMsg.id }
      }
    }

    const trailingThought = findTrailingLiveThoughtMessage(messages)
    if (trailingThought) {
      return { status: 'thinking', messageId: trailingThought.id }
    }

    return { status: 'working' }
  }

  const lastAssistant = findLastTurnAssistant(messages)
  if (!lastAssistant) {
    return hasRunningBackgroundTasks ? BACKGROUND_WAITING_PHASE : IDLE_TURN_PHASE
  }
  if (lastAssistant.aborted) return { status: 'interrupted' }
  if (lastAssistant.error) return { status: 'failed', error: lastAssistant.error }
  if (hasRunningBackgroundTasks) return BACKGROUND_WAITING_PHASE
  return IDLE_TURN_PHASE
}
