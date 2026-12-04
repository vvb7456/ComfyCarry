import {
  AGENT_FONT_SIZE_PX,
  AGENT_WINDOW_SIZE_PRESETS,
  createDefaultAgentConfig,
  createDefaultAgentUiSettings,
  hasProviderCredential,
  normalizeAgentMode,
  type AgentCatalogModel,
  type AgentConfig,
  type AgentCustomEndpoint,
  type AgentCustomModel,
  type AgentFontSizePreset,
  type AgentModelCatalog,
  type AgentProviderCredential,
  type AgentQueueMode,
  type AgentSendKey,
  type AgentUiSettings,
  type AgentWindowSizePreset,
} from '@/types/agent'

export function normalizeAgentQueueMode(value: unknown): AgentQueueMode {
  return value === 'followUp' ? 'followUp' : 'steer'
}

export function normalizeAgentSendKey(value: unknown): AgentSendKey {
  return value === 'ctrl_enter' ? 'ctrl_enter' : 'enter'
}

export function normalizeAgentWindowSizePreset(value: unknown): AgentWindowSizePreset {
  if (value === 'compact' || value === 'standard' || value === 'wide') {
    return value
  }
  return 'standard'
}

export function normalizeAgentFontSizePreset(value: unknown): AgentFontSizePreset {
  if (value === 'sm' || value === 'md' || value === 'lg') {
    return value
  }
  return 'md'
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
    ...(Array.isArray(m.thinking_levels) && m.thinking_levels.length > 0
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
        models: Array.isArray(ep.models)
          ? ep.models.map(m => cloneCustomModel(m))
          : [],
      }))
    : []

  const rawPrompts = payload.prompts && typeof payload.prompts === 'object' ? payload.prompts : {}
  const rawTools = payload.tools && typeof payload.tools === 'object' ? payload.tools : {}
  const { default_permission: _legacyPerm, ...rest } = payload as Partial<AgentConfig> & {
    default_permission?: unknown
  }

  return {
    ...base,
    ...rest,
    default_provider: rest.default_provider || '',
    default_model: rest.default_model || '',
    default_thinking: rest.default_thinking || 'auto',
    default_mode: normalizeAgentMode(rest.default_mode),
    bash_confirm: typeof rest.bash_confirm === 'boolean' ? rest.bash_confirm : base.bash_confirm,
    queue_mode: normalizeAgentQueueMode(rest.queue_mode),
    auto_compaction: typeof rest.auto_compaction === 'boolean' ? rest.auto_compaction : base.auto_compaction,
    ui: normalizeAgentUiSettings(rest.ui),
    providers,
    custom_endpoints,
    prompts: {
      native: typeof rawPrompts.native === 'string' ? rawPrompts.native : '',
      bash: typeof rawPrompts.bash === 'string' ? rawPrompts.bash : '',
    },
    tools: {
      native: rawTools.native && typeof rawTools.native === 'object' ? { ...rawTools.native } : {},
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
  const builtIn = Object.values(cfg.providers || {}).filter(p => hasProviderCredential(p)).length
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
