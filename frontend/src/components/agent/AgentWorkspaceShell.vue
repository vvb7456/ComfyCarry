<script setup lang="ts">
import { computed, onBeforeUnmount, provide, ref, useSlots, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { MarkdownProvider } from 'vue-stream-markdown'
import MsIcon from '@/components/ui/MsIcon.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import type { IconName } from '@/config/icon-codepoints'
import { useEscapeLayer } from '@/composables/useEscapeStack'
import { useTheme } from '@/composables/useTheme'
import { createLeanCodeExtension } from '@/utils/shikiCodeExtension'
import {
  LEFT_SIDEBAR_MAX,
  LEFT_SIDEBAR_MIN,
  RIGHT_PANEL_MAX,
  RIGHT_PANEL_MIN,
  holdLandingWidth,
  provideAgentShellLayout,
  type AgentExtensionPanelDef,
  type AgentExtensionPanelId,
  type AgentShellLayoutContext,
  type AgentShellScope,
} from '@/composables/agent/useAgentShellLayout'
import { AGENT_MODAL_HOST_KEY } from './agentMarkdownContext'

defineOptions({ name: 'AgentWorkspaceShell' })

defineSlots<{
  sidebar?: (props: {
    mode: 'squeeze' | 'drawer'
    open: boolean
    narrow: boolean
    mobile: boolean
    close: () => void
  }) => unknown
  'header-title'?: () => unknown
  'header-extra'?: (props: {
    layout: AgentShellLayoutContext
    narrow: boolean
    wide: boolean
    mobile: boolean
  }) => unknown
  chat?: (props: {
    layout: AgentShellLayoutContext
    narrow: boolean
    wide: boolean
    mobile: boolean
  }) => unknown
  panel?: (props: {
    layout: AgentShellLayoutContext
    activePanel: AgentExtensionPanelDef | null
    panels: AgentExtensionPanelDef[]
    narrow: boolean
    wide: boolean
    mobile: boolean
    close: () => void
  }) => unknown
}>()

const props = withDefaults(defineProps<{
  scope: AgentShellScope
  title: string
  running?: boolean
  defaultLeftOpen?: boolean
  defaultRightOpen?: boolean
  initialWidth?: number
  mobile?: boolean
  showSidebar?: boolean
  showPanelToggle?: boolean
  panelFallbackTitle?: string
  panelFallbackIcon?: IconName
  panelFallbackBadge?: number
  panelUnseen?: boolean
  draggableHeader?: boolean
  sessionLock?: 'in_use' | 'disconnected' | null
  lockRefreshing?: boolean
  acceptDropFiles?: boolean
  active?: boolean
}>(), {
  mobile: false,
  running: false,
  showSidebar: true,
  showPanelToggle: true,
  panelFallbackIcon: 'layers',
  panelFallbackBadge: 0,
  panelUnseen: false,
  draggableHeader: false,
  sessionLock: null,
  lockRefreshing: false,
  acceptDropFiles: true,
  active: true,
})

const emit = defineEmits<{
  headerPointerdown: [event: PointerEvent]
  headerDblclick: [event: MouseEvent]
  dropFiles: [files: FileList]
  refreshLock: []
  sidebarToggle: [open: boolean]
}>()

const { t } = useI18n({ useScope: 'global' })
const { isDark } = useTheme()
const slots = useSlots()

const markdownExtensions = {
  code: createLeanCodeExtension(),
}

const shellRootRef = ref<HTMLElement | null>(null)
const stageRef = ref<HTMLElement | null>(null)
const chatBodyRef = ref<HTMLElement | null>(null)
const chatHoldRef = ref<HTMLElement | null>(null)
const leftAsideRef = ref<HTMLElement | null>(null)
const rightAsideRef = ref<HTMLElement | null>(null)
const sidebarToggleBtnRef = ref<HTMLElement | null>(null)
const panelToggleBtnRef = ref<HTMLElement | null>(null)

// Mount contained markdown modals on .shell-stage so maximize works from both Chat and FileViewer even in narrow mode.
provide(AGENT_MODAL_HOST_KEY, stageRef)

const layout = provideAgentShellLayout({
  scope: props.scope,
  defaultLeftOpen: props.defaultLeftOpen,
  defaultRightOpen: props.defaultRightOpen,
  initialWidth: props.initialWidth,
  containerRef: shellRootRef,
  mobile: () => props.mobile,
})

holdLandingWidth(chatHoldRef, layout.chatHoldWidth, layout.isFlightActive)

const hasPanelSlot = computed(() => Boolean(slots.panel))
const effectiveMobile = computed(() => props.mobile || layout.isMobileViewport.value)

useEscapeLayer({
  priority: 'session-drawer',
  enabled: () => props.active && props.showSidebar && layout.isNarrow.value && layout.narrowSidebarOpen.value,
  elements: () => [leftAsideRef.value],
  onEscape: () => {
    layout.closeSidebar()
  },
})

useEscapeLayer({
  priority: 'panel',
  enabled: () => props.active && hasPanelSlot.value && layout.isNarrow.value && layout.isPanelShown.value,
  elements: () => [rightAsideRef.value],
  onEscape: () => {
    layout.closePanel()
  },
})

const resolvedPanelBadge = computed(() => {
  if (layout.visiblePanels.value.length > 0) return layout.totalPanelBadge.value
  return props.panelFallbackBadge ?? 0
})

// Wide mode: permanently pin a single right-panel toggle in the top header (OpenCode SessionReviewToggle pattern).
// Narrow mode: hide the header toggle because MobileViewTabs right below is the sole view switcher (no duplicate buttons).
const showHeaderPanelToggle = computed(() =>
  props.showPanelToggle && hasPanelSlot.value && layout.isWide.value,
)

const narrowPanelTabs = computed<AgentExtensionPanelDef[]>(() => {
  if (layout.visiblePanels.value.length > 0) return layout.visiblePanels.value
  if (!hasPanelSlot.value) return []
  return [{
    id: 'files',
    title: props.panelFallbackTitle || t('agent.shell.panel_tab'),
    icon: props.panelFallbackIcon,
    badge: resolvedPanelBadge.value,
  }]
})

const showNarrowTabs = computed(() =>
  props.showPanelToggle && layout.isNarrow.value && narrowPanelTabs.value.length > 0,
)

const showMultiPanelBar = computed(() =>
  layout.isWide.value && layout.visiblePanels.value.length > 1,
)

const panelToggleTitle = computed(() => t('agent.shell.toggle_panel'))

const chatTabLabel = computed(() => t('agent.shell.chat_tab'))

const leftAsideStyle = computed<Record<string, string> | undefined>(() => {
  if (!layout.isWide.value) return undefined
  return {
    width: layout.leftOpen.value ? `${layout.effectiveLeftWidth.value}px` : '0px',
  }
})

const leftInnerStyle = computed<Record<string, string> | undefined>(() => {
  if (!layout.isWide.value) return undefined
  return {
    width: `${layout.lastOpenLeftWidth.value}px`,
  }
})

const rightAsideStyle = computed<Record<string, string> | undefined>(() => {
  if (!layout.isWide.value) return undefined
  return {
    width: layout.rightOpen.value ? `${layout.effectiveRightWidth.value}px` : '0px',
  }
})

const rightInnerStyle = computed<Record<string, string> | undefined>(() => {
  if (!layout.isWide.value) return undefined
  return {
    width: `${layout.lastOpenRightWidth.value}px`,
  }
})

const isRightHidden = computed(() =>
  layout.isWide.value ? layout.rightSettledClosed.value : layout.narrowView.value !== 'panel',
)

const isRightClosed = computed(() =>
  layout.isWide.value ? !layout.rightOpen.value : layout.narrowView.value !== 'panel',
)

function onLeftTransitionEnd(event: TransitionEvent) {
  if (event.target === leftAsideRef.value && event.propertyName === 'width') {
    layout.finishLeftFlight()
  }
}

function onRightTransitionEnd(event: TransitionEvent) {
  if (event.target === rightAsideRef.value && event.propertyName === 'width') {
    layout.finishRightFlight()
  }
}

// Guard closing focus (ported from OpenCode guardClosingFocus) so focus never stays inside a closing/hidden pane.
function evictFocusFrom(container: HTMLElement | null, fallbackWrap: HTMLElement | null) {
  const activeEl = document.activeElement
  if (!(activeEl instanceof HTMLElement) || !container?.contains(activeEl)) return
  const target = fallbackWrap?.querySelector<HTMLElement>('button') ?? fallbackWrap
  if (target && typeof target.focus === 'function' && target.tabIndex >= 0) {
    target.focus({ preventScroll: true })
  } else {
    activeEl.blur()
  }
}

watch(
  () => layout.isSidebarOpen.value,
  (open) => {
    if (!open) evictFocusFrom(leftAsideRef.value, sidebarToggleBtnRef.value)
  },
)

watch(
  () => layout.isPanelShown.value,
  (shown) => {
    if (!shown) evictFocusFrom(rightAsideRef.value, panelToggleBtnRef.value)
  },
)

function onToggleSidebar() {
  layout.toggleSidebar()
  emit('sidebarToggle', layout.isSidebarOpen.value)
}

function onTogglePanel() {
  layout.togglePanel()
}

function onSelectNarrowTab(panelId: AgentExtensionPanelId) {
  layout.setNarrowView('panel', panelId)
}

function onHeaderPointerDown(event: PointerEvent) {
  if (props.draggableHeader && !effectiveMobile.value) {
    emit('headerPointerdown', event)
  }
}

function onHeaderDblClick(event: MouseEvent) {
  if (props.draggableHeader && !effectiveMobile.value) {
    emit('headerDblclick', event)
  }
}

// ── File drag & drop overlay (boundary-checked to prevent inner-child flicker) ──
const dragOver = ref(false)
let dragDepth = 0

function hasDraggedFiles(event: DragEvent): boolean {
  return Boolean(event.dataTransfer?.types?.includes('Files'))
}

function resetDragState() {
  dragDepth = 0
  dragOver.value = false
}

function onDragEnter(event: DragEvent) {
  if (!props.acceptDropFiles || !hasDraggedFiles(event)) return
  dragDepth += 1
  dragOver.value = true
}

function onDragOver(event: DragEvent) {
  if (!props.acceptDropFiles || !hasDraggedFiles(event)) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
}

function onDragLeave(event: DragEvent) {
  if (!props.acceptDropFiles) return
  if (!hasDraggedFiles(event) && dragDepth === 0) return
  const related = event.relatedTarget as Node | null
  if (!related || !shellRootRef.value?.contains(related)) {
    resetDragState()
    return
  }
  dragDepth = Math.max(0, dragDepth - 1)
  if (dragDepth === 0) dragOver.value = false
}

function onDrop(event: DragEvent) {
  if (!props.acceptDropFiles || !hasDraggedFiles(event)) return
  event.preventDefault()
  resetDragState()
  const files = event.dataTransfer?.files
  if (files?.length) {
    emit('dropFiles', files)
  }
}

watch(
  () => props.active,
  (isActive) => {
    if (!isActive) resetDragState()
  },
)

onBeforeUnmount(() => {
  resetDragState()
})

defineExpose({
  layout,
  chatBodyRef,
})
</script>

<template>
  <div
    ref="shellRootRef"
    class="agent-shell"
    :class="{
      'is-wide': layout.isWide.value,
      'is-narrow': layout.isNarrow.value,
      'is-mobile': effectiveMobile,
      'is-resizing': layout.isResizing.value,
      'is-flight': layout.isFlightActive.value,
    }"
    @dragenter="onDragEnter"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
  >
    <!-- Narrow-mode backdrop for slide-in session drawer (z-index: 20) -->
    <Transition name="shell-fade">
      <div
        v-if="props.showSidebar && layout.isNarrow.value && layout.narrowSidebarOpen.value"
        class="shell-drawer-backdrop"
        aria-hidden="true"
        @click.stop="layout.closeSidebar()"
      />
    </Transition>

    <!-- Left column: wide = horizontal squeeze sidebar | narrow = slide-in drawer (z-index: 20) -->
    <aside
      v-if="props.showSidebar"
      ref="leftAsideRef"
      class="shell-sidebar"
      :class="{
        'is-squeeze': layout.isWide.value,
        'is-drawer': layout.isNarrow.value,
        'is-open': layout.isSidebarOpen.value,
        'is-settled-closed': layout.leftSettledClosed.value,
      }"
      :style="leftAsideStyle"
      :aria-hidden="!layout.isSidebarOpen.value"
      :inert="!layout.isSidebarOpen.value"
      @transitionend="onLeftTransitionEnd"
    >
      <div
        class="shell-sidebar__clip"
        :class="{ 'is-cv-hidden': layout.leftSettledClosed.value }"
      >
        <div
          class="shell-sidebar__inner"
          :style="leftInnerStyle"
        >
          <slot
            name="sidebar"
            :mode="layout.isWide.value ? 'squeeze' : 'drawer'"
            :open="layout.isSidebarOpen.value"
            :narrow="layout.isNarrow.value"
            :mobile="effectiveMobile"
            :close="layout.closeSidebar"
          />
        </div>
      </div>

      <div
        v-if="layout.isWide.value && layout.leftOpen.value"
        class="shell-resizer shell-resizer--left"
        :class="{ 'is-active': layout.isResizingLeft.value }"
        role="separator"
        aria-orientation="vertical"
        :aria-label="t('agent.shell.resize_sidebar')"
        :aria-valuenow="Math.round(layout.effectiveLeftWidth.value)"
        :aria-valuemin="LEFT_SIDEBAR_MIN"
        :aria-valuemax="LEFT_SIDEBAR_MAX"
        @pointerdown="layout.startResizeLeft"
        @dblclick="layout.resetLeftWidth"
      />
    </aside>

    <!-- Main workspace column: top header + optional narrow view tabs + stage (chat + right extension panel) -->
    <div class="shell-workspace">
      <header
        class="shell-header"
        :class="{
          'is-mobile': effectiveMobile,
          'is-draggable': props.draggableHeader && !effectiveMobile,
        }"
        @pointerdown="onHeaderPointerDown"
        @dblclick="onHeaderDblClick"
      >
        <div class="shell-header__left">
          <span v-if="props.showSidebar" ref="sidebarToggleBtnRef" class="shell-header__btn-wrap">
            <BaseButton
              :size="effectiveMobile ? 'md' : 'sm'"
              variant="ghost"
              icon-only
              :class="['shell-hdr-btn', { 'is-active': layout.isSidebarOpen.value }]"
              data-popover-trigger="sessions"
              data-no-drag
              :aria-expanded="layout.isSidebarOpen.value"
              :aria-label="t('agent.sessions_btn')"
              :title="t('agent.sessions_btn')"
              @click="onToggleSidebar"
            >
              <svg
                v-if="layout.isWide.value"
                class="shell-layout-icon"
                viewBox="0 0 20 20"
                fill="none"
                aria-hidden="true"
              >
                <rect
                  v-if="layout.isSidebarOpen.value"
                  x="2.9"
                  y="3.2"
                  width="5"
                  height="13.6"
                  rx="1"
                  fill="currentColor"
                />
                <rect
                  x="2.9"
                  y="3.2"
                  width="14.2"
                  height="13.6"
                  rx="2"
                  stroke="currentColor"
                  stroke-width="1.4"
                />
                <path d="M7.9 3.2V16.8" stroke="currentColor" stroke-width="1.4" />
              </svg>
              <MsIcon v-else name="menu" size="sm" />
            </BaseButton>
          </span>

          <slot name="header-title">
            <span class="shell-title shell-title--static" :title="props.title">
              {{ props.title }}
            </span>
          </slot>

          <span
            v-if="props.running"
            class="shell-running-indicator"
            role="status"
            :title="t('agent.sessions.running')"
            :aria-label="t('agent.sessions.running')"
          />
        </div>

        <div class="shell-header__right">
          <span v-if="showHeaderPanelToggle" ref="panelToggleBtnRef" class="shell-header__btn-wrap">
            <BaseButton
              :size="effectiveMobile ? 'md' : 'sm'"
              variant="ghost"
              icon-only
              :class="['shell-hdr-btn', 'shell-panel-toggle', { 'is-active': layout.isPanelShown.value }]"
              data-no-drag
              :aria-expanded="layout.isPanelShown.value"
              :aria-label="panelToggleTitle"
              :title="panelToggleTitle"
              @click="onTogglePanel"
            >
              <svg class="shell-layout-icon" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <rect
                  v-if="layout.isPanelShown.value"
                  x="12.1"
                  y="3.2"
                  width="5"
                  height="13.6"
                  rx="1"
                  fill="currentColor"
                />
                <rect
                  x="2.9"
                  y="3.2"
                  width="14.2"
                  height="13.6"
                  rx="2"
                  stroke="currentColor"
                  stroke-width="1.4"
                />
                <path d="M12.1 3.2V16.8" stroke="currentColor" stroke-width="1.4" />
              </svg>
              <span v-if="!layout.isPanelShown.value && resolvedPanelBadge > 0" class="shell-toggle-badge">
                {{ resolvedPanelBadge > 99 ? '99+' : resolvedPanelBadge }}
              </span>
              <span v-if="props.panelUnseen && !layout.isPanelShown.value" class="shell-unseen-dot" aria-hidden="true" />
            </BaseButton>
          </span>

          <slot
            name="header-extra"
            :layout="layout"
            :narrow="layout.isNarrow.value"
            :wide="layout.isWide.value"
            :mobile="effectiveMobile"
          />
        </div>
      </header>

      <!-- Narrow/Mobile OpenCode-style MobileViewTabs switcher -->
      <div
        v-if="showNarrowTabs"
        class="shell-mobile-tabs"
        role="tablist"
        :aria-label="t('agent.shell.view_switcher')"
      >
        <button
          type="button"
          role="tab"
          class="shell-mobile-tab"
          :class="{ 'is-active': layout.narrowView.value === 'chat' }"
          :aria-selected="layout.narrowView.value === 'chat'"
          @click="layout.setNarrowView('chat')"
        >
          <MsIcon name="chat_bubble" size="xs" />
          <span class="shell-mobile-tab__label">{{ chatTabLabel }}</span>
        </button>

        <button
          v-for="panel in narrowPanelTabs"
          :key="panel.id"
          type="button"
          role="tab"
          class="shell-mobile-tab"
          :class="{
            'is-active': layout.narrowView.value === 'panel'
              && (layout.activePanel.value?.id === panel.id || narrowPanelTabs.length === 1),
          }"
          :aria-selected="layout.narrowView.value === 'panel'
            && (layout.activePanel.value?.id === panel.id || narrowPanelTabs.length === 1)"
          @click="onSelectNarrowTab(panel.id)"
        >
          <MsIcon v-if="panel.icon" :name="panel.icon" size="xs" />
          <span class="shell-mobile-tab__label">{{ panel.title }}</span>
          <span v-if="typeof panel.badge === 'number' && panel.badge > 0" class="shell-mobile-tab__badge">
            {{ panel.badge > 99 ? '99+' : panel.badge }}
          </span>
          <span
            v-if="props.panelUnseen && panel.id === 'files' && !(layout.narrowView.value === 'panel' && layout.activePanel.value?.id === 'files')"
            class="shell-mobile-tab__unseen"
            aria-hidden="true"
          />
        </button>
      </div>

      <!-- Stage: Wide = horizontal squeeze [chat | right extension panel]; Narrow = stacked keep-alive views -->
      <MarkdownProvider :extensions="markdownExtensions" :is-dark="isDark">
        <div ref="stageRef" class="shell-stage">
        <!-- Center chat pane: kept alive via v-show in narrow mode to preserve scroll & draft -->
        <div
          v-show="layout.isWide.value || layout.narrowView.value === 'chat'"
          ref="chatBodyRef"
          class="shell-chat-pane"
        >
          <div
            ref="chatHoldRef"
            class="shell-chat-hold"
            :class="{ 'is-holding': layout.chatHoldWidth.value !== null }"
            :inert="Boolean(props.sessionLock)"
          >
            <slot
              name="chat"
              :layout="layout"
              :narrow="layout.isNarrow.value"
              :wide="layout.isWide.value"
              :mobile="effectiveMobile"
            />
          </div>

          <!-- Session lock overlay (z-index: 10) -->
          <div
            v-if="props.sessionLock"
            class="shell-lock-overlay"
            role="alert"
          >
            <div class="shell-lock-card">
              <MsIcon
                :name="props.sessionLock === 'in_use' ? 'devices' : 'cloud_off'"
                size="lg"
                class="shell-lock-icon"
              />
              <div class="shell-lock-title">
                {{
                  props.sessionLock === 'in_use'
                    ? t('agent.lock.in_use_title')
                    : t('agent.lock.disconnected_title')
                }}
              </div>
              <div class="shell-lock-desc">
                {{
                  props.sessionLock === 'in_use'
                    ? t('agent.lock.in_use_desc')
                    : t('agent.lock.disconnected_desc')
                }}
              </div>
              <BaseButton
                variant="primary"
                size="sm"
                :loading="props.lockRefreshing"
                @click="emit('refreshLock')"
              >
                <MsIcon name="refresh" size="sm" />
                <span>{{ t('agent.lock.refresh_btn') }}</span>
              </BaseButton>
            </div>
          </div>
        </div>

        <!-- Right extension panel: mounted once opened, single DOM node across 820px breakpoint -->
        <aside
          v-if="hasPanelSlot && layout.rightHasOpened.value"
          ref="rightAsideRef"
          class="shell-panel"
          :class="{
            'is-squeeze': layout.isWide.value,
            'is-narrow-pane': layout.isNarrow.value,
            'is-open': layout.isPanelShown.value,
            'is-settled-closed': isRightHidden,
          }"
          :style="rightAsideStyle"
          :aria-hidden="isRightClosed"
          :inert="isRightClosed"
          @transitionend="onRightTransitionEnd"
        >
          <div
            v-if="layout.isWide.value && layout.rightOpen.value"
            class="shell-resizer shell-resizer--right"
            :class="{ 'is-active': layout.isResizingRight.value }"
            role="separator"
            aria-orientation="vertical"
            :aria-label="t('agent.shell.resize_panel')"
            :aria-valuenow="Math.round(layout.effectiveRightWidth.value)"
            :aria-valuemin="RIGHT_PANEL_MIN"
            :aria-valuemax="RIGHT_PANEL_MAX"
            @pointerdown="layout.startResizeRight"
            @dblclick="layout.resetRightWidth"
          />

          <div
            class="shell-panel__clip"
            :class="{ 'is-cv-hidden': isRightHidden }"
          >
            <div
              class="shell-panel__inner"
              :style="rightInnerStyle"
            >
              <div v-if="showMultiPanelBar" class="shell-panel-switcher" role="tablist">
                <button
                  v-for="panel in layout.visiblePanels.value"
                  :key="panel.id"
                  type="button"
                  role="tab"
                  class="shell-panel-switcher__btn"
                  :class="{ 'is-active': layout.activePanel.value?.id === panel.id }"
                  :aria-selected="layout.activePanel.value?.id === panel.id"
                  @click="layout.selectPanel(panel.id)"
                >
                  <MsIcon v-if="panel.icon" :name="panel.icon" size="xs" />
                  <span>{{ panel.title }}</span>
                  <span v-if="typeof panel.badge === 'number' && panel.badge > 0" class="shell-panel-switcher__badge">
                    {{ panel.badge > 99 ? '99+' : panel.badge }}
                  </span>
                </button>
              </div>

              <div class="shell-panel__body">
                <slot
                  name="panel"
                  :layout="layout"
                  :active-panel="layout.activePanel.value"
                  :panels="layout.visiblePanels.value"
                  :narrow="layout.isNarrow.value"
                  :wide="layout.isWide.value"
                  :mobile="effectiveMobile"
                  :close="layout.closePanel"
                />
              </div>
            </div>
          </div>
        </aside>
        </div>
      </MarkdownProvider>
    </div>

    <!-- Full-shell drag-and-drop overlay (z-index: 50, highest internal layer) -->
    <Transition name="shell-fade">
      <div v-if="dragOver" class="shell-drop-overlay" aria-hidden="true">
        <div class="shell-drop-card">
          <MsIcon name="upload_file" size="md" />
          <span class="shell-drop-title">{{ t('agent.composer.attach') }}</span>
          <span class="shell-drop-hint">{{ t('common.upload.drop_hint') }}</span>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.agent-shell {
  position: relative;
  display: flex;
  flex-direction: row;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--bg2);
  color: var(--t1);
}

