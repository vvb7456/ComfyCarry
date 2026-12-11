<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseButton from '@/components/ui/BaseButton.vue'
import AlertBanner from '@/components/ui/AlertBanner.vue'
import SecretInput from '@/components/ui/SecretInput.vue'
import MsIcon from '@/components/ui/MsIcon.vue'
import BaseInput from '@/components/form/BaseInput.vue'
import FormField from '@/components/form/FormField.vue'
import FieldLabel from '@/components/form/FieldLabel.vue'
import BaseSelect, { type SelectOption } from '@/components/form/BaseSelect.vue'
import { getCustomProtocolOptions } from '@/utils/agentProviderHelpers'
import { AGENT_MODEL_DEFAULTS, type AgentCustomApiType, type AgentCustomModel } from '@/types/agent'
import { makeEmptyCustomModel, type CustomProviderDraft } from './providerModalHelpers'

defineOptions({ name: 'CustomProviderForm' })

const props = defineProps<{
  draft: CustomProviderDraft
  fetchingModels: boolean
  fetchModelsError: string
  validationError: string
  testResult: { ok: boolean; message: string } | null
}>()

const emit = defineEmits<{
  'update:fetchModelsError': [value: string]
  fetchModels: []
}>()

const { t } = useI18n({ useScope: 'global' })

const customApiOptions = computed<SelectOption[]>(() => getCustomProtocolOptions(t))

function onBaseUrlInput(val: string) {
  props.draft.base_url = val
  if (props.fetchModelsError) emit('update:fetchModelsError', '')
}

function addModelRow() {
  props.draft.models.push(makeEmptyCustomModel())
}

function removeModelRow(idx: number) {
  props.draft.models.splice(idx, 1)
  if (props.draft.models.length === 0) {
    props.draft.models.push(makeEmptyCustomModel())
  }
}

function formatPositiveInt(val?: number): string {
  if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return ''
  return String(Math.round(val))
}

function onNumericLimitInput(m: AgentCustomModel, field: 'context_window' | 'max_tokens', event: Event) {
  const raw = (event.target as HTMLInputElement).value.trim()
  if (!raw) {
    delete m[field]
    return
  }
  const num = Number(raw)
  if (Number.isFinite(num) && num > 0) {
    m[field] = Math.round(num)
  }
}
</script>

