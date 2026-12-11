<script lang="ts">
import type { AgentCustomEndpoint, AgentProviderCredential } from '@/types/agent'

export type AgentProviderModalTarget =
  | {
      kind: 'builtin'
      providerId: string
      credential: AgentProviderCredential
    }
  | {
      kind: 'custom'
      endpoint: AgentCustomEndpoint
    }

export type AgentProviderModalResult =
  | {
      kind: 'builtin'
      providerId: string
      credential: AgentProviderCredential
    }
  | {
      kind: 'custom'
      endpoint: AgentCustomEndpoint
    }
</script>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '@/components/ui/BaseModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import MsIcon from '@/components/ui/MsIcon.vue'
import { useToast } from '@/composables/useToast'
import { fetchAgentCustomModels, testAgentConnection } from '@/utils/agentProviderHelpers'
import type { AgentCatalogProvider, AgentModelCatalog } from '@/types/agent'
import ProviderSelectStep from './provider-modal/ProviderSelectStep.vue'
import BuiltInProviderForm from './provider-modal/BuiltInProviderForm.vue'
import CustomProviderForm from './provider-modal/CustomProviderForm.vue'
import {
  buildBuiltInProviderSubmission,
  buildCleanCustomEndpoint,
  createEmptyBuiltInFormState,
  createEmptyCustomDraft,
  getSpecialProviderKind,
  isBlankCustomModel,
  makeEmptyCustomModel,
  populateBuiltInFormState,
  populateCustomDraft,
} from './provider-modal/providerModalHelpers'

defineOptions({ name: 'AgentProviderModal' })

const PRIORITY_PROVIDERS = [
  'openai', 'anthropic', 'google', 'deepseek', 'openrouter',
  'xai', 'groq', 'mistral', 'alibaba', 'zhipuai', 'moonshotai',
]

const props = withDefaults(defineProps<{
  modelValue: boolean
  mode: 'add' | 'edit'
  catalog: AgentModelCatalog | null
  catalogLoading?: boolean
  existingProviders?: Record<string, AgentProviderCredential>
  editTarget?: AgentProviderModalTarget | null
}>(), {
  catalogLoading: false,
  existingProviders: () => ({}),
  editTarget: null,
})

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  confirm: [result: AgentProviderModalResult]
}>()

const { t } = useI18n({ useScope: 'global' })
const { toast } = useToast()

const open = computed({
  get: () => props.modelValue,
  set: (v: boolean) => emit('update:modelValue', v),
})

type ModalStep = 'select' | 'builtin' | 'custom'
const step = ref<ModalStep>('select')

const providerQuery = ref('')
const validationError = ref('')
const testing = ref(false)
const testResult = ref<{ ok: boolean; message: string } | null>(null)
let testReqSeq = 0
let fetchModelsReqSeq = 0

const builtInState = reactive(createEmptyBuiltInFormState())
const customDraft = reactive(createEmptyCustomDraft())

const fetchingModels = ref(false)
const fetchModelsError = ref('')

function resetFetchState() {
  fetchModelsReqSeq += 1
  fetchingModels.value = false
  fetchModelsError.value = ''
}

function resetFeedback() {
  testReqSeq += 1
  testing.value = false
  validationError.value = ''
  testResult.value = null
}

function resolveDefaultBuiltInBaseUrl(pid: string): string {
  const provider = props.catalog?.providers.find(p => !p.is_custom && p.id === pid)
  return (provider?.base_url ?? '').trim()
}

function loadBuiltInState(pid: string, cred?: AgentProviderCredential) {
  populateBuiltInFormState(builtInState, pid, cred, resolveDefaultBuiltInBaseUrl(pid))
  resetFeedback()
}

function loadCustomState(ep?: AgentCustomEndpoint) {
  populateCustomDraft(customDraft, ep)
  resetFetchState()
  resetFeedback()
}

watch(
  () => props.modelValue,
  (isOpen) => {
    resetFetchState()
    resetFeedback()
    if (!isOpen) return
    providerQuery.value = ''
    if (props.mode === 'edit' && props.editTarget) {
      if (props.editTarget.kind === 'builtin') {
        step.value = 'builtin'
        loadBuiltInState(props.editTarget.providerId, props.editTarget.credential)
      } else {
        step.value = 'custom'
        loadCustomState(props.editTarget.endpoint)
      }
    } else {
      step.value = 'select'
      builtInState.providerId = ''
    }
  },
  { immediate: true },
)

