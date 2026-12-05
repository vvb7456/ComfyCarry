<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useFloating, autoUpdate, offset, flip, shift } from '@floating-ui/vue'
import MsIcon from '@/components/ui/MsIcon.vue'
import { useEscapeLayer } from '@/composables/useEscapeStack'
import { usePopoverDismiss } from '@/composables/usePopoverDismiss'
import type { IconName } from '@/config/icon-codepoints'

defineOptions({ name: 'SplitButton' })

const { t } = useI18n({ useScope: 'global' })

export interface SplitButtonOption {
  key: string
  label: string
  icon?: IconName
  active?: boolean
  disabled?: boolean
}

const props = withDefaults(defineProps<{
  label: string
  icon?: IconName
  variant?: 'primary' | 'danger' | 'success'
  disabled?: boolean
  /** 软禁用: 主按钮视觉置灰但仍可点击 (供父组件 toast 说明原因) */
  softDisabled?: boolean
  loading?: boolean
  options: SplitButtonOption[]
}>(), {
  variant: 'primary',
})

const emit = defineEmits<{
  click: []
  select: [key: string]
}>()

const open = ref(false)

// 菜单 Teleport 到 body + fixed 定位: 内联 absolute 会在滚动容器里撑大
// 可滚动溢出 (ActionBar 贴近视口底部, 展开即顶出滚动条), 且会被
// overflow 祖先裁剪; flip 让底部空间不足时自动向上翻。
const anchorRef = ref<HTMLElement | null>(null)
const menuRef = ref<HTMLElement | null>(null)

const { floatingStyles } = useFloating(anchorRef, menuRef, {
  open,
  placement: 'bottom-end',
  strategy: 'fixed',
  middleware: [offset(4), flip({ padding: 8 }), shift({ padding: 8 })],
  whileElementsMounted: autoUpdate,
})

function toggle(e: MouseEvent) {
  e.stopPropagation()
  if (props.disabled || props.loading) return
  open.value = !open.value
}

function select(key: string) {
  emit('select', key)
  open.value = false
}

usePopoverDismiss({
  enabled: open,
  elements: () => [anchorRef.value, menuRef.value],
  onDismiss: () => {
    open.value = false
  },
})

useEscapeLayer({
  priority: 'popover',
  enabled: open,
  elements: () => [anchorRef.value, menuRef.value],
  onEscape: () => {
    open.value = false
  },
})
</script>

<template>
  <div ref="anchorRef" class="split-button" :class="[`split-button--${variant}`, { 'split-button--soft': softDisabled }]">
    <button
      type="button"
      class="split-button__main"
      :disabled="disabled || loading"
      @click="emit('click')"
    >
      <MsIcon v-if="loading" name="progress_activity" size="sm" color="none" class="split-button__spin" />
      <MsIcon v-else-if="icon" :name="icon" size="sm" color="none" />
      <span>{{ label }}</span>
    </button>

    <button
      type="button"
      class="split-button__arrow"
      :aria-label="t('common.btn.more_options')"
      :title="t('common.btn.more_options')"
      aria-haspopup="true"
      :aria-expanded="open"
      :disabled="disabled || loading || softDisabled"
      @click="toggle"
    >
      <MsIcon name="expand_more" size="xs" color="none" />
    </button>

    <Teleport to="body">
      <div v-if="open" ref="menuRef" class="split-button__dropdown" :style="floatingStyles">
        <div
          v-for="opt in options"
          :key="opt.key"
          class="split-button__option"
          :class="{ 'split-button__option--active': opt.active, 'split-button__option--disabled': opt.disabled }"
          @click="!opt.disabled && select(opt.key)"
        >
          <MsIcon v-if="opt.icon" :name="opt.icon" size="sm" color="none" />
          <span class="split-button__option-label">{{ opt.label }}</span>
          <MsIcon v-if="opt.active" name="check" color="none" class="split-button__check" />
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.split-button {
  display: inline-flex;
  position: relative;
}

.split-button__main,
.split-button__arrow {
  border: none;
  cursor: pointer;
  font-family: inherit;
  font-weight: 500;
  font-size: .82rem;
  transition: background .15s;
  display: inline-flex;
  align-items: center;
  white-space: nowrap;
}

.split-button__main {
  border-radius: var(--rs) 0 0 var(--rs);
  padding: 6px 14px;
  gap: 4px;
  justify-content: center;
}

.split-button__arrow {
  border-radius: 0 var(--rs) var(--rs) 0;
  border-left: 1px solid rgba(255, 255, 255, .18);
  padding: 6px 6px;
}

.split-button__main:disabled,
.split-button__arrow:disabled {
  opacity: .5;
  cursor: not-allowed;
}

/* 软禁用: 与 :disabled 同款观感, 但主按钮仍可点击 */
.split-button--soft .split-button__main {
  opacity: .5;
  cursor: not-allowed;
}

/* reset .ms vertical-align (designed for inline context, not flex) */
.split-button__main .ms,
.split-button__arrow .ms {
  vertical-align: 0;
}

.split-button--primary .split-button__main,
.split-button--primary .split-button__arrow {
  background: var(--ac);
  color: #fff;
}
.split-button--primary .split-button__main:hover:not(:disabled),
.split-button--primary .split-button__arrow:hover:not(:disabled) {
  background: var(--ac2);
}

.split-button--danger .split-button__main,
.split-button--danger .split-button__arrow {
  background: var(--red);
  color: #fff;
}
.split-button--danger .split-button__main:hover:not(:disabled),
.split-button--danger .split-button__arrow:hover:not(:disabled) {
  background: color-mix(in srgb, var(--red) 85%, #000);
}

/* ── success (darken --green for filled bg, raw #4ade80 is too bright for white text) ── */
.split-button--success .split-button__main,
.split-button--success .split-button__arrow {
  background: color-mix(in srgb, var(--green) 60%, #000);
  color: #fff;
}
.split-button--success .split-button__main:hover:not(:disabled),
.split-button--success .split-button__arrow:hover:not(:disabled) {
  background: color-mix(in srgb, var(--green) 50%, #000);
}

.split-button__dropdown {
  /* 定位由 floatingStyles 内联接管, 这里只保留视觉 */
  background: var(--bg3);
  border: 1px solid var(--bd);
  border-radius: var(--r);
  box-shadow: 0 4px 16px rgba(0, 0, 0, .35);
  min-width: 170px;
  z-index: var(--z-popover);
  padding: 4px 0;
}

.split-button__option {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 12px;
  font-size: .82rem;
  color: var(--t1);
  cursor: pointer;
  white-space: nowrap;
}

.split-button__option:hover {
  background: var(--bg4);
}

.split-button__option--active {
  color: var(--ac);
}

.split-button__option--disabled {
  opacity: .4;
  cursor: not-allowed;
}
.split-button__option--disabled:hover {
  background: transparent;
}

.split-button__option-label {
  flex: 1;
}

.split-button__check {
  font-size: 16px;
  margin-left: auto;
}

@keyframes split-button-spin {
  to { transform: rotate(360deg) }
}
.split-button__spin {
  animation: split-button-spin 1s linear infinite;
}
</style>
