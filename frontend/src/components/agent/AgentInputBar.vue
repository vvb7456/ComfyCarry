<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { autoUpdate, flip, offset, shift, size, useFloating, type VirtualElement } from '@floating-ui/vue'
import MsIcon from '@/components/ui/MsIcon.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import type { IconName } from '@/config/icon-codepoints'
import { useToast } from '@/composables/useToast'
import { getEscapeStackSize, useEscapeLayer } from '@/composables/useEscapeStack'
import { usePopoverDismiss } from '@/composables/usePopoverDismiss'
import {
  isImeEvent,
  shouldHandlePasteAsAttachment,
  useStopAfterSendGuard,
} from '@/composables/agent/useArrivalGuard'
import { useAgentStore } from '@/stores/agent'
import { findCatalogModel, isMacPlatform } from '@/utils/agentConfig'
import {
  AGENT_MODES,
  getDefaultThinkingLevel,
  getSelectableThinkingLevels,
  type AgentCatalogModel,
  type AgentImageAttachment,
  type AgentMode,
  type AgentQueueMode,
  type AgentSendKey,
  type AgentThinkingLevel,
} from '@/types/agent'
import {
  MAX_ATTACHMENT_BYTES,
  fileToPendingUpload,
  formatAttachmentSize,
  getAttachmentIcon,
  isImageAttachment,
  resolveImageSrc,
  revokeAttachmentPreview,
  revokeAttachmentPreviews,
} from './agentImageUtils'

defineOptions({ name: 'AgentInputBar' })

const props = withDefaults(defineProps<{
  mobile?: boolean
}>(), {
  mobile: false,
})

const emit = defineEmits<{
  sent: []
  navigateSettings: []
}>()

const { t } = useI18n({ useScope: 'global' })
const router = useRouter()
const { toast } = useToast()
const agentStore = useAgentStore()

const MAX_SESSION_DRAFTS = 30

export interface ComposerDraftSnapshot {
  text: string
  attachments: AgentImageAttachment[]
}

interface StoredSessionDraft extends ComposerDraftSnapshot {
  provider: string | null
  model: string | null
  mode: AgentMode | null
  thinking: AgentThinkingLevel | null
}

const text = ref('')
const attachments = ref<AgentImageAttachment[]>([])
const attachmentFingerprints = new WeakMap<AgentImageAttachment, string>()
const sessionDrafts = new Map<string, StoredSessionDraft>()
const stopGuard = useStopAfterSendGuard()
const isMac = isMacPlatform()

function draftKey(sessionId: string | null | undefined): string {
  return sessionId || '__new__'
}

function isEmptyDraft(d: StoredSessionDraft): boolean {
  return !d.text && d.attachments.length === 0 && d.provider === null && d.model === null && d.mode === null && d.thinking === null
}

function saveDraftForKey(key: string, draft: StoredSessionDraft) {
  sessionDrafts.delete(key)
  if (isEmptyDraft(draft)) return
  sessionDrafts.set(key, draft)
  while (sessionDrafts.size > MAX_SESSION_DRAFTS) {
    const oldestKey = sessionDrafts.keys().next().value
    if (oldestKey === undefined) break
    const evicted = sessionDrafts.get(oldestKey)
    sessionDrafts.delete(oldestKey)
    if (evicted?.attachments.length) {
      revokeAttachmentPreviews(evicted.attachments)
    }
  }
}

const queueMode = computed<AgentQueueMode>(() => agentStore.config.queue_mode ?? 'steer')
const sendKey = computed<AgentSendKey>(() => agentStore.config.ui?.send_key ?? 'enter')

const inputPlaceholder = computed(() => {
  if (sendKey.value === 'ctrl_enter') {
    const key = isMac ? '⌘+Enter' : 'Ctrl+Enter'
    return isRunning.value
      ? t('agent.composer.placeholder_running_ctrl_enter', { key })
      : t('agent.composer.placeholder_ctrl_enter', { key })
  }
  return isRunning.value
    ? t('agent.composer.placeholder_running')
    : t('agent.composer.placeholder')
})

const runningSendLabel = computed(() =>
  queueMode.value === 'steer'
    ? t('agent.composer.queued_steer')
    : t('agent.composer.queued_followup'),
)

const textareaRef = ref<HTMLTextAreaElement | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)
let textareaResizeObserver: ResizeObserver | null = null
let lastTextareaWidth = 0

// 未建会话时的本地覆盖偏好（建会话或发送时带上）
const draftProvider = ref<string | null>(null)
const draftModel = ref<string | null>(null)
const draftMode = ref<AgentMode | null>(null)
const draftThinking = ref<AgentThinkingLevel | null>(null)

watch(
  () => agentStore.activeSessionId,
  (nextId, prevId) => {
    if (prevId !== undefined) {
      saveDraftForKey(draftKey(prevId), {
        text: text.value,
        attachments: [...attachments.value],
        provider: draftProvider.value,
        model: draftModel.value,
        mode: draftMode.value,
        thinking: draftThinking.value,
      })
    }
    const nextDraft = sessionDrafts.get(draftKey(nextId))
    text.value = nextDraft?.text ?? ''
    attachments.value = nextDraft ? [...nextDraft.attachments] : []
    draftProvider.value = nextDraft?.provider ?? null
    draftModel.value = nextDraft?.model ?? null
    draftMode.value = nextDraft?.mode ?? null
    draftThinking.value = nextDraft?.thinking ?? null
    contextMenuOpen.value = false
    stopGuard.reset()
    void nextTick(resizeTextarea)
  },
  { flush: 'sync' },
)

const effectiveProvider = computed(() => draftProvider.value ?? agentStore.activeProviderId)
const effectiveModel = computed(() => draftModel.value ?? agentStore.activeModelId)
const effectiveMode = computed<AgentMode>(() => draftMode.value ?? agentStore.activeMode)

const effectiveModelInfo = computed<AgentCatalogModel | null>(() =>
  findCatalogModel(agentStore.catalog, effectiveProvider.value, effectiveModel.value),
)

const selectableThinkingLevels = computed<AgentThinkingLevel[]>(() =>
  getSelectableThinkingLevels(effectiveModelInfo.value),
)

const effectiveThinking = computed<AgentThinkingLevel>(() => {
  const info = effectiveModelInfo.value
  const selectable = selectableThinkingLevels.value
  if (draftThinking.value !== null) {
    if (selectable.length === 0 || selectable.includes(draftThinking.value)) {
      return draftThinking.value
    }
    return getDefaultThinkingLevel(info)
  }
  if (draftModel.value !== null) return getDefaultThinkingLevel(info)
  const current = agentStore.activeThinking
  if (selectable.length > 0 && !selectable.includes(current)) {
    return getDefaultThinkingLevel(info)
  }
  return current
})

const effectiveThinkingLabel = computed(() => {
  if (selectableThinkingLevels.value.length === 0) return ''
  return effectiveThinking.value || ''
})

const modelDisplayName = computed(() => {
  if (effectiveModelInfo.value?.name) return effectiveModelInfo.value.name
  if (effectiveModel.value) return effectiveModel.value
  return t('agent.composer.no_model')
})

const isRunning = computed(() => agentStore.activeSessionRunning)
const hasDraftContent = computed(() => Boolean(text.value.trim() || attachments.value.length > 0))
const canSend = computed(() => hasDraftContent.value)

// ── 模型选择器悬浮菜单（统一使用 @floating-ui/vue） ──────────
const modelMenuOpen = ref(false)
const modelTriggerRef = ref<HTMLButtonElement | null>(null)
const modelMenuRef = ref<HTMLElement | null>(null)
const modelSearchInputRef = ref<HTMLInputElement | null>(null)
const modelListRef = ref<HTMLElement | null>(null)
const modelSearch = ref('')
const activeModelIndex = ref(-1)
const activeSubmenuIndex = ref(-1)
const mobileExpandedModelKey = ref<string | null>(null)

const {
  floatingStyles: modelMenuStyles,
  isPositioned: modelMenuIsPositioned,
  update: updateModelMenuPosition,
} = useFloating(modelTriggerRef, modelMenuRef, {
  open: modelMenuOpen,
  placement: 'top-start',
  strategy: 'fixed',
  transform: false,
  middleware: [
    offset(6),
    flip({
      fallbackPlacements: ['bottom-start', 'top-end', 'bottom-end'],
      padding: 8,
    }),
    shift({
      padding: 8,
    }),
    size({
      padding: 8,
      apply({ availableHeight, elements }) {
        const maxH = Math.max(180, Math.min(380, Math.floor(availableHeight)))
        elements.floating.style.maxHeight = `${maxH}px`
      },
    }),
  ],
  whileElementsMounted: autoUpdate,
})

const modelMenuCombinedStyle = computed(() => {
  const base = modelMenuStyles.value
  if (modelMenuOpen.value && !modelMenuIsPositioned.value) {
    return { ...base, visibility: 'hidden' as const }
  }
  return base
})

const submenuOpen = ref(false)
const submenuModel = ref<AgentCatalogModel | null>(null)
const submenuAnchorRef = ref<HTMLElement | null>(null)
const submenuRef = ref<HTMLElement | null>(null)
let submenuCloseTimer: ReturnType<typeof setTimeout> | null = null
let lastTouchTime = 0

function modelKey(m: Pick<AgentCatalogModel, 'provider' | 'id'>): string {
  return `${m.provider}:${m.id}`
}

function isModelSelected(m: Pick<AgentCatalogModel, 'provider' | 'id'>): boolean {
  return m.id === effectiveModel.value && (!effectiveProvider.value || m.provider === effectiveProvider.value)
}

function getModelThinkingOptions(m: AgentCatalogModel): AgentThinkingLevel[] {
  return getSelectableThinkingLevels(m)
}

const submenuThinkingOptions = computed<AgentThinkingLevel[]>(() =>
  submenuModel.value ? getModelThinkingOptions(submenuModel.value) : [],
)

// 以行高对齐垂直位置、以主菜单左右外缘对齐水平位置，避免子菜单与主菜单内边距或滚动条重叠
const submenuVirtualAnchor = computed<VirtualElement | null>(() => {
  const rowEl = submenuAnchorRef.value
  if (!rowEl) return null
  return {
    contextElement: rowEl,
    getBoundingClientRect() {
      const rowRect = rowEl.getBoundingClientRect()
      const menuRect = modelMenuRef.value?.getBoundingClientRect()
      if (!menuRect) return rowRect
      return {
        x: menuRect.left,
        y: rowRect.top,
        top: rowRect.top,
        bottom: rowRect.bottom,
        left: menuRect.left,
        right: menuRect.right,
        width: menuRect.width,
        height: rowRect.height,
      }
    },
  }
})