:global([data-theme="light"]) .agent-shell {
  background: var(--bg3);
}

/* ── Left Sidebar: wide squeeze vs narrow slide-in drawer ── */
.shell-drawer-backdrop {
  position: absolute;
  inset: 0;
  z-index: 20;
  background: var(--overlay-light);
}

.shell-sidebar {
  position: relative;
  flex-shrink: 0;
  height: 100%;
  min-height: 0;
}

.shell-sidebar.is-squeeze {
  overflow: visible;
  border-right: 1px solid color-mix(in srgb, var(--bd) 65%, transparent);
  transition:
    width .22s cubic-bezier(.22, 1, .36, 1),
    border-color .18s ease;
}

.shell-sidebar.is-squeeze:not(.is-open) {
  border-right-color: transparent;
}

.agent-shell.is-resizing .shell-sidebar.is-squeeze {
  transition: none;
}

.shell-sidebar.is-squeeze .shell-sidebar__clip {
  position: absolute;
  inset: 0;
  overflow: clip;
  contain: layout style paint;
}

.shell-sidebar.is-squeeze .shell-sidebar__inner {
  position: absolute;
  inset: 0 0 0 auto;
  height: 100%;
}

.shell-sidebar.is-drawer {
  position: absolute;
  inset: 0 auto 0 0;
  z-index: 20;
  width: min(272px, 84%);
  transform: translateX(-100%);
  visibility: hidden;
  border-right: 1px solid color-mix(in srgb, var(--bd) 80%, transparent);
  box-shadow: 12px 0 32px color-mix(in srgb, var(--bg) 55%, transparent);
  transition:
    transform .22s cubic-bezier(.22, 1, .36, 1),
    visibility 0s linear .22s;
}

