<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import MsIcon from '@/components/ui/MsIcon.vue'
import { useFileViewerStore } from '@/stores/fileViewer'
import type { AgentImageAttachment, AgentMessage } from '@/types/agent'
import AgentMarkdown from './AgentMarkdown.vue'
import {
  formatAttachmentSize,
  formatShortTime,
  getAttachmentIcon,
  isImageAttachment,
  resolveImageSrc,
} from './agentImageUtils'

defineOptions({ name: 'AgentMessageItem' })

const USER_FOLD_OVER_LINES = 12
const USER_FOLD_SHOW_LINES = 8

const props = withDefaults(defineProps<{
  msg: AgentMessage
  nowTick?: number
  copied?: boolean
  revertBusy?: boolean
  revertDisabled?: boolean
  streaming?: boolean
  images?: readonly AgentImageAttachment[]
}>(), {
  nowTick: 0,
  copied: false,
  revertBusy: false,
  revertDisabled: false,
  streaming: false,
})

const emit = defineEmits<{
  previewImage: [images: string[], index: number]
  imageLoad: []
  copy: [msg: AgentMessage]
  revert: [msg: AgentMessage]
}>()

const { t, locale } = useI18n({ useScope: 'global' })
const fileViewerStore = useFileViewerStore()

const surfaceRef = ref<HTMLElement | null>(null)
const userTextRef = ref<HTMLParagraphElement | null>(null)
const userExpanded = ref(false)
const userOverflowing = ref(estimateLongUserText(props.msg))
let userTextObserver: ResizeObserver | null = null

function estimateLongUserText(msg: AgentMessage): boolean {
  if (msg.role !== 'user' || !msg.text) return false
  const newlineCount = msg.text.split('\n').length
  return newlineCount > USER_FOLD_OVER_LINES || msg.text.length > 720
}

function measureUserTextOverflow() {
  const el = userTextRef.value
  if (!el || props.msg.role !== 'user' || !props.msg.text) {
    userOverflowing.value = false
    return
  }
  const style = window.getComputedStyle(el)
  const lh = parseFloat(style.lineHeight) || (parseFloat(style.fontSize) * 1.6) || 22
  userOverflowing.value = el.scrollHeight > lh * (USER_FOLD_OVER_LINES + 0.3)
}

function findScrollParent(el: HTMLElement | null): HTMLElement | null {
  let cur = el?.parentElement ?? null
  while (cur) {
    const oy = window.getComputedStyle(cur).overflowY
    if (oy === 'auto' || oy === 'scroll') return cur
    cur = cur.parentElement
  }
  return null
}

function toggleUserFold() {
  if (!userExpanded.value) {
    userExpanded.value = true
    return
  }
  const surface = surfaceRef.value
  const scroller = findScrollParent(surface)
  const beforeHeight = surface?.getBoundingClientRect().height ?? 0
  const beforeTop = surface?.getBoundingClientRect().top ?? 0
  const scrollerTop = scroller?.getBoundingClientRect().top ?? 0

  userExpanded.value = false
  if (surface && scroller && beforeTop < scrollerTop) {
    void nextTick(() => {
      const afterHeight = surface.getBoundingClientRect().height
      const delta = beforeHeight - afterHeight
      if (delta > 0) {
        scroller.scrollTop = Math.max(0, scroller.scrollTop - delta)
      }
    })
  }
}

watch(
  () => [props.msg.id, props.msg.text] as const,
  ([nextId], [prevId]) => {
    if (nextId !== prevId) {
      userExpanded.value = false
      userOverflowing.value = estimateLongUserText(props.msg)
    }
    void nextTick(measureUserTextOverflow)
  },
)

onMounted(() => {
  if (props.msg.role !== 'user') return
  measureUserTextOverflow()
  const el = userTextRef.value
  if (el && typeof ResizeObserver !== 'undefined') {
    userTextObserver = new ResizeObserver(() => measureUserTextOverflow())
    userTextObserver.observe(el)
  }
})

onBeforeUnmount(() => {
  userTextObserver?.disconnect()
  userTextObserver = null
})

const showUserFolded = computed(() =>
  props.msg.role === 'user' && userOverflowing.value && !userExpanded.value,
)

const formattedTime = computed(() => {
  void props.nowTick
  return formatShortTime(props.msg.timestamp, locale.value, t('agent.sessions.created_just_now'))
})

const allAttachments = computed<readonly AgentImageAttachment[]>(() =>
  props.images ?? props.msg.images ?? [],
)

const resolvedImages = computed<string[]>(() =>
  allAttachments.value
    .filter((att) => isImageAttachment(att))
    .map(resolveImageSrc)
    .filter(Boolean),
)

const nonImageAttachments = computed<AgentImageAttachment[]>(() =>
  allAttachments.value.filter((att) => !isImageAttachment(att)),
)