const {
  floatingStyles: submenuStyles,
  isPositioned: submenuIsPositioned,
} = useFloating(submenuVirtualAnchor, submenuRef, {
  open: submenuOpen,
  placement: 'right-start',
  strategy: 'fixed',
  transform: false,
  middleware: [
    offset(4),
    flip({
      crossAxis: false,
      fallbackPlacements: ['left-start'],
      fallbackStrategy: 'bestFit',
      padding: 8,
    }),
    shift({
      crossAxis: true,
      padding: 8,
    }),
  ],
  whileElementsMounted: autoUpdate,
})

const submenuCombinedStyle = computed(() => {
  const base = submenuStyles.value
  const depth = Math.max(1, submenuPopover.depth.value)
  return {
    ...base,
    zIndex: `calc(var(--z-popover) + ${depth * 10})`,
    ...(submenuOpen.value && !submenuIsPositioned.value ? { visibility: 'hidden' as const } : {}),
  }
})

function isModelSubmenuOpen(m: AgentCatalogModel): boolean {
  return submenuOpen.value && submenuModel.value !== null && modelKey(submenuModel.value) === modelKey(m)
}

function cancelSubmenuClose() {
  if (submenuCloseTimer !== null) {
    clearTimeout(submenuCloseTimer)
    submenuCloseTimer = null
  }
}

function closeSubmenuImmediate() {
  cancelSubmenuClose()
  submenuOpen.value = false
  activeSubmenuIndex.value = -1
}

function scheduleSubmenuClose() {
  cancelSubmenuClose()
  submenuCloseTimer = setTimeout(() => {
    submenuCloseTimer = null
    submenuOpen.value = false
    activeSubmenuIndex.value = -1
  }, 150)
}

function onSubmenuAfterLeave() {
  if (!submenuOpen.value) {
    submenuModel.value = null
    submenuAnchorRef.value = null
  }
}

function openModelSubmenu(m: AgentCatalogModel, rowEl: HTMLElement | null, highlightCurrent = false) {
  const options = getModelThinkingOptions(m)
  if (!rowEl || options.length === 0) {
    closeSubmenuImmediate()
    return
  }
  cancelSubmenuClose()
  submenuModel.value = m
  submenuAnchorRef.value = rowEl
  submenuOpen.value = true
  if (highlightCurrent) {
    const curIdx = isModelSelected(m) ? options.indexOf(effectiveThinking.value) : -1
    activeSubmenuIndex.value = curIdx >= 0 ? curIdx : 0
  } else {
    activeSubmenuIndex.value = -1
  }
}

function onModelRowTouchStart() {
  lastTouchTime = Date.now()
}

function onModelRowMouseEnter(m: AgentCatalogModel, flatIdx: number, event: MouseEvent) {
  // 触摸点击前浏览器会派发模拟 mouseenter，避免与点击切换子菜单冲突
  if (Date.now() - lastTouchTime < 600) return
  activeModelIndex.value = flatIdx
  if (props.mobile) return
  if (getModelThinkingOptions(m).length > 0) {
    openModelSubmenu(m, event.currentTarget as HTMLElement | null)
  } else if (submenuOpen.value && submenuCloseTimer === null) {
    scheduleSubmenuClose()
  }
}

function onModelRowMouseLeave(m: AgentCatalogModel) {
  if (props.mobile || getModelThinkingOptions(m).length === 0) return
  if (Date.now() - lastTouchTime < 600) return
  scheduleSubmenuClose()
}

function onSubmenuMouseEnter() {
  cancelSubmenuClose()
}

function onSubmenuMouseLeave() {
  scheduleSubmenuClose()
}

function onModelRowClick(m: AgentCatalogModel, event: MouseEvent) {
  const isTouch = Date.now() - lastTouchTime < 600
  const clickedChevron = Boolean((event.target as HTMLElement | null)?.closest('.popover-chevron'))
  const hasThinking = getModelThinkingOptions(m).length > 0
  if (props.mobile && clickedChevron && hasThinking) {
    const key = modelKey(m)
    mobileExpandedModelKey.value = mobileExpandedModelKey.value === key ? null : key
    return
  }
  if (!props.mobile && isTouch && clickedChevron && hasThinking) {
    toggleModelSubmenu(m, event)
    return
  }
  void selectModel(m)
}

function toggleModelSubmenu(m: AgentCatalogModel, event: MouseEvent) {
  cancelSubmenuClose()
  if (isModelSubmenuOpen(m)) {
    closeSubmenuImmediate()
    return
  }
  const btn = event.currentTarget as HTMLElement | null
  const rowEl = (btn?.closest('.popover-item') as HTMLElement | null) ?? btn
  openModelSubmenu(m, rowEl)
}

const groupedConfiguredModels = computed(() => {
  const q = modelSearch.value.trim().toLowerCase()
  const providers = agentStore.catalog?.providers ?? []
  const providerNames = new Map(providers.map(p => [p.id, p.name]))
  const sourceModels = agentStore.configuredModels

  const byProv = new Map<string, AgentCatalogModel[]>()
  for (const m of sourceModels) {
    const provName = providerNames.get(m.provider) || m.provider
    if (
      q
      && !m.name.toLowerCase().includes(q)
      && !m.id.toLowerCase().includes(q)
      && !provName.toLowerCase().includes(q)
      && !m.provider.toLowerCase().includes(q)
    ) {
      continue
    }
    const arr = byProv.get(m.provider) ?? []
    arr.push(m)
    byProv.set(m.provider, arr)
  }

  let flatIndex = 0
  const groups: Array<{
    id: string
    name: string
    models: Array<{ model: AgentCatalogModel; flatIndex: number }>
  }> = []
  for (const [pid, models] of byProv) {
    groups.push({
      id: pid,
      name: providerNames.get(pid) || pid,
      models: models.map((model) => ({ model, flatIndex: flatIndex++ })),
    })
  }
  return groups
})

const flatConfiguredModels = computed<AgentCatalogModel[]>(() =>
  groupedConfiguredModels.value.flatMap(g => g.models.map(item => item.model)),
)

function scrollActiveModelIntoView() {
  const idx = activeModelIndex.value
  if (idx < 0 || !modelListRef.value) return
  const el = modelListRef.value.querySelector<HTMLElement>(`[data-model-idx="${idx}"]`)
  el?.scrollIntoView({ block: 'nearest' })
}

function onModelPopoverKeydown(event: KeyboardEvent) {
  if (isImeEvent(event)) return

  if (submenuOpen.value && submenuModel.value) {
    const opts = submenuThinkingOptions.value
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      event.stopPropagation()
      closeSubmenuImmediate()
      return
    }
    if (event.key === 'ArrowDown' && opts.length > 0) {
      event.preventDefault()
      activeSubmenuIndex.value = activeSubmenuIndex.value < 0
        ? 0
        : (activeSubmenuIndex.value + 1) % opts.length
      return
    }
    if (event.key === 'ArrowUp' && opts.length > 0) {
      event.preventDefault()
      activeSubmenuIndex.value = activeSubmenuIndex.value <= 0
        ? opts.length - 1
        : activeSubmenuIndex.value - 1
      return
    }
    if (event.key === 'Home' && opts.length > 0) {
      event.preventDefault()
      activeSubmenuIndex.value = 0
      return
    }
    if (event.key === 'End' && opts.length > 0) {
      event.preventDefault()
      activeSubmenuIndex.value = opts.length - 1
      return
    }
    if (event.key === 'Enter' && activeSubmenuIndex.value >= 0 && opts[activeSubmenuIndex.value]) {
      event.preventDefault()
      void selectModelThinking(submenuModel.value, opts[activeSubmenuIndex.value]!)
      return
    }
    return
  }

  const list = flatConfiguredModels.value
  if (list.length === 0) return

  const inSearch = event.target === modelSearchInputRef.value

  if (event.key === 'ArrowDown') {
    event.preventDefault()
    activeModelIndex.value = activeModelIndex.value < 0
      ? 0
      : (activeModelIndex.value + 1) % list.length
    void nextTick(scrollActiveModelIntoView)
    return
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    activeModelIndex.value = activeModelIndex.value <= 0
      ? list.length - 1
      : activeModelIndex.value - 1
    void nextTick(scrollActiveModelIntoView)
    return
  }
  if ((event.key === 'Home' || event.key === 'End') && (!inSearch || !modelSearch.value)) {
    event.preventDefault()
    activeModelIndex.value = event.key === 'Home' ? 0 : list.length - 1
    void nextTick(scrollActiveModelIntoView)
    return
  }
  if (event.key === 'ArrowRight' && activeModelIndex.value >= 0) {
    const input = modelSearchInputRef.value
    const cursorAtEnd = !inSearch || !input || input.selectionStart === input.value.length
    if (!cursorAtEnd) return
    const targetModel = list[activeModelIndex.value]
    if (!targetModel || getModelThinkingOptions(targetModel).length === 0) return
    event.preventDefault()
    if (props.mobile) {
      const key = modelKey(targetModel)
      mobileExpandedModelKey.value = mobileExpandedModelKey.value === key ? null : key
    } else {
      const rowEl = modelListRef.value?.querySelector<HTMLElement>(`[data-model-idx="${activeModelIndex.value}"]`) ?? null
      openModelSubmenu(targetModel, rowEl, true)
    }
    return
  }
  if (event.key === 'Enter' && activeModelIndex.value >= 0) {
    if (event.target instanceof Element && event.target.closest('button, a')) return
    const targetModel = list[activeModelIndex.value]
    if (!targetModel) return
    event.preventDefault()
    void selectModel(targetModel)
  }
}

watch(modelSearch, () => {
  if (!modelMenuOpen.value) return
  closeSubmenuImmediate()
  mobileExpandedModelKey.value = null
  activeModelIndex.value = flatConfiguredModels.value.length > 0 ? 0 : -1
})

watch(modelMenuOpen, (open) => {
  if (!open) {
    modelSearch.value = ''
    closeSubmenuImmediate()
    mobileExpandedModelKey.value = null
    activeModelIndex.value = -1
  }
})

