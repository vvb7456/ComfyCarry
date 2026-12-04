<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import SectionHeader from '@/components/ui/SectionHeader.vue'
import CollapsibleGroup from '@/components/ui/CollapsibleGroup.vue'
import ListRow from '@/components/ui/ListRow.vue'
import StatusDot from '@/components/ui/StatusDot.vue'
import LoadingCenter from '@/components/ui/LoadingCenter.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'
import AlertBanner from '@/components/ui/AlertBanner.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import MsIcon from '@/components/ui/MsIcon.vue'
import AgentProviderModal, {
  type AgentProviderModalResult,
  type AgentProviderModalTarget,
} from './AgentProviderModal.vue'
import { useApiFetch } from '@/composables/useApiFetch'
import { useToast } from '@/composables/useToast'
import { useConfirm } from '@/composables/useConfirm'
import { useAgentStore } from '@/stores/agent'
import { apiErrorText } from '@/utils/apiError'
import { cloneCustomModel, normalizeAgentConfig } from '@/utils/agentConfig'
import {
  createDefaultAgentConfig,
  hasProviderCredential,
  normalizeAgentMode,
  type AgentCatalogModel,
  type AgentConfig,
  type AgentCustomEndpoint,
  type AgentModelCatalog,
  type AgentProviderCredential,
  type AgentTestResponse,
} from '@/types/agent'

defineOptions({ name: 'AgentModelsSection' })

const props = withDefaults(defineProps<{
  mode?: 'service' | 'wizard'
  modelValue?: AgentConfig
}>(), {
  mode: 'service',
})

const emit = defineEmits<{
  'update:modelValue': [value: AgentConfig]
  changed: [value: AgentConfig]
}>()

const { t } = useI18n({ useScope: 'global' })
const { getResult, postResult } = useApiFetch()
const { toast } = useToast()
const { confirm } = useConfirm()
const agentStore = props.mode === 'service' ? useAgentStore() : null

const wizardLoading = ref(false)
const loadError = ref('')
const wizardCatalog = ref<AgentModelCatalog | null>(null)
const wizardCatalogLoading = ref(false)
const wizardCatalogError = ref('')

const loading = computed(() =>
  agentStore ? (agentStore.configLoading && !agentStore.configLoaded) : wizardLoading.value,
)
const catalog = computed<AgentModelCatalog | null>(() =>
  agentStore ? agentStore.catalog : wizardCatalog.value,
)
const catalogLoading = computed(() =>
  agentStore ? agentStore.catalogLoading : wizardCatalogLoading.value,
)
const catalogError = computed(() =>
  agentStore ? agentStore.catalogError : wizardCatalogError.value,
)

const expandedIds = ref<Set<string>>(new Set())

const saving = ref(false)
const testing = ref(false)
const testingProviderId = ref('')
const testResult = ref<{ ok: boolean; message: string } | null>(null)
const groupTestResults = reactive<Record<string, { ok: boolean; short: string; message: string } | undefined>>({})

const modalOpen = ref(false)
const modalMode = ref<'add' | 'edit'>('add')
const modalEditTarget = ref<AgentProviderModalTarget | null>(null)

const draft = reactive<AgentConfig>(createDefaultAgentConfig())

// ── 提供商与模型列表视图模型 ────────────────────────────────
export interface ProviderModelRow {
  id: string
  name: string
  enabled: boolean
  contextWindow?: number
  vision?: boolean
  reasoning?: boolean
}

export interface ProviderGroup {
  kind: 'builtin' | 'custom'
  id: string
  name: string
  hasApiKey: boolean
  baseUrl: string
  models: ProviderModelRow[]
  enabledCount: number
  totalCount: number
}

const catalogProviderMap = computed(() => {
  const map = new Map<string, { name: string; models: AgentCatalogModel[] }>()
  for (const p of catalog.value?.providers ?? []) {
    if (p.is_custom) continue
    map.set(p.id, {
      name: p.name,
      models: p.models,
    })
  }
  return map
})

