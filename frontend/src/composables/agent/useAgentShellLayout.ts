import {
  computed,
  inject,
  onBeforeUnmount,
  provide,
  readonly,
  ref,
  toValue,
  watch,
  type ComputedRef,
  type InjectionKey,
  type MaybeRefOrGetter,
  type Ref,
} from 'vue'
import type { IconName } from '@/config/icon-codepoints'

export const SHELL_WIDE_MIN_WIDTH = 820
export const SHELL_MOBILE_BREAKPOINT = 768

export const LEFT_SIDEBAR_MIN = 200
export const LEFT_SIDEBAR_MAX = 360
export const LEFT_SIDEBAR_DEFAULT = 240

export const CHAT_PANE_MIN = 360

export const RIGHT_PANEL_MIN = 320
export const RIGHT_PANEL_DEFAULT = 440

// Slightly above CSS width transition (220ms) so flight settles even if transitionend is skipped.
export const PANEL_FLIGHT_TIMEOUT_MS = 280
const RESIZE_COLLAPSE_SLACK = 64

export type AgentShellScope = 'widget' | (string & {})
export type AgentExtensionPanelId = 'files' | 'review' | 'branch' | (string & {})
export type AgentNarrowView = 'chat' | 'panel'

export interface AgentExtensionPanelDef {
  id: AgentExtensionPanelId
  title: string
  icon?: IconName
  badge?: number
  defaultWidth?: number
  maxWidth?: number
  order?: number
  visible?: boolean
}

export interface UseAgentShellLayoutOptions {
  scope: AgentShellScope
  defaultLeftOpen?: boolean
  defaultRightOpen?: boolean
  initialWidth?: number
  containerRef?: Ref<HTMLElement | null>
  mobile?: MaybeRefOrGetter<boolean>
}

interface PersistedShellLayout {
  leftOpen: boolean
  leftWidth: number
  rightWidth: number
  panelWidths: Record<string, number>
}

export interface AgentShellLayoutContext {
  scope: AgentShellScope
  containerWidth: Readonly<Ref<number | undefined>>
  viewportWidth: Readonly<Ref<number>>
  isMobileViewport: ComputedRef<boolean>
  isWide: ComputedRef<boolean>
  isNarrow: ComputedRef<boolean>
  canFitBothSidebars: ComputedRef<boolean>

  leftOpen: Ref<boolean>
  narrowSidebarOpen: Ref<boolean>
  isSidebarOpen: ComputedRef<boolean>
  leftWidth: Ref<number>
  effectiveLeftWidth: ComputedRef<number>
  lastOpenLeftWidth: Readonly<Ref<number>>
  leftHasOpened: Readonly<Ref<boolean>>
  isLeftInFlight: Readonly<Ref<boolean>>
  leftSettledClosed: ComputedRef<boolean>

  rightOpen: Ref<boolean>
  rightWidth: Ref<number>
  effectiveRightWidth: ComputedRef<number>
  maxRightWidth: ComputedRef<number>
  lastOpenRightWidth: Readonly<Ref<number>>
  rightHasOpened: Readonly<Ref<boolean>>
  isRightInFlight: Readonly<Ref<boolean>>
  rightSettledClosed: ComputedRef<boolean>

  chatHoldWidth: Readonly<Ref<number | null>>
  isFlightActive: ComputedRef<boolean>
  isResizingLeft: Readonly<Ref<boolean>>
  isResizingRight: Readonly<Ref<boolean>>
  isResizing: ComputedRef<boolean>

  narrowView: Ref<AgentNarrowView>
  isPanelShown: ComputedRef<boolean>

  panels: ComputedRef<AgentExtensionPanelDef[]>
  visiblePanels: ComputedRef<AgentExtensionPanelDef[]>
  activePanelId: Ref<AgentExtensionPanelId | null>
  activePanel: ComputedRef<AgentExtensionPanelDef | null>
  totalPanelBadge: ComputedRef<number>