function openNonImageAttachment(att: AgentImageAttachment) {
  if (att.path) {
    void fileViewerStore.openFileLink(att.path)
    return
  }
  const url = att.preview_url || (att.data?.startsWith('/') ? att.data : '')
  if (url) {
    window.open(url, '_blank', 'noopener,noreferrer')
  }
}

function getImageGridClass(count: number): string {
  if (count <= 1) return 'is-single'
  if (count === 2) return 'is-two'
  return 'is-grid'
}
</script>

<template>
  <article
    class="msg-row"
    :class="`msg-row--${msg.role}`"
  >
    <template v-if="msg.role === 'user'">
      <div class="user-turn">
        <div ref="surfaceRef" class="user-surface">
          <div
            v-if="resolvedImages.length"
            class="msg-images"
            :class="getImageGridClass(resolvedImages.length)"
          >
            <button
              v-for="(src, idx) in resolvedImages"
              :key="`${msg.id}-img-${idx}`"
              type="button"
              class="msg-img-btn"
              :title="t('agent.message.view_image')"
              @click="emit('previewImage', resolvedImages, idx)"
            >
              <img :src="src" alt="" loading="lazy" @load="emit('imageLoad')" />
            </button>
          </div>
          <div v-if="nonImageAttachments.length" class="msg-files">
            <button
              v-for="(att, idx) in nonImageAttachments"
              :key="`${msg.id}-file-${idx}`"
              type="button"
              class="msg-file-chip"
              :title="att.path || att.name || att.uploaded_filename"
              @click="openNonImageAttachment(att)"
            >
              <MsIcon :name="getAttachmentIcon(att)" size="xs" class="msg-file-chip__icon" />
              <span class="msg-file-chip__name">{{ att.name || att.uploaded_filename || 'file' }}</span>
              <span v-if="formatAttachmentSize(att.size)" class="msg-file-chip__size">
                {{ formatAttachmentSize(att.size) }}
              </span>
            </button>
          </div>
          <p
            v-if="msg.text"
            ref="userTextRef"
            class="user-text"
            :class="{ 'is-folded': showUserFolded }"
            :style="showUserFolded ? { '--user-fold-lines': String(USER_FOLD_SHOW_LINES) } : undefined"
          >
            {{ msg.text }}
          </p>
          <button
            v-if="msg.text && userOverflowing"
            type="button"
            class="user-fold-toggle"
            :aria-expanded="userExpanded"
            @click="toggleUserFold"
          >
            <span>{{ userExpanded ? t('agent.message.show_less') : t('agent.message.show_more') }}</span>
            <MsIcon :name="userExpanded ? 'expand_less' : 'expand_more'" size="xxs" />
          </button>
        </div>

        <div
          class="msg-actions msg-actions--user"
          :class="{ 'is-visible': revertBusy || copied }"
        >
          <time class="msg-time">{{ formattedTime }}</time>

          <button
            v-if="msg.text"
            type="button"
            class="msg-action-btn"
            :class="{ 'is-positive': copied }"
            :title="copied ? t('agent.message.copied') : t('agent.message.copy_reply')"
            :aria-label="copied ? t('agent.message.copied') : t('agent.message.copy_reply')"
            @click="emit('copy', msg)"
          >
            <MsIcon :name="copied ? 'check' : 'content_copy'" size="xxs" />
          </button>

          <button
            v-if="msg.entry_id"
            type="button"
            class="msg-action-btn"
            :disabled="revertDisabled"
            :title="t('agent.message.revert')"
            :aria-label="t('agent.message.revert')"
            @click="emit('revert', msg)"
          >
            <MsIcon
              :name="revertBusy ? 'progress_activity' : 'undo'"
              size="xxs"
              :class="{ 'is-spin': revertBusy }"
            />
          </button>
        </div>
      </div>
    </template>

    <template v-else-if="msg.role === 'assistant'">
      <div class="ast-text-block">
        <AgentMarkdown
          v-if="msg.text"
          :content="msg.text"
          :streaming="streaming"
          class="ast-prose"
        />

        <div
          v-if="resolvedImages.length"
          class="msg-images msg-images--ast"
          :class="getImageGridClass(resolvedImages.length)"
        >
          <button
            v-for="(src, idx) in resolvedImages"
            :key="`${msg.id}-aimg-${idx}`"
            type="button"
            class="msg-img-btn"
            :title="t('agent.message.view_image')"
            @click="emit('previewImage', resolvedImages, idx)"
          >
            <img :src="src" alt="" loading="lazy" @load="emit('imageLoad')" />
          </button>
        </div>
      </div>
    </template>

    <template v-else>
      <div class="sys-pill">{{ msg.text }}</div>
    </template>
  </article>
</template>

