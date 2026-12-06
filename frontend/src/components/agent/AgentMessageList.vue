<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  toRef,
  watch,
} from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import MsIcon from '@/components/ui/MsIcon.vue'
import BrandIcon from '@/components/ui/BrandIcon.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import ImagePreview from '@/components/ui/ImagePreview.vue'
import TurnDiffSummaryCard from '@/components/agent/diff/TurnDiffSummaryCard.vue'
import type { DiffItem } from '@/components/agent/diff/types'
import AgentContextGroup from '@/components/agent/timeline/AgentContextGroup.vue'
import AgentReasoningBlock from '@/components/agent/timeline/AgentReasoningBlock.vue'
import AgentStatusLane, {
  type StatusLaneNotice,
} from '@/components/agent/timeline/AgentStatusLane.vue'
import type { TurnDiffFileEntry } from '@/composables/agent/timelineProjection'
import { useAutoScroll } from '@/composables/agent/useAutoScroll'
import { useToast } from '@/composables/useToast'
import { useAgentStore } from '@/stores/agent'
import { useFileViewerStore } from '@/stores/fileViewer'
import type { AgentMessage, AgentPendingConfirm } from '@/types/agent'
import { copyTextToClipboard } from '@/utils/clipboard'
import AgentMessageItem from './AgentMessageItem.vue'
import AgentToolCard from './AgentToolCard.vue'
import { formatShortTime } from './agentImageUtils'

defineOptions({ name: 'AgentMessageList' })

const MAX_DISCLOSURE_SESSIONS = 16

interface SessionDisclosureState {
  groups: Record<string, boolean>
  thoughts: Record<string, boolean | undefined>
  tools: Record<string, boolean | undefined>
  readBatches: Record<string, boolean | undefined>
}

const props = withDefaults(defineProps<{
  active?: boolean
  mobile?: boolean
  dockEl?: HTMLElement | null
  revertingId?: string | null
}>(), {
  active: true,
  mobile: false,
  dockEl: null,
  revertingId: null,
})

const emit = defineEmits<{
  quickPrompt: [text: string]
  revert: [msg: AgentMessage]
  navigateSettings: []
}>()

const { t, locale } = useI18n({ useScope: 'global' })
const router = useRouter()
const { toast } = useToast()
const agentStore = useAgentStore()
const fileViewerStore = useFileViewerStore()

const stageRef = ref<HTMLElement | null>(null)
const viewport = ref<HTMLElement | null>(null)
const listContentRef = ref<HTMLElement | null>(null)
const dockRef = toRef(props, 'dockEl')

const hasNewReply = ref(false)
const copiedKey = ref<string | null>(null)
const nowTick = ref(0)

const disclosureCache = new Map<string, SessionDisclosureState>()

function createSessionDisclosure(): SessionDisclosureState {
  return reactive({
    groups: {},
    thoughts: {},
    tools: {},
    readBatches: {},
  })
}

function getSessionDisclosure(sessionId: string | null): SessionDisclosureState {
  const key = sessionId || '__new__'
  const existing = disclosureCache.get(key)
  if (existing) {
    disclosureCache.delete(key)
    disclosureCache.set(key, existing)
    return existing
  }
  const created = createSessionDisclosure()
  disclosureCache.set(key, created)
  if (disclosureCache.size > MAX_DISCLOSURE_SESSIONS) {
    const oldestKey = disclosureCache.keys().next().value
    if (oldestKey !== undefined) disclosureCache.delete(oldestKey)
  }
  return created
}

const activeDisclosure = computed(() => getSessionDisclosure(agentStore.activeSessionId))

let copiedResetTimer: ReturnType<typeof setTimeout> | null = null
let clockTimer: ReturnType<typeof setInterval> | null = null
let pendingActiveScroll = false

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

// ── 吸底滚动引擎 ───────────────────────────────────────────
const autoScroll = useAutoScroll({
  scrollEl: viewport,
  contentEl: listContentRef,
  dockEl: dockRef,
  working: () => agentStore.activeSessionRunning,
  overflowAnchor: 'dynamic',
})

