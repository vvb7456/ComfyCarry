<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useWizardState } from '@/composables/useWizardState'
import { formatContextShort, useWizardLlm } from '@/composables/useWizardLlm'
import WizardStepLayout from './WizardStepLayout.vue'
import BrandIcon from '@/components/ui/BrandIcon.vue'
import ModeCard from '@/components/ui/ModeCard.vue'
import FormField from '@/components/form/FormField.vue'
import BaseSelect, { type SelectOption } from '@/components/form/BaseSelect.vue'
import SecretInput from '@/components/ui/SecretInput.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import AlertBanner from '@/components/ui/AlertBanner.vue'
import MsIcon from '@/components/ui/MsIcon.vue'
import type { AgentCustomApiType } from '@/types/agent'

defineOptions({ name: 'StepLlm' })

const { t } = useI18n({ useScope: 'global' })
const { nextStep, prevStep } = useWizardState()
const {
  llmMode,
  catalogLoading,
  catalogError,
  builtInProviders,
  selectedBuiltInProvider,
  hasImportedAgentConfig,
  importedProvidersCount,
  importedDefaultModelLabel,
  builtinProviderId,
  builtinApiKey,
  builtinBaseUrl,
  builtinModelId,
  customName,
  customApi,
  customBaseUrl,
  customApiKey,
  customModelId,
  customFetchedModels,
  fetchingModels,
  fetchModelsError,
  fetchModelsCount,
  testing,
  testResult,
  isBuiltInComplete,
  isCustomComplete,
  canProceed,
  willConfigureOnNext,
  selectMode,
  onBuiltInProviderChange,
  loadCatalog,
  fetchCustomModels,
  testConnection,
  commitToWizardConfig,
  clearFeedback,
} = useWizardLlm()

const nextLabel = computed(() =>
  willConfigureOnNext.value ? t('wizard.btn.next') : t('wizard.btn.skip'),
)

const importedHintText = computed(() => {
  if (importedDefaultModelLabel.value) {
    return t('wizard.step6.imported_hint', {
      count: importedProvidersCount.value,
      model: importedDefaultModelLabel.value,
    })
  }
  return t('wizard.step6.imported_hint_no_model', {
    count: importedProvidersCount.value,
  })
})

const builtInProviderOptions = computed<SelectOption[]>(() =>
  builtInProviders.value.map(p => ({
    value: p.id,
    label: p.name,
    hint: t('wizard.step6.models_count', { count: p.models.length }),
  })),
)

const builtInModelOptions = computed<SelectOption[]>(() =>
  (selectedBuiltInProvider.value?.models ?? []).map(m => ({
    value: m.id,
    label: m.name || m.id,
    hint: formatContextShort(m.context_window) || undefined,
  })),
)

const customProtocolOptions: SelectOption[] = [
  { value: 'openai-completions', label: 'OpenAI Chat Completions' },
  { value: 'openai-responses', label: 'OpenAI Responses' },
  { value: 'anthropic-messages', label: 'Anthropic Messages' },
  { value: 'google-generative-ai', label: 'Google Generative AI' },
]

const customModelOptions = computed<SelectOption[]>(() =>
  customFetchedModels.value.map(m => ({
    value: m.id,
    label: m.name || m.id,
    hint: formatContextShort(m.context_window) || undefined,
  })),
)

const testDisabled = computed(() =>
  llmMode.value === 'builtin' ? !isBuiltInComplete.value : !isCustomComplete.value,
)

function handleProviderSelect(v: string | number | boolean) {
  onBuiltInProviderChange(String(v))
}

function handleProtocolSelect(v: string | number | boolean) {
  customApi.value = String(v) as AgentCustomApiType
  clearFeedback()
}

function onNext() {
  commitToWizardConfig()
  nextStep()
}

function onPrev() {
  prevStep()
}

onMounted(() => {
  void loadCatalog()
})
</script>

