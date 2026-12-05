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
const cancelWrapRef = ref<HTMLElement | null>(null)

const selectedLabels = ref<string[]>([])
const customText = ref('')
const customSelected = ref(false)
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

watch(
  () => activeQuestion.value?.call_id,
  (callId) => {
    hydratingDraft = true
    submittingAction.value = null
    if (!callId) {
      selectedLabels.value = []
      customText.value = ''
      customSelected.value = false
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
      const active = document.activeElement
      const shouldFocusDock =
        !active
        || active === document.body
        || active === document.documentElement
        || Boolean(active.closest('[data-agent-takeover-allow], .agent-shell'))
      if (shouldFocusDock) {
        if (optionCount > 0) {
          optionsRef.value?.focus({ preventScroll: true })
        } else if (activeQuestion.value?.allow_custom) {
          customInputRef.value?.focus({ preventScroll: true })
        } else {
          cardRef.value?.focus({ preventScroll: true })
        }
      }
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
  highlightedIndex.value = -1
  if (customText.value.trim()) {
    customSelected.value = true
    if (activeQuestion.value && !activeQuestion.value.multi_select) {
      selectedLabels.value = []
    }
  }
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
      const cancelBtn = cancelWrapRef.value?.querySelector<HTMLElement>('button')
      ;(cancelBtn ?? cardRef.value)?.focus({ preventScroll: true })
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
          <MsIcon name="help_outline" size="xs" class="question-dock-icon" />
          <span class="question-dock-title">{{ activeQuestion.question }}</span>
          <span v-if="totalCount > 1" class="question-dock-count">1 / {{ totalCount }}</span>
        </div>

        <div
          v-if="activeQuestion.options.length > 0"
          ref="optionsRef"
          class="question-dock-options"
          tabindex="0"
          data-scrollable
        >
          <button
            v-for="(opt, idx) in activeQuestion.options"
            :key="opt.label"
            type="button"
            class="question-opt"
            :class="{
              'is-selected': selectedLabels.includes(opt.label),
              'is-highlighted': idx === highlightedIndex,
            }"
            :disabled="isSubmitting"
            @mouseenter="highlightedIndex = idx"
            @click="toggleOption(opt.label, idx)"
          >
            <span v-if="idx < 9" class="question-opt__num" aria-hidden="true">{{ idx + 1 }}</span>
            <span class="question-opt__check" aria-hidden="true">
              <MsIcon
                v-if="activeQuestion.multi_select"
                :name="selectedLabels.includes(opt.label) ? 'check_box' : 'check_box_outline_blank'"
                size="xs"
              />
              <span
                v-else
                class="question-radio"
                :class="{ 'is-checked': selectedLabels.includes(opt.label) }"
              />
            </span>
            <span class="question-opt__body">
              <span class="question-opt__label">{{ opt.label }}</span>
              <span v-if="opt.description" class="question-opt__desc">{{ opt.description }}</span>
            </span>
          </button>
        </div>

        <textarea
          v-if="activeQuestion.allow_custom"
          ref="customInputRef"
          :value="customText"
          rows="1"
          data-owns-escape
          class="question-dock-input"
          :class="{ 'is-active': customSelected }"
          :placeholder="t('agent.question.custom_placeholder')"
          :disabled="isSubmitting"
          @focus="onCustomFocus"
          @input="onCustomInput"
          @keydown="onCustomKeydown"
        />

        <div class="question-dock-actions">
          <span ref="cancelWrapRef" class="question-dock-cancel-wrap">
            <BaseButton
              size="sm"
              variant="default"
              class="question-dock-secondary"
              :loading="submittingAction === 'cancel'"
              :disabled="isSubmitting && submittingAction !== 'cancel'"
              @click="onCancel"
            >
              {{ t('agent.question.cancel') }}
            </BaseButton>
          </span>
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
  padding: 6px 16px 2px;
  background: transparent;
}

.question-dock-wrap.is-mobile {
  padding: 6px 10px 2px;
}

.question-dock-card {
  width: 100%;
  max-width: var(--agent-chat-max-w, 100%);
  margin: 0 auto;
  padding: 10px 12px;
  border-radius: var(--r-lg);
  background: var(--bg3);
  border: 1px solid color-mix(in srgb, var(--ac) 45%, var(--bd));
  border-left: 3px solid var(--ac);
  box-shadow: 0 -2px 12px rgba(0, 0, 0, 0.14);
  display: flex;
  flex-direction: column;
  gap: 8px;
  outline: none;
}

:global([data-theme="light"]) .question-dock-card {
  background: var(--bg2);
  box-shadow: 0 -2px 10px rgba(0, 0, 0, 0.06);
}

.question-dock-header {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
}

.question-dock-icon {
  flex-shrink: 0;
  color: var(--ac);
  margin-top: 2px;
}

.question-dock-title {
  flex: 1;
  min-width: 0;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--t1);
  line-height: 1.4;
}