const { following, userScrolled, bottomInset, measureScrollState } = autoScroll

watch(following, (isFollowing) => {
  if (isFollowing) {
    hasNewReply.value = false
  }
})

// If dockEl is overlaid inside stageRef, lift the floating jump button above it;
// if dockEl is a flex sibling below stageRef, 12px sits directly above the dock.
const scrollBtnBottom = computed(() => {
  const stage = stageRef.value
  const dock = props.dockEl
  if (stage && dock && stage.contains(dock) && bottomInset.value > 0) {
    return `${Math.round(bottomInset.value) + 12}px`
  }
  return '12px'
})

async function scrollToBottom(force = false, smooth = false) {
  await nextTick()
  if (!props.active) {
    pendingActiveScroll = true
    return
  }
  pendingActiveScroll = false
  if (force) {
    hasNewReply.value = false
  }
  autoScroll.scrollToBottom({ force, behavior: smooth ? 'smooth' : 'auto' })
}

function forceScrollToBottom(behavior: ScrollBehavior = 'auto') {
  hasNewReply.value = false
  autoScroll.forceScrollToBottom(behavior)
}

function onImageLoad() {
  measureScrollState()
}

onMounted(() => {
  clockTimer = setInterval(() => {
    nowTick.value += 1
  }, 30_000)

  if (props.active && agentStore.messages.length) {
    void scrollToBottom(true)
  }
})

onBeforeUnmount(() => {
  if (copiedResetTimer) clearTimeout(copiedResetTimer)
  if (clockTimer) clearInterval(clockTimer)
})

watch(
  () => agentStore.activeSessionId,
  () => {
    hasNewReply.value = false
    void nextTick(() => {
      if (!props.active) {
        pendingActiveScroll = true
        return
      }
      pendingActiveScroll = false
      autoScroll.resetForSession()
    })
  },
)

watch(
  () => props.active,
  (active) => {
    if (active && (following.value || pendingActiveScroll)) {
      void scrollToBottom(true)
    }
  },
)

watch(
  () => agentStore.activeSessionRunning,
  (running, wasRunning) => {
    if (running) {
      hasNewReply.value = false
    } else if (wasRunning && !following.value) {
      hasNewReply.value = true
      measureScrollState()
    }
  },
)

watch(
  () => agentStore.messages.length,
  (nextLen, prevLen) => {
    if (nextLen > prevLen) {
      const last = agentStore.messages[nextLen - 1]
      if (last?.role === 'user') {
        void scrollToBottom(true)
        return
      }
      if (!following.value && !agentStore.activeSessionRunning) {
        hasNewReply.value = true
      }
    }
    measureScrollState()
  },
)

// ── 投影数据与辅助映射 ─────────────────────────────────────
const timeline = computed(() => agentStore.activeTimeline)

const confirmMap = computed<Map<string, AgentPendingConfirm>>(() => {
  const map = new Map<string, AgentPendingConfirm>()
  for (const c of agentStore.activeConfirmations) {
    map.set(c.call_id, c)
  }
  return map
})

const statusLaneNotice = computed<StatusLaneNotice | null>(() => {
  const notice = agentStore.activeStatusNotice
  if (!notice) return null
  if (notice.kind === 'compacting') {
    return { kind: 'compacting', text: notice.text }
  }
  if (notice.kind === 'retrying') {
    return {
      kind: 'retrying',
      text: notice.text,
      attempt: notice.attempt,
      maxAttempts: notice.max_attempts,
    }
  }
  return null
})

function toDiffItems(files: readonly TurnDiffFileEntry[]): DiffItem[] {
  return files.map(f => ({
    path: f.path,
    status: f.status,
    patch: f.latestPatch,
    additions: f.additions,
    deletions: f.deletions,
    ...(f.firstChangedLine !== undefined ? { first_changed_line: f.firstChangedLine } : {}),
  }))
}

function openTurnReview(turnId: string, files: readonly TurnDiffFileEntry[], focusPath?: string) {
  const sessionId = agentStore.activeSessionId
  fileViewerStore.openReview(toDiffItems(files), focusPath ?? null, {
    source: sessionId ? { kind: 'turn', sessionId, turnId } : null,
  })
}

