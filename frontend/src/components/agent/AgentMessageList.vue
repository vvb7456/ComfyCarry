<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { MarkdownProvider } from 'vue-stream-markdown'
import MsIcon from '@/components/ui/MsIcon.vue'
import BrandIcon from '@/components/ui/BrandIcon.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import ImagePreview from '@/components/ui/ImagePreview.vue'
import { useTheme } from '@/composables/useTheme'
import { useToast } from '@/composables/useToast'
import { useAgentStore } from '@/stores/agent'
import type { AgentMessage, AgentPendingConfirm } from '@/types/agent'
import { copyTextToClipboard } from '@/utils/clipboard'
import { createLeanCodeExtension } from '@/utils/shikiCodeExtension'
import AgentMessageItem from './AgentMessageItem.vue'

defineOptions({ name: 'AgentMessageList' })

const props = withDefaults(defineProps<{
  active?: boolean
  mobile?: boolean
}>(), {
  active: true,
  mobile: false,
})

const emit = defineEmits<{
  quickPrompt: [text: string]
  restoreInput: [text: string]
  navigateSettings: []
}>()

const { t } = useI18n({ useScope: 'global' })
const router = useRouter()
const { isDark } = useTheme()
const { toast } = useToast()
const agentStore = useAgentStore()

const markdownExtensions = {
  code: createLeanCodeExtension(),
}

const viewport = ref<HTMLElement | null>(null)
const following = ref(true)
const hasNewReply = ref(false)
const showScrollBtn = ref(false)
const rollbackBusyId = ref<string | null>(null)
const rollbackConfirmId = ref<string | null>(null)
const copiedMsgId = ref<string | null>(null)
const nowTick = ref(0)

let rollbackConfirmTimer: ReturnType<typeof setTimeout> | null = null
let copiedResetTimer: ReturnType<typeof setTimeout> | null = null
let clockTimer: ReturnType<typeof setInterval> | null = null

// ── 灯箱状态 ───────────────────────────────────────────────
const previewOpen = ref(false)
const previewImages = ref<string[]>([])
const previewIndex = ref(0)

function openPreview(images: string[], index = 0) {
  const valid = images.filter(Boolean)
  if (!valid.length) return
  previewImages.value = valid
  previewIndex.value = Math.max(0, Math.min(index, valid.length - 1))
  previewOpen.value = true
}

// ── 防抢焦点吸底滚动 ───────────────────────────────────────
let observer: ResizeObserver | null = null
let viewportHeight = 0
let pendingScroll = false
let alive = true

function isAtBottom(): boolean {
  const el = viewport.value
  if (!el) return true
  return el.scrollHeight - el.scrollTop - el.clientHeight < 64
}

function updateScrollButton() {
  const el = viewport.value
  if (!el) {
    showScrollBtn.value = false
    return
  }
  const canScroll = el.scrollHeight - el.clientHeight > 80
  showScrollBtn.value = canScroll && !following.value
}

function onScroll() {
  const el = viewport.value
  if (!el) return
  // 忽略由容器尺寸变化引起的 scroll 事件，避免把窗口缩放或输入框变高误判为用户主动上滚
  if (el.clientHeight !== viewportHeight) return
  const bottom = isAtBottom()
  following.value = bottom
  if (bottom) {
    hasNewReply.value = false
    pendingScroll = false
  } else {
    pendingScroll = false
  }
  updateScrollButton()
}

async function scrollToBottom(force = false, smooth = false) {
  await nextTick()
  if (!alive) return
  if (!props.active) {
    pendingScroll = true
    return
  }
  const el = viewport.value
  if (!el) return
  if (!force && !following.value) return
  pendingScroll = false
  following.value = true
  hasNewReply.value = false
  const reduceMotion = typeof window !== 'undefined'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (smooth && !reduceMotion) {
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  } else {
    el.scrollTop = el.scrollHeight
  }
  updateScrollButton()
}

function onImageLoad() {
  if (following.value) {
    void scrollToBottom()
  }
}

defineExpose({ scrollToBottom })

onMounted(() => {
  if (viewport.value) {
    viewportHeight = viewport.value.clientHeight
    observer = new ResizeObserver(() => {
      viewportHeight = viewport.value?.clientHeight || 0
      if (following.value && props.active) {
        void scrollToBottom()
      } else {
        updateScrollButton()
      }
    })
    observer.observe(viewport.value)
  }
  clockTimer = setInterval(() => {
    if (props.active && agentStore.messages.length) {
      nowTick.value += 1
    }
  }, 30_000)
})

