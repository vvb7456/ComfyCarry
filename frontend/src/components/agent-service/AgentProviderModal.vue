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
import AlertBanner from '@/components/ui/AlertBanner.vue'
import Badge from '@/components/ui/Badge.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import LoadingCenter from '@/components/ui/LoadingCenter.vue'
import SecretInput from '@/components/ui/SecretInput.vue'
import FilterInput from '@/components/ui/FilterInput.vue'
import SegmentedControl, { type SegmentOption } from '@/components/ui/SegmentedControl.vue'
import MsIcon from '@/components/ui/MsIcon.vue'
import BaseInput from '@/components/form/BaseInput.vue'
import BaseTextarea from '@/components/form/BaseTextarea.vue'
import FormField from '@/components/form/FormField.vue'
import FieldLabel from '@/components/form/FieldLabel.vue'
import BaseSelect, { type SelectOption } from '@/components/form/BaseSelect.vue'
import { useApiFetch } from '@/composables/useApiFetch'
import { useToast } from '@/composables/useToast'
import { apiErrorText, httpStatusFallback } from '@/utils/apiError'
import { cloneCustomModel as cloneSharedCustomModel } from '@/utils/agentConfig'
import {
  hasProviderCredential,
  type AgentCatalogProvider,
  type AgentCustomApiType,
  type AgentCustomModel,
  type AgentCustomModelsRequest,
  type AgentCustomModelsResponse,
  type AgentModelCatalog,
  type AgentTestResponse,
} from '@/types/agent'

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
const { postResult } = useApiFetch()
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

// ── 内置提供商表单状态 ─────────────────────────────────────
type SpecialProviderKind =
  | 'default'
  | 'google-vertex'
  | 'amazon-bedrock'
  | 'azure'
  | 'cloudflare-workers-ai'
  | 'cloudflare-ai-gateway'

const selectedBuiltInId = ref('')
const builtInApiKey = ref('')
const builtInApiKeySet = ref(false)
const builtInApiKeyMasked = ref('')
const builtInBaseUrl = ref('')
const builtInDisabledModels = ref<string[]>([])

// ── 特殊提供商鉴权状态（仅对少数特殊提供商启用） ───────────
const vertexAuthMode = ref<'service_account' | 'api_key'>('service_account')
const vertexSaJson = ref('')
const vertexSaSet = ref(false)
const vertexSaProject = ref('')
const vertexProjectId = ref('')
const vertexLocation = ref('global')
const saFileInputRef = ref<HTMLInputElement | null>(null)

const bedrockAuthMode = ref<'api_key' | 'iam'>('api_key')
const bedrockRegion = ref('us-east-1')
const bedrockAccessKeyId = ref('')
const bedrockSecretKey = ref('')
const bedrockSecretKeySet = ref(false)
const bedrockSessionToken = ref('')
const bedrockSessionTokenSet = ref(false)

const cfAccountId = ref('')
const cfGatewayId = ref('')

const specialProviderKind = computed<SpecialProviderKind>(() => {
  const id = selectedBuiltInId.value
  if (
    id === 'google-vertex'
    || id === 'amazon-bedrock'
    || id === 'azure'
    || id === 'cloudflare-workers-ai'
    || id === 'cloudflare-ai-gateway'
  ) {
    return id
  }
  return 'default'
})

const vertexAuthOptions = computed<SegmentOption[]>(() => [
  { value: 'service_account', label: t('agent.config.auth.sa_json_tab') },
  { value: 'api_key', label: t('agent.config.auth.api_key_tab') },
])

const bedrockAuthOptions = computed<SegmentOption[]>(() => [
  { value: 'api_key', label: t('agent.config.auth.api_key_tab') },
  { value: 'iam', label: t('agent.config.auth.iam_tab') },
])

// ── 自定义提供商表单状态 ───────────────────────────────────
const customDraft = reactive<{
  id: string
  name: string
  api: AgentCustomApiType
  base_url: string
  api_key: string
  api_key_set: boolean
  api_key_masked: string
  models: AgentCustomModel[]
}>({
  id: '',
  name: '',
  api: 'openai-completions',
  base_url: '',
  api_key: '',
  api_key_set: false,
  api_key_masked: '',
  models: [],
})

// ── 自定义端点 v1/models 拉取状态 ──────────────────────────
const fetchingModels = ref(false)
const fetchModelsError = ref('')