const MODE_ICONS: Record<AgentMode, IconName> = {
  default: 'auto_awesome',
  bash: 'terminal',
}
const modeMenuOpen = ref(false)
const modeTriggerRef = ref<HTMLButtonElement | null>(null)
const modeMenuRef = ref<HTMLElement | null>(null)

const {
  floatingStyles: modeMenuStyles,
  isPositioned: modeMenuIsPositioned,
} = useFloating(modeTriggerRef, modeMenuRef, {
  open: modeMenuOpen,
  placement: 'top-end',
  strategy: 'fixed',
  transform: false,
  middleware: [
    offset(6),
    flip({
      fallbackPlacements: ['bottom-end', 'top-start', 'bottom-start'],
      padding: 8,
    }),
    shift({
      padding: 8,
    }),
  ],
  whileElementsMounted: autoUpdate,
})

const modeMenuCombinedStyle = computed(() => {
  const base = modeMenuStyles.value
  if (modeMenuOpen.value && !modeMenuIsPositioned.value) {
    return { ...base, visibility: 'hidden' as const }
  }
  return base
})

// ── 上下文占用圆环与详情浮层（@floating-ui/vue） ────────────
const CONTEXT_RING_RADIUS = 6
const CONTEXT_RING_CIRCUMFERENCE = 2 * Math.PI * CONTEXT_RING_RADIUS

const contextMenuOpen = ref(false)
const contextTriggerRef = ref<HTMLButtonElement | null>(null)
const contextMenuRef = ref<HTMLElement | null>(null)

const {
  floatingStyles: contextMenuStyles,
  isPositioned: contextMenuIsPositioned,
  update: updateContextMenuPosition,
} = useFloating(contextTriggerRef, contextMenuRef, {
  open: contextMenuOpen,
  placement: 'top-end',
  strategy: 'fixed',
  transform: false,
  middleware: [
    offset(6),
    flip({
      fallbackPlacements: ['bottom-end', 'top-start', 'bottom-start'],
      padding: 8,
    }),
    shift({
      padding: 8,
    }),
  ],
  whileElementsMounted: autoUpdate,
})

const contextMenuCombinedStyle = computed(() => {
  const base = contextMenuStyles.value
  if (contextMenuOpen.value && !contextMenuIsPositioned.value) {
    return { ...base, visibility: 'hidden' as const }
  }
  return base
})

function formatCompactCount(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (value < 1000) return String(Math.round(value))
  if (value < 1_000_000) {
    const k = value / 1000
    const formatted = k >= 100 ? Math.round(k).toString() : k.toFixed(1).replace(/\.0$/, '')
    return `${formatted}k`
  }
  return `${(value / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}M`
}

function formatCostUsd(cost: number): string {
  if (!Number.isFinite(cost) || cost <= 0) return ''
  if (cost < 0.0001) return '<$0.0001'
  if (cost < 0.01) return `$${cost.toFixed(4)}`
  if (cost < 1) return `$${cost.toFixed(3)}`
  return `$${cost.toFixed(2)}`
}

function formatSpeed(tps: number): string {
  if (!Number.isFinite(tps) || tps <= 0) return ''
  const rounded = tps >= 100 ? Math.round(tps).toString() : tps.toFixed(1).replace(/\.0$/, '')
  return `${rounded} tok/s`
}

function formatLatencyMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return ''
  if (ms < 1000) return `${Math.round(ms)} ms`
  const sec = ms / 1000
  const formatted = sec >= 10 ? sec.toFixed(1).replace(/\.0$/, '') : sec.toFixed(2).replace(/\.?0+$/, '')
  return `${formatted} s`
}

const effectiveContextWindow = computed(() =>
  agentStore.activeContextUsage?.context_window || effectiveModelInfo.value?.context_window || 0,
)

const contextPercent = computed(() => {
  const usage = agentStore.activeContextUsage
  if (usage) {
    if (typeof usage.percent === 'number' && Number.isFinite(usage.percent)) {
      return Math.min(100, Math.max(0, usage.percent))
    }
    if (typeof usage.tokens === 'number' && Number.isFinite(usage.tokens) && effectiveContextWindow.value > 0) {
      return Math.min(100, Math.max(0, (usage.tokens / effectiveContextWindow.value) * 100))
    }
  }
  return 0
})

const contextPercentLabel = computed(() => {
  const usage = agentStore.activeContextUsage
  if (usage && usage.percent === null && usage.tokens === null) {
    return '—'
  }
  const pct = contextPercent.value
  const rounded = pct > 0 && pct < 1 ? 1 : Math.round(pct)
  return `${rounded}%`
})

const contextTone = computed<'normal' | 'warn' | 'danger'>(() => {
  if (contextPercent.value > 85) return 'danger'
  if (contextPercent.value >= 65) return 'warn'
  return 'normal'
})

const contextDashOffset = computed(() =>
  CONTEXT_RING_CIRCUMFERENCE * (1 - contextPercent.value / 100),
)

const contextTokenSummary = computed(() => {
  const usage = agentStore.activeContextUsage
  const win = effectiveContextWindow.value
  const usedText = usage
    ? (typeof usage.tokens === 'number' ? formatCompactCount(usage.tokens) : '—')
    : '0'
  if (win > 0) {
    return `${usedText} / ${formatCompactCount(win)}`
  }
  return usedText
})

const contextIoSummary = computed(() => {
  const stats = agentStore.activeContextUsage?.stats
  if (!stats) return ''
  if (stats.input_tokens === undefined && stats.output_tokens === undefined) return ''
  const totalInput =
    (stats.input_tokens ?? 0)
    + (stats.cache_read_tokens ?? 0)
    + (stats.cache_write_tokens ?? 0)
  return `${formatCompactCount(totalInput)} / ${formatCompactCount(stats.output_tokens ?? 0)}`
})

const contextCacheHitText = computed(() => {
  const stats = agentStore.activeContextUsage?.stats
  if (!stats) return ''
  const cacheRead = stats.cache_read_tokens ?? 0
  const totalInput =
    (stats.input_tokens ?? 0)
    + cacheRead
    + (stats.cache_write_tokens ?? 0)
  if (totalInput <= 0) return ''
  if (cacheRead <= 0) return '0%'
  const pct = Math.min(100, (cacheRead / totalInput) * 100)
  const pctText = pct >= 10
    ? `${Math.round(pct)}%`
    : `${pct.toFixed(1).replace(/\.0$/, '')}%`
  return `${pctText} (${formatCompactCount(cacheRead)})`
})

const contextSpeedText = computed(() => {
  const tps = agentStore.activeContextUsage?.stats?.tokens_per_second
  return typeof tps === 'number' ? formatSpeed(tps) : ''
})

const contextTtftText = computed(() => {
  const ttft = agentStore.activeContextUsage?.stats?.ttft_ms
  return typeof ttft === 'number' ? formatLatencyMs(ttft) : ''
})

const contextMessageCount = computed(() =>
  agentStore.activeContextUsage?.stats?.message_count ?? agentStore.messages.length,
)

const contextCostText = computed(() => {
  const cost = agentStore.activeContextUsage?.stats?.total_cost ?? 0
  return cost > 0 ? formatCostUsd(cost) : ''
})

const canCompact = computed(() =>
  Boolean(
    agentStore.activeSessionId
    && agentStore.messages.length > 0
    && !isRunning.value
    && !agentStore.activeSessionCompacting,
  ),
)

function closeContextMenu() {
  contextMenuOpen.value = false
}

async function toggleContextMenu() {
  const next = !contextMenuOpen.value
  if (next) {
    closeModelMenu()
    closeModeMenu()
  }
  contextMenuOpen.value = next
  if (next) {
    await nextTick()
    void updateContextMenuPosition()
  }
}

async function onCompactContext() {
  if (!canCompact.value) return
  await agentStore.compactSession()
}

// ── 排队中的插话/追问队列管理（逐条提升/撤回/删除 + 清空） ────
const clearingQueue = ref(false)
const busyQueueId = ref<string | null>(null)

interface DisplayQueuedItem {
  key: string
  id: string
  hasId: boolean
  kind: 'steer' | 'followUp'
  text: string
  imageCount: number
}

const queuedItems = computed<DisplayQueuedItem[]>(() => {
  const q = agentStore.activeQueued
  if (Array.isArray(q.items) && q.items.length > 0) {
    return q.items.map((item) => ({
      key: item.id,
      id: item.id,
      hasId: true,
      kind: item.kind,
      text: item.text,
      imageCount: item.image_count ?? 0,
    }))
  }
  const out: DisplayQueuedItem[] = []
  q.steering.forEach((s, idx) => {
    if (s) out.push({ key: `s-${idx}`, id: '', hasId: false, kind: 'steer', text: s, imageCount: 0 })
  })
  q.follow_up.forEach((f, idx) => {
    if (f) out.push({ key: `f-${idx}`, id: '', hasId: false, kind: 'followUp', text: f, imageCount: 0 })
  })
  return out
})

const showQueuedPanel = computed(() => isRunning.value && queuedItems.value.length > 0)

async function onClearQueue() {
  if (clearingQueue.value) return
  clearingQueue.value = true
  try {
    const ok = await agentStore.clearSessionQueue()
    if (!ok && agentStore.lastError) toast(agentStore.lastError, 'error')
  } finally {
    clearingQueue.value = false
  }
}

async function onPromoteQueueItem(item: DisplayQueuedItem) {
  if (!item.hasId || busyQueueId.value || clearingQueue.value) return
  busyQueueId.value = item.id
  try {
    const res = await agentStore.promoteQueueItem(item.id)
    if (!res.ok && res.error) toast(res.error, 'error')
  } finally {
    busyQueueId.value = null
  }
}

