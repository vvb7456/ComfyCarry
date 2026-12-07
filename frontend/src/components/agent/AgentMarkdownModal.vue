<script setup lang="ts">
import { computed, inject, onMounted, ref, useSlots } from 'vue'
import { useContext } from 'vue-stream-markdown'
import { getDocumentBody, getOverlayContainer } from '@stream-markdown/core'
import { useEscapeLayer } from '@/composables/useEscapeStack'
import { useAgentStore } from '@/stores/agent'
import { resolveAgentFontSizePx } from '@/utils/agentConfig'
import { AGENT_MODAL_HOST_KEY } from './agentMarkdownContext'

defineOptions({ name: 'AgentMarkdownModal' })

const props = withDefaults(defineProps<{
  title?: string
  titleId?: string
  ariaLabel?: string
  modalStyle?: Record<string, string | number | undefined>
  headerStyle?: Record<string, string | number | undefined>
  transition?: string
  close?: () => void
  open?: boolean
}>(), {
  transition: 'stream-markdown-modal',
  open: false,
})

const emit = defineEmits<{
  'update:open': [value: boolean]
}>()

const slots = useSlots()
const { isDark, rootStyle } = useContext()
const agentHostRef = inject(AGENT_MODAL_HOST_KEY, null)
const agentStore = useAgentStore()

const fallbackTarget = ref<HTMLElement | undefined>(undefined)

// 带顶栏的弹窗来自表格/代码块「最大化」，在伴随窗内限定于宿主容器展开；
// 无顶栏的弹窗来自图片缩放灯箱，走全屏视口灯箱层。
const hasHeader = computed(() => Boolean(props.title || slots.title || slots.actions || slots.extra))
const useContainedHost = computed(() => hasHeader.value && Boolean(agentHostRef?.value))

const teleportTarget = computed<HTMLElement | undefined>(() => {
  if (useContainedHost.value && agentHostRef?.value) {
    return agentHostRef.value
  }
  return fallbackTarget.value
})

const resolvedAriaLabel = computed(() =>
  props.ariaLabel || (props.titleId ? undefined : props.title),
)

const resolvedZIndex = computed<string | number>(() => {
  if (useContainedHost.value) return 40
  return hasHeader.value ? 'var(--z-modal-base, 600)' : 'var(--z-lightbox, 800)'
})

const containerStyle = computed(() => ({
  ...rootStyle.value,
  '--agent-font-size': `${resolveAgentFontSizePx(agentStore.config.ui)}px`,
  ...props.modalStyle,
  zIndex: resolvedZIndex.value,
}))

function closeModal(): void {
  if (props.close) {
    props.close()
  } else {
    emit('update:open', false)
  }
}

useEscapeLayer({
  priority: 'lightbox',
  enabled: () => Boolean(props.open && !hasHeader.value),
  onEscape: () => {
    closeModal()
  },
})

useEscapeLayer({
  priority: 'modal',
  enabled: () => Boolean(props.open && hasHeader.value),
  onEscape: () => {
    closeModal()
  },
})

onMounted(() => {
  fallbackTarget.value = getOverlayContainer() || getDocumentBody() || undefined
})
</script>

<template>
  <Teleport v-if="teleportTarget" :to="teleportTarget">
    <Transition :name="props.transition || undefined" :css="Boolean(props.transition)" appear>
      <div
        v-if="props.open"
        data-stream-markdown="modal"
        data-agent-takeover-allow
        role="dialog"
        aria-modal="true"
        :aria-label="resolvedAriaLabel"
        :aria-labelledby="props.titleId"
        class="agent-markdown agent-markdown-modal-root"
        :class="useContainedHost ? 'is-contained' : 'is-viewport'"
        :style="containerStyle"
      >
        <div
          class="stream-markdown agent-markdown-modal-surface"
          :class="isDark ? 'dark' : 'light'"
        >
          <header
            v-if="hasHeader"
            data-stream-markdown="modal-header"
            class="agent-md-modal-header"
            :style="props.headerStyle"
          >
            <div :id="props.titleId" class="agent-md-modal-title">
              <slot name="title">{{ props.title }}</slot>
            </div>
            <div class="agent-md-modal-center">
              <slot name="header-center" />
            </div>
            <div class="agent-md-modal-actions">
              <slot name="actions" />
            </div>
          </header>
          <main data-stream-markdown="modal-body" class="agent-md-modal-body" data-scrollable>
            <slot />
          </main>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.agent-markdown-modal-root.is-contained {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  background: var(--read-bg);
}

.agent-markdown-modal-root.is-viewport {
  position: fixed;
  inset: 0;
  display: flex;
  flex-direction: column;
}

.agent-markdown-modal-surface {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  width: 100%;
  height: 100%;
  background: transparent;
}

.agent-md-modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-shrink: 0;
  padding: 6px 12px;
  position: relative;
}

.agent-md-modal-title {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
}

.agent-md-modal-center {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
}

.agent-md-modal-actions {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: flex-end;
}

.agent-md-modal-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
}
</style>
