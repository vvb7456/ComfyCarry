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
  | { readonly status: 'retrying'; readonly attempt: number; readonly maxAttempts?: number; readonly message?: string }
  | { readonly status: 'failed'; readonly error: string }
  | { readonly status: 'interrupted' }

export type TurnPhaseEvent =
  | { readonly type: 'started'; readonly live: boolean }
  | { readonly type: 'thinking'; readonly messageId: string }
  | { readonly type: 'streaming'; readonly messageId: string; readonly activeToolCallId?: string }
  | { readonly type: 'waiting'; readonly reason: TurnWaitingReason }
  | { readonly type: 'retrying'; readonly attempt: number; readonly maxAttempts?: number; readonly message?: string }
  | { readonly type: 'working' }
  | { readonly type: 'failed'; readonly error: string }
  | { readonly type: 'interrupted' }
  | { readonly type: 'settled' }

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
  readonly activeAssistantMsgId?: string | null
}

export const IDLE_TURN_PHASE: TurnPhase = Object.freeze({ status: 'idle' })
export const WORKING_TURN_PHASE: TurnPhase = Object.freeze({ status: 'working' })
export const INTERRUPTED_TURN_PHASE: TurnPhase = Object.freeze({ status: 'interrupted' })

const WAITING_CONFIRM_PHASE: TurnPhase = Object.freeze({ status: 'waiting', reason: 'confirm' })
const WAITING_QUESTION_PHASE: TurnPhase = Object.freeze({ status: 'waiting', reason: 'question' })

export function transitionTurnPhase(state: TurnPhase, event: TurnPhaseEvent): TurnPhase {
  switch (event.type) {
    case 'started':
      return event.live ? WORKING_TURN_PHASE : IDLE_TURN_PHASE
    case 'working':
      return WORKING_TURN_PHASE
    case 'thinking':
      if (state.status === 'thinking' && state.messageId === event.messageId) return state
      return { status: 'thinking', messageId: event.messageId }
    case 'streaming':
      if (
        state.status === 'streaming'
        && state.messageId === event.messageId
        && state.activeToolCallId === event.activeToolCallId
      ) {
        return state
      }
      return {
        status: 'streaming',
        messageId: event.messageId,
        ...(event.activeToolCallId ? { activeToolCallId: event.activeToolCallId } : {}),
      }
    case 'waiting':
      return event.reason === 'confirm' ? WAITING_CONFIRM_PHASE : WAITING_QUESTION_PHASE
    case 'retrying':
      if (
        state.status === 'retrying'
        && state.attempt === event.attempt
        && state.maxAttempts === event.maxAttempts
        && state.message === event.message
      ) {
        return state
      }
      return {
        status: 'retrying',
        attempt: event.attempt,
        ...(event.maxAttempts !== undefined ? { maxAttempts: event.maxAttempts } : {}),
        ...(event.message ? { message: event.message } : {}),
      }
    case 'failed':
      if (state.status === 'failed' && state.error === event.error) return state
      return { status: 'failed', error: event.error }
    case 'interrupted':
      return INTERRUPTED_TURN_PHASE
    case 'settled':
      return IDLE_TURN_PHASE
  }
}

export function sameTurnPhase(a: TurnPhase, b: TurnPhase): boolean {
  if (a === b) return true
  if (a.status !== b.status) return false
  switch (a.status) {
    case 'thinking':
      return b.status === 'thinking' && a.messageId === b.messageId
    case 'streaming':
      return (
        b.status === 'streaming'
        && a.messageId === b.messageId
        && a.activeToolCallId === b.activeToolCallId
      )
    case 'waiting':
      return b.status === 'waiting' && a.reason === b.reason
    case 'retrying':
      return (
        b.status === 'retrying'
        && a.attempt === b.attempt
        && a.maxAttempts === b.maxAttempts
        && a.message === b.message
      )
    case 'failed':
      return b.status === 'failed' && a.error === b.error
    default:
      return true
  }
}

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
  return msg.role === 'assistant' && msg.kind !== 'task_finish'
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

    return WORKING_TURN_PHASE
  }

  const lastAssistant = findLastTurnAssistant(messages)
  if (!lastAssistant) return IDLE_TURN_PHASE
  if (lastAssistant.aborted) return INTERRUPTED_TURN_PHASE
  if (lastAssistant.error) return { status: 'failed', error: lastAssistant.error }
  return IDLE_TURN_PHASE
}

export function isInterruptedErrorText(error?: string | null): boolean {
  if (!error) return false
  const lower = error.toLowerCase()
  return lower.includes('abort') || lower.includes('interrupt')
}