:global([data-theme="light"]) .shell-sidebar.is-drawer {
  box-shadow: 12px 0 32px color-mix(in srgb, var(--t1) 12%, transparent);
}

.shell-sidebar.is-drawer.is-open {
  transform: translateX(0);
  visibility: visible;
  transition:
    transform .22s cubic-bezier(.22, 1, .36, 1),
    visibility 0s linear 0s;
}

.shell-sidebar.is-drawer .shell-sidebar__clip,
.shell-sidebar.is-drawer .shell-sidebar__inner {
  width: 100%;
  height: 100%;
}

.is-cv-hidden {
  content-visibility: hidden;
}

/* ── Main Workspace Column ── */
.shell-workspace {
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

/* ── Workspace Header (42px) ── */
.shell-header {
  flex-shrink: 0;
  height: 42px;
  min-height: 42px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 8px;
  border-bottom: 1px solid color-mix(in srgb, var(--bd) 55%, transparent);
  background: var(--bg2);
  user-select: none;
}

:global([data-theme="light"]) .shell-header {
  background: var(--bg3);
}

.shell-header.is-draggable {
  cursor: grab;
}

.shell-header.is-mobile {
  height: auto;
  min-height: calc(46px + env(safe-area-inset-top));
  padding-top: env(safe-area-inset-top);
  cursor: default;
}

.shell-header__left {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 4px;
}

.shell-header__right {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.shell-header__btn-wrap {
  display: inline-flex;
  position: relative;
}

.shell-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--t1);
}