function sameDiffItems(a: readonly DiffItem[], b: readonly DiffItem[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i]!
    const y = b[i]!
    if (
      x.path !== y.path
      || x.status !== y.status
      || x.additions !== y.additions
      || x.deletions !== y.deletions
      || x.patch !== y.patch
      || x.first_changed_line !== y.first_changed_line
    ) {
      return false
    }
  }
  return true
}

watch(
  () => timeline.value.turns,
  (turns) => {
    const src = fileViewerStore.reviewSource
    if (!src || src.kind !== 'turn') return
    if (src.sessionId !== agentStore.activeSessionId) return
    const turn = turns.find((item) => item.turnId === src.turnId)
    if (!turn) return
    const nextDiffs = toDiffItems(turn.diffFiles)
    if (!sameDiffItems(fileViewerStore.reviewDiffs, nextDiffs)) {
      fileViewerStore.updateReviewDiffs(nextDiffs)
    }
  },
)

function openDiffFile(path: string) {
  void fileViewerStore.openFileLink(path)
}

function formatActionTime(timestamp: number): string {
  void nowTick.value
  return formatShortTime(timestamp, locale.value, t('agent.sessions.created_just_now'))
}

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

// ── 复制 / 回溯 / 重试 ─────────────────────────────────────
async function copyWithFeedback(key: string, text: string) {
  if (!text) return
  const ok = await copyTextToClipboard(text)
  if (!ok) return
  copiedKey.value = key
  if (copiedResetTimer) clearTimeout(copiedResetTimer)
  copiedResetTimer = setTimeout(() => {
    if (copiedKey.value === key) copiedKey.value = null
  }, 1500)
}

function onCopyUserMessage(msg: AgentMessage) {
  void copyWithFeedback(msg.id, msg.text)
}

