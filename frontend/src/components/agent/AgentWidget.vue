<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import MsIcon from '@/components/ui/MsIcon.vue'
import BrandIcon from '@/components/ui/BrandIcon.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { lockBodyScroll, unlockBodyScroll } from '@/components/ui/BaseModal.vue'
import { provideToastScope, useToast } from '@/composables/useToast'
import { useAgentStore } from '@/stores/agent'
import { useFileViewerStore } from '@/stores/fileViewer'
import type { AgentImageAttachment, AgentMessage } from '@/types/agent'
import { resolveAgentFontSizePx, resolveAgentWindowSize } from '@/utils/agentConfig'
import type { IconName } from '@/config/icon-codepoints'
import AgentBranchPanel from './AgentBranchPanel.vue'
import AgentBackgroundTasksPill from './AgentBackgroundTasksPill.vue'
import AgentConfirmDock from './AgentConfirmDock.vue'
import AgentQuestionDock from './AgentQuestionDock.vue'
import AgentInputBar from './AgentInputBar.vue'
import AgentMessageList from './AgentMessageList.vue'
import AgentSessionSidebar from './AgentSessionSidebar.vue'
import AgentTakeoverOverlay from './AgentTakeoverOverlay.vue'
import AgentWorkspaceShell from './AgentWorkspaceShell.vue'
import FileViewerPanel from './viewer/FileViewerPanel.vue'

defineOptions({ name: 'AgentWidget' })

const STORAGE_KEY = 'comfycarry_agent_widget_geom_v1'
const MIN_W = 360
const MIN_H = 420
const SAFE_MARGIN = 8
const MORPH_MS = 360

type ResizeDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

interface WidgetGeom {
  left: number
  top: number
  width: number
  height: number
  customized: boolean
}

const { t, locale } = useI18n({ useScope: 'global' })
provideToastScope('agent')
const { toast } = useToast()
const agentStore = useAgentStore()
const fileViewerStore = useFileViewerStore()

const widgetRef = ref<HTMLElement | null>(null)
const shellRef = ref<InstanceType<typeof AgentWorkspaceShell> | null>(null)
const chatDockRef = ref<HTMLElement | null>(null)
const messageListRef = ref<InstanceType<typeof AgentMessageList> | null>(null)
const inputBarRef = ref<InstanceType<typeof AgentInputBar> | null>(null)
const confirmDockRef = ref<InstanceType<typeof AgentConfirmDock> | null>(null)
const questionDockRef = ref<InstanceType<typeof AgentQuestionDock> | null>(null)

const interacting = ref(false)
const dragging = ref(false)
const activeResizeDir = ref<ResizeDir | null>(null)
const morphing = ref(false)

const RESIZE_CURSORS: Record<ResizeDir, string> = {
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  nw: 'nwse-resize',
  se: 'nwse-resize',
}

function lockInteractionCursor(cursor: string) {
  document.documentElement.style.setProperty('--agent-drag-cursor', cursor)
  document.documentElement.classList.add('agent-widget-noselect', 'agent-widget-cursor-lock')
}

function unlockInteractionCursor() {
  document.documentElement.classList.remove('agent-widget-noselect', 'agent-widget-cursor-lock')
  document.documentElement.style.removeProperty('--agent-drag-cursor')
}
let morphTimer: ReturnType<typeof setTimeout> | null = null
let animRaf1: number | null = null
let animRaf2: number | null = null
let bodyLocked = false

function cancelPendingAnimFrames() {
  if (animRaf1 !== null) {
    cancelAnimationFrame(animRaf1)
    animRaf1 = null
  }
  if (animRaf2 !== null) {
    cancelAnimationFrame(animRaf2)
    animRaf2 = null
  }
}

function scheduleDoubleRaf(fn: () => void) {
  cancelPendingAnimFrames()
  animRaf1 = requestAnimationFrame(() => {
    animRaf1 = null
    animRaf2 = requestAnimationFrame(() => {
      animRaf2 = null
      fn()
    })
  })
}

const mediaQuery = typeof window !== 'undefined'
  ? window.matchMedia('(max-width: 767px), (max-width: 1000px) and (pointer: coarse)')
  : null
const isMobile = ref(Boolean(mediaQuery?.matches))

function onMediaChange() {
  isMobile.value = Boolean(mediaQuery?.matches)
  if (!isMobile.value) clampGeometry()
}

function viewportLimits() {
  const vw = window.innerWidth || 1280
  const vh = window.innerHeight || 800
  const maxW = Math.max(MIN_W, vw - SAFE_MARGIN * 2)
  const maxH = Math.max(MIN_H, vh - SAFE_MARGIN * 2)
  return { vw, vh, maxW, maxH }
}

function getBottomObstructionPx(): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--bottom-obstruction-h').trim()
  const n = parseFloat(raw)
  return Number.isFinite(n) && n > 0 ? n : 0
}

function defaultOpenRect(): WidgetGeom {
  const { vw, vh, maxW, maxH } = viewportLimits()
  const bottomMargin = Math.max(24, getBottomObstructionPx() + 16)
  const target = resolveAgentWindowSize(agentStore.config.ui)
  const width = Math.max(MIN_W, Math.min(target.width, maxW, vw - 32))
  const height = Math.max(MIN_H, Math.min(target.height, maxH, vh - bottomMargin - 24, vh - 48))
  const left = Math.max(SAFE_MARGIN, vw - width - 24)
  const top = Math.max(SAFE_MARGIN, vh - height - bottomMargin)
  return { left, top, width, height, customized: false }
}

function bubbleRect(): { left: number; top: number; width: number; height: number } {
  const vw = window.innerWidth || 1280
  const vh = window.innerHeight || 800
  const bottomMargin = Math.max(24, getBottomObstructionPx() + 16)
  return {
    left: Math.max(SAFE_MARGIN, vw - 24 - 56),
    top: Math.max(SAFE_MARGIN, vh - bottomMargin - 56),
    width: 56,
    height: 56,
  }
}

