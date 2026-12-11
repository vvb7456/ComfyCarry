<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import MsIcon from '@/components/ui/MsIcon.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import type { IconName } from '@/config/icon-codepoints'
import { useToast } from '@/composables/useToast'
import { getEscapeStackSize } from '@/composables/useEscapeStack'
import { useGlobalKeyTracker, useStopAfterSendGuard } from '@/composables/agent/useArrivalGuard'
import { isImeEvent, shouldHandlePasteAsAttachment } from '@/utils/agentInput'
import { useAgentStore } from '@/stores/agent'
import { findCatalogModel, isMacPlatform } from '@/utils/agentConfig'
import {
  getDefaultThinkingLevel,
  getSelectableThinkingLevels,
  type AgentCatalogModel,
  type AgentImageAttachment,
  type AgentMode,
  type AgentQueueMode,
  type AgentSendKey,
  type AgentThinkingLevel,
} from '@/types/agent'
import {
  MAX_ATTACHMENT_BYTES,
  fileToPendingUpload,
  formatAttachmentSize,
  getAttachmentIcon,
  isImageAttachment,
  resolveImageSrc,
  revokeAttachmentPreview,
  revokeAttachmentPreviews,
} from './agentImageUtils'
import AgentQueueTray from './composer/AgentQueueTray.vue'
import AgentModelPopover from './composer/AgentModelPopover.vue'
import AgentModePopover from './composer/AgentModePopover.vue'
import AgentContextPopover from './composer/AgentContextPopover.vue'

defineOptions({ name: 'AgentInputBar' })

const props = withDefaults(defineProps<{
  mobile?: boolean
}>(), {
  mobile: false,
})

const emit = defineEmits<{
  sent: []
  navigateSettings: []
}>()

const { t } = useI18n({ useScope: 'global' })
const router = useRouter()
const { toast } = useToast()
const agentStore = useAgentStore()

const MAX_SESSION_DRAFTS = 30

interface ComposerDraftSnapshot {
  text: string
  attachments: AgentImageAttachment[]
}

interface StoredSessionDraft extends ComposerDraftSnapshot {
  provider: string | null
  model: string | null
  mode: AgentMode | null
  thinking: AgentThinkingLevel | null
}

const text = ref('')
const attachments = ref<AgentImageAttachment[]>([])
const attachmentFingerprints = new WeakMap<AgentImageAttachment, string>()
const sessionDrafts = new Map<string, StoredSessionDraft>()
const stopGuard = useStopAfterSendGuard()
useGlobalKeyTracker()
const isMac = isMacPlatform()

function draftKey(sessionId: string | null | undefined): string {
  return sessionId || '__new__'
}

function isEmptyDraft(d: StoredSessionDraft): boolean {
  return !d.text && d.attachments.length === 0 && d.provider === null && d.model === null && d.mode === null && d.thinking === null
}

function saveDraftForKey(key: string, draft: StoredSessionDraft) {
  sessionDrafts.delete(key)
  if (isEmptyDraft(draft)) return
  sessionDrafts.set(key, draft)
  while (sessionDrafts.size > MAX_SESSION_DRAFTS) {
    const oldestKey = sessionDrafts.keys().next().value
    if (oldestKey === undefined) break
    const evicted = sessionDrafts.get(oldestKey)
    sessionDrafts.delete(oldestKey)
    if (evicted?.attachments.length) {
      revokeAttachmentPreviews(evicted.attachments)
    }
  }
}

const queueMode = computed<AgentQueueMode>(() => agentStore.config.queue_mode ?? 'steer')
const sendKey = computed<AgentSendKey>(() => agentStore.config.ui?.send_key ?? 'enter')

const inputPlaceholder = computed(() => {
  if (sendKey.value === 'ctrl_enter') {
    const key = isMac ? '⌘+Enter' : 'Ctrl+Enter'
    return isRunning.value
      ? t('agent.composer.placeholder_running_ctrl_enter', { key })
      : t('agent.composer.placeholder_ctrl_enter', { key })
  }
  return isRunning.value
    ? t('agent.composer.placeholder_running')
    : t('agent.composer.placeholder')
})

const runningSendLabel = computed(() =>
  queueMode.value === 'steer'
    ? t('agent.composer.queued_steer')
    : t('agent.composer.queued_followup'),
)