function onRevertUserMessage(msg: AgentMessage) {
  if (!msg.entry_id || props.revertingId || agentStore.activeSessionCompacting) return
  emit('revert', msg)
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

async function onRetryLastRun() {
  const res = await agentStore.retryLastRun()
  if (!res.ok && res.error) {
    toast(res.error, 'error')
  }
}

defineExpose({
  scrollToBottom,
  forceScrollToBottom,
  measureScrollState,
  following,
  userScrolled,
  bottomInset,
})
</script>

<template>
  <div ref="stageRef" class="msg-stage">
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

      <div v-else-if="!agentStore.messages.length && !agentStore.activeSessionRunning" class="empty-state empty-state--welcome">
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

      <div v-else ref="listContentRef" class="msg-list">
        <template
          v-for="row in timeline.rows"
          :key="`${agentStore.activeSessionId ?? 'none'}:${row.key}`"
        >
          <AgentMessageItem
            v-if="row.kind === 'user'"
            :msg="row.message"
            :now-tick="nowTick"
            :copied="copiedKey === row.message.id"
            :revert-busy="revertingId === row.message.id"
            :revert-disabled="revertingId !== null || agentStore.activeSessionCompacting"
            class="timeline-row timeline-row--user"
            @preview-image="openPreview"
            @image-load="onImageLoad"
            @copy="onCopyUserMessage"
            @revert="onRevertUserMessage"
          />

          <AgentReasoningBlock
            v-else-if="row.kind === 'reasoning'"
            :text="row.text"
            :heading="row.heading"
            :streaming="row.streaming"
            :open="activeDisclosure.thoughts[row.disclosureKey]"
            :default-open="row.defaultOpen"
            :duration-ms="row.durationMs"
            class="timeline-row timeline-row--compact"
            @update:open="val => (activeDisclosure.thoughts[row.disclosureKey] = val)"
          />

          <AgentMessageItem
            v-else-if="row.kind === 'text'"
            :msg="row.message"
            :streaming="row.streaming"
            :images="row.images"
            class="timeline-row timeline-row--text"
            @preview-image="openPreview"
            @image-load="onImageLoad"
          />

          <AgentToolCard
            v-else-if="row.kind === 'tool'"
            :tool-call="row.toolCall"
            :pending-confirm="confirmMap.get(row.toolCall.call_id)"
            :open="activeDisclosure.tools[row.toolCall.call_id]"
            class="timeline-row timeline-row--compact"
            @update:open="val => (activeDisclosure.tools[row.toolCall.call_id] = val)"
            @preview-image="openPreview"
            @image-load="onImageLoad"
          />

          <AgentContextGroup
            v-else-if="row.kind === 'context_group'"
            :row="row"
            :open="Boolean(activeDisclosure.groups[row.key])"
            :confirm-map="confirmMap"
            :thought-open-by-key="activeDisclosure.thoughts"
            :tool-open-by-key="activeDisclosure.tools"
            :read-batch-open-by-key="activeDisclosure.readBatches"
            class="timeline-row timeline-row--compact"
            @update:open="val => (activeDisclosure.groups[row.key] = val)"
            @update:thought-open="(key, val) => (activeDisclosure.thoughts[key] = val)"
            @update:tool-open="(key, val) => (activeDisclosure.tools[key] = val)"
            @update:read-batch-open="(key, val) => (activeDisclosure.readBatches[key] = val)"
            @preview-image="openPreview"
            @image-load="onImageLoad"
          />

          <AgentToolCard
            v-else-if="row.kind === 'task_finish' && row.toolCall"
            :tool-call="row.toolCall"
            :open="activeDisclosure.tools[row.toolCall.call_id]"
            class="timeline-row timeline-row--compact"
            @update:open="val => { if (row.toolCall) activeDisclosure.tools[row.toolCall.call_id] = val }"
            @preview-image="openPreview"
            @image-load="onImageLoad"
          />

            <TurnDiffSummaryCard
              v-else-if="row.kind === 'turn_diff_summary'"
              :diffs="toDiffItems(row.files)"
              class="timeline-row timeline-row--diff"
              @review="openTurnReview(row.turnId, row.files)"
              @select-file="path => openTurnReview(row.turnId, row.files, path)"
              @open-file="openDiffFile"
            />

            <div
              v-else-if="row.kind === 'status_notice' && row.noticeKind === 'failed'"
              class="timeline-row msg-error"
              role="alert"
            >
              <MsIcon name="error_outline" size="xs" class="msg-error__icon" />
              <span class="msg-error__text">{{ row.text }}</span>
              <button
                v-if="row.turnId === timeline.activeTurnId && !agentStore.activeSessionRunning"
                type="button"
                class="msg-error__retry"
                @click="onRetryLastRun"
              >
                <MsIcon name="refresh" size="xxs" />
                <span>{{ t('agent.message.retry') }}</span>
              </button>
            </div>

            <div
              v-else-if="row.kind === 'status_notice' && row.noticeKind === 'interrupted'"
              class="timeline-row msg-aborted-row"
            >
              <span class="msg-aborted">
                <MsIcon name="stop_circle" size="xxs" />
                {{ t('agent.message.aborted') }}
              </span>
            </div>

            <div
              v-else-if="row.kind === 'turn_actions' && (!row.hideCopy || (row.phase.status === 'interrupted' && row.turnId === timeline.activeTurnId && !agentStore.activeSessionRunning))"
              class="timeline-row turn-actions"
              :class="{ 'is-visible': copiedKey === row.key || row.phase.status === 'interrupted' }"
            >
              <button
                v-if="row.phase.status === 'interrupted' && row.turnId === timeline.activeTurnId && !agentStore.activeSessionRunning"
                type="button"
                class="turn-action-btn"
                :title="t('agent.message.retry')"
                :aria-label="t('agent.message.retry')"
                @click="onRetryLastRun"
              >
                <MsIcon name="refresh" size="xxs" />
              </button>

              <button
                v-if="!row.hideCopy && row.copyText"
                type="button"
                class="turn-action-btn"
                :class="{ 'is-positive': copiedKey === row.key }"
                :title="copiedKey === row.key ? t('agent.message.copied') : t('agent.message.copy_reply')"
                :aria-label="copiedKey === row.key ? t('agent.message.copied') : t('agent.message.copy_reply')"
                @click="copyWithFeedback(row.key, row.copyText)"
              >
                <MsIcon :name="copiedKey === row.key ? 'check' : 'content_copy'" size="xxs" />
              </button>

              <time v-if="!row.hideCopy && row.timestamp" class="turn-action-time">
                {{ formatActionTime(row.timestamp) }}
              </time>
            </div>
          </template>

        <AgentStatusLane
          :show-working="agentStore.activeTurnPhaseView.showWorking"
          :collapsed="timeline.hasLiveThinking"
          :notice="statusLaneNotice"
        />
      </div>
    </div>

    <Transition name="scroll-btn-fade">
      <button
        v-if="!showNotConfigured && !showUnavailable && (autoScroll.showJumpToBottom.value || hasNewReply)"
        type="button"
        class="scroll-bottom-btn"
        :class="{ 'has-new': hasNewReply }"
        :style="{ bottom: scrollBtnBottom }"
        :aria-label="hasNewReply ? t('agent.composer.new_messages') : t('agent.composer.scroll_bottom')"
        :title="hasNewReply ? t('agent.composer.new_messages') : t('agent.composer.scroll_bottom')"
        @pointerdown.prevent
        @click="autoScroll.resume('smooth')"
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
  /* Reserve tail clearance for the out-of-flow floating background-task capsule above the composer (OpenCode tailSize). */
  padding: 16px 16px 48px;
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
  transition: border-color 0.15s ease, background 0.15s ease, color 0.15s ease;
}