.shell-title--static {
  padding: 0 6px;
}

.shell-running-indicator {
  flex-shrink: 0;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 1.5px solid color-mix(in srgb, var(--ac) 26%, transparent);
  border-top-color: var(--ac2);
  animation: spin 0.9s linear infinite;
}

:global([data-theme="light"]) .shell-running-indicator {
  border-top-color: var(--ac);
}

@media (prefers-reduced-motion: reduce) {
  .shell-running-indicator {
    animation: none;
  }
}

:global([data-theme="light"]) .shell-hdr-btn:hover {
  background: var(--bg);
}

.shell-hdr-btn.is-active {
  background: color-mix(in srgb, var(--ac) 12%, transparent);
  color: var(--ac2);
}

:global([data-theme="light"]) .shell-hdr-btn.is-active {
  color: var(--ac);
}

.shell-panel-toggle {
  position: relative;
}

.shell-layout-icon {
  display: block;
  width: 16px;
  height: 16px;
}

.shell-toggle-badge {
  position: absolute;
  top: 1px;
  right: 1px;
  min-width: 14px;
  height: 14px;
  padding: 0 3px;
  border-radius: var(--r-pill);
  background: var(--ac);
  color: var(--t-inv);
  font-size: 9px;
  font-weight: 700;
  font-family: var(--font-tabular);
  line-height: 14px;
  text-align: center;
  pointer-events: none;
}

