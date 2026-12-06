<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import MsIcon from '@/components/ui/MsIcon.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useToast } from '@/composables/useToast'
import { useEscapeLayer } from '@/composables/useEscapeStack'
import {
  caretOnFirstLine,
  isImeEvent,
  questionEnterAction,
  useArrivalGuard,
} from '@/composables/agent/useArrivalGuard'
import { useAgentStore } from '@/stores/agent'
import type { AgentSendKey } from '@/types/agent'

defineOptions({ name: 'AgentQuestionDock' })

const props = defineProps<{
  mobile?: boolean
}>()

const { t } = useI18n({ useScope: 'global' })
const { toast } = useToast()
const agentStore = useAgentStore()

const activeQuestion = computed(() => agentStore.activeQuestion)
const totalCount = computed(() => agentStore.activeQuestions.length)
const submitKey = computed<AgentSendKey>(() => agentStore.config.ui?.send_key ?? 'enter')

const cardRef = ref<HTMLElement | null>(null)
const optionsRef = ref<HTMLElement | null>(null)
const customInputRef = ref<HTMLTextAreaElement | null>(null)
const dismissWrapRef = ref<HTMLElement | null>(null)

const selectedLabels = ref<string[]>([])
const customText = ref('')
const customSelected = ref(false)
const customFocused = ref(false)
const highlightedIndex = ref(-1)
const submittingAction = ref<'submit' | 'cancel' | null>(null)
let hydratingDraft = false

const { arm: armArrivalGuard } = useArrivalGuard(cardRef)

