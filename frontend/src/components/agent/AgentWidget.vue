<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import MsIcon from '@/components/ui/MsIcon.vue'
import BrandIcon from '@/components/ui/BrandIcon.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { lockBodyScroll, unlockBodyScroll } from '@/components/ui/BaseModal.vue'
import { useAgentStore } from '@/stores/agent'
import { resolveAgentFontSizePx, resolveAgentWindowSize } from '@/utils/agentConfig'
import AgentBranchPanel from './AgentBranchPanel.vue'
import AgentInputBar from './AgentInputBar.vue'
import AgentMessageList from './AgentMessageList.vue'
import AgentSessionDrawer from './AgentSessionDrawer.vue'
import AgentTakeoverOverlay from './AgentTakeoverOverlay.vue'
import { AGENT_MODAL_HOST_KEY } from './agentMarkdownContext'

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

const { t } = useI18n({ useScope: 'global' })
const agentStore = useAgentStore()

const widgetRef = ref<HTMLElement | null>(null)
const agentBodyRef = ref<HTMLElement | null>(null)
const messageListRef = ref<InstanceType<typeof AgentMessageList> | null>(null)
const inputBarRef = ref<InstanceType<typeof AgentInputBar> | null>(null)

provide(AGENT_MODAL_HOST_KEY, agentBodyRef)

const drawerOpen = ref(false)
const branchOpen = ref(false)
const interacting = ref(false)
const morphing = ref(false)
const panelDragOver = ref(false)
let panelDragDepth = 0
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

// ── 移动端检测 ─────────────────────────────────────────────
const mediaQuery = typeof window !== 'undefined'
  ? window.matchMedia('(max-width: 600px), (max-width: 1000px) and (pointer: coarse)')
  : null
const isMobile = ref(Boolean(mediaQuery?.matches))

function onMediaChange() {
  isMobile.value = Boolean(mediaQuery?.matches)
  if (!isMobile.value) clampGeometry()
}

// ── 几何尺寸与持久化 ───────────────────────────────────────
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
  drawerOpen.value = false
  branchOpen.value = false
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
    // 先锁定当前 left/top 像素位置，下一帧平滑插值至默认右下角，避免 left↔right 切换瞬移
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

// 展开/收起过渡期间固定内容层宽高，防文字折行抖动；过渡结束后自适应容器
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
    // 自定义位置时：先将起点置于气泡位置，双 rAF 确保浏览器提交初始帧后再平滑展开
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
  panelDragDepth = 0
  panelDragOver.value = false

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

// ── 懒加载逻辑 ─────────────────────────────────────────────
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
      if (!isMobile.value && window.matchMedia('(pointer: fine)').matches) {
        inputBarRef.value?.focusInput()
      }
    } else {
      cancelPendingAnimFrames()
      panelDragDepth = 0
      panelDragOver.value = false
    }
    syncBodyScrollLock()
  },
)

watch(isMobile, () => syncBodyScrollLock())