.shell-unseen-dot {
  position: absolute;
  bottom: 3px;
  right: 3px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--blue);
  pointer-events: none;
}

/* ── Narrow / Mobile View Switcher Tabs (OpenCode MobileViewTabs line variant) ── */
.shell-mobile-tabs {
  flex-shrink: 0;
  display: flex;
  align-items: stretch;
  height: 36px;
  padding: 0 4px;
  border-bottom: 1px solid color-mix(in srgb, var(--bd) 55%, transparent);
  background: var(--bg2);
}

:global([data-theme="light"]) .shell-mobile-tabs {
  background: var(--bg3);
}

.shell-mobile-tab {
  position: relative;
  flex: 1 1 0;
  min-width: 0;
  height: 100%;
  padding: 0 8px;
  border: 0;
  background: transparent;
  color: var(--t2);
  font: inherit;
  font-size: var(--text-xs);
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  cursor: pointer;
  transition: color .14s ease;
}

.shell-mobile-tab::after {
  content: '';
  position: absolute;
  left: 12px;
  right: 12px;
  bottom: 0;
  height: 2px;
  border-radius: 2px 2px 0 0;
  background: transparent;
  transition: background .14s ease;
}

.shell-mobile-tab:hover {
  color: var(--t1);
}

.shell-mobile-tab.is-active {
  color: var(--t1);
  font-weight: 600;
}