function clampRect(g: WidgetGeom): WidgetGeom {
  const { vw, vh, maxW, maxH } = viewportLimits()
  const width = Math.max(MIN_W, Math.min(g.width, maxW))
  const height = Math.max(MIN_H, Math.min(g.height, maxH))
  const maxLeft = Math.max(SAFE_MARGIN, vw - width - SAFE_MARGIN)
  const maxTop = Math.max(SAFE_MARGIN, vh - height - SAFE_MARGIN)
  const left = Math.max(SAFE_MARGIN, Math.min(g.left, maxLeft))
  const top = Math.max(SAFE_MARGIN, Math.min(g.top, maxTop))
  return { left, top, width, height, customized: g.customized }
}

function loadSavedGeometry(): WidgetGeom {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return defaultOpenRect()
    const parsed = JSON.parse(raw) as Partial<WidgetGeom>
    if (
      typeof parsed.left === 'number'
      && typeof parsed.top === 'number'
      && typeof parsed.width === 'number'
      && typeof parsed.height === 'number'
    ) {
      return clampRect({
        left: parsed.left,
        top: parsed.top,
        width: parsed.width,
        height: parsed.height,
        customized: true,
      })
    }
  } catch {
    // ignore corrupted storage
  }
  return defaultOpenRect()
}

function saveGeometry(g: WidgetGeom) {
  try {
    if (g.customized) {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          left: Math.round(g.left),
          top: Math.round(g.top),
          width: Math.round(g.width),
          height: Math.round(g.height),
        }),
      )
    } else {
      localStorage.removeItem(STORAGE_KEY)
    }
  } catch {
    // ignore quota error
  }
}

const geom = ref<WidgetGeom>(loadSavedGeometry())
const animRect = ref<{ left: number; top: number; width: number; height: number } | null>(null)
const fixedFrameSize = ref<{ width: number; height: number }>({
  width: geom.value.width,
  height: geom.value.height,
})

function closeAllPopovers() {
  if (shellRef.value?.layout.isNarrow.value) {
    shellRef.value.layout.closeSidebar()
  }
  inputBarRef.value?.closeMenus()
}

function clampGeometry() {
  if (geom.value.customized) {
    geom.value = clampRect(geom.value)
  } else {
    geom.value = defaultOpenRect()
  }
  fixedFrameSize.value = { width: geom.value.width, height: geom.value.height }
}

function resetGeometry() {
  cancelPendingAnimFrames()
  closeAllPopovers()
  const target = defaultOpenRect()
  const curRect = widgetRef.value?.getBoundingClientRect()

  if (!isMobile.value && agentStore.open && curRect) {
    interacting.value = true
    animRect.value = {
      left: curRect.left,
      top: curRect.top,
      width: curRect.width,
      height: curRect.height,
    }
    geom.value = target
    saveGeometry(target)
    fixedFrameSize.value = { width: target.width, height: target.height }

    scheduleDoubleRaf(() => {
      interacting.value = false
      startMorphTimer(true)
      animRect.value = {
        left: target.left,
        top: target.top,
        width: target.width,
        height: target.height,
      }
    })
    return
  }

  interacting.value = false
  geom.value = target
  animRect.value = null
  saveGeometry(target)
  fixedFrameSize.value = { width: target.width, height: target.height }
}

const widgetStyle = computed((): Record<string, string> | undefined => {
  if (isMobile.value) return undefined
  if (animRect.value) {
    return {
      left: `${animRect.value.left}px`,
      top: `${animRect.value.top}px`,
      right: 'auto',
      bottom: 'auto',
      width: `${animRect.value.width}px`,
      height: `${animRect.value.height}px`,
    }
  }
  if (agentStore.open && geom.value.customized) {
    return {
      left: `${geom.value.left}px`,
      top: `${geom.value.top}px`,
      right: 'auto',
      bottom: 'auto',
      width: `${geom.value.width}px`,
      height: `${geom.value.height}px`,
    }
  }
  return {
    '--agent-open-w': `${geom.value.width}px`,
    '--agent-open-h': `${geom.value.height}px`,
  }
})

const chatFontSizePx = computed(() => resolveAgentFontSizePx(agentStore.config.ui))

// Freeze inner box size during open/close morph so text does not rewrap mid-transition.
const panelStyle = computed<Record<string, string>>(() => {
  const base: Record<string, string> = {
    '--agent-font-size': `${chatFontSizePx.value}px`,
  }
  if (!isMobile.value && morphing.value) {
    base.width = `${fixedFrameSize.value.width}px`
    base.height = `${fixedFrameSize.value.height}px`
  }
  return base
})

function startMorphTimer(clearAnimRect = false) {
  if (morphTimer) clearTimeout(morphTimer)
  morphing.value = true
  morphTimer = setTimeout(() => {
    morphing.value = false
    if (clearAnimRect) animRect.value = null
    morphTimer = null
  }, MORPH_MS + 30)
}

function openWidget() {
  if (agentStore.open) return
  cancelPendingAnimFrames()
  clampGeometry()
  fixedFrameSize.value = { width: geom.value.width, height: geom.value.height }

  if (!isMobile.value && geom.value.customized) {
    const b = bubbleRect()
    interacting.value = true
    animRect.value = b
    agentStore.setOpen(true)
    scheduleDoubleRaf(() => {
      interacting.value = false
      startMorphTimer(true)
      animRect.value = {
        left: geom.value.left,
        top: geom.value.top,
        width: geom.value.width,
        height: geom.value.height,
      }
    })
  } else {
    interacting.value = false
    if (!isMobile.value) startMorphTimer(false)
    agentStore.setOpen(true)
  }
}

function closeWidget() {
  if (!agentStore.open) return
  cancelPendingAnimFrames()
  interacting.value = false
  closeAllPopovers()

  if (!isMobile.value && geom.value.customized) {
    fixedFrameSize.value = { width: geom.value.width, height: geom.value.height }
    const b = bubbleRect()
    startMorphTimer(true)
    animRect.value = b
    agentStore.setOpen(false)
  } else {
    if (!isMobile.value) {
      fixedFrameSize.value = { width: geom.value.width, height: geom.value.height }
      startMorphTimer(false)
    }
    agentStore.setOpen(false)
  }
}