const textareaRef = ref<HTMLTextAreaElement | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)
let textareaResizeObserver: ResizeObserver | null = null
let lastTextareaWidth = 0

// 未建会话时的本地覆盖偏好（建会话或发送时带上）
const draftProvider = ref<string | null>(null)
const draftModel = ref<string | null>(null)
const draftMode = ref<AgentMode | null>(null)
const draftThinking = ref<AgentThinkingLevel | null>(null)

const modelMenuOpen = ref(false)
const modelTriggerRef = ref<HTMLButtonElement | null>(null)

const MODE_ICONS: Record<AgentMode, IconName> = {
  native: 'auto_awesome',
  bash: 'terminal',
}
const modeMenuOpen = ref(false)
const modeTriggerRef = ref<HTMLButtonElement | null>(null)

const contextMenuOpen = ref(false)

watch(
  () => agentStore.activeSessionId,
  (nextId, prevId) => {
    if (prevId !== undefined) {
      saveDraftForKey(draftKey(prevId), {
        text: text.value,
        attachments: [...attachments.value],
        provider: draftProvider.value,
        model: draftModel.value,
        mode: draftMode.value,
        thinking: draftThinking.value,
      })
    }
    const nextDraft = sessionDrafts.get(draftKey(nextId))
    text.value = nextDraft?.text ?? ''
    attachments.value = nextDraft ? [...nextDraft.attachments] : []
    draftProvider.value = nextDraft?.provider ?? null
    draftModel.value = nextDraft?.model ?? null
    draftMode.value = nextDraft?.mode ?? null
    draftThinking.value = nextDraft?.thinking ?? null
    contextMenuOpen.value = false
    stopGuard.reset()
    void nextTick(resizeTextarea)
  },
  { flush: 'sync' },
)

const effectiveProvider = computed(() => draftProvider.value ?? agentStore.activeProviderId)
const effectiveModel = computed(() => draftModel.value ?? agentStore.activeModelId)
const effectiveMode = computed<AgentMode>(() => draftMode.value ?? agentStore.activeMode)

const effectiveModelInfo = computed<AgentCatalogModel | null>(() =>
  findCatalogModel(agentStore.catalog, effectiveProvider.value, effectiveModel.value),
)

const selectableThinkingLevels = computed<AgentThinkingLevel[]>(() =>
  getSelectableThinkingLevels(effectiveModelInfo.value),
)

const effectiveThinking = computed<AgentThinkingLevel>(() => {
  const info = effectiveModelInfo.value
  const selectable = selectableThinkingLevels.value
  if (draftThinking.value !== null) {
    if (selectable.length === 0 || selectable.includes(draftThinking.value)) {
      return draftThinking.value
    }
    return getDefaultThinkingLevel(info)
  }
  if (draftModel.value !== null) return getDefaultThinkingLevel(info)
  const current = agentStore.activeThinking
  if (selectable.length > 0 && !selectable.includes(current)) {
    return getDefaultThinkingLevel(info)
  }
  return current
})

const effectiveThinkingLabel = computed(() => {
  if (selectableThinkingLevels.value.length === 0) return ''
  return effectiveThinking.value || ''
})

const modelDisplayName = computed(() => {
  if (effectiveModelInfo.value?.name) return effectiveModelInfo.value.name
  if (effectiveModel.value) return effectiveModel.value
  return t('agent.composer.no_model')
})

const isRunning = computed(() => agentStore.activeSessionRunning)
const hasDraftContent = computed(() => Boolean(text.value.trim() || attachments.value.length > 0))

function closeModelMenu() {
  modelMenuOpen.value = false
}

function closeModeMenu() {
  modeMenuOpen.value = false
}

function closeContextMenu() {
  contextMenuOpen.value = false
}

function closeMenus() {
  closeModelMenu()
  closeModeMenu()
  closeContextMenu()
}

function toggleModelMenu() {
  const next = !modelMenuOpen.value
  if (next) {
    closeModeMenu()
    closeContextMenu()
  }
  modelMenuOpen.value = next
}

function toggleModeMenu() {
  const next = !modeMenuOpen.value
  if (next) {
    closeModelMenu()
    closeContextMenu()
  }
  modeMenuOpen.value = next
}

function toggleContextMenu() {
  const next = !contextMenuOpen.value
  if (next) {
    closeModelMenu()
    closeModeMenu()
  }
  contextMenuOpen.value = next
}