.shell-mobile-tab.is-active::after {
  background: var(--ac);
}

:global([data-theme="light"]) .shell-mobile-tab.is-active {
  color: var(--ac);
}

.shell-mobile-tab__label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.shell-mobile-tab__badge {
  flex-shrink: 0;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--ac) 18%, transparent);
  color: var(--ac2);
  font-size: var(--text-xxs);
  font-weight: 600;
  font-family: var(--font-tabular);
  line-height: 16px;
  text-align: center;
}

:global([data-theme="light"]) .shell-mobile-tab__badge {
  color: var(--ac);
}

.shell-mobile-tab__unseen {
  flex-shrink: 0;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--blue);
}

/* ── Stage (Chat + Right Extension Panel) ── */
.shell-stage {
  position: relative;
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: row;
  overflow: hidden;
}

.shell-chat-pane {
  position: relative;
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.shell-chat-hold {
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  width: 100%;
  position: relative;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  container-type: inline-size;
}

/* Single source of truth for timeline, composer, background-task capsule, and confirm/question docks.
   Defined on direct children so cqw resolves against .shell-chat-hold rather than an outer ancestor. */
.shell-chat-hold > :deep(*) {
  --agent-chat-max-w: clamp(780px, 72cqw, 1040px);
}

/* During squeeze open/close flight, hold center content at its landing width so messages do not rewrap per frame. */
.shell-chat-hold.is-holding {
  width: var(--panel-hold-width, 100%);
  max-width: none;
}

/* ── Right Extension Panel: wide squeeze vs narrow stacked pane ── */
.shell-panel {
  position: relative;
  min-height: 0;
  background: var(--bg2);
}

:global([data-theme="light"]) .shell-panel {
  background: var(--bg3);
}

.shell-panel.is-squeeze {
  flex-shrink: 0;
  height: 100%;
  overflow: visible;
  border-left: 1px solid color-mix(in srgb, var(--bd) 65%, transparent);
  transition:
    width .22s cubic-bezier(.22, 1, .36, 1),
    border-color .18s ease;
}

.shell-panel.is-squeeze:not(.is-open) {
  border-left-color: transparent;
}

.agent-shell.is-resizing .shell-panel.is-squeeze {
  transition: none;
}

.shell-panel.is-squeeze .shell-panel__clip {
  position: absolute;
  inset: 0;
  overflow: clip;
  contain: layout style paint;
}

.shell-panel.is-squeeze .shell-panel__inner {
  position: absolute;
  inset: 0 auto 0 0;
  height: 100%;
  display: flex;
  flex-direction: column;
}

.shell-panel.is-narrow-pane {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
}

.shell-panel.is-narrow-pane:not(.is-open) {
  visibility: hidden;
  pointer-events: none;
}

.shell-panel.is-narrow-pane .shell-panel__clip,
.shell-panel.is-narrow-pane .shell-panel__inner {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.shell-panel-switcher {
  flex-shrink: 0;
  display: flex;
  align-items: stretch;
  gap: 2px;
  height: 36px;
  padding: 0 8px;
  border-bottom: 1px solid color-mix(in srgb, var(--bd) 55%, transparent);
  background: var(--bg2);
}

:global([data-theme="light"]) .shell-panel-switcher {
  background: var(--bg3);
}

.shell-panel-switcher__btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 100%;
  padding: 0 10px;
  border: 0;
  background: transparent;
  color: var(--t2);
  font: inherit;
  font-size: var(--text-xs);
  font-weight: 500;
  cursor: pointer;
  transition: color .12s ease;
}

.shell-panel-switcher__btn::after {
  content: '';
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: 0;
  height: 2px;
  border-radius: 2px 2px 0 0;
  background: transparent;
  transition: background .14s ease;
}

.shell-panel-switcher__btn:hover {
  color: var(--t1);
}

.shell-panel-switcher__btn.is-active {
  color: var(--t1);
  font-weight: 600;
}

.shell-panel-switcher__btn.is-active::after {
  background: var(--ac);
}

:global([data-theme="light"]) .shell-panel-switcher__btn.is-active {
  color: var(--ac);
}

.shell-panel-switcher__badge {
  min-width: 15px;
  height: 15px;
  padding: 0 4px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--ac) 20%, transparent);
  font-size: var(--text-xxs);
  font-family: var(--font-tabular);
  line-height: 15px;
  text-align: center;
}

