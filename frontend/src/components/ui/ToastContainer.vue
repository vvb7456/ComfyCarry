<script setup lang="ts">
import { useToast } from '@/composables/useToast'
import MsIcon from './MsIcon.vue'
import type { IconName } from '@/config/icon-codepoints'

defineOptions({ name: 'ToastContainer' })

const { items, remove } = useToast()

function triggerAction(id: number, onClick: () => void) {
  remove(id)
  onClick()
}

const iconMap: Record<string, IconName> = {
  success: 'check_circle',
  error: 'error',
  warning: 'warning',
  info: 'info',
}
</script>

<template>
  <Teleport to="body">
    <TransitionGroup name="cc-toast" tag="div" class="cc-toast-wrap">
      <div v-for="item in items" :key="item.id" class="cc-toast" :class="`cc-toast--${item.type}`">
        <MsIcon :name="iconMap[item.type] || 'info'" class="cc-toast__icon" />
        <span class="cc-toast__msg">{{ item.message }}</span>
        <button
          v-if="item.action"
          type="button"
          class="cc-toast__action"
          @click="triggerAction(item.id, item.action.onClick)"
        >
          {{ item.action.label }}
        </button>
      </div>
    </TransitionGroup>
  </Teleport>
</template>

<style scoped>
.cc-toast-wrap {
  position: fixed;
  /* 后台运行浮动条可见时上抬 (变量含浮动条高度 + 间距; 不可见时变量被移除 → 回落 24px) */
  bottom: calc(24px + var(--bg-run-bar-lift, 0px));
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--sp-2);
  z-index: var(--z-toast);
  pointer-events: none;
}

.cc-toast {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: 10px var(--sp-4);
  border-radius: var(--r);
  font-size: var(--text-sm);
  background: var(--bg2);
  border: 1px solid var(--bd);
  box-shadow: var(--sh);
  pointer-events: auto;
  max-width: 420px;
  white-space: nowrap;
}
.cc-toast--success { border-color: var(--green); color: var(--green); }
.cc-toast--error   { border-color: var(--red); color: var(--red); }
.cc-toast--warning { border-color: var(--amber); color: var(--amber); }
.cc-toast--info    { color: var(--t1); }

.cc-toast__icon { flex-shrink: 0; }
.cc-toast__msg  { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.cc-toast__action {
  flex-shrink: 0;
  margin-left: var(--sp-1);
  padding: 2px 8px;
  border: 0;
  border-radius: var(--r-sm);
  background: color-mix(in srgb, var(--ac) 16%, transparent);
  color: var(--ac2);
  font: inherit;
  font-size: var(--text-xs);
  font-weight: 500;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease;
}
.cc-toast__action:hover {
  background: color-mix(in srgb, var(--ac) 26%, transparent);
  color: var(--t1);
}
:global([data-theme="light"]) .cc-toast__action {
  color: var(--ac);
}

.cc-toast-enter-active,
.cc-toast-leave-active { transition: all .25s ease; }
.cc-toast-enter-from   { opacity: 0; transform: translateY(10px); }
.cc-toast-leave-to     { opacity: 0; transform: translateY(-10px) scale(.95); }
.cc-toast-move         { transition: transform .25s ease; }
</style>