.quick-chip:hover {
  border-color: color-mix(in srgb, var(--ac) 50%, var(--bd));
  background: var(--msg-hover);
  color: var(--t1);
}

.quick-chip__icon {
  flex-shrink: 0;
  color: var(--msg-muted);
  transition: color 0.15s ease;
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
  max-width: var(--agent-chat-max-w, clamp(780px, 72cqw, 1040px));
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.timeline-row--user {
  margin-top: 16px;
}

.timeline-row--user:first-child {
  margin-top: 0;
}

.timeline-row--compact + .timeline-row--compact {
  margin-top: -2px;
}

.timeline-row--text + .timeline-row--compact,
.timeline-row--compact + .timeline-row--text {
  margin-top: 4px;
}

.timeline-row--diff {
  margin-top: 4px;
}

.msg-error {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--red) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--red) 32%, transparent);
  color: var(--red);
  font-size: var(--text-xs);
  line-height: 1.45;
}

.msg-error__icon {
  flex-shrink: 0;
}

.msg-error__text {
  flex: 1;
  min-width: 0;
  word-break: break-word;
}

.msg-error__retry {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border: 1px solid color-mix(in srgb, var(--red) 40%, transparent);
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--red);
  font: inherit;
  font-size: var(--text-xxs);
  font-weight: 500;
  cursor: pointer;
}

.msg-error__retry:hover {
  background: color-mix(in srgb, var(--red) 14%, transparent);
}

.msg-aborted-row {
  display: flex;
  align-items: center;
}

.msg-aborted {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: var(--text-xxs);
  color: var(--msg-muted);
}

.turn-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 22px;
  margin-top: -2px;
  opacity: 0.72;
  transition: opacity 0.14s ease;
}

.turn-actions:hover,
.turn-actions:focus-within,
.turn-actions.is-visible {
  opacity: 1;
}

.turn-action-btn {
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

.turn-action-btn:hover {
  background: var(--msg-hover);
  color: var(--t1);
}

.turn-action-btn.is-positive {
  color: var(--msg-positive);
}

.turn-action-time {
  font-size: var(--text-xxs);
  color: var(--msg-muted);
  font-family: var(--font-tabular);
  font-variant-numeric: tabular-nums;
  padding: 0 2px;
}

.scroll-bottom-btn {
  position: absolute;
  right: 16px;
  bottom: 12px;
  z-index: var(--z-local, 8);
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
  transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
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
  transition: opacity 0.16s ease, transform 0.16s ease;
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