async function ensureLazyLoaded() {
  const tasks: Promise<unknown>[] = []
  if (!agentStore.configLoaded && !agentStore.configLoading) {
    tasks.push(agentStore.loadConfig())
  }
  if (!agentStore.catalog && !agentStore.catalogLoading) {
    tasks.push(agentStore.loadCatalog())
  }
  if (!agentStore.health || !agentStore.health.running) {
    tasks.push(agentStore.loadHealth())
  }
  if (!agentStore.sessionsLoaded && !agentStore.sessionsLoading) {
    tasks.push(
      agentStore.loadSessions().then(async (list) => {
        if (!agentStore.activeSessionId && list.length) {
          const running = list.find(s => s.running)
          if (running) {
            await agentStore.selectSession(running.id)
          }
        }
      }),
    )
  }
  if (tasks.length) {
    await Promise.all(tasks)
  }
}

watch(
  () => agentStore.open,
  async (open) => {
    if (open) {
      void ensureLazyLoaded()
      await nextTick()
      if (activeDockMode.value === 'confirm') {
        confirmDockRef.value?.focusDock()
      } else if (activeDockMode.value === 'question') {
        questionDockRef.value?.focusDock()
      } else if (
        activeDockMode.value === 'composer'
        && !isMobile.value
        && window.matchMedia('(pointer: fine)').matches
      ) {
        inputBarRef.value?.focusInput()
      }
    } else {
      cancelPendingAnimFrames()
    }
    syncBodyScrollLock()
  },
)

watch(isMobile, () => syncBodyScrollLock())

watch(
  () => [agentStore.config.ui?.window_size, agentStore.configLoaded] as const,
  ([nextPreset, nextLoaded], [prevPreset, prevLoaded]) => {
    if (interacting.value || !nextPreset) return
    const userChangedPreset = Boolean(prevLoaded && nextLoaded && prevPreset !== nextPreset)
    if (geom.value.customized && !userChangedPreset) return
    if (prevPreset === nextPreset && prevLoaded === nextLoaded) return
    const next = defaultOpenRect()
    geom.value = next
    fixedFrameSize.value = { width: next.width, height: next.height }
    if (userChangedPreset) saveGeometry(next)
  },
)

function syncBodyScrollLock() {
  const shouldLock = isMobile.value && agentStore.open
  if (shouldLock && !bodyLocked) {
    lockBodyScroll()
    bodyLocked = true
  } else if (!shouldLock && bodyLocked) {
    unlockBodyScroll()
    bodyLocked = false
  }
}

// ── Header Drag Move ────────────────────────────────────────
let dragState: {
  pointerId: number
  startX: number
  startY: number
  origLeft: number
  origTop: number
  width: number
  height: number
  moved: boolean
} | null = null

function onHeaderPointerDown(event: PointerEvent) {
  if (isMobile.value || !agentStore.open || event.button !== 0) return
  const target = event.target as HTMLElement | null
  if (target?.closest('button, input, a, [data-no-drag]')) return

  const rect = widgetRef.value?.getBoundingClientRect()
  if (!rect) return

  cancelPendingAnimFrames()
  closeAllPopovers()
  animRect.value = null
  morphing.value = false
  if (morphTimer) {
    clearTimeout(morphTimer)
    morphTimer = null
  }

  dragState = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    origLeft: rect.left,
    origTop: rect.top,
    width: rect.width,
    height: rect.height,
    moved: false,
  }
  interacting.value = true
  dragging.value = true
  document.documentElement.classList.add('agent-widget-noselect')
  window.addEventListener('pointermove', onDragMove)
  window.addEventListener('pointerup', onDragEnd)
  window.addEventListener('pointercancel', onDragEnd)
  window.addEventListener('blur', onDragBlur)
}

function onDragMove(event: PointerEvent) {
  if (!dragState || event.pointerId !== dragState.pointerId) return
  const dx = event.clientX - dragState.startX
  const dy = event.clientY - dragState.startY
  if (!dragState.moved && Math.abs(dx) < 3 && Math.abs(dy) < 3) return
  if (!dragState.moved) {
    dragState.moved = true
    lockInteractionCursor('grabbing')
  }

  geom.value = clampRect({
    left: dragState.origLeft + dx,
    top: dragState.origTop + dy,
    width: dragState.width,
    height: dragState.height,
    customized: true,
  })
}

function finishDrag() {
  if (!dragState) return
  const moved = dragState.moved
  dragState = null
  interacting.value = false
  dragging.value = false
  unlockInteractionCursor()
  window.removeEventListener('pointermove', onDragMove)
  window.removeEventListener('pointerup', onDragEnd)
  window.removeEventListener('pointercancel', onDragEnd)
  window.removeEventListener('blur', onDragBlur)
  if (moved) {
    saveGeometry(geom.value)
  }
}

function onDragEnd(event: PointerEvent) {
  if (!dragState || event.pointerId !== dragState.pointerId) return
  finishDrag()
}

function onDragBlur() {
  finishDrag()
}

function onHeaderDblClick(event: MouseEvent) {
  if (isMobile.value) return
  const target = event.target as HTMLElement | null
  if (target?.closest('button, input, a, [data-no-drag]')) return
  if (geom.value.customized) resetGeometry()
}

// ── 8-Direction Resize ──────────────────────────────────────
let resizeState: {
  dir: ResizeDir
  pointerId: number
  startX: number
  startY: number
  origLeft: number
  origTop: number
  origW: number
  origH: number
  handleEl: HTMLElement | null
} | null = null