function onQueueRestoreDraft(payload: {
  sourceSessionId: string | null
  text: string
  images: AgentImageAttachment[]
}) {
  const sourceKey = draftKey(payload.sourceSessionId)
  if (draftKey(agentStore.activeSessionId) !== sourceKey) {
    const existing = sessionDrafts.get(sourceKey)
    const mergedText = payload.text
      ? (existing?.text.trim() ? `${existing.text}\n${payload.text}` : payload.text)
      : (existing?.text ?? '')
    saveDraftForKey(sourceKey, {
      text: mergedText,
      attachments: [...(existing?.attachments ?? []), ...payload.images],
      provider: existing?.provider ?? null,
      model: existing?.model ?? null,
      mode: existing?.mode ?? null,
      thinking: existing?.thinking ?? null,
    })
    return
  }
  if (payload.text) {
    text.value = text.value.trim() ? `${text.value}\n${payload.text}` : payload.text
  }
  if (payload.images.length) {
    attachments.value = [...attachments.value, ...payload.images]
  }
  void nextTick(() => {
    resizeTextarea()
    textareaRef.value?.focus()
  })
}

async function selectModel(model: AgentCatalogModel) {
  closeModelMenu()
  const nextThinking = getDefaultThinkingLevel(model)
  if (agentStore.activeSessionId) {
    const ok = await agentStore.updateSessionSettings(agentStore.activeSessionId, {
      provider: model.provider,
      model: model.id,
      thinking: nextThinking,
    })
    if (!ok) {
      toast(agentStore.lastError || t('agent.service.msg.action_failed'), 'error')
    }
  } else {
    draftProvider.value = model.provider
    draftModel.value = model.id
    draftThinking.value = nextThinking
  }
}

async function selectModelThinking(model: AgentCatalogModel, level: AgentThinkingLevel) {
  closeModelMenu()
  if (agentStore.activeSessionId) {
    const ok = await agentStore.updateSessionSettings(agentStore.activeSessionId, {
      provider: model.provider,
      model: model.id,
      thinking: level,
    })
    if (!ok) {
      toast(agentStore.lastError || t('agent.service.msg.action_failed'), 'error')
    }
  } else {
    draftProvider.value = model.provider
    draftModel.value = model.id
    draftThinking.value = level
  }
}

async function selectMode(mode: AgentMode) {
  closeModeMenu()
  if (mode === effectiveMode.value) return
  if (agentStore.activeSessionId) {
    const ok = await agentStore.updateSessionSettings(agentStore.activeSessionId, { mode })
    if (!ok) {
      toast(agentStore.lastError || t('agent.service.msg.action_failed'), 'error')
    }
  } else {
    draftMode.value = mode
  }
}

function goManageModels() {
  closeModelMenu()
  emit('navigateSettings')
  void router.push('/agent')
}

const FINGERPRINT_SAMPLE_BYTES = 64 * 1024

// 仅对大文件做头尾各 64KB 采样计算 FNV-1a，避免最大 50MB 附件全量读入内存并阻塞主线程。
async function computeFileFingerprint(file: File): Promise<string> {
  const chunks: ArrayBuffer[] = file.size <= FINGERPRINT_SAMPLE_BYTES * 2
    ? [await file.arrayBuffer()]
    : await Promise.all([
        file.slice(0, FINGERPRINT_SAMPLE_BYTES).arrayBuffer(),
        file.slice(file.size - FINGERPRINT_SAMPLE_BYTES, file.size).arrayBuffer(),
      ])

  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  for (const buf of chunks) {
    const bytes = new Uint8Array(buf)
    for (let i = 0; i < bytes.length; i += 1) {
      const b = bytes[i]!
      h1 ^= b
      h1 = Math.imul(h1, 0x01000193)
      h2 ^= b
      h2 = Math.imul(h2, 0x85ebca6b)
    }
  }
  return `${file.type}:${file.size}:${file.lastModified}:${(h1 >>> 0).toString(16)}:${(h2 >>> 0).toString(16)}`
}