onBeforeUnmount(() => {
  alive = false
  observer?.disconnect()
  if (rollbackConfirmTimer) clearTimeout(rollbackConfirmTimer)
  if (copiedResetTimer) clearTimeout(copiedResetTimer)
  if (clockTimer) clearInterval(clockTimer)
})

watch(
  () => agentStore.activeSessionId,
  () => {
    following.value = true
    hasNewReply.value = false
    rollbackConfirmId.value = null
    void scrollToBottom(true)
  },
)

watch(
  () => props.active,
  (active) => {
    if (active && (following.value || pendingScroll)) {
      void scrollToBottom(true)
    }
  },
)

// 追踪流式消息增长，仅在 following 为真时跟随；用户上翻绝不拉回
const streamFingerprint = computed(() => {
  const list = agentStore.messages
  const notice = agentStore.activeStatusNotice
  const noticeKey = notice ? `${notice.kind}:${notice.attempt ?? ''}:${notice.max_attempts ?? ''}` : ''
  if (!list.length) return `0:${noticeKey}`
  const last = list[list.length - 1]!
  const tcSummary = (last.tool_calls ?? [])
    .map(tc => `${tc.call_id}:${tc.status}:${tc.partial_output?.length ?? 0}:${tc.images?.length ?? 0}`)
    .join('|')
  return `${list.length}:${last.id}:${last.role}:${last.text.length}:${last.thinking?.length ?? 0}:${tcSummary}:${last.error ?? ''}:${agentStore.activeConfirmations.length}:${noticeKey}`
})

const statusNoticeText = computed(() => {
  const notice = agentStore.activeStatusNotice
  if (!notice) return ''
  if (notice.kind === 'compacting') {
    return t('agent.status.compacting')
  }
  if (notice.kind === 'retrying') {
    if (
      typeof notice.attempt === 'number'
      && typeof notice.max_attempts === 'number'
      && notice.max_attempts > 0
    ) {
      return t('agent.status.retrying_progress', {
        attempt: notice.attempt,
        max: notice.max_attempts,
      })
    }
    return t('agent.status.retrying')
  }
  return notice.text || ''
})

watch(streamFingerprint, (next, prev) => {
  if (next === prev) return
  const list = agentStore.messages
  const last = list[list.length - 1]
  if (!last) return
  if (last.role === 'user') {
    void scrollToBottom(true)
    return
  }
  if (following.value) {
    void scrollToBottom()
  } else {
    hasNewReply.value = true
    updateScrollButton()
  }
})

// ── 确认项映射 ─────────────────────────────────────────────
const confirmMap = computed<Map<string, AgentPendingConfirm>>(() => {
  const map = new Map<string, AgentPendingConfirm>()
  for (const c of agentStore.activeConfirmations) {
    map.set(c.call_id, c)
  }
  return map
})

// ── 视图状态判断（空态防闪烁） ─────────────────────────────
const isServiceOffline = computed(() =>
  Boolean(agentStore.health && !agentStore.health.running),
)

const showUnavailable = computed(() =>
  isServiceOffline.value && !agentStore.messages.length,
)

const showOfflineBanner = computed(() =>
  isServiceOffline.value && agentStore.messages.length > 0,
)

const showInitLoading = computed(() =>
  !agentStore.messages.length
  && !isServiceOffline.value
  && !agentStore.configLoaded
  && (agentStore.configLoading || !agentStore.health),
)

const showNotConfigured = computed(() =>
  !isServiceOffline.value && agentStore.configLoaded && !agentStore.isConfigured,
)

const quickPrompts = computed(() => [
  { icon: 'monitor_heart' as const, text: t('agent.empty.prompt_1') },
  { icon: 'auto_awesome' as const, text: t('agent.empty.prompt_2') },
  { icon: 'search' as const, text: t('agent.empty.prompt_3') },
])

// ── 连续助手消息同轮判定 ───────────────────────────────────
function isPrecededByAssistant(index: number): boolean {
  if (index <= 0) return false
  return agentStore.messages[index - 1]?.role === 'assistant'
}

function isFollowedByAssistant(index: number): boolean {
  const list = agentStore.messages
  if (index < 0 || index >= list.length - 1) return false
  return list[index + 1]?.role === 'assistant'
}

function getAssistantTurnCopyText(index: number): string {
  const list = agentStore.messages
  if (list[index]?.role !== 'assistant' || isFollowedByAssistant(index)) return ''
  let start = index
  while (start > 0 && list[start - 1]?.role === 'assistant') {
    start -= 1
  }
  const parts: string[] = []
  for (let i = start; i <= index; i += 1) {
    const text = list[i]?.text
    if (text && text.trim()) {
      parts.push(text)
    }
  }
  return parts.join('\n\n')
}