async function onWithdrawQueueItem(item: DisplayQueuedItem) {
  if (!item.hasId || busyQueueId.value || clearingQueue.value) return
  const sourceKey = draftKey(agentStore.activeSessionId)
  busyQueueId.value = item.id
  try {
    const res = await agentStore.removeQueueItem(item.id)
    if (!res.ok) {
      if (res.error) toast(res.error, 'error')
      return
    }
    const restoredText = res.removed?.text ?? ''
    const restoredImages = res.removed?.images ?? []
    if (draftKey(agentStore.activeSessionId) !== sourceKey) {
      const existing = sessionDrafts.get(sourceKey)
      const mergedText = restoredText
        ? (existing?.text.trim() ? `${existing.text}\n${restoredText}` : restoredText)
        : (existing?.text ?? '')
      saveDraftForKey(sourceKey, {
        text: mergedText,
        attachments: [...(existing?.attachments ?? []), ...restoredImages],
        provider: existing?.provider ?? null,
        model: existing?.model ?? null,
        mode: existing?.mode ?? null,
        thinking: existing?.thinking ?? null,
      })
      return
    }
    if (restoredText) {
      text.value = text.value.trim() ? `${text.value}\n${restoredText}` : restoredText
    }
    if (restoredImages.length) {
      attachments.value = [...attachments.value, ...restoredImages]
    }
    await nextTick()
    resizeTextarea()
    textareaRef.value?.focus()
  } finally {
    busyQueueId.value = null
  }
}

async function onRemoveQueueItem(item: DisplayQueuedItem) {
  if (!item.hasId || busyQueueId.value || clearingQueue.value) return
  busyQueueId.value = item.id
  try {
    const res = await agentStore.removeQueueItem(item.id)
    if (!res.ok && res.error) toast(res.error, 'error')
  } finally {
    busyQueueId.value = null
  }
}

function closeModeMenu() {
  modeMenuOpen.value = false
}

function toggleModeMenu() {
  const next = !modeMenuOpen.value
  if (next) {
    closeModelMenu()
    closeContextMenu()
  }
  modeMenuOpen.value = next
}

async function toggleModelMenu() {
  modelMenuOpen.value = !modelMenuOpen.value
  closeSubmenuImmediate()
  if (modelMenuOpen.value) {
    closeModeMenu()
    closeContextMenu()
    modelSearch.value = ''
    mobileExpandedModelKey.value = null
    if (!agentStore.catalog && !agentStore.catalogLoading) {
      void agentStore.loadCatalog()
    }
    const list = flatConfiguredModels.value
    const selectedIdx = list.findIndex(m => isModelSelected(m))
    activeModelIndex.value = selectedIdx >= 0 ? selectedIdx : (list.length > 0 ? 0 : -1)
    await nextTick()
    void updateModelMenuPosition()
    scrollActiveModelIntoView()
    if (!props.mobile && window.matchMedia('(pointer: fine)').matches) {
      modelSearchInputRef.value?.focus()
    }
  }
}

function closeModelMenu() {
  closeSubmenuImmediate()
  modelMenuOpen.value = false
}

function closeMenus() {
  closeModelMenu()
  closeModeMenu()
  closeContextMenu()
}

const modelPopover = usePopoverDismiss({
  enabled: modelMenuOpen,
  elements: () => [modelTriggerRef.value, modelMenuRef.value],
  onDismiss: closeModelMenu,
  provideParent: false,
})

const submenuPopover = usePopoverDismiss({
  enabled: submenuOpen,
  parentId: modelPopover.id,
  elements: () => [submenuAnchorRef.value, submenuRef.value],
  onDismiss: closeSubmenuImmediate,
  provideParent: false,
})

usePopoverDismiss({
  enabled: modeMenuOpen,
  elements: () => [modeTriggerRef.value, modeMenuRef.value],
  onDismiss: closeModeMenu,
  provideParent: false,
})

usePopoverDismiss({
  enabled: contextMenuOpen,
  elements: () => [contextTriggerRef.value, contextMenuRef.value],
  onDismiss: closeContextMenu,
  provideParent: false,
})

useEscapeLayer({
  priority: 'popover',
  enabled: modelMenuOpen,
  elements: () => [modelTriggerRef.value, modelMenuRef.value],
  onEscape: closeModelMenu,
})

useEscapeLayer({
  priority: 'popover',
  enabled: submenuOpen,
  elements: () => [submenuAnchorRef.value, submenuRef.value],
  onEscape: closeSubmenuImmediate,
})

useEscapeLayer({
  priority: 'popover',
  enabled: modeMenuOpen,
  elements: () => [modeTriggerRef.value, modeMenuRef.value],
  onEscape: closeModeMenu,
})

useEscapeLayer({
  priority: 'popover',
  enabled: contextMenuOpen,
  elements: () => [contextTriggerRef.value, contextMenuRef.value],
  onEscape: closeContextMenu,
})

async function selectModel(model: AgentCatalogModel) {
  closeModelMenu()
  const nextThinking = getDefaultThinkingLevel(model)
  if (agentStore.activeSessionId) {
    const ok = await agentStore.updateSessionSettings(agentStore.activeSessionId, {
      provider: model.provider,
      model: model.id,
      thinking: nextThinking,
    })
    if (!ok) {
      toast(agentStore.lastError || t('agent.service.msg.action_failed'), 'error')
    }
  } else {
    draftProvider.value = model.provider
    draftModel.value = model.id
    draftThinking.value = nextThinking
  }
}

async function selectModelThinking(model: AgentCatalogModel, level: AgentThinkingLevel) {
  closeModelMenu()
  if (agentStore.activeSessionId) {
    const ok = await agentStore.updateSessionSettings(agentStore.activeSessionId, {
      provider: model.provider,
      model: model.id,
      thinking: level,
    })
    if (!ok) {
      toast(agentStore.lastError || t('agent.service.msg.action_failed'), 'error')
    }
  } else {
    draftProvider.value = model.provider
    draftModel.value = model.id
    draftThinking.value = level
  }
}

async function selectMode(mode: AgentMode) {
  closeModeMenu()
  if (mode === effectiveMode.value) return
  if (agentStore.activeSessionId) {
    const ok = await agentStore.updateSessionSettings(agentStore.activeSessionId, { mode })
    if (!ok) {
      toast(agentStore.lastError || t('agent.service.msg.action_failed'), 'error')
    }
  } else {
    draftMode.value = mode
  }
}

function goManageModels() {
  closeModelMenu()
  emit('navigateSettings')
  void router.push('/agent')
}

async function computeFileFingerprint(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i]!
    h1 ^= b
    h1 = Math.imul(h1, 0x01000193)
    h2 ^= b
    h2 = Math.imul(h2, 0x85ebca6b)
  }
  return `${file.type}:${file.size}:${(h1 >>> 0).toString(16)}:${(h2 >>> 0).toString(16)}`
}

async function addFiles(files: FileList | File[]) {
  const list = Array.from(files)
  const existingHashes = new Set<string>()
  for (const att of attachments.value) {
    const fp = attachmentFingerprints.get(att)
    if (fp) existingHashes.add(fp)
  }

  for (const file of list) {
    if (file.size <= 0 || file.size > MAX_ATTACHMENT_BYTES) {
      toast(t('agent.composer.image_limit'), 'error')
      continue
    }
    try {
      const fp = await computeFileFingerprint(file)
      if (existingHashes.has(fp)) continue
      existingHashes.add(fp)
      const att = fileToPendingUpload(file)
      attachmentFingerprints.set(att, fp)
      attachments.value.push(att)
    } catch {
      toast(t('agent.composer.image_limit'), 'error')
    }
  }
}

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  if (input.files?.length) {
    void addFiles(input.files)
  }
  input.value = ''
}

function removeAttachment(idx: number) {
  const [removed] = attachments.value.splice(idx, 1)
  revokeAttachmentPreview(removed)
}

function onPaste(event: ClipboardEvent) {
  const clipboard = event.clipboardData
  if (!clipboard || !shouldHandlePasteAsAttachment(clipboard, false)) return

  const files: File[] = []
  for (const item of Array.from(clipboard.items ?? [])) {
    if (item.kind !== 'file') continue
    const file = item.getAsFile()
    if (file) files.push(file)
  }
  if (!files.length) {
    for (const file of Array.from(clipboard.files ?? [])) {
      files.push(file)
    }
  }
  if (files.length) {
    event.preventDefault()
    void addFiles(files)
  }
}

