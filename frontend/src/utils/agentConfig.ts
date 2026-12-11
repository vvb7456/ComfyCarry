import {
  AGENT_CUSTOM_APIS,
  AGENT_FONT_SIZE_PX,
  AGENT_QUEUE_MODES,
  AGENT_THINKING_PATTERN,
  AGENT_UI_FONT_SIZES,
  AGENT_UI_SEND_KEYS,
  AGENT_UI_WINDOW_SIZES,
  AGENT_WINDOW_SIZE_PRESETS,
  DEFAULT_CUSTOM_API,
  createDefaultAgentConfig,
  createDefaultAgentUiSettings,
  hasProviderCredential,
  normalizeAgentMode,
  type AgentCatalogModel,
  type AgentConfig,
  type AgentCustomApiType,
  type AgentCustomEndpoint,
  type AgentCustomModel,
  type AgentDefaultThinking,
  type AgentFontSizePreset,
  type AgentModelCatalog,
  type AgentProviderCredential,
  type AgentQueueMode,
  type AgentSendKey,
  type AgentUiSettings,
  type AgentWindowSizePreset,
} from '@/types/agent'

const VALID_QUEUE_MODES = new Set<string>(AGENT_QUEUE_MODES)
const VALID_SEND_KEYS = new Set<string>(AGENT_UI_SEND_KEYS)
const VALID_WINDOW_SIZES = new Set<string>(AGENT_UI_WINDOW_SIZES)
const VALID_FONT_SIZES = new Set<string>(AGENT_UI_FONT_SIZES)
const VALID_CUSTOM_APIS = new Set<string>(AGENT_CUSTOM_APIS)

export function normalizeAgentQueueMode(value: unknown): AgentQueueMode {
  if (typeof value === 'string' && VALID_QUEUE_MODES.has(value.trim())) {
    return value.trim() as AgentQueueMode
  }
  return createDefaultAgentConfig().queue_mode
}

export function normalizeAgentSendKey(value: unknown): AgentSendKey {
  if (typeof value === 'string' && VALID_SEND_KEYS.has(value.trim())) {
    return value.trim() as AgentSendKey
  }
  return createDefaultAgentUiSettings().send_key
}

export function normalizeAgentWindowSizePreset(value: unknown): AgentWindowSizePreset {
  if (typeof value === 'string' && VALID_WINDOW_SIZES.has(value.trim())) {
    return value.trim() as AgentWindowSizePreset
  }
  return createDefaultAgentUiSettings().window_size
}

export function normalizeAgentFontSizePreset(value: unknown): AgentFontSizePreset {
  if (typeof value === 'string' && VALID_FONT_SIZES.has(value.trim())) {
    return value.trim() as AgentFontSizePreset
  }
  return createDefaultAgentUiSettings().font_size
}

export function normalizeAgentCustomApi(value: unknown): AgentCustomApiType {
  if (typeof value === 'string' && VALID_CUSTOM_APIS.has(value.trim())) {
    return value.trim() as AgentCustomApiType
  }
  return DEFAULT_CUSTOM_API
}

export function normalizeAgentDefaultThinking(value: unknown): AgentDefaultThinking {
  if (typeof value !== 'string') return 'auto'
  const trimmed = value.trim()
  if (!trimmed || trimmed.toLowerCase() === 'auto') return 'auto'
  return AGENT_THINKING_PATTERN.test(trimmed) ? trimmed : 'auto'
}

export function normalizeAgentUiSettings(raw?: Partial<AgentUiSettings> | null): AgentUiSettings {
  const base = createDefaultAgentUiSettings()
  if (!raw || typeof raw !== 'object') return base
  return {
    send_key: normalizeAgentSendKey(raw.send_key),
    sound_enabled: typeof raw.sound_enabled === 'boolean' ? raw.sound_enabled : base.sound_enabled,
    notify_enabled: typeof raw.notify_enabled === 'boolean' ? raw.notify_enabled : base.notify_enabled,
    window_size: normalizeAgentWindowSizePreset(raw.window_size),
    font_size: normalizeAgentFontSizePreset(raw.font_size),
  }
}

export function resolveAgentWindowSize(
  ui?: Partial<AgentUiSettings> | null,
): { width: number; height: number } {
  const normalized = normalizeAgentUiSettings(ui)
  return { ...AGENT_WINDOW_SIZE_PRESETS[normalized.window_size] }
}

export function resolveAgentFontSizePx(
  ui?: Partial<AgentUiSettings> | null,
): number {
  const normalized = normalizeAgentUiSettings(ui)
  return AGENT_FONT_SIZE_PX[normalized.font_size]
}

export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } }
  const platform = nav.userAgentData?.platform || navigator.platform || navigator.userAgent || ''
  return /mac|iphone|ipad|ipod/i.test(platform)
}