const providerGroups = computed<ProviderGroup[]>(() => {
  const groups: ProviderGroup[] = []

  for (const [pid, cred] of Object.entries(draft.providers)) {
    if (!hasProviderCredential(cred)) continue
    const catInfo = catalogProviderMap.value.get(pid)
    const hasKey = Boolean((cred.api_key ?? '').trim() || cred.api_key_set)
    const disabledSet = new Set((cred.disabled_models ?? []).map(s => s.trim()).filter(Boolean))

    const models: ProviderModelRow[] = (catInfo?.models ?? []).map(m => ({
      id: m.id,
      name: m.name || m.id,
      enabled: !disabledSet.has(m.id),
      contextWindow: m.context_window,
      vision: m.vision,
      reasoning: m.reasoning,
    }))

    groups.push({
      kind: 'builtin',
      id: pid,
      name: catInfo?.name || pid,
      hasApiKey: hasKey,
      baseUrl: (cred.base_url ?? '').trim(),
      models,
      enabledCount: models.filter(m => m.enabled).length,
      totalCount: models.length,
    })
  }

  for (const ep of draft.custom_endpoints) {
    const id = ep.id.trim()
    if (!id && !ep.name.trim() && !ep.base_url.trim()) continue
    const hasKey = Boolean((ep.api_key ?? '').trim() || ep.api_key_set)
    const models: ProviderModelRow[] = (ep.models ?? [])
      .filter(m => m.id.trim())
      .map(m => ({
        id: m.id.trim(),
        name: (m.name || '').trim() || m.id.trim(),
        enabled: m.enabled !== false,
        contextWindow: m.context_window,
        vision: m.vision,
        reasoning: m.reasoning,
      }))
    groups.push({
      kind: 'custom',
      id,
      name: ep.name.trim() || id,
      hasApiKey: hasKey,
      baseUrl: ep.base_url.trim(),
      models,
      enabledCount: models.filter(m => m.enabled).length,
      totalCount: models.length,
    })
  }

  return groups
})

function collectEnabledModels(): Array<{ providerId: string; modelId: string }> {
  const list: Array<{ providerId: string; modelId: string }> = []
  for (const g of providerGroups.value) {
    for (const m of g.models) {
      if (m.enabled) list.push({ providerId: g.id, modelId: m.id })
    }
  }
  return list
}

const effectiveDefault = computed<{ providerId: string; modelId: string }>(() => {
  const enabled = collectEnabledModels()
  if (enabled.length === 0) return { providerId: '', modelId: '' }
  if (
    draft.default_provider
    && draft.default_model
    && enabled.some(item => item.providerId === draft.default_provider && item.modelId === draft.default_model)
  ) {
    return { providerId: draft.default_provider, modelId: draft.default_model }
  }
  return enabled[0]!
})

function ensureDefaultModel() {
  // 目录尚未加载时无法校验内置提供商下的模型列表，保留已有内置默认避免被清空或改写
  if (!catalog.value && draft.default_provider && draft.default_model && draft.providers[draft.default_provider]) {
    return
  }
  const enabled = collectEnabledModels()
  if (enabled.length === 0) {
    draft.default_provider = ''
    draft.default_model = ''
    return
  }
  const stillValid = enabled.some(
    item => item.providerId === draft.default_provider && item.modelId === draft.default_model,
  )
  if (!stillValid) {
    draft.default_provider = enabled[0]!.providerId
    draft.default_model = enabled[0]!.modelId
  }
}

function isDefaultModel(providerId: string, modelId: string): boolean {
  return effectiveDefault.value.providerId === providerId && effectiveDefault.value.modelId === modelId
}

function isExpanded(groupId: string): boolean {
  return expandedIds.value.has(groupId)
}

function setExpanded(groupId: string, open: boolean) {
  const next = new Set(expandedIds.value)
  if (open) next.add(groupId)
  else next.delete(groupId)
  expandedIds.value = next
}

function expandGroup(groupId: string) {
  setExpanded(groupId, true)
}

function formatContextWindow(tokens?: number): string {
  if (!tokens || !Number.isFinite(tokens) || tokens <= 0) return ''
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  }
  if (tokens >= 1000) {
    return `${Math.round(tokens / 1000)}k`
  }
  return String(Math.round(tokens))
}