.shell-panel__body {
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

/* ── Horizontal Resize Handles (OpenCode-style 8px hit zone + hover bar) ── */
.shell-resizer {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 8px;
  z-index: 15;
  cursor: col-resize;
  touch-action: none;
}

.shell-resizer::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: 2px;
  transform: translateX(-50%);
  background: transparent;
  transition: background .14s ease;
}

.shell-resizer:hover::after,
.shell-resizer.is-active::after {
  background: color-mix(in srgb, var(--ac) 70%, transparent);
}

.shell-resizer--left {
  right: -4px;
}

.shell-resizer--right {
  left: -4px;
}

/* ── Session Lock Overlay (z-index: 10) ── */
.shell-lock-overlay {
  position: absolute;
  inset: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: color-mix(in srgb, var(--bg2) 84%, transparent);
  -webkit-backdrop-filter: blur(4px);
  backdrop-filter: blur(4px);
}

.shell-lock-card {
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

:global([data-theme="light"]) .shell-lock-card {
  background: var(--bg3);
}

.shell-lock-icon {
  color: var(--t3);
  margin-bottom: 2px;
}

.shell-lock-title {
  font-size: var(--text-md);
  font-weight: 600;
  color: var(--t1);
}

.shell-lock-desc {
  font-size: var(--text-xs);
  line-height: 1.5;
  color: var(--t3);
  margin-bottom: 6px;
}

/* ── Drop Overlay (z-index: 50, highest internal layer) ── */
.shell-drop-overlay {
  position: absolute;
  inset: 10px;
  z-index: 50;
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

:global([data-theme="light"]) .shell-drop-overlay {
  background: color-mix(in srgb, var(--bg3) 88%, transparent);
}

.shell-drop-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  color: var(--ac2);
  text-align: center;
  padding: 12px 18px;
}

:global([data-theme="light"]) .shell-drop-card {
  color: var(--ac);
}

.shell-drop-title {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--t1);
}

.shell-drop-hint {
  font-size: var(--text-xs);
  color: var(--t3);
}

.shell-fade-enter-active,
.shell-fade-leave-active {
  transition: opacity .16s ease;
}

.shell-fade-enter-from,
.shell-fade-leave-to {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .shell-sidebar.is-squeeze,
  .shell-sidebar.is-drawer,
  .shell-panel.is-squeeze,
  .shell-fade-enter-active,
  .shell-fade-leave-active {
    transition: none;
  }
}
</style>
