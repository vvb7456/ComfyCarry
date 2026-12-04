<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, ref, useSlots, watch } from 'vue'
import { useContext } from 'vue-stream-markdown'
import { getDocument, getDocumentBody, getOverlayContainer, isEscapeKeyEvent } from '@stream-markdown/core'
import { AGENT_MODAL_HOST_KEY } from './agentMarkdownContext'

defineOptions({ name: 'AgentMarkdownModal' })

const props = withDefaults(defineProps<{
  title?: string
  titleId?: string
  ariaLabel?: string
  zIndex?: number
  modalStyle?: Record<string, string | number | undefined>
  headerStyle?: Record<string, string | number | undefined>
  transition?: string
  close?: () => void
  open?: boolean
}>(), {
  zIndex: 9999,
  transition: 'stream-markdown-modal',
  open: false,
})

const emit = defineEmits<{
  'update:open': [value: boolean]
}>()

const slots = useSlots()
const { isDark, rootStyle } = useContext()
const agentHostRef = inject(AGENT_MODAL_HOST_KEY, null)

const fallbackTarget = ref<HTMLElement | undefined>(undefined)

// 带顶栏的弹窗来自表格/代码块「最大化」，限定在 Agent 窗口内容区内展开；
// 无顶栏的弹窗来自图片缩放灯箱，保持全屏视口展示。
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

const containerStyle = computed(() => ({
  ...rootStyle.value,
  ...props.modalStyle,
  zIndex: useContainedHost.value ? 35 : props.zIndex,
}))

function closeModal() {
  if (props.close) {
    props.close()
  } else {
    emit('update:open', false)
  }
}

function onKeyup(event: KeyboardEvent) {
  if (!props.open || !isEscapeKeyEvent(event)) return
  event.stopPropagation()
  closeModal()
}

let docRef: Document | null = null

watch(
  () => props.open,
  (isOpen) => {
    const doc = getDocument()
    if (!doc) return
    if (isOpen) {
      docRef = doc
      doc.addEventListener('keyup', onKeyup, true)
    } else if (docRef) {
      docRef.removeEventListener('keyup', onKeyup, true)
      docRef = null
    }
  },
  { immediate: true },
)

onMounted(() => {
  fallbackTarget.value = getOverlayContainer() || getDocumentBody() || undefined
})

onBeforeUnmount(() => {
  if (docRef) {
    docRef.removeEventListener('keyup', onKeyup, true)
    docRef = null
  }
})
</script>

<template>
  <Teleport v-if="teleportTarget" :to="teleportTarget">
    <Transition v-if="props.transition" :name="props.transition" appear>
      <div
        v-if="props.open"
        data-stream-markdown="modal"
        role="dialog"
        aria-modal="true"
        :aria-label="resolvedAriaLabel"
        :aria-labelledby="props.titleId"
        class="agent-markdown agent-markdown-modal-root"
        :class="[
          useContainedHost ? 'is-contained' : 'is-viewport',
        ]"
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
          <main data-stream-markdown="modal-body" class="agent-md-modal-body">
            <slot />
          </main>
        </div>
      </div>
    </Transition>
    <div
      v-else-if="props.open"
      data-stream-markdown="modal"
      role="dialog"
      aria-modal="true"
      :aria-label="resolvedAriaLabel"
      :aria-labelledby="props.titleId"
      class="agent-markdown-modal-root"
      :class="[
        useContainedHost ? 'is-contained' : 'is-viewport',
      ]"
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
        <main data-stream-markdown="modal-body" class="agent-md-modal-body">
          <slot />
        </main>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.agent-markdown-modal-root.is-contained {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg2);
}

:global([data-theme="light"]) .agent-markdown-modal-root.is-contained {
  background: var(--bg3);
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