async function addFiles(files: FileList | File[]) {
  const list = Array.from(files)
  const existingHashes = new Set<string>()
  for (const att of attachments.value) {
    const fp = attachmentFingerprints.get(att)
    if (fp) existingHashes.add(fp)
  }

  for (const file of list) {
    if (file.size <= 0 || file.size > MAX_ATTACHMENT_BYTES) {
      toast(t('agent.composer.image_limit'), 'error')
      continue
    }
    try {
      const fp = await computeFileFingerprint(file)
      if (existingHashes.has(fp)) continue
      existingHashes.add(fp)
      const att = fileToPendingUpload(file)
      attachmentFingerprints.set(att, fp)
      attachments.value.push(att)
    } catch {
      toast(t('agent.composer.image_limit'), 'error')
    }
  }
}

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  if (input.files?.length) {
    void addFiles(input.files)
  }
  input.value = ''
}

function removeAttachment(idx: number) {
  const [removed] = attachments.value.splice(idx, 1)
  revokeAttachmentPreview(removed)
}

function onPaste(event: ClipboardEvent) {
  const clipboard = event.clipboardData
  if (!clipboard || !shouldHandlePasteAsAttachment(clipboard, false)) return

  const files: File[] = []
  for (const item of Array.from(clipboard.items ?? [])) {
    if (item.kind !== 'file') continue
    const file = item.getAsFile()
    if (file) files.push(file)
  }
  if (!files.length) {
    for (const file of Array.from(clipboard.files ?? [])) {
      files.push(file)
    }
  }
  if (files.length) {
    event.preventDefault()
    void addFiles(files)
  }
}