function resizeCustomTextarea() {
  const el = customInputRef.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(el.scrollHeight, 120)}px`
}

function persistDraft() {
  if (hydratingDraft) return
  const callId = activeQuestion.value?.call_id
  if (!callId) return
  agentStore.setQuestionDraft(callId, {
    selected: [...selectedLabels.value],
    custom_text: customText.value,
    custom_selected: customSelected.value,
  })
}

function focusDock() {
  const card = cardRef.value
  if (!card || card.closest('[inert]')) return
  const optionCount = activeQuestion.value?.options.length ?? 0
  const active = document.activeElement
  const shouldFocusDock =
    !active
    || active === document.body
    || active === document.documentElement
    || Boolean(active.closest('[data-agent-takeover-allow], .agent-shell'))
  if (shouldFocusDock) {
    if (optionCount > 0 && !customSelected.value) {
      optionsRef.value?.focus({ preventScroll: true })
    } else if (activeQuestion.value?.allow_custom) {
      customInputRef.value?.focus({ preventScroll: true })
    } else {
      card.focus({ preventScroll: true })
    }
  }
}

defineExpose({ focusDock })

watch(
  () => activeQuestion.value?.call_id,
  (callId) => {
    hydratingDraft = true
    submittingAction.value = null
    if (!callId) {
      selectedLabels.value = []
      customText.value = ''
      customSelected.value = false
      customFocused.value = false
      highlightedIndex.value = -1
      hydratingDraft = false
      return
    }
    const cached = agentStore.getQuestionDraft(callId)
    selectedLabels.value = cached ? [...cached.selected] : []
    customText.value = cached?.custom_text ?? ''
    customSelected.value = Boolean(cached?.custom_selected)
    const optionCount = activeQuestion.value?.options.length ?? 0
    highlightedIndex.value = optionCount > 0 ? 0 : -1
    hydratingDraft = false

    void nextTick(() => {
      armArrivalGuard(cardRef.value)
      resizeCustomTextarea()
      focusDock()
    })
  },
  { immediate: true },
)

watch([selectedLabels, customText, customSelected], () => {
  persistDraft()
}, { deep: true })

watch(customText, () => {
  void nextTick(resizeCustomTextarea)
})

const isSubmitting = computed(() => {
  const q = activeQuestion.value
  if (!q) return false
  return Boolean(
    q.submitting
    || agentStore.isQuestionResponding(q.call_id)
    || submittingAction.value,
  )
})

const effectiveCustomText = computed(() =>
  customSelected.value ? customText.value.trim() : '',
)

const canSubmit = computed(() =>
  selectedLabels.value.length > 0 || Boolean(effectiveCustomText.value),
)

const showCustomMark = computed(() =>
  customFocused.value || customSelected.value || Boolean(customText.value.trim()),
)

function isOptionSelected(label: string): boolean {
  return selectedLabels.value.includes(label)
}

function isPrevOptionSelected(idx: number): boolean {
  const opts = activeQuestion.value?.options
  if (!opts || idx <= 0) return false
  return isOptionSelected(opts[idx - 1]!.label)
}

function isNextOptionSelected(idx: number): boolean {
  const opts = activeQuestion.value?.options
  if (!opts || idx >= opts.length - 1) return false
  return isOptionSelected(opts[idx + 1]!.label)
}

function highlightOption(index: number) {
  const count = activeQuestion.value?.options.length ?? 0
  if (count <= 0) {
    highlightedIndex.value = -1
    return
  }
  const clamped = Math.max(0, Math.min(index, count - 1))
  highlightedIndex.value = clamped
  void nextTick(() => {
    const items = optionsRef.value?.querySelectorAll<HTMLElement>('.question-opt')
    items?.[clamped]?.scrollIntoView({ block: 'nearest' })
  })
}

function toggleOption(label: string, index?: number) {
  const q = activeQuestion.value
  if (!q || isSubmitting.value) return
  if (typeof index === 'number') {
    highlightedIndex.value = index
  }
  if (q.multi_select) {
    if (selectedLabels.value.includes(label)) {
      selectedLabels.value = selectedLabels.value.filter(l => l !== label)
    } else {
      selectedLabels.value = [...selectedLabels.value, label]
    }
  } else {
    customSelected.value = false
    selectedLabels.value = selectedLabels.value[0] === label ? [] : [label]
  }
}

function toggleCustomSelected() {
  const q = activeQuestion.value
  if (!q || isSubmitting.value) return
  if (customSelected.value) {
    customSelected.value = false
  } else if (customText.value.trim()) {
    customSelected.value = true
    if (!q.multi_select) selectedLabels.value = []
  } else {
    customInputRef.value?.focus({ preventScroll: true })
  }
}

function onCustomInput(event: Event) {
  const q = activeQuestion.value
  if (!q || isSubmitting.value) return
  const target = event.target as HTMLTextAreaElement
  customText.value = target.value
  const hasContent = Boolean(target.value.trim())
  customSelected.value = hasContent
  if (!q.multi_select && hasContent) {
    selectedLabels.value = []
  }
}

function onCustomFocus() {
  customFocused.value = true
  highlightedIndex.value = -1
  if (customText.value.trim()) {
    customSelected.value = true
    if (activeQuestion.value && !activeQuestion.value.multi_select) {
      selectedLabels.value = []
    }
  }
}

function onCustomBlur() {
  customFocused.value = false
}

function onCustomKeydown(event: KeyboardEvent) {
  if (isImeEvent(event)) return
  const q = activeQuestion.value
  if (!q) return

  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    if (q.options.length > 0) {
      optionsRef.value?.focus({ preventScroll: true })
      const restIdx = selectedLabels.value.length
        ? Math.max(0, q.options.findIndex(opt => opt.label === selectedLabels.value[0]))
        : 0
      highlightOption(restIdx)
    } else {
      const dismissBtn = dismissWrapRef.value?.querySelector<HTMLElement>('button')
      ;(dismissBtn ?? cardRef.value)?.focus({ preventScroll: true })
    }
    return
  }

  if ((event.metaKey || event.ctrlKey) && !event.altKey) {
    const enter = questionEnterAction(event, submitKey.value)
    if (enter === 'submit') {
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat && canSubmit.value) void onSubmit()
    }
    return
  }

  const field = event.currentTarget as HTMLTextAreaElement
  if (
    q.options.length > 0
    && event.key === 'ArrowUp'
    && !event.shiftKey
    && !event.altKey
    && field.selectionStart === field.selectionEnd
    && caretOnFirstLine(field)
  ) {
    event.preventDefault()
    optionsRef.value?.focus({ preventScroll: true })
    highlightOption(q.options.length - 1)
    return
  }

  if (questionEnterAction(event, submitKey.value) === 'submit') {
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat && canSubmit.value) void onSubmit()
  }
}

function onCardKeydown(event: KeyboardEvent) {
  const q = activeQuestion.value
  if (!q || isSubmitting.value || event.defaultPrevented || isImeEvent(event)) return
  if (customInputRef.value && event.target === customInputRef.value) return

  const onActionButton =
    event.target instanceof HTMLButtonElement
    && !event.target.classList.contains('question-opt')
  if (onActionButton && (event.key === 'Enter' || event.key === ' ') && !event.ctrlKey && !event.metaKey) {
    return
  }

  const size = q.options.length

  if ((event.metaKey || event.ctrlKey) && !event.altKey) {
    if (questionEnterAction(event, submitKey.value) === 'submit') {
      event.preventDefault()
      if (!event.repeat && canSubmit.value) void onSubmit()
    }
    return
  }

  if (event.altKey) return

  if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && size > 0) {
    event.preventDefault()
    const step = event.key === 'ArrowDown' ? 1 : -1
    if (highlightedIndex.value < 0) {
      highlightOption(step > 0 ? 0 : size - 1)
      return
    }
    const next = highlightedIndex.value + step
    if (next >= size) {
      if (q.allow_custom && customInputRef.value) {
        highlightedIndex.value = -1
        customInputRef.value.focus({ preventScroll: true })
        return
      }
      highlightOption(0)
      return
    }
    highlightOption(next < 0 ? size - 1 : next)
    return
  }

  if ((event.key === 'Home' || event.key === 'End') && size > 0) {
    event.preventDefault()
    highlightOption(event.key === 'Home' ? 0 : size - 1)
    return
  }

  if (/^[1-9]$/.test(event.key)) {
    const idx = Number(event.key) - 1
    if (idx < size) {
      event.preventDefault()
      if (!event.repeat) toggleOption(q.options[idx]!.label, idx)
    }
    return
  }

  const enter = questionEnterAction(event, submitKey.value)
  if (enter === 'submit') {
    event.preventDefault()
    if (event.repeat) return
    if (canSubmit.value) {
      void onSubmit()
    } else if (highlightedIndex.value >= 0 && highlightedIndex.value < size) {
      toggleOption(q.options[highlightedIndex.value]!.label, highlightedIndex.value)
    }
    return
  }

  if ((event.key === ' ' || enter === 'select') && highlightedIndex.value >= 0 && highlightedIndex.value < size) {
    event.preventDefault()
    if (!event.repeat) toggleOption(q.options[highlightedIndex.value]!.label, highlightedIndex.value)
    return
  }

  if (
    event.key.length === 1
    && !/^[1-9 ]$/.test(event.key)
    && q.allow_custom
    && customInputRef.value
  ) {
    customInputRef.value.focus({ preventScroll: true })
    const len = customInputRef.value.value.length
    customInputRef.value.setSelectionRange(len, len)
  }
}

useEscapeLayer({
  priority: 'drawer',
  enabled: () => Boolean(activeQuestion.value),
  elements: () => [cardRef.value],
  onEscape: () => {
    const active = document.activeElement
    if (!cardRef.value || !(active instanceof Node) || !cardRef.value.contains(active)) {
      return false
    }
    void onCancel()
  },
})

async function onSubmit() {
  const q = activeQuestion.value
  if (!q || isSubmitting.value || !canSubmit.value) return
  const lockedCallId = q.call_id
  const custom = effectiveCustomText.value
  submittingAction.value = 'submit'
  try {
    const ok = await agentStore.submitQuestionAnswer(lockedCallId, {
      selected: selectedLabels.value,
      ...(custom ? { custom_text: custom } : {}),
    })
    if (ok) {
      agentStore.clearQuestionDraft(lockedCallId)
    } else {
      toast(agentStore.lastError || t('agent.service.msg.action_failed'), 'error')
    }
  } finally {
    if (activeQuestion.value?.call_id === lockedCallId || !activeQuestion.value) {
      submittingAction.value = null
    }
  }
}

async function onCancel() {
  const q = activeQuestion.value
  if (!q || isSubmitting.value) return
  const lockedCallId = q.call_id
  submittingAction.value = 'cancel'
  try {
    const ok = await agentStore.submitQuestionAnswer(lockedCallId, {
      selected: [],
      cancelled: true,
    })
    if (ok) {
      agentStore.clearQuestionDraft(lockedCallId)
    } else {
      toast(agentStore.lastError || t('agent.service.msg.action_failed'), 'error')
    }
  } finally {
    if (activeQuestion.value?.call_id === lockedCallId || !activeQuestion.value) {
      submittingAction.value = null
    }
  }
}
</script>

<template>
  <Transition name="question-dock">
    <div
      v-if="activeQuestion"
      class="question-dock-wrap"
      :class="{ 'is-mobile': props.mobile }"
    >
      <div
        :key="activeQuestion.call_id"
        ref="cardRef"
        class="question-dock-card"
        role="dialog"
        tabindex="-1"
        :aria-label="activeQuestion.question"
        @keydown="onCardKeydown"
      >
        <div class="question-dock-header">
          <div class="question-dock-heading">
            <span class="question-dock-badge" aria-hidden="true">
              <MsIcon name="help_outline" size="xs" />
            </span>
            <span class="question-dock-title">{{ activeQuestion.question }}</span>
          </div>
          <div class="question-dock-meta">
            <span v-if="totalCount > 1" class="question-dock-count">1 / {{ totalCount }}</span>
            <span ref="dismissWrapRef">
              <BaseButton
                size="xs"
                variant="ghost"
                icon-only
                :loading="submittingAction === 'cancel'"
                :disabled="isSubmitting && submittingAction !== 'cancel'"
                :title="t('agent.question.cancel')"
                :aria-label="t('agent.question.cancel')"
                @click="onCancel"
              >
                <MsIcon name="close" size="xs" />
              </BaseButton>
            </span>
          </div>
        </div>

        <div
          v-if="activeQuestion.options.length > 0"
          ref="optionsRef"
          class="question-dock-options"
          role="listbox"
          :aria-multiselectable="activeQuestion.multi_select || undefined"
          tabindex="0"
          data-scrollable
        >
          <button
            v-for="(opt, idx) in activeQuestion.options"
            :key="opt.label"
            type="button"
            role="option"
            :aria-selected="isOptionSelected(opt.label)"
            class="question-opt"
            :class="{
              'is-selected': isOptionSelected(opt.label),
              'is-highlighted': idx === highlightedIndex,
              'merge-top': activeQuestion.multi_select && isOptionSelected(opt.label) && isPrevOptionSelected(idx),
              'merge-bottom': activeQuestion.multi_select && isOptionSelected(opt.label) && isNextOptionSelected(idx),
            }"
            :disabled="isSubmitting"
            @mouseenter="highlightedIndex = idx"
            @click="toggleOption(opt.label, idx)"
          >
            <span class="question-opt__check" aria-hidden="true">
              <MsIcon
                v-if="activeQuestion.multi_select"
                :name="isOptionSelected(opt.label) ? 'check_box' : 'check_box_outline_blank'"
                size="xs"
              />
              <span
                v-else
                class="question-radio"
                :class="{ 'is-checked': isOptionSelected(opt.label) }"
              />
            </span>
            <span class="question-opt__body">
              <span class="question-opt__label">{{ opt.label }}</span>
              <span v-if="opt.description" class="question-opt__desc">{{ opt.description }}</span>
            </span>
            <kbd v-if="idx < 9" class="question-opt__num" aria-hidden="true">{{ idx + 1 }}</kbd>
          </button>
        </div>

        <div class="question-dock-footer">
          <div
            v-if="activeQuestion.allow_custom"
            class="question-custom-box"
            :class="{ 'is-focused': customFocused, 'is-active': customSelected }"
          >
            <button
              v-if="showCustomMark"
              type="button"
              class="question-custom-mark"
              tabindex="-1"
              :aria-pressed="customSelected"
              @mousedown.prevent
              @click="toggleCustomSelected"
            >
              <MsIcon
                v-if="activeQuestion.multi_select"
                :name="customSelected ? 'check_box' : 'check_box_outline_blank'"
                size="xs"
              />
              <span
                v-else
                class="question-radio"
                :class="{ 'is-checked': customSelected }"
              />
            </button>
            <textarea
              ref="customInputRef"
              :value="customText"
              rows="1"
              data-owns-escape
              class="question-dock-input"
              :placeholder="t('agent.question.custom_placeholder')"
              :disabled="isSubmitting"
              @focus="onCustomFocus"
              @blur="onCustomBlur"
              @input="onCustomInput"
              @keydown="onCustomKeydown"
            />
          </div>

          <BaseButton
            size="sm"
            variant="primary"
            class="question-dock-submit"
            :loading="submittingAction === 'submit'"
            :disabled="!canSubmit || (isSubmitting && submittingAction !== 'submit')"
            @click="onSubmit"
          >
            <MsIcon name="check" size="xs" />
            {{ t('agent.question.submit') }}
          </BaseButton>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.question-dock-wrap {
  flex-shrink: 0;
  padding: 8px 16px 12px;
  background: transparent;
}

.question-dock-wrap.is-mobile {
  padding: 6px 10px calc(10px + env(safe-area-inset-bottom, 0px));
}

.question-dock-card {
  width: 100%;
  max-width: var(--agent-chat-max-w, 100%);
  margin: 0 auto;
  padding: 12px 14px;
  border-radius: var(--r-lg);
  background: var(--bg3);
  border: 1px solid color-mix(in srgb, var(--bd) 85%, transparent);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.22);
  display: flex;
  flex-direction: column;
  gap: 10px;
  outline: none;
}

:global([data-theme="light"]) .question-dock-card {
  background: var(--bg3);
  border-color: var(--bd);
  box-shadow: var(--sh);
}

.question-dock-header {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  gap: 8px;
}

.question-dock-heading {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
}

.question-dock-badge {
  flex-shrink: 0;
  width: 22px;
  height: 22px;
  border-radius: var(--r-sm);
  background: color-mix(in srgb, var(--ac) 14%, transparent);
  color: var(--ac2);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-top: 1px;
}

:global([data-theme="light"]) .question-dock-badge {
  color: var(--ac);
}

.question-dock-title {
  flex: 1;
  min-width: 0;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--t1);
  line-height: 1.45;
  padding-top: 1px;
  word-break: break-word;
}

.question-dock-meta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-top: -2px;
  margin-right: -4px;
}

.question-dock-count {
  font-family: var(--font-tabular);
  font-variant-numeric: tabular-nums;
  font-size: var(--text-xxs);
  color: var(--t3);
  padding: 2px 6px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--bd) 45%, transparent);
}

/* Borderless option rows aligned to card spine (OpenCode QuestionDock style) */
.question-dock-options {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 220px;
  margin-inline: -6px;
  padding-inline: 2px;
  overflow-y: auto;
  outline: none;
}

.question-opt {
  width: 100%;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 7px 10px;
  border-radius: var(--r-md);
  border: 0;
  background: transparent;
  color: var(--t1);
  text-align: left;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}

.question-opt:hover:not(:disabled),
.question-opt.is-highlighted:not(:disabled) {
  background: var(--bg4);
}

:global([data-theme="light"]) .question-opt:hover:not(:disabled),
:global([data-theme="light"]) .question-opt.is-highlighted:not(:disabled) {
  background: var(--bg-in);
}

.question-opt.is-selected {
  background: color-mix(in srgb, var(--ac) 13%, transparent);
}

.question-opt.is-selected:hover:not(:disabled),
.question-opt.is-selected.is-highlighted:not(:disabled) {
  background: color-mix(in srgb, var(--ac) 18%, transparent);
}

.question-opt.merge-top {
  border-top-left-radius: 2px;
  border-top-right-radius: 2px;
}

.question-opt.merge-bottom {
  border-bottom-left-radius: 2px;
  border-bottom-right-radius: 2px;
}

.question-opt:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.question-opt__check {
  flex-shrink: 0;
  width: 16px;
  height: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--t3);
}

.question-opt.is-selected .question-opt__check {
  color: var(--ac2);
}

:global([data-theme="light"]) .question-opt.is-selected .question-opt__check {
  color: var(--ac);
}

.question-radio {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 1.5px solid var(--t3);
  display: inline-block;
  position: relative;
  transition: border-color 0.12s ease;
}

.question-radio.is-checked {
  border-color: var(--ac2);
}

:global([data-theme="light"]) .question-radio.is-checked {
  border-color: var(--ac);
}

.question-radio.is-checked::after {
  content: '';
  position: absolute;
  inset: 2.5px;
  border-radius: 50%;
  background: var(--ac2);
}

:global([data-theme="light"]) .question-radio.is-checked::after {
  background: var(--ac);
}

.question-opt__body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.question-opt__label {
  font-size: var(--text-sm);
  font-weight: 500;
  color: var(--t1);
  line-height: 1.38;
  word-break: break-word;
}

.question-opt__desc {
  font-size: var(--text-xs);
  color: var(--t2);
  line-height: 1.4;
  word-break: break-word;
}

.question-opt__num {
  flex-shrink: 0;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: var(--r-xs);
  background: color-mix(in srgb, var(--bd) 45%, transparent);
  color: var(--t3);
  font-family: var(--font-tabular);
  font-size: var(--text-xxs);
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-top: 1px;
}

.question-opt.is-selected .question-opt__num {
  background: color-mix(in srgb, var(--ac) 18%, transparent);
  color: var(--ac2);
}

:global([data-theme="light"]) .question-opt.is-selected .question-opt__num {
  color: var(--ac);
}

.question-dock-footer {
  display: flex;
  align-items: flex-end;
  justify-content: flex-end;
  gap: 8px;
}

.question-custom-box {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 6px 10px;
  border-radius: var(--r-md);
  background: var(--bg-in);
  border: 1px solid color-mix(in srgb, var(--bd) 75%, transparent);
  transition: border-color 0.14s ease, box-shadow 0.14s ease;
}

.question-custom-box.is-focused {
  border-color: var(--ac);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--ac) 15%, transparent);
}

.question-custom-box.is-active:not(.is-focused) {
  border-color: color-mix(in srgb, var(--ac) 50%, var(--bd));
}

.question-custom-mark {
  flex-shrink: 0;
  width: 16px;
  height: 18px;
  margin-top: 1px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ac2);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

:global([data-theme="light"]) .question-custom-mark {
  color: var(--ac);
}

.question-dock-input {
  flex: 1;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--t1);
  font-family: inherit;
  font-size: var(--text-sm);
  line-height: 1.45;
  resize: none;
  outline: none;
  max-height: 120px;
  overflow-y: auto;
}

.question-dock-input::placeholder {
  color: var(--t3);
}

.question-dock-submit {
  flex-shrink: 0;
}

.question-dock-enter-active,
.question-dock-leave-active {
  transition: opacity 0.14s ease, transform 0.16s cubic-bezier(0.22, 1, 0.36, 1);
}

.question-dock-enter-from,
.question-dock-leave-to {
  opacity: 0;
  transform: translateY(6px);
}

@media (prefers-reduced-motion: reduce) {
  .question-dock-enter-active,
  .question-dock-leave-active,
  .question-opt,
  .question-custom-box {
    transition: none;
  }
}
</style>