<style scoped>
.msg-row {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.msg-row--user {
  align-items: flex-end;
}

.msg-row--system {
  align-items: center;
}

.sys-pill {
  padding: 3px 10px;
  border-radius: var(--r-pill);
  background: var(--msg-user-bg);
  border: 1px solid var(--msg-hairline);
  color: var(--msg-muted);
  font-size: var(--text-xxs);
}

.user-turn {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 3px;
  width: 100%;
  min-width: 0;
}

.user-surface {
  display: flex;
  flex-direction: column;
  width: fit-content;
  max-width: min(85%, 640px);
  padding: 10px 12px;
  border-radius: var(--r-md);
  background: var(--msg-user-bg);
  border: 1px solid var(--msg-border);
  color: var(--read-fg);
  font-size: var(--agent-font-size, var(--text-base));
  line-height: 1.65;
  word-break: break-word;
  overflow-wrap: anywhere;
}

.user-text {
  margin: 0;
  white-space: pre-wrap;
}

.user-text.is-folded {
  max-height: calc(var(--user-fold-lines, 8) * 1.6em);
  overflow: hidden;
  -webkit-mask-image: linear-gradient(180deg, #000 66%, transparent 100%);
  mask-image: linear-gradient(180deg, #000 66%, transparent 100%);
}

.user-fold-toggle {
  align-self: flex-start;
  margin-top: 4px;
  padding: 2px 6px 2px 4px;
  border: 0;
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--ac2);
  font: inherit;
  font-size: var(--text-xs);
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}

:global([data-theme="light"]) .user-fold-toggle {
  color: var(--ac);
}

.user-fold-toggle:hover {
  background: color-mix(in srgb, var(--ac) 12%, transparent);
}

.ast-text-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.ast-prose {
  color: var(--read-fg);
  font-size: var(--agent-font-size, var(--text-base));
  line-height: 1.72;
  min-width: 0;
  overflow-wrap: anywhere;
}

.msg-images {
  display: grid;
  gap: 6px;
}

.msg-images.is-single {
  grid-template-columns: minmax(0, 220px);
}

.msg-images.is-two {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  max-width: 280px;
}

.msg-images.is-grid {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  max-width: 320px;
}

.user-surface .msg-images {
  align-self: flex-end;
  max-width: 100%;
  margin-bottom: 6px;
}

.user-surface .msg-images:last-child {
  margin-bottom: 0;
}

.msg-files {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 6px;
}

.msg-files:last-child {
  margin-bottom: 0;
}

.msg-file-chip {
  max-width: 100%;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 9px;
  border-radius: var(--r-sm);
  border: 1px solid var(--msg-hairline);
  background: var(--bg-in);
  color: var(--t1);
  font: inherit;
  font-size: var(--text-xs);
  cursor: pointer;
  transition: border-color 0.14s ease, background 0.14s ease;
}

.msg-file-chip:hover {
  border-color: color-mix(in srgb, var(--ac) 55%, var(--bd));
}

.msg-file-chip__icon {
  flex-shrink: 0;
  color: var(--t2);
}

.msg-file-chip__name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}

.msg-file-chip__size {
  flex-shrink: 0;
  font-size: var(--text-xxs);
  color: var(--t3);
  font-family: var(--font-tabular);
  font-variant-numeric: tabular-nums;
}

.msg-img-btn {
  padding: 0;
  border: 1px solid var(--msg-hairline);
  border-radius: var(--r-md);
  background: var(--bg-in);
  overflow: hidden;
  cursor: zoom-in;
  display: block;
  transition: border-color 0.15s ease;
}

.msg-img-btn:hover {
  border-color: color-mix(in srgb, var(--ac) 60%, var(--bd));
}

.msg-images.is-single .msg-img-btn img {
  display: block;
  width: 100%;
  max-height: 220px;
  object-fit: cover;
}

.msg-images.is-two .msg-img-btn,
.msg-images.is-grid .msg-img-btn {
  aspect-ratio: 1;
}

.msg-images.is-two .msg-img-btn img,
.msg-images.is-grid .msg-img-btn img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.msg-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 20px;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.14s ease;
}

.msg-row:hover .msg-actions,
.msg-row:focus-within .msg-actions,
.msg-actions.is-visible {
  opacity: 1;
  pointer-events: auto;
}

@media (hover: none) {
  .msg-actions {
    opacity: 1;
    pointer-events: auto;
  }
}

.msg-time {
  font-size: var(--text-xxs);
  color: var(--msg-muted);
  font-family: var(--font-tabular);
  font-variant-numeric: tabular-nums;
  padding: 0 2px;
}

.msg-action-btn {
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--msg-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease;
}

.msg-action-btn:hover:not(:disabled) {
  background: var(--msg-hover);
  color: var(--t1);
}

.msg-action-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.msg-action-btn.is-positive {
  color: var(--msg-positive);
}

.is-spin {
  animation: spin 1s linear infinite;
}

@media (prefers-reduced-motion: reduce) {
  .is-spin {
    animation: none;
  }
  .msg-actions,
  .msg-action-btn,
  .msg-img-btn {
    transition: none;
  }
}
</style>