function onResizePointerDown(dir: ResizeDir, event: PointerEvent) {
  if (isMobile.value || !agentStore.open || event.button !== 0) return
  event.preventDefault()
  event.stopPropagation()
  const rect = widgetRef.value?.getBoundingClientRect()
  if (!rect) return

  cancelPendingAnimFrames()
  closeAllPopovers()
  animRect.value = null
  morphing.value = false
  if (morphTimer) {
    clearTimeout(morphTimer)
    morphTimer = null
  }

  const handleEl = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  if (event.isTrusted && handleEl?.setPointerCapture) {
    try {
      handleEl.setPointerCapture(event.pointerId)
    } catch {
      // ignore synthetic events
    }
  }

  resizeState = {
    dir,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    origLeft: rect.left,
    origTop: rect.top,
    origW: rect.width,
    origH: rect.height,
    handleEl,
  }
  interacting.value = true
  activeResizeDir.value = dir
  lockInteractionCursor(RESIZE_CURSORS[dir])
  window.addEventListener('pointermove', onResizeMove)
  window.addEventListener('pointerup', onResizeEnd)
  window.addEventListener('pointercancel', onResizeEnd)
  window.addEventListener('blur', onResizeBlur)
}

function onResizeMove(event: PointerEvent) {
  if (!resizeState || event.pointerId !== resizeState.pointerId) return
  const { dir, startX, startY, origLeft, origTop, origW, origH } = resizeState
  const { vw, vh, maxW, maxH } = viewportLimits()
  const dx = event.clientX - startX
  const dy = event.clientY - startY

  let left = origLeft
  let top = origTop
  let width = origW
  let height = origH

  if (dir.includes('e')) {
    const availW = Math.min(maxW, vw - origLeft - SAFE_MARGIN)
    width = Math.max(MIN_W, Math.min(origW + dx, availW))
  }
  if (dir.includes('s')) {
    const availH = Math.min(maxH, vh - origTop - SAFE_MARGIN)
    height = Math.max(MIN_H, Math.min(origH + dy, availH))
  }
  if (dir.includes('w')) {
    const rightEdge = origLeft + origW
    const availW = Math.min(maxW, rightEdge - SAFE_MARGIN)
    width = Math.max(MIN_W, Math.min(origW - dx, availW))
    left = rightEdge - width
  }
  if (dir.includes('n')) {
    const bottomEdge = origTop + origH
    const availH = Math.min(maxH, bottomEdge - SAFE_MARGIN)
    height = Math.max(MIN_H, Math.min(origH - dy, availH))
    top = bottomEdge - height
  }

  geom.value = {
    left,
    top,
    width,
    height,
    customized: true,
  }
}

function finishResize() {
  if (!resizeState) return
  const session = resizeState
  resizeState = null
  if (session.handleEl?.hasPointerCapture?.(session.pointerId)) {
    try {
      session.handleEl.releasePointerCapture(session.pointerId)
    } catch {
      // ignore if already released
    }
  }
  interacting.value = false
  activeResizeDir.value = null
  unlockInteractionCursor()
  window.removeEventListener('pointermove', onResizeMove)
  window.removeEventListener('pointerup', onResizeEnd)
  window.removeEventListener('pointercancel', onResizeEnd)
  window.removeEventListener('blur', onResizeBlur)
  fixedFrameSize.value = { width: geom.value.width, height: geom.value.height }
  saveGeometry(geom.value)
}

function onResizeEnd(event: PointerEvent) {
  if (!resizeState || event.pointerId !== resizeState.pointerId) return
  finishResize()
}

function onResizeBlur() {
  finishResize()
}

// ── Workspace Actions ───────────────────────────────────────
const isUnconfigured = computed(() =>
  agentStore.configLoaded
  && !agentStore.isConfigured
  && !(agentStore.health && !agentStore.health.running),
)

const headerTitle = computed(() =>
  isUnconfigured.value
    ? t('agent.title')
    : (agentStore.currentSession?.title?.trim() || t('agent.title')),
)

const effectiveSessionLock = computed(() =>
  isUnconfigured.value ? null : agentStore.currentSessionLock,
)

// 底部 Dock 严格互斥：确认框 > 提问框 > 输入栏（输入栏保持挂载以保留草稿与附件）。
const activeDockMode = computed<'confirm' | 'question' | 'composer'>(() => {
  if (agentStore.activeConfirmation) return 'confirm'
  if (agentStore.activeQuestion) return 'question'
  return 'composer'
})

watch(activeDockMode, (next, prev) => {
  if (next !== 'composer') {
    inputBarRef.value?.closeMenus()
    return
  }
  if ((prev === 'confirm' || prev === 'question') && agentStore.open) {
    void nextTick(() => {
      if (!isMobile.value && window.matchMedia('(pointer: fine)').matches) {
        inputBarRef.value?.focusInput()
      }
    })
  }
})

watch(isUnconfigured, (unconfigured) => {
  if (unconfigured) {
    closeAllPopovers()
    shellRef.value?.layout.closePanel()
  }
})

function onNewSession() {
  closeAllPopovers()
  agentStore.startNewSession()
  if (shellRef.value?.layout.isNarrow.value) {
    shellRef.value.layout.setNarrowView('chat')
  }
  inputBarRef.value?.focusInput()
}

function onSidebarSessionCreated() {
  if (shellRef.value?.layout.isNarrow.value) {
    shellRef.value.layout.setNarrowView('chat')
  }
  inputBarRef.value?.focusInput()
}

function onSidebarToggle(open: boolean) {
  inputBarRef.value?.closeMenus()
  if (open) {
    void agentStore.loadSessions()
  }
}

function onBranchNavigated() {
  if (shellRef.value?.layout.isNarrow.value) {
    shellRef.value.layout.setNarrowView('chat')
  }
}

function onQuickPrompt(promptText: string) {
  inputBarRef.value?.setInputText(promptText, true)
}

function onRestoreInput(draft: { text: string; images?: AgentImageAttachment[] }) {
  inputBarRef.value?.restoreDraft(draft, { focus: true, revokePrevious: true })
}

const revertingMsgId = ref<string | null>(null)