<template>
  <!-- Step 2B: 自定义提供商 -->
  <div class="pm-form">
    <div class="pm-custom-grid">
      <FormField :label="t('agent.config.custom.name')" density="compact">
        <BaseInput
          v-model="draft.name"
          :placeholder="t('agent.config.custom.name_placeholder')"
        />
      </FormField>

      <FormField :label="t('agent.config.custom.api')" density="compact">
        <BaseSelect
          :model-value="draft.api"
          :options="customApiOptions"
          @update:model-value="draft.api = String($event) as AgentCustomApiType"
        />
      </FormField>
    </div>

    <FormField :label="t('agent.config.custom.base_url')" density="compact">
      <BaseInput
        :model-value="draft.base_url"
        :placeholder="t('agent.config.custom.base_url_placeholder')"
        @update:model-value="onBaseUrlInput"
      />
    </FormField>

    <FormField :label="t('agent.config.api_key')" density="compact">
      <template v-if="draft.api_key_set && !draft.api_key" #label-right>
        <span class="pm-key-status">
          <MsIcon name="check_circle" size="xxs" />
          {{ draft.api_key_masked || t('agent.config.key_configured') }}
        </span>
      </template>
      <SecretInput
        v-model="draft.api_key"
        :placeholder="t('agent.config.api_key_placeholder')"
        input-class="form-input"
      />
    </FormField>

    <div class="pm-models-section">
      <div class="pm-models-head">
        <FieldLabel>{{ t('agent.config.custom.models') }}</FieldLabel>
        <div class="pm-models-head-actions">
          <BaseButton
            size="sm"
            :loading="fetchingModels"
            :disabled="!draft.base_url.trim()"
            @click="emit('fetchModels')"
          >
            <MsIcon name="cloud_download" size="xs" />
            {{ fetchingModels ? t('agent.config.custom.fetching_models') : t('agent.config.custom.fetch_models') }}
          </BaseButton>
          <BaseButton size="sm" variant="ghost" @click="addModelRow">
            <MsIcon name="add" size="xs" />
            {{ t('agent.config.custom.add_model') }}
          </BaseButton>
        </div>
      </div>

      <AlertBanner v-if="fetchModelsError" tone="danger" dense>
        {{ fetchModelsError }}
      </AlertBanner>

      <div class="pm-custom-models">
        <div
          v-for="(m, idx) in draft.models"
          :key="idx"
          class="pm-custom-model-row"
        >
          <div class="pm-model-row-inputs">
            <BaseInput
              v-model="m.id"
              mono
              :placeholder="t('agent.config.custom.model_id_placeholder')"
            />
            <BaseInput
              v-model="m.name"
              :placeholder="t('agent.config.custom.model_name_placeholder')"
            />
            <BaseButton
              v-if="draft.models.length > 1"
              size="sm"
              variant="ghost"
              icon-only
              class="pm-delete-btn pm-delete-btn--desktop"
              :aria-label="t('agent.config.remove_model')"
              @click="removeModelRow(idx)"
            >
              <MsIcon name="delete" />
            </BaseButton>
          </div>
          <div class="pm-model-row-meta">
            <div class="pm-limit-group">
              <label
                class="pm-limit-field"
                :title="t('agent.config.custom.context_window_hint')"
              >
                <span class="pm-limit-label">{{ t('agent.config.custom.context_window') }}</span>
                <input
                  type="number"
                  min="1"
                  step="1"
                  inputmode="numeric"
                  class="pm-limit-input pm-limit-input--ctx"
                  :placeholder="String(AGENT_MODEL_DEFAULTS.context_window)"
                  :value="formatPositiveInt(m.context_window)"
                  :aria-label="t('agent.config.custom.context_window_hint')"
                  @input="onNumericLimitInput(m, 'context_window', $event)"
                />
              </label>

              <label
                class="pm-limit-field"
                :title="t('agent.config.custom.max_tokens_hint')"
              >
                <span class="pm-limit-label">{{ t('agent.config.custom.max_tokens') }}</span>
                <input
                  type="number"
                  min="1"
                  step="1"
                  inputmode="numeric"
                  class="pm-limit-input pm-limit-input--out"
                  :placeholder="String(AGENT_MODEL_DEFAULTS.max_tokens)"
                  :value="formatPositiveInt(m.max_tokens)"
                  :aria-label="t('agent.config.custom.max_tokens_hint')"
                  @input="onNumericLimitInput(m, 'max_tokens', $event)"
                />
              </label>
            </div>

            <div class="pm-cap-group">
              <button
                type="button"
                role="checkbox"
                :aria-checked="Boolean(m.tool_call)"
                class="pm-cap-check"
                :class="{ 'is-checked': m.tool_call }"
                @click="m.tool_call = !m.tool_call"
              >
                <MsIcon
                  :name="m.tool_call ? 'check_box' : 'check_box_outline_blank'"
                  size="xs"
                  class="pm-cap-check__icon"
                />
                <span>{{ t('agent.config.cap_tools') }}</span>
              </button>
              <button
                type="button"
                role="checkbox"
                :aria-checked="Boolean(m.vision)"
                class="pm-cap-check"
                :class="{ 'is-checked': m.vision }"
                @click="m.vision = !m.vision"
              >
                <MsIcon
                  :name="m.vision ? 'check_box' : 'check_box_outline_blank'"
                  size="xs"
                  class="pm-cap-check__icon"
                />
                <span>{{ t('agent.config.cap_vision') }}</span>
              </button>
              <button
                type="button"
                role="checkbox"
                :aria-checked="Boolean(m.reasoning)"
                class="pm-cap-check"
                :class="{ 'is-checked': m.reasoning }"
                @click="m.reasoning = !m.reasoning"
              >
                <MsIcon
                  :name="m.reasoning ? 'check_box' : 'check_box_outline_blank'"
                  size="xs"
                  class="pm-cap-check__icon"
                />
                <span>{{ t('agent.config.cap_reasoning') }}</span>
              </button>
            </div>

            <BaseButton
              v-if="draft.models.length > 1"
              size="sm"
              variant="ghost"
              icon-only
              class="pm-delete-btn pm-delete-btn--mobile"
              :aria-label="t('agent.config.remove_model')"
              @click="removeModelRow(idx)"
            >
              <MsIcon name="delete" />
            </BaseButton>
          </div>
        </div>
      </div>
    </div>

    <AlertBanner v-if="validationError" tone="danger" dense>
      {{ validationError }}
    </AlertBanner>
    <AlertBanner v-if="testResult" :tone="testResult.ok ? 'success' : 'danger'" dense>
      {{ testResult.message }}
    </AlertBanner>
  </div>
