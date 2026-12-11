import { cloneCustomModel as cloneSharedCustomModel } from '@/utils/agentConfig'
import {
  AGENT_MODEL_DEFAULTS,
  DEFAULT_CUSTOM_API,
  type AgentCustomApiType,
  type AgentCustomEndpoint,
  type AgentCustomModel,
  type AgentProviderCredential,
} from '@/types/agent'

export type SpecialProviderKind =
  | 'default'
  | 'google-vertex'
  | 'amazon-bedrock'
  | 'azure'
  | 'cloudflare-workers-ai'
  | 'cloudflare-ai-gateway'

export interface BuiltInProviderFormState {
  providerId: string
  apiKey: string
  apiKeySet: boolean
  apiKeyMasked: string
  baseUrl: string
  disabledModels: string[]
  vertexAuthMode: 'service_account' | 'api_key'
  vertexSaJson: string
  vertexSaSet: boolean
  vertexSaProject: string
  vertexProjectId: string
  vertexLocation: string
  bedrockAuthMode: 'api_key' | 'iam'
  bedrockRegion: string
  bedrockAccessKeyId: string
  bedrockSecretKey: string
  bedrockSecretKeySet: boolean
  bedrockSessionToken: string
  bedrockSessionTokenSet: boolean
  cfAccountId: string
  cfGatewayId: string
}

export interface CustomProviderDraft {
  id: string
  name: string
  api: AgentCustomApiType
  base_url: string
  api_key: string
  api_key_set: boolean
  api_key_masked: string
  models: AgentCustomModel[]
}

export function getSpecialProviderKind(providerId: string): SpecialProviderKind {
  if (
    providerId === 'google-vertex'
    || providerId === 'amazon-bedrock'
    || providerId === 'azure'
    || providerId === 'cloudflare-workers-ai'
    || providerId === 'cloudflare-ai-gateway'
  ) {
    return providerId
  }
  return 'default'
}

export function createEmptyBuiltInFormState(): BuiltInProviderFormState {
  return {
    providerId: '',
    apiKey: '',
    apiKeySet: false,
    apiKeyMasked: '',
    baseUrl: '',
    disabledModels: [],
    vertexAuthMode: 'service_account',
    vertexSaJson: '',
    vertexSaSet: false,
    vertexSaProject: '',
    vertexProjectId: '',
    vertexLocation: 'global',
    bedrockAuthMode: 'api_key',
    bedrockRegion: 'us-east-1',
    bedrockAccessKeyId: '',
    bedrockSecretKey: '',
    bedrockSecretKeySet: false,
    bedrockSessionToken: '',
    bedrockSessionTokenSet: false,
    cfAccountId: '',
    cfGatewayId: '',
  }
}

export function createEmptyCustomDraft(): CustomProviderDraft {
  return {
    id: '',
    name: '',
    api: DEFAULT_CUSTOM_API,
    base_url: '',
    api_key: '',
    api_key_set: false,
    api_key_masked: '',
    models: [],
  }
}