async function onRevertMessage(msg: AgentMessage) {
  if (!msg.entry_id || revertingMsgId.value || agentStore.activeSessionCompacting) return
  const sessionId = agentStore.activeSessionId
  if (!sessionId) return
  const prevDraft = inputBarRef.value?.captureDraftSnapshot() ?? { text: '', attachments: [] }
  revertingMsgId.value = msg.id
  try {
    const res = await agentStore.navigateTree(msg.entry_id, sessionId, { action: 'edit_user' })
    if (!res.ok) {
      if (res.error) toast(res.error, 'error')
      return
    }
    if (agentStore.activeSessionId === sessionId) {
      inputBarRef.value?.restoreDraft(
        { text: res.editorText ?? '', images: res.editorImages ?? [] },
        { focus: true, revokePrevious: false },
      )
      void messageListRef.value?.scrollToBottom(true)
    }
    const prevLeafId = res.prevLeafId
    toast(
      t('agent.message.reverted'),
      'info',
      5000,
      prevLeafId
        ? {
            action: {
              label: t('agent.message.undo'),
              onClick: () => {
                void undoRevert(sessionId, prevLeafId, prevDraft)
              },
            },
          }
        : undefined,
    )
  } finally {
    revertingMsgId.value = null
  }
}

async function undoRevert(
  sessionId: string,
  prevLeafId: string,
  prevDraft: { text: string; attachments: AgentImageAttachment[] },
) {
  if (revertingMsgId.value) return
  revertingMsgId.value = prevLeafId
  try {
    const res = await agentStore.navigateTree(prevLeafId, sessionId, { action: 'switch_branch' })
    if (!res.ok) {
      if (res.error) toast(res.error, 'error')
      return
    }
    if (agentStore.activeSessionId === sessionId) {
      inputBarRef.value?.restoreDraft(
        { text: prevDraft.text, images: prevDraft.attachments },
        { focus: true, revokePrevious: false },
      )
      void messageListRef.value?.scrollToBottom(true)
    }
  } finally {
    revertingMsgId.value = null
  }
}

function onNavigateSettings() {
  closeWidget()
}

function onDropFiles(files: FileList) {
  void inputBarRef.value?.addFiles(files)
}

const lockRefreshing = ref(false)

async function onRefreshLockedSession() {
  if (lockRefreshing.value) return
  lockRefreshing.value = true
  try {
    await agentStore.refreshLockedSession()
  } finally {
    lockRefreshing.value = false
  }
}

function onMessageSent() {
  void messageListRef.value?.scrollToBottom(true)
}

// ── Extension Panel & FileViewerStore Sync ──────────────────
let unregisterFilesPanel: (() => void) | null = null
let unregisterBranchPanel: (() => void) | null = null
let stopFileChanged: (() => void) | null = null