const builtInProviders = computed<AgentCatalogProvider[]>(() => {
  const list = (props.catalog?.providers ?? []).filter(p => !p.is_custom)
  return [...list].sort((a, b) => {
    const ap = PRIORITY_PROVIDERS.indexOf(a.id)
    const bp = PRIORITY_PROVIDERS.indexOf(b.id)
    if (ap !== -1 || bp !== -1) {
      if (ap === -1) return 1
      if (bp === -1) return -1
      return ap - bp
    }
    return a.name.localeCompare(b.name)
  })
})

const selectedBuiltInProvider = computed<AgentCatalogProvider | null>(() =>
  builtInProviders.value.find(p => p.id === builtInState.providerId) ?? null,
)

// 目录异步就绪后，若常规内置提供商 Base URL 仍为空则补填官方默认地址
watch(selectedBuiltInProvider, (provider) => {
  if (
    step.value === 'builtin'
    && getSpecialProviderKind(builtInState.providerId) === 'default'
    && !builtInState.baseUrl.trim()
    && provider?.base_url?.trim()
  ) {
    builtInState.baseUrl = provider.base_url.trim()
  }
})

const modalTitle = computed(() => {
  if (step.value === 'builtin') {
    const name = selectedBuiltInProvider.value?.name || builtInState.providerId
    if (props.mode === 'add') return name || t('agent.config.add_provider')
    return name ? `${t('agent.config.edit_provider')} · ${name}` : t('agent.config.edit_provider')
  }
  if (step.value === 'custom') {
    if (props.mode === 'add') return t('agent.config.custom_provider')
    const name = customDraft.name.trim() || t('agent.config.custom_provider')
    return `${t('agent.config.edit_provider')} · ${name}`
  }
  return props.mode === 'edit' ? t('agent.config.edit_provider') : t('agent.config.add_provider')
})

const modalIcon = computed(() => (step.value === 'custom' ? 'dns' : 'psychology'))

const isEditingExistingCustomEndpoint = computed(() =>
  props.mode === 'edit' && props.editTarget?.kind === 'custom' && Boolean(customDraft.id.trim()),
)

function chooseCustomProvider() {
  step.value = 'custom'
  loadCustomState()
}

function chooseBuiltInProvider(p: AgentCatalogProvider) {
  step.value = 'builtin'
  loadBuiltInState(p.id, props.existingProviders?.[p.id])
}

function backToSelect() {
  step.value = 'select'
  resetFetchState()
  resetFeedback()
}

async function fetchCustomModels() {
  if (fetchingModels.value) return
  fetchModelsError.value = ''

  const seq = ++fetchModelsReqSeq
  fetchingModels.value = true
  try {
    const result = await fetchAgentCustomModels({
      base_url: customDraft.base_url,
      api: customDraft.api || 'openai-completions',
      api_key: customDraft.api_key,
      custom_endpoint_id: isEditingExistingCustomEndpoint.value ? customDraft.id : undefined,
    })
    if (seq !== fetchModelsReqSeq || !open.value) return
    if (result.ok) {
      const existing = customDraft.models.filter(m => !isBlankCustomModel(m))
      const existingIds = new Set(existing.map(m => m.id.trim()).filter(Boolean))
      for (const model of result.models) {
        if (!existingIds.has(model.id)) {
          existingIds.add(model.id)
          existing.push(model)
        }
      }
      customDraft.models = existing.length > 0 ? existing : [makeEmptyCustomModel()]
      toast(t('agent.config.custom.fetched_models_count', { count: result.models.length }), 'success')
      return
    }
    if (result.reason === 'base_url_required') {
      fetchModelsError.value = t('agent.config.custom.base_url_required')
      return
    }
    if (result.reason === 'invalid_base_url') {
      fetchModelsError.value = t('agent.config.custom.invalid_base_url')
      return
    }
    if (result.reason === 'empty') {
      toast(t('agent.config.custom.fetch_empty'), 'warning')
      return
    }
    fetchModelsError.value = t('agent.config.custom.fetch_failed', { error: result.error })
  } finally {
    if (seq === fetchModelsReqSeq) {
      fetchingModels.value = false
    }
  }
}