// ── 消息复制 ───────────────────────────────────────────────
async function onCopyMessage(msg: AgentMessage, overrideText?: string) {
  const content = overrideText !== undefined ? overrideText : msg.text
  if (!content) return
  const ok = await copyTextToClipboard(content)
  if (!ok) return
  copiedMsgId.value = msg.id
  if (copiedResetTimer) clearTimeout(copiedResetTimer)
  copiedResetTimer = setTimeout(() => {
    if (copiedMsgId.value === msg.id) copiedMsgId.value = null
  }, 1500)
}

// ── 版本回溯（行内轻确认防误触） ───────────────────────────
function requestRollbackConfirm(msg: AgentMessage) {
  if (!msg.entry_id || rollbackBusyId.value) return
  rollbackConfirmId.value = msg.id
  if (rollbackConfirmTimer) clearTimeout(rollbackConfirmTimer)
  rollbackConfirmTimer = setTimeout(() => {
    if (rollbackConfirmId.value === msg.id) rollbackConfirmId.value = null
  }, 5000)
}

function cancelRollbackConfirm() {
  rollbackConfirmId.value = null
  if (rollbackConfirmTimer) {
    clearTimeout(rollbackConfirmTimer)
    rollbackConfirmTimer = null
  }
}

async function confirmRollback(msg: AgentMessage) {
  if (!msg.entry_id || rollbackBusyId.value) return
  cancelRollbackConfirm()
  rollbackBusyId.value = msg.id
  try {
    const res = await agentStore.navigateTree(msg.entry_id)
    if (res.ok) {
      if (res.editorText !== undefined) {
        emit('restoreInput', res.editorText)
      }
      toast(t('agent.tree.checkout_done'), 'info')
    }
  } finally {
    rollbackBusyId.value = null
  }
}

async function retryHealth() {
  await Promise.all([
    agentStore.loadHealth(),
    agentStore.loadConfig(),
    agentStore.loadCatalog(),
    agentStore.loadSessions(),
  ])
}

function goConfigure() {
  emit('navigateSettings')
  void router.push('/agent')
}
</script>