export function cloneCustomModel(
  m: AgentCustomModel,
  opts?: { trim?: boolean },
): AgentCustomModel {
  const trim = opts?.trim ?? false
  const id = trim ? (m.id || '').trim() : (m.id ?? '')
  const rawName = m.name ?? ''
  const name = trim ? (rawName.trim() || id) : rawName
  return {
    id,
    name,
    enabled: m.enabled !== false,
    tool_call: m.tool_call !== false,
    vision: Boolean(m.vision),
    reasoning: Boolean(m.reasoning),
    ...(m.context_window ? { context_window: m.context_window } : {}),
    ...(m.max_tokens ? { max_tokens: m.max_tokens } : {}),
    ...(Array.isArray(m.thinking_levels)
      ? { thinking_levels: [...m.thinking_levels] }
      : {}),
    ...(typeof m.thinking_can_disable === 'boolean'
      ? { thinking_can_disable: m.thinking_can_disable }
      : {}),
  }
}

export function normalizeAgentConfig(payload?: Partial<AgentConfig> | null): AgentConfig {
  const base = createDefaultAgentConfig()
  if (!payload || typeof payload !== 'object') return base

  const providers: Record<string, AgentProviderCredential> = {}
  if (payload.providers && typeof payload.providers === 'object') {
    for (const [k, v] of Object.entries(payload.providers)) {
      if (!v || typeof v !== 'object') continue
      providers[k] = {
        ...v,
        disabled_models: Array.isArray(v.disabled_models) ? [...v.disabled_models] : [],
        ...(v.extra && typeof v.extra === 'object' ? { extra: { ...v.extra } } : {}),
        ...(v.extra_secret_set && typeof v.extra_secret_set === 'object'
          ? { extra_secret_set: { ...v.extra_secret_set } }
          : {}),
      }
    }
  }

  const custom_endpoints: AgentCustomEndpoint[] = Array.isArray(payload.custom_endpoints)
    ? payload.custom_endpoints.map(ep => ({
        ...ep,
        api: normalizeAgentCustomApi(ep.api),
        models: Array.isArray(ep.models)
          ? ep.models.map(m => cloneCustomModel(m))
          : [],
      }))
    : []

  const rawTools = payload.tools && typeof payload.tools === 'object' ? payload.tools : {}
  const { default_permission: _legacyPerm, prompts: _legacyPrompts, ...rest } = payload as Partial<AgentConfig> & {
    default_permission?: unknown
    prompts?: unknown
  }

  return {
    ...base,
    ...rest,
    default_provider: rest.default_provider || '',
    default_model: rest.default_model || '',
    default_thinking: normalizeAgentDefaultThinking(rest.default_thinking),
    default_mode: normalizeAgentMode(rest.default_mode),
    bash_confirm: typeof rest.bash_confirm === 'boolean' ? rest.bash_confirm : base.bash_confirm,
    queue_mode: normalizeAgentQueueMode(rest.queue_mode),
    auto_compaction: typeof rest.auto_compaction === 'boolean' ? rest.auto_compaction : base.auto_compaction,
    ui: normalizeAgentUiSettings(rest.ui),
    providers,
    custom_endpoints,
    tools: {
      bash: rawTools.bash && typeof rawTools.bash === 'object' ? { ...rawTools.bash } : {},
    },
  }
}

export function findCatalogModel(
  catalog: AgentModelCatalog | null | undefined,
  providerId?: string,
  modelId?: string,
): AgentCatalogModel | null {
  const pid = providerId || ''
  const mid = modelId || ''
  if (!mid || !catalog) return null
  const configured = Array.isArray(catalog.configured_models)
    ? catalog.configured_models
    : (catalog.providers ?? []).filter(p => p.configured).flatMap(p => p.models)
  const all = (catalog.providers ?? []).flatMap(p => p.models)
  return all.find(m => m.id === mid && (!pid || m.provider === pid))
    ?? configured.find(m => m.id === mid && (!pid || m.provider === pid))
    ?? configured.find(m => m.id === mid)
    ?? null
}

export function countConfiguredAgentProviders(cfg?: Partial<AgentConfig> | null): number {
  if (!cfg) return 0
  const builtIn = Object.entries(cfg.providers || {}).filter(([pid, p]) => hasProviderCredential(p, pid)).length
  const custom = (cfg.custom_endpoints || []).filter(
    ep => Boolean(ep.base_url?.trim()) && (ep.models || []).some(m => Boolean(m.id?.trim()) && m.enabled !== false),
  ).length
  return builtIn + custom
}

export function hasConfiguredAgentConfig(
  cfg?: Partial<AgentConfig> | null,
  configuredModels?: ReadonlyArray<AgentCatalogModel> | null,
): boolean {
  if (cfg?.default_provider && cfg?.default_model) return true
  if (configuredModels && configuredModels.length > 0) return true
  return countConfiguredAgentProviders(cfg) > 0
}