async function testConnection() {
  resetFeedback()
  const body: Record<string, unknown> = {}

  if (step.value === 'builtin') {
    const disabledSet = new Set(builtInState.disabledModels)
    const providerModels = selectedBuiltInProvider.value?.models ?? []
    const modelId = providerModels.find(m => !disabledSet.has(m.id))?.id
      || providerModels[0]?.id
      || ''
    if (!builtInState.providerId || !modelId) {
      testResult.value = { ok: false, message: t('agent.config.test_need_model') }
      return
    }
    const built = buildBuiltInProviderSubmission(
      builtInState,
      resolveDefaultBuiltInBaseUrl(builtInState.providerId),
      t,
    )
    if (!built.ok) {
      validationError.value = built.error
      return
    }
    const cred = built.credential
    body.provider = builtInState.providerId
    body.model = modelId
    if (cred.api_key !== undefined) body.api_key = cred.api_key
    body.base_url = (cred.base_url ?? '').trim()
    if (cred.service_account_json !== undefined) body.service_account_json = cred.service_account_json
    if (cred.extra && Object.keys(cred.extra).length > 0) body.extra = cred.extra
  } else if (step.value === 'custom') {
    const ep = buildCleanCustomEndpoint(customDraft)
    if (!ep.base_url) {
      testResult.value = { ok: false, message: t('agent.config.custom.base_url_required') }
      return
    }
    const firstModel = ep.models.find(m => m.enabled !== false) ?? ep.models[0]
    if (!firstModel) {
      testResult.value = { ok: false, message: t('agent.config.test_need_model') }
      return
    }
    body.provider = ep.id
    body.model = firstModel.id
    body.api = ep.api
    body.base_url = ep.base_url
    if (ep.api_key?.trim()) body.api_key = ep.api_key.trim()
    body.custom_endpoint = ep
  } else {
    return
  }

  const seq = ++testReqSeq
  testing.value = true
  try {
    const result = await testAgentConnection(body)
    if (seq !== testReqSeq || !open.value) return
    if (result.ok) {
      const reply = result.reply ? ` — ${result.reply}` : ''
      testResult.value = {
        ok: true,
        message: `${t('agent.config.test_success', { ms: result.latencyMs })}${reply}`,
      }
      return
    }
    testResult.value = {
      ok: false,
      message: t('agent.config.test_failed', { error: result.error }),
    }
  } finally {
    if (seq === testReqSeq) {
      testing.value = false
    }
  }
}

function handleConfirm() {
  validationError.value = ''

  if (step.value === 'builtin') {
    const built = buildBuiltInProviderSubmission(
      builtInState,
      resolveDefaultBuiltInBaseUrl(builtInState.providerId),
      t,
    )
    if (!built.ok) {
      validationError.value = built.error
      return
    }
    emit('confirm', {
      kind: 'builtin',
      providerId: builtInState.providerId,
      credential: built.credential,
    })
    open.value = false
    return
  }

  if (step.value === 'custom') {
    const ep = buildCleanCustomEndpoint(customDraft)
    if (!ep.base_url) {
      validationError.value = t('agent.config.custom.base_url_required')
      return
    }
    if (ep.models.length === 0) {
      validationError.value = t('agent.config.custom.no_models')
      return
    }
    emit('confirm', {
      kind: 'custom',
      endpoint: ep,
    })
    open.value = false
  }
}
</script>

<template>
  <BaseModal
    v-model="open"
    :title="modalTitle"
    :icon="modalIcon"
    :show-back="mode === 'add' && step !== 'select'"
    :back-label="t('agent.config.back_to_providers')"
    size="md"
    :width="step === 'custom' ? '680px' : undefined"
    scroll="content"
    :footer-align="step === 'select' ? 'end' : 'between'"
    @back="backToSelect"
  >
    <ProviderSelectStep
      v-if="step === 'select'"
      v-model:query="providerQuery"
      :built-in-providers="builtInProviders"
      :catalog-loading="catalogLoading"
      :existing-providers="existingProviders"
      @choose-custom="chooseCustomProvider"
      @choose-built-in="chooseBuiltInProvider"
    />

    <BuiltInProviderForm
      v-else-if="step === 'builtin'"
      :state="builtInState"
      v-model:validation-error="validationError"
      :test-result="testResult"
    />

    <CustomProviderForm
      v-else
      :draft="customDraft"
      :fetching-models="fetchingModels"
      v-model:fetch-models-error="fetchModelsError"
      :validation-error="validationError"
      :test-result="testResult"
      @fetch-models="fetchCustomModels"
    />

    <template #footer>
      <template v-if="step === 'select'">
        <BaseButton @click="open = false">
          {{ t('common.btn.cancel') }}
        </BaseButton>
      </template>
      <template v-else>
        <BaseButton :loading="testing" @click="testConnection">
          <MsIcon name="bolt" />
          {{ t('agent.config.test_btn') }}
        </BaseButton>
        <div class="pm-footer-right">
          <BaseButton @click="open = false">
            {{ t('common.btn.cancel') }}
          </BaseButton>
          <BaseButton variant="primary" @click="handleConfirm">
            {{ t('common.btn.confirm') }}
          </BaseButton>
        </div>
      </template>
    </template>
  </BaseModal>
</template>

<style scoped>
.pm-footer-right {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-2);
}
</style>
