<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import MsIcon from '@/components/ui/MsIcon.vue'
import type { IconName } from '@/config/icon-codepoints'
import type { AgentMessage, AgentPendingConfirm } from '@/types/agent'
import AgentMarkdown from './AgentMarkdown.vue'
import AgentToolCard from './AgentToolCard.vue'
import {
  extractImagesFromResult,
  formatShortTime,
  resolveImageSrc,
} from './agentImageUtils'

defineOptions({ name: 'AgentMessageItem' })

const props = defineProps<{
  msg: AgentMessage
  isContinuation: boolean
  isLastInAssistantTurn: boolean
  assistantTurnCopyText: string
  confirmMap: Map<string, AgentPendingConfirm>
  nowTick: number
  copied: boolean
  rollbackConfirming: boolean
  rollbackBusy: boolean
  rollbackDisabled: boolean
}>()

const emit = defineEmits<{
  previewImage: [images: string[], index: number]
  imageLoad: []
  copy: [msg: AgentMessage, overrideText?: string]
  requestRollback: [msg: AgentMessage]
  confirmRollback: [msg: AgentMessage]
  cancelRollback: []
}>()

const { t, locale } = useI18n({ useScope: 'global' })

const thinkingManualOpen = ref<boolean | undefined>(undefined)
const toolGroupManualOpen = ref<boolean | undefined>(undefined)

const formattedTime = computed(() => {
  void props.nowTick
  return formatShortTime(props.msg.timestamp, locale.value, t('agent.sessions.created_just_now'))
})

const messageImages = computed<string[]>(() => {
  if (!props.msg.images?.length) return []
  return props.msg.images.map(resolveImageSrc).filter(Boolean)
})

function getImageGridClass(count: number): string {
  if (count <= 1) return 'is-single'
  if (count === 2) return 'is-two'
  return 'is-grid'
}

const thinkingStreaming = computed(() =>
  Boolean(props.msg.streaming && !props.msg.thinking_collapsed),
)

const thinkingExpanded = computed(() => {
  if (thinkingManualOpen.value !== undefined) return thinkingManualOpen.value
  return thinkingStreaming.value
})

function toggleThinking() {
  thinkingManualOpen.value = !thinkingExpanded.value
}

interface ToolGroupSummary {
  total: number
  doneCount: number
  failedCount: number
  hasRunning: boolean
  hasPending: boolean
  hasFailed: boolean
  icon: IconName | null
  iconCls: string
  spin: boolean
  label: string
  durationText: string
}

const toolGroupSummary = computed<ToolGroupSummary>(() => {
  const list = props.msg.tool_calls ?? []
  let doneCount = 0
  let failedCount = 0
  let hasRunning = false
  let hasPending = false
  let totalMs = 0
  let hasMs = false

  for (const tc of list) {
    const isPending = tc.status === 'pending_confirm' || props.confirmMap.has(tc.call_id)
    if (isPending) {
      hasPending = true
    } else if (tc.status === 'running') {
      hasRunning = true
    } else if (tc.status === 'error' || tc.status === 'denied') {
      failedCount += 1
    } else {
      doneCount += 1
    }
    if (typeof tc.duration_ms === 'number' && Number.isFinite(tc.duration_ms) && tc.duration_ms >= 0) {
      totalMs += tc.duration_ms
      hasMs = true
    }
  }

  const total = list.length
  const hasFailed = failedCount > 0
  const durationText = hasMs
    ? (totalMs < 1000 ? `${Math.round(totalMs)}ms` : `${(totalMs / 1000).toFixed(totalMs < 10_000 ? 1 : 0)}s`)
    : ''

  if (hasPending) {
    return {
      total,
      doneCount,
      failedCount,
      hasRunning,
      hasPending,
      hasFailed,
      icon: 'shield',
      iconCls: 'is-pending',
      spin: false,
      label: t('agent.tool.group_pending', { count: total }),
      durationText,
    }
  }
  if (hasRunning) {
    const finished = Math.min(total, doneCount + failedCount + 1)
    return {
      total,
      doneCount,
      failedCount,
      hasRunning,
      hasPending,
      hasFailed,
      icon: 'progress_activity',
      iconCls: 'is-running',
      spin: true,
      label: t('agent.tool.group_running', { done: finished, total }),
      durationText,
    }
  }
  if (hasFailed) {
    return {
      total,
      doneCount,
      failedCount,
      hasRunning,
      hasPending,
      hasFailed,
      icon: 'error_outline',
      iconCls: 'is-error',
      spin: false,
      label: t('agent.tool.group_error', { total, failed: failedCount }),
      durationText,
    }
  }
  return {
    total,
    doneCount,
    failedCount,
    hasRunning,
    hasPending,
    hasFailed,
    icon: null,
    iconCls: '',
    spin: false,
    label: t('agent.tool.group_done', { count: total }),
    durationText,
  }
})