function resizeTextarea() {
  const el = textareaRef.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(el.scrollHeight, 136)}px`
}

watch(text, () => nextTick(resizeTextarea))

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (
      !event.defaultPrevented
      && !event.repeat
      && isRunning.value
      && !modelMenuOpen.value
      && !modeMenuOpen.value
      && !contextMenuOpen.value
      && getEscapeStackSize() === 0
      && !isImeEvent(event)
      && stopGuard.canStop(event.timeStamp)
    ) {
      event.preventDefault()
      void agentStore.abortRun()
    }
    return
  }
  if (event.key !== 'Enter' || isImeEvent(event)) return
  if (sendKey.value === 'ctrl_enter') {
    if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return
  } else {
    if (event.shiftKey || event.altKey) return
  }
  event.preventDefault()
  if (event.repeat) return
  void submitInput(event)
}

async function submitInput(event?: Event) {
  if (!hasDraftContent.value) {
    return
  }

  const content = text.value.trim()
  const imgs = [...attachments.value]
  const sourceDraftKey = draftKey(agentStore.activeSessionId)
  const wasRunning = isRunning.value
  const sendMode = effectiveMode.value
  const sendProvider = effectiveProvider.value || undefined
  const sendModel = effectiveModel.value || undefined
  const sendThinking = effectiveThinking.value
  const savedDraftProvider = draftProvider.value
  const savedDraftModel = draftModel.value
  const savedDraftMode = draftMode.value
  const savedDraftThinking = draftThinking.value

  if (!wasRunning) {
    stopGuard.markSent(event?.timeStamp)
  }
  text.value = ''
  attachments.value = []
  if (!wasRunning) {
    draftProvider.value = null
    draftModel.value = null
    draftMode.value = null
    draftThinking.value = null
  }
  sessionDrafts.delete(sourceDraftKey)
  await nextTick(resizeTextarea)

  emit('sent')
  const res = await agentStore.sendMessage({
    text: content,
    images: imgs,
    behavior: queueMode.value,
    mode: sendMode,
    provider: sendProvider,
    model: sendModel,
    thinking: sendThinking,
  })
  if (!res.ok) {
    if (draftKey(agentStore.activeSessionId) === sourceDraftKey && !text.value.trim() && attachments.value.length === 0) {
      text.value = content
      attachments.value = imgs
      if (sourceDraftKey === '__new__') {
        draftProvider.value = savedDraftProvider
        draftModel.value = savedDraftModel
        draftMode.value = savedDraftMode
        draftThinking.value = savedDraftThinking
      }
      await nextTick(resizeTextarea)
    } else {
      revokeAttachmentPreviews(imgs)
    }
    if (res.error) {
      toast(res.error, 'error')
    }
  }
}

function onStop(event?: MouseEvent) {
  if (event && !stopGuard.canStop(event.timeStamp)) return
  void agentStore.abortRun()
}

function captureDraftSnapshot(): ComposerDraftSnapshot {
  return {
    text: text.value,
    attachments: [...attachments.value],
  }
}

function restoreDraft(
  draft: { text: string; images?: AgentImageAttachment[] },
  opts?: { focus?: boolean; revokePrevious?: boolean },
) {
  const incoming = draft.images ? [...draft.images] : []
  if (opts?.revokePrevious) {
    const incomingSet = new Set(incoming.map(img => img.preview_url).filter(Boolean))
    for (const prev of attachments.value) {
      if (prev.preview_url && !incomingSet.has(prev.preview_url)) {
        revokeAttachmentPreview(prev)
      }
    }
  }
  text.value = draft.text
  attachments.value = incoming
  void nextTick(() => {
    resizeTextarea()
    if (opts?.focus !== false) textareaRef.value?.focus()
  })
}

function setInputText(val: string, autoFocus = true) {
  text.value = val
  void nextTick(() => {
    resizeTextarea()
    if (autoFocus) textareaRef.value?.focus()
  })
}

function focusInput() {
  textareaRef.value?.focus()
}

defineExpose({ addFiles, setInputText, captureDraftSnapshot, restoreDraft, focusInput, closeMenus })

onMounted(() => {
  resizeTextarea()

  const el = textareaRef.value
  if (el && typeof ResizeObserver !== 'undefined') {
    lastTextareaWidth = el.clientWidth
    textareaResizeObserver = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0
      if (width > 0 && Math.abs(width - lastTextareaWidth) >= 1) {
        lastTextareaWidth = width
        resizeTextarea()
      }
    })
    textareaResizeObserver.observe(el)
  }
})

onBeforeUnmount(() => {
  textareaResizeObserver?.disconnect()
  textareaResizeObserver = null
  const allAttachments: AgentImageAttachment[] = [...attachments.value]
  for (const draft of sessionDrafts.values()) {
    allAttachments.push(...draft.attachments)
  }
  sessionDrafts.clear()
  revokeAttachmentPreviews(allAttachments)
})
</script>

<template>
  <div
    class="input-wrap"
    :class="{ 'is-mobile': props.mobile }"
  >
    <AgentQueueTray @restore-draft="onQueueRestoreDraft" />

    <div class="composer-box">
      <!-- 上方附件条：图片 44x44 缩略图 / 非图片紧凑文件卡片 -->
      <div v-if="attachments.length" class="att-strip">
        <div
          v-for="(att, idx) in attachments"
          :key="`${att.uploaded_filename || att.name || 'att'}-${idx}`"
          :class="isImageAttachment(att) ? 'att-thumb' : 'att-file-chip'"
        >
          <img
            v-if="isImageAttachment(att)"
            :src="resolveImageSrc(att)"
            :alt="att.name || 'image'"
            :title="att.name || 'image'"
          />
          <template v-else>
            <MsIcon :name="getAttachmentIcon(att)" size="xs" class="att-file-chip__icon" />
            <span class="att-file-chip__meta">
              <span class="att-file-chip__name" :title="att.name || att.uploaded_filename">
                {{ att.name || att.uploaded_filename || 'file' }}
              </span>
              <span v-if="formatAttachmentSize(att.size)" class="att-file-chip__size">
                {{ formatAttachmentSize(att.size) }}
              </span>
            </span>
          </template>
          <button
            type="button"
            class="att-remove"
            :aria-label="t('agent.composer.remove_attachment')"
            :title="t('agent.composer.remove_attachment')"
            @pointerdown.prevent
            @click="removeAttachment(idx)"
          >
            <MsIcon name="close" size="xxs" />
          </button>
        </div>
      </div>

      <!-- 中部自适应多行输入 -->
      <textarea
        ref="textareaRef"
        v-model="text"
        rows="1"
        class="composer-textarea"
        :placeholder="inputPlaceholder"
        :aria-label="inputPlaceholder"
        :enterkeyhint="sendKey === 'ctrl_enter' ? 'enter' : 'send'"
        @paste="onPaste"
        @keydown="onKeydown"
      />

      <!-- 底部操作栏（统一 28px 高度，窄宽绝不折行） -->
      <div class="composer-toolbar">
        <div class="toolbar-left">
          <input
            ref="fileInputRef"
            type="file"
            multiple
            hidden
            @change="onFileChange"
          />

          <BaseButton
            size="sm"
            variant="ghost"
            icon-only
            class="toolbar-attach-btn"
            :aria-label="t('agent.composer.attach')"
            @click="fileInputRef?.click()"
          >
            <MsIcon name="attach_file" size="xs" />
          </BaseButton>

          <button
            ref="modelTriggerRef"
            type="button"
            class="toolbar-btn toolbar-btn--model"
            :class="{ 'is-open': modelMenuOpen }"
            :aria-expanded="modelMenuOpen"
            :title="effectiveThinkingLabel ? `${modelDisplayName} · ${effectiveThinkingLabel}` : modelDisplayName"
            @click="toggleModelMenu"
          >
            <span class="toolbar-btn__label">{{ modelDisplayName }}</span>
            <span v-if="effectiveThinkingLabel" class="toolbar-btn__meta">
              · {{ effectiveThinkingLabel }}
            </span>
            <MsIcon name="expand_more" size="xxs" class="toolbar-btn__caret" />
          </button>
        </div>

        <div class="toolbar-right">
          <button
            ref="modeTriggerRef"
            type="button"
            class="toolbar-btn toolbar-btn--mode"
            :class="{ 'is-open': modeMenuOpen }"
            :aria-expanded="modeMenuOpen"
            aria-haspopup="menu"
            :aria-label="t('agent.composer.mode_select')"
            @click="toggleModeMenu"
          >
            <MsIcon :name="MODE_ICONS[effectiveMode]" size="xs" class="toolbar-btn__icon" />
            <span class="toolbar-btn__label">{{ t(`agent.mode.${effectiveMode}`) }}</span>
            <MsIcon name="expand_more" size="xxs" class="toolbar-btn__caret" />
          </button>

          <AgentContextPopover
            :open="contextMenuOpen"
            :effective-model-info="effectiveModelInfo"
            :is-running="isRunning"
            @toggle="toggleContextMenu"
            @close="closeContextMenu"
          />

          <button
            v-if="hasDraftContent || !isRunning"
            type="button"
            class="action-btn action-btn--send"
            :disabled="!hasDraftContent"
            :title="isRunning ? runningSendLabel : t('agent.composer.send')"
            :aria-label="isRunning ? runningSendLabel : t('agent.composer.send')"
            @pointerdown.prevent
            @click="submitInput($event)"
          >
            <MsIcon name="arrow_upward" size="sm" />
          </button>

          <button
            v-else
            type="button"
            class="action-btn action-btn--stop"
            :title="t('agent.composer.stop')"
            :aria-label="t('agent.composer.stop')"
            @pointerdown.prevent
            @click="onStop($event)"
          >
            <MsIcon name="stop" size="sm" />
          </button>
        </div>
      </div>
    </div>

    <AgentModelPopover
      :open="modelMenuOpen"
      :trigger-el="modelTriggerRef"
      :mobile="props.mobile"
      :effective-provider="effectiveProvider"
      :effective-model="effectiveModel"
      :effective-thinking="effectiveThinking"
      @close="closeModelMenu"
      @select-model="selectModel"
      @select-model-thinking="selectModelThinking"
      @manage-models="goManageModels"
    />

    <AgentModePopover
      :open="modeMenuOpen"
      :trigger-el="modeTriggerRef"
      :effective-mode="effectiveMode"
      @close="closeModeMenu"
      @select-mode="selectMode"
    />
  </div>
</template>

<style scoped>
.input-wrap {
  flex-shrink: 0;
  padding: 4px 16px 12px;
  background: transparent;
  display: flex;
  flex-direction: column;
}

.input-wrap.is-mobile {
  padding: 4px 10px max(10px, env(safe-area-inset-bottom));
}

.composer-box {
  position: relative;
  z-index: 1;
  width: 100%;
  max-width: var(--agent-chat-max-w, 100%);
  margin: 0 auto;
  border: 1px solid var(--read-bd);
  border-radius: var(--r-lg);
  background: var(--read-surface);
  box-shadow: var(--sh-dock);
  display: flex;
  flex-direction: column;
  transition: border-color .16s ease, box-shadow .16s ease;
}

.composer-box:focus-within {
  border-color: color-mix(in srgb, var(--ac) 65%, var(--bd));
  box-shadow: 0 0 0 2px var(--acg), var(--sh-dock);
}

.att-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 10px 10px 2px;
}

.att-thumb {
  position: relative;
  width: 44px;
  height: 44px;
  flex-shrink: 0;
}

.att-thumb img {
  width: 44px;
  height: 44px;
  border-radius: var(--r-md);
  border: 1px solid color-mix(in srgb, var(--bd) 75%, transparent);
  object-fit: cover;
  display: block;
}

.att-file-chip {
  position: relative;
  height: 44px;
  max-width: 196px;
  padding: 0 10px 0 9px;
  border-radius: var(--r-md);
  border: 1px solid color-mix(in srgb, var(--bd) 80%, transparent);
  background: var(--bg-in);
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex-shrink: 0;
}

.att-file-chip__icon {
  flex-shrink: 0;
  color: var(--t2);
}

.att-file-chip__meta {
  display: flex;
  flex-direction: column;
  min-width: 0;
  line-height: 1.25;
}

.att-file-chip__name {
  font-size: var(--text-xs);
  font-weight: 500;
  color: var(--t1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.att-file-chip__size {
  font-size: var(--text-xxs);
  color: var(--t3);
  font-family: var(--font-tabular);
  font-variant-numeric: tabular-nums;
}

.att-remove {
  position: absolute;
  top: -5px;
  right: -5px;
  width: 16px;
  height: 16px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid var(--bd);
  background: var(--bg3);
  color: var(--t2);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background .12s ease, color .12s ease, border-color .12s ease;
}

.att-remove:hover {
  background: var(--bg4);
  color: var(--t1);
}

:global([data-theme="light"]) .att-remove:hover {
  background: var(--bg);
}

.composer-textarea {
  width: 100%;
  min-height: 38px;
  max-height: 136px;
  resize: none;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--t1);
  font: inherit;
  font-size: var(--agent-font-size, var(--text-base));
  line-height: 1.5;
  padding: 9px 12px 4px;
}

.composer-textarea::placeholder {
  color: var(--t3);
}

.is-mobile .composer-textarea {
  font-size: 16px;
}

@media (pointer: coarse) {
  .composer-textarea {
    font-size: 16px;
  }
}

.composer-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 3px 7px 7px;
}

.toolbar-left {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 2px;
  min-width: 0;
  flex: 1;
  overflow: hidden;
}

.toolbar-right {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.toolbar-attach-btn {
  flex-shrink: 0;
  border-radius: var(--r-sm);
}

:global([data-theme="light"]) .toolbar-attach-btn:hover {
  background: var(--bg);
}

.toolbar-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 28px;
  padding: 0 6px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--t2);
  font: inherit;
  font-size: var(--text-xs);
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background .14s ease, color .14s ease;
}

.toolbar-btn:hover,
.toolbar-btn.is-open {
  background: var(--bg4);
  color: var(--t1);
}

:global([data-theme="light"]) .toolbar-btn:hover,
:global([data-theme="light"]) .toolbar-btn.is-open {
  background: var(--bg);
}

.toolbar-btn--model {
  min-width: 0;
  flex: 0 1 auto;
  overflow: hidden;
}

.toolbar-btn--mode {
  flex-shrink: 0;
  gap: 4px;
}

.toolbar-btn__icon {
  flex-shrink: 0;
  color: var(--t3);
  transition: color .14s ease;
}

.toolbar-btn:hover .toolbar-btn__icon,
.toolbar-btn.is-open .toolbar-btn__icon {
  color: var(--t1);
}

.toolbar-btn__label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.toolbar-btn__meta {
  flex-shrink: 0;
  color: var(--t3);
  font-family: var(--font-mono);
  font-size: var(--text-xxs);
}

.toolbar-btn__caret {
  flex-shrink: 0;
  color: var(--t3);
}

.action-btn {
  width: 28px;
  height: 28px;
  padding: 0;
  flex-shrink: 0;
  border: 0;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: filter .14s ease, background .14s ease, color .14s ease, transform .12s ease, opacity .14s ease;
}

.action-btn :deep(.ms) {
  vertical-align: 0;
  line-height: 1;
}

.action-btn:active:not(:disabled) {
  transform: scale(0.94);
}

.action-btn--send {
  background: var(--ac);
  color: var(--t-inv);
}

.action-btn--send:hover:not(:disabled) {
  filter: brightness(1.1);
}

.action-btn--send:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.action-btn--stop {
  background: var(--red);
  color: var(--t-inv);
}

.action-btn--stop:hover {
  filter: brightness(1.08);
}
</style>
