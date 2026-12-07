import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useApiFetch } from '@/composables/useApiFetch'
import { useWizardState } from './useWizardState'
import { apiErrorText, httpStatusFallback } from '@/utils/apiError'
import {
  cloneCustomModel,
  countConfiguredAgentProviders,
  hasConfiguredAgentConfig,
} from '@/utils/agentConfig'
import {
  createDefaultAgentConfig,
  type AgentCatalogProvider,
  type AgentCustomApiType,
  type AgentCustomEndpoint,
  type AgentCustomModel,
  type AgentCustomModelsResponse,
  type AgentModelCatalog,
  type AgentTestResponse,
} from '@/types/agent'

export type WizardLlmMode = '' | 'builtin' | 'custom'

// 向导阶段聚焦单 Key 快速接入；需多字段云 IAM / 服务账号 JSON 的厂商留在部署后的 Pi Agent 服务页配置
const WIZARD_EXCLUDED_PROVIDERS = new Set([
  'google-vertex',
  'amazon-bedrock',
  'cloudflare-workers-ai',
  'cloudflare-ai-gateway',
])

const llmMode = ref<WizardLlmMode>('')
const catalog = ref<AgentModelCatalog | null>(null)
const catalogLoading = ref(false)
const catalogError = ref('')

// 内置提供商表单态
const builtinProviderId = ref('')
const builtinApiKey = ref('')
const builtinBaseUrl = ref('')
const builtinModelId = ref('')

// 自定义提供商表单态
const customEndpointId = ref('')
const customName = ref('')
const customApi = ref<AgentCustomApiType>('openai-completions')
const customBaseUrl = ref('')
const customApiKey = ref('')
const customModelId = ref('')
const customFetchedModels = ref<AgentCustomModel[]>([])
const fetchingModels = ref(false)
const fetchModelsError = ref('')
const fetchModelsCount = ref(0)

// 测试连接态
const testing = ref(false)
const testResult = ref<{ ok: boolean; message: string } | null>(null)

let testReqSeq = 0
let fetchReqSeq = 0

function generateCustomId(): string {
  return `custom-${Date.now().toString(36)}`
}

export function resetWizardLlm() {
  llmMode.value = ''
  builtinProviderId.value = ''
  builtinApiKey.value = ''
  builtinBaseUrl.value = ''
  builtinModelId.value = ''
  customEndpointId.value = ''
  customName.value = ''
  customApi.value = 'openai-completions'
  customBaseUrl.value = ''
  customApiKey.value = ''
  customModelId.value = ''
  customFetchedModels.value = []
  fetchModelsError.value = ''
  fetchModelsCount.value = 0
  testResult.value = null
}