watch(
  () => agentStore.config.ui?.window_size,
  () => {
    if (!geom.value.customized && !interacting.value) {
      const next = defaultOpenRect()
      geom.value = next
      fixedFrameSize.value = { width: next.width, height: next.height }
    }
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

// ── 标题栏拖拽 ─────────────────────────────────────────────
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
  document.documentElement.classList.add('agent-widget-noselect')
  window.addEventListener('pointermove', onDragMove)
  window.addEventListener('pointerup', onDragEnd)
  window.addEventListener('pointercancel', onDragEnd)
}

function onDragMove(event: PointerEvent) {
  if (!dragState || event.pointerId !== dragState.pointerId) return
  const dx = event.clientX - dragState.startX
  const dy = event.clientY - dragState.startY
  if (!dragState.moved && Math.abs(dx) < 3 && Math.abs(dy) < 3) return
  dragState.moved = true

  geom.value = clampRect({
    left: dragState.origLeft + dx,
    top: dragState.origTop + dy,
    width: dragState.width,
    height: dragState.height,
    customized: true,
  })
}

function onDragEnd(event: PointerEvent) {
  if (!dragState || event.pointerId !== dragState.pointerId) return
  const moved = dragState.moved
  dragState = null
  interacting.value = false
  document.documentElement.classList.remove('agent-widget-noselect')
  window.removeEventListener('pointermove', onDragMove)
  window.removeEventListener('pointerup', onDragEnd)
  window.removeEventListener('pointercancel', onDragEnd)
  if (moved) {
    saveGeometry(geom.value)
  }
}

function onHeaderDblClick(event: MouseEvent) {
  if (isMobile.value) return
  const target = event.target as HTMLElement | null
  if (target?.closest('button, input, a, [data-no-drag]')) return
  if (geom.value.customized) resetGeometry()
}

// ── 八向缩放 ───────────────────────────────────────────────
let resizeState: {
  dir: ResizeDir
  pointerId: number
  startX: number
  startY: number
  origLeft: number
  origTop: number
  origW: number
  origH: number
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

  resizeState = {
    dir,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    origLeft: rect.left,
    origTop: rect.top,
    origW: rect.width,
    origH: rect.height,
  }
  interacting.value = true
  document.documentElement.classList.add('agent-widget-noselect')
  window.addEventListener('pointermove', onResizeMove)
  window.addEventListener('pointerup', onResizeEnd)
  window.addEventListener('pointercancel', onResizeEnd)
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

function onResizeEnd(event: PointerEvent) {
  if (!resizeState || event.pointerId !== resizeState.pointerId) return
  resizeState = null
  interacting.value = false
  document.documentElement.classList.remove('agent-widget-noselect')
  window.removeEventListener('pointermove', onResizeMove)
  window.removeEventListener('pointerup', onResizeEnd)
  window.removeEventListener('pointercancel', onResizeEnd)
  fixedFrameSize.value = { width: geom.value.width, height: geom.value.height }
  saveGeometry(geom.value)
}

// ── 全窗口拖放图片 ─────────────────────────────────────────
function hasDraggedFiles(event: DragEvent): boolean {
  return Boolean(event.dataTransfer?.types?.includes('Files'))
}

function onPanelDragEnter(event: DragEvent) {
  if (!hasDraggedFiles(event)) return
  panelDragDepth += 1
  panelDragOver.value = true
}

function onPanelDragOver(event: DragEvent) {
  if (!hasDraggedFiles(event)) return
  event.preventDefault()
  if (event.dataTransfer) {
    event.dataTransfer.dropEffect = 'copy'
  }
}

function onPanelDragLeave(event: DragEvent) {
  if (!hasDraggedFiles(event) && panelDragDepth === 0) return
  panelDragDepth = Math.max(0, panelDragDepth - 1)
  if (panelDragDepth === 0) {
    panelDragOver.value = false
  }
}

function onPanelDrop(event: DragEvent) {
  if (!hasDraggedFiles(event)) return
  event.preventDefault()
  panelDragDepth = 0
  panelDragOver.value = false
  const files = event.dataTransfer?.files
  if (files?.length) {
    void inputBarRef.value?.addFiles(files)
  }
}

// ── 标题栏交互动作 ─────────────────────────────────────────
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

const showBranchButton = computed(() => {
  if (isUnconfigured.value || !agentStore.activeSessionId || agentStore.currentSessionLock) return false
  if (agentStore.treeNodes.length > 1) return true
  if (agentStore.treeNodes.some(n => n.children_count > 1)) return true
  return agentStore.messages.length > 1
})

watch(isUnconfigured, (unconfigured) => {
  if (unconfigured) closeAllPopovers()
})

watch(showBranchButton, (visible) => {
  if (!visible) branchOpen.value = false
})

async function onNewSession() {
  closeAllPopovers()
  await agentStore.createSession()
  inputBarRef.value?.focusInput()
}

function onDrawerSessionCreated() {
  inputBarRef.value?.focusInput()
}

function toggleDrawer() {
  branchOpen.value = false
  inputBarRef.value?.closeMenus()
  drawerOpen.value = !drawerOpen.value
  if (drawerOpen.value) {
    void agentStore.loadSessions()
  }
}

function toggleBranch() {
  drawerOpen.value = false
  inputBarRef.value?.closeMenus()
  branchOpen.value = !branchOpen.value
}

function onQuickPrompt(promptText: string) {
  inputBarRef.value?.setInputText(promptText, true)
}

function onRestoreInput(text: string) {
  inputBarRef.value?.setInputText(text, true)
}

function onNavigateSettings() {
  if (isMobile.value) {
    closeWidget()
  }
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

const RESIZE_DIRS: ResizeDir[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']

onMounted(() => {
  mediaQuery?.addEventListener('change', onMediaChange)
  window.addEventListener('resize', clampGeometry)
  if (!agentStore.configLoaded && !agentStore.configLoading) {
    void agentStore.loadConfig()
  }
})

onBeforeUnmount(() => {
  mediaQuery?.removeEventListener('change', onMediaChange)
  window.removeEventListener('resize', clampGeometry)
  window.removeEventListener('pointermove', onDragMove)
  window.removeEventListener('pointerup', onDragEnd)
  window.removeEventListener('pointercancel', onDragEnd)
  window.removeEventListener('pointermove', onResizeMove)
  window.removeEventListener('pointerup', onResizeEnd)
  window.removeEventListener('pointercancel', onResizeEnd)
  document.documentElement.classList.remove('agent-widget-noselect')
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
      :class="{
        'is-open': agentStore.open,
        'is-mobile': isMobile,
        'is-interacting': interacting,
        'is-morphing': morphing,
        'is-running': agentStore.hasAnyRunning,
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
          @dragenter="onPanelDragEnter"
          @dragover="onPanelDragOver"
          @dragleave="onPanelDragLeave"
          @drop="onPanelDrop"
        >
          <!-- 极简单行顶栏（42px，空白区可拖动，双击复位） -->
          <header
            class="agent-header"
            :class="{ 'is-mobile': isMobile }"
            @pointerdown="onHeaderPointerDown"
            @dblclick="onHeaderDblClick"
          >
            <div class="header-left">
              <BaseButton
                v-if="!isUnconfigured"
                :size="isMobile ? 'md' : 'sm'"
                variant="ghost"
                icon-only
                :class="['hdr-btn', { 'is-active': drawerOpen }]"
                data-popover-trigger="sessions"
                data-no-drag
                :aria-expanded="drawerOpen"
                :aria-label="t('agent.sessions_btn')"
                :title="t('agent.sessions_btn')"
                @click="toggleDrawer"
              >
                <MsIcon name="menu" size="sm" />
              </BaseButton>

              <button
                v-if="!isUnconfigured"
                type="button"
                class="header-session-title-btn"
                data-popover-trigger="sessions"
                data-no-drag
                :aria-expanded="drawerOpen"
                :aria-label="t('agent.sessions_btn')"
                :title="headerTitle"
                @click="toggleDrawer"
              >
                <span class="header-session-title">{{ headerTitle }}</span>
              </button>
              <span v-else class="header-session-title header-session-title--static">{{ headerTitle }}</span>
            </div>

            <div class="header-right">
              <BaseButton
                v-if="!isUnconfigured"
                :size="isMobile ? 'md' : 'sm'"
                variant="ghost"
                icon-only
                class="hdr-btn"
                :aria-label="t('agent.new_session')"
                @click="onNewSession"
              >
                <MsIcon name="add" size="sm" />
              </BaseButton>

              <BaseButton
                v-if="showBranchButton"
                :size="isMobile ? 'md' : 'sm'"
                variant="ghost"
                icon-only
                :class="['hdr-btn', { 'is-active': branchOpen }]"
                data-popover-trigger="branch"
                :aria-expanded="branchOpen"
                :aria-label="t('agent.tree_btn')"
                @click="toggleBranch"
              >
                <MsIcon name="account_tree" size="sm" />
              </BaseButton>

              <BaseButton
                v-if="!isMobile && geom.customized"
                size="sm"
                variant="ghost"
                icon-only
                class="hdr-btn"
                :aria-label="t('agent.reset_position')"
                @click="resetGeometry"
              >
                <MsIcon name="dock_to_right" size="sm" />
              </BaseButton>

              <BaseButton
                :size="isMobile ? 'md' : 'sm'"
                variant="ghost"
                icon-only
                class="hdr-btn"
                :aria-label="t('agent.minimize')"
                @click="closeWidget"
              >
                <MsIcon name="close_fullscreen" size="sm" />
              </BaseButton>
            </div>
          </header>

          <!-- 主内容区（消息流 + 底部输入盒 + 锚定浮层） -->
          <div ref="agentBodyRef" class="agent-body">
            <div class="agent-body-inner" :inert="Boolean(!isUnconfigured && agentStore.currentSessionLock)">
              <AgentMessageList
                ref="messageListRef"
                :active="agentStore.open"
                :mobile="isMobile"
                @quick-prompt="onQuickPrompt"
                @restore-input="onRestoreInput"
                @navigate-settings="onNavigateSettings"
              />

              <AgentInputBar
                v-if="!isUnconfigured"
                ref="inputBarRef"
                :mobile="isMobile"
                @sent="onMessageSent"
                @navigate-settings="onNavigateSettings"
              />

              <AgentBranchPanel
                v-if="!isUnconfigured"
                :open="branchOpen"
                @close="branchOpen = false"
                @restore-input="onRestoreInput"
              />
            </div>

            <!-- 断线或会话被其他窗口独占时的禁用遮罩（仅提供刷新入口） -->
            <div
              v-if="!isUnconfigured && agentStore.currentSessionLock"
              class="session-lock-overlay"
              role="alert"
            >
              <div class="session-lock-card">
                <MsIcon
                  :name="agentStore.currentSessionLock === 'in_use' ? 'devices' : 'cloud_off'"
                  size="lg"
                  class="session-lock-icon"
                />
                <div class="session-lock-title">
                  {{
                    agentStore.currentSessionLock === 'in_use'
                      ? t('agent.lock.in_use_title')
                      : t('agent.lock.disconnected_title')
                  }}
                </div>
                <div class="session-lock-desc">
                  {{
                    agentStore.currentSessionLock === 'in_use'
                      ? t('agent.lock.in_use_desc')
                      : t('agent.lock.disconnected_desc')
                  }}
                </div>
                <BaseButton
                  variant="primary"
                  size="sm"
                  :loading="lockRefreshing"
                  @click="onRefreshLockedSession"
                >
                  <MsIcon name="refresh" size="sm" />
                  <span>{{ t('agent.lock.refresh_btn') }}</span>
                </BaseButton>
              </div>
            </div>
          </div>

          <!-- 左侧全高滑出会话侧栏（与顶栏同层覆盖，避免叠双层头部） -->
          <AgentSessionDrawer
            :open="drawerOpen"
            :mobile="isMobile"
            @close="drawerOpen = false"
            @created="onDrawerSessionCreated"
          />

          <!-- 全窗口拖放图片覆盖提示 -->
          <Transition name="drop-fade">
            <div v-if="panelDragOver" class="panel-drop-overlay" aria-hidden="true">
              <div class="panel-drop-card">
                <MsIcon name="add_photo_alternate" size="md" />
                <span class="panel-drop-title">{{ t('agent.composer.attach') }}</span>
                <span class="panel-drop-hint">{{ t('common.upload.drop_hint') }}</span>
              </div>
            </div>
          </Transition>
        </section>
      </div>

      <!-- 收起态右下角 56x56 圆形气泡按钮 -->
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
          v-if="!agentStore.open && agentStore.hasAnyRunning"
          class="launcher-running-ring"
          aria-hidden="true"
        />
        <BrandIcon name="pi" variant="mono" size="md" />
        <span
          v-if="!agentStore.open && agentStore.hasAnyRunning"
          class="launcher-running-dot"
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

      <!-- 桌面展开态八向隐形缩放热区（向外延伸 -5px 至 +2px，不遮挡内部滚动条和顶栏按钮） -->
      <template v-if="agentStore.open && !isMobile">
        <div
          v-for="dir in RESIZE_DIRS"
          :key="dir"
          class="resize-handle"
          :class="`resize-handle--${dir}`"
          @pointerdown="onResizePointerDown(dir, $event)"
        />
      </template>
    </div>
  </Teleport>
</template>

<style scoped>
.agent-widget {
  --widget-bottom: max(calc(24px + env(safe-area-inset-bottom)), calc(var(--bottom-obstruction-h, 0px) + 16px));
  --agent-open-w: 540px;
  --agent-open-h: 740px;
  position: fixed;
  right: max(24px, env(safe-area-inset-right));
  bottom: var(--widget-bottom);
  width: 56px;
  height: 56px;
  border-radius: 28px;
  z-index: 950;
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
  background: var(--bg2);
  border-color: color-mix(in srgb, var(--bd) 85%, transparent);
}

:global([data-theme="light"]) .agent-widget.is-open .agent-surface {
  background: var(--bg3);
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
  background: var(--bg2);
  color: var(--t1);
  opacity: 0;
  transition: opacity .14s ease;
}

:global([data-theme="light"]) .agent-panel {
  background: var(--bg3);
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

/* ── 极简单行顶栏（42px） ──────────────────────────────── */
.agent-header {
  flex-shrink: 0;
  min-height: 42px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 8px;
  border-bottom: 1px solid color-mix(in srgb, var(--bd) 55%, transparent);
  background: var(--bg2);
  cursor: grab;
  user-select: none;
}

:global([data-theme="light"]) .agent-header {
  background: var(--bg3);
}

.agent-widget.is-interacting .agent-header {
  cursor: grabbing;
}

.agent-header.is-mobile {
  min-height: calc(46px + env(safe-area-inset-top));
  padding-top: env(safe-area-inset-top);
  cursor: default;
}

.header-left {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 4px;
}

.header-session-title-btn {
  flex: 0 1 auto;
  display: inline-flex;
  align-items: center;
  height: 28px;
  max-width: 100%;
  min-width: 0;
  padding: 0 6px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--t1);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background .14s ease, color .14s ease;
}

.header-session-title-btn:hover {
  background: var(--bg4);
}

:global([data-theme="light"]) .header-session-title-btn:hover {
  background: var(--bg);
}

.header-session-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--t1);
}

.header-session-title--static {
  padding: 0 6px;
}

.header-right {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

:global([data-theme="light"]) .hdr-btn:hover {
  background: var(--bg);
}

.hdr-btn.is-active {
  background: color-mix(in srgb, var(--ac) 12%, transparent);
  color: var(--ac2);
}

:global([data-theme="light"]) .hdr-btn.is-active {
  color: var(--ac);
}

.agent-body {
  flex: 1;
  min-height: 0;
  position: relative;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.agent-body-inner {
  flex: 1;
  min-height: 0;
  position: relative;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.session-lock-overlay {
  position: absolute;
  inset: 0;
  z-index: 30;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: color-mix(in srgb, var(--bg2) 84%, transparent);
  -webkit-backdrop-filter: blur(4px);
  backdrop-filter: blur(4px);
}

.session-lock-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  max-width: 280px;
  padding: 20px 22px;
  border-radius: var(--r-lg);
  border: 1px solid var(--bd);
  background: var(--bg2);
  box-shadow: var(--sh-md);
  text-align: center;
}

:global([data-theme="light"]) .session-lock-card {
  background: var(--bg3);
}

.session-lock-icon {
  color: var(--t3);
  margin-bottom: 2px;
}

.session-lock-title {
  font-size: var(--text-md);
  font-weight: 600;
  color: var(--t1);
}

.session-lock-desc {
  font-size: var(--text-xs);
  line-height: 1.5;
  color: var(--t3);
  margin-bottom: 6px;
}

/* ── 全窗口拖放图片覆盖层 ───────────────────────────────── */
.panel-drop-overlay {
  position: absolute;
  inset: 10px;
  z-index: 35;
  pointer-events: none;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--r-lg);
  border: 1.5px dashed color-mix(in srgb, var(--ac) 75%, transparent);
  background: color-mix(in srgb, var(--bg2) 86%, transparent);
  -webkit-backdrop-filter: blur(4px);
  backdrop-filter: blur(4px);
}

:global([data-theme="light"]) .panel-drop-overlay {
  background: color-mix(in srgb, var(--bg3) 88%, transparent);
}

.panel-drop-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  color: var(--ac2);
  text-align: center;
  padding: 12px 18px;
}

:global([data-theme="light"]) .panel-drop-card {
  color: var(--ac);
}

.panel-drop-title {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--t1);
}

.panel-drop-hint {
  font-size: var(--text-xs);
  color: var(--t3);
}

.drop-fade-enter-active,
.drop-fade-leave-active {
  transition: opacity .14s ease;
}

.drop-fade-enter-from,
.drop-fade-leave-to {
  opacity: 0;
}

/* ── 收起态气泡按钮 ─────────────────────────────────────── */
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

/* ── 八向隐形缩放热区（向外延伸 -5px 至 +2px） ──────────── */
.resize-handle {
  position: absolute;
  z-index: 40;
}

.resize-handle--n { top: -5px; left: 10px; right: 10px; height: 7px; cursor: ns-resize; }
.resize-handle--s { bottom: -5px; left: 10px; right: 10px; height: 7px; cursor: ns-resize; }
.resize-handle--e { right: -5px; top: 10px; bottom: 10px; width: 7px; cursor: ew-resize; }
.resize-handle--w { left: -5px; top: 10px; bottom: 10px; width: 7px; cursor: ew-resize; }

.resize-handle--nw { top: -6px; left: -6px; width: 11px; height: 11px; cursor: nwse-resize; }
.resize-handle--ne { top: -6px; right: -6px; width: 11px; height: 11px; cursor: nesw-resize; }
.resize-handle--sw { bottom: -6px; left: -6px; width: 11px; height: 11px; cursor: nesw-resize; }
.resize-handle--se { bottom: -6px; right: -6px; width: 11px; height: 11px; cursor: nwse-resize; }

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
</style>