  bindContainer: (el: HTMLElement | null) => void
  openSidebar: () => void
  closeSidebar: () => void
  toggleSidebar: () => void
  setLeftWidth: (width: number, persist?: boolean) => void
  resetLeftWidth: () => void
  startResizeLeft: (event: PointerEvent) => void

  openPanel: (id?: AgentExtensionPanelId) => void
  closePanel: () => void
  togglePanel: (id?: AgentExtensionPanelId) => void
  selectPanel: (id: AgentExtensionPanelId) => void
  setRightWidth: (width: number, persist?: boolean) => void
  resetRightWidth: () => void
  startResizeRight: (event: PointerEvent) => void

  setNarrowView: (view: AgentNarrowView, panelId?: AgentExtensionPanelId) => void
  registerPanel: (def: AgentExtensionPanelDef) => () => void
  updatePanel: (id: AgentExtensionPanelId, patch: Partial<Omit<AgentExtensionPanelDef, 'id'>>) => void
  unregisterPanel: (id: AgentExtensionPanelId) => void
  finishLeftFlight: () => void
  finishRightFlight: () => void
}

export const AGENT_SHELL_LAYOUT_KEY: InjectionKey<AgentShellLayoutContext> = Symbol('agent-shell-layout')

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min
  return Math.max(min, Math.min(max, value))
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function storageKeyFor(scope: AgentShellScope): string {
  return `comfycarry_agent_shell_layout_v1:${scope}`
}

function loadPersistedLayout(
  scope: AgentShellScope,
  defaultLeftOpen: boolean,
): PersistedShellLayout {
  const fallback: PersistedShellLayout = {
    leftOpen: defaultLeftOpen,
    leftWidth: LEFT_SIDEBAR_DEFAULT,
    rightWidth: RIGHT_PANEL_DEFAULT,
    panelWidths: {},
  }
  if (typeof window === 'undefined') return fallback
  try {
    const raw = window.localStorage.getItem(storageKeyFor(scope))
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<PersistedShellLayout>
    const panelWidths: Record<string, number> = {}
    if (parsed.panelWidths && typeof parsed.panelWidths === 'object') {
      for (const [k, v] of Object.entries(parsed.panelWidths)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          panelWidths[k] = Math.max(RIGHT_PANEL_MIN, Math.round(v))
        }
      }
    }
    return {
      leftOpen: typeof parsed.leftOpen === 'boolean' ? parsed.leftOpen : defaultLeftOpen,
      leftWidth: typeof parsed.leftWidth === 'number' && Number.isFinite(parsed.leftWidth)
        ? clamp(Math.round(parsed.leftWidth), LEFT_SIDEBAR_MIN, LEFT_SIDEBAR_MAX)
        : LEFT_SIDEBAR_DEFAULT,
      rightWidth: typeof parsed.rightWidth === 'number' && Number.isFinite(parsed.rightWidth)
        ? Math.max(RIGHT_PANEL_MIN, Math.round(parsed.rightWidth))
        : RIGHT_PANEL_DEFAULT,
      panelWidths,
    }
  } catch {
    return fallback
  }
}