function resolveInvalidationPaths(rawPath: string): string[] {
  const clean = rawPath.trim().replace(/\\/g, '/').replace(/^\.\//, '')
  if (!clean) return []
  const candidates = new Set<string>([rawPath, clean])
  if (clean.startsWith('{workspace}/')) {
    candidates.add(`/workspace/${clean.slice('{workspace}/'.length)}`)
  } else if (!clean.startsWith('/') && !clean.startsWith('{')) {
    candidates.add(`/workspace/${clean}`)
  }
  const suffix = clean.startsWith('/') ? clean : `/${clean}`
  for (const tab of fileViewerStore.tabs) {
    if (tab.kind === 'file' && tab.path && (tab.path === clean || tab.path.endsWith(suffix))) {
      candidates.add(tab.path)
    }
  }
  return [...candidates]
}

watch(
  () => [
    shellRef.value?.layout,
    isUnconfigured.value,
    fileViewerStore.tabCount,
    fileViewerStore.activeTab?.kind,
    agentStore.activeSessionId,
    locale.value,
  ] as const,
  ([layout, unconfigured, tabCount, activeKind, activeSessionId]) => {
    if (!layout) return
    const isReviewOnly = activeKind === 'review' && tabCount === 1
    const filesDef = {
      id: 'files' as const,
      title: isReviewOnly ? t('agent.shell.review_tab') : t('agent.shell.files_tab'),
      icon: (isReviewOnly ? 'edit_note' : 'description') as IconName,
      badge: tabCount,
      defaultWidth: 480,
      order: 10,
      visible: !unconfigured,
    }
    if (!unregisterFilesPanel) {
      unregisterFilesPanel = layout.registerPanel(filesDef)
    } else {
      layout.updatePanel('files', filesDef)
    }

    const branchDef = {
      id: 'branch' as const,
      title: t('agent.shell.branch_tab'),
      icon: 'account_tree' as IconName,
      defaultWidth: 380,
      order: 20,
      visible: !unconfigured && Boolean(activeSessionId),
    }
    if (!unregisterBranchPanel) {
      unregisterBranchPanel = layout.registerPanel(branchDef)
    } else {
      layout.updatePanel('branch', branchDef)
    }
  },
  { immediate: true },
)

watch(
  () => [agentStore.open, fileViewerStore.panelOpen, fileViewerStore.activeTabId, shellRef.value?.layout] as const,
  ([active, storeOpen, _activeTabId, layout], prev) => {
    if (!active || !layout) return
    const prevStoreOpen = prev?.[1] ?? false
    const prevTabId = prev?.[2]
    if (storeOpen && (!prevStoreOpen || _activeTabId !== prevTabId || !layout.isPanelShown.value)) {
      layout.openPanel('files')
    }
  },
  { immediate: true },
)

watch(
  () => [shellRef.value?.layout.isPanelShown.value, shellRef.value?.layout.activePanel.value?.id] as const,
  ([shown, activeId]) => {
    if (!agentStore.open || shown === undefined) return
    const filesShown = Boolean(shown && activeId === 'files')
    if (fileViewerStore.panelOpen !== filesShown) {
      fileViewerStore.setPanelOpen(filesShown)
    }
  },
)

const RESIZE_DIRS: ResizeDir[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']

onMounted(() => {
  mediaQuery?.addEventListener('change', onMediaChange)
  window.addEventListener('resize', clampGeometry)
  if (!agentStore.configLoaded && !agentStore.configLoading) {
    void agentStore.loadConfig()
  }
  agentStore.connectGlobalEvents()
  stopFileChanged = agentStore.onFileChanged((ev) => {
    const paths = resolveInvalidationPaths(ev.path)
    if (paths.length) fileViewerStore.invalidatePaths(paths)
  })
})

onBeforeUnmount(() => {
  stopFileChanged?.()
  stopFileChanged = null
  unregisterFilesPanel?.()
  unregisterFilesPanel = null
  unregisterBranchPanel?.()
  unregisterBranchPanel = null
  agentStore.disconnectGlobalEvents()
  mediaQuery?.removeEventListener('change', onMediaChange)
  window.removeEventListener('resize', clampGeometry)
  window.removeEventListener('pointermove', onDragMove)
  window.removeEventListener('pointerup', onDragEnd)
  window.removeEventListener('pointercancel', onDragEnd)
  window.removeEventListener('blur', onDragBlur)
  window.removeEventListener('pointermove', onResizeMove)
  window.removeEventListener('pointerup', onResizeEnd)
  window.removeEventListener('pointercancel', onResizeEnd)
  window.removeEventListener('blur', onResizeBlur)
  unlockInteractionCursor()
  cancelPendingAnimFrames()
  if (morphTimer) clearTimeout(morphTimer)
  if (bodyLocked) {
    unlockBodyScroll()
    bodyLocked = false
  }
})
</script>

<template>
  <AgentTakeoverOverlay />

  <Teleport to="body">
    <div
      ref="widgetRef"
      class="agent-widget"
      data-agent-takeover-allow
      :class="{
        'is-open': agentStore.open,
        'is-mobile': isMobile,
        'is-interacting': interacting,
        'is-dragging': dragging,
        'is-resizing': activeResizeDir !== null,
        'is-morphing': morphing,
        'is-running': agentStore.hasAnyRunning || agentStore.hasAnyBackgroundTasks,
      }"
      :style="widgetStyle"
    >
      <div class="agent-surface">
        <section
          v-show="agentStore.open || morphing"
          class="agent-panel"
          :class="{
            'is-fixed-size': morphing && !isMobile,
            'is-anchor-tl': geom.customized,
          }"
          :style="panelStyle"
          :inert="!agentStore.open"
          role="dialog"
          :aria-modal="isMobile ? 'true' : 'false'"
          :aria-label="t('agent.title')"
        >
          <AgentWorkspaceShell
            ref="shellRef"
            scope="widget"
            :title="headerTitle"
            :running="agentStore.activeSessionRunning && !isUnconfigured"
            :default-left-open="false"
            :initial-width="geom.width"
            :mobile="isMobile"
            :show-sidebar="!isUnconfigured"
            :show-panel-toggle="!isUnconfigured"
            :panel-unseen="fileViewerStore.unseenCount > 0"
            :draggable-header="!isMobile"
            :session-lock="effectiveSessionLock"
            :lock-refreshing="lockRefreshing"
            :active="agentStore.open"
            @header-pointerdown="onHeaderPointerDown"
            @header-dblclick="onHeaderDblClick"
            @drop-files="onDropFiles"
            @refresh-lock="onRefreshLockedSession"
            @sidebar-toggle="onSidebarToggle"
          >
            <template #sidebar="{ mode, open, mobile: shellMobile, close }">
              <AgentSessionSidebar
                :mode="mode"
                :open="open"
                :mobile="shellMobile"
                :draggable-header="!isMobile"
                @close="close"
                @created="onSidebarSessionCreated"
                @header-pointerdown="onHeaderPointerDown"
                @header-dblclick="onHeaderDblClick"
              />
            </template>

            <template #header-extra="{ mobile: shellMobile }">
              <BaseButton
                v-if="!isUnconfigured"
                :size="shellMobile ? 'md' : 'sm'"
                variant="ghost"
                icon-only
                class="hdr-btn"
                data-no-drag
                :aria-label="t('agent.new_session')"
                @click="onNewSession"
              >
                <MsIcon name="add" size="sm" />
              </BaseButton>

              <BaseButton
                :size="shellMobile ? 'md' : 'sm'"
                variant="ghost"
                icon-only
                class="hdr-btn"
                data-no-drag
                :aria-label="t('agent.minimize')"
                @click="closeWidget"
              >
                <MsIcon name="close_fullscreen" size="sm" />
              </BaseButton>
            </template>

            <template #chat="{ mobile: shellMobile }">
              <AgentMessageList
                ref="messageListRef"
                :active="agentStore.open"
                :mobile="shellMobile"
                :dock-el="chatDockRef"
                :reverting-id="revertingMsgId"
                @quick-prompt="onQuickPrompt"
                @revert="onRevertMessage"
                @navigate-settings="onNavigateSettings"
              />

              <div v-if="!isUnconfigured" ref="chatDockRef" class="agent-chat-dock">
                <AgentBackgroundTasksPill
                  :mobile="shellMobile"
                  @auto-closed="activeDockMode === 'composer' && inputBarRef?.focusInput()"
                />
                <AgentConfirmDock v-if="activeDockMode === 'confirm'" ref="confirmDockRef" :mobile="shellMobile" />
                <AgentQuestionDock v-else-if="activeDockMode === 'question'" ref="questionDockRef" :mobile="shellMobile" />
                <AgentInputBar
                  v-show="activeDockMode === 'composer'"
                  ref="inputBarRef"
                  :mobile="shellMobile"
                  @sent="onMessageSent"
                  @navigate-settings="onNavigateSettings"
                />
              </div>
            </template>

            <template #panel="{ activePanel, narrow, layout }">
              <AgentBranchPanel
                v-if="activePanel?.id === 'branch'"
                :active="layout.isPanelShown.value && activePanel?.id === 'branch'"
                @navigated="onBranchNavigated"
                @restore-input="onRestoreInput"
              />
              <FileViewerPanel
                v-else
                :narrow="narrow"
                :show-collapse="false"
              />
            </template>
          </AgentWorkspaceShell>
        </section>
      </div>

      <!-- Collapsed floating launcher bubble (56x56) -->
      <button
        type="button"
        class="agent-launcher"
        :disabled="agentStore.open"
        :aria-hidden="agentStore.open ? 'true' : undefined"
        :aria-label="t('agent.launcher_label')"
        :title="t('agent.launcher_label')"
        :aria-expanded="agentStore.open"
        @click="openWidget"
      >
        <span
          v-if="!agentStore.open && (agentStore.hasAnyRunning || agentStore.hasAnyBackgroundTasks)"
          class="launcher-running-ring"
          :class="{ 'is-bg-only': !agentStore.hasAnyRunning && agentStore.hasAnyBackgroundTasks }"
          aria-hidden="true"
        />
        <BrandIcon name="pi" variant="mono" size="md" />
        <span
          v-if="!agentStore.open && (agentStore.hasAnyRunning || agentStore.hasAnyBackgroundTasks)"
          class="launcher-running-dot"
          :class="{ 'is-bg-only': !agentStore.hasAnyRunning && agentStore.hasAnyBackgroundTasks }"
          aria-hidden="true"
        />
        <span
          v-if="!agentStore.open && agentStore.unreadCount > 0"
          class="unread-badge"
          :aria-label="t('agent.unread_badge', { count: agentStore.unreadCount })"
        >
          {{ agentStore.unreadCount > 99 ? '99+' : agentStore.unreadCount }}
        </span>
      </button>

      <!-- Desktop 8-direction resize handles (z-index: 30 edges / 32 corners, strictly 10 < 20 < 30..32 < 40 < 50) -->
      <template v-if="agentStore.open && !isMobile">
        <div
          v-for="dir in RESIZE_DIRS"
          :key="dir"
          class="resize-handle"
          :class="[
            `resize-handle--${dir}`,
            dir.length === 2 ? 'resize-handle--corner' : 'resize-handle--edge',
            { 'is-active': activeResizeDir === dir },
          ]"
          aria-hidden="true"
          @pointerdown="onResizePointerDown(dir, $event)"
        />
      </template>
    </div>
  </Teleport>