function extractHost(url: string): string {
  if (!url) return ''
  try {
    return new URL(url).host
  } catch {
    return url.replace(/^https?:\/\//i, '').split('/')[0] || ''
  }
}

function modelFacts(m: ProviderModelRow): string[] {
  const facts: string[] = []
  if (m.name !== m.id) facts.push(m.id)
  const cw = formatContextWindow(m.contextWindow)
  if (cw) facts.push(cw)
  if (m.vision) facts.push(t('agent.config.cap_vision'))
  if (m.reasoning) facts.push(t('agent.config.cap_reasoning'))
  return facts
}

function applyDraft(src?: Partial<AgentConfig> | null) {
  const next = normalizeAgentConfig(src)
  draft.providers = next.providers
  draft.custom_endpoints = next.custom_endpoints
  draft.default_provider = next.default_provider
  draft.default_model = next.default_model
  draft.default_thinking = next.default_thinking
  draft.default_mode = next.default_mode
  draft.bash_confirm = next.bash_confirm
  draft.queue_mode = next.queue_mode
  draft.auto_compaction = next.auto_compaction
  draft.ui = { ...next.ui }
  draft.prompts = next.prompts
  draft.tools = next.tools
  ensureDefaultModel()
}

if (props.mode === 'wizard' && props.modelValue) {
  applyDraft(props.modelValue)
} else if (agentStore?.configLoaded) {
  applyDraft(agentStore.config)
}

watch(
  () => props.modelValue,
  (val) => {
    if (props.mode === 'wizard' && val) {
      applyDraft(val)
    }
  },
)

if (agentStore) {
  watch(
    () => agentStore.config,
    (val) => {
      if (!saving.value) {
        applyDraft(val)
        if (expandedIds.value.size === 0 && providerGroups.value.length === 1) {
          expandGroup(providerGroups.value[0]!.id)
        }
      }
    },
    { deep: true },
  )
}

watch(
  () => catalog.value,
  () => {
    ensureDefaultModel()
  },
)

// ── 提交载荷构建 & 向导同步 ─────────────────────────────────
function buildSubmitPayload(): AgentConfig {
  const providers: Record<string, AgentProviderCredential> = {}
  for (const [pid, cred] of Object.entries(draft.providers)) {
    const hasApiKeyInput = typeof cred.api_key === 'string'
    const keyTrimmed = (cred.api_key ?? '').trim()
    const baseUrlTrimmed = (cred.base_url ?? '').trim()
    const disabledModels = Array.from(new Set((cred.disabled_models ?? []).map(s => s.trim()).filter(Boolean)))
    const hasSaInput = typeof cred.service_account_json === 'string'
    const extraEntries = cred.extra && typeof cred.extra === 'object' ? { ...cred.extra } : undefined
    const hasExtra = Boolean(extraEntries && Object.keys(extraEntries).length > 0)
    const hasExtraSecrets = Boolean(
      cred.extra_secret_set && Object.values(cred.extra_secret_set).some(Boolean),
    )

    const entry: AgentProviderCredential = {}
    if (keyTrimmed) {
      entry.api_key = keyTrimmed
    } else if (hasApiKeyInput && !cred.api_key_set) {
      // 切换鉴权模式（如 Vertex 切到服务账号或 Bedrock 切到 IAM）时显式清空旧 API Key
      entry.api_key = ''
    }
    if (hasSaInput) {
      entry.service_account_json = cred.service_account_json
    }
    if (hasExtra && extraEntries) {
      entry.extra = extraEntries
    }

    const shouldInclude = Boolean(
      keyTrimmed
      || cred.api_key_set
      || baseUrlTrimmed
      || hasSaInput
      || cred.service_account_set
      || hasExtra
      || hasExtraSecrets,
    )
    if (!shouldInclude) continue
    entry.base_url = baseUrlTrimmed
    entry.disabled_models = disabledModels
    if (props.mode === 'wizard') {
      if (cred.api_key_set && !keyTrimmed) {
        entry.api_key_set = true
        entry.api_key_masked = cred.api_key_masked
      }
      if (cred.service_account_set && !hasSaInput) {
        entry.service_account_set = true
        entry.service_account_project = cred.service_account_project
      }
      if (hasExtraSecrets && cred.extra_secret_set) {
        entry.extra_secret_set = { ...cred.extra_secret_set }
      }
    }
    providers[pid] = entry
  }

  const custom_endpoints: AgentCustomEndpoint[] = draft.custom_endpoints
    .filter(ep => ep.id.trim() || ep.name.trim() || ep.base_url.trim())
    .map(ep => {
      const id = ep.id.trim() || `custom-${Date.now().toString(36)}`
      const keyTrimmed = (ep.api_key ?? '').trim()
      const cleaned: AgentCustomEndpoint = {
        id,
        name: ep.name.trim() || id,
        api: ep.api || 'openai-completions',
        base_url: ep.base_url.trim(),
        models: ep.models
          .filter(m => m.id.trim())
          .map(m => cloneCustomModel(m, { trim: true })),
      }
      if (keyTrimmed) {
        cleaned.api_key = keyTrimmed
      } else if (props.mode === 'wizard' && ep.api_key_set) {
        cleaned.api_key_set = true
        cleaned.api_key_masked = ep.api_key_masked
      }
      return cleaned
    })

  return {
    providers,
    custom_endpoints,
    default_provider: draft.default_provider,
    default_model: draft.default_model,
    default_thinking: draft.default_thinking || 'auto',
    default_mode: normalizeAgentMode(draft.default_mode),
    bash_confirm: draft.bash_confirm,
    queue_mode: draft.queue_mode,
    auto_compaction: draft.auto_compaction,
    ui: { ...draft.ui },
    prompts: {
      native: draft.prompts?.native ?? '',
      bash: draft.prompts?.bash ?? '',
    },
    tools: {
      native: { ...(draft.tools?.native ?? {}) },
      bash: { ...(draft.tools?.bash ?? {}) },
    },
  }
}

function syncWizardModel() {
  if (props.mode === 'wizard') {
    emit('update:modelValue', buildSubmitPayload())
  }
}

async function persistConfig(opts?: { silentSuccess?: boolean; rollbackSnapshot?: AgentConfig }): Promise<boolean> {
  ensureDefaultModel()
  if (props.mode === 'wizard' || !agentStore) {
    syncWizardModel()
    return true
  }
  saving.value = true
  try {
    const fullPayload = buildSubmitPayload()
    const res = await agentStore.saveConfig({
      providers: fullPayload.providers,
      custom_endpoints: fullPayload.custom_endpoints,
      default_provider: fullPayload.default_provider,
      default_model: fullPayload.default_model,
      default_thinking: fullPayload.default_thinking,
      default_mode: fullPayload.default_mode,
    })
    if (!res.ok) {
      if (opts?.rollbackSnapshot) applyDraft(opts.rollbackSnapshot)
      toast(t('agent.config.save_failed', { error: res.error || '' }), 'error')
      return false
    }
    applyDraft(agentStore.config)
    await loadCatalog(false)
    if (!opts?.silentSuccess) {
      toast(t('agent.config.saved'), 'success')
    }
    emit('changed', normalizeAgentConfig(draft))
    return true
  } finally {
    saving.value = false
  }
}

// ── 交互操作（服务模式下全部即时落盘生效） ──────────────────
function openAddModal() {
  modalMode.value = 'add'
  modalEditTarget.value = null
  modalOpen.value = true
}

function openEditModal(group: ProviderGroup) {
  modalMode.value = 'edit'
  if (group.kind === 'builtin') {
    const cred = draft.providers[group.id] ?? { base_url: '', disabled_models: [] }
    modalEditTarget.value = {
      kind: 'builtin',
      providerId: group.id,
      credential: {
        ...cred,
        disabled_models: Array.isArray(cred.disabled_models) ? [...cred.disabled_models] : [],
        ...(cred.extra && typeof cred.extra === 'object' ? { extra: { ...cred.extra } } : {}),
        ...(cred.extra_secret_set && typeof cred.extra_secret_set === 'object'
          ? { extra_secret_set: { ...cred.extra_secret_set } }
          : {}),
      },
    }
  } else {
    const ep = draft.custom_endpoints.find(item => item.id === group.id)
    if (!ep) return
    modalEditTarget.value = {
      kind: 'custom',
      endpoint: {
        ...ep,
        models: ep.models.map(m => cloneCustomModel(m)),
      },
    }
  }
  modalOpen.value = true
}

async function applyModalResult(result: AgentProviderModalResult) {
  const snapshot = normalizeAgentConfig(draft)
  let targetId = ''
  if (result.kind === 'builtin') {
    targetId = result.providerId
    draft.providers[result.providerId] = {
      ...result.credential,
      disabled_models: [...(result.credential.disabled_models ?? [])],
      ...(result.credential.extra ? { extra: { ...result.credential.extra } } : {}),
      ...(result.credential.extra_secret_set
        ? { extra_secret_set: { ...result.credential.extra_secret_set } }
        : {}),
    }
    delete groupTestResults[result.providerId]
  } else {
    const ep = result.endpoint
    targetId = ep.id
    const idx = draft.custom_endpoints.findIndex(item => item.id === ep.id)
    if (idx >= 0) {
      draft.custom_endpoints.splice(idx, 1, ep)
    } else {
      draft.custom_endpoints.push(ep)
    }
    delete groupTestResults[ep.id]
  }
  // 添加/编辑确定后自动展开该提供商，方便直接拨动模型开关
  if (targetId) expandGroup(targetId)
  await persistConfig({ rollbackSnapshot: snapshot })
}

async function toggleModelEnabled(group: ProviderGroup, model: ProviderModelRow, enabled: boolean) {
  if (saving.value) return
  const snapshot = normalizeAgentConfig(draft)
  if (group.kind === 'builtin') {
    const cred = draft.providers[group.id]
    if (!cred) return
    const set = new Set((cred.disabled_models ?? []).map(s => s.trim()).filter(Boolean))
    if (enabled) set.delete(model.id)
    else set.add(model.id)
    cred.disabled_models = Array.from(set)
  } else {
    const ep = draft.custom_endpoints.find(item => item.id === group.id)
    if (!ep) return
    const target = ep.models.find(m => m.id.trim() === model.id)
    if (!target) return
    target.enabled = enabled
  }
  await persistConfig({ silentSuccess: true, rollbackSnapshot: snapshot })
}

async function setDefaultModel(providerId: string, modelId: string) {
  if (saving.value) return
  if (isDefaultModel(providerId, modelId) && draft.default_provider === providerId && draft.default_model === modelId) {
    return
  }
  const snapshot = normalizeAgentConfig(draft)
  draft.default_provider = providerId
  draft.default_model = modelId
  testResult.value = null
  await persistConfig({ silentSuccess: true, rollbackSnapshot: snapshot })
}

async function removeProvider(group: ProviderGroup) {
  const confirmed = await confirm({
    title: t('agent.config.delete_provider_confirm_title'),
    message: t('agent.config.delete_provider_confirm_msg', { name: group.name }),
    confirmText: t('agent.config.delete_btn'),
    variant: 'danger',
  })
  if (!confirmed) return

  const snapshot = normalizeAgentConfig(draft)
  if (group.kind === 'builtin') {
    delete draft.providers[group.id]
  } else {
    draft.custom_endpoints = draft.custom_endpoints.filter(ep => ep.id !== group.id)
  }
  delete groupTestResults[group.id]
  const nextExpanded = new Set(expandedIds.value)
  nextExpanded.delete(group.id)
  expandedIds.value = nextExpanded
  await persistConfig({ rollbackSnapshot: snapshot })
}

// ── 目录 / 配置 / 测试连接 ─────────────────────────────────
async function loadCatalog(refresh = false): Promise<AgentModelCatalog | null> {
  if (agentStore) {
    const data = await agentStore.loadCatalog({ refresh })
    if (!data) return null
    ensureDefaultModel()
    if (refresh) toast(t('agent.config.refresh_catalog_done'), 'success')
    return data
  }
  wizardCatalogLoading.value = true
  wizardCatalogError.value = ''
  try {
    const url = refresh ? '/api/agent/models?refresh=1' : '/api/agent/models'
    const res = await getResult<AgentModelCatalog>(url, { silent: true })
    if (!res.ok || !res.data) {
      wizardCatalogError.value = res.error || `HTTP ${res.status}`
      return null
    }
    wizardCatalog.value = res.data
    ensureDefaultModel()
    if (refresh) toast(t('agent.config.refresh_catalog_done'), 'success')
    return res.data
  } finally {
    wizardCatalogLoading.value = false
  }
}

async function loadConfig(): Promise<AgentConfig | null> {
  if (props.mode === 'wizard' || !agentStore) return draft
  loadError.value = ''
  const data = await agentStore.loadConfig()
  if (!data) {
    loadError.value = t('agent.config.load_failed')
    return null
  }
  applyDraft(data)
  if (expandedIds.value.size === 0 && providerGroups.value.length === 1) {
    expandGroup(providerGroups.value[0]!.id)
  }
  return draft
}

async function loadAll() {
  if (agentStore) {
    const tasks: Promise<unknown>[] = []
    if (agentStore.configLoaded) {
      applyDraft(agentStore.config)
    } else if (!agentStore.configLoading) {
      tasks.push(loadConfig())
    }
    if (!agentStore.catalog && !agentStore.catalogLoading) {
      tasks.push(loadCatalog(false))
    }
    if (tasks.length) {
      await Promise.all(tasks)
    }
  } else {
    await loadCatalog(false)
  }
  if (expandedIds.value.size === 0 && providerGroups.value.length === 1) {
    expandGroup(providerGroups.value[0]!.id)
  }
}

async function testConnection(targetProvider?: string, targetModel?: string): Promise<boolean> {
  const provider = targetProvider ?? effectiveDefault.value.providerId
  let model = targetModel ?? (targetProvider ? '' : effectiveDefault.value.modelId)

  if (provider && !model) {
    if (effectiveDefault.value.providerId === provider && effectiveDefault.value.modelId) {
      model = effectiveDefault.value.modelId
    } else {
      const group = providerGroups.value.find(g => g.id === provider)
      model = group?.models.find(m => m.enabled)?.id
        ?? group?.models[0]?.id
        ?? catalog.value?.providers.find(p => p.id === provider)?.models[0]?.id
        ?? ''
    }
  }

  if (!provider || !model) {
    const msg = t('agent.config.test_need_model')
    testResult.value = { ok: false, message: msg }
    if (provider) groupTestResults[provider] = { ok: false, short: t('agent.config.test_failed_short'), message: msg }
    toast(msg, 'warning')
    return false
  }

  testing.value = true
  testingProviderId.value = provider
  testResult.value = null
  delete groupTestResults[provider]
  try {
    const customEp = draft.custom_endpoints.find(ep => ep.id === provider)
    const body: Record<string, unknown> = { provider, model }
    if (customEp) {
      const cleanedKey = (customEp.api_key ?? '').trim()
      body.api = customEp.api
      body.base_url = customEp.base_url.trim()
      if (cleanedKey) body.api_key = cleanedKey
      body.custom_endpoint = {
        ...customEp,
        ...(cleanedKey ? { api_key: cleanedKey } : {}),
      }
    } else {
      const cred = draft.providers[provider]
      const cleanedKey = (cred?.api_key ?? '').trim()
      if (cleanedKey) body.api_key = cleanedKey
      body.base_url = (cred?.base_url ?? '').trim()
      if (typeof cred?.service_account_json === 'string' && cred.service_account_json.trim()) {
        body.service_account_json = cred.service_account_json.trim()
      }
      if (cred?.extra && Object.keys(cred.extra).length > 0) {
        body.extra = { ...cred.extra }
      }
    }

    const res = await postResult<AgentTestResponse, AgentTestResponse>('/api/agent/test', body, { silent: true })
    if (res.ok && res.data?.ok) {
      const ms = res.data.latency_ms ?? 0
      const reply = res.data.reply ? ` — ${res.data.reply}` : ''
      const message = `${t('agent.config.test_success', { ms })}${reply}`
      testResult.value = { ok: true, message }
      groupTestResults[provider] = { ok: true, short: `${ms}ms`, message }
      toast(t('agent.config.test_success', { ms }), 'success')
      return true
    }
    const errMsg = apiErrorText(res.errorData ?? res.data, res.error || `HTTP ${res.status}`)
    const message = t('agent.config.test_failed', { error: errMsg })
    testResult.value = { ok: false, message }
    groupTestResults[provider] = { ok: false, short: t('agent.config.test_failed_short'), message }
    toast(message, 'error')
    return false
  } finally {
    testing.value = false
    testingProviderId.value = ''
  }
}

onMounted(() => {
  void loadAll()
})

defineExpose({
  draft,
  catalog,
  testing,
  testResult,
  saving,
  providerGroups,
  effectiveDefault,
  openAddModal,
  loadAll,
  loadCatalog,
  loadConfig,
  testConnection,
  persistConfig,
  buildSubmitPayload,
  applyModalResult,
  toggleModelEnabled,
  setDefaultModel,
  removeProvider,
  ensureDefaultModel,
})
</script>

<template>
  <div class="agent-models">
    <SectionHeader icon="psychology" :flush="mode === 'wizard'">
      {{ t('agent.service.models.title') }}
      <span v-if="providerGroups.length" class="agent-models__count">{{ providerGroups.length }}</span>
      <template #actions>
        <BaseButton
          size="sm"
          variant="ghost"
          icon-only
          :loading="catalogLoading"
          :aria-label="t('agent.config.refresh_catalog')"
          @click="loadCatalog(true)"
        >
          <MsIcon name="refresh" />
        </BaseButton>
        <BaseButton size="sm" @click="openAddModal">
          <MsIcon name="add" /> {{ t('agent.config.add_provider') }}
        </BaseButton>
      </template>
    </SectionHeader>

    <AlertBanner v-if="loadError" tone="danger" dense class="agent-models__alert">
      {{ loadError }}
    </AlertBanner>
    <AlertBanner v-if="catalogError" tone="warning" dense class="agent-models__alert">
      {{ catalogError }}
    </AlertBanner>

    <LoadingCenter v-if="loading && !providerGroups.length" class="agent-models__loading" />

    <EmptyState
      v-else-if="!providerGroups.length"
      density="compact"
      icon="psychology"
      :message="t('agent.config.empty_providers')"
    />

    <div v-else class="agent-models__groups">
      <div
        v-for="group in providerGroups"
        :key="`${group.kind}:${group.id}`"
        class="agent-models__group"
      >
        <CollapsibleGroup
          :expanded="isExpanded(group.id)"
          @update:expanded="setExpanded(group.id, $event)"
        >
          <template #header>
            <span class="collapsible-group__title agent-models__group-name">{{ group.name }}</span>
            <span class="agent-models__group-count">
              {{ group.enabledCount }} / {{ group.totalCount }}
            </span>
            <span
              v-if="group.kind === 'custom' && group.baseUrl"
              class="agent-models__group-host"
              :title="group.baseUrl"
            >
              {{ extractHost(group.baseUrl) }}
            </span>
            <span
              v-if="groupTestResults[group.id]"
              class="agent-models__test-status"
              :title="groupTestResults[group.id]!.message"
            >
              <StatusDot :status="groupTestResults[group.id]!.ok ? 'running' : 'error'" size="sm" />
              <span>{{ groupTestResults[group.id]!.short }}</span>
            </span>
          </template>

          <template #title-right>
            <BaseButton
              size="sm"
              variant="ghost"
              icon-only
              :aria-label="t('agent.config.edit_btn')"
              @click="openEditModal(group)"
            >
              <MsIcon name="edit" />
            </BaseButton>
            <BaseButton
              size="sm"
              variant="ghost"
              icon-only
              :loading="testingProviderId === group.id"
              :disabled="testing"
              :aria-label="t('agent.config.test_btn')"
              @click="testConnection(group.id)"
            >
              <MsIcon name="bolt" />
            </BaseButton>
            <BaseButton
              size="sm"
              variant="ghost"
              icon-only
              class="agent-models__delete-btn"
              :aria-label="t('agent.config.delete_btn')"
              @click="removeProvider(group)"
            >
              <MsIcon name="delete" />
            </BaseButton>
          </template>

          <div class="agent-models__body">
            <EmptyState
              v-if="!group.models.length"
              density="compact"
              :message="t('agent.config.empty_models')"
            />

            <ul v-else class="list-plain">
              <ListRow
                v-for="m in group.models"
                :key="m.id"
                :title="m.name"
                :title-tooltip="m.name !== m.id ? `${m.name} (${m.id})` : m.id"
                :badges="isDefaultModel(group.id, m.id) ? [{ text: t('agent.config.default_badge'), tone: 'positive' }] : []"
                :facts="modelFacts(m)"
                :disabled="!m.enabled"
              >
                <template #actions>
                  <BaseButton
                    v-if="m.enabled && !isDefaultModel(group.id, m.id)"
                    size="sm"
                    variant="ghost"
                    class="agent-models__set-default"
                    :disabled="saving"
                    @click="setDefaultModel(group.id, m.id)"
                  >
                    {{ t('agent.config.set_default_short') }}
                  </BaseButton>
                  <ToggleSwitch
                    size="sm"
                    :model-value="m.enabled"
                    :disabled="saving"
                    :label="m.name"
                    @update:model-value="toggleModelEnabled(group, m, $event)"
                  />
                </template>
              </ListRow>
            </ul>
          </div>
        </CollapsibleGroup>
      </div>
    </div>

    <AgentProviderModal
      v-model="modalOpen"
      :mode="modalMode"
      :catalog="catalog"
      :catalog-loading="catalogLoading"
      :existing-providers="draft.providers"
      :edit-target="modalEditTarget"
      @confirm="applyModalResult"
    />
  </div>
</template>

<style scoped>
.agent-models {
  display: flex;
  flex-direction: column;
}

.agent-models__count {
  margin-left: 2px;
  font-size: var(--text-sm);
  font-weight: 400;
  color: var(--t3);
  font-family: var(--font-tabular);
}

.agent-models__alert {
  margin-bottom: var(--sp-3);
}

.agent-models__loading {
  padding: var(--sp-6) 0;
}

.agent-models__groups {
  display: flex;
  flex-direction: column;
}

.agent-models__group {
  padding: var(--sp-1) 0;
}

.agent-models__group + .agent-models__group {
  border-top: 1px solid color-mix(in srgb, var(--bd) 55%, transparent);
  margin-top: var(--sp-1);
  padding-top: var(--sp-2);
}

.agent-models__group-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agent-models__group-count {
  flex-shrink: 0;
  font-size: var(--text-xs);
  font-weight: 400;
  color: var(--t3);
  font-family: var(--font-tabular);
}

.agent-models__group-host {
  flex-shrink: 0;
  font-size: var(--text-xs);
  font-weight: 400;
  color: var(--t3);
  font-family: var(--font-mono);
}

.agent-models__test-status {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-left: var(--sp-1);
  font-size: var(--text-xs);
  font-weight: 400;
  color: var(--t3);
  font-family: var(--font-tabular);
}

.agent-models__delete-btn:hover:not(:disabled) {
  color: var(--red);
  background: color-mix(in srgb, var(--red) 10%, transparent);
}

.agent-models__body {
  padding-left: var(--sp-5);
  padding-bottom: var(--sp-2);
}

.agent-models__set-default {
  color: var(--t3);
  font-size: var(--text-xs);
  transition: opacity .14s ease, background .14s ease, color .14s ease;
}

@media (hover: hover) {
  .agent-models__set-default {
    opacity: 0;
  }

  .agent-models__body :deep(.list-row:hover) .agent-models__set-default,
  .agent-models__set-default:focus-visible {
    opacity: 1;
  }
}

@media (max-width: 640px) {
  .agent-models__group-host {
    display: none;
  }

  .agent-models__body {
    padding-left: var(--sp-3);
  }
}
</style>
