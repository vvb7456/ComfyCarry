<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import MsIcon from '@/components/ui/MsIcon.vue'
import type { AgentImageAttachment, AgentMessage } from '@/types/agent'
import AgentMarkdown from './AgentMarkdown.vue'
import { formatShortTime, resolveImageSrc } from './agentImageUtils'

defineOptions({ name: 'AgentMessageItem' })

const props = withDefaults(defineProps<{
  msg: AgentMessage
  nowTick?: number
  copied?: boolean
  rollbackConfirming?: boolean
  rollbackBusy?: boolean
  rollbackDisabled?: boolean
  streaming?: boolean
  images?: readonly AgentImageAttachment[]
}>(), {
  nowTick: 0,
  copied: false,
  rollbackConfirming: false,
  rollbackBusy: false,
  rollbackDisabled: false,
  streaming: false,
})

const emit = defineEmits<{
  previewImage: [images: string[], index: number]
  imageLoad: []
  copy: [msg: AgentMessage]
  requestRollback: [msg: AgentMessage]
  confirmRollback: [msg: AgentMessage]
  cancelRollback: []
}>()

const { t, locale } = useI18n({ useScope: 'global' })

const formattedTime = computed(() => {
  void props.nowTick
  return formatShortTime(props.msg.timestamp, locale.value, t('agent.sessions.created_just_now'))
})

const resolvedImages = computed<string[]>(() => {
  const list = props.images ?? props.msg.images
  if (!list?.length) return []
  return list.map(resolveImageSrc).filter(Boolean)
})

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
        <div class="user-surface">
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
          <p v-if="msg.text" class="user-text">{{ msg.text }}</p>
        </div>

        <div
          class="msg-actions msg-actions--user"
          :class="{ 'is-visible': rollbackConfirming || rollbackBusy || copied }"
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

          <template v-if="msg.entry_id">
            <span v-if="rollbackConfirming" class="rollback-confirm">
              <span class="rollback-confirm__label">{{ t('agent.message.rollback_confirm') }}</span>
              <button
                type="button"
                class="msg-action-btn is-confirm"
                :title="t('agent.message.confirm')"
                :aria-label="t('agent.message.confirm')"
                @click="emit('confirmRollback', msg)"
              >
                <MsIcon name="check" size="xxs" />
              </button>
              <button
                type="button"
                class="msg-action-btn"
                :title="t('agent.message.cancel')"
                :aria-label="t('agent.message.cancel')"
                @click="emit('cancelRollback')"
              >
                <MsIcon name="close" size="xxs" />
              </button>
            </span>
            <button
              v-else
              type="button"
              class="msg-action-btn"
              :disabled="rollbackDisabled"
              :title="t('agent.message.rollback_here')"
              :aria-label="t('agent.message.rollback_here')"
              @click="emit('requestRollback', msg)"
            >
              <MsIcon
                :name="rollbackBusy ? 'progress_activity' : 'history'"
                size="xxs"
                :class="{ 'is-spin': rollbackBusy }"
              />
            </button>
          </template>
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
  color: var(--t1);
  font-size: var(--agent-font-size, var(--text-base));
  line-height: 1.6;
  word-break: break-word;
  overflow-wrap: anywhere;
}

.user-text {
  margin: 0;
  white-space: pre-wrap;
}

.ast-text-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.ast-prose {
  color: var(--t1);
  font-size: var(--agent-font-size, var(--text-base));
  line-height: 1.65;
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

.msg-action-btn.is-confirm {
  color: var(--amber);
}

.rollback-confirm {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 0 4px 0 6px;
  border-radius: var(--r-sm);
  background: color-mix(in srgb, var(--amber) 12%, transparent);
  border: 1px solid color-mix(in srgb, var(--amber) 35%, transparent);
}

.rollback-confirm__label {
  font-size: var(--text-xxs);
  color: var(--amber);
  font-weight: 500;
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