</template>

<style scoped>
.pm-form {
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
}

.pm-form :deep(.form-field) {
  margin-bottom: 0;
}

.pm-key-status {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-1);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  font-weight: 500;
  color: var(--green);
}

.pm-custom-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--sp-3);
}

.pm-models-section {
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
}

.pm-models-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  flex-wrap: wrap;
}

.pm-models-head-actions {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-1);
  flex-shrink: 0;
}

.pm-custom-models {
  display: flex;
  flex-direction: column;
  max-height: 300px;
  overflow-y: auto;
  padding-right: 2px;
}

.pm-custom-model-row {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: var(--sp-2) 0;
}

.pm-custom-model-row + .pm-custom-model-row {
  border-top: 1px solid color-mix(in srgb, var(--bd) 55%, transparent);
}

.pm-model-row-inputs {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--sp-2);
}

.pm-model-row-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  flex-wrap: wrap;
}

.pm-limit-group {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-3);
  flex-wrap: wrap;
}

.pm-limit-field {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--text-xs);
  color: var(--t3);
  white-space: nowrap;
}

.pm-limit-label {
  user-select: none;
}

.pm-limit-input {
  height: 26px;
  padding: 0 7px;
  border: 1px solid var(--bd);
  border-radius: var(--r-sm);
  background: var(--bg-in);
  color: var(--t1);
  font-family: var(--font-tabular);
  font-size: var(--text-xs);
  text-align: right;
  outline: none;
  appearance: textfield;
  transition: border-color .14s ease;
}

.pm-limit-input:focus {
  border-color: var(--ac);
}

.pm-limit-input--ctx {
  width: 82px;
}

.pm-limit-input--out {
  width: 72px;
}

.pm-limit-input::-webkit-inner-spin-button,
.pm-limit-input::-webkit-outer-spin-button {
  appearance: none;
  margin: 0;
}

.pm-limit-input::placeholder {
  color: var(--t3);
}

.pm-delete-btn--mobile {
  display: none;
}

.pm-cap-group {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.pm-cap-check {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 3px;
  border: 0;
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--t2);
  font: inherit;
  font-size: var(--text-xs);
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
  transition: color .12s ease, background .12s ease;
}

.pm-cap-check:focus-visible {
  outline: 2px solid var(--ac);
  outline-offset: -2px;
}

.pm-cap-check:hover {
  color: var(--t1);
  background: var(--bg4);
}

.pm-cap-check__icon {
  flex-shrink: 0;
  color: var(--t3);
  transition: color .12s ease;
}

.pm-cap-check.is-checked {
  color: var(--t1);
}

.pm-cap-check.is-checked .pm-cap-check__icon {
  color: var(--ac2);
}

:global([data-theme="light"]) .pm-cap-check.is-checked .pm-cap-check__icon {
  color: var(--ac);
}

.pm-delete-btn:hover:not(:disabled) {
  color: var(--red);
  background: color-mix(in srgb, var(--red) 10%, transparent);
}

@media (max-width: 640px) {
  .pm-custom-grid,
  .pm-model-row-inputs {
    grid-template-columns: 1fr;
  }

  .pm-delete-btn--desktop {
    display: none;
  }

  .pm-delete-btn--mobile {
    display: inline-flex;
    margin-left: auto;
  }
}
</style>
