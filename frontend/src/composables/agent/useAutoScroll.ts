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
  computeJumpThreshold,
  createAutoScrollState,
  END_EPSILON,
  MIN_OVERFLOW,
  needsEndProbe,
  selectOverflowAnchor,
  selectPausesOnSelection,
  selectUserScrolled,
  SETTLE_MS,
  transitionAutoScroll,
  ZOOM_SLACK,
  type AutoScrollEffect,
  type AutoScrollEvent,
  type AutoScrollState,
  type OverflowAnchorMode,
} from './autoScrollMachine'

export interface UseAutoScrollOptions {
  scrollEl: Ref<HTMLElement | null | undefined>
  contentEl?: Ref<HTMLElement | null | undefined>
  /** Bottom dock/composer element observed for inset height changes to preserve bottom pinning. */
  dockEl?: Ref<HTMLElement | null | undefined>
  working: MaybeRefOrGetter<boolean>
  overflowAnchor?: OverflowAnchorMode
  bottomThreshold?: number
  onUserInteracted?: () => void
}

const SCROLL_SETTLE_DEBOUNCE_MS = 120
const UPWARD_KEYS = new Set(['ArrowUp', 'PageUp', 'Home'])

function canScroll(el: HTMLElement): boolean {
  return el.scrollHeight - el.clientHeight > MIN_OVERFLOW
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Under non-100% browser zoom, writing scrollTop to scrollHeight reveals whether the viewport
 * already sits at the browser's true reachable end; if it moved, the write is reverted before paint.
 */
export function atReachableEnd(el: HTMLElement): boolean {
  const top = el.scrollTop
  const distance = el.scrollHeight - el.clientHeight - top
  if (distance <= END_EPSILON) return true
  if (distance > ZOOM_SLACK) return false
  el.scrollTop = el.scrollHeight
  if (el.scrollTop === top) return true
  el.scrollTop = top
  return false
}

export function useAutoScroll(options: UseAutoScrollOptions) {
  const state = shallowRef<AutoScrollState>(createAutoScrollState(Boolean(toValue(options.working))))
  const overflow = ref(false)
  const showJumpToBottom = ref(false)
  const bottomInset = ref(0)

  let settleAttempts = 0
  let settleTimer: ReturnType<typeof setTimeout> | undefined
  let scrollEndTimer: ReturnType<typeof setTimeout> | undefined
  let previousTop = 0
  let previousMaxScroll = 0
  let lastTouchY: number | null = null
  let isScrollingNow = false
  let smoothReturning = false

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
    showJumpToBottom.value =
      hasOverflow && selectUserScrolled(state.value) && dist > computeJumpThreshold(el.clientHeight)
  }

  function pinBottom() {
    const el = options.scrollEl.value
    if (!el || !el.isConnected) return
    const before = el.scrollTop
    const max = el.scrollHeight - el.clientHeight
    if (max - before <= END_EPSILON) {
      updateScrollMetrics(el)
      return
    }
    // Direct scrollTop assignment bypasses CSS scroll-behavior: smooth for instant lock.
    el.scrollTop = el.scrollHeight
    const after = el.scrollTop
    previousTop = after
    previousMaxScroll = Math.max(0, el.scrollHeight - el.clientHeight)
    updateScrollMetrics(el)
    if (Math.abs(after - before) <= END_EPSILON) return
    dispatch({ type: 'flight.started', top: after })
  }

  function scrollToBottom(opts?: { force?: boolean; behavior?: ScrollBehavior }) {
    const force = opts?.force ?? false
    const behavior = opts?.behavior ?? 'auto'
    const el = options.scrollEl.value

    if (behavior === 'smooth' && !prefersReducedMotion() && el && el.isConnected) {
      smoothReturning = true
      dispatch({ type: 'scroll.bottom', force: true })
      // Glide only the last 2 screens so jumping across long history never lags.
      const jumpStart = Math.max(el.scrollTop, el.scrollHeight - el.clientHeight * 2)
      if (jumpStart > el.scrollTop + END_EPSILON) {
        el.scrollTop = jumpStart
        previousTop = el.scrollTop
      }
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
      scheduleScrollSettled()
      updateScrollMetrics(el)
      return
    }

    smoothReturning = false
    dispatch({ type: 'scroll.bottom', force })
    if (el && el.isConnected) {
      updateScrollMetrics(el)
    }
  }

  function forceScrollToBottom(behavior: ScrollBehavior = 'auto') {
    scrollToBottom({ force: true, behavior })
  }

  function resume(behavior: ScrollBehavior = 'smooth') {
    scrollToBottom({ force: true, behavior })
  }

  function pause() {
    smoothReturning = false
    const el = options.scrollEl.value
    if (!el || !el.isConnected) return
    dispatch({ type: 'pause', overflow: canScroll(el) })
    updateScrollMetrics(el)
  }

  function settleScroll() {
    isScrollingNow = false
    const el = options.scrollEl.value
    if (smoothReturning) {
      smoothReturning = false
      if (!selectUserScrolled(state.value)) {
        pinBottom()
      }
      return
    }
    const reachable = Boolean(el && el.isConnected && needsEndProbe(state.value) && atReachableEnd(el))
    dispatch({ type: 'scroll.settled', atReachableEnd: reachable })
    if (el && el.isConnected) {
      updateScrollMetrics(el)
    }
  }

  function scheduleScrollSettled() {
    clearTimeout(scrollEndTimer)
    scrollEndTimer = setTimeout(() => {
      scrollEndTimer = undefined
      settleScroll()
    }, SCROLL_SETTLE_DEBOUNCE_MS)
  }

  function handleScroll() {
    const el = options.scrollEl.value
    if (!el || !el.isConnected) return
    isScrollingNow = true
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight)
    const scrollTop = el.scrollTop
    if (smoothReturning) {
      // Allow smooth glide frames moving toward bottom without self-pausing.
      if (maxScroll - scrollTop <= END_EPSILON) {
        smoothReturning = false
      } else if (scrollTop >= previousTop - END_EPSILON) {
        previousTop = scrollTop
        previousMaxScroll = maxScroll
        updateScrollMetrics(el)
        scheduleScrollSettled()
        return
      } else {
        smoothReturning = false
      }
    }
    dispatch({
      type: 'scroll',
      overflow: maxScroll > MIN_OVERFLOW,
      scrollTop,
      previousTop,
      maxScroll,
      previousMaxScroll,
      threshold: options.bottomThreshold ?? 10,
    })
    previousTop = el.scrollTop
    previousMaxScroll = Math.max(0, el.scrollHeight - el.clientHeight)
    updateScrollMetrics(el)
    scheduleScrollSettled()
  }

  function handleWheel(e: WheelEvent) {
    const el = options.scrollEl.value
    if (!el || e.deltaY >= 0) return
    const nested = e.target instanceof Element ? e.target.closest('[data-scrollable]') : null
    if (nested && nested !== el) return
    smoothReturning = false
    dispatch({ type: 'scroll.intent', upward: true, overflow: canScroll(el) })
    updateScrollMetrics(el)
  }

  function handleKeyDown(e: KeyboardEvent) {
    const el = options.scrollEl.value
    if (!el || !UPWARD_KEYS.has(e.key)) return
    const target = e.target instanceof Element ? e.target : null
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || (target as HTMLElement).isContentEditable)) {
      return
    }
    smoothReturning = false
    dispatch({ type: 'scroll.intent', upward: true, overflow: canScroll(el) })
    updateScrollMetrics(el)
  }

  function handlePointerDown(e: PointerEvent) {
    if (e.pointerType === 'touch') return
    smoothReturning = false
    dispatch({ type: 'pointer.down' })
  }

  function handlePointerUp() {
    dispatch({ type: 'pointer.up' })
  }

  function handleTouchStart(e: TouchEvent) {
    const el = options.scrollEl.value
    const nested = e.target instanceof Element ? e.target.closest('[data-scrollable]') : null
    lastTouchY = e.touches[0]?.clientY ?? null
    smoothReturning = false
    dispatch({ type: 'touch.start', nested: Boolean(nested && nested !== el) })
  }

  function handleTouchMove(e: TouchEvent) {
    const el = options.scrollEl.value
    const y = e.touches[0]?.clientY
    if (y === undefined || lastTouchY === null || !el) return
    const dy = y - lastTouchY
    lastTouchY = y
    // Dragging finger downward scrolls content upward toward earlier history.
    if (dy > 2) {
      const nested = e.target instanceof Element ? e.target.closest('[data-scrollable]') : null
      if (nested && nested !== el) return
      dispatch({ type: 'touch.drag', overflow: canScroll(el) })
      updateScrollMetrics(el)
    }
  }

  function handleTouchEnd() {
    lastTouchY = null
    dispatch({ type: 'touch.end', scrolling: isScrollingNow })
  }

  function handleContactLost() {
    lastTouchY = null
    dispatch({ type: 'contact.lost' })
  }

  function handleVisibilityChange() {
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
      handleContactLost()
    }
  }

  function handleInteraction() {
    if (!selectPausesOnSelection(state.value)) return
    if (typeof window === 'undefined') return
    const selection = window.getSelection()
    if (!selection || selection.isCollapsed || selection.toString().length === 0) return
    pause()
  }

  function resetForSession() {
    const el = options.scrollEl.value
    previousTop = el?.scrollTop ?? 0
    previousMaxScroll = el ? Math.max(0, el.scrollHeight - el.clientHeight) : 0
    dispatch({ type: 'scroll.bottom', force: true })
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

  // Apply dynamic overflow-anchor to scroll element
  watch(
    [options.scrollEl, overflowAnchor],
    ([el, anchor]) => {
      if (el) el.style.overflowAnchor = anchor
    },
    { immediate: true },
  )

  // Track working state transitions
  watch(
    () => Boolean(toValue(options.working)),
    (working) => {
      if (!working) settleAttempts += 1
      dispatch({ type: 'working.changed', working, attempt: settleAttempts })
    },
  )

  // Bind scroll container listeners & ResizeObserver
  watch(
    [options.scrollEl, () => options.contentEl?.value],
    ([el, content], _prev, onCleanup) => {
      if (!el) {
        dispatch({ type: 'scroller.changed', overflow: false })
        return
      }
      previousTop = el.scrollTop
      previousMaxScroll = Math.max(0, el.scrollHeight - el.clientHeight)
      dispatch({ type: 'scroller.changed', overflow: el.isConnected && canScroll(el) })
      updateScrollMetrics(el)

      el.addEventListener('scroll', handleScroll, { passive: true })
      el.addEventListener('scrollend', settleScroll, { passive: true })
      el.addEventListener('wheel', handleWheel, { passive: true })
      el.addEventListener('keydown', handleKeyDown)
      el.addEventListener('pointerdown', handlePointerDown, { capture: true, passive: true })
      el.addEventListener('touchstart', handleTouchStart, { passive: true })
      el.addEventListener('touchmove', handleTouchMove, { passive: true })
      el.addEventListener('touchend', handleTouchEnd, { passive: true })
      el.addEventListener('touchcancel', handleTouchEnd, { passive: true })
      el.addEventListener('mouseup', handleInteraction, { passive: true })

      // Capture pointerdown on parent too so custom/overlay scrollbar thumbs count as user drags.
      const parent = el.parentElement
      if (parent) {
        parent.addEventListener('pointerdown', handlePointerDown, { capture: true, passive: true })
      }

      let resizeObserver: ResizeObserver | undefined
      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          if (!el.isConnected) return
          const hasOverflow = canScroll(el)
          dispatch({ type: 'resize', overflow: hasOverflow })
          previousTop = el.scrollTop
          previousMaxScroll = Math.max(0, el.scrollHeight - el.clientHeight)
          updateScrollMetrics(el)
        })
        resizeObserver.observe(el)
        if (content) resizeObserver.observe(content)
      }

      onCleanup(() => {
        el.removeEventListener('scroll', handleScroll)
        el.removeEventListener('scrollend', settleScroll)
        el.removeEventListener('wheel', handleWheel)
        el.removeEventListener('keydown', handleKeyDown)
        el.removeEventListener('pointerdown', handlePointerDown, { capture: true })
        el.removeEventListener('touchstart', handleTouchStart)
        el.removeEventListener('touchmove', handleTouchMove)
        el.removeEventListener('touchend', handleTouchEnd)
        el.removeEventListener('touchcancel', handleTouchEnd)
        el.removeEventListener('mouseup', handleInteraction)
        parent?.removeEventListener('pointerdown', handlePointerDown, { capture: true })
        resizeObserver?.disconnect()
      })
    },
    { immediate: true },
  )

  // Observe bottom dock/composer height changes (OpenCode inset ResizeObserver pattern)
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
            ? !selectUserScrolled(state.value)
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

  if (typeof window !== 'undefined') {
    window.addEventListener('pointerup', handlePointerUp, { passive: true })
    window.addEventListener('pointercancel', handlePointerUp, { passive: true })
    window.addEventListener('blur', handleContactLost, { passive: true })
    window.addEventListener('contextmenu', handleContactLost, { passive: true })
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange, { passive: true })
  }

  onScopeDispose(() => {
    clearTimeout(settleTimer)
    clearTimeout(scrollEndTimer)
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerup', handlePointerUp)
      window.removeEventListener('pointercancel', handlePointerUp)
      window.removeEventListener('blur', handleContactLost)
      window.removeEventListener('contextmenu', handleContactLost)
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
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
