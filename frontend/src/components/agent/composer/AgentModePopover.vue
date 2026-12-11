<script setup lang="ts">
import { computed, ref, toRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { autoUpdate, flip, offset, shift, useFloating } from '@floating-ui/vue'
import MsIcon from '@/components/ui/MsIcon.vue'
import type { IconName } from '@/config/icon-codepoints'
import { useEscapeLayer } from '@/composables/useEscapeStack'
import { usePopoverDismiss } from '@/composables/usePopoverDismiss'
import { AGENT_MODES, type AgentMode } from '@/types/agent'
import './composerPopoverTransition.css'

defineOptions({ name: 'AgentModePopover' })

const props = defineProps<{
  open: boolean
  triggerEl: HTMLElement | null
  effectiveMode: AgentMode
}>()

const emit = defineEmits<{
  close: []
  selectMode: [mode: AgentMode]
}>()

const { t } = useI18n({ useScope: 'global' })

const MODE_ICONS: Record<AgentMode, IconName> = {
  native: 'auto_awesome',
  bash: 'terminal',
}

const isOpen = toRef(props, 'open')
const triggerRef = computed(() => props.triggerEl)
const modeMenuRef = ref<HTMLElement | null>(null)

const {
  floatingStyles: modeMenuStyles,
  isPositioned: modeMenuIsPositioned,
} = useFloating(triggerRef, modeMenuRef, {
  open: isOpen,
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
  if (props.open && !modeMenuIsPositioned.value) {
    return { ...base, visibility: 'hidden' as const }
  }
  return base
})

usePopoverDismiss({
  enabled: isOpen,
  elements: () => [props.triggerEl, modeMenuRef.value],
  onDismiss: () => emit('close'),
  provideParent: false,
})

useEscapeLayer({
  priority: 'popover',
  enabled: isOpen,
  elements: () => [props.triggerEl, modeMenuRef.value],
  onEscape: () => emit('close'),
})
</script>

<template>
  <!-- 模式选择悬浮菜单（Antigravity 风格两选项带说明） -->
  <Teleport to="body">
    <Transition name="menu-pop">
      <div
        v-if="open"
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
          @click="emit('selectMode', mode)"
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
</template>

<style>
.mode-popover {
  position: fixed;
  z-index: var(--z-popover);
  display: flex;
  flex-direction: column;
  border-radius: var(--r-lg);
  border: 1px solid var(--bd-surface);
  background: var(--bg3);
  box-shadow: var(--sh-popover);
  color: var(--t1);
  min-width: 260px;
  max-width: min(300px, calc(100vw - 16px));
  padding: 6px;
  gap: 2px;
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
</style>
