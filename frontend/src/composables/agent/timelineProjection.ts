import type {
  AgentFileDiff,
  AgentFileDiffStatus,
  AgentImageAttachment,
  AgentMessage,
  AgentStatusNotice,
  AgentToolCall,
} from '@/types/agent'
import {
  deriveTurnPhase,
  IDLE_TURN_PHASE,
  viewTurnPhase,
  type TurnPhase,
  type TurnPhaseView,
} from './turnPhaseMachine'
import {
  extractToolFilePath,
  extractToolSubtitle,
  formatToolShortLabel,
  getToolMeta,
  isSearchTool,
  normalizeToolName,
} from './useToolRegistry'

export const TURN_DIFF_COLLAPSE_THRESHOLD = 5

export interface ContextGroupThoughtItem {
  readonly kind: 'thought'
  readonly refKey: string
  readonly messageId: string
  readonly text: string
  readonly durationMs?: number
}

export interface ContextGroupToolItem {
  readonly kind: 'tool'
  readonly refKey: string
  readonly messageId: string
  readonly toolCall: AgentToolCall
  readonly canonicalName: string
  readonly subtitle: string
  readonly filePath?: string
  readonly isFileEdit: boolean
  readonly isFileRead: boolean
}

export interface ContextGroupFinishItem {
  readonly kind: 'finish'
  readonly refKey: string
  readonly messageId: string
  readonly message: AgentMessage
  readonly toolCall: AgentToolCall
}

export type ContextGroupItem =
  | ContextGroupThoughtItem
  | ContextGroupToolItem
  | ContextGroupFinishItem

export type ContextGroupEntry =
  | {
      readonly kind: 'thought_run'
      readonly key: string
      readonly disclosureKey: string
      readonly text: string
      readonly durationMs?: number
    }
  | {
      readonly kind: 'read_batch'
      readonly key: string
      readonly paths: readonly string[]
      readonly items: readonly ContextGroupToolItem[]
    }
  | {
      readonly kind: 'tool'
      readonly key: string
      readonly item: ContextGroupToolItem
    }
  | {
      readonly kind: 'finish'
      readonly key: string
      readonly item: ContextGroupFinishItem
    }

export type ActivityPrimaryMode = 'edit' | 'run' | 'tool' | 'explore' | 'finish'

export interface ContextGroupSummary {
  readonly primaryMode: ActivityPrimaryMode
  readonly totalSteps: number
  readonly editedFiles: readonly string[]
  readonly commandCount: number
  readonly toolNames: readonly string[]
  readonly toolCount: number
  readonly readFiles: readonly string[]
  readonly readCount: number
  readonly searchCount: number
  readonly inspectCount: number
  readonly finishCount: number
  readonly failedCount: number
  readonly runningCount: number
  readonly allDone: boolean
}

export interface TurnDiffFileEntry {
  readonly path: string
  readonly status: AgentFileDiffStatus
  readonly additions: number
  readonly deletions: number
  readonly firstChangedLine?: number
  readonly patches: readonly AgentFileDiff[]
  readonly latestPatch: string
  readonly callIds: readonly string[]
}

export type TimelineRow =
  | {
      readonly kind: 'user'
      readonly key: string
      readonly turnId: string
      readonly message: AgentMessage
    }
  | {
      readonly kind: 'reasoning'
      readonly key: string
      readonly disclosureKey: string
      readonly turnId: string
      readonly messageId: string
      readonly text: string
      readonly heading?: string
      readonly streaming: boolean
      readonly defaultOpen: boolean
      readonly durationMs?: number
    }
  | {
      readonly kind: 'text'
      readonly key: string
      readonly turnId: string
      readonly messageId: string
      readonly message: AgentMessage
      readonly text: string
      readonly images?: readonly AgentImageAttachment[]
      readonly streaming: boolean
    }
  | {
      readonly kind: 'tool'
      readonly key: string
      readonly turnId: string
      readonly messageId: string
      readonly toolCall: AgentToolCall
      readonly canonicalName: string
      readonly subtitle: string
      readonly isFileEdit: boolean
      readonly isFileRead: boolean
      readonly filePath?: string
    }
  | {
      readonly kind: 'context_group'
      readonly key: string
      readonly turnId: string
      readonly items: readonly ContextGroupItem[]
      readonly entries: readonly ContextGroupEntry[]
      readonly summary: ContextGroupSummary
      readonly streaming: boolean
    }
  | {
      readonly kind: 'compaction'
      readonly key: string
      readonly disclosureKey: string
      readonly turnId: string
      readonly messageId: string
      readonly summary: string
      readonly tokensBefore?: number
    }
  | {
      readonly kind: 'task_finish'
      readonly key: string
      readonly turnId: string
      readonly message: AgentMessage
      readonly toolCall?: AgentToolCall
    }
  | {
      readonly kind: 'turn_diff_summary'
      readonly key: string
      readonly turnId: string
      readonly files: readonly TurnDiffFileEntry[]
      readonly totalFiles: number
      readonly totalAdditions: number
      readonly totalDeletions: number
      readonly hasOverflow: boolean
    }
  | {
      readonly kind: 'status_notice'
      readonly key: string
      readonly turnId: string
      readonly noticeKind: 'compacting' | 'retrying' | 'failed' | 'interrupted'
      readonly text?: string
      readonly attempt?: number
      readonly maxAttempts?: number
    }
  | {
      readonly kind: 'working_indicator'
      readonly key: string
      readonly turnId: string
    }
  | {
      readonly kind: 'turn_actions'
      readonly key: string
      readonly turnId: string
      readonly phase: TurnPhase
      readonly phaseView: TurnPhaseView
      readonly hideCopy: boolean
      readonly canRetry: boolean
      readonly copyText: string
      readonly userMessageId?: string
      readonly lastAssistantMessageId?: string
      readonly timestamp: number
    }