<template>
  <WizardStepLayout
    :title="t('wizard.step6.title')"
    :description="t('wizard.step6.desc')"
    :next-label="nextLabel"
    :next-disabled="!canProceed"
    @prev="onPrev"
    @next="onNext"
  >
    <template #icon>
      <BrandIcon name="pi" variant="mono" size="sm" />
    </template>

    <AlertBanner v-if="hasImportedAgentConfig && !llmMode" tone="info" dense>
      {{ importedHintText }}
    </AlertBanner>

    <div class="step-llm__cards">
      <ModeCard
        icon="auto_awesome"
        :title="t('wizard.step6.builtin_title')"
        :description="t('wizard.step6.builtin_desc')"
        :selected="llmMode === 'builtin'"
        @click="selectMode('builtin')"
      />

      <ModeCard
        icon="dns"
        :title="t('wizard.step6.custom_title')"
        :description="t('wizard.step6.custom_desc')"
        :selected="llmMode === 'custom'"
        @click="selectMode('custom')"
      />
    </div>

    <!-- 内置提供商内联表单 -->
    <div v-if="llmMode === 'builtin'" class="step-llm__fields">
      <AlertBanner v-if="catalogError" tone="danger" dense>
        {{ catalogError }}
      </AlertBanner>

      <FormField :label="t('wizard.step6.provider')">
        <template #default="{ id }">
          <BaseSelect
            :id="id"
            :model-value="builtinProviderId"
            :options="builtInProviderOptions"
            searchable
            :disabled="catalogLoading"
            :placeholder="t('wizard.step6.select_provider')"
            :search-placeholder="t('wizard.step6.search_provider')"
            @update:model-value="handleProviderSelect"
          />
        </template>
      </FormField>

      <FormField :label="t('wizard.step6.api_key')">
        <template #default="{ id }">
          <SecretInput
            :id="id"
            v-model="builtinApiKey"
            :placeholder="t('wizard.step6.api_key_placeholder')"
            @update:model-value="clearFeedback"
          />
        </template>
      </FormField>

      <FormField :label="t('wizard.step6.base_url')">
        <template #default="{ id }">
          <input
            :id="id"
            v-model="builtinBaseUrl"
            type="text"
            class="form-input step-llm__mono"
            :placeholder="selectedBuiltInProvider?.base_url || t('wizard.step6.base_url_placeholder')"
            @input="clearFeedback"
          />
        </template>
      </FormField>

      <FormField :label="t('wizard.step6.model')">
        <template #default="{ id }">
          <BaseSelect
            :id="id"
            v-model="builtinModelId"
            :options="builtInModelOptions"
            searchable
            :disabled="!selectedBuiltInProvider"
            :placeholder="t('wizard.step6.model_placeholder')"
            :search-placeholder="t('wizard.step6.search_model')"
            @update:model-value="clearFeedback"
          />
        </template>
      </FormField>

      <div class="step-llm__test-row">
        <BaseButton
          variant="default"
          size="sm"
          :loading="testing"
          :disabled="testDisabled"
          @click="testConnection"
        >
          <MsIcon name="bolt" size="sm" />
          {{ t('wizard.step6.test_connection') }}
        </BaseButton>
        <span
          v-if="testResult"
          class="step-llm__test-msg"
          :class="testResult.ok ? 'step-llm__test-msg--ok' : 'step-llm__test-msg--err'"
        >
          {{ testResult.message }}
        </span>
      </div>
    </div>

    <!-- 自定义提供商内联表单 -->
    <div v-else-if="llmMode === 'custom'" class="step-llm__fields">
      <div class="step-llm__grid">
        <FormField :label="t('wizard.step6.custom_name')">
          <template #default="{ id }">
            <input
              :id="id"
              v-model="customName"
              type="text"
              class="form-input"
              :placeholder="t('wizard.step6.custom_name_placeholder')"
            />
          </template>
        </FormField>

        <FormField :label="t('wizard.step6.api_protocol')">
          <template #default="{ id }">
            <BaseSelect
              :id="id"
              :model-value="customApi"
              :options="customProtocolOptions"
              @update:model-value="handleProtocolSelect"
            />
          </template>
        </FormField>
      </div>

      <FormField :label="t('wizard.step6.base_url')">
        <template #default="{ id }">
          <input
            :id="id"
            v-model="customBaseUrl"
            type="text"
            class="form-input step-llm__mono"
            :placeholder="t('wizard.step6.base_url_placeholder')"
            @input="clearFeedback"
          />
        </template>
      </FormField>

      <FormField :label="t('wizard.step6.api_key')">
        <template #default="{ id }">
          <SecretInput
            :id="id"
            v-model="customApiKey"
            :placeholder="t('wizard.step6.api_key_placeholder')"
            @update:model-value="clearFeedback"
          />
        </template>
      </FormField>

      <FormField :label="t('wizard.step6.model')">
        <template v-if="fetchModelsCount > 0" #label-right>
          <span class="step-llm__fetched-badge">
            {{ t('wizard.step6.fetched_count', { count: fetchModelsCount }) }}
          </span>
        </template>
        <template #default="{ id }">
          <div class="step-llm__model-row">
            <BaseSelect
              :id="id"
              v-model="customModelId"
              :options="customModelOptions"
              searchable
              allow-custom
              :placeholder="t('wizard.step6.model_placeholder')"
              :search-placeholder="t('wizard.step6.search_model')"
              class="step-llm__model-select"
              @update:model-value="clearFeedback"
            />
            <BaseButton
              variant="default"
              size="sm"
              :loading="fetchingModels"
              :disabled="!customBaseUrl.trim()"
              @click="fetchCustomModels"
            >
              <MsIcon name="cloud_download" size="sm" />
              {{ t('wizard.step6.fetch_models') }}
            </BaseButton>
          </div>
        </template>
        <template #below>
          <AlertBanner v-if="fetchModelsError" tone="danger" dense>
            {{ fetchModelsError }}
          </AlertBanner>
        </template>
      </FormField>

      <div class="step-llm__test-row">
        <BaseButton
          variant="default"
          size="sm"
          :loading="testing"
          :disabled="testDisabled"
          @click="testConnection"
        >
          <MsIcon name="bolt" size="sm" />
          {{ t('wizard.step6.test_connection') }}
        </BaseButton>
        <span
          v-if="testResult"
          class="step-llm__test-msg"
          :class="testResult.ok ? 'step-llm__test-msg--ok' : 'step-llm__test-msg--err'"
        >
          {{ testResult.message }}
        </span>
      </div>
    </div>
  </WizardStepLayout>
</template>

<style scoped>
.step-llm__cards {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  margin-bottom: 16px;
}

.step-llm__fields {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-bottom: 16px;
}

.step-llm__grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.step-llm__mono {
  font-family: var(--font-mono);
}

.step-llm__model-row {
  display: flex;
  gap: 8px;
  align-items: center;
}

.step-llm__model-select {
  flex: 1;
  min-width: 0;
}

.step-llm__fetched-badge {
  font-size: .78rem;
  font-weight: 400;
  color: var(--green);
}

.step-llm__test-row {
  display: flex;
  gap: 12px;
  align-items: center;
  flex-wrap: wrap;
}

.step-llm__test-msg {
  font-size: .85rem;
}

.step-llm__test-msg--ok {
  color: var(--green);
}

.step-llm__test-msg--err {
  color: var(--red);
}

@media (max-width: 640px) {
  .step-llm__cards,
  .step-llm__grid {
    grid-template-columns: 1fr;
  }

  .step-llm__model-row {
    flex-direction: column;
    align-items: stretch;
  }
}
</style>