const toolGroupExpanded = computed(() => {
  if (toolGroupSummary.value.hasPending) return true
  if (toolGroupManualOpen.value !== undefined) return toolGroupManualOpen.value
  return toolGroupSummary.value.hasRunning || toolGroupSummary.value.hasFailed
})

function toggleToolGroup() {
  if (toolGroupSummary.value.hasPending) return
  toolGroupManualOpen.value = !toolGroupExpanded.value
}

const toolGroupImages = computed<string[]>(() => {
  const tools = props.msg.tool_calls
  if (!tools || tools.length < 2) return []
  const out: string[] = []
  const seen = new Set<string>()
  const add = (src: string) => {
    if (src && !seen.has(src)) {
      seen.add(src)
      out.push(src)
    }
  }
  for (const tc of tools) {
    if (tc.images?.length) {
      for (const img of tc.images) add(resolveImageSrc(img))
    }
    for (const url of extractImagesFromResult(tc.result)) {
      add(url)
    }
  }
  return out
})
</script>

<template>
  <article
    class="msg-row"
    :class="[
      `msg-row--${msg.role}`,
      { 'is-continuation': isContinuation },
    ]"
  >
    <!-- 用户消息 = 克制表面块 -->
    <template v-if="msg.role === 'user'">
      <div class="user-turn">
        <div class="user-surface">
          <div
            v-if="messageImages.length"
            class="msg-images"
            :class="getImageGridClass(messageImages.length)"
          >
            <button
              v-for="(src, idx) in messageImages"
              :key="`${msg.id}-img-${idx}`"
              type="button"
              class="msg-img-btn"
              :title="t('agent.message.view_image')"
              @click="emit('previewImage', messageImages, idx)"
            >
              <img :src="src" alt="" loading="lazy" @load="emit('imageLoad')" />
            </button>
          </div>
          <p v-if="msg.text" class="user-text">{{ msg.text }}</p>
        </div>

        <div
          class="msg-actions msg-actions--user"
          :class="{
            'is-visible': rollbackConfirming || rollbackBusy || copied,
          }"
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

    <!-- 助手消息 = 无框全宽编辑级文档流 -->
    <template v-else-if="msg.role === 'assistant'">
      <div class="ast-turn">
        <div v-if="msg.thinking" class="thinking-section">
          <button
            type="button"
            class="thinking-trigger"
            :class="{ 'is-streaming': thinkingStreaming }"
            :aria-expanded="thinkingExpanded"
            @click="toggleThinking"
          >
            <span class="thinking-label">
              {{ thinkingStreaming ? t('agent.thinking.running') : t('agent.thinking.label') }}
            </span>
            <MsIcon
              v-if="thinkingStreaming"
              name="progress_activity"
              size="xxs"
              class="thinking-spinner is-spin"
            />
            <MsIcon
              name="chevron_right"
              size="xxs"
              class="thinking-chevron"
              :class="{ 'is-open': thinkingExpanded }"
            />
          </button>
          <div
            class="thinking-collapse"
            :class="{ 'is-open': thinkingExpanded }"
          >
            <div class="thinking-collapse-inner">
              <div class="thinking-body">{{ msg.thinking }}</div>
            </div>
          </div>
        </div>

        <template v-if="msg.tool_calls?.length">
          <div v-if="msg.tool_calls.length === 1" class="tool-single">
            <AgentToolCard
              :tool-call="msg.tool_calls[0]!"
              :pending-confirm="confirmMap.get(msg.tool_calls[0]!.call_id)"
              @preview-image="(imgs, idx) => emit('previewImage', imgs, idx)"
              @image-load="emit('imageLoad')"
            />
          </div>

          <div v-else class="tool-group">
            <button
              type="button"
              class="tool-group-trigger"
              :class="{ 'is-locked': toolGroupSummary.hasPending }"
              :aria-expanded="toolGroupExpanded"
              @click="toggleToolGroup"
            >
              <span class="tool-group-label">{{ toolGroupSummary.label }}</span>
              <span
                v-if="toolGroupSummary.durationText"
                class="tool-group-duration"
              >
                {{ toolGroupSummary.durationText }}
              </span>
              <span
                v-if="toolGroupSummary.icon"
                class="tool-group-icon"
                :class="toolGroupSummary.iconCls"
              >
                <MsIcon
                  :name="toolGroupSummary.icon"
                  size="xxs"
                  :class="{ 'is-spin': toolGroupSummary.spin }"
                />
              </span>
              <MsIcon
                name="chevron_right"
                size="xxs"
                class="tool-group-chevron"
                :class="{ 'is-open': toolGroupExpanded }"
              />
            </button>

            <div v-if="toolGroupExpanded" class="tool-timeline">
              <AgentToolCard
                v-for="tc in msg.tool_calls"
                :key="tc.call_id"
                :tool-call="tc"
                :pending-confirm="confirmMap.get(tc.call_id)"
                @preview-image="(imgs, idx) => emit('previewImage', imgs, idx)"
                @image-load="emit('imageLoad')"
              />
            </div>

            <div
              v-else-if="toolGroupImages.length"
              class="msg-images msg-images--tool-summary"
              :class="getImageGridClass(toolGroupImages.length)"
            >
              <button
                v-for="(src, idx) in toolGroupImages"
                :key="`${msg.id}-tgimg-${idx}`"
                type="button"
                class="msg-img-btn"
                :title="t('agent.message.view_image')"
                @click="emit('previewImage', toolGroupImages, idx)"
              >
                <img :src="src" alt="" loading="lazy" @load="emit('imageLoad')" />
              </button>
            </div>
          </div>
        </template>

        <AgentMarkdown
          v-if="msg.text"
          :content="msg.text"
          :streaming="Boolean(msg.streaming)"
          class="ast-prose"
        />

        <div
          v-else-if="msg.streaming && !msg.thinking && !(msg.tool_calls && msg.tool_calls.length)"
          class="ast-waiting"
          aria-label="Loading"
        >
          <span class="ast-waiting-dot" />
          <span class="ast-waiting-dot" />
          <span class="ast-waiting-dot" />
        </div>

        <div
          v-if="messageImages.length"
          class="msg-images msg-images--ast"
          :class="getImageGridClass(messageImages.length)"
        >
          <button
            v-for="(src, idx) in messageImages"
            :key="`${msg.id}-aimg-${idx}`"
            type="button"
            class="msg-img-btn"
            :title="t('agent.message.view_image')"
            @click="emit('previewImage', messageImages, idx)"
          >
            <img :src="src" alt="" loading="lazy" @load="emit('imageLoad')" />
          </button>
        </div>

        <div v-if="msg.error" class="msg-error" role="alert">
          <MsIcon name="error_outline" size="xs" class="msg-error__icon" />
          <span>{{ msg.error }}</span>
        </div>

        <div
          v-if="isLastInAssistantTurn && (!msg.streaming || msg.aborted)"
          class="msg-actions msg-actions--ast"
          :class="{ 'is-visible': Boolean(msg.aborted) || copied }"
        >
          <span v-if="msg.aborted" class="msg-aborted">
            <MsIcon name="stop_circle" size="xxs" />
            {{ t('agent.message.aborted') }}
          </span>

          <button
            v-if="assistantTurnCopyText"
            type="button"
            class="msg-action-btn"
            :class="{ 'is-positive': copied }"
            :title="copied ? t('agent.message.copied') : t('agent.message.copy_reply')"
            :aria-label="copied ? t('agent.message.copied') : t('agent.message.copy_reply')"
            @click="emit('copy', msg, assistantTurnCopyText)"
          >
            <MsIcon :name="copied ? 'check' : 'content_copy'" size="xxs" />
          </button>

          <time class="msg-time">{{ formattedTime }}</time>
        </div>
      </div>
    </template>

    <!-- 系统消息 -->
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

