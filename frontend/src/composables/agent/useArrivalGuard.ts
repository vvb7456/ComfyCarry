import { getCurrentScope, onScopeDispose, watch, type Ref } from 'vue'
import type { AgentSendKey } from '@/types/agent'
import { isImeEvent } from '@/utils/agentInput'

/** Keys typed closer together than this are still from the user's chat draft; an arriving dock drops them. */
export const TYPING_PAUSE_MS = 800

/** Stop takes Send's exact button slot; ignore mouse Stop clicks within 400ms of Send to prevent accidental double-click aborts. */
export const STOP_AFTER_SEND_MS = 400

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'])

let lastKeyAt = Number.NEGATIVE_INFINITY
let globalKeyTrackerRefCount = 0

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
}

function handleGlobalKeyDown(): void {
  lastKeyAt = nowMs()
}

/**
 * Ref-counted global `document` keydown (capture) tracker: mounts on first active consumer,
 * removes listener cleanly once all consumers release.
 */
export function acquireGlobalKeyTracker(): () => void {
  if (typeof document === 'undefined') return () => {}
  if (globalKeyTrackerRefCount === 0) {
    document.addEventListener('keydown', handleGlobalKeyDown, { capture: true, passive: true })
  }
  globalKeyTrackerRefCount += 1

  let released = false
  return () => {
    if (released) return
    released = true
    globalKeyTrackerRefCount = Math.max(0, globalKeyTrackerRefCount - 1)
    if (globalKeyTrackerRefCount === 0) {
      document.removeEventListener('keydown', handleGlobalKeyDown, { capture: true })
    }
  }
}

export function useGlobalKeyTracker(): () => void {
  const release = acquireGlobalKeyTracker()
  if (getCurrentScope()) {
    onScopeDispose(release)
  }
  return release
}

export function getLastKeyAt(): number {
  return lastKeyAt
}

export function recordKeyActivity(timestamp = nowMs()): void {
  lastKeyAt = timestamp
}

export type QuestionEnterResult = 'submit' | 'select' | undefined

/**
 * Port of OpenCode `questionEnter`: distinguishes submitting a question vs selecting an option/newline.
 */
export function questionEnterAction(
  event: Pick<
    KeyboardEvent,
    'key' | 'keyCode' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'isComposing'
  >,
  submitKey: AgentSendKey | 'mod+enter',
): QuestionEnterResult {
  if (event.key !== 'Enter' || isImeEvent(event) || event.altKey) return undefined
  if (event.metaKey || event.ctrlKey) return 'submit'
  if (submitKey === 'ctrl_enter' || submitKey === 'mod+enter') return 'select'
  return event.shiftKey ? 'select' : 'submit'
}

/**
 * Protects a newly mounted confirm/question dock against accidental keystrokes carried over
 * while the user was actively typing in the composer. Disarms immediately on pointerdown or
 * once a pause >= `pauseMs` elapses between keystrokes.
 */
export function guardArrival(
  el: HTMLElement,
  opts?: { pauseMs?: number },
): () => void {
  const pauseMs = opts?.pauseMs ?? TYPING_PAUSE_MS
  let typed = lastKeyAt
  let guarding = nowMs() - typed < pauseMs
  if (!guarding) return () => {}

  const releaseTracker = acquireGlobalKeyTracker()

  const onPointerDown = () => {
    guarding = false
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (!guarding || MODIFIER_KEYS.has(event.key)) return
    // Allow standard non-Enter shortcuts, but still guard Ctrl/Cmd+Enter which sends a chat draft.
    if ((event.ctrlKey || event.metaKey) && event.key !== 'Enter') return

    const now = nowMs()
    guarding = now - typed < pauseMs
    typed = now
    if (!guarding) return

    event.preventDefault()
    event.stopPropagation()
  }

  el.addEventListener('pointerdown', onPointerDown, { capture: true })
  el.addEventListener('keydown', onKeyDown, { capture: true })

  let cleaned = false
  return () => {
    if (cleaned) return
    cleaned = true
    el.removeEventListener('pointerdown', onPointerDown, { capture: true })
    el.removeEventListener('keydown', onKeyDown, { capture: true })
    releaseTracker()
  }
}

export function useArrivalGuard(
  targetRef: Ref<HTMLElement | null | undefined>,
  opts?: { pauseMs?: number },
) {
  const releaseTracker = acquireGlobalKeyTracker()
  let activeCleanup: (() => void) | null = null
  let disposed = false

  const clear = () => {
    activeCleanup?.()
    activeCleanup = null
  }

  const arm = (el?: HTMLElement | null) => {
    if (disposed) return
    clear()
    const node = el ?? targetRef.value
    if (node) {
      activeCleanup = guardArrival(node, opts)
    }
  }

  const stopWatch = watch(
    targetRef,
    (el) => {
      arm(el)
    },
    { immediate: true },
  )

  const dispose = () => {
    if (disposed) return
    disposed = true
    stopWatch()
    clear()
    releaseTracker()
  }

  if (getCurrentScope()) {
    onScopeDispose(dispose)
  }

  return {
    arm,
    clear,
    dispose,
  }
}

export function createStopAfterSendGuard(delayMs = STOP_AFTER_SEND_MS) {
  let sentAt = Number.NEGATIVE_INFINITY
  return {
    markSent(timeStamp?: number) {
      sentAt = typeof timeStamp === 'number' && Number.isFinite(timeStamp) ? timeStamp : nowMs()
    },
    canStop(timeStamp?: number): boolean {
      const now = typeof timeStamp === 'number' && Number.isFinite(timeStamp) ? timeStamp : nowMs()
      return now - sentAt >= delayMs
    },
    reset() {
      sentAt = Number.NEGATIVE_INFINITY
    },
  }
}

export function useStopAfterSendGuard(delayMs = STOP_AFTER_SEND_MS) {
  return createStopAfterSendGuard(delayMs)
}