</template>

<style scoped>
.agent-widget {
  --widget-bottom: max(calc(24px + env(safe-area-inset-bottom)), calc(var(--bottom-obstruction-h, 0px) + 16px));
  --agent-open-w: 860px;
  --agent-open-h: 760px;
  position: fixed;
  right: max(24px, env(safe-area-inset-right));
  bottom: var(--widget-bottom);
  width: 56px;
  height: 56px;
  border-radius: 28px;
  z-index: var(--z-agent-widget, 520);
  box-shadow: 0 6px 20px color-mix(in srgb, var(--ac) 28%, transparent), var(--sh);
  transition:
    width .36s cubic-bezier(.22, 1, .36, 1),
    height .36s cubic-bezier(.22, 1, .36, 1),
    left .36s cubic-bezier(.22, 1, .36, 1),
    top .36s cubic-bezier(.22, 1, .36, 1),
    right .36s cubic-bezier(.22, 1, .36, 1),
    bottom .36s cubic-bezier(.22, 1, .36, 1),
    border-radius .3s ease,
    box-shadow .3s ease;
}

:global([data-theme="light"]) .agent-widget {
  box-shadow:
    0 6px 20px color-mix(in srgb, var(--ac) 24%, transparent),
    0 4px 12px color-mix(in srgb, var(--t1) 10%, transparent);
}

.agent-widget.is-interacting {
  transition: none !important;
}

.agent-widget.is-open:not(.is-mobile) {
  width: var(--agent-open-w);
  height: var(--agent-open-h);
  border-radius: 16px;
  box-shadow: var(--sh);
}

:global([data-theme="light"]) .agent-widget.is-open:not(.is-mobile) {
  box-shadow: 0 12px 32px color-mix(in srgb, var(--t1) 10%, transparent), var(--sh);
}

.agent-widget.is-mobile {
  --widget-bottom: max(calc(16px + env(safe-area-inset-bottom)), calc(var(--bottom-obstruction-h, 0px) + 12px));
  right: max(16px, env(safe-area-inset-right));
  width: 56px;
  height: 56px;
  border-radius: 28px;
}

.agent-widget.is-mobile.is-open {
  left: 0 !important;
  top: 0 !important;
  right: 0 !important;
  bottom: 0 !important;
  width: 100vw !important;
  height: 100dvh !important;
  border-radius: 0 !important;
  box-shadow: none;
  transition: none;
}

.agent-surface {
  position: absolute;
  inset: 0;
  overflow: hidden;
  border-radius: inherit;
  background: var(--ac);
  border: 1px solid color-mix(in srgb, var(--ac2) 55%, transparent);
  transition: background .22s ease, border-color .22s ease;
}

.agent-widget.is-open .agent-surface {
  background: var(--read-bg);
  border-color: color-mix(in srgb, var(--read-bd) 92%, transparent);
}

.agent-widget.is-mobile.is-open .agent-surface {
  border: 0;
}

.agent-panel {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--read-bg);
  color: var(--read-fg);
  opacity: 0;
  transition: opacity .14s ease;
}

.agent-widget.is-open .agent-panel {
  opacity: 1;
  transition: opacity .22s ease .06s;
}

.agent-panel.is-fixed-size {
  position: absolute;
  right: 0;
  bottom: 0;
}

.agent-panel.is-fixed-size.is-anchor-tl {
  right: auto;
  bottom: auto;
  left: 0;
  top: 0;
}

/* Concentric horizontal clearance inside the 16px rounded card so corner resize zones never collide with header buttons. */
.agent-widget:not(.is-mobile) :deep(.shell-header.is-draggable) {
  padding-left: 10px;
  padding-right: 10px;
  touch-action: none;
}

.agent-widget.is-dragging :deep(.shell-header.is-draggable),
.agent-widget.is-dragging :deep(.sidebar-header.is-draggable) {
  cursor: grabbing;
}

:global([data-theme="light"]) .hdr-btn:hover {
  background: var(--bg);
}

