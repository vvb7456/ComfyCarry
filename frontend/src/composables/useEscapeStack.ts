import { getCurrentScope, onScopeDispose, toValue, watch, type MaybeRefOrGetter } from 'vue'

export type EscapePriority =
  | 'tour'
  | 'blocking'
  | 'popover'
  | 'lightbox'
  | 'modal'
  | 'drawer'
  | 'panel'
  | 'session-drawer'
  | 'takeover'

const PRIORITY_WEIGHT: Record<EscapePriority, number> = {
  tour: 900,
  blocking: 850,
  popover: 700,
  lightbox: 600,
  modal: 500,
  drawer: 400,
  'session-drawer': 350,
  panel: 300,
  takeover: 100,
}

export interface EscapeStackEntryOptions {
  priority: EscapePriority
  /** Return `false` to decline consumption and let lower layers handle Escape. */
  onEscape: (event: KeyboardEvent) => boolean | void
  /**
   * DOM container(s) owned by this overlay (e.g. modal overlay, or popover trigger + panel).
   * Resolves the `[data-owns-escape]` contract:
   * - Descendant `[data-owns-escape]` inside this layer -> yield to that inner control.
   * - `[data-owns-escape]` on this layer's own element or outside this layer -> handle here.
   * - Omitted -> yield to any `[data-owns-escape]` ancestor of the focused/target element.
   */
  elements?: () => Array<Element | null | undefined>
}

export interface UseEscapeLayerOptions extends EscapeStackEntryOptions {
  enabled: MaybeRefOrGetter<boolean>
}

interface EscapeEntry extends EscapeStackEntryOptions {
  id: number
  order: number
}

const entries: EscapeEntry[] = []
let nextId = 0
let nextOrder = 0
let listening = false

export function isEscapeImeEvent(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229
}

export function getEscapeStackSize(): number {
  return entries.length
}

function shouldYieldToEscapeOwner(entry: EscapeEntry, owner: Element): boolean {
  if (!entry.elements) return true
  const ownEls = entry.elements().filter((el): el is Element => el != null)
  if (ownEls.length === 0) return true
  if (ownEls.some((el) => el === owner)) return false
  if (ownEls.some((el) => el.contains(owner))) return true
  return false
}

function onWindowKeyDown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.defaultPrevented) return
  if (isEscapeImeEvent(event)) return
  if (entries.length === 0) return

  const targetEl = event.target instanceof Element ? event.target : null
  const activeEl = document.activeElement instanceof Element ? document.activeElement : null
  const owner = targetEl?.closest('[data-owns-escape]') ?? activeEl?.closest('[data-owns-escape]') ?? null

  const ordered = [...entries].sort(
    (a, b) => PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority] || b.order - a.order,
  )

  const top = ordered[0]
  if (!top) return
  if (owner && shouldYieldToEscapeOwner(top, owner)) return

  if (event.repeat) {
    event.preventDefault()
    event.stopPropagation()
    return
  }

  for (const entry of ordered) {
    if (owner && shouldYieldToEscapeOwner(entry, owner)) return
    let handled = true
    try {
      const result = entry.onEscape(event)
      if (result === false) handled = false
    } catch (cause) {
      console.error('[useEscapeStack]', cause)
    }
    if (handled) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
  }
}

function syncListener(): void {
  if (typeof window === 'undefined') return
  if (entries.length > 0 && !listening) {
    window.addEventListener('keydown', onWindowKeyDown, true)
    listening = true
  } else if (entries.length === 0 && listening) {
    window.removeEventListener('keydown', onWindowKeyDown, true)
    listening = false
  }
}

export function pushEscapeLayer(options: EscapeStackEntryOptions): () => void {
  const id = ++nextId
  entries.push({
    id,
    order: ++nextOrder,
    priority: options.priority,
    onEscape: options.onEscape,
    elements: options.elements,
  })
  syncListener()

  let released = false
  return () => {
    if (released) return
    released = true
    const idx = entries.findIndex((item) => item.id === id)
    if (idx >= 0) entries.splice(idx, 1)
    syncListener()
  }
}

export function useEscapeLayer(options: UseEscapeLayerOptions): () => void {
  let release: (() => void) | null = null

  const unregister = () => {
    if (!release) return
    release()
    release = null
  }

  const stopWatch = watch(
    () => toValue(options.enabled),
    (active) => {
      if (active) {
        if (!release) {
          release = pushEscapeLayer({
            priority: options.priority,
            onEscape: options.onEscape,
            elements: options.elements,
          })
        }
      } else {
        unregister()
      }
    },
    // Sync flush preserves exact activation order for LIFO tie-breaking within the same tick.
    { immediate: true, flush: 'sync' },
  )

  const dispose = () => {
    stopWatch()
    unregister()
  }

  if (getCurrentScope()) {
    onScopeDispose(dispose)
  }

  return dispose
}