export interface TimelineTurn {
  readonly turnId: string
  readonly userMessage?: AgentMessage
  readonly messages: readonly AgentMessage[]
  readonly phase: TurnPhase
  readonly phaseView: TurnPhaseView
  readonly diffFiles: readonly TurnDiffFileEntry[]
}

export interface TimelineProjectionInput {
  readonly messages: readonly AgentMessage[]
  readonly running: boolean
  readonly statusNotice?: AgentStatusNotice | null
  readonly hasPendingConfirm?: boolean
  readonly hasPendingQuestion?: boolean
  readonly hasRunningBackgroundTasks?: boolean
  readonly pendingConfirmCallIds?: ReadonlySet<string>
  readonly activeAssistantMsgId?: string | null
  readonly previousRows?: readonly TimelineRow[]
}

export interface TimelineProjectionResult {
  readonly rows: readonly TimelineRow[]
  readonly turns: readonly TimelineTurn[]
  readonly activeTurnId: string | null
  readonly sessionPhase: TurnPhase
  readonly sessionPhaseView: TurnPhaseView
  readonly turnPhaseById: ReadonlyMap<string, TurnPhase>
  /** True when the active turn currently shows a live Thinking row at the bottom (collapses StatusLane). */
  readonly hasLiveThinking: boolean
}

type HeadingMatch = { index: number; value: string }

function cleanHeading(value: string): string {
  return value
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_~]+/g, '')
    .trim()
}

function lastHeading(
  markdown: string,
  pattern: RegExp,
  transform?: (value: string) => string,
): HeadingMatch | undefined {
  let best: HeadingMatch | undefined
  for (const match of markdown.matchAll(pattern)) {
    const raw = match[1] ?? match[2] ?? ''
    const value = cleanHeading(transform ? transform(raw) : raw)
    if (value && match.index !== undefined) {
      best = { index: match.index, value }
    }
  }
  return best
}