function resizeTextarea() {
  const el = textareaRef.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(el.scrollHeight, 136)}px`
}

watch(text, () => nextTick(resizeTextarea))

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (
      !event.defaultPrevented
      && !event.repeat
      && isRunning.value
      && !modelMenuOpen.value
      && !modeMenuOpen.value
      && !contextMenuOpen.value
      && getEscapeStackSize() === 0
      && !isImeEvent(event)
      && stopGuard.canStop(event.timeStamp)
    ) {
      event.preventDefault()
      void agentStore.abortRun()
    }
    return
  }
  if (event.key !== 'Enter' || isImeEvent(event)) return
  if (sendKey.value === 'ctrl_enter') {
    if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return
  } else {
    if (event.shiftKey || event.altKey) return
  }
  event.preventDefault()
  if (event.repeat) return
  void submitInput(event)
}

async function submitInput(event?: Event) {
  if (!canSend.value) {
    return
  }

  const content = text.value.trim()
  const imgs = [...attachments.value]
  const sourceDraftKey = draftKey(agentStore.activeSessionId)

  if (isRunning.value) {
    text.value = ''
    attachments.value = []
    sessionDrafts.delete(sourceDraftKey)
    await nextTick(resizeTextarea)
    const res = await agentStore.steer(content, queueMode.value, imgs)
    if (!res.ok) {
      if (draftKey(agentStore.activeSessionId) === sourceDraftKey && !text.value.trim() && attachments.value.length === 0) {
        text.value = content
        attachments.value = imgs
        await nextTick(resizeTextarea)
      } else {
        revokeAttachmentPreviews(imgs)
      }
      toast(res.error || 'Failed', 'error')
    } else {
      emit('sent')
    }
    return
  }

  const sendMode = effectiveMode.value
  const sendProvider = effectiveProvider.value || undefined
  const sendModel = effectiveModel.value || undefined
  const sendThinking = effectiveThinking.value
  const savedDraftProvider = draftProvider.value
  const savedDraftModel = draftModel.value
  const savedDraftMode = draftMode.value
  const savedDraftThinking = draftThinking.value

  stopGuard.markSent(event?.timeStamp)
  text.value = ''
  attachments.value = []
  draftProvider.value = null
  draftModel.value = null
  draftMode.value = null
  draftThinking.value = null
  sessionDrafts.delete(sourceDraftKey)
  await nextTick(resizeTextarea)

  emit('sent')
  const res = await agentStore.sendMessage({
    text: content,
    images: imgs,
    mode: sendMode,
    provider: sendProvider,
    model: sendModel,
    thinking: sendThinking,
  })
  if (!res.ok) {
    if (!res.streamStarted) {
      if (draftKey(agentStore.activeSessionId) === sourceDraftKey && !text.value.trim() && attachments.value.length === 0) {
        text.value = content
        attachments.value = imgs
        if (sourceDraftKey === '__new__') {
          draftProvider.value = savedDraftProvider
          draftModel.value = savedDraftModel
          draftMode.value = savedDraftMode
          draftThinking.value = savedDraftThinking
        }
        await nextTick(resizeTextarea)
      } else {
        revokeAttachmentPreviews(imgs)
      }
    }
    if (res.error) {
      toast(res.error, 'error')
    }
  }
}

function onStop(event?: MouseEvent) {
  if (event && !stopGuard.canStop(event.timeStamp)) return
  void agentStore.abortRun()
}

function captureDraftSnapshot(): ComposerDraftSnapshot {
  return {
    text: text.value,
    attachments: [...attachments.value],
  }
}

function restoreDraft(
  draft: { text: string; images?: AgentImageAttachment[] },
  opts?: { focus?: boolean; revokePrevious?: boolean },
) {
  const incoming = draft.images ? [...draft.images] : []
  if (opts?.revokePrevious) {
    const incomingSet = new Set(incoming.map(img => img.preview_url).filter(Boolean))
    for (const prev of attachments.value) {
      if (prev.preview_url && !incomingSet.has(prev.preview_url)) {
        revokeAttachmentPreview(prev)
      }
    }
  }
  text.value = draft.text
  attachments.value = incoming
  void nextTick(() => {
    resizeTextarea()
    if (opts?.focus !== false) textareaRef.value?.focus()
  })
}

function setInputText(val: string, autoFocus = true) {
  text.value = val
  void nextTick(() => {
    resizeTextarea()
    if (autoFocus) textareaRef.value?.focus()
  })
}

function focusInput() {
  textareaRef.value?.focus()
}

defineExpose({ addFiles, setInputText, captureDraftSnapshot, restoreDraft, focusInput, closeMenus })

onMounted(() => {
  resizeTextarea()

  const el = textareaRef.value
  if (el && typeof ResizeObserver !== 'undefined') {
    lastTextareaWidth = el.clientWidth
    textareaResizeObserver = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0
      if (width > 0 && Math.abs(width - lastTextareaWidth) >= 1) {
        lastTextareaWidth = width
        resizeTextarea()
      }
    })
    textareaResizeObserver.observe(el)
  }
})

onBeforeUnmount(() => {
  cancelSubmenuClose()
  textareaResizeObserver?.disconnect()
  textareaResizeObserver = null
  const allAttachments: AgentImageAttachment[] = [...attachments.value]
  for (const draft of sessionDrafts.values()) {
    allAttachments.push(...draft.attachments)
  }
  sessionDrafts.clear()
  revokeAttachmentPreviews(allAttachments)
})
</script>

<template>
  <div
    class="input-wrap"
    :class="{ 'is-mobile': props.mobile }"
  >
    <!-- 运行中排队插话/追问挂接托盘（贴附于输入盒上方） -->
    <div v-if="showQueuedPanel" class="queue-panel" role="status">
      <div v-if="queuedItems.length > 1" class="queue-panel__head">
        <span class="queue-panel__count">
          {{ t('agent.composer.queued_label', { count: queuedItems.length }) }}
        </span>
        <button
          type="button"
          class="queue-panel__clear-all"
          :disabled="clearingQueue || busyQueueId !== null"
          @pointerdown.prevent
          @click="onClearQueue"
        >
          {{ t('agent.composer.clear_queue') }}
        </button>
      </div>

      <div class="queue-panel__list">
        <div
          v-for="item in queuedItems"
          :key="item.key"
          class="queue-item"
          :class="{ 'is-busy': busyQueueId === item.id }"
        >
          <MsIcon
            :name="item.kind === 'steer' ? 'bolt' : 'schedule'"
            size="xxs"
            class="queue-item__icon"
            :class="`is-${item.kind}`"
            :title="item.kind === 'steer' ? t('agent.composer.queued_steer') : t('agent.composer.queued_followup')"
          />
          <span class="queue-item__text" :title="item.text">
            {{ item.text }}
          </span>
          <span v-if="item.imageCount > 0" class="queue-item__img-badge">
            <MsIcon name="attach_file" size="xxs" />
            <span>{{ item.imageCount }}</span>
          </span>

          <div class="queue-item__actions">
            <button
              v-if="item.hasId && item.kind === 'followUp'"
              type="button"
              class="queue-item__btn"
              :disabled="clearingQueue || busyQueueId !== null"
              :title="t('agent.composer.queue_promote')"
              :aria-label="t('agent.composer.queue_promote')"
              @pointerdown.prevent
              @click="onPromoteQueueItem(item)"
            >
              <MsIcon name="arrow_upward" size="xxs" />
            </button>
            <button
              v-if="item.hasId"
              type="button"
              class="queue-item__btn"
              :disabled="clearingQueue || busyQueueId !== null"
              :title="t('agent.composer.queue_withdraw')"
              :aria-label="t('agent.composer.queue_withdraw')"
              @pointerdown.prevent
              @click="onWithdrawQueueItem(item)"
            >
              <MsIcon name="undo" size="xxs" />
            </button>
            <button
              v-if="item.hasId"
              type="button"
              class="queue-item__btn"
              :disabled="clearingQueue || busyQueueId !== null"
              :title="t('agent.composer.queue_remove')"
              :aria-label="t('agent.composer.queue_remove')"
              @pointerdown.prevent
              @click="onRemoveQueueItem(item)"
            >
              <MsIcon name="close" size="xxs" />
            </button>
            <button
              v-else
              type="button"
              class="queue-item__btn"
              :disabled="clearingQueue"
              :title="t('agent.composer.clear_queue')"
              :aria-label="t('agent.composer.clear_queue')"
              @pointerdown.prevent
              @click="onClearQueue"
            >
              <MsIcon name="close" size="xxs" />
            </button>
          </div>
        </div>
      </div>
    </div>

    <div class="composer-box">
      <!-- 上方附件条：图片 44x44 缩略图 / 非图片紧凑文件卡片 -->
      <div v-if="attachments.length" class="att-strip">
        <div
          v-for="(att, idx) in attachments"
          :key="`${att.uploaded_filename || att.name || 'att'}-${idx}`"
          :class="isImageAttachment(att) ? 'att-thumb' : 'att-file-chip'"
        >
          <img
            v-if="isImageAttachment(att)"
            :src="resolveImageSrc(att)"
            :alt="att.name || 'image'"
            :title="att.name || 'image'"
          />
          <template v-else>
            <MsIcon :name="getAttachmentIcon(att)" size="xs" class="att-file-chip__icon" />
            <span class="att-file-chip__meta">
              <span class="att-file-chip__name" :title="att.name || att.uploaded_filename">
                {{ att.name || att.uploaded_filename || 'file' }}
              </span>
              <span v-if="formatAttachmentSize(att.size)" class="att-file-chip__size">
                {{ formatAttachmentSize(att.size) }}
              </span>
            </span>
          </template>
          <button
            type="button"
            class="att-remove"
            :aria-label="t('agent.composer.remove_attachment')"
            :title="t('agent.composer.remove_attachment')"
            @pointerdown.prevent
            @click="removeAttachment(idx)"
          >
            <MsIcon name="close" size="xxs" />
          </button>
        </div>
      </div>

      <!-- 中部自适应多行输入 -->
      <textarea
        ref="textareaRef"
        v-model="text"
        rows="1"
        class="composer-textarea"
        :placeholder="inputPlaceholder"
        :aria-label="inputPlaceholder"
        :enterkeyhint="sendKey === 'ctrl_enter' ? 'enter' : 'send'"
        @paste="onPaste"
        @keydown="onKeydown"
      />

      <!-- 底部操作栏（统一 28px 高度，窄宽绝不折行） -->
      <div class="composer-toolbar">
        <div class="toolbar-left">
          <input
            ref="fileInputRef"
            type="file"
            multiple
            hidden
            @change="onFileChange"
          />

          <BaseButton
            size="sm"
            variant="ghost"
            icon-only
            class="toolbar-attach-btn"
            :aria-label="t('agent.composer.attach')"
            @click="fileInputRef?.click()"
          >
            <MsIcon name="attach_file" size="xs" />
          </BaseButton>

          <button
            ref="modelTriggerRef"
            type="button"
            class="toolbar-btn toolbar-btn--model"
            :class="{ 'is-open': modelMenuOpen }"
            :aria-expanded="modelMenuOpen"
            :title="effectiveThinkingLabel ? `${modelDisplayName} · ${effectiveThinkingLabel}` : modelDisplayName"
            @click="toggleModelMenu"
          >
            <span class="toolbar-btn__label">{{ modelDisplayName }}</span>
            <span v-if="effectiveThinkingLabel" class="toolbar-btn__meta">
              · {{ effectiveThinkingLabel }}
            </span>
            <MsIcon name="expand_more" size="xxs" class="toolbar-btn__caret" />
          </button>
        </div>

        <div class="toolbar-right">
          <button
            ref="modeTriggerRef"
            type="button"
            class="toolbar-btn toolbar-btn--mode"
            :class="{ 'is-open': modeMenuOpen }"
            :aria-expanded="modeMenuOpen"
            aria-haspopup="menu"
            :aria-label="t('agent.composer.mode_select')"
            @click="toggleModeMenu"
          >
            <MsIcon :name="MODE_ICONS[effectiveMode]" size="xs" class="toolbar-btn__icon" />
            <span class="toolbar-btn__label">{{ t(`agent.mode.${effectiveMode}`) }}</span>
            <MsIcon name="expand_more" size="xxs" class="toolbar-btn__caret" />
          </button>

          <button
            ref="contextTriggerRef"
            type="button"
            class="context-ring-btn"
            :class="[
              `is-${contextTone}`,
              { 'is-open': contextMenuOpen, 'is-compacting': agentStore.activeSessionCompacting },
            ]"
            :aria-expanded="contextMenuOpen"
            aria-haspopup="dialog"
            :aria-label="t('agent.context.ring_title', { percent: contextPercentLabel })"
            :title="t('agent.context.ring_title', { percent: contextPercentLabel })"
            @pointerdown.prevent
            @click="toggleContextMenu"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              class="context-ring-svg"
              aria-hidden="true"
            >
              <circle
                class="context-ring-track"
                cx="8"
                cy="8"
                :r="CONTEXT_RING_RADIUS"
                stroke-width="2"
                fill="none"
              />
              <circle
                v-if="contextPercent > 0"
                class="context-ring-arc"
                cx="8"
                cy="8"
                :r="CONTEXT_RING_RADIUS"
                stroke-width="2"
                :stroke-dasharray="CONTEXT_RING_CIRCUMFERENCE"
                :stroke-dashoffset="contextDashOffset"
                stroke-linecap="round"
                fill="none"
                transform="rotate(-90 8 8)"
              />
            </svg>
          </button>

          <button
            v-if="hasDraftContent || !isRunning"
            type="button"
            class="action-btn action-btn--send"
            :disabled="!canSend"
            :title="isRunning ? runningSendLabel : t('agent.composer.send')"
            :aria-label="isRunning ? runningSendLabel : t('agent.composer.send')"
            @pointerdown.prevent
            @click="submitInput($event)"
          >
            <MsIcon name="arrow_upward" size="sm" />
          </button>

          <button
            v-else
            type="button"
            class="action-btn action-btn--stop"
            :title="t('agent.composer.stop')"
            :aria-label="t('agent.composer.stop')"
            @pointerdown.prevent
            @click="onStop($event)"
          >
            <MsIcon name="stop" size="sm" />
          </button>
        </div>
      </div>
    </div>

    <!-- 模型选择器悬浮菜单（Teleport to body + @floating-ui/vue） -->
    <Teleport to="body">
      <Transition name="menu-pop">
        <div
          v-if="modelMenuOpen"
          ref="modelMenuRef"
          data-agent-takeover-allow
          class="model-popover"
          :style="modelMenuCombinedStyle"
          role="dialog"
          :aria-label="t('agent.composer.model_select')"
          @keydown="onModelPopoverKeydown"
        >
          <div class="popover-search">
            <MsIcon name="search" size="xs" />
            <input
              ref="modelSearchInputRef"
              v-model="modelSearch"
              type="text"
              :placeholder="t('agent.composer.search_model')"
            />
          </div>

          <div ref="modelListRef" class="popover-list" @scroll="closeSubmenuImmediate">
            <div v-if="agentStore.catalogLoading && !groupedConfiguredModels.length" class="popover-empty">
              <MsIcon name="progress_activity" size="sm" class="is-spin" />
            </div>

            <div v-else-if="!groupedConfiguredModels.length" class="popover-empty">
              {{ t('agent.composer.no_configured_models') }}
            </div>

            <div
              v-for="group in groupedConfiguredModels"
              :key="group.id"
              class="popover-group"
            >
              <div class="popover-group-title">{{ group.name }}</div>
              <template v-for="entry in group.models" :key="modelKey(entry.model)">
                <button
                  type="button"
                  class="popover-item"
                  :data-model-idx="entry.flatIndex"
                  :class="{
                    'is-selected': isModelSelected(entry.model),
                    'is-active-key': activeModelIndex === entry.flatIndex,
                    'is-submenu-open': isModelSubmenuOpen(entry.model) || (props.mobile && mobileExpandedModelKey === modelKey(entry.model)),
                  }"
                  @mousedown.prevent
                  @click="onModelRowClick(entry.model, $event)"
                  @mouseenter="onModelRowMouseEnter(entry.model, entry.flatIndex, $event)"
                  @mouseleave="onModelRowMouseLeave(entry.model)"
                  @touchstart.passive="onModelRowTouchStart"
                >
                  <span class="popover-item-name" :title="`${entry.model.name || entry.model.id} (${entry.model.id})`">
                    {{ entry.model.name || entry.model.id }}
                  </span>

                  <MsIcon
                    v-if="isModelSelected(entry.model)"
                    name="check"
                    size="xs"
                    class="popover-check"
                  />

                  <MsIcon
                    v-if="getModelThinkingOptions(entry.model).length > 0"
                    :name="props.mobile && mobileExpandedModelKey === modelKey(entry.model) ? 'expand_more' : 'chevron_right'"
                    size="xs"
                    class="popover-chevron"
                  />
                </button>

                <div
                  v-if="props.mobile && mobileExpandedModelKey === modelKey(entry.model) && getModelThinkingOptions(entry.model).length > 0"
                  class="popover-inline-thinking"
                >
                  <button
                    v-for="lvl in getModelThinkingOptions(entry.model)"
                    :key="lvl"
                    type="button"
                    class="popover-inline-chip"
                    :class="{ 'is-active': isModelSelected(entry.model) && effectiveThinking === lvl }"
                    @mousedown.prevent
                    @click="selectModelThinking(entry.model, lvl)"
                  >
                    {{ lvl }}
                  </button>
                </div>
              </template>
            </div>
          </div>

          <div class="popover-footer">
            <button type="button" class="popover-manage-btn" @click="goManageModels">
              <MsIcon name="settings" size="xs" />
              <span>{{ t('agent.composer.manage_models') }}</span>
            </button>
          </div>
        </div>
      </Transition>
    </Teleport>

    <!-- 思考等级右侧悬浮级联子菜单（保留原始字符串不翻译；移动端改为行内展开） -->
    <Teleport to="body">
      <Transition name="submenu-pop" @after-leave="onSubmenuAfterLeave">
        <div
          v-if="!props.mobile && submenuOpen && submenuModel"
          ref="submenuRef"
          data-agent-takeover-allow
          class="model-submenu"
          :style="submenuCombinedStyle"
          role="menu"
          :aria-label="submenuModel.name || submenuModel.id"
          @mouseenter="onSubmenuMouseEnter"
          @mouseleave="onSubmenuMouseLeave"
        >
          <button
            v-for="(lvl, sIdx) in submenuThinkingOptions"
            :key="lvl"
            type="button"
            role="menuitemradio"
            :aria-checked="isModelSelected(submenuModel) && effectiveThinking === lvl"
            class="model-submenu-item"
            :class="{
              'is-active': isModelSelected(submenuModel) && effectiveThinking === lvl,
              'is-active-key': activeSubmenuIndex === sIdx,
            }"
            @mousedown.prevent
            @mouseenter="activeSubmenuIndex = sIdx"
            @click="selectModelThinking(submenuModel, lvl)"
          >
            <span class="model-submenu-label">{{ lvl }}</span>
            <MsIcon
              v-if="isModelSelected(submenuModel) && effectiveThinking === lvl"
              name="check"
              size="xs"
              class="popover-check"
            />
          </button>
        </div>
      </Transition>
    </Teleport>

    <!-- 模式选择悬浮菜单（Antigravity 风格两选项带说明） -->
    <Teleport to="body">
      <Transition name="menu-pop">
        <div
          v-if="modeMenuOpen"
          ref="modeMenuRef"
          data-agent-takeover-allow
          class="mode-popover"
          :style="modeMenuCombinedStyle"
          role="menu"
          :aria-label="t('agent.mode.title')"
        >
          <div class="mode-popover-header">{{ t('agent.mode.title') }}</div>
          <button
            v-for="mode in AGENT_MODES"
            :key="mode"
            type="button"
            role="menuitemradio"
            :aria-checked="effectiveMode === mode"
            class="mode-popover-item"
            :class="{ 'is-active': effectiveMode === mode }"
            @click="selectMode(mode)"
          >
            <MsIcon
              :name="MODE_ICONS[mode]"
              size="xs"
              class="mode-popover-icon"
            />
            <span class="mode-popover-body">
              <span class="mode-popover-label">{{ t(`agent.mode.${mode}`) }}</span>
              <span class="mode-popover-desc">{{ t(`agent.mode.desc.${mode}`) }}</span>
            </span>
            <MsIcon
              v-if="effectiveMode === mode"
              name="check"
              size="xs"
              class="popover-check"
            />
          </button>
        </div>
      </Transition>
    </Teleport>

    <!-- 上下文占用详情浮层（Teleport to body + @floating-ui/vue） -->
    <Teleport to="body">
      <Transition name="menu-pop">
        <div
          v-if="contextMenuOpen"
          ref="contextMenuRef"
          data-agent-takeover-allow
          class="context-popover"
          :style="contextMenuCombinedStyle"
          role="dialog"
          :aria-label="t('agent.context.title')"
        >
          <div class="context-popover-head">
            <span class="context-popover-title">{{ t('agent.context.title') }}</span>
            <span class="context-popover-pct" :class="`is-${contextTone}`">{{ contextPercentLabel }}</span>
          </div>

          <div
            class="context-popover-bar"
            role="progressbar"
            :aria-valuenow="Math.round(contextPercent)"
            aria-valuemin="0"
            aria-valuemax="100"
          >
            <div
              class="context-popover-bar-fill"
              :class="`is-${contextTone}`"
              :style="{ width: `${contextPercent}%` }"
            />
          </div>

          <dl class="context-popover-stats">
            <div class="context-stat-row">
              <dt>{{ t('agent.context.tokens') }}</dt>
              <dd>{{ contextTokenSummary }}</dd>
            </div>
            <div v-if="contextIoSummary" class="context-stat-row">
              <dt>{{ t('agent.context.io') }}</dt>
              <dd>{{ contextIoSummary }}</dd>
            </div>
            <div v-if="contextCacheHitText" class="context-stat-row">
              <dt>{{ t('agent.context.cache_hit') }}</dt>
              <dd>{{ contextCacheHitText }}</dd>
            </div>
            <div v-if="contextSpeedText" class="context-stat-row">
              <dt>{{ t('agent.context.speed') }}</dt>
              <dd>{{ contextSpeedText }}</dd>
            </div>
            <div v-if="contextTtftText" class="context-stat-row">
              <dt>{{ t('agent.context.ttft') }}</dt>
              <dd>{{ contextTtftText }}</dd>
            </div>
            <div class="context-stat-row">
              <dt>{{ t('agent.context.messages') }}</dt>
              <dd>{{ contextMessageCount }}</dd>
            </div>
            <div v-if="contextCostText" class="context-stat-row">
              <dt>{{ t('agent.context.cost') }}</dt>
              <dd>{{ contextCostText }}</dd>
            </div>
          </dl>

          <div class="context-popover-footer">
            <BaseButton
              size="sm"
              variant="default"
              class="context-compact-btn"
              :loading="agentStore.activeSessionCompacting"
              :disabled="!canCompact"
              @click="onCompactContext"
            >
              {{ t('agent.context.compact_btn') }}
            </BaseButton>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
.input-wrap {
  flex-shrink: 0;
  padding: 4px 16px 12px;
  background: transparent;
  display: flex;
  flex-direction: column;
}

.input-wrap.is-mobile {
  padding: 4px 10px max(10px, env(safe-area-inset-bottom));
}

.queue-panel {
  position: relative;
  z-index: 0;
  width: 100%;
  max-width: var(--agent-chat-max-w, 100%);
  margin: 0 auto -10px;
  padding: 6px 8px 14px;
  border: 1px solid color-mix(in srgb, var(--bd) 85%, transparent);
  border-bottom: 0;
  border-radius: var(--r-lg) var(--r-lg) 0 0;
  background: color-mix(in srgb, var(--bg-in) 78%, var(--bg3));
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 156px;
  overflow-y: auto;
}

:global([data-theme="light"]) .queue-panel {
  border-color: var(--bd);
  background: var(--bg-in);
}

.queue-panel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 4px 3px;
}

.queue-panel__count {
  font-size: var(--text-xxs);
  font-weight: 600;
  color: var(--t3);
}

.queue-panel__clear-all {
  padding: 1px 6px;
  border: 0;
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--t3);
  font: inherit;
  font-size: var(--text-xxs);
  cursor: pointer;
  transition: background .12s ease, color .12s ease;
}

.queue-panel__clear-all:hover:not(:disabled) {
  background: var(--bg4);
  color: var(--t1);
}

:global([data-theme="light"]) .queue-panel__clear-all:hover:not(:disabled) {
  background: var(--bg2);
}

.queue-panel__clear-all:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.queue-panel__list {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.queue-item {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 26px;
  padding: 2px 4px;
  border-radius: var(--r-sm);
  font-size: var(--text-xs);
  color: var(--t2);
  min-width: 0;
  transition: background .12s ease, opacity .12s ease;
}

.queue-item:hover {
  background: color-mix(in srgb, var(--bg4) 55%, transparent);
}

:global([data-theme="light"]) .queue-item:hover {
  background: color-mix(in srgb, var(--bg2) 65%, transparent);
}

.queue-item.is-busy {
  opacity: 0.55;
}

.queue-item__icon {
  flex-shrink: 0;
  color: var(--t3);
}

.queue-item__icon.is-steer {
  color: var(--ac2);
}

:global([data-theme="light"]) .queue-item__icon.is-steer {
  color: var(--ac);
}

.queue-item__text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--t2);
}

.queue-item__img-badge {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 1px 5px;
  border-radius: var(--r-xs);
  background: color-mix(in srgb, var(--bd) 40%, transparent);
  color: var(--t3);
  font-size: var(--text-xxs);
  font-family: var(--font-tabular);
  font-variant-numeric: tabular-nums;
}

.queue-item__actions {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  opacity: 0.45;
  transition: opacity .12s ease;
}

.queue-item:hover .queue-item__actions,
.queue-item:focus-within .queue-item__actions {
  opacity: 1;
}

@media (pointer: coarse) {
  .queue-item__actions {
    opacity: 1;
  }
}

.queue-item__btn {
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--t3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background .12s ease, color .12s ease;
}

.queue-item__btn:hover:not(:disabled) {
  background: var(--bg4);
  color: var(--t1);
}

:global([data-theme="light"]) .queue-item__btn:hover:not(:disabled) {
  background: var(--bg3);
}

.queue-item__btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.composer-box {
  position: relative;
  z-index: 1;
  width: 100%;
  max-width: var(--agent-chat-max-w, 100%);
  margin: 0 auto;
  border: 1px solid color-mix(in srgb, var(--bd) 85%, transparent);
  border-radius: var(--r-lg);
  background: var(--bg3);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.22);
  display: flex;
  flex-direction: column;
  transition: border-color .16s ease, box-shadow .16s ease;
}

:global([data-theme="light"]) .composer-box {
  border-color: var(--bd);
  background: var(--bg3);
  box-shadow: var(--sh);
}

.composer-box:focus-within {
  border-color: color-mix(in srgb, var(--ac) 65%, var(--bd));
  box-shadow: 0 0 0 2px var(--acg), 0 2px 10px rgba(0, 0, 0, 0.22);
}

:global([data-theme="light"]) .composer-box:focus-within {
  box-shadow: 0 0 0 2px var(--acg), var(--sh);
}

.att-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 10px 10px 2px;
}

.att-thumb {
  position: relative;
  width: 44px;
  height: 44px;
  flex-shrink: 0;
}

.att-thumb img {
  width: 44px;
  height: 44px;
  border-radius: var(--r-md);
  border: 1px solid color-mix(in srgb, var(--bd) 75%, transparent);
  object-fit: cover;
  display: block;
}

.att-file-chip {
  position: relative;
  height: 44px;
  max-width: 196px;
  padding: 0 10px 0 9px;
  border-radius: var(--r-md);
  border: 1px solid color-mix(in srgb, var(--bd) 80%, transparent);
  background: var(--bg-in);
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex-shrink: 0;
}

.att-file-chip__icon {
  flex-shrink: 0;
  color: var(--t2);
}

.att-file-chip__meta {
  display: flex;
  flex-direction: column;
  min-width: 0;
  line-height: 1.25;
}

.att-file-chip__name {
  font-size: var(--text-xs);
  font-weight: 500;
  color: var(--t1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.att-file-chip__size {
  font-size: var(--text-xxs);
  color: var(--t3);
  font-family: var(--font-tabular);
  font-variant-numeric: tabular-nums;
}

.att-remove {
  position: absolute;
  top: -5px;
  right: -5px;
  width: 16px;
  height: 16px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid var(--bd);
  background: var(--bg3);
  color: var(--t2);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background .12s ease, color .12s ease, border-color .12s ease;
}

.att-remove:hover {
  background: var(--bg4);
  color: var(--t1);
}

:global([data-theme="light"]) .att-remove:hover {
  background: var(--bg);
}

.composer-textarea {
  width: 100%;
  min-height: 38px;
  max-height: 136px;
  resize: none;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--t1);
  font: inherit;
  font-size: var(--agent-font-size, var(--text-base));
  line-height: 1.5;
  padding: 9px 12px 4px;
}

.composer-textarea::placeholder {
  color: var(--t3);
}

.is-mobile .composer-textarea {
  font-size: 16px;
}

@media (pointer: coarse) {
  .composer-textarea {
    font-size: 16px;
  }
}

.composer-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 3px 7px 7px;
}

.toolbar-left {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 2px;
  min-width: 0;
  flex: 1;
  overflow: hidden;
}

.toolbar-right {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.context-ring-btn {
  width: 28px;
  height: 28px;
  padding: 0;
  flex-shrink: 0;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--t2);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background .14s ease, opacity .14s ease;
}

.context-ring-btn:hover,
.context-ring-btn.is-open {
  background: var(--bg4);
}

:global([data-theme="light"]) .context-ring-btn:hover,
:global([data-theme="light"]) .context-ring-btn.is-open {
  background: var(--bg);
}

.context-ring-svg {
  display: block;
}

.context-ring-track {
  stroke: color-mix(in srgb, var(--bd) 80%, transparent);
}

.context-ring-arc {
  stroke: var(--ac);
  transition: stroke-dashoffset .28s ease, stroke .2s ease;
}

.context-ring-btn.is-warn .context-ring-arc {
  stroke: var(--amber);
}

.context-ring-btn.is-danger .context-ring-arc {
  stroke: var(--red);
}

.context-ring-btn.is-compacting .context-ring-svg {
  animation: context-pulse 1.2s ease-in-out infinite;
}

@keyframes context-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.45; }
}

@media (prefers-reduced-motion: reduce) {
  .context-ring-arc {
    transition: none;
  }
  .context-ring-btn.is-compacting .context-ring-svg {
    animation: none;
  }
}

.toolbar-attach-btn {
  flex-shrink: 0;
  border-radius: var(--r-sm);
}

:global([data-theme="light"]) .toolbar-attach-btn:hover {
  background: var(--bg);
}

.toolbar-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 28px;
  padding: 0 6px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--t2);
  font: inherit;
  font-size: var(--text-xs);
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background .14s ease, color .14s ease;
}

.toolbar-btn:hover,
.toolbar-btn.is-open {
  background: var(--bg4);
  color: var(--t1);
}

:global([data-theme="light"]) .toolbar-btn:hover,
:global([data-theme="light"]) .toolbar-btn.is-open {
  background: var(--bg);
}

.toolbar-btn--model {
  min-width: 0;
  flex: 0 1 auto;
  overflow: hidden;
}

.toolbar-btn--mode {
  flex-shrink: 0;
  gap: 4px;
}

.toolbar-btn__icon {
  flex-shrink: 0;
  color: var(--t3);
  transition: color .14s ease;
}

.toolbar-btn:hover .toolbar-btn__icon,
.toolbar-btn.is-open .toolbar-btn__icon {
  color: var(--t1);
}

.toolbar-btn__label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.toolbar-btn__meta {
  flex-shrink: 0;
  color: var(--t3);
  font-family: var(--font-mono);
  font-size: var(--text-xxs);
}

.toolbar-btn__caret {
  flex-shrink: 0;
  color: var(--t3);
}

.action-btn {
  width: 28px;
  height: 28px;
  padding: 0;
  flex-shrink: 0;
  border: 0;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: filter .14s ease, background .14s ease, color .14s ease, transform .12s ease, opacity .14s ease;
}

.action-btn :deep(.ms) {
  vertical-align: 0;
  line-height: 1;
}

.action-btn:active:not(:disabled) {
  transform: scale(0.94);
}

.action-btn--send {
  background: var(--ac);
  color: var(--t-inv);
}

.action-btn--send:hover:not(:disabled) {
  filter: brightness(1.1);
}

.action-btn--send:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.action-btn--stop {
  background: var(--red);
  color: var(--t-inv);
}

.action-btn--stop:hover {
  filter: brightness(1.08);
}
</style>

<style>
/* Teleport 到 body 的模型与模式弹出菜单样式 */
.model-popover {
  position: fixed;
  z-index: var(--z-popover);
  width: max-content;
  min-width: 228px;
  max-width: min(320px, calc(100vw - 16px));
  display: flex;
  flex-direction: column;
  border-radius: var(--r-lg);
  border: 1px solid color-mix(in srgb, var(--bd) 85%, transparent);
  background: var(--bg3);
  box-shadow: var(--sh);
  color: var(--t1);
  overflow: hidden;
}

[data-theme="light"] .model-popover,
[data-theme="light"] .model-submenu,
[data-theme="light"] .mode-popover,
[data-theme="light"] .context-popover {
  box-shadow: 0 12px 32px color-mix(in srgb, var(--t1) 10%, transparent), var(--sh);
}

.model-popover .popover-search {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 8px 10px;
  border-bottom: 1px solid color-mix(in srgb, var(--bd) 55%, transparent);
  color: var(--t3);
  background: transparent;
}

.model-popover .popover-search input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--t1);
  font: inherit;
  font-size: var(--text-xs);
}

.model-popover .popover-search input::placeholder {
  color: var(--t3);
}

.model-popover .popover-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scrollbar-gutter: stable;
  padding: 5px;
}

.model-popover .popover-empty {
  max-width: 260px;
  margin: 0 auto;
  padding: 20px 12px;
  text-align: center;
  font-size: var(--text-xs);
  color: var(--t3);
}

.model-popover .popover-group + .popover-group {
  margin-top: 6px;
}

.model-popover .popover-group-title {
  padding: 4px 8px;
  font-size: var(--text-xxs);
  font-weight: 600;
  color: var(--t3);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  white-space: nowrap;
}

.model-popover .popover-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--t1);
  font: inherit;
  font-size: var(--text-xs);
  text-align: left;
  cursor: pointer;
  transition: background .12s ease;
}

.model-popover .popover-item:hover,
.model-popover .popover-item.is-active-key,
.model-popover .popover-item.is-submenu-open {
  background: var(--bg4);
}

[data-theme="light"] .model-popover .popover-item:hover,
[data-theme="light"] .model-popover .popover-item.is-active-key,
[data-theme="light"] .model-popover .popover-item.is-submenu-open {
  background: var(--bg);
}

.model-popover .popover-item.is-selected {
  background: color-mix(in srgb, var(--ac) 11%, transparent);
  color: var(--ac2);
  font-weight: 600;
}

.model-popover .popover-item.is-selected.is-active-key {
  background: color-mix(in srgb, var(--ac) 16%, transparent);
}

[data-theme="light"] .model-popover .popover-item.is-selected {
  color: var(--ac);
}

.model-popover .popover-item-name {
  flex: 1 1 auto;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.model-popover .popover-inline-thinking {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 4px 8px 6px 14px;
}

.model-popover .popover-inline-chip {
  padding: 3px 8px;
  border: 1px solid color-mix(in srgb, var(--bd) 75%, transparent);
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--t2);
  font-family: var(--font-mono);
  font-size: var(--text-xxs);
  cursor: pointer;
  transition: background .12s ease, color .12s ease, border-color .12s ease;
}

.model-popover .popover-inline-chip.is-active {
  border-color: color-mix(in srgb, var(--ac) 55%, transparent);
  background: color-mix(in srgb, var(--ac) 12%, transparent);
  color: var(--ac2);
  font-weight: 600;
}

[data-theme="light"] .model-popover .popover-inline-chip.is-active {
  color: var(--ac);
}

.model-popover .popover-chevron {
  flex-shrink: 0;
  color: var(--t3);
  transition: color .12s ease;
}

.model-popover .popover-item:hover .popover-chevron,
.model-popover .popover-item.is-submenu-open .popover-chevron {
  color: var(--t1);
}

.model-popover .popover-check {
  flex-shrink: 0;
  color: var(--ac2);
}

[data-theme="light"] .model-popover .popover-check {
  color: var(--ac);
}

.model-submenu {
  position: fixed;
  z-index: calc(var(--z-popover) + 10);
  min-width: 128px;
  max-width: min(200px, calc(100vw - 16px));
  max-height: calc(100vh - 16px);
  overflow-y: auto;
  padding: 5px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  border-radius: var(--r-lg);
  border: 1px solid color-mix(in srgb, var(--bd) 85%, transparent);
  background: var(--bg3);
  box-shadow: var(--sh);
  color: var(--t1);
}

.model-submenu .model-submenu-item {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 8px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--t2);
  font: inherit;
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  text-align: left;
  cursor: pointer;
  transition: background .12s ease, color .12s ease;
}

.model-submenu .model-submenu-item:hover,
.model-submenu .model-submenu-item.is-active-key {
  background: var(--bg4);
  color: var(--t1);
}

[data-theme="light"] .model-submenu .model-submenu-item:hover,
[data-theme="light"] .model-submenu .model-submenu-item.is-active-key {
  background: var(--bg);
}

.model-submenu .model-submenu-item.is-active {
  background: color-mix(in srgb, var(--ac) 11%, transparent);
  color: var(--ac2);
  font-weight: 600;
}

[data-theme="light"] .model-submenu .model-submenu-item.is-active {
  color: var(--ac);
}

.model-submenu .model-submenu-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.model-submenu .popover-check {
  flex-shrink: 0;
  color: var(--ac2);
}

[data-theme="light"] .model-submenu .popover-check {
  color: var(--ac);
}

.mode-popover {
  position: fixed;
  z-index: var(--z-popover);
  min-width: 260px;
  max-width: min(300px, calc(100vw - 16px));
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  border-radius: var(--r-lg);
  border: 1px solid color-mix(in srgb, var(--bd) 85%, transparent);
  background: var(--bg3);
  box-shadow: var(--sh);
  color: var(--t1);
}

.mode-popover .mode-popover-header {
  padding: 4px 10px 6px;
  font-size: var(--text-xs);
  font-weight: 500;
  color: var(--t3);
  line-height: 1.3;
  user-select: none;
}

.mode-popover .mode-popover-item {
  width: 100%;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 8px 10px;
  border: 0;
  border-radius: var(--r-md);
  background: transparent;
  color: var(--t1);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background .12s ease, color .12s ease;
}

.mode-popover .mode-popover-item:hover {
  background: var(--bg4);
}

[data-theme="light"] .mode-popover .mode-popover-item:hover {
  background: var(--bg);
}

.mode-popover .mode-popover-item.is-active {
  background: color-mix(in srgb, var(--ac) 10%, transparent);
}

.mode-popover .mode-popover-item.is-active:hover {
  background: color-mix(in srgb, var(--ac) 14%, transparent);
}

.mode-popover .mode-popover-icon {
  flex-shrink: 0;
  margin-top: 1px;
  color: var(--t2);
  transition: color .12s ease;
}

.mode-popover .mode-popover-item:hover .mode-popover-icon,
.mode-popover .mode-popover-item.is-active .mode-popover-icon {
  color: var(--t1);
}

.mode-popover .mode-popover-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.mode-popover .mode-popover-label {
  font-size: var(--text-sm);
  font-weight: 500;
  color: var(--t1);
  line-height: 1.35;
}

.mode-popover .mode-popover-item.is-active .mode-popover-label {
  font-weight: 600;
}

.mode-popover .mode-popover-desc {
  font-size: var(--text-xs);
  color: var(--t3);
  line-height: 1.4;
}

.mode-popover .popover-check {
  flex-shrink: 0;
  align-self: center;
  color: var(--ac2);
}

[data-theme="light"] .mode-popover .popover-check {
  color: var(--ac);
}

.model-popover .popover-footer {
  flex-shrink: 0;
  padding: 5px;
  border-top: 1px solid color-mix(in srgb, var(--bd) 55%, transparent);
  background: transparent;
}

.model-popover .popover-manage-btn {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 9px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--t2);
  font: inherit;
  font-size: var(--text-xs);
  font-weight: 500;
  cursor: pointer;
  transition: background .12s ease, color .12s ease;
}

.model-popover .popover-manage-btn:hover {
  background: var(--bg4);
  color: var(--t1);
}

[data-theme="light"] .model-popover .popover-manage-btn:hover {
  background: var(--bg);
}

.model-popover .is-spin {
  animation: spin 1s linear infinite;
}

.context-popover {
  position: fixed;
  z-index: var(--z-popover);
  width: min(252px, calc(100vw - 16px));
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  border-radius: var(--r-lg);
  border: 1px solid color-mix(in srgb, var(--bd) 85%, transparent);
  background: var(--bg3);
  box-shadow: var(--sh);
  color: var(--t1);
}

.context-popover .context-popover-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.context-popover .context-popover-title {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--t1);
}

.context-popover .context-popover-pct {
  font-family: var(--font-tabular);
  font-variant-numeric: tabular-nums;
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--t2);
}

.context-popover .context-popover-pct.is-warn {
  color: var(--amber);
}

.context-popover .context-popover-pct.is-danger {
  color: var(--red);
}

.context-popover .context-popover-bar {
  width: 100%;
  height: 4px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--bd) 75%, transparent);
  overflow: hidden;
}

.context-popover .context-popover-bar-fill {
  height: 100%;
  border-radius: inherit;
  background: var(--ac);
  transition: width .24s ease, background .2s ease;
}

.context-popover .context-popover-bar-fill.is-warn {
  background: var(--amber);
}

.context-popover .context-popover-bar-fill.is-danger {
  background: var(--red);
}

.context-popover .context-popover-stats {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.context-popover .context-stat-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  font-size: var(--text-xs);
  line-height: 1.35;
}

.context-popover .context-stat-row dt {
  margin: 0;
  color: var(--t3);
  white-space: nowrap;
}

.context-popover .context-stat-row dd {
  margin: 0;
  color: var(--t1);
  font-family: var(--font-tabular);
  font-variant-numeric: tabular-nums;
  text-align: right;
  white-space: nowrap;
}

.context-popover .context-popover-footer {
  padding-top: 8px;
  border-top: 1px solid color-mix(in srgb, var(--bd) 55%, transparent);
}

.context-popover .context-compact-btn {
  width: 100%;
}

.menu-pop-enter-active,
.menu-pop-leave-active {
  transition: opacity .14s ease, transform .14s ease;
}
.menu-pop-enter-from,
.menu-pop-leave-to {
  opacity: 0;
  transform: translateY(4px);
}

.submenu-pop-enter-active,
.submenu-pop-leave-active {
  transition: opacity .12s ease;
}
.submenu-pop-enter-from,
.submenu-pop-leave-to {
  opacity: 0;
}
</style>
