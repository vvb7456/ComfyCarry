// Vue 3 adapter ported from OpenCode `packages/ui/src/hooks/create-auto-scroll.tsx`.
import {
  computed,
  onScopeDispose,
  ref,
  shallowRef,
  toValue,
  watch,
  type MaybeRefOrGetter,
  type Ref,
} from 'vue'
import {
  END_EPSILON,
  MIN_OVERFLOW,
  SETTLE_MS,
  computeJumpThreshold,
  createAutoScrollState,
  selectOverflowAnchor,
  selectPausesOnSelection,
  selectUserScrolled,
  transitionAutoScroll,
  type AutoScrollEffect,
  type AutoScrollEvent,
  type AutoScrollState,
  type OverflowAnchorMode,
} from './autoScrollMachine'

export interface UseAutoScrollOptions {
  /** Primary scroll viewport element. */
  scrollEl: Ref<HTMLElement | null>
  /** Inner content container observed for streaming height growth. */
  contentEl?: Ref<HTMLElement | null>
  /** Bottom dock/composer element observed for inset height changes. */
  dockEl?: Ref<HTMLElement | null>
  /** Whether the active session is currently streaming/running. */
  working: MaybeRefOrGetter<boolean>
  /** CSS scroll-anchoring policy (default: 'dynamic'). */
  overflowAnchor?: OverflowAnchorMode
  /** Distance from bottom (px) still considered "at bottom" (default: 10). */
  bottomThreshold?: number
  /** Callback fired when the user deliberately pauses auto-follow. */
  onUserInteracted?: () => void
}

function canScroll(el: HTMLElement): boolean {
  return el.scrollHeight - el.clientHeight > MIN_OVERFLOW
}

function findNestedScrollable(target: EventTarget | null, root: HTMLElement): HTMLElement | null {
  if (!(target instanceof Element)) return null
  const nested = target.closest<HTMLElement>('[data-scrollable]')
  if (!nested || nested === root) return null
  if (nested.scrollHeight <= nested.clientHeight + MIN_OVERFLOW) return null
  return nested
}