/** Extracts the latest markdown heading or standalone bold title from streaming CoT reasoning. */
export function extractReasoningHeading(text: string): string | undefined {
  if (!text) return undefined
  const markdown = text.replace(/\r\n?/g, '\n')
  const html = lastHeading(markdown, /<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi, v => v.replace(/<[^>]+>/g, ' '))
  const atx = lastHeading(markdown, /^\s{0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/gm)
  const setext = lastHeading(markdown, /^([^\n]+)\n(?:=+|-+)\s*$/gm)
  const strong = lastHeading(markdown, /^\s*(?:\*\*((?:(?!\*\*).)+)\*\*|__((?:(?!__).)+)__)\s*$/gm)

  let latest: HeadingMatch | undefined
  for (const candidate of [html, atx, strong]) {
    if (candidate && (!latest || candidate.index >= latest.index)) {
      latest = candidate
    }
  }
  return (latest ?? setext)?.value
}

function isTaskFinishMessage(msg: AgentMessage): boolean {
  if (msg.kind === 'task_finish') return true
  if (msg.role === 'assistant' && !msg.text && !msg.thinking && msg.tool_calls?.length === 1) {
    return Boolean(msg.tool_calls[0]?.is_async_finish)
  }
  return false
}

function isQuestionTool(canonicalName: string): boolean {
  return canonicalName === 'ask_user' || canonicalName === 'question'
}

function isExploreInspectTool(canonicalName: string, tc: AgentToolCall): boolean {
  if (canonicalName === 'read' || isSearchTool(canonicalName)) return true
  const meta = getToolMeta(tc.name, tc.args)
  return meta.readonly && !meta.isFileEdit && canonicalName !== 'bash'
}

function baseFileName(raw: string): string {
  const normalized = raw.trim().replace(/\\/g, '/')
  const parts = normalized.split('/').filter(Boolean)
  return parts[parts.length - 1] || normalized
}

function buildContextGroupEntries(items: readonly ContextGroupItem[]): ContextGroupEntry[] {
  const entries: ContextGroupEntry[] = []
  let readRun: ContextGroupToolItem[] = []
  let thoughtRun: ContextGroupThoughtItem[] = []

  const flushReads = () => {
    if (readRun.length === 0) return
    if (readRun.length === 1) {
      const only = readRun[0]!
      entries.push({ kind: 'tool', key: only.refKey, item: only })
    } else {
      const paths: string[] = []
      const seen = new Set<string>()
      for (const item of readRun) {
        const p = item.filePath || item.subtitle
        if (p && !seen.has(p)) {
          seen.add(p)
          paths.push(p)
        }
      }
      entries.push({
        kind: 'read_batch',
        key: `reads:${readRun[0]!.refKey}`,
        paths,
        items: readRun,
      })
    }
    readRun = []
  }

  const flushThoughts = () => {
    if (thoughtRun.length === 0) return
    const first = thoughtRun[0]!
    const mergedText = thoughtRun
      .map(t => t.text.trim())
      .filter(Boolean)
      .join('\n\n')
    let totalDuration = 0
    let hasAllDurations = true
    for (const t of thoughtRun) {
      if (typeof t.durationMs === 'number' && t.durationMs > 0) {
        totalDuration += t.durationMs
      } else {
        hasAllDurations = false
      }
    }
    if (mergedText) {
      entries.push({
        kind: 'thought_run',
        key: `thoughts:${first.refKey}`,
        disclosureKey: `thought:${first.messageId}`,
        text: mergedText,
        ...(hasAllDurations && totalDuration > 0 ? { durationMs: totalDuration } : {}),
      })
    }
    thoughtRun = []
  }

  for (const item of items) {
    if (item.kind === 'thought') {
      flushReads()
      thoughtRun.push(item)
      continue
    }
    flushThoughts()
    if (item.kind === 'tool' && item.canonicalName === 'read' && item.toolCall.status !== 'error') {
      readRun.push(item)
      continue
    }
    flushReads()
    if (item.kind === 'tool') {
      entries.push({ kind: 'tool', key: item.refKey, item })
    } else {
      entries.push({ kind: 'finish', key: item.refKey, item })
    }
  }
  flushThoughts()
  flushReads()
  return entries
}

/**
 * Port of OpenCode's `activityLabel` summarization:
 * Priority order is `edit > run > tool > explore`, and `thought` items never pollute tool group titles.
 */
function summarizeContextGroup(items: readonly ContextGroupItem[]): ContextGroupSummary {
  const editedFiles: string[] = []
  const editedSet = new Set<string>()
  const readFiles: string[] = []
  const readSet = new Set<string>()
  const toolNames: string[] = []
  const toolNameSet = new Set<string>()

  let totalSteps = 0
  let commandCount = 0
  let toolCount = 0
  let readCount = 0
  let searchCount = 0
  let inspectCount = 0
  let finishCount = 0
  let failedCount = 0
  let runningCount = 0

  for (const item of items) {
    if (item.kind === 'thought') continue

    totalSteps += 1

    if (item.kind === 'finish') {
      finishCount += 1
      if (item.toolCall.status === 'error') failedCount += 1
      continue
    }

    const tc = item.toolCall
    if (tc.status === 'running') runningCount += 1
    if (tc.status === 'error' || tc.status === 'denied') failedCount += 1

    if (item.isFileEdit) {
      const name = baseFileName(item.filePath || tc.file_diff?.path || item.subtitle || item.canonicalName)
      if (name && !editedSet.has(name)) {
        editedSet.add(name)
        editedFiles.push(name)
      }
    } else if (item.canonicalName === 'bash') {
      commandCount += 1
    } else if (item.canonicalName === 'read') {
      readCount += 1
      const path = item.filePath || item.subtitle
      if (path && !readSet.has(path)) {
        readSet.add(path)
        readFiles.push(path)
      }
    } else if (isSearchTool(item.canonicalName)) {
      searchCount += 1
    } else if (isExploreInspectTool(item.canonicalName, tc)) {
      inspectCount += 1
    } else {
      toolCount += 1
      const displayName = formatToolShortLabel(tc.name, tc.args, true, tc.label || item.canonicalName).trim()
      if (displayName && !toolNameSet.has(displayName)) {
        toolNameSet.add(displayName)
        toolNames.push(displayName)
      }
    }
  }

  let primaryMode: ActivityPrimaryMode = 'explore'
  if (editedFiles.length > 0) primaryMode = 'edit'
  else if (commandCount > 0) primaryMode = 'run'
  else if (toolCount > 0) primaryMode = 'tool'
  else if (readCount > 0 || searchCount > 0 || inspectCount > 0) primaryMode = 'explore'
  else primaryMode = 'finish'

  return {
    primaryMode,
    totalSteps,
    editedFiles,
    commandCount,
    toolNames,
    toolCount,
    readFiles,
    readCount,
    searchCount,
    inspectCount,
    finishCount,
    failedCount,
    runningCount,
    allDone: runningCount === 0,
  }
}

function normalizeDiffPath(raw: string): string {
  return raw.trim().replace(/\\/g, '/').replace(/^\.\//, '')
}

function mergeDiffStatus(
  prev: AgentFileDiffStatus,
  next: AgentFileDiffStatus,
): AgentFileDiffStatus {
  if (next === 'deleted') return 'deleted'
  if (prev === 'added' && next === 'modified') return 'added'
  if (prev === 'deleted' && next === 'added') return 'modified'
  return next
}

function aggregateTurnDiffs(messages: readonly AgentMessage[]): TurnDiffFileEntry[] {
  const byPath = new Map<
    string,
    {
      path: string
      status: AgentFileDiffStatus
      additions: number
      deletions: number
      firstChangedLine?: number
      patches: AgentFileDiff[]
      callIds: string[]
    }
  >()

  for (const msg of messages) {
    if (msg.role !== 'assistant' || isTaskFinishMessage(msg)) continue
    for (const tc of msg.tool_calls ?? []) {
      if (tc.status !== 'done' || !tc.file_diff) continue
      const meta = getToolMeta(tc.name, tc.args)
      if (!meta.isFileEdit && !tc.file_diff.patch) continue
      const diff = tc.file_diff
      const key = normalizeDiffPath(diff.path)
      if (!key) continue

      const existing = byPath.get(key)
      if (!existing) {
        byPath.set(key, {
          path: diff.path,
          status: diff.status,
          additions: Math.max(0, diff.additions),
          deletions: Math.max(0, diff.deletions),
          firstChangedLine: diff.first_changed_line,
          patches: [diff],
          callIds: [tc.call_id],
        })
      } else {
        existing.status = mergeDiffStatus(existing.status, diff.status)
        existing.additions += Math.max(0, diff.additions)
        existing.deletions += Math.max(0, diff.deletions)
        if (existing.firstChangedLine === undefined && diff.first_changed_line !== undefined) {
          existing.firstChangedLine = diff.first_changed_line
        }
        existing.patches.push(diff)
        existing.callIds.push(tc.call_id)
      }
    }
  }

  const out: TurnDiffFileEntry[] = []
  for (const entry of byPath.values()) {
    const latest = entry.patches[entry.patches.length - 1]
    out.push({
      path: entry.path,
      status: entry.status,
      additions: entry.additions,
      deletions: entry.deletions,
      ...(entry.firstChangedLine !== undefined ? { firstChangedLine: entry.firstChangedLine } : {}),
      patches: entry.patches,
      latestPatch: latest?.patch ?? '',
      callIds: entry.callIds,
    })
  }
  return out
}

type ContextGroupRow = Extract<TimelineRow, { kind: 'context_group' }>
type PriorContextGroup = { index: number; row: ContextGroupRow }

/**
 * Port of OpenCode's `stabilizeGroupKey`: preserves a ContextGroup's key when streaming
 * appends new steps or rolls a finished thought into the group, preventing fold-state flicker.
 */
export function stabilizeGroupKeys(
  previousRows: readonly TimelineRow[] | undefined,
  rows: TimelineRow[],
): TimelineRow[] {
  if (!previousRows?.length) return rows

  const priorByKey = new Map<string, TimelineRow>()
  const groupByPart = new Map<string, PriorContextGroup>()

  previousRows.forEach((row, index) => {
    priorByKey.set(row.key, row)
    if (row.kind === 'context_group') {
      for (const item of row.items) {
        groupByPart.set(item.refKey, { index, row })
      }
    }
  })

  const reserved = new Map<string, number>()
  rows.forEach((row, index) => {
    if (row.kind !== 'context_group') return
    if (priorByKey.has(row.key) && !reserved.has(row.key)) {
      reserved.set(row.key, index)
    }
  })

  const claimed = new Set<string>()

  return rows.map((row, rowIndex) => {
    if (row.kind !== 'context_group') return row

    let existing: PriorContextGroup | undefined
    for (const item of row.items) {
      const candidate = groupByPart.get(item.refKey)
      if (!candidate) continue
      const key = candidate.row.key
      if (claimed.has(key)) continue
      const owner = reserved.get(key)
      if (owner !== undefined && owner !== rowIndex) continue
      if (!existing || candidate.index < existing.index) {
        existing = candidate
      }
    }

    if (!existing) return row
    claimed.add(existing.row.key)
    if (row.key === existing.row.key) return row
    return { ...row, key: existing.row.key }
  })
}

interface RawTurnBucket {
  turnId: string
  userMessage?: AgentMessage
  messages: AgentMessage[]
}

function segmentIntoTurns(messages: readonly AgentMessage[]): RawTurnBucket[] {
  const buckets: RawTurnBucket[] = []
  let current: RawTurnBucket | null = null

  for (const msg of messages) {
    if (msg.role === 'user') {
      current = {
        turnId: msg.id,
        userMessage: msg,
        messages: [msg],
      }
      buckets.push(current)
    } else {
      if (!current) {
        current = {
          turnId: msg.id,
          messages: [],
        }
        buckets.push(current)
      }
      current.messages.push(msg)
    }
  }

  return buckets
}

/**
 * Guarantees async task_finish notices never split or sit behind an active streaming bubble.
 */
function orderTurnMessages(
  messages: readonly AgentMessage[],
  activeAssistantMsgId?: string | null,
): AgentMessage[] {
  const nonUser = messages.filter(m => m.role !== 'user')
  let streamingIdx = -1
  for (let i = nonUser.length - 1; i >= 0; i -= 1) {
    const m = nonUser[i]!
    if (m.role === 'assistant' && !isTaskFinishMessage(m)) {
      if (m.streaming || (activeAssistantMsgId && m.id === activeAssistantMsgId)) {
        streamingIdx = i
        break
      }
    }
  }

  if (streamingIdx < 0 || streamingIdx === nonUser.length - 1) {
    return nonUser
  }

  const trailingFinishes: AgentMessage[] = []
  const trailingOther: AgentMessage[] = []
  for (let i = streamingIdx + 1; i < nonUser.length; i += 1) {
    const m = nonUser[i]!
    if (isTaskFinishMessage(m)) trailingFinishes.push(m)
    else trailingOther.push(m)
  }

  if (trailingFinishes.length === 0) return nonUser

  return [
    ...nonUser.slice(0, streamingIdx),
    ...trailingFinishes,
    nonUser[streamingIdx]!,
    ...trailingOther,
  ]
}

export function projectTimeline(input: TimelineProjectionInput): TimelineProjectionResult {
  const buckets = segmentIntoTurns(input.messages)
  const rows: TimelineRow[] = []
  const turns: TimelineTurn[] = []
  const turnPhaseById = new Map<string, TurnPhase>()

  const lastTurnIndex = buckets.length - 1
  let sessionPhase: TurnPhase = IDLE_TURN_PHASE
  let activeTurnId: string | null = null
  let hasLiveThinking = false

  buckets.forEach((bucket, bucketIndex) => {
    const isLastTurn = bucketIndex === lastTurnIndex
    const turnRunning = isLastTurn && input.running

    const phase = deriveTurnPhase({
      running: turnRunning,
      messages: bucket.messages,
      statusNotice: isLastTurn ? input.statusNotice : null,
      hasPendingConfirm: isLastTurn ? Boolean(input.hasPendingConfirm) : false,
      hasPendingQuestion: isLastTurn ? Boolean(input.hasPendingQuestion) : false,
      hasRunningBackgroundTasks: isLastTurn ? Boolean(input.hasRunningBackgroundTasks) : false,
      activeAssistantMsgId: isLastTurn ? input.activeAssistantMsgId : null,
    })
    const phaseView = viewTurnPhase(phase)

    turnPhaseById.set(bucket.turnId, phase)
    if (isLastTurn) {
      sessionPhase = phase
      activeTurnId = bucket.turnId
    }

    if (bucket.userMessage) {
      rows.push({
        kind: 'user',
        key: `user:${bucket.userMessage.id}`,
        turnId: bucket.turnId,
        message: bucket.userMessage,
      })
    }

    const ordered = orderTurnMessages(
      bucket.messages,
      isLastTurn ? input.activeAssistantMsgId : null,
    )

    let activityBuffer: ContextGroupItem[] = []
    const assistantTexts: string[] = []
    let lastAssistantMessage: AgentMessage | undefined

    const flushActivityBuffer = () => {
      if (activityBuffer.length === 0) return
      const items = activityBuffer
      activityBuffer = []

      // OpenCode `thoughtsOnly()`: pure consecutive thoughts render directly as one ThoughtRow, not a ContextGroup.
      if (items.every((item): item is ContextGroupThoughtItem => item.kind === 'thought')) {
        const first = items[0]!
        const mergedText = items.map(t => t.text.trim()).filter(Boolean).join('\n\n')
        if (!mergedText) return
        let totalDuration = 0
        let hasAllDurations = true
        for (const t of items) {
          if (typeof t.durationMs === 'number' && t.durationMs > 0) totalDuration += t.durationMs
          else hasAllDurations = false
        }
        rows.push({
          kind: 'reasoning',
          key: `reasoning:${first.messageId}`,
          disclosureKey: `thought:${first.messageId}`,
          turnId: bucket.turnId,
          messageId: first.messageId,
          text: mergedText,
          heading: extractReasoningHeading(mergedText),
          streaming: false,
          defaultOpen: false,
          ...(hasAllDurations && totalDuration > 0 ? { durationMs: totalDuration } : {}),
        })
        return
      }

      // Single standalone tool with no thoughts/siblings renders directly as one compact frameless row.
      if (items.length === 1 && items[0]!.kind === 'tool') {
        const only = items[0]!
        rows.push({
          kind: 'tool',
          key: `tool:${only.refKey}`,
          turnId: bucket.turnId,
          messageId: only.messageId,
          toolCall: only.toolCall,
          canonicalName: only.canonicalName,
          subtitle: only.subtitle,
          isFileEdit: only.isFileEdit,
          isFileRead: only.isFileRead,
          filePath: only.filePath,
        })
        return
      }

      if (items.length === 1 && items[0]!.kind === 'finish') {
        const only = items[0]!
        rows.push({
          kind: 'task_finish',
          key: `finish:${only.messageId}`,
          turnId: bucket.turnId,
          message: only.message,
          toolCall: only.toolCall,
        })
        return
      }

      const first = items[0]!
      const entries = buildContextGroupEntries(items)
      const summary = summarizeContextGroup(items)
      rows.push({
        kind: 'context_group',
        key: `context:${first.refKey}`,
        turnId: bucket.turnId,
        items,
        entries,
        summary,
        streaming: summary.runningCount > 0,
      })
    }

    type TurnStreamItem =
      | ContextGroupItem
      | {
          readonly kind: 'text'
          readonly message: AgentMessage
          readonly text: string
          readonly images?: readonly AgentImageAttachment[]
          readonly streaming: boolean
        }
      | {
          readonly kind: 'standalone_tool'
          readonly refKey: string
          readonly messageId: string
          readonly toolCall: AgentToolCall
          readonly canonicalName: string
          readonly subtitle: string
          readonly filePath?: string
          readonly isFileEdit: boolean
          readonly isFileRead: boolean
        }
      | {
          readonly kind: 'standalone_finish'
          readonly messageId: string
          readonly message: AgentMessage
          readonly toolCall?: AgentToolCall
        }
      | {
          readonly kind: 'compaction'
          readonly messageId: string
          readonly summary: string
          readonly tokensBefore?: number
        }

    const streamItems: TurnStreamItem[] = []

    for (let msgIdx = 0; msgIdx < ordered.length; msgIdx += 1) {
      const msg = ordered[msgIdx]!

      if (msg.kind === 'compaction') {
        streamItems.push({
          kind: 'compaction',
          messageId: msg.id,
          summary: msg.text || '',
          ...(typeof msg.tokens_before === 'number' && msg.tokens_before > 0
            ? { tokensBefore: msg.tokens_before }
            : {}),
        })
        continue
      }

      if (isTaskFinishMessage(msg)) {
        const finishTool = msg.tool_calls?.[0]
        if (finishTool && finishTool.status !== 'error') {
          streamItems.push({
            kind: 'finish',
            refKey: `finish:${msg.id}`,
            messageId: msg.id,
            message: msg,
            toolCall: finishTool,
          })
        } else {
          streamItems.push({
            kind: 'standalone_finish',
            messageId: msg.id,
            message: msg,
            toolCall: finishTool,
          })
        }
        continue
      }

      if (msg.role === 'assistant') {
        lastAssistantMessage = msg
      }

      // 1. CoT Reasoning
      const rawThinking = msg.thinking ?? ''
      const hasVisibleThinking = rawThinking.trim().length > 0
      const hasStreamingThinking = Boolean(
        turnRunning && msg.streaming && msg.thinking_streaming === true && rawThinking.length > 0,
      )
      const durationMs =
        typeof msg.thinking_duration_ms === 'number' && Number.isFinite(msg.thinking_duration_ms) && msg.thinking_duration_ms > 0
          ? msg.thinking_duration_ms
          : typeof msg.thinking_started_at === 'number'
            && typeof msg.thinking_completed_at === 'number'
            && msg.thinking_completed_at >= msg.thinking_started_at
            ? msg.thinking_completed_at - msg.thinking_started_at
            : undefined

      if (hasVisibleThinking || hasStreamingThinking) {
        streamItems.push({
          kind: 'thought',
          refKey: `thought:${msg.id}`,
          messageId: msg.id,
          text: rawThinking,
          ...(durationMs !== undefined ? { durationMs } : {}),
        })
      }

      // 2. Assistant / system prose text & images (splits activity segments cleanly)
      const hasText = msg.text.trim().length > 0
      const hasImages = Boolean(msg.images && msg.images.length > 0)
      if (hasText || hasImages) {
        if (hasText && msg.role === 'assistant') {
          assistantTexts.push(msg.text.trim())
        }
        streamItems.push({
          kind: 'text',
          message: msg,
          text: msg.text,
          images: hasImages ? msg.images : undefined,
          streaming: Boolean(turnRunning && msg.streaming),
        })
      }

      // 3. Tool calls
      for (const tc of msg.tool_calls ?? []) {
        const refKey = `${msg.id}:${tc.call_id}`
        const canonicalName = normalizeToolName(tc.name)
        const subtitle = extractToolSubtitle(tc)
        const filePath = extractToolFilePath(tc)
        const meta = getToolMeta(tc.name, tc.args)

        // OpenCode rule: question tool stays hidden while running (shown in QuestionDock), standalone once answered.
        if (isQuestionTool(canonicalName)) {
          if (tc.status === 'running') continue
          streamItems.push({
            kind: 'standalone_tool',
            refKey,
            messageId: msg.id,
            toolCall: tc,
            canonicalName,
            subtitle,
            isFileEdit: meta.isFileEdit,
            isFileRead: meta.isFileRead,
            filePath,
          })
          continue
        }

        // OpenCode compact mode: all intermediate foreground tools fold into the single activity ContextGroup.
        streamItems.push({
          kind: 'tool',
          refKey,
          messageId: msg.id,
          toolCall: tc,
          canonicalName,
          subtitle,
          filePath,
          isFileEdit: meta.isFileEdit,
          isFileRead: meta.isFileRead,
        })
      }
    }

    // Port of OpenCode `trailingThoughts`: while the turn is live (not retrying/waiting/settled),
    // any contiguous run of thoughts at the very end of the turn lifts out to the bottom in place
    // of StatusLane until a tool call, text, or turn end settles them back into their group.
    const liveThinkingEligible =
      turnRunning
      && phase.status !== 'retrying'
      && phase.status !== 'waiting'
      && phase.status !== 'failed'
      && phase.status !== 'interrupted'

    let liveTailThoughts: ContextGroupThoughtItem[] = []
    let prefixItems: TurnStreamItem[] = streamItems
    if (liveThinkingEligible && streamItems.length > 0) {
      let lastNonThought = streamItems.length - 1
      while (lastNonThought >= 0 && streamItems[lastNonThought]!.kind === 'thought') {
        lastNonThought -= 1
      }
      if (lastNonThought < streamItems.length - 1) {
        liveTailThoughts = streamItems.slice(lastNonThought + 1) as ContextGroupThoughtItem[]
        prefixItems = streamItems.slice(0, lastNonThought + 1)
      }
    }

    // 位于回合末尾的压缩分割线（如手动压缩或下一轮开始前的自动压缩）应落在本轮
    // diff 汇总与复制/时间戳操作栏之后，避免把上一轮回复与其底栏隔断。
    type CompactionStreamItem = Extract<TurnStreamItem, { kind: 'compaction' }>
    let trailingCompactions: CompactionStreamItem[] = []
    if (liveTailThoughts.length === 0 && prefixItems.length > 0) {
      let lastNonCompaction = prefixItems.length - 1
      while (lastNonCompaction >= 0 && prefixItems[lastNonCompaction]!.kind === 'compaction') {
        lastNonCompaction -= 1
      }
      if (lastNonCompaction < prefixItems.length - 1) {
        trailingCompactions = prefixItems.slice(lastNonCompaction + 1) as CompactionStreamItem[]
        prefixItems = prefixItems.slice(0, lastNonCompaction + 1)
      }
    }

    for (const item of prefixItems) {
      if (item.kind === 'thought' || item.kind === 'tool' || item.kind === 'finish') {
        activityBuffer.push(item)
        continue
      }
      flushActivityBuffer()
      if (item.kind === 'text') {
        rows.push({
          kind: 'text',
          key: `text:${item.message.id}`,
          turnId: bucket.turnId,
          messageId: item.message.id,
          message: item.message,
          text: item.text,
          images: item.images,
          streaming: item.streaming,
        })
      } else if (item.kind === 'standalone_tool') {
        rows.push({
          kind: 'tool',
          key: `tool:${item.refKey}`,
          turnId: bucket.turnId,
          messageId: item.messageId,
          toolCall: item.toolCall,
          canonicalName: item.canonicalName,
          subtitle: item.subtitle,
          isFileEdit: item.isFileEdit,
          isFileRead: item.isFileRead,
          filePath: item.filePath,
        })
      } else if (item.kind === 'compaction') {
        rows.push({
          kind: 'compaction',
          key: `compaction:${item.messageId}`,
          disclosureKey: `compaction:${item.messageId}`,
          turnId: bucket.turnId,
          messageId: item.messageId,
          summary: item.summary,
          ...(item.tokensBefore !== undefined ? { tokensBefore: item.tokensBefore } : {}),
        })
      } else {
        rows.push({
          kind: 'task_finish',
          key: `finish:${item.messageId}`,
          turnId: bucket.turnId,
          message: item.message,
          toolCall: item.toolCall,
        })
      }
    }

    flushActivityBuffer()

    if (liveTailThoughts.length > 0) {
      const first = liveTailThoughts[0]!
      const mergedText = liveTailThoughts
        .map(t => t.text.trim())
        .filter(Boolean)
        .join('\n\n')
      const displayText = mergedText || first.text
      rows.push({
        kind: 'reasoning',
        key: `reasoning:${first.messageId}`,
        disclosureKey: `thought:${first.messageId}`,
        turnId: bucket.turnId,
        messageId: first.messageId,
        text: displayText,
        heading: extractReasoningHeading(displayText),
        streaming: true,
        defaultOpen: false,
      })
      if (isLastTurn) {
        hasLiveThinking = true
      }
    }

    // 4. Turn-level aggregated file diffs — matches OpenCode `idle` emission: only shown once the turn settles,
    // never sitting beneath a live Thinking row or active working steps mid-loop.
    const diffFiles = aggregateTurnDiffs(ordered)
    if (phaseView.settled && diffFiles.length > 0) {
      let totalAdditions = 0
      let totalDeletions = 0
      for (const f of diffFiles) {
        totalAdditions += f.additions
        totalDeletions += f.deletions
      }
      rows.push({
        kind: 'turn_diff_summary',
        key: `turn-diff:${bucket.turnId}`,
        turnId: bucket.turnId,
        files: diffFiles,
        totalFiles: diffFiles.length,
        totalAdditions,
        totalDeletions,
        hasOverflow: diffFiles.length > TURN_DIFF_COLLAPSE_THRESHOLD,
      })
    }

    // 5. Status notices (compacting / retrying / failed / interrupted)
    if (isLastTurn && input.statusNotice?.kind === 'compacting') {
      rows.push({
        kind: 'status_notice',
        key: `notice:${bucket.turnId}:compacting`,
        turnId: bucket.turnId,
        noticeKind: 'compacting',
        text: input.statusNotice.text,
      })
    }

    if (phase.status === 'retrying') {
      rows.push({
        kind: 'status_notice',
        key: `notice:${bucket.turnId}:retrying`,
        turnId: bucket.turnId,
        noticeKind: 'retrying',
        text: phase.message,
        attempt: phase.attempt,
        maxAttempts: phase.maxAttempts,
      })
    } else if (phase.status === 'failed') {
      rows.push({
        kind: 'status_notice',
        key: `notice:${bucket.turnId}:failed`,
        turnId: bucket.turnId,
        noticeKind: 'failed',
        text: phase.error,
      })
    } else if (phase.status === 'interrupted') {
      rows.push({
        kind: 'status_notice',
        key: `notice:${bucket.turnId}:interrupted`,
        turnId: bucket.turnId,
        noticeKind: 'interrupted',
      })
    }

    // 6. Three-dot working indicator (strictly mutually exclusive with CoT/streaming/tools/waiting/retrying)
    if (isLastTurn && phaseView.showWorking) {
      rows.push({
        kind: 'working_indicator',
        key: `working:${bucket.turnId}`,
        turnId: bucket.turnId,
      })
    }

    // 7. Turn footer actions (single gate: hideCopy === true whenever phase !== 'idle')
    if (lastAssistantMessage || phaseView.canRetry) {
      rows.push({
        kind: 'turn_actions',
        key: `actions:${bucket.turnId}`,
        turnId: bucket.turnId,
        phase,
        phaseView,
        hideCopy: phaseView.hideCopy,
        canRetry: phaseView.canRetry,
        copyText: assistantTexts.join('\n\n'),
        userMessageId: bucket.userMessage?.id,
        lastAssistantMessageId: lastAssistantMessage?.id,
        timestamp: lastAssistantMessage?.timestamp ?? bucket.userMessage?.timestamp ?? 0,
      })
    }

    // 8. Turn-boundary compaction dividers sit cleanly between this turn's footer and the next turn
    for (const item of trailingCompactions) {
      rows.push({
        kind: 'compaction',
        key: `compaction:${item.messageId}`,
        disclosureKey: `compaction:${item.messageId}`,
        turnId: bucket.turnId,
        messageId: item.messageId,
        summary: item.summary,
        ...(item.tokensBefore !== undefined ? { tokensBefore: item.tokensBefore } : {}),
      })
    }

    turns.push({
      turnId: bucket.turnId,
      userMessage: bucket.userMessage,
      messages: bucket.messages,
      phase,
      phaseView,
      diffFiles,
    })
  })

  if (buckets.length === 0 && input.running) {
    sessionPhase = deriveTurnPhase({
      running: true,
      messages: [],
      statusNotice: input.statusNotice,
      hasPendingConfirm: input.hasPendingConfirm,
      hasPendingQuestion: input.hasPendingQuestion,
    })
    const view = viewTurnPhase(sessionPhase)
    if (view.showWorking) {
      rows.push({
        kind: 'working_indicator',
        key: 'working:__pending__',
        turnId: '__pending__',
      })
    }
  }

  const stabilized = stabilizeGroupKeys(input.previousRows, rows)

  return {
    rows: stabilized,
    turns,
    activeTurnId,
    sessionPhase,
    sessionPhaseView: viewTurnPhase(sessionPhase),
    turnPhaseById,
    hasLiveThinking,
  }
}
