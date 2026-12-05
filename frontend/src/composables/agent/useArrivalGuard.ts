import { onScopeDispose, watch, type Ref } from 'vue'
import type { AgentSendKey } from '@/types/agent'

/** Keys typed closer together than this are still from the user's chat draft; an arriving dock drops them. */
export const TYPING_PAUSE_MS = 800

/** Stop takes Send's exact button slot; ignore mouse Stop clicks within 400ms of Send to prevent accidental double-click aborts. */
export const STOP_AFTER_SEND_MS = 400

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'])

let lastKeyAt = Number.NEGATIVE_INFINITY
let globalKeyTrackerInstalled = false

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
}

export function ensureGlobalKeyTracker(): void {
  if (globalKeyTrackerInstalled || typeof document === 'undefined') return
  globalKeyTrackerInstalled = true
  document.addEventListener(
    'keydown',
    () => {
      lastKeyAt = nowMs()
    },
    { capture: true, passive: true },
  )
}

export function getLastKeyAt(): number {
  ensureGlobalKeyTracker()
  return lastKeyAt
}

export function recordKeyActivity(timestamp = nowMs()): void {
  lastKeyAt = timestamp
}

/**
 * Safari fires `keyCode === 229` on Enter confirming an IME candidate after `isComposing` flips false.
 * Always check both flags across every chat/question input.
 */
export function isImeEvent(
  event: Pick<KeyboardEvent, 'isComposing' | 'keyCode'>,
): boolean {
  return Boolean(event.isComposing) || event.keyCode === 229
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
  ensureGlobalKeyTracker()
  const pauseMs = opts?.pauseMs ?? TYPING_PAUSE_MS
  let typed = lastKeyAt
  let guarding = nowMs() - typed < pauseMs
  if (!guarding) return () => {}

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

  return () => {
    el.removeEventListener('pointerdown', onPointerDown, { capture: true })
    el.removeEventListener('keydown', onKeyDown, { capture: true })
  }
}

export function useArrivalGuard(
  targetRef: Ref<HTMLElement | null | undefined>,
  opts?: { pauseMs?: number },
) {
  ensureGlobalKeyTracker()
  let activeCleanup: (() => void) | null = null

  const clear = () => {
    activeCleanup?.()
    activeCleanup = null
  }

  const arm = (el?: HTMLElement | null) => {
    clear()
    const node = el ?? targetRef.value
    if (node) {
      activeCleanup = guardArrival(node, opts)
    }
  }

  watch(
    targetRef,
    (el) => {
      arm(el)
    },
    { immediate: true },
  )

  onScopeDispose(clear)

  return {
    arm,
    clear,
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

/**
 * Measures the text before the caret in an offscreen cloned textarea so soft-wrapped lines count too.
 */
export function caretOnFirstLine(field: HTMLTextAreaElement): boolean {
  if (typeof document === 'undefined') return field.selectionStart === 0
  const probe = field.cloneNode(false) as HTMLTextAreaElement
  probe.removeAttribute('id')
  probe.removeAttribute('name')
  probe.setAttribute('aria-hidden', 'true')
  probe.tabIndex = -1
  Object.assign(probe.style, {
    position: 'absolute',
    visibility: 'hidden',
    pointerEvents: 'none',
    height: 'auto',
    minHeight: '0px',
    maxHeight: 'none',
    overflow: 'hidden',
    width: `${field.offsetWidth}px`,
  })
  const parent = field.parentElement ?? document.body
  parent.appendChild(probe)
  try {
    probe.value = field.value.slice(0, field.selectionStart ?? 0)
    const before = probe.scrollHeight
    probe.value = ''
    const single = probe.scrollHeight
    return before <= single
  } finally {
    probe.remove()
  }
}

export interface ClipboardLike {
  readonly types: ArrayLike<string>
  readonly items: ArrayLike<Pick<DataTransferItem, 'kind'>>
}

/**
 * Word/Excel/Office apps attach both `text/rtf` and a rendered screenshot image beside `text/plain`;
 * those should paste as plain text rather than an unwanted image attachment.
 * Browsers' "Copy image" includes `text/plain` + `text/html` + file item, never `text/rtf`.
 */
export function shouldHandlePasteAsAttachment(
  clipboard: ClipboardLike | null | undefined,
  readClipboardImage = false,
): boolean {
  const types = Array.from(clipboard?.types ?? [])

  if (types.includes('text/plain') && types.includes('text/rtf')) {
    return false
  }

  if (Array.from(clipboard?.items ?? []).some(item => item.kind === 'file')) {
    return true
  }

  if (types.some(type => type.startsWith('text/'))) {
    return false
  }

  return readClipboardImage
}

// Install global key activity tracker eagerly on browser load so the very first arriving dock is guarded.
ensureGlobalKeyTracker()