export function generateCustomEndpointId(): string {
  return `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

export function makeEmptyCustomModel(): AgentCustomModel {
  return {
    id: '',
    name: '',
    enabled: AGENT_MODEL_DEFAULTS.enabled,
    tool_call: AGENT_MODEL_DEFAULTS.tool_call,
    vision: AGENT_MODEL_DEFAULTS.vision,
    reasoning: AGENT_MODEL_DEFAULTS.reasoning,
  }
}

export function isBlankCustomModel(m: AgentCustomModel): boolean {
  return !m.id.trim() && !(m.name || '').trim()
}

export function populateBuiltInFormState(
  state: BuiltInProviderFormState,
  pid: string,
  cred: AgentProviderCredential | undefined,
  defaultBaseUrl: string,
): void {
  state.providerId = pid
  state.apiKey = cred?.api_key ?? ''
  state.apiKeySet = Boolean(cred?.api_key_set)
  state.apiKeyMasked = cred?.api_key_masked ?? ''
  const kind = getSpecialProviderKind(pid)
  const savedUrl = (cred?.base_url ?? '').trim()
  state.baseUrl = savedUrl || (kind === 'default' ? defaultBaseUrl : '')
  state.disabledModels = Array.isArray(cred?.disabled_models) ? [...cred.disabled_models] : []

  const extra = cred?.extra ?? {}
  const secretSet = cred?.extra_secret_set ?? {}

  // google-vertex
  state.vertexSaJson = cred?.service_account_json ?? ''
  state.vertexSaSet = Boolean(cred?.service_account_set)
  state.vertexSaProject = cred?.service_account_project ?? ''
  state.vertexProjectId = extra.GOOGLE_CLOUD_PROJECT ?? cred?.service_account_project ?? ''
  state.vertexLocation = extra.GOOGLE_CLOUD_LOCATION || 'global'
  const hasVertexSa = Boolean(cred?.service_account_set || cred?.service_account_json?.trim())
  const hasApiKey = Boolean(cred?.api_key_set || cred?.api_key?.trim())
  if (extra.auth_mode === 'api_key' || (extra.auth_mode !== 'service_account' && !hasVertexSa && hasApiKey)) {
    state.vertexAuthMode = 'api_key'
  } else {
    state.vertexAuthMode = 'service_account'
  }

  // amazon-bedrock
  state.bedrockRegion = extra.AWS_REGION || 'us-east-1'
  state.bedrockAccessKeyId = extra.AWS_ACCESS_KEY_ID ?? ''
  state.bedrockSecretKey = extra.AWS_SECRET_ACCESS_KEY ?? ''
  state.bedrockSecretKeySet = Boolean(secretSet.AWS_SECRET_ACCESS_KEY)
  state.bedrockSessionToken = extra.AWS_SESSION_TOKEN ?? ''
  state.bedrockSessionTokenSet = Boolean(secretSet.AWS_SESSION_TOKEN)
  const hasBedrockIam = Boolean(
    extra.AWS_ACCESS_KEY_ID?.trim()
    || extra.AWS_SECRET_ACCESS_KEY?.trim()
    || secretSet.AWS_SECRET_ACCESS_KEY,
  )
  if (extra.auth_mode === 'iam' || (extra.auth_mode !== 'api_key' && !hasApiKey && hasBedrockIam)) {
    state.bedrockAuthMode = 'iam'
  } else {
    state.bedrockAuthMode = 'api_key'
  }

  // cloudflare
  state.cfAccountId = extra.CLOUDFLARE_ACCOUNT_ID ?? ''
  state.cfGatewayId = extra.CLOUDFLARE_GATEWAY_ID ?? ''
}

export function populateCustomDraft(draft: CustomProviderDraft, ep?: AgentCustomEndpoint): void {
  draft.id = ep?.id?.trim() || generateCustomEndpointId()
  draft.name = ep?.name ?? ''
  draft.api = ep?.api || 'openai-completions'
  draft.base_url = ep?.base_url ?? ''
  draft.api_key = ep?.api_key ?? ''
  draft.api_key_set = Boolean(ep?.api_key_set)
  draft.api_key_masked = ep?.api_key_masked ?? ''
  draft.models = Array.isArray(ep?.models) && ep.models.length > 0
    ? ep.models.map(m => cloneSharedCustomModel(m))
    : [makeEmptyCustomModel()]
}

export function buildCleanCustomEndpoint(draft: CustomProviderDraft): AgentCustomEndpoint {
  const id = draft.id.trim() || generateCustomEndpointId()
  const keyTrimmed = draft.api_key.trim()
  const models: AgentCustomModel[] = draft.models
    .filter(m => m.id.trim())
    .map(m => cloneSharedCustomModel(m, { trim: true }))

  const ep: AgentCustomEndpoint = {
    id,
    name: draft.name.trim() || id,
    api: draft.api || 'openai-completions',
    base_url: draft.base_url.trim(),
    models,
  }
  if (keyTrimmed) {
    ep.api_key = keyTrimmed
  } else if (draft.api_key_set) {
    ep.api_key_set = true
    ep.api_key_masked = draft.api_key_masked
  }
  return ep
}

export function tryExtractSaProjectId(raw: string): string | null {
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

export function buildBuiltInProviderSubmission(
  state: BuiltInProviderFormState,
  defaultBaseUrl: string,
  t: (key: string) => string,
): { ok: true; credential: AgentProviderCredential } | { ok: false; error: string } {
  const kind = getSpecialProviderKind(state.providerId)
  const keyTrimmed = state.apiKey.trim()
  const baseUrlTrimmed = state.baseUrl.trim()
  const hasKey = Boolean(keyTrimmed || state.apiKeySet)

  const applyApiKeyFields = (cred: AgentProviderCredential) => {
    if (keyTrimmed) {
      cred.api_key = keyTrimmed
    } else if (state.apiKeySet) {
      cred.api_key_set = true
      cred.api_key_masked = state.apiKeyMasked
    }
  }

  if (kind === 'google-vertex') {
    const cred: AgentProviderCredential = {
      base_url: '',
      disabled_models: [...state.disabledModels],
    }
    if (state.vertexAuthMode === 'service_account') {
      const saTrimmed = state.vertexSaJson.trim()
      const hasSa = Boolean(saTrimmed || state.vertexSaSet)
      if (!hasSa) {
        return { ok: false, error: t('agent.config.auth.sa_required') }
      }
      let parsedProject = ''
      if (saTrimmed) {
        try {
          const parsed = JSON.parse(saTrimmed)
          if (
            !parsed
            || typeof parsed !== 'object'
            || Array.isArray(parsed)
            || (parsed as Record<string, unknown>).type !== 'service_account'
          ) {
            return { ok: false, error: t('agent.config.auth.sa_invalid') }
          }
          const pid = (parsed as Record<string, unknown>).project_id
          if (typeof pid === 'string' && pid.trim()) parsedProject = pid.trim()
        } catch {
          return { ok: false, error: t('agent.config.auth.sa_invalid') }
        }
        cred.service_account_json = saTrimmed
      } else if (state.vertexSaSet) {
        cred.service_account_set = true
        cred.service_account_project = state.vertexSaProject
      }
      const projectId = state.vertexProjectId.trim() || parsedProject
      if (!projectId) {
        return { ok: false, error: t('agent.config.auth.project_id_required') }
      }
      const location = state.vertexLocation.trim() || 'global'
      cred.extra = {
        auth_mode: 'service_account',
        GOOGLE_CLOUD_PROJECT: projectId,
        GOOGLE_CLOUD_LOCATION: location,
      }
      // 切到服务账号模式时清空旧的 Express API Key，避免 pi-ai 优先走 Express Mode
      if (state.apiKeySet || keyTrimmed) {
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
    if (state.vertexSaSet || state.vertexSaJson.trim()) {
      cred.service_account_json = ''
      cred.service_account_set = false
      cred.service_account_project = ''
    }
    return { ok: true, credential: cred }
  }

  if (kind === 'amazon-bedrock') {
    const region = state.bedrockRegion.trim() || 'us-east-1'
    const cred: AgentProviderCredential = {
      base_url: '',
      disabled_models: [...state.disabledModels],
    }
    if (state.bedrockAuthMode === 'iam') {
      const ak = state.bedrockAccessKeyId.trim()
      const sk = state.bedrockSecretKey.trim()
      const hasSk = Boolean(sk || state.bedrockSecretKeySet)
      if (!ak || !hasSk) {
        return { ok: false, error: t('agent.config.auth.aws_iam_required') }
      }
      const st = state.bedrockSessionToken.trim()
      const extra: Record<string, string> = {
        auth_mode: 'iam',
        AWS_REGION: region,
        AWS_ACCESS_KEY_ID: ak,
      }
      const extraSecretSet: Record<string, boolean> = {}
      if (sk) {
        extra.AWS_SECRET_ACCESS_KEY = sk
      } else if (state.bedrockSecretKeySet) {
        extraSecretSet.AWS_SECRET_ACCESS_KEY = true
      }
      if (st) {
        extra.AWS_SESSION_TOKEN = st
      } else if (state.bedrockSessionTokenSet) {
        extraSecretSet.AWS_SESSION_TOKEN = true
      }
      cred.extra = extra
      if (Object.keys(extraSecretSet).length > 0) {
        cred.extra_secret_set = extraSecretSet
      }
      if (state.apiKeySet || keyTrimmed) {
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
      disabled_models: [...state.disabledModels],
    }
    applyApiKeyFields(cred)
    return { ok: true, credential: cred }
  }

  if (kind === 'cloudflare-workers-ai') {
    const accountId = state.cfAccountId.trim()
    if (!hasKey || !accountId) {
      return { ok: false, error: t('agent.config.auth.cf_account_required') }
    }
    const cred: AgentProviderCredential = {
      base_url: '',
      disabled_models: [...state.disabledModels],
      extra: { CLOUDFLARE_ACCOUNT_ID: accountId },
    }
    applyApiKeyFields(cred)
    return { ok: true, credential: cred }
  }

  if (kind === 'cloudflare-ai-gateway') {
    const accountId = state.cfAccountId.trim()
    const gatewayId = state.cfGatewayId.trim()
    if (!hasKey || !accountId || !gatewayId) {
      return { ok: false, error: t('agent.config.auth.cf_gateway_required') }
    }
    const cred: AgentProviderCredential = {
      base_url: '',
      disabled_models: [...state.disabledModels],
      extra: {
        CLOUDFLARE_ACCOUNT_ID: accountId,
        CLOUDFLARE_GATEWAY_ID: gatewayId,
      },
    }
    applyApiKeyFields(cred)
    return { ok: true, credential: cred }
  }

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
    disabled_models: [...state.disabledModels],
  }
  applyApiKeyFields(cred)
  return { ok: true, credential: cred }
}