function savePersistedLayout(scope: AgentShellScope, data: PersistedShellLayout) {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(storageKeyFor(scope), JSON.stringify(data))
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Applies `--panel-hold-width` on a target element while a squeeze transition is in flight,
 * matching OpenCode's holdLandingWidth pattern to prevent per-frame text rewrap jitter.
 */
export function holdLandingWidth(
  targetRef: Ref<HTMLElement | null>,
  widthPx: Ref<number | null>,
  active: Ref<boolean>,
) {
  const stop = watch(
    [targetRef, widthPx, active],
    ([el, width, isActive]) => {
      if (!el) return
      if (isActive && width !== null && width > 0) {
        el.style.setProperty('--panel-hold-width', `${Math.round(width)}px`)
      } else {
        el.style.removeProperty('--panel-hold-width')
      }
    },
    { immediate: true },
  )

  onBeforeUnmount(() => {
    stop()
    targetRef.value?.style.removeProperty('--panel-hold-width')
  })
}

export function createAgentShellLayout(options: UseAgentShellLayoutOptions): AgentShellLayoutContext {
  const defaultLeftOpen = options.defaultLeftOpen ?? false
  const defaultRightOpen = options.defaultRightOpen ?? false
  const persisted = loadPersistedLayout(options.scope, defaultLeftOpen)

  const viewportWidth = ref(typeof window !== 'undefined' ? window.innerWidth : 1280)
  const containerWidth = ref<number | undefined>(options.initialWidth)
  const coarseTabletQuery = typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(max-width: 1000px) and (pointer: coarse)')
    : null
  const isCoarseTablet = ref(Boolean(coarseTabletQuery?.matches))

  const isMobileViewport = computed(() =>
    viewportWidth.value < SHELL_MOBILE_BREAKPOINT || isCoarseTablet.value,
  )
  const effectiveContainerWidth = computed(() => containerWidth.value ?? viewportWidth.value)
  const isWide = computed(() =>
    !Boolean(options.mobile !== undefined ? toValue(options.mobile) : false)
    && !isMobileViewport.value
    && effectiveContainerWidth.value >= SHELL_WIDE_MIN_WIDTH,
  )
  const isNarrow = computed(() => !isWide.value)
  const canFitBothSidebars = computed(
    () => effectiveContainerWidth.value >= LEFT_SIDEBAR_MIN + CHAT_PANE_MIN + RIGHT_PANEL_MIN,
  )

  const leftOpen = ref(persisted.leftOpen)
  const narrowSidebarOpen = ref(false)
  const leftWidth = ref(persisted.leftWidth)
  const leftHasOpened = ref(persisted.leftOpen)

  const rightOpen = ref(defaultRightOpen)
  const rightWidth = ref(persisted.rightWidth)
  const panelWidths = ref<Record<string, number>>({ ...persisted.panelWidths })
  const rightHasOpened = ref(defaultRightOpen)

  const narrowView = ref<AgentNarrowView>('chat')

  const panelMap = ref<Record<string, AgentExtensionPanelDef>>({})
  const activePanelId = ref<AgentExtensionPanelId | null>(null)

  const panels = computed<AgentExtensionPanelDef[]>(() =>
    Object.values(panelMap.value).sort((a, b) => (a.order ?? 100) - (b.order ?? 100)),
  )

  const visiblePanels = computed<AgentExtensionPanelDef[]>(() =>
    panels.value.filter(p => p.visible !== false),
  )

  const activePanel = computed<AgentExtensionPanelDef | null>(() => {
    const id = activePanelId.value
    if (id) {
      const found = panelMap.value[id]
      if (found && found.visible !== false) return found
    }
    return visiblePanels.value[0] ?? panels.value[0] ?? null
  })

  const totalPanelBadge = computed(() =>
    visiblePanels.value.reduce((sum, p) => sum + (typeof p.badge === 'number' && p.badge > 0 ? p.badge : 0), 0),
  )

  const preferredRightWidth = computed(() => {
    const active = activePanel.value
    if (active) {
      const saved = panelWidths.value[active.id]
      if (typeof saved === 'number') return Math.max(RIGHT_PANEL_MIN, saved)
      if (typeof active.defaultWidth === 'number') {
        return Math.max(RIGHT_PANEL_MIN, active.defaultWidth)
      }
    }
    return Math.max(RIGHT_PANEL_MIN, rightWidth.value)
  })

  const effectiveLeftWidth = computed(() => {
    const avail = effectiveContainerWidth.value
    const reserveRight = isWide.value && rightOpen.value ? RIGHT_PANEL_MIN : 0
    const maxAllowed = Math.min(LEFT_SIDEBAR_MAX, Math.max(LEFT_SIDEBAR_MIN, avail - CHAT_PANE_MIN - reserveRight))
    return clamp(Math.round(leftWidth.value), LEFT_SIDEBAR_MIN, maxAllowed)
  })

  // 右侧抽屉不再设 680px 硬上限，按容器可用空间动态放开（仅保证对话区 >= CHAT_PANE_MIN 且避开左侧栏）
  const maxRightWidth = computed(() => {
    const avail = effectiveContainerWidth.value
    const reserveLeft = isWide.value && leftOpen.value ? effectiveLeftWidth.value : 0
    const dynamicMax = Math.max(RIGHT_PANEL_MIN, Math.floor(avail - CHAT_PANE_MIN - reserveLeft))
    const panelCap = activePanel.value?.maxWidth
    return typeof panelCap === 'number' && panelCap >= RIGHT_PANEL_MIN
      ? Math.min(dynamicMax, panelCap)
      : dynamicMax
  })

  const effectiveRightWidth = computed(() =>
    clamp(Math.round(preferredRightWidth.value), RIGHT_PANEL_MIN, maxRightWidth.value),
  )

  // Remember the last open landing width so collapsing panes clip smoothly instead of rewrapping contents.
  const lastOpenLeftWidth = ref(effectiveLeftWidth.value)
  const lastOpenRightWidth = ref(effectiveRightWidth.value)

  watch(
    [effectiveLeftWidth, leftOpen, isWide],
    ([w, open, wide]) => {
      if (wide && open) lastOpenLeftWidth.value = w
    },
    { immediate: true },
  )

  watch(
    [effectiveRightWidth, rightOpen, isWide],
    ([w, open, wide]) => {
      if (wide && open) lastOpenRightWidth.value = w
    },
    { immediate: true },
  )

  // Flight state for squeeze transitions + chat holdLandingWidth.
  const isLeftInFlight = ref(false)
  const isRightInFlight = ref(false)
  const chatHoldWidth = ref<number | null>(null)
  let leftFlightTimer: ReturnType<typeof setTimeout> | null = null
  let rightFlightTimer: ReturnType<typeof setTimeout> | null = null

  const isResizingLeft = ref(false)
  const isResizingRight = ref(false)
  const isResizing = computed(() => isResizingLeft.value || isResizingRight.value)
  const isFlightActive = computed(() => isLeftInFlight.value || isRightInFlight.value)

  const leftSettledClosed = computed(() => isWide.value && !leftOpen.value && !isLeftInFlight.value)
  const rightSettledClosed = computed(() => isWide.value && !rightOpen.value && !isRightInFlight.value)

  const isSidebarOpen = computed(() => (isWide.value ? leftOpen.value : narrowSidebarOpen.value))
  const isPanelShown = computed(() => (isWide.value ? rightOpen.value : narrowView.value === 'panel'))

  function persistNow() {
    savePersistedLayout(options.scope, {
      leftOpen: leftOpen.value,
      leftWidth: leftWidth.value,
      rightWidth: rightWidth.value,
      panelWidths: panelWidths.value,
    })
  }

  function currentChatWidth(): number | null {
    const avail = containerWidth.value
    if (avail === undefined || avail <= 0) return null
    const l = leftOpen.value ? effectiveLeftWidth.value : 0
    const r = rightOpen.value ? effectiveRightWidth.value : 0
    return Math.max(CHAT_PANE_MIN, avail - l - r)
  }

  function updateChatHoldWidth(startWidth?: number | null) {
    if (!isWide.value || isResizing.value || (!isLeftInFlight.value && !isRightInFlight.value)) {
      chatHoldWidth.value = null
      return
    }
    const targetWidth = currentChatWidth()
    if (targetWidth === null) {
      chatHoldWidth.value = null
      return
    }
    // Hold at the narrower of start vs landing width: prevents per-frame rewrap while opening
    // AND prevents right-edge clipping inside overflow:hidden while closing.
    chatHoldWidth.value = typeof startWidth === 'number' && startWidth > 0
      ? Math.min(startWidth, targetWidth)
      : targetWidth
  }

  function clearLeftFlightTimer() {
    if (leftFlightTimer !== null) {
      clearTimeout(leftFlightTimer)
      leftFlightTimer = null
    }
  }

  function clearRightFlightTimer() {
    if (rightFlightTimer !== null) {
      clearTimeout(rightFlightTimer)
      rightFlightTimer = null
    }
  }

  function finishLeftFlight() {
    clearLeftFlightTimer()
    if (!isLeftInFlight.value) return
    isLeftInFlight.value = false
    updateChatHoldWidth()
  }

  function finishRightFlight() {
    clearRightFlightTimer()
    if (!isRightInFlight.value) return
    isRightInFlight.value = false
    updateChatHoldWidth()
  }

  function startLeftFlight(startWidth?: number | null) {
    if (!isWide.value || prefersReducedMotion() || isResizing.value) {
      finishLeftFlight()
      return
    }
    clearLeftFlightTimer()
    isLeftInFlight.value = true
    updateChatHoldWidth(startWidth)
    leftFlightTimer = setTimeout(finishLeftFlight, PANEL_FLIGHT_TIMEOUT_MS)
  }

  function startRightFlight(startWidth?: number | null) {
    if (!isWide.value || prefersReducedMotion() || isResizing.value) {
      finishRightFlight()
      return
    }
    clearRightFlightTimer()
    isRightInFlight.value = true
    updateChatHoldWidth(startWidth)
    rightFlightTimer = setTimeout(finishRightFlight, PANEL_FLIGHT_TIMEOUT_MS)
  }

  function openSidebar() {
    leftHasOpened.value = true
    if (isWide.value) {
      const startW = currentChatWidth()
      if (!canFitBothSidebars.value && rightOpen.value) {
        rightOpen.value = false
        startRightFlight(startW)
      }
      if (!leftOpen.value) {
        leftOpen.value = true
        startLeftFlight(startW)
        persistNow()
      }
    } else {
      narrowSidebarOpen.value = true
    }
  }

  function closeSidebar() {
    if (isWide.value) {
      if (leftOpen.value) {
        const startW = currentChatWidth()
        leftOpen.value = false
        startLeftFlight(startW)
        persistNow()
      }
    } else {
      narrowSidebarOpen.value = false
    }
  }

  function toggleSidebar() {
    if (isSidebarOpen.value) closeSidebar()
    else openSidebar()
  }

  function selectPanel(id: AgentExtensionPanelId) {
    activePanelId.value = id
  }

  function openPanel(id?: AgentExtensionPanelId) {
    if (id) {
      activePanelId.value = id
    } else if (!activePanelId.value) {
      const first = visiblePanels.value[0] ?? panels.value[0]
      if (first) activePanelId.value = first.id
    }
    rightHasOpened.value = true

    if (isWide.value) {
      const startW = currentChatWidth()
      if (!canFitBothSidebars.value && leftOpen.value) {
        leftOpen.value = false
        startLeftFlight(startW)
      }
      if (!rightOpen.value) {
        rightOpen.value = true
        startRightFlight(startW)
        persistNow()
      }
    } else {
      narrowSidebarOpen.value = false
      narrowView.value = 'panel'
    }
  }

  function closePanel() {
    if (isWide.value) {
      if (rightOpen.value) {
        const startW = currentChatWidth()
        rightOpen.value = false
        startRightFlight(startW)
        persistNow()
      }
    } else {
      narrowView.value = 'chat'
    }
  }

  function togglePanel(id?: AgentExtensionPanelId) {
    if (isPanelShown.value && (!id || activePanel.value?.id === id)) {
      closePanel()
    } else {
      openPanel(id)
    }
  }

  function setNarrowView(view: AgentNarrowView, panelId?: AgentExtensionPanelId) {
    if (panelId) activePanelId.value = panelId
    if (view === 'panel') {
      rightHasOpened.value = true
      narrowSidebarOpen.value = false
    }
    narrowView.value = view
  }

  function setLeftWidth(width: number, persist = true) {
    leftWidth.value = clamp(Math.round(width), LEFT_SIDEBAR_MIN, LEFT_SIDEBAR_MAX)
    if (persist) persistNow()
  }

  function resetLeftWidth() {
    setLeftWidth(LEFT_SIDEBAR_DEFAULT, true)
  }

  function setRightWidth(width: number, persist = true) {
    const clamped = clamp(Math.round(width), RIGHT_PANEL_MIN, maxRightWidth.value)
    rightWidth.value = clamped
    const active = activePanel.value
    if (active) {
      panelWidths.value = { ...panelWidths.value, [active.id]: clamped }
    }
    if (persist) persistNow()
  }

  function resetRightWidth() {
    const active = activePanel.value
    const target = active?.defaultWidth
      ? clamp(active.defaultWidth, RIGHT_PANEL_MIN, maxRightWidth.value)
      : RIGHT_PANEL_DEFAULT
    setRightWidth(target, true)
  }

  function registerPanel(def: AgentExtensionPanelDef): () => void {
    panelMap.value = { ...panelMap.value, [def.id]: { ...def } }
    if (!activePanelId.value && def.visible !== false) {
      activePanelId.value = def.id
    }
    return () => unregisterPanel(def.id)
  }

  function updatePanel(id: AgentExtensionPanelId, patch: Partial<Omit<AgentExtensionPanelDef, 'id'>>) {
    const existing = panelMap.value[id]
    if (!existing) return
    panelMap.value = { ...panelMap.value, [id]: { ...existing, ...patch } }
    if (patch.visible === false && activePanelId.value === id) {
      activePanelId.value = visiblePanels.value[0]?.id ?? null
    }
  }

  function unregisterPanel(id: AgentExtensionPanelId) {
    if (!(id in panelMap.value)) return
    const next = { ...panelMap.value }
    delete next[id]
    panelMap.value = next
    if (activePanelId.value === id) {
      activePanelId.value = visiblePanels.value[0]?.id ?? panels.value[0]?.id ?? null
    }
  }

  // ── Pointer drag resize (ported from OpenCode ResizeHandle) ──
  interface DragSession {
    side: 'left' | 'right'
    pointerId: number
    startX: number
    startWidth: number
    handleEl: HTMLElement | null
    moved: boolean
    prevBodyStyle: { userSelect: string; cursor: string }
  }

  let activeDrag: DragSession | null = null

  function cleanupDrag(commitPersist: boolean) {
    if (!activeDrag) return
    const session = activeDrag
    activeDrag = null

    window.removeEventListener('pointermove', onResizeMove)
    window.removeEventListener('pointerup', onResizeUp)
    window.removeEventListener('pointercancel', onResizeCancel)
    window.removeEventListener('blur', onResizeBlur)

    if (session.handleEl?.hasPointerCapture?.(session.pointerId)) {
      try {
        session.handleEl.releasePointerCapture(session.pointerId)
      } catch {
        // ignore if already released
      }
    }

    document.body.style.userSelect = session.prevBodyStyle.userSelect
    document.body.style.cursor = session.prevBodyStyle.cursor
    isResizingLeft.value = false
    isResizingRight.value = false

    if (commitPersist && session.moved) {
      persistNow()
    }
  }

  function onResizeMove(event: PointerEvent) {
    if (!activeDrag || event.pointerId !== activeDrag.pointerId) return
    const dx = event.clientX - activeDrag.startX
    if (!activeDrag.moved && Math.abs(dx) < 2) return
    activeDrag.moved = true

    if (activeDrag.side === 'left') {
      const raw = activeDrag.startWidth + dx
      if (raw < LEFT_SIDEBAR_MIN - RESIZE_COLLAPSE_SLACK) {
        cleanupDrag(false)
        closeSidebar()
        return
      }
      const reserveRight = rightOpen.value ? effectiveRightWidth.value : 0
      const maxAllowed = Math.min(
        LEFT_SIDEBAR_MAX,
        Math.max(LEFT_SIDEBAR_MIN, effectiveContainerWidth.value - CHAT_PANE_MIN - reserveRight),
      )
      leftWidth.value = clamp(Math.round(raw), LEFT_SIDEBAR_MIN, maxAllowed)
    } else {
      const raw = activeDrag.startWidth - dx
      if (raw < RIGHT_PANEL_MIN - RESIZE_COLLAPSE_SLACK) {
        cleanupDrag(false)
        closePanel()
        return
      }
      const next = clamp(Math.round(raw), RIGHT_PANEL_MIN, maxRightWidth.value)
      rightWidth.value = next
      const active = activePanel.value
      if (active) {
        panelWidths.value = { ...panelWidths.value, [active.id]: next }
      }
    }
  }

  function onResizeUp(event: PointerEvent) {
    if (!activeDrag || event.pointerId !== activeDrag.pointerId) return
    cleanupDrag(true)
  }

  function onResizeCancel(event: PointerEvent) {
    if (!activeDrag || event.pointerId !== activeDrag.pointerId) return
    cleanupDrag(false)
  }

  function onResizeBlur() {
    cleanupDrag(true)
  }

  function startResize(side: 'left' | 'right', event: PointerEvent) {
    if (!isWide.value || event.button !== 0 || event.ctrlKey) return
    if (event.detail >= 2) return
    event.preventDefault()
    event.stopPropagation()

    finishLeftFlight()
    finishRightFlight()
    cleanupDrag(false)

    const handleEl = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
    if (event.isTrusted && handleEl?.setPointerCapture) {
      try {
        handleEl.setPointerCapture(event.pointerId)
      } catch {
        // ignore synthetic events
      }
    }

    const prevBodyStyle = {
      userSelect: document.body.style.userSelect,
      cursor: document.body.style.cursor,
    }
    document.body.style.userSelect = 'none'
    document.body.style.cursor = 'col-resize'

    activeDrag = {
      side,
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: side === 'left' ? effectiveLeftWidth.value : effectiveRightWidth.value,
      handleEl,
      moved: false,
      prevBodyStyle,
    }

    if (side === 'left') isResizingLeft.value = true
    else isResizingRight.value = true

    window.addEventListener('pointermove', onResizeMove)
    window.addEventListener('pointerup', onResizeUp)
    window.addEventListener('pointercancel', onResizeCancel)
    window.addEventListener('blur', onResizeBlur)
  }

  function startResizeLeft(event: PointerEvent) {
    startResize('left', event)
  }

  function startResizeRight(event: PointerEvent) {
    startResize('right', event)
  }

  // ── Responsive breakpoint transitions ───────────────────────
  watch(isWide, (wide, prevWide) => {
    if (wide === prevWide) return
    finishLeftFlight()
    finishRightFlight()
    if (wide) {
      narrowSidebarOpen.value = false
      if (narrowView.value === 'panel') {
        narrowView.value = 'chat'
        rightHasOpened.value = true
        if (!canFitBothSidebars.value && leftOpen.value) {
          leftOpen.value = false
        }
        rightOpen.value = true
        persistNow()
      } else if (!canFitBothSidebars.value && leftOpen.value && rightOpen.value) {
        leftOpen.value = false
      }
    } else {
      cleanupDrag(false)
      narrowSidebarOpen.value = false
    }
  })

  // If container shrinks below 880px while both squeeze panes are open, collapse left sidebar so chat stays >= 360px.
  watch(canFitBothSidebars, (canFit) => {
    if (isWide.value && !canFit && leftOpen.value && rightOpen.value) {
      leftOpen.value = false
    }
  })

  // ── Container & Viewport Observation ────────────────────────
  let observedEl: HTMLElement | null = null
  let resizeObserver: ResizeObserver | null = null

  function handleWindowResize() {
    viewportWidth.value = window.innerWidth
  }

  function handleCoarseTabletChange() {
    isCoarseTablet.value = Boolean(coarseTabletQuery?.matches)
  }

  function bindContainer(el: HTMLElement | null) {
    if (observedEl === el) return
    if (resizeObserver && observedEl) {
      resizeObserver.unobserve(observedEl)
    }
    observedEl = el
    if (!el) return

    const rect = el.getBoundingClientRect()
    if (rect.width > 0) {
      containerWidth.value = rect.width
    }

    if (typeof ResizeObserver !== 'undefined') {
      if (!resizeObserver) {
        resizeObserver = new ResizeObserver((entries) => {
          const entry = entries[0]
          if (!entry) return
          const w = entry.contentRect.width
          if (w > 0) containerWidth.value = w
        })
      }
      resizeObserver.observe(el)
    }
  }

  if (options.containerRef) {
    watch(
      options.containerRef,
      (el) => bindContainer(el),
      { immediate: true },
    )
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('resize', handleWindowResize, { passive: true })
  }
  coarseTabletQuery?.addEventListener('change', handleCoarseTabletChange)

  onBeforeUnmount(() => {
    cleanupDrag(false)
    clearLeftFlightTimer()
    clearRightFlightTimer()
    if (resizeObserver) {
      resizeObserver.disconnect()
      resizeObserver = null
    }
    observedEl = null
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', handleWindowResize)
    }
    coarseTabletQuery?.removeEventListener('change', handleCoarseTabletChange)
  })

  return {
    scope: options.scope,
    containerWidth: readonly(containerWidth),
    viewportWidth: readonly(viewportWidth),
    isMobileViewport,
    isWide,
    isNarrow,
    canFitBothSidebars,

    leftOpen,
    narrowSidebarOpen,
    isSidebarOpen,
    leftWidth,
    effectiveLeftWidth,
    lastOpenLeftWidth: readonly(lastOpenLeftWidth),
    leftHasOpened: readonly(leftHasOpened),
    isLeftInFlight: readonly(isLeftInFlight),
    leftSettledClosed,

    rightOpen,
    rightWidth,
    effectiveRightWidth,
    maxRightWidth,
    lastOpenRightWidth: readonly(lastOpenRightWidth),
    rightHasOpened: readonly(rightHasOpened),
    isRightInFlight: readonly(isRightInFlight),
    rightSettledClosed,

    chatHoldWidth: readonly(chatHoldWidth),
    isFlightActive,
    isResizingLeft: readonly(isResizingLeft),
    isResizingRight: readonly(isResizingRight),
    isResizing,

    narrowView,
    isPanelShown,

    panels,
    visiblePanels,
    activePanelId,
    activePanel,
    totalPanelBadge,

    bindContainer,
    openSidebar,
    closeSidebar,
    toggleSidebar,
    setLeftWidth,
    resetLeftWidth,
    startResizeLeft,

    openPanel,
    closePanel,
    togglePanel,
    selectPanel,
    setRightWidth,
    resetRightWidth,
    startResizeRight,

    setNarrowView,
    registerPanel,
    updatePanel,
    unregisterPanel,
    finishLeftFlight,
    finishRightFlight,
  }
}

export function provideAgentShellLayout(options: UseAgentShellLayoutOptions): AgentShellLayoutContext {
  const ctx = createAgentShellLayout(options)
  provide(AGENT_SHELL_LAYOUT_KEY, ctx)
  return ctx
}

export function useAgentShellLayout(): AgentShellLayoutContext | null {
  return inject(AGENT_SHELL_LAYOUT_KEY, null)
}

export function requireAgentShellLayout(): AgentShellLayoutContext {
  const ctx = inject(AGENT_SHELL_LAYOUT_KEY, null)
  if (!ctx) {
    throw new Error('useAgentShellLayout() called outside of AgentWorkspaceShell')
  }
  return ctx
}