<template>
  <div class="msg-stage">
    <div v-if="showOfflineBanner" class="offline-banner" role="alert">
      <MsIcon name="cloud_off" size="xs" class="offline-banner__icon" />
      <span class="offline-banner__text">{{ t('agent.empty.unavailable_title') }}</span>
      <div class="offline-banner__actions">
        <BaseButton size="xs" variant="ghost" @click="retryHealth">
          {{ t('agent.empty.retry') }}
        </BaseButton>
        <BaseButton size="xs" variant="ghost" @click="goConfigure">
          {{ t('agent.service_manage_btn') }}
        </BaseButton>
      </div>
    </div>

    <div
      ref="viewport"
      class="msg-viewport"
      role="log"
      :aria-live="active ? 'polite' : 'off'"
      @scroll="onScroll"
    >
      <div v-if="showInitLoading" class="empty-state empty-state--loading" aria-busy="true">
        <MsIcon name="progress_activity" size="md" class="init-spinner is-spin" />
      </div>

      <div v-else-if="showUnavailable" class="empty-state">
        <div class="empty-badge empty-badge--warn">
          <MsIcon name="cloud_off" size="sm" />
        </div>
        <h4 class="empty-title">{{ t('agent.empty.unavailable_title') }}</h4>
        <p class="empty-desc">{{ t('agent.empty.unavailable_desc') }}</p>
        <div class="empty-actions">
          <BaseButton size="sm" @click="retryHealth">
            <MsIcon name="refresh" size="xs" />
            {{ t('agent.empty.retry') }}
          </BaseButton>
          <BaseButton size="sm" variant="primary" @click="goConfigure">
            <MsIcon name="settings" size="xs" />
            {{ t('agent.service_manage_btn') }}
          </BaseButton>
        </div>
      </div>

      <div v-else-if="showNotConfigured" class="empty-state">
        <div class="empty-badge">
          <MsIcon name="key" size="sm" />
        </div>
        <h4 class="empty-title">{{ t('agent.empty.not_configured_title') }}</h4>
        <p class="empty-desc">{{ t('agent.empty.not_configured_desc') }}</p>
        <BaseButton size="sm" variant="primary" @click="goConfigure">
          <MsIcon name="settings" size="xs" />
          {{ t('agent.empty.go_configure') }}
        </BaseButton>
      </div>

      <div v-else-if="!agentStore.messages.length" class="empty-state empty-state--welcome">
        <div class="empty-badge">
          <BrandIcon name="pi" variant="mono" size="sm" />
        </div>
        <h4 class="empty-title">{{ t('agent.empty.title') }}</h4>
        <div class="quick-prompts">
          <button
            v-for="(item, idx) in quickPrompts"
            :key="idx"
            type="button"
            class="quick-chip"
            :title="item.text"
            @click="emit('quickPrompt', item.text)"
          >
            <MsIcon :name="item.icon" size="xs" class="quick-chip__icon" />
            <span class="quick-chip__text">{{ item.text }}</span>
          </button>
        </div>
      </div>

      <MarkdownProvider v-else :extensions="markdownExtensions" :is-dark="isDark">
        <div class="msg-list">
          <AgentMessageItem
            v-for="(msg, index) in agentStore.messages"
            :key="`${agentStore.activeSessionId ?? 'none'}:${msg.id}`"
            :msg="msg"
            :is-continuation="msg.role === 'assistant' && isPrecededByAssistant(index)"
            :is-last-in-assistant-turn="!isFollowedByAssistant(index)"
            :assistant-turn-copy-text="getAssistantTurnCopyText(index)"
            :confirm-map="confirmMap"
            :now-tick="nowTick"
            :copied="copiedMsgId === msg.id"
            :rollback-confirming="rollbackConfirmId === msg.id"
            :rollback-busy="rollbackBusyId === msg.id"
            :rollback-disabled="rollbackBusyId !== null"
            @preview-image="openPreview"
            @image-load="onImageLoad"
            @copy="onCopyMessage"
            @request-rollback="requestRollbackConfirm"
            @confirm-rollback="confirmRollback"
            @cancel-rollback="cancelRollbackConfirm"
          />

          <div
            v-if="statusNoticeText"
            class="status-notice"
            role="status"
            aria-live="polite"
          >
            <span class="status-notice__text">{{ statusNoticeText }}</span>
            <MsIcon
              name="progress_activity"
              size="xxs"
              class="status-notice__spinner is-spin"
            />
          </div>
        </div>
      </MarkdownProvider>
    </div>

    <Transition name="scroll-btn-fade">
      <button
        v-if="!showNotConfigured && !showUnavailable && (showScrollBtn || hasNewReply)"
        type="button"
        class="scroll-bottom-btn"
        :class="{ 'has-new': hasNewReply }"
        :aria-label="hasNewReply ? t('agent.composer.new_messages') : t('agent.composer.scroll_bottom')"
        :title="hasNewReply ? t('agent.composer.new_messages') : t('agent.composer.scroll_bottom')"
        @pointerdown.prevent
        @click="scrollToBottom(true, true)"
      >
        <span v-if="hasNewReply" class="scroll-bottom-dot" aria-hidden="true" />
        <MsIcon name="arrow_downward" size="xs" />
        <span v-if="hasNewReply" class="scroll-bottom-text">{{ t('agent.composer.new_messages') }}</span>
      </button>
    </Transition>

    <ImagePreview
      v-model="previewOpen"
      :images="previewImages"
      :initial-index="previewIndex"
    />
  </div>
</template>

<style scoped>
.msg-stage {
  --msg-canvas: var(--bg2);
  --msg-user-bg: var(--bg3);
  --msg-surface: var(--bg3);
  --msg-code-bg: var(--bg-in);
  --msg-code-hdr: color-mix(in srgb, var(--bg3) 55%, var(--bg-in));
  --msg-inline-code-bg: color-mix(in srgb, var(--bd) 38%, var(--bg3));
  --msg-hover: color-mix(in srgb, var(--bg4) 65%, transparent);
  --msg-hairline: color-mix(in srgb, var(--bd) 55%, transparent);
  --msg-border: color-mix(in srgb, var(--bd) 65%, transparent);
  --msg-muted: color-mix(in srgb, var(--t2) 60%, var(--t3));
  --msg-link: var(--ac2);
  --msg-positive: var(--green);

  flex: 1;
  min-height: 0;
  position: relative;
  display: flex;
  flex-direction: column;
  background: var(--msg-canvas);
  container-type: inline-size;
}

:global([data-theme="light"]) .msg-stage {
  --msg-canvas: var(--bg3);
  --msg-user-bg: var(--bg-in);
  --msg-surface: var(--bg3);
  --msg-code-bg: var(--bg-in);
  --msg-code-hdr: color-mix(in srgb, var(--bg2) 45%, var(--bg-in));
  --msg-inline-code-bg: var(--bg-in);
  --msg-hover: var(--bg);
  --msg-hairline: color-mix(in srgb, var(--bd) 68%, transparent);
  --msg-border: color-mix(in srgb, var(--bd) 78%, transparent);
  --msg-muted: var(--t3);
  --msg-link: var(--ac);
  --msg-positive: color-mix(in srgb, var(--green) 78%, var(--t1));
}

