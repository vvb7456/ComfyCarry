<script setup lang="ts">
import { onBeforeUnmount, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import MsIcon from '@/components/ui/MsIcon.vue'
import { useAgentStore } from '@/stores/agent'

defineOptions({ name: 'AgentTakeoverOverlay' })

const { t } = useI18n({ useScope: 'global' })
const agentStore = useAgentStore()

function onKeydown(event: KeyboardEvent) {
  if (!agentStore.isTakeoverActive || event.defaultPrevented) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    void agentStore.stopAndTakeOver()
  }
}

function blockInteraction(event: Event) {
  event.preventDefault()
  event.stopPropagation()
}

watch(
  () => agentStore.isTakeoverActive,
  (active) => {
    if (active) {
      window.addEventListener('keydown', onKeydown)
    } else {
      window.removeEventListener('keydown', onKeydown)
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <Teleport to="body">
    <!-- 过渡放在内层元素上，避免根容器在 opacity < 1 时形成临时 z-index: 0 层叠上下文导致闪层 -->
    <Transition name="agent-takeover-fade" :duration="200">
      <div v-if="agentStore.isTakeoverActive" class="agent-takeover-root">
        <div
          class="agent-takeover-shield"
          aria-hidden="true"
          @mousedown.capture="blockInteraction"
          @pointerdown.capture="blockInteraction"
          @click.capture="blockInteraction"
          @dblclick.capture="blockInteraction"
          @contextmenu.capture="blockInteraction"
          @wheel.capture.prevent="blockInteraction"
          @touchmove.capture.prevent="blockInteraction"
        />

        <div class="agent-takeover-glow" aria-hidden="true" />

        <div
          class="agent-takeover-bar"
          role="status"
          aria-live="assertive"
        >
          <span class="agent-takeover-dot" aria-hidden="true" />
          <span class="agent-takeover-badge">{{ t('agent.takeover.badge') }}</span>
          <span class="agent-takeover-sep" aria-hidden="true" />
          <span
            class="agent-takeover-summary"
            :title="agentStore.takeover.summary || t('agent.takeover.default_summary')"
          >
            {{ agentStore.takeover.summary || t('agent.takeover.default_summary') }}
          </span>
          <button
            type="button"
            class="agent-takeover-stop"
            :title="t('agent.takeover.esc_hint')"
            @click="agentStore.stopAndTakeOver()"
          >
            <MsIcon name="pan_tool" size="xs" />
            <span>{{ t('agent.takeover.stop_btn') }}</span>
            <kbd class="agent-takeover-kbd">Esc</kbd>
          </button>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.agent-takeover-root {
  position: fixed;
  inset: 0;
  pointer-events: none;
}

.agent-takeover-shield {
  position: fixed;
  inset: 0;
  z-index: 940;
  background: transparent;
  pointer-events: auto;
  cursor: not-allowed;
}

.agent-takeover-glow {
  position: fixed;
  inset: 0;
  z-index: 941;
  pointer-events: none;
  border: 1.5px solid color-mix(in srgb, var(--ac) 52%, transparent);
  box-shadow: inset 0 0 18px color-mix(in srgb, var(--ac) 16%, transparent);
  animation: agent-takeover-breathe 2.6s ease-in-out infinite;
}

:global([data-theme="light"]) .agent-takeover-glow {
  border-color: color-mix(in srgb, var(--ac) 44%, transparent);
  box-shadow: inset 0 0 14px color-mix(in srgb, var(--ac) 10%, transparent);
}

@keyframes agent-takeover-breathe {
  0%, 100% {
    opacity: 0.72;
  }
  50% {
    opacity: 1;
  }
}

.agent-takeover-bar {
  position: fixed;
  top: max(12px, env(safe-area-inset-top));
  left: 50%;
  transform: translateX(-50%);
  z-index: 960;
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: min(620px, calc(100vw - 32px));
  padding: 5px 6px 5px 12px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--bg3) 96%, transparent);
  border: 1px solid color-mix(in srgb, var(--ac) 34%, var(--bd));
  box-shadow: var(--sh);
  -webkit-backdrop-filter: blur(10px);
  backdrop-filter: blur(10px);
  color: var(--t1);
}

:global([data-theme="light"]) .agent-takeover-bar {
  background: color-mix(in srgb, var(--bg3) 96%, transparent);
  border-color: color-mix(in srgb, var(--ac) 26%, var(--bd));
  box-shadow: 0 12px 32px color-mix(in srgb, var(--t1) 10%, transparent), var(--sh);
}

.agent-takeover-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--ac);
  animation: agent-takeover-dot 2s ease-in-out infinite;
}

@keyframes agent-takeover-dot {
  0%, 100% {
    opacity: 0.5;
  }
  50% {
    opacity: 1;
  }
}

.agent-takeover-badge {
  flex-shrink: 0;
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--ac2);
  white-space: nowrap;
}

:global([data-theme="light"]) .agent-takeover-badge {
  color: var(--ac);
}

.agent-takeover-sep {
  width: 1px;
  height: 12px;
  flex-shrink: 0;
  background: color-mix(in srgb, var(--bd) 75%, transparent);
}

.agent-takeover-summary {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--text-xs);
  color: var(--t2);
}

.agent-takeover-stop {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border: 0;
  border-radius: var(--r-pill);
  background: var(--red);
  color: var(--t-inv);
  font: inherit;
  font-size: var(--text-xs);
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: filter .15s ease, transform .12s ease;
}

.agent-takeover-stop:hover {
  filter: brightness(1.08);
}

.agent-takeover-stop:active {
  transform: scale(0.97);
}

.agent-takeover-kbd {
  display: inline-flex;
  align-items: center;
  padding: 1px 5px;
  border-radius: var(--r-xs);
  background: color-mix(in srgb, var(--t-inv) 20%, transparent);
  font-family: var(--font-mono);
  font-size: var(--text-xxs);
  font-weight: 500;
  line-height: 1.2;
}

.agent-takeover-fade-enter-active .agent-takeover-shield,
.agent-takeover-fade-leave-active .agent-takeover-shield,
.agent-takeover-fade-enter-active .agent-takeover-glow,
.agent-takeover-fade-leave-active .agent-takeover-glow {
  transition: opacity .2s ease;
}

.agent-takeover-fade-enter-active .agent-takeover-bar,
.agent-takeover-fade-leave-active .agent-takeover-bar {
  transition: opacity .2s ease, transform .2s cubic-bezier(.22, 1, .36, 1);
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
  transform: translateX(-50%) translateY(-8px);
}

@media (max-width: 600px) {
  .agent-takeover-badge,
  .agent-takeover-sep,
  .agent-takeover-kbd {
    display: none;
  }
  .agent-takeover-bar {
    gap: 6px;
    padding: 5px 5px 5px 10px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .agent-takeover-glow,
  .agent-takeover-dot {
    animation: none;
  }
}
</style>