.msg-row--assistant.is-continuation {
  margin-top: -12px;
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

.user-surface .msg-images {
  align-self: flex-end;
  max-width: 100%;
}

.user-surface .msg-images.is-two {
  grid-template-columns: repeat(2, minmax(0, 137px));
  max-width: min(280px, 100%);
}

.user-surface .msg-images.is-grid {
  grid-template-columns: repeat(3, minmax(0, 102px));
  max-width: min(320px, 100%);
}

.user-text {
  margin: 0;
  white-space: pre-wrap;
}

.ast-turn {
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

.ast-waiting {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 22px;
  padding: 2px 0;
}

.ast-waiting-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--msg-muted);
  animation: waiting-pulse 1.2s ease-in-out infinite;
}
.ast-waiting-dot:nth-child(2) { animation-delay: .16s; }
.ast-waiting-dot:nth-child(3) { animation-delay: .32s; }

@keyframes waiting-pulse {
  0%, 80%, 100% { transform: scale(0.75); opacity: 0.35; }
  40% { transform: scale(1.05); opacity: 0.95; }
}

.msg-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 20px;
  opacity: 0;
  pointer-events: none;
  transition: opacity .14s ease;
}

.msg-actions--user {
  align-self: flex-end;
  justify-content: flex-end;
  max-width: 100%;
}