export function formatContextShort(tokens?: number): string {
  if (!tokens || !Number.isFinite(tokens) || tokens <= 0) return ''
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`
  }
  if (tokens >= 1000) {
    return `${Math.round(tokens / 1000)}k`
  }
  return String(tokens)
}

export function useWizardLlm() {
  const { t } = useI18n({ useScope: 'global' })
  const { getResult, postResult } = useApiFetch()
  const { config, importedConfig } = useWizardState()

  const builtInProviders = computed<AgentCatalogProvider[]>(() =>
    (catalog.value?.providers ?? []).filter(
      p => !p.is_custom && !WIZARD_EXCLUDED_PROVIDERS.has(p.id) && p.models.length > 0,
    ),
  )

  const selectedBuiltInProvider = computed<AgentCatalogProvider | null>(() =>
    builtInProviders.value.find(p => p.id === builtinProviderId.value) ?? null,
  )

  const requiresBuiltInBaseUrl = computed(() =>
    builtinProviderId.value === 'azure-openai-responses',
  )

  const hasImportedAgentConfig = computed(() =>
    Boolean(importedConfig.value) && hasConfiguredAgentConfig(config.agent_config),
  )

  const importedProvidersCount = computed(() =>
    countConfiguredAgentProviders(config.agent_config),
  )

  const importedDefaultModelLabel = computed(() => {
    const ac = config.agent_config
    if (!ac?.default_model) return ''
    const customEp = (ac.custom_endpoints || []).find(ep => ep.id === ac.default_provider)
    const provLabel = customEp?.name?.trim() || ac.default_provider || ''
    return provLabel ? `${provLabel} / ${ac.default_model}` : ac.default_model
  })

  const isBuiltInComplete = computed(() => {
    if (!builtinProviderId.value || !builtinApiKey.value.trim() || !builtinModelId.value.trim()) {
      return false
    }
    if (requiresBuiltInBaseUrl.value && !builtinBaseUrl.value.trim()) {
      return false
    }
    return true
  })

  const isCustomComplete = computed(() =>
    Boolean(customBaseUrl.value.trim() && customModelId.value.trim()),
  )

  const canProceed = computed(() => {
    if (llmMode.value === 'builtin') return isBuiltInComplete.value
    if (llmMode.value === 'custom') return isCustomComplete.value
    return true
  })

  const willConfigureOnNext = computed(() =>
    llmMode.value === 'builtin' || llmMode.value === 'custom' || hasImportedAgentConfig.value,
  )

  function clearFeedback() {
    testResult.value = null
    fetchModelsError.value = ''
  }

  function selectMode(mode: 'builtin' | 'custom') {
    clearFeedback()
    if (llmMode.value === mode) {
      llmMode.value = ''
      return
    }
    llmMode.value = mode
    if (mode === 'builtin' && !builtinProviderId.value && builtInProviders.value.length > 0) {
      onBuiltInProviderChange(builtInProviders.value[0]!.id)
    }
  }

  function onBuiltInProviderChange(providerId: string) {
    clearFeedback()
    builtinProviderId.value = providerId
    const prov = builtInProviders.value.find(p => p.id === providerId) ?? null
    builtinBaseUrl.value = (prov?.base_url ?? '').trim()
    builtinModelId.value = prov?.models[0]?.id ?? ''
  }

  async function loadCatalog() {
    if (catalog.value || catalogLoading.value) return
    catalogLoading.value = true
    catalogError.value = ''
    try {
      const res = await getResult<AgentModelCatalog>('/api/agent/models', { silent: true })
      if (res.ok && res.data) {
        catalog.value = res.data
        if (llmMode.value === 'builtin' && !builtinProviderId.value && builtInProviders.value.length > 0) {
          onBuiltInProviderChange(builtInProviders.value[0]!.id)
        }
      } else {
        catalogError.value = t('wizard.step6.catalog_failed', {
          error: apiErrorText(res.errorData, res.error || `HTTP ${res.status}`),
        })
      }
    } finally {
      catalogLoading.value = false
    }
  }

  function buildCustomEndpointDraft(): AgentCustomEndpoint {
    const id = customEndpointId.value || generateCustomId()
    customEndpointId.value = id
    const modelId = customModelId.value.trim()
    const baseModels = customFetchedModels.value.map(m => cloneCustomModel(m, { trim: true }))
    if (modelId && !baseModels.some(m => m.id === modelId)) {
      baseModels.unshift({
        id: modelId,
        name: modelId,
        enabled: true,
        tool_call: true,
        vision: false,
        reasoning: false,
      })
    }
    return {
      id,
      name: customName.value.trim() || t('wizard.step6.custom_title'),
      api: customApi.value,
      base_url: customBaseUrl.value.trim(),
      api_key: customApiKey.value.trim(),
      models: baseModels,
    }
  }

  async function fetchCustomModels() {
    if (fetchingModels.value) return
    fetchModelsError.value = ''
    fetchModelsCount.value = 0
    const baseUrl = customBaseUrl.value.trim()
    if (!baseUrl) {
      fetchModelsError.value = t('agent.config.custom.base_url_required')
      return
    }
    if (!/^https?:\/\/[^/\s]+/i.test(baseUrl)) {
      fetchModelsError.value = t('agent.config.custom.invalid_base_url')
      return
    }
    const seq = ++fetchReqSeq
    fetchingModels.value = true
    try {
      const body: Record<string, unknown> = {
        base_url: baseUrl,
        api: customApi.value,
      }
      if (customApiKey.value.trim()) {
        body.api_key = customApiKey.value.trim()
      }
      const res = await postResult<AgentCustomModelsResponse, AgentCustomModelsResponse>(
        '/api/agent/custom-models/fetch',
        body,
        { silent: true },
      )
      if (seq !== fetchReqSeq) return
      if (res.ok && res.data?.ok) {
        const seen = new Set<string>()
        const normalized: AgentCustomModel[] = []
        for (const raw of res.data.models ?? []) {
          const id = (raw?.id || '').trim()
          if (!id || seen.has(id)) continue
          seen.add(id)
          normalized.push(cloneCustomModel({ ...raw, id, enabled: true }))
        }
        if (!normalized.length) {
          fetchModelsError.value = t('agent.config.custom.fetch_empty')
          return
        }
        customFetchedModels.value = normalized
        fetchModelsCount.value = normalized.length
        if (!customModelId.value.trim() || !normalized.some(m => m.id === customModelId.value.trim())) {
          customModelId.value = normalized[0]!.id
        }
        return
      }
      const errMsg = apiErrorText(res.errorData ?? res.data, res.error || httpStatusFallback(res.status))
      fetchModelsError.value = t('agent.config.custom.fetch_failed', { error: errMsg })
    } finally {
      if (seq === fetchReqSeq) fetchingModels.value = false
    }
  }

  async function testConnection() {
    if (testing.value) return
    testResult.value = null
    const body: Record<string, unknown> = {}

    if (llmMode.value === 'builtin') {
      if (!isBuiltInComplete.value) return
      const defaultUrl = (selectedBuiltInProvider.value?.base_url ?? '').trim()
      const enteredUrl = builtinBaseUrl.value.trim()
      body.provider = builtinProviderId.value
      body.model = builtinModelId.value.trim()
      body.api_key = builtinApiKey.value.trim()
      body.base_url = enteredUrl && enteredUrl !== defaultUrl ? enteredUrl : ''
    } else if (llmMode.value === 'custom') {
      if (!isCustomComplete.value) return
      const ep = buildCustomEndpointDraft()
      body.provider = ep.id
      body.model = customModelId.value.trim()
      body.api = ep.api
      body.base_url = ep.base_url
      if (ep.api_key) body.api_key = ep.api_key
      body.custom_endpoint = ep
    } else {
      return
    }

    const seq = ++testReqSeq
    testing.value = true
    try {
      const res = await postResult<AgentTestResponse, AgentTestResponse>('/api/agent/test', body, { silent: true })
      if (seq !== testReqSeq) return
      if (res.ok && res.data?.ok) {
        testResult.value = {
          ok: true,
          message: t('wizard.step6.test_ok', { ms: res.data.latency_ms ?? 0 }),
        }
      } else {
        const errMsg = apiErrorText(res.errorData ?? res.data, res.error || httpStatusFallback(res.status))
        testResult.value = {
          ok: false,
          message: t('wizard.step6.test_failed', { error: errMsg }),
        }
      }
    } finally {
      if (seq === testReqSeq) testing.value = false
    }
  }

  function commitToWizardConfig() {
    if (llmMode.value === 'builtin' && isBuiltInComplete.value) {
      const next = createDefaultAgentConfig()
      const defaultUrl = (selectedBuiltInProvider.value?.base_url ?? '').trim()
      const enteredUrl = builtinBaseUrl.value.trim()
      next.providers[builtinProviderId.value] = {
        api_key: builtinApiKey.value.trim(),
        base_url: enteredUrl && enteredUrl !== defaultUrl ? enteredUrl : '',
        disabled_models: [],
      }
      next.default_provider = builtinProviderId.value
      next.default_model = builtinModelId.value.trim()
      config.agent_config = next
      return
    }

    if (llmMode.value === 'custom' && isCustomComplete.value) {
      const next = createDefaultAgentConfig()
      const ep = buildCustomEndpointDraft()
      next.custom_endpoints = [ep]
      next.default_provider = ep.id
      next.default_model = customModelId.value.trim()
      config.agent_config = next
      return
    }

    // 未选卡片：若来自导入配置则保留原样，否则清空为跳过状态
    if (!hasImportedAgentConfig.value) {
      config.agent_config = createDefaultAgentConfig()
    }
  }

  return {
    llmMode,
    catalogLoading,
    catalogError,
    builtInProviders,
    selectedBuiltInProvider,
    requiresBuiltInBaseUrl,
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
  }
}