function generateCustomId(): string {
  return `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

function makeEmptyCustomModel(): AgentCustomModel {
  return { id: '', name: '', enabled: true, tool_call: true, vision: false, reasoning: false }
}

function isBlankCustomModel(m: AgentCustomModel): boolean {
  return !m.id.trim() && !(m.name || '').trim()
}

function cloneCustomModel(m: AgentCustomModel): AgentCustomModel {
  return cloneSharedCustomModel(m, { trim: true })
}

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
  selectedBuiltInId.value = pid
  builtInApiKey.value = cred?.api_key ?? ''
  builtInApiKeySet.value = Boolean(cred?.api_key_set)
  builtInApiKeyMasked.value = cred?.api_key_masked ?? ''
  const savedUrl = (cred?.base_url ?? '').trim()
  builtInBaseUrl.value = savedUrl || (specialProviderKind.value === 'default' ? resolveDefaultBuiltInBaseUrl(pid) : '')
  builtInDisabledModels.value = Array.isArray(cred?.disabled_models) ? [...cred.disabled_models] : []

  const extra = cred?.extra ?? {}
  const secretSet = cred?.extra_secret_set ?? {}

  // google-vertex
  vertexSaJson.value = cred?.service_account_json ?? ''
  vertexSaSet.value = Boolean(cred?.service_account_set)
  vertexSaProject.value = cred?.service_account_project ?? ''
  vertexProjectId.value = extra.GOOGLE_CLOUD_PROJECT ?? cred?.service_account_project ?? ''
  vertexLocation.value = extra.GOOGLE_CLOUD_LOCATION || 'global'
  const hasVertexSa = Boolean(cred?.service_account_set || cred?.service_account_json?.trim())
  const hasApiKey = Boolean(cred?.api_key_set || cred?.api_key?.trim())
  if (extra.auth_mode === 'api_key' || (extra.auth_mode !== 'service_account' && !hasVertexSa && hasApiKey)) {
    vertexAuthMode.value = 'api_key'
  } else {
    vertexAuthMode.value = 'service_account'
  }

  // amazon-bedrock
  bedrockRegion.value = extra.AWS_REGION || 'us-east-1'
  bedrockAccessKeyId.value = extra.AWS_ACCESS_KEY_ID ?? ''
  bedrockSecretKey.value = extra.AWS_SECRET_ACCESS_KEY ?? ''
  bedrockSecretKeySet.value = Boolean(secretSet.AWS_SECRET_ACCESS_KEY)
  bedrockSessionToken.value = extra.AWS_SESSION_TOKEN ?? ''
  bedrockSessionTokenSet.value = Boolean(secretSet.AWS_SESSION_TOKEN)
  const hasBedrockIam = Boolean(
    extra.AWS_ACCESS_KEY_ID?.trim()
    || extra.AWS_SECRET_ACCESS_KEY?.trim()
    || secretSet.AWS_SECRET_ACCESS_KEY,
  )
  if (extra.auth_mode === 'iam' || (extra.auth_mode !== 'api_key' && !hasApiKey && hasBedrockIam)) {
    bedrockAuthMode.value = 'iam'
  } else {
    bedrockAuthMode.value = 'api_key'
  }

  // cloudflare
  cfAccountId.value = extra.CLOUDFLARE_ACCOUNT_ID ?? ''
  cfGatewayId.value = extra.CLOUDFLARE_GATEWAY_ID ?? ''

  resetFeedback()
}

function loadCustomState(ep?: AgentCustomEndpoint) {
  customDraft.id = ep?.id?.trim() || generateCustomId()
  customDraft.name = ep?.name ?? ''
  customDraft.api = ep?.api || 'openai-completions'
  customDraft.base_url = ep?.base_url ?? ''
  customDraft.api_key = ep?.api_key ?? ''
  customDraft.api_key_set = Boolean(ep?.api_key_set)
  customDraft.api_key_masked = ep?.api_key_masked ?? ''
  customDraft.models = Array.isArray(ep?.models) && ep.models.length > 0
    ? ep.models.map(m => cloneSharedCustomModel(m))
    : [makeEmptyCustomModel()]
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
      selectedBuiltInId.value = ''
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

function isBuiltInAdded(pid: string): boolean {
  return hasProviderCredential(props.existingProviders?.[pid])
}

const showCustomOption = computed(() => {
  const q = providerQuery.value.trim().toLowerCase()
  if (!q) return true
  const label = t('agent.config.custom_provider').toLowerCase()
  return label.includes(q)
    || 'custom'.includes(q)
    || 'ollama'.includes(q)
    || 'proxy'.includes(q)
    || 'openai'.includes(q)
})

const filteredBuiltInProviders = computed(() => {
  const q = providerQuery.value.trim().toLowerCase()
  if (!q) return builtInProviders.value
  return builtInProviders.value.filter(p =>
    p.id.toLowerCase().includes(q)
    || p.name.toLowerCase().includes(q)
    || p.models.some(m => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q)),
  )
})

const selectedBuiltInProvider = computed<AgentCatalogProvider | null>(() =>
  builtInProviders.value.find(p => p.id === selectedBuiltInId.value) ?? null,
)

// 目录异步就绪后，若常规内置提供商 Base URL 仍为空则补填官方默认地址
watch(selectedBuiltInProvider, (provider) => {
  if (
    step.value === 'builtin'
    && specialProviderKind.value === 'default'
    && !builtInBaseUrl.value.trim()
    && provider?.base_url?.trim()
  ) {
    builtInBaseUrl.value = provider.base_url.trim()
  }
})

const modalTitle = computed(() => {
  if (step.value === 'builtin') {
    const name = selectedBuiltInProvider.value?.name || selectedBuiltInId.value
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

const customApiOptions = computed<SelectOption[]>(() => [
  { value: 'openai-completions', label: t('agent.config.custom.api_openai_completions') },
  { value: 'openai-responses', label: t('agent.config.custom.api_openai_responses') },
  { value: 'anthropic-messages', label: t('agent.config.custom.api_anthropic') },
  { value: 'google-generative-ai', label: t('agent.config.custom.api_google') },
])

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

function onBuiltInApiKeyInput(val: string) {
  builtInApiKey.value = val
  validationError.value = ''
}

function tryExtractSaProjectId(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    const parsed = JSON.parse(trimmed)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const pid = (parsed as Record<string, unknown>).project_id
      if (typeof pid === 'string' && pid.trim()) return pid.trim()
    }
  } catch {
    // 粘贴过程中 JSON 可能尚未完整
  }
  return null
}

function onVertexSaJsonInput(val: string) {
  vertexSaJson.value = val
  validationError.value = ''
  const pid = tryExtractSaProjectId(val)
  if (pid) {
    vertexProjectId.value = pid
  }
}

async function onVertexSaFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const content = (await file.text()).trim()
    const parsed = JSON.parse(content)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      validationError.value = t('agent.config.auth.sa_invalid')
      return
    }
    vertexSaJson.value = content
    validationError.value = ''
    const pid = (parsed as Record<string, unknown>).project_id
    if (typeof pid === 'string' && pid.trim()) {
      vertexProjectId.value = pid.trim()
    }
  } catch {
    validationError.value = t('agent.config.auth.sa_invalid')
  }
}

function onBedrockSecretKeyInput(val: string) {
  bedrockSecretKey.value = val
  validationError.value = ''
}

function onBedrockSessionTokenInput(val: string) {
  bedrockSessionToken.value = val
  validationError.value = ''
}

function onCustomBaseUrlInput(val: string) {
  customDraft.base_url = val
  if (fetchModelsError.value) fetchModelsError.value = ''
}

function addCustomModelRow() {
  customDraft.models.push(makeEmptyCustomModel())
}

function removeCustomModelRow(idx: number) {
  customDraft.models.splice(idx, 1)
  if (customDraft.models.length === 0) {
    customDraft.models.push(makeEmptyCustomModel())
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

async function fetchCustomModels() {
  if (fetchingModels.value) return
  fetchModelsError.value = ''

  const baseUrl = customDraft.base_url.trim()
  if (!baseUrl) {
    fetchModelsError.value = t('agent.config.custom.base_url_required')
    return
  }
  if (!/^https?:\/\/[^/\s]+/i.test(baseUrl)) {
    fetchModelsError.value = t('agent.config.custom.invalid_base_url')
    return
  }

  const body: AgentCustomModelsRequest = {
    base_url: baseUrl,
    api: customDraft.api || 'openai-completions',
  }
  const keyTrimmed = customDraft.api_key.trim()
  if (keyTrimmed) {
    body.api_key = keyTrimmed
  } else if (isEditingExistingCustomEndpoint.value) {
    body.custom_endpoint_id = customDraft.id.trim()
  }

  const seq = ++fetchModelsReqSeq
  fetchingModels.value = true
  try {
    const res = await postResult<AgentCustomModelsResponse, AgentCustomModelsResponse>(
      '/api/agent/custom-models/fetch',
      body as unknown as Record<string, unknown>,
      { silent: true },
    )
    if (seq !== fetchModelsReqSeq || !open.value) return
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
        toast(t('agent.config.custom.fetch_empty'), 'warning')
        return
      }
      const existing = customDraft.models.filter(m => !isBlankCustomModel(m))
      const existingIds = new Set(existing.map(m => m.id.trim()).filter(Boolean))
      for (const model of normalized) {
        if (!existingIds.has(model.id)) {
          existingIds.add(model.id)
          existing.push(model)
        }
      }
      customDraft.models = existing.length > 0 ? existing : [makeEmptyCustomModel()]
      toast(t('agent.config.custom.fetched_models_count', { count: normalized.length }), 'success')
      return
    }
    const errMsg = apiErrorText(res.errorData ?? res.data, res.error || httpStatusFallback(res.status))
    fetchModelsError.value = t('agent.config.custom.fetch_failed', { error: errMsg })
  } finally {
    if (seq === fetchModelsReqSeq) {
      fetchingModels.value = false
    }
  }
}

function buildCleanCustomEndpoint(): AgentCustomEndpoint {
  const id = customDraft.id.trim() || generateCustomId()
  const keyTrimmed = customDraft.api_key.trim()
  const models: AgentCustomModel[] = customDraft.models
    .filter(m => m.id.trim())
    .map(m => cloneCustomModel(m))

  const ep: AgentCustomEndpoint = {
    id,
    name: customDraft.name.trim() || id,
    api: customDraft.api || 'openai-completions',
    base_url: customDraft.base_url.trim(),
    models,
  }
  if (keyTrimmed) {
    ep.api_key = keyTrimmed
  } else if (customDraft.api_key_set) {
    ep.api_key_set = true
    ep.api_key_masked = customDraft.api_key_masked
  }
  return ep
}

function buildBuiltInSubmission(): {
  ok: true
  credential: AgentProviderCredential
} | {
  ok: false
  error: string
} {
  const kind = specialProviderKind.value
  const keyTrimmed = builtInApiKey.value.trim()
  const baseUrlTrimmed = builtInBaseUrl.value.trim()
  const hasKey = Boolean(keyTrimmed || builtInApiKeySet.value)

  const applyApiKeyFields = (cred: AgentProviderCredential) => {
    if (keyTrimmed) {
      cred.api_key = keyTrimmed
    } else if (builtInApiKeySet.value) {
      cred.api_key_set = true
      cred.api_key_masked = builtInApiKeyMasked.value
    }
  }

  if (kind === 'google-vertex') {
    const cred: AgentProviderCredential = {
      base_url: '',
      disabled_models: [...builtInDisabledModels.value],
    }
    if (vertexAuthMode.value === 'service_account') {
      const saTrimmed = vertexSaJson.value.trim()
      const hasSa = Boolean(saTrimmed || vertexSaSet.value)
      if (!hasSa) {
        return { ok: false, error: t('agent.config.auth.sa_required') }
      }
      let parsedProject = ''
      if (saTrimmed) {
        try {
          const parsed = JSON.parse(saTrimmed)
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return { ok: false, error: t('agent.config.auth.sa_invalid') }
          }
          const pid = (parsed as Record<string, unknown>).project_id
          if (typeof pid === 'string' && pid.trim()) parsedProject = pid.trim()
        } catch {
          return { ok: false, error: t('agent.config.auth.sa_invalid') }
        }
        cred.service_account_json = saTrimmed
      } else if (vertexSaSet.value) {
        cred.service_account_set = true
        cred.service_account_project = vertexSaProject.value
      }
      const projectId = vertexProjectId.value.trim() || parsedProject
      if (!projectId) {
        return { ok: false, error: t('agent.config.auth.project_id_required') }
      }
      const location = vertexLocation.value.trim() || 'global'
      cred.extra = {
        auth_mode: 'service_account',
        GOOGLE_CLOUD_PROJECT: projectId,
        GOOGLE_CLOUD_LOCATION: location,
      }
      // 切到服务账号模式时清空旧的 Express API Key，避免 pi-ai 优先走 Express Mode
      if (builtInApiKeySet.value || keyTrimmed) {
        cred.api_key = ''
        cred.api_key_set = false
        cred.api_key_masked = ''
      }
      return { ok: true, credential: cred }
    }

    if (!hasKey) {
      return { ok: false, error: t('agent.config.auth.api_key_required') }
    }
    applyApiKeyFields(cred)
    cred.extra = { auth_mode: 'api_key' }
    if (vertexSaSet.value || vertexSaJson.value.trim()) {
      cred.service_account_json = ''
      cred.service_account_set = false
      cred.service_account_project = ''
    }
    return { ok: true, credential: cred }
  }

  if (kind === 'amazon-bedrock') {
    const region = bedrockRegion.value.trim() || 'us-east-1'
    const cred: AgentProviderCredential = {
      base_url: '',
      disabled_models: [...builtInDisabledModels.value],
    }
    if (bedrockAuthMode.value === 'iam') {
      const ak = bedrockAccessKeyId.value.trim()
      const sk = bedrockSecretKey.value.trim()
      const hasSk = Boolean(sk || bedrockSecretKeySet.value)
      if (!ak || !hasSk) {
        return { ok: false, error: t('agent.config.auth.aws_iam_required') }
      }
      const st = bedrockSessionToken.value.trim()
      const extra: Record<string, string> = {
        auth_mode: 'iam',
        AWS_REGION: region,
        AWS_ACCESS_KEY_ID: ak,
      }
      const extraSecretSet: Record<string, boolean> = {}
      if (sk) {
        extra.AWS_SECRET_ACCESS_KEY = sk
      } else if (bedrockSecretKeySet.value) {
        extraSecretSet.AWS_SECRET_ACCESS_KEY = true
      }
      if (st) {
        extra.AWS_SESSION_TOKEN = st
      } else if (bedrockSessionTokenSet.value) {
        extraSecretSet.AWS_SESSION_TOKEN = true
      }
      cred.extra = extra
      if (Object.keys(extraSecretSet).length > 0) {
        cred.extra_secret_set = extraSecretSet
      }
      if (builtInApiKeySet.value || keyTrimmed) {
        cred.api_key = ''
        cred.api_key_set = false
        cred.api_key_masked = ''
      }
      return { ok: true, credential: cred }
    }

    if (!hasKey) {
      return { ok: false, error: t('agent.config.auth.api_key_required') }
    }
    applyApiKeyFields(cred)
    cred.extra = {
      auth_mode: 'api_key',
      AWS_REGION: region,
      AWS_ACCESS_KEY_ID: '',
      AWS_SECRET_ACCESS_KEY: '',
      AWS_SESSION_TOKEN: '',
    }
    return { ok: true, credential: cred }
  }

  if (kind === 'azure') {
    if (!hasKey || !baseUrlTrimmed) {
      return { ok: false, error: t('agent.config.auth.azure_required') }
    }
    const cred: AgentProviderCredential = {
      base_url: baseUrlTrimmed,
      disabled_models: [...builtInDisabledModels.value],
    }
    applyApiKeyFields(cred)
    return { ok: true, credential: cred }
  }

  if (kind === 'cloudflare-workers-ai') {
    const accountId = cfAccountId.value.trim()
    if (!hasKey || !accountId) {
      return { ok: false, error: t('agent.config.auth.cf_account_required') }
    }
    const cred: AgentProviderCredential = {
      base_url: '',
      disabled_models: [...builtInDisabledModels.value],
      extra: { CLOUDFLARE_ACCOUNT_ID: accountId },
    }
    applyApiKeyFields(cred)
    return { ok: true, credential: cred }
  }

  if (kind === 'cloudflare-ai-gateway') {
    const accountId = cfAccountId.value.trim()
    const gatewayId = cfGatewayId.value.trim()
    if (!hasKey || !accountId || !gatewayId) {
      return { ok: false, error: t('agent.config.auth.cf_gateway_required') }
    }
    const cred: AgentProviderCredential = {
      base_url: '',
      disabled_models: [...builtInDisabledModels.value],
      extra: {
        CLOUDFLARE_ACCOUNT_ID: accountId,
        CLOUDFLARE_GATEWAY_ID: gatewayId,
      },
    }
    applyApiKeyFields(cred)
    return { ok: true, credential: cred }
  }

  const defaultBaseUrl = resolveDefaultBuiltInBaseUrl(selectedBuiltInId.value)
  const isCustomBaseUrl = Boolean(baseUrlTrimmed && baseUrlTrimmed !== defaultBaseUrl)
  if (!hasKey && !isCustomBaseUrl) {
    return {
      ok: false,
      error: defaultBaseUrl
        ? t('agent.config.auth.api_key_required')
        : t('agent.config.need_api_key_or_url'),
    }
  }
  const cred: AgentProviderCredential = {
    base_url: isCustomBaseUrl ? baseUrlTrimmed : '',
    disabled_models: [...builtInDisabledModels.value],
  }
  applyApiKeyFields(cred)
  return { ok: true, credential: cred }
}

async function testConnection() {
  resetFeedback()
  const body: Record<string, unknown> = {}

  if (step.value === 'builtin') {
    const disabledSet = new Set(builtInDisabledModels.value)
    const providerModels = selectedBuiltInProvider.value?.models ?? []
    const modelId = providerModels.find(m => !disabledSet.has(m.id))?.id
      || providerModels[0]?.id
      || ''
    if (!selectedBuiltInId.value || !modelId) {
      testResult.value = { ok: false, message: t('agent.config.test_need_model') }
      return
    }
    const built = buildBuiltInSubmission()
    if (!built.ok) {
      validationError.value = built.error
      return
    }
    const cred = built.credential
    body.provider = selectedBuiltInId.value
    body.model = modelId
    if (cred.api_key !== undefined) body.api_key = cred.api_key
    body.base_url = (cred.base_url ?? '').trim()
    if (cred.service_account_json !== undefined) body.service_account_json = cred.service_account_json
    if (cred.extra && Object.keys(cred.extra).length > 0) body.extra = cred.extra
  } else if (step.value === 'custom') {
    const ep = buildCleanCustomEndpoint()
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
    const res = await postResult<AgentTestResponse, AgentTestResponse>('/api/agent/test', body, { silent: true })
    if (seq !== testReqSeq || !open.value) return
    if (res.ok && res.data?.ok) {
      const ms = res.data.latency_ms ?? 0
      const reply = res.data.reply ? ` — ${res.data.reply}` : ''
      testResult.value = {
        ok: true,
        message: `${t('agent.config.test_success', { ms })}${reply}`,
      }
      return
    }
    const errMsg = apiErrorText(res.errorData ?? res.data, res.error || httpStatusFallback(res.status))
    testResult.value = {
      ok: false,
      message: t('agent.config.test_failed', { error: errMsg }),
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
    const built = buildBuiltInSubmission()
    if (!built.ok) {
      validationError.value = built.error
      return
    }
    emit('confirm', {
      kind: 'builtin',
      providerId: selectedBuiltInId.value,
      credential: built.credential,
    })
    open.value = false
    return
  }

  if (step.value === 'custom') {
    const ep = buildCleanCustomEndpoint()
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
    <!-- Step 1: 选择提供商（置顶「自定义提供商」+ 无框内置提供商列表） -->
    <div v-if="step === 'select'" class="pm-select">
      <FilterInput
        v-model="providerQuery"
        full
        :placeholder="t('agent.config.search_provider')"
      />

      <div class="pm-select-scroll">
        <button
          v-if="showCustomOption"
          type="button"
          class="pm-custom-entry"
          @click="chooseCustomProvider"
        >
          <MsIcon name="dns" size="sm" class="pm-custom-entry__icon" />
          <div class="pm-provider-row__info">
            <span class="pm-provider-row__name">{{ t('agent.config.custom_provider') }}</span>
            <span class="pm-provider-row__sub">OpenAI / Anthropic / Google</span>
          </div>
          <MsIcon name="chevron_right" size="xs" class="pm-provider-row__arrow" />
        </button>

        <LoadingCenter v-if="catalogLoading && !builtInProviders.length" class="pm-loading" />

        <template v-else-if="filteredBuiltInProviders.length">
          <div class="pm-list-label">{{ t('agent.config.builtin_providers') }}</div>
          <div class="pm-provider-list">
            <button
              v-for="p in filteredBuiltInProviders"
              :key="p.id"
              type="button"
              class="pm-provider-row"
              @click="chooseBuiltInProvider(p)"
            >
              <div class="pm-provider-row__main">
                <span class="pm-provider-row__name">{{ p.name }}</span>
                <span class="pm-provider-row__id">{{ p.id }}</span>
              </div>
              <div class="pm-provider-row__right">
                <Badge v-if="isBuiltInAdded(p.id)" tone="positive">
                  {{ t('agent.config.added_badge') }}
                </Badge>
                <span class="pm-provider-row__count">{{ p.models.length }}</span>
                <MsIcon name="chevron_right" size="xs" class="pm-provider-row__arrow" />
              </div>
            </button>
          </div>
        </template>

        <EmptyState
          v-else-if="!showCustomOption"
          density="compact"
          icon="search_off"
          :message="t('agent.config.no_matching_providers')"
        />
      </div>
    </div>

    <!-- Step 2A: 内置提供商（常规商保持 API Key + 可选 Base URL，特殊商仅渲染对应必要字段） -->
    <div v-else-if="step === 'builtin'" class="pm-form">

      <!-- Google Vertex AI: 服务账号 JSON | API Key -->
      <template v-if="specialProviderKind === 'google-vertex'">
        <SegmentedControl
          :model-value="vertexAuthMode"
          :options="vertexAuthOptions"
          block
          @update:model-value="vertexAuthMode = $event as 'service_account' | 'api_key'; validationError = ''"
        />

        <template v-if="vertexAuthMode === 'service_account'">
          <input
            ref="saFileInputRef"
            type="file"
            accept=".json,application/json"
            hidden
            @change="onVertexSaFileChange"
          />

          <FormField :label="t('agent.config.auth.sa_json')" required density="compact">
            <template #label-right>
              <div class="pm-sa-label-right">
                <span v-if="vertexSaSet && !vertexSaJson" class="pm-key-status">
                  <MsIcon name="check_circle" size="xxs" />
                  {{ vertexSaProject ? `${t('agent.config.auth.sa_configured')} (${vertexSaProject})` : t('agent.config.auth.sa_configured') }}
                </span>
                <BaseButton size="xs" variant="ghost" @click="saFileInputRef?.click()">
                  <MsIcon name="upload_file" size="xs" />
                  {{ t('agent.config.auth.sa_upload') }}
                </BaseButton>
              </div>
            </template>
            <BaseTextarea
              :model-value="vertexSaJson"
              :rows="4"
              mono
              :spellcheck="false"
              :placeholder="t('agent.config.auth.sa_json_placeholder')"
              @update:model-value="onVertexSaJsonInput"
            />
          </FormField>

          <div class="pm-custom-grid">
            <FormField :label="t('agent.config.auth.project_id')" required density="compact">
              <BaseInput
                v-model="vertexProjectId"
                mono
                :placeholder="t('agent.config.auth.project_id_placeholder')"
              />
            </FormField>

            <FormField :label="t('agent.config.auth.location')" density="compact">
              <BaseInput
                v-model="vertexLocation"
                mono
                placeholder="global"
              />
            </FormField>
          </div>
        </template>

        <template v-else>
          <FormField :label="t('agent.config.api_key')" required density="compact">
            <template v-if="builtInApiKeySet && !builtInApiKey" #label-right>
              <span class="pm-key-status">
                <MsIcon name="check_circle" size="xxs" />
                {{ builtInApiKeyMasked || t('agent.config.key_configured') }}
              </span>
            </template>
            <SecretInput
              :model-value="builtInApiKey"
              :placeholder="t('agent.config.api_key_placeholder')"
              input-class="form-input"
              @update:model-value="onBuiltInApiKeyInput"
            />
          </FormField>
        </template>
      </template>

      <!-- Amazon Bedrock: API Key | IAM 密钥 + AWS Region -->
      <template v-else-if="specialProviderKind === 'amazon-bedrock'">
        <SegmentedControl
          :model-value="bedrockAuthMode"
          :options="bedrockAuthOptions"
          block
          @update:model-value="bedrockAuthMode = $event as 'api_key' | 'iam'; validationError = ''"
        />

        <template v-if="bedrockAuthMode === 'api_key'">
          <FormField :label="t('agent.config.api_key')" required density="compact">
            <template v-if="builtInApiKeySet && !builtInApiKey" #label-right>
              <span class="pm-key-status">
                <MsIcon name="check_circle" size="xxs" />
                {{ builtInApiKeyMasked || t('agent.config.key_configured') }}
              </span>
            </template>
            <SecretInput
              :model-value="builtInApiKey"
              :placeholder="t('agent.config.api_key_placeholder')"
              input-class="form-input"
              @update:model-value="onBuiltInApiKeyInput"
            />
          </FormField>
        </template>

        <template v-else>
          <FormField :label="t('agent.config.auth.aws_access_key_id')" required density="compact">
            <BaseInput
              v-model="bedrockAccessKeyId"
              mono
              :placeholder="t('agent.config.auth.aws_access_key_id_placeholder')"
            />
          </FormField>

          <FormField :label="t('agent.config.auth.aws_secret_access_key')" required density="compact">
            <template v-if="bedrockSecretKeySet && !bedrockSecretKey" #label-right>
              <span class="pm-key-status">
                <MsIcon name="check_circle" size="xxs" />
                {{ t('agent.config.auth.secret_configured') }}
              </span>
            </template>
            <SecretInput
              :model-value="bedrockSecretKey"
              :placeholder="t('agent.config.auth.aws_secret_access_key_placeholder')"
              input-class="form-input"
              @update:model-value="onBedrockSecretKeyInput"
            />
          </FormField>

          <FormField :label="t('agent.config.auth.aws_session_token')" density="compact">
            <template v-if="bedrockSessionTokenSet && !bedrockSessionToken" #label-right>
              <span class="pm-key-status">
                <MsIcon name="check_circle" size="xxs" />
                {{ t('agent.config.auth.secret_configured') }}
              </span>
            </template>
            <SecretInput
              :model-value="bedrockSessionToken"
              :placeholder="t('agent.config.auth.aws_session_token_placeholder')"
              input-class="form-input"
              @update:model-value="onBedrockSessionTokenInput"
            />
          </FormField>
        </template>

        <FormField :label="t('agent.config.auth.aws_region')" density="compact">
          <BaseInput
            v-model="bedrockRegion"
            mono
            placeholder="us-east-1"
          />
        </FormField>
      </template>

      <!-- Azure OpenAI: API Key + 必填 Base URL -->
      <template v-else-if="specialProviderKind === 'azure'">
        <FormField :label="t('agent.config.api_key')" required density="compact">
          <template v-if="builtInApiKeySet && !builtInApiKey" #label-right>
            <span class="pm-key-status">
              <MsIcon name="check_circle" size="xxs" />
              {{ builtInApiKeyMasked || t('agent.config.key_configured') }}
            </span>
          </template>
          <SecretInput
            :model-value="builtInApiKey"
            :placeholder="t('agent.config.api_key_placeholder')"
            input-class="form-input"
            @update:model-value="onBuiltInApiKeyInput"
          />
        </FormField>

        <FormField :label="t('agent.config.base_url')" required density="compact">
          <BaseInput
            v-model="builtInBaseUrl"
            placeholder="https://your-resource.openai.azure.com"
          />
        </FormField>
      </template>

      <!-- Cloudflare Workers AI / AI Gateway: API Key + Account ID (+ Gateway ID) -->
      <template v-else-if="specialProviderKind === 'cloudflare-workers-ai' || specialProviderKind === 'cloudflare-ai-gateway'">
        <FormField :label="t('agent.config.api_key')" required density="compact">
          <template v-if="builtInApiKeySet && !builtInApiKey" #label-right>
            <span class="pm-key-status">
              <MsIcon name="check_circle" size="xxs" />
              {{ builtInApiKeyMasked || t('agent.config.key_configured') }}
            </span>
          </template>
          <SecretInput
            :model-value="builtInApiKey"
            :placeholder="t('agent.config.api_key_placeholder')"
            input-class="form-input"
            @update:model-value="onBuiltInApiKeyInput"
          />
        </FormField>

        <FormField :label="t('agent.config.auth.cf_account_id')" required density="compact">
          <BaseInput
            v-model="cfAccountId"
            mono
            :placeholder="t('agent.config.auth.cf_account_id_placeholder')"
          />
        </FormField>

        <FormField
          v-if="specialProviderKind === 'cloudflare-ai-gateway'"
          :label="t('agent.config.auth.cf_gateway_id')"
          required
          density="compact"
        >
          <BaseInput
            v-model="cfGatewayId"
            mono
            :placeholder="t('agent.config.auth.cf_gateway_id_placeholder')"
          />
        </FormField>
      </template>

      <!-- 常规内置提供商：保持 API Key + 可选 Base URL 两项极简表单 -->
      <template v-else>
        <FormField :label="t('agent.config.api_key')" density="compact">
          <template v-if="builtInApiKeySet && !builtInApiKey" #label-right>
            <span class="pm-key-status">
              <MsIcon name="check_circle" size="xxs" />
              {{ builtInApiKeyMasked || t('agent.config.key_configured') }}
            </span>
          </template>
          <SecretInput
            :model-value="builtInApiKey"
            :placeholder="t('agent.config.api_key_placeholder')"
            input-class="form-input"
            @update:model-value="onBuiltInApiKeyInput"
          />
        </FormField>

        <FormField :label="t('agent.config.base_url')" density="compact">
          <BaseInput
            v-model="builtInBaseUrl"
            :placeholder="t('agent.config.base_url_placeholder')"
          />
        </FormField>
      </template>

      <AlertBanner v-if="validationError" tone="danger" dense>
        {{ validationError }}
      </AlertBanner>
      <AlertBanner v-if="testResult" :tone="testResult.ok ? 'success' : 'danger'" dense>
        {{ testResult.message }}
      </AlertBanner>
    </div>

    <!-- Step 2B: 自定义提供商 -->
    <div v-else class="pm-form">
      <div class="pm-custom-grid">
        <FormField :label="t('agent.config.custom.name')" density="compact">
          <BaseInput
            v-model="customDraft.name"
            :placeholder="t('agent.config.custom.name_placeholder')"
          />
        </FormField>

        <FormField :label="t('agent.config.custom.api')" density="compact">
          <BaseSelect
            :model-value="customDraft.api"
            :options="customApiOptions"
            @update:model-value="customDraft.api = String($event) as AgentCustomApiType"
          />
        </FormField>
      </div>

      <FormField :label="t('agent.config.custom.base_url')" density="compact">
        <BaseInput
          :model-value="customDraft.base_url"
          :placeholder="t('agent.config.custom.base_url_placeholder')"
          @update:model-value="onCustomBaseUrlInput"
        />
      </FormField>

      <FormField :label="t('agent.config.api_key')" density="compact">
        <template v-if="customDraft.api_key_set && !customDraft.api_key" #label-right>
          <span class="pm-key-status">
            <MsIcon name="check_circle" size="xxs" />
            {{ customDraft.api_key_masked || t('agent.config.key_configured') }}
          </span>
        </template>
        <SecretInput
          v-model="customDraft.api_key"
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
              :disabled="!customDraft.base_url.trim()"
              @click="fetchCustomModels"
            >
              <MsIcon name="cloud_download" size="xs" />
              {{ fetchingModels ? t('agent.config.custom.fetching_models') : t('agent.config.custom.fetch_models') }}
            </BaseButton>
            <BaseButton size="sm" variant="ghost" @click="addCustomModelRow">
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
            v-for="(m, idx) in customDraft.models"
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
                v-if="customDraft.models.length > 1"
                size="sm"
                variant="ghost"
                icon-only
                class="pm-delete-btn pm-delete-btn--desktop"
                :aria-label="t('agent.config.remove_model')"
                @click="removeCustomModelRow(idx)"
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
                    placeholder="128000"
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
                    placeholder="8192"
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
                v-if="customDraft.models.length > 1"
                size="sm"
                variant="ghost"
                icon-only
                class="pm-delete-btn pm-delete-btn--mobile"
                :aria-label="t('agent.config.remove_model')"
                @click="removeCustomModelRow(idx)"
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
.pm-select,
.pm-form {
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
}

.pm-form :deep(.form-field) {
  margin-bottom: 0;
}

.pm-select-scroll {
  display: flex;
  flex-direction: column;
  max-height: 420px;
  overflow-y: auto;
  padding-right: 2px;
}

.pm-custom-entry {
  flex-shrink: 0;
  width: 100%;
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  padding: 10px var(--sp-3);
  border: 1px solid color-mix(in srgb, var(--ac) 35%, var(--bd));
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--ac) 6%, var(--bg2));
  color: var(--t1);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color .14s ease, background .14s ease;
}

.pm-custom-entry:hover {
  border-color: var(--ac);
  background: color-mix(in srgb, var(--ac) 11%, var(--bg2));
}

.pm-custom-entry:focus-visible,
.pm-provider-row:focus-visible,
.pm-cap-check:focus-visible {
  outline: 2px solid var(--ac);
  outline-offset: -2px;
}

.pm-custom-entry__icon {
  color: var(--ac2);
  flex-shrink: 0;
}

.pm-loading {
  padding: var(--sp-6) 0;
}

.pm-list-label {
  margin-top: var(--sp-3);
  margin-bottom: var(--sp-1);
  padding: 0 var(--sp-2);
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--t3);
  letter-spacing: 0.04em;
}

.pm-provider-list {
  display: flex;
  flex-direction: column;
}

.pm-provider-row {
  flex-shrink: 0;
  width: 100%;
  min-height: 42px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  padding: 8px var(--sp-2);
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--t1);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background .12s ease;
}

.pm-provider-row + .pm-provider-row {
  border-top: 1px solid color-mix(in srgb, var(--bd) 50%, transparent);
  border-top-left-radius: 0;
  border-top-right-radius: 0;
}

.pm-provider-row:hover {
  background: var(--bg4);
  border-radius: var(--r-sm);
}

.pm-provider-row__main {
  display: flex;
  align-items: baseline;
  gap: var(--sp-2);
  min-width: 0;
  flex: 1;
}

.pm-provider-row__info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.pm-provider-row__name {
  font-size: var(--text-sm);
  font-weight: 500;
  color: var(--t1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pm-provider-row__id,
.pm-provider-row__sub {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--t3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pm-provider-row__right {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-2);
  flex-shrink: 0;
}

.pm-provider-row__count {
  font-family: var(--font-tabular);
  font-size: var(--text-xs);
  color: var(--t3);
}

.pm-provider-row__arrow {
  color: var(--t3);
  flex-shrink: 0;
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

.pm-sa-label-right {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-2);
  flex-wrap: wrap;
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

.pm-footer-right {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-2);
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