.msg-actions--ast {
  justify-content: flex-start;
  margin-top: -2px;
}

.msg-row:hover .msg-actions,
.msg-actions:focus-within,
.msg-actions.is-visible {
  opacity: 1;
  pointer-events: auto;
}

@media (hover: none) and (pointer: coarse) {
  .msg-actions {
    opacity: 0.72;
    pointer-events: auto;
  }
}

.msg-time {
  font-size: var(--text-xxs);
  color: var(--msg-muted);
  font-variant-numeric: tabular-nums;
  padding: 0 3px;
}

.msg-aborted {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: var(--text-xxs);
  color: var(--amber);
  margin-right: 4px;
}

.msg-action-btn {
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--msg-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background .12s ease, color .12s ease;
}

.msg-action-btn:hover:not(:disabled) {
  background: var(--msg-hover);
  color: var(--t1);
}

.msg-action-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.msg-action-btn.is-positive {
  color: var(--msg-positive);
}

.msg-action-btn.is-confirm {
  color: var(--msg-link);
}

.msg-action-btn.is-confirm:hover:not(:disabled) {
  background: color-mix(in srgb, var(--ac) 14%, transparent);
  color: var(--msg-link);
}

.rollback-confirm {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 0 4px 0 6px;
  border-radius: var(--r-xs);
  background: var(--msg-user-bg);
  border: 1px solid var(--msg-border);
}

.rollback-confirm__label {
  font-size: var(--text-xxs);
  color: var(--t2);
  white-space: nowrap;
  margin-right: 2px;
}

.thinking-section {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.thinking-trigger {
  align-self: flex-start;
  width: auto;
  max-width: 100%;
  min-height: 26px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 6px;
  margin: 0 0 0 -6px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--msg-muted);
  font: inherit;
  font-size: var(--text-xs);
  font-weight: 500;
  line-height: 1.35;
  text-align: left;
  cursor: pointer;
  min-width: 0;
  transition: color .14s ease, background .14s ease;
}

.thinking-trigger:hover {
  color: var(--t2);
  background: var(--msg-hover);
}

.thinking-trigger.is-streaming {
  color: var(--t2);
}

.thinking-spinner {
  flex-shrink: 0;
  color: var(--msg-link);
}

.thinking-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.thinking-chevron {
  flex-shrink: 0;
  color: var(--msg-muted);
  transform: rotate(0deg);
  transition: transform .18s ease;
}

