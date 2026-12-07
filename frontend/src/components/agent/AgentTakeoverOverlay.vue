<script setup lang="ts">
import { onBeforeUnmount, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseButton from '@/components/ui/BaseButton.vue'
import MsIcon from '@/components/ui/MsIcon.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { useEscapeLayer } from '@/composables/useEscapeStack'
import { useAgentStore } from '@/stores/agent'

defineOptions({ name: 'AgentTakeoverOverlay' })

const { t } = useI18n({ useScope: 'global' })
const agentStore = useAgentStore()

function isAllowedTarget(target: EventTarget | null): boolean {
  if (target instanceof Element) {
    return Boolean(target.closest('[data-agent-takeover-allow]'))
  }
  const active = document.activeElement
  return active instanceof Element && Boolean(active.closest('[data-agent-takeover-allow]'))
}

function evictBackgroundFocus(): void {
  if (typeof document === 'undefined') return
  const active = document.activeElement
  if (
    active instanceof HTMLElement
    && active !== document.body
    && active !== document.documentElement
    && !active.closest('[data-agent-takeover-allow]')
  ) {
    active.blur()
  }
}

function onCaptureKeyboard(event: KeyboardEvent): void {
  if (!agentStore.isTakeoverActive) return
  if (event.key === 'Escape') return
  if (isAllowedTarget(event.target)) return
  event.preventDefault()
  event.stopPropagation()
}

function onCaptureBeforeInput(event: Event): void {
  if (!agentStore.isTakeoverActive) return
  if (isAllowedTarget(event.target)) return
  event.preventDefault()
  event.stopPropagation()
}

function blockInteraction(event: Event): void {
  event.preventDefault()
  event.stopPropagation()
}

let captureInstalled = false

function installCaptureGuards(): void {
  if (captureInstalled || typeof window === 'undefined') return
  window.addEventListener('keydown', onCaptureKeyboard, true)
  window.addEventListener('keypress', onCaptureKeyboard, true)
  window.addEventListener('keyup', onCaptureKeyboard, true)
  window.addEventListener('beforeinput', onCaptureBeforeInput, true)
  captureInstalled = true
}

function removeCaptureGuards(): void {
  if (!captureInstalled || typeof window === 'undefined') return
  window.removeEventListener('keydown', onCaptureKeyboard, true)
  window.removeEventListener('keypress', onCaptureKeyboard, true)
  window.removeEventListener('keyup', onCaptureKeyboard, true)
  window.removeEventListener('beforeinput', onCaptureBeforeInput, true)
  captureInstalled = false
}

useEscapeLayer({
  priority: 'takeover',
  enabled: () => agentStore.isTakeoverActive,
  onEscape: () => {
    void agentStore.stopAndTakeOver()
  },
})

watch(
  () => agentStore.isTakeoverActive,
  (active) => {
    if (active) {
      evictBackgroundFocus()
      installCaptureGuards()
    } else {
      removeCaptureGuards()
    }
  },
  { immediate: true, flush: 'sync' },
)

onBeforeUnmount(() => {
  removeCaptureGuards()
})
</script>

<template>
  <Teleport to="body">
    <!-- 根容器保持 position: static 且无 opacity/transform，避免建立层叠上下文把 shield(500)/bar(530) 锁死在同一层，
         确保 AgentWidget(520) 精确夹在 shield(500)/glow(501) 与 bar(530) 之间 -->
    <Transition name="agent-takeover-fade" :duration="180">
      <div v-if="agentStore.isTakeoverActive" class="agent-takeover-root">
        <div
          class="agent-takeover-shield"
          aria-hidden="true"
          @pointerdown.capture="blockInteraction"
          @mousedown.capture="blockInteraction"
          @click.capture="blockInteraction"
          @dblclick.capture="blockInteraction"
          @contextmenu.capture="blockInteraction"
          @wheel.capture.prevent="blockInteraction"
          @touchstart.capture.prevent="blockInteraction"
          @touchmove.capture.prevent="blockInteraction"
        />

        <div class="agent-takeover-glow" aria-hidden="true" />

        <div
          class="agent-takeover-bar"
          data-agent-takeover-allow
          role="status"
          aria-live="assertive"
        >
          <Spinner size="sm" />
          <span class="agent-takeover-label">{{ t('agent.takeover.label') }}</span>
          <BaseButton
            variant="default"
            size="sm"
            icon-only
            class="agent-takeover-stop"
            :aria-label="t('agent.takeover.stop_btn')"
            @click="agentStore.stopAndTakeOver()"
          >
            <MsIcon name="stop" color="var(--red)" />
          </BaseButton>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.agent-takeover-root {
  pointer-events: none;
}

.agent-takeover-shield {
  position: fixed;
  inset: 0;
  z-index: var(--z-takeover-shield);
  background: rgba(6, 8, 16, 0.22);
  pointer-events: auto;
  cursor: not-allowed;
  touch-action: none;
  overscroll-behavior: none;
}

:global([data-theme="light"]) .agent-takeover-shield {
  background: rgba(15, 23, 42, 0.08);
}

.agent-takeover-glow {
  position: fixed;
  inset: 0;
  z-index: var(--z-takeover-glow);
  pointer-events: none;
  box-shadow:
    inset 0 0 0 2.5px color-mix(in srgb, var(--ac2) 78%, transparent),
    inset 0 0 12px 3px color-mix(in srgb, var(--ac) 65%, transparent),
    inset 0 0 32px 5px color-mix(in srgb, var(--ac) 32%, transparent),
    inset 0 0 72px 2px color-mix(in srgb, var(--ac) 16%, transparent);
  animation: agent-takeover-breathe 4.6s ease-in-out infinite;
}

:global([data-theme="light"]) .agent-takeover-glow {
  box-shadow:
    inset 0 0 0 2.5px color-mix(in srgb, var(--ac) 72%, transparent),
    inset 0 0 12px 3px color-mix(in srgb, var(--ac) 48%, transparent),
    inset 0 0 28px 4px color-mix(in srgb, var(--ac) 24%, transparent),
    inset 0 0 64px 2px color-mix(in srgb, var(--ac) 11%, transparent);
}

@keyframes agent-takeover-breathe {
  0%, 100% {
    opacity: 0.72;
  }
  50% {
    opacity: 1;
  }
}

/* 对齐 BackgroundRunBar / ToastContainer 的卡片风格：--bg3 底、--ac 细边、--r 圆角、--sh 阴影 */
.agent-takeover-bar {
  position: fixed;
  top: max(14px, env(safe-area-inset-top));
  left: 50%;
  transform: translateX(-50%);
  z-index: var(--z-takeover-bar);
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: var(--sp-2);
  padding: 5px 6px 5px 12px;
  border-radius: var(--r);
  background: var(--bg3);
  border: 1px solid color-mix(in srgb, var(--ac) 65%, var(--bd));
  box-shadow: var(--sh);
  color: var(--t1);
  font-size: var(--text-sm);
}

.agent-takeover-label {
  font-weight: 500;
  white-space: nowrap;
}

.agent-takeover-stop {
  margin-left: var(--sp-1);
}

.agent-takeover-fade-enter-active .agent-takeover-shield,
.agent-takeover-fade-leave-active .agent-takeover-shield,
.agent-takeover-fade-enter-active .agent-takeover-glow,
.agent-takeover-fade-leave-active .agent-takeover-glow {
  transition: opacity .18s ease;
}

.agent-takeover-fade-enter-active .agent-takeover-bar,
.agent-takeover-fade-leave-active .agent-takeover-bar {
  transition: opacity .18s ease, transform .18s cubic-bezier(.22, 1, .36, 1);
}

.agent-takeover-fade-enter-from .agent-takeover-shield,
.agent-takeover-fade-leave-to .agent-takeover-shield,
.agent-takeover-fade-enter-from .agent-takeover-glow,
.agent-takeover-fade-leave-to .agent-takeover-glow {
  opacity: 0;
}

.agent-takeover-fade-enter-from .agent-takeover-bar,
.agent-takeover-fade-leave-to .agent-takeover-bar {
  opacity: 0;
  transform: translateX(-50%) translateY(-6px);
}

@media (prefers-reduced-motion: reduce) {
  .agent-takeover-glow {
    animation: none;
  }
}
</style>