.question-dock-count {
  flex-shrink: 0;
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--t3);
}

.question-dock-options {
  display: flex;
  flex-direction: column;
  gap: 5px;
  max-height: 180px;
  overflow-y: auto;
  outline: none;
}

.question-opt {
  width: 100%;
  text-align: left;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 7px 9px;
  border-radius: var(--r-sm);
  border: 1px solid color-mix(in srgb, var(--bd) 80%, transparent);
  background: var(--bg-in);
  color: var(--t1);
  cursor: pointer;
  transition: border-color .14s ease, background .14s ease;
}

.question-opt:hover:not(:disabled),
.question-opt.is-highlighted:not(:disabled) {
  border-color: color-mix(in srgb, var(--ac) 55%, var(--bd));
  background: color-mix(in srgb, var(--ac) 6%, var(--bg-in));
}

.question-opt.is-selected {
  border-color: var(--ac);
  background: color-mix(in srgb, var(--ac) 12%, var(--bg-in));
}

.question-opt__num {
  flex-shrink: 0;
  min-width: 16px;
  height: 16px;
  margin-top: 1px;
  border-radius: var(--r-xs);
  background: color-mix(in srgb, var(--bd) 55%, transparent);
  color: var(--t3);
  font-family: var(--font-mono);
  font-size: var(--text-xxs);
  line-height: 16px;
  text-align: center;
}

.question-opt.is-selected .question-opt__num {
  background: color-mix(in srgb, var(--ac) 20%, transparent);
  color: var(--ac);
}

.question-opt__check {
  flex-shrink: 0;
  color: var(--t3);
  display: inline-flex;
  margin-top: 1px;
}

.question-opt.is-selected .question-opt__check {
  color: var(--ac);
}

.question-radio {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 1.5px solid var(--t3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  margin-top: 1px;
  transition: border-color .14s ease;
}

.question-radio.is-checked {
  border-color: var(--ac);
}

.question-radio.is-checked::after {
  content: '';
  width: 7px;
  height: 7px;
  border-radius: 50%;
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
  font-size: var(--text-xs);
  font-weight: 500;
  color: var(--t1);
  line-height: 1.35;
}

.question-opt__desc {
  font-size: 0.72rem;
  color: var(--t2);
  line-height: 1.35;
}

.question-dock-input {
  width: 100%;
  min-height: 32px;
  max-height: 120px;
  resize: none;
  box-sizing: border-box;
  padding: 6px 10px;
  border-radius: var(--r-sm);
  border: 1px solid color-mix(in srgb, var(--bd) 85%, transparent);
  background: var(--bg-in);
  color: var(--t1);
  font: inherit;
  font-size: var(--text-xs);
  line-height: 1.45;
  outline: none;
  transition: border-color .14s ease;
}

.question-dock-input:focus,
.question-dock-input.is-active {
  border-color: var(--ac);
}

.question-dock-input::placeholder {
  color: var(--t3);
}

.question-dock-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.question-dock-cancel-wrap {
  display: inline-flex;
}

.question-dock-submit {
  background: var(--ac);
  border-color: var(--ac);
  color: var(--t-inv);
}

.question-dock-submit:hover:not(:disabled) {
  background: color-mix(in srgb, var(--ac) 88%, var(--t1));
  border-color: color-mix(in srgb, var(--ac) 88%, var(--t1));
}

.question-dock-secondary {
  background: transparent;
  border-color: var(--bd);
  color: var(--t2);
}

.question-dock-secondary:hover:not(:disabled) {
  background: var(--bg4);
  color: var(--t1);
}

.question-dock-enter-active,
.question-dock-leave-active {
  transition: opacity .16s ease, transform .18s cubic-bezier(0.22, 1, 0.36, 1);
}

.question-dock-enter-from,
.question-dock-leave-to {
  opacity: 0;
  transform: translateY(8px);
}

@media (prefers-reduced-motion: reduce) {
  .question-dock-enter-active,
  .question-dock-leave-active {
    transition: none;
  }
}
</style>