export function useAutoScroll(options: UseAutoScrollOptions) {
  const state = shallowRef<AutoScrollState>(createAutoScrollState(Boolean(toValue(options.working))))
  const overflow = ref(false)
  const showJumpToBottom = ref(false)
  const bottomInset = ref(0)

  let attempts = 0
  let settleTimer: ReturnType<typeof setTimeout> | undefined

  const userScrolled = computed(() => selectUserScrolled(state.value))
  const following = computed(() => !userScrolled.value)
  const overflowAnchor = computed(() =>
    selectOverflowAnchor(state.value, options.overflowAnchor ?? 'dynamic'),
  )

  function dispatch(event: AutoScrollEvent) {
    const result = transitionAutoScroll(state.value, event)
    if (result.state !== state.value) {
      state.value = result.state
    }
    for (const effect of result.effects) {
      runEffect(effect)
    }
  }

  function runEffect(effect: AutoScrollEffect) {
    if (effect.type === 'pin.bottom') {
      pinBottom()
      return
    }
    if (effect.type === 'notify.interacted') {
      options.onUserInteracted?.()
      return
    }
    clearTimeout(settleTimer)
    settleTimer = undefined
    if (effect.type === 'settle.stop') return
    const attempt = effect.attempt
    settleTimer = setTimeout(() => {
      settleTimer = undefined
      dispatch({ type: 'settle.elapsed', attempt })
    }, SETTLE_MS)
  }

  function updateScrollMetrics(el: HTMLElement) {
    const max = Math.max(0, el.scrollHeight - el.clientHeight)
    const dist = Math.max(0, max - el.scrollTop)
    const hasOverflow = max > MIN_OVERFLOW
    overflow.value = hasOverflow
    showJumpToBottom.value = hasOverflow && state.value.status === 'paused' && dist > computeJumpThreshold(el.clientHeight)
  }

  function pinBottom() {
    const el = options.scrollEl.value
    if (!el || !el.isConnected) return
    const before = el.scrollTop
    if (el.scrollHeight - el.clientHeight - before <= END_EPSILON) {
      updateScrollMetrics(el)
      return
    }
    // Direct scrollTop assignment bypasses CSS scroll-behavior: smooth for instant lock.
    el.scrollTop = el.scrollHeight
    const after = el.scrollTop
    updateScrollMetrics(el)
    if (Math.abs(after - before) <= END_EPSILON) return
    dispatch({ type: 'flight.started', top: after })
  }

  function scrollToBottom(opts?: { force?: boolean; behavior?: ScrollBehavior }) {
    dispatch({ type: 'scroll.bottom', force: opts?.force ?? false })
    const el = options.scrollEl.value
    if (el && el.isConnected) {
      updateScrollMetrics(el)
    }
  }

  function forceScrollToBottom(behavior: ScrollBehavior = 'auto') {
    scrollToBottom({ force: true, behavior })
  }

  function resume(behavior: ScrollBehavior = 'auto') {
    scrollToBottom({ force: true, behavior })
  }

  function pause() {
    const el = options.scrollEl.value
    if (!el || !el.isConnected) return
    dispatch({ type: 'pause', overflow: canScroll(el) })
    updateScrollMetrics(el)
  }

  function handleScroll() {
    const el = options.scrollEl.value
    if (!el || !el.isConnected) return
    dispatch({
      type: 'scroll',
      overflow: canScroll(el),
      scrollTop: el.scrollTop,
      maxScroll: Math.max(0, el.scrollHeight - el.clientHeight),
      threshold: options.bottomThreshold ?? 10,
    })
    updateScrollMetrics(el)
  }

  function handleWheel(e: WheelEvent) {
    const el = options.scrollEl.value
    if (!el || e.deltaY >= 0) return
    if (findNestedScrollable(e.target, el)) return
    pause()
  }

  function handleInteraction() {
    if (!selectPausesOnSelection(state.value)) return
    if (typeof window === 'undefined') return
    const selection = window.getSelection()
    if (!selection || selection.isCollapsed || selection.toString().length === 0) return
    pause()
  }

  function resetForSession() {
    dispatch({ type: 'scroll.bottom', force: true })
    const el = options.scrollEl.value
    if (el && el.isConnected) {
      updateScrollMetrics(el)
    }
  }

  function measureScrollState() {
    const el = options.scrollEl.value
    if (!el || !el.isConnected) {
      overflow.value = false
      showJumpToBottom.value = false
      return
    }
    updateScrollMetrics(el)
  }

  watch(
    [options.scrollEl, overflowAnchor],
    ([el, anchor]) => {
      if (el) el.style.overflowAnchor = anchor
    },
    { immediate: true },
  )

  watch(
    () => Boolean(toValue(options.working)),
    (working) => {
      if (!working) attempts += 1
      dispatch({ type: 'working.changed', working, attempt: attempts })
    },
    { flush: 'post' },
  )

  watch(
    [options.scrollEl, () => options.contentEl?.value],
    ([el, content], _prev, onCleanup) => {
      if (!el) {
        dispatch({ type: 'scroller.changed', overflow: false })
        return
      }
      dispatch({ type: 'scroller.changed', overflow: el.isConnected && canScroll(el) })
      updateScrollMetrics(el)

      el.addEventListener('scroll', handleScroll, { passive: true })
      el.addEventListener('wheel', handleWheel, { passive: true })
      el.addEventListener('mouseup', handleInteraction, { passive: true })

      let resizeObserver: ResizeObserver | undefined
      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          if (!el.isConnected) return
          dispatch({ type: 'resize', overflow: canScroll(el) })
          updateScrollMetrics(el)
        })
        resizeObserver.observe(el)
        if (content) resizeObserver.observe(content)
      }

      onCleanup(() => {
        el.removeEventListener('scroll', handleScroll)
        el.removeEventListener('wheel', handleWheel)
        el.removeEventListener('mouseup', handleInteraction)
        resizeObserver?.disconnect()
      })
    },
    { immediate: true },
  )

  if (options.dockEl) {
    watch(
      options.dockEl,
      (dock, _prev, onCleanup) => {
        if (!dock || typeof ResizeObserver === 'undefined') {
          bottomInset.value = 0
          return
        }
        const observer = new ResizeObserver((entries) => {
          const entry = entries[entries.length - 1]
          const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1
          const rawHeight = entry?.borderBoxSize?.[0]?.blockSize ?? dock.getBoundingClientRect().height
          const next = Math.round(rawHeight * dpr) / dpr
          if (next === bottomInset.value) return

          const delta = next - bottomInset.value
          const el = options.scrollEl.value
          const stick = el
            ? state.value.status !== 'paused'
              || el.scrollHeight - el.clientHeight - el.scrollTop < 10 + Math.max(0, -delta)
            : false

          bottomInset.value = next
          if (stick) {
            pinBottom()
          } else if (el && el.isConnected) {
            updateScrollMetrics(el)
          }
        })
        observer.observe(dock)
        onCleanup(() => observer.disconnect())
      },
      { immediate: true },
    )
  }

  onScopeDispose(() => {
    clearTimeout(settleTimer)
    settleTimer = undefined
    dispatch({ type: 'disposed' })
  })

  return {
    state,
    userScrolled,
    following,
    overflow,
    showJumpToBottom,
    bottomInset,
    overflowAnchor,
    scrollToBottom,
    forceScrollToBottom,
    resume,
    pause,
    handleScroll,
    handleInteraction,
    measureScrollState,
    resetForSession,
  }
}