.agent-chat-dock {
  position: relative;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

/* ── Launcher Bubble ── */
.agent-launcher {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  border: 0;
  border-radius: inherit;
  padding: 0;
  background: transparent;
  color: var(--t-inv);
  display: grid;
  place-items: center;
  cursor: pointer;
  opacity: 1;
  visibility: visible;
  transition: opacity .15s ease .14s, background .15s ease;
}

.agent-launcher:hover {
  background: color-mix(in srgb, var(--t-inv) 12%, transparent);
}

.agent-widget.is-open .agent-launcher {
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transition: opacity .08s ease, visibility 0s .08s;
}

.launcher-running-ring {
  position: absolute;
  inset: 3px;
  border-radius: 50%;
  border: 1.5px solid transparent;
  border-top-color: color-mix(in srgb, var(--t-inv) 82%, transparent);
  border-right-color: color-mix(in srgb, var(--t-inv) 30%, transparent);
  animation: spin 1.2s linear infinite;
  pointer-events: none;
}

.launcher-running-ring.is-bg-only {
  border-top-color: color-mix(in srgb, var(--t-inv) 52%, transparent);
  border-right-color: color-mix(in srgb, var(--t-inv) 18%, transparent);
  animation-duration: 2.8s;
}

.launcher-running-dot {
  position: absolute;
  bottom: 1px;
  right: 1px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--green);
  border: 2px solid var(--bg2);
  pointer-events: none;
}

.launcher-running-dot.is-bg-only {
  background: var(--ac2, var(--ac));
}

:global([data-theme="light"]) .launcher-running-dot {
  border-color: var(--bg3);
}

.unread-badge {
  position: absolute;
  top: -4px;
  right: -4px;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  border-radius: var(--r-pill);
  border: 2px solid var(--bg2);
  background: var(--red);
  color: var(--t-inv);
  font-size: var(--text-xxs);
  font-weight: 700;
  display: grid;
  place-items: center;
  line-height: 1;
}

:global([data-theme="light"]) .unread-badge {
  border-color: var(--bg3);
}

/* ── 8-direction resize handles: outward-biased halo + L-shaped rounded-corner zones (zero dead zones) ── */
.resize-handle {
  position: absolute;
  z-index: 30;
  touch-action: none;
}

.resize-handle::after {
  content: '';
  position: absolute;
  pointer-events: none;
  opacity: 0;
  transition: opacity .12s ease, box-shadow .12s ease;
}

.agent-widget.is-dragging .resize-handle {
  pointer-events: none;
}

.agent-widget:not(.is-resizing) .resize-handle:hover::after {
  opacity: .55;
}

.resize-handle.is-active::after {
  opacity: .92;
}

/* Edges: -10px outside to +6px inside (16px grab band), meeting corner arms seamlessly at 20px. */
.resize-handle--edge::after {
  background: var(--ac);
  border-radius: 2px;
}

.resize-handle--edge.is-active::after {
  box-shadow: 0 0 6px color-mix(in srgb, var(--ac) 40%, transparent);
}

.resize-handle--n { top: -10px; left: 20px; right: 20px; height: 16px; cursor: ns-resize; }
.resize-handle--n::after { top: 10px; left: 8px; right: 8px; height: 2.5px; }

.resize-handle--s { bottom: -10px; left: 20px; right: 20px; height: 16px; cursor: ns-resize; }
.resize-handle--s::after { bottom: 10px; left: 8px; right: 8px; height: 2.5px; }

.resize-handle--e { right: -10px; top: 20px; bottom: 20px; width: 16px; cursor: ew-resize; }
.resize-handle--e::after { right: 10px; top: 8px; bottom: 8px; width: 2.5px; }

.resize-handle--w { left: -10px; top: 20px; bottom: 20px; width: 16px; cursor: ew-resize; }
.resize-handle--w::after { left: 10px; top: 8px; bottom: 8px; width: 2.5px; }

/*
 * Corners (32x32 at -12px): L-shaped polygon covering [-12..+20] along both edges and [-12..+10] diagonally
 * across the 16px border-radius curve while cutting out the inner header-button quadrant (buttons start at 11px, 8px).
 */
.resize-handle--corner {
  z-index: 32;
  width: 32px;
  height: 32px;
}

.resize-handle--corner::after {
  width: 20px;
  height: 20px;
  box-sizing: border-box;
  border: 0 solid var(--ac);
}

.resize-handle--nw {
  top: -12px;
  left: -12px;
  cursor: nwse-resize;
  clip-path: polygon(0 0, 32px 0, 32px 18px, 22px 18px, 22px 22px, 18px 22px, 18px 32px, 0 32px);
}
.resize-handle--nw::after {
  top: 12px;
  left: 12px;
  border-top-width: 2.5px;
  border-left-width: 2.5px;
  border-top-left-radius: 16px;
}

.resize-handle--ne {
  top: -12px;
  right: -12px;
  cursor: nesw-resize;
  clip-path: polygon(0 0, 32px 0, 32px 32px, 14px 32px, 14px 22px, 10px 22px, 10px 18px, 0 18px);
}
.resize-handle--ne::after {
  top: 12px;
  right: 12px;
  border-top-width: 2.5px;
  border-right-width: 2.5px;
  border-top-right-radius: 16px;
}

.resize-handle--sw {
  bottom: -12px;
  left: -12px;
  cursor: nesw-resize;
  clip-path: polygon(0 0, 18px 0, 18px 10px, 22px 10px, 22px 14px, 32px 14px, 32px 32px, 0 32px);
}
.resize-handle--sw::after {
  bottom: 12px;
  left: 12px;
  border-bottom-width: 2.5px;
  border-left-width: 2.5px;
  border-bottom-left-radius: 16px;
}

.resize-handle--se {
  bottom: -12px;
  right: -12px;
  cursor: nwse-resize;
  clip-path: polygon(14px 0, 32px 0, 32px 32px, 0 32px, 0 14px, 10px 14px, 10px 10px, 14px 10px);
}
.resize-handle--se::after {
  bottom: 12px;
  right: 12px;
  border-bottom-width: 2.5px;
  border-right-width: 2.5px;
  border-bottom-right-radius: 16px;
}

@media (prefers-reduced-motion: reduce) {
  .agent-widget,
  .agent-surface,
  .agent-panel,
  .agent-launcher,
  .launcher-running-ring {
    transition: none;
    animation: none;
  }
}
</style>

<style>
.agent-widget-noselect,
.agent-widget-noselect * {
  user-select: none !important;
  -webkit-user-select: none !important;
}

.agent-widget-cursor-lock,
.agent-widget-cursor-lock * {
  cursor: var(--agent-drag-cursor) !important;
}
</style>