.thinking-chevron.is-open {
  transform: rotate(90deg);
}

.thinking-collapse {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition: grid-template-rows .2s ease, opacity .18s ease;
}

.thinking-collapse.is-open {
  grid-template-rows: 1fr;
  opacity: 1;
}

.thinking-collapse-inner {
  overflow: hidden;
}

.thinking-body {
  margin: 4px 0 2px 5px;
  padding: 2px 0 2px 10px;
  border-left: 2px solid color-mix(in srgb, var(--bd) 80%, transparent);
  font-size: calc(var(--agent-font-size, var(--text-base)) * 0.88);
  line-height: 1.55;
  color: var(--t2);
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 200px;
  overflow-y: auto;
}

.tool-single,
.tool-group {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.tool-group-trigger {
  align-self: flex-start;
  width: auto;
  max-width: 100%;
  min-height: 26px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 6px;
  margin: 0 0 0 -6px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--msg-muted);
  font: inherit;
  font-size: var(--text-xs);
  font-weight: 500;
  line-height: 1.35;
  text-align: left;
  cursor: pointer;
  min-width: 0;
  transition: background .14s ease, color .14s ease;
}

.tool-group-trigger:hover:not(.is-locked) {
  background: var(--msg-hover);
  color: var(--t2);
}

.tool-group-trigger.is-locked {
  cursor: default;
}

.tool-group-icon {
  flex-shrink: 0;
  width: 14px;
  height: 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--msg-muted);
}

.tool-group-icon :deep(.ms) {
  font-size: 14px;
  vertical-align: 0;
  font-variation-settings: 'FILL' 0, 'wght' 350, 'GRAD' 0, 'opsz' 16;
}

.tool-group-icon.is-running { color: var(--msg-link); }
.tool-group-icon.is-pending { color: var(--amber); }
.tool-group-icon.is-error { color: var(--red); }

.tool-group-label {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tool-group-duration {
  flex-shrink: 0;
  font-family: var(--font-tabular);
  font-variant-numeric: tabular-nums;
  font-size: var(--text-xxs);
  color: var(--msg-muted);
}

.tool-group-chevron {
  flex-shrink: 0;
  color: var(--msg-muted);
  transform: rotate(0deg);
  transition: transform .18s ease;
}

.tool-group-chevron.is-open {
  transform: rotate(90deg);
}

.tool-timeline {
  margin: 2px 0 2px 6px;
  padding-left: 12px;
  border-left: 1px solid var(--msg-hairline);
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.msg-images {
  display: grid;
  gap: 6px;
  margin-bottom: 8px;
}

.msg-images:last-child {
  margin-bottom: 0;
}

.msg-images--ast {
  margin-bottom: 0;
}

.msg-images--tool-summary {
  margin: 6px 0 0;
}

.msg-images.is-single {
  grid-template-columns: minmax(0, 240px);
}

.msg-images.is-two {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  max-width: 280px;
}

.msg-images.is-grid {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  max-width: 320px;
}

.msg-img-btn {
  padding: 0;
  border: 1px solid var(--msg-border);
  border-radius: var(--r-md);
  background: var(--msg-code-bg);
  overflow: hidden;
  cursor: zoom-in;
  display: block;
  transition: border-color .15s ease;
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

.msg-error {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 8px 10px;
  border-radius: var(--r-sm);
  background: color-mix(in srgb, var(--red) 10%, var(--msg-surface));
  border: 1px solid color-mix(in srgb, var(--red) 38%, var(--bd));
  color: var(--red);
  font-size: var(--text-xs);
  line-height: 1.5;
  word-break: break-word;
}

.msg-error__icon {
  flex-shrink: 0;
  margin-top: 1px;
}

.is-spin {
  animation: spin 1s linear infinite;
}

@media (prefers-reduced-motion: reduce) {
  .is-spin,
  .ast-waiting-dot {
    animation: none;
  }
  .thinking-collapse,
  .thinking-chevron,
  .tool-group-chevron,
  .msg-actions {
    transition: none;
  }
}
</style>