.offline-banner {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: 6px var(--sp-4);
  border-bottom: 1px solid color-mix(in srgb, var(--amber) 40%, var(--bd));
  background: color-mix(in srgb, var(--amber) 10%, var(--msg-surface));
  font-size: var(--text-xs);
  color: var(--t1);
}

.offline-banner__icon {
  flex-shrink: 0;
  color: var(--amber);
}

.offline-banner__text {
  flex: 1;
  min-width: 0;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.offline-banner__actions {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-1);
  flex-shrink: 0;
}

.msg-viewport {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 16px 16px 28px;
}

.empty-state {
  min-height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 12px 8px;
  gap: 8px;
}

.empty-state--loading {
  color: var(--msg-muted);
}

.init-spinner {
  color: var(--msg-muted);
  opacity: 0.75;
}

.empty-badge {
  width: 38px;
  height: 38px;
  border-radius: 12px;
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--ac) 12%, transparent);
  color: var(--msg-link);
}

.empty-badge--warn {
  background: color-mix(in srgb, var(--amber) 14%, transparent);
  color: var(--amber);
}

.empty-title {
  margin: 0;
  font-size: var(--text-md);
  font-weight: 600;
  color: var(--t1);
  line-height: 1.35;
}

.empty-desc {
  margin: 0;
  max-width: 300px;
  font-size: var(--text-xs);
  color: var(--t2);
  line-height: 1.5;
}

.empty-actions {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-2);
  flex-wrap: wrap;
  justify-content: center;
  margin-top: 4px;
}

.quick-prompts {
  width: 100%;
  max-width: 360px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 6px;
}

.quick-chip {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border: 1px solid var(--msg-border);
  border-radius: var(--r-md);
  background: transparent;
  color: var(--t2);
  font: inherit;
  font-size: var(--text-xs);
  line-height: 1.4;
  text-align: left;
  cursor: pointer;
  transition: border-color .15s ease, background .15s ease, color .15s ease;
}

.quick-chip:hover {
  border-color: color-mix(in srgb, var(--ac) 50%, var(--bd));
  background: var(--msg-hover);
  color: var(--t1);
}

.quick-chip__icon {
  flex-shrink: 0;
  color: var(--msg-muted);
  transition: color .15s ease;
}

.quick-chip:hover .quick-chip__icon {
  color: var(--msg-link);
}

.quick-chip__text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.msg-list {
  width: 100%;
  max-width: clamp(780px, 72cqw, 1040px);
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.status-notice {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 24px;
  max-width: 100%;
  padding: 2px 0;
  color: var(--msg-muted);
  font-size: var(--text-xs);
  font-weight: 500;
  line-height: 1.35;
}

.status-notice__text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.status-notice__spinner {
  flex-shrink: 0;
  color: var(--msg-link);
}

.scroll-bottom-btn {
  position: absolute;
  right: 16px;
  bottom: 12px;
  z-index: 8;
  height: 32px;
  min-width: 32px;
  padding: 0;
  border: 1px solid var(--msg-border);
  border-radius: var(--r-pill);
  background: var(--msg-surface);
  color: var(--t2);
  font: inherit;
  font-size: var(--text-xs);
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  box-shadow: var(--sh);
  cursor: pointer;
  white-space: nowrap;
  transition: background .15s ease, border-color .15s ease, color .15s ease;
}

.scroll-bottom-btn:hover {
  background: var(--msg-hover);
  color: var(--t1);
  border-color: color-mix(in srgb, var(--ac) 45%, var(--bd));
}

.scroll-bottom-btn.has-new {
  padding: 0 11px 0 9px;
  border-color: color-mix(in srgb, var(--ac) 55%, var(--bd));
  color: var(--t1);
}

.scroll-bottom-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--ac);
  flex-shrink: 0;
}

.scroll-bottom-text {
  line-height: 1;
}

.scroll-btn-fade-enter-active,
.scroll-btn-fade-leave-active {
  transition: opacity .16s ease, transform .16s ease;
}

.scroll-btn-fade-enter-from,
.scroll-btn-fade-leave-to {
  opacity: 0;
  transform: translateY(6px);
}

.is-spin {
  animation: spin 1s linear infinite;
}

@media (prefers-reduced-motion: reduce) {
  .is-spin {
    animation: none;
  }
  .scroll-btn-fade-enter-active,
  .scroll-btn-fade-leave-active {
    transition: none;
  }
}
</style>
