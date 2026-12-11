<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, toRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { autoUpdate, flip, offset, shift, size, useFloating, type VirtualElement } from '@floating-ui/vue'
import MsIcon from '@/components/ui/MsIcon.vue'
import { useEscapeLayer } from '@/composables/useEscapeStack'
import { usePopoverDismiss } from '@/composables/usePopoverDismiss'
import { isImeEvent } from '@/utils/agentInput'
import { useAgentStore } from '@/stores/agent'
import {
  getSelectableThinkingLevels,
  type AgentCatalogModel,
  type AgentThinkingLevel,
} from '@/types/agent'
import './composerPopoverTransition.css'

defineOptions({ name: 'AgentModelPopover' })

const props = withDefaults(defineProps<{
  open: boolean
  triggerEl: HTMLElement | null
  mobile?: boolean
  effectiveProvider: string
  effectiveModel: string
  effectiveThinking: AgentThinkingLevel
}>(), {
  mobile: false,
})

const emit = defineEmits<{
  close: []
  selectModel: [model: AgentCatalogModel]
  selectModelThinking: [model: AgentCatalogModel, level: AgentThinkingLevel]
  manageModels: []
}>()

const { t } = useI18n({ useScope: 'global' })
const agentStore = useAgentStore()

const isOpen = toRef(props, 'open')
const triggerRef = computed(() => props.triggerEl)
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
} = useFloating(triggerRef, modelMenuRef, {
  open: isOpen,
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
  if (props.open && !modelMenuIsPositioned.value) {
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
  return m.id === props.effectiveModel && (!props.effectiveProvider || m.provider === props.effectiveProvider)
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

function isModelSubmenuOpen(m: AgentCatalogModel): boolean {
  return submenuOpen.value && submenuModel.value !== null && modelKey(submenuModel.value) === modelKey(m)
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
    const curIdx = isModelSelected(m) ? options.indexOf(props.effectiveThinking) : -1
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
  emit('selectModel', m)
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
      emit('selectModelThinking', submenuModel.value, opts[activeSubmenuIndex.value]!)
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
    emit('selectModel', targetModel)
  }
}

watch(modelSearch, () => {
  if (!props.open) return
  closeSubmenuImmediate()
  mobileExpandedModelKey.value = null
  activeModelIndex.value = flatConfiguredModels.value.length > 0 ? 0 : -1
})

let openSeq = 0

// 与 useEscapeLayer / usePopoverDismiss 的 sync flush 保持同步，关闭主菜单时立即收起子菜单
watch(
  isOpen,
  (open) => {
    if (!open) {
      openSeq += 1
      modelSearch.value = ''
      closeSubmenuImmediate()
      mobileExpandedModelKey.value = null
      activeModelIndex.value = -1
    }
  },
  { flush: 'sync' },
)

watch(isOpen, async (open) => {
  if (!open) return
  const seq = ++openSeq
  closeSubmenuImmediate()
  modelSearch.value = ''
  mobileExpandedModelKey.value = null
  if (!agentStore.catalog && !agentStore.catalogLoading) {
    void agentStore.loadCatalog()
  }
  const list = flatConfiguredModels.value
  const selectedIdx = list.findIndex(m => isModelSelected(m))
  activeModelIndex.value = selectedIdx >= 0 ? selectedIdx : (list.length > 0 ? 0 : -1)
  await nextTick()
  if (!props.open || seq !== openSeq) return
  void updateModelMenuPosition()
  scrollActiveModelIntoView()
  if (!props.mobile && window.matchMedia('(pointer: fine)').matches) {
    modelSearchInputRef.value?.focus()
  }
})

const modelPopover = usePopoverDismiss({
  enabled: isOpen,
  elements: () => [props.triggerEl, modelMenuRef.value],
  onDismiss: () => {
    closeSubmenuImmediate()
    emit('close')
  },
  provideParent: false,
})

const submenuPopover = usePopoverDismiss({
  enabled: submenuOpen,
  parentId: modelPopover.id,
  elements: () => [submenuAnchorRef.value, submenuRef.value],
  onDismiss: closeSubmenuImmediate,
  provideParent: false,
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

useEscapeLayer({
  priority: 'popover',
  enabled: isOpen,
  elements: () => [props.triggerEl, modelMenuRef.value],
  onEscape: () => {
    closeSubmenuImmediate()
    emit('close')
  },
})

useEscapeLayer({
  priority: 'popover',
  enabled: submenuOpen,
  elements: () => [submenuAnchorRef.value, submenuRef.value],
  onEscape: closeSubmenuImmediate,
})

onBeforeUnmount(() => {
  cancelSubmenuClose()
})
</script>

<template>
  <!-- 模型选择器悬浮菜单（Teleport to body + @floating-ui/vue） -->
  <Teleport to="body">
    <Transition name="menu-pop">
      <div
        v-if="open"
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
                  'is-submenu-open': isModelSubmenuOpen(entry.model) || (mobile && mobileExpandedModelKey === modelKey(entry.model)),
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
                  :name="mobile && mobileExpandedModelKey === modelKey(entry.model) ? 'expand_more' : 'chevron_right'"
                  size="xs"
                  class="popover-chevron"
                />
              </button>

              <div
                v-if="mobile && mobileExpandedModelKey === modelKey(entry.model) && getModelThinkingOptions(entry.model).length > 0"
                class="popover-inline-thinking"
              >
                <button
                  v-for="lvl in getModelThinkingOptions(entry.model)"
                  :key="lvl"
                  type="button"
                  class="popover-inline-chip"
                  :class="{ 'is-active': isModelSelected(entry.model) && effectiveThinking === lvl }"
                  @mousedown.prevent
                  @click="emit('selectModelThinking', entry.model, lvl)"
                >
                  {{ lvl }}
                </button>
              </div>
            </template>
          </div>
        </div>

        <div class="popover-footer">
          <button type="button" class="popover-manage-btn" @click="emit('manageModels')">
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
        v-if="!mobile && submenuOpen && submenuModel"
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
          @click="emit('selectModelThinking', submenuModel, lvl)"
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
</template>

<style>
.model-popover,
.model-submenu {
  position: fixed;
  z-index: var(--z-popover);
  display: flex;
  flex-direction: column;
  border-radius: var(--r-lg);
  border: 1px solid var(--bd-surface);
  background: var(--bg3);
  box-shadow: var(--sh-popover);
  color: var(--t1);
}

.model-popover {
  width: max-content;
  min-width: 228px;
  max-width: min(320px, calc(100vw - 16px));
  overflow: hidden;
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

.model-submenu {
  z-index: calc(var(--z-popover) + 10);
  min-width: 128px;
  max-width: min(200px, calc(100vw - 16px));
  max-height: calc(100vh - 16px);
  overflow-y: auto;
  padding: 5px;
  gap: 2px;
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

.submenu-pop-enter-active,
.submenu-pop-leave-active {
  transition: opacity .12s ease;
}
.submenu-pop-enter-from,
.submenu-pop-leave-to {
  opacity: 0;
}
</style>
