import fs from "node:fs";
import path from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import {
  getSupportedThinkingLevels,
  type Api,
  type Credential,
  type Model,
} from "@earendil-works/pi-ai";
import type { RuntimeEnv } from "./config.js";
import { defaultAgentConfig, normalizeAgentConfig } from "./config.js";
import {
  AgentMemoryCredentialStore,
  buildProviderCredential,
  hasProviderCredential,
  parseGoogleServiceAccountJson,
  syncGoogleVertexServiceAccountFile,
  writeTempGoogleVertexServiceAccountFile,
} from "./credentials.js";
import { fetchCustomEndpointModels } from "./custom-models.js";
import { writeFileAtomicSync } from "./fs-utils.js";
import { clipLogText, getAgentLogger } from "./logger.js";
import {
  CATALOG_SCHEMA_VERSION,
  HIDDEN_PROVIDERS,
  isAllowedCatalogModel,
  normalizeModelsDevRaw,
  type ModelsDevRawProvider,
  type SnapshotModel,
  type SnapshotProvider,
} from "./models-dev.js";
import {
  computeThinkingCapabilities,
  getDefaultThinkingLevel,
  normalizeThinkingLevels,
  parseReasoningOptions,
  type ThinkingCapabilities,
} from "./thinking.js";
import type {
  AgentConfig,
  AgentCustomEndpoint,
  AgentProviderCredential,
  AgentThinkingLevel,
  CatalogModel,
  CatalogProvider,
  CustomEndpointApi,
  FetchCustomModelsRequest,
  FetchCustomModelsResult,
  ModelCatalogResponse,
  PiThinkingLevel,
} from "./types.js";

const catalogLog = getAgentLogger("catalog");

function isEnoentError(err: unknown): boolean {
  return Boolean(err && typeof err === "object" && (err as NodeJS.ErrnoException).code === "ENOENT");
}

function formatError(err: unknown): string {
  return clipLogText(err instanceof Error ? err.message : String(err));
}

export {
  AgentMemoryCredentialStore,
  CATALOG_SCHEMA_VERSION,
  buildProviderCredential,
  computeThinkingCapabilities,
  getDefaultThinkingLevel,
  hasProviderCredential,
  normalizeThinkingLevels,
  parseReasoningOptions,
};

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

// Providers where injecting a dummy apiKey="no-key" breaks native ADC / IAM auth paths.
const NO_DUMMY_API_KEY_PROVIDERS = new Set<string>(["google-vertex", "amazon-bedrock"]);

interface CatalogCacheFile {
  schema_version?: number;
  updated_at: string;
  providers: Record<string, SnapshotProvider>;
}

function resolveThinkingLevelMap(opts: {
  reasoning: boolean;
  snapshotLevels?: AgentThinkingLevel[];
  snapshotCanDisable?: boolean;
}): Partial<Record<PiThinkingLevel, string | null>> | undefined {
  if (!opts.reasoning) return undefined;
  const thinkingCaps = computeThinkingCapabilities(opts);
  return buildClonedThinkingLevelMap(
    thinkingCaps.thinking_levels,
    thinkingCaps.thinking_can_disable
  );
}

function buildRegisteredProviderModel(opts: {
  id: string;
  name: string;
  reasoning: boolean;
  vision: boolean;
  contextWindow: number;
  maxTokens: number;
  snapshotLevels?: AgentThinkingLevel[];
  snapshotCanDisable?: boolean;
}) {
  const thinkingLevelMap = resolveThinkingLevelMap({
    reasoning: opts.reasoning,
    snapshotLevels: opts.snapshotLevels,
    snapshotCanDisable: opts.snapshotCanDisable,
  });
  return {
    id: opts.id,
    name: opts.name,
    reasoning: opts.reasoning,
    input: (opts.vision ? ["text", "image"] : ["text"]) as ("text" | "image")[],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: opts.contextWindow,
    maxTokens: opts.maxTokens,
    ...(thinkingLevelMap ? { thinkingLevelMap } : {}),
  };
}

function buildCatalogModelFromSnapshot(providerId: string, mdModel: SnapshotModel): CatalogModel {
  const reasoning = Boolean(mdModel.reasoning);
  const thinkingCaps = computeThinkingCapabilities({
    reasoning,
    snapshotLevels: mdModel.thinking_levels,
    snapshotCanDisable: mdModel.thinking_can_disable,
  });
  return {
    id: mdModel.id,
    name: mdModel.name,
    provider: providerId,
    tool_call: mdModel.tool_call,
    vision: mdModel.vision,
    reasoning,
    thinking_levels: thinkingCaps.thinking_levels,
    thinking_can_disable: thinkingCaps.thinking_can_disable,
    context_window: mdModel.context_window,
    max_tokens: mdModel.max_tokens,
  };
}

function mapNpmToPiApi(npm?: string): CustomEndpointApi {
  switch (npm) {
    case "@ai-sdk/anthropic":
      return "anthropic-messages";
    case "@ai-sdk/google":
      return "google-generative-ai";
    case "@ai-sdk/openai":
      return "openai-responses";
    default:
      return "openai-completions";
  }
}

export function selectClonedModelTemplate(
  existingModels: readonly Model<Api>[],
  targetModelId: string,
  providerNpm?: string
): Model<Api> {
  if (existingModels.length <= 1) return existingModels[0];
  const byApi = new Map<string, Model<Api>>();
  for (const m of existingModels) {
    if (!byApi.has(m.api)) {
      byApi.set(m.api, m);
    }
  }
  if (byApi.size <= 1) return existingModels[0];

  const lower = targetModelId.toLowerCase();
  const providerId = existingModels[0]?.provider;
  const preferredApis: string[] = [];

  // Cloudflare AI Gateway passthrough routes (/openai, /anthropic) reject provider-prefixed IDs;
  // any "<provider>/<model>" ID (including workers-ai/@cf/...) must use Unified /compat (openai-completions).
  if (providerId === "cloudflare-ai-gateway" && lower.includes("/")) {
    preferredApis.push("openai-completions");
  } else {
    const isClaude = /(^|[/:_-])claude([._-]|$)/.test(lower) || lower.startsWith("anthropic/");
    const isGemini = /(^|[/:_-])gemini([._-]|$)/.test(lower) || lower.startsWith("google/");
    const isOpenAi =
      /(^|[/:_-])(gpt-|chatgpt-|o[134]([-.]|$)|codex)/.test(lower) || lower.startsWith("openai/");

    if (isClaude) {
      preferredApis.push("anthropic-messages", "openai-completions");
    } else if (isGemini) {
      preferredApis.push("google-generative-ai", "openai-completions");
    } else if (isOpenAi) {
      preferredApis.push("azure-openai-responses", "openai-responses", "openai-completions");
    } else {
      preferredApis.push("openai-completions");
      if (providerNpm) {
        preferredApis.push(mapNpmToPiApi(providerNpm));
      }
      preferredApis.push("openai-responses", "azure-openai-responses");
    }
  }

  for (const api of preferredApis) {
    const matched = byApi.get(api);
    if (matched) return matched;
  }
  return existingModels[0];
}

function buildClonedThinkingLevelMap(
  levels: AgentThinkingLevel[],
  canDisable: boolean
): Partial<Record<PiThinkingLevel, string | null>> | undefined {
  if (levels.length === 0) {
    if (canDisable) {
      return undefined;
    }
    // Fixed-reasoning model: mark all levels + off as null so pi-ai does not inject reasoning.effort.
    return {
      off: null,
      minimal: null,
      low: null,
      medium: null,
      high: null,
      xhigh: null,
      max: null,
    };
  }
  const supportedLower = new Set(levels.map((l) => l.toLowerCase()));
  const map: Partial<Record<PiThinkingLevel, string | null>> = {};
  if (!canDisable) {
    map.off = null;
  }
  for (const lvl of ["minimal", "low", "medium", "high", "xhigh", "max"] as const) {
    map[lvl] = supportedLower.has(lvl) ? lvl : null;
  }
  return map;
}

function stripTemplateModelOverrides(template: Model<Api>): Model<Api> {
  const cloned = { ...template } as Model<Api> & {
    thinkingLevelMap?: unknown;
    compat?: unknown;
  };
  delete cloned.thinkingLevelMap;
  delete cloned.compat;
  return cloned;
}

function mergeExtraRecords(
  saved?: Record<string, string>,
  override?: Record<string, string>
): Record<string, string> | undefined {
  const merged: Record<string, string> = {};
  if (saved) {
    for (const [k, v] of Object.entries(saved)) {
      const key = k.trim();
      const val = typeof v === "string" ? v.trim() : "";
      if (key && val) merged[key] = val;
    }
  }
  if (override && typeof override === "object" && !Array.isArray(override)) {
    for (const [k, v] of Object.entries(override)) {
      const key = k.trim();
      if (!key || typeof v !== "string") continue;
      const val = v.trim();
      if (!val) {
        delete merged[key];
      } else {
        merged[key] = val;
      }
    }
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

export class CatalogService {
  private readonly env: RuntimeEnv;
  private readonly credentialStore = new AgentMemoryCredentialStore();
  private modelRuntime!: ModelRuntime;
  private config: AgentConfig = defaultAgentConfig();
  private builtinProviderIds = new Set<string>();
  private registeredDynamicProviders = new Set<string>();
  private managedBedrockEnvOriginals = new Map<string, string | undefined>();
  private applyConfigChain: Promise<void> = Promise.resolve();

  private catalogProviders: Record<string, SnapshotProvider> = {};
  private catalogSource: "live" | "cache" | "snapshot" = "snapshot";
  private catalogUpdatedAt = new Date().toISOString();
  private refreshInFlight: Promise<boolean> | null = null;

  constructor(env: RuntimeEnv) {
    this.env = env;
  }

  async init(): Promise<void> {
    fs.mkdirSync(this.env.dataDir, { recursive: true });
    this.modelRuntime = await ModelRuntime.create({
      credentials: this.credentialStore,
      modelsPath: path.join(this.env.dataDir, "pi-models.json"),
    });
    for (const p of this.modelRuntime.getProviders()) {
      this.builtinProviderIds.add(p.id);
    }

    // Load cache only if schema_version matches; otherwise drop stale cache and fallback to bundled snapshot immediately.
    const cacheLoaded = this.loadDiskCache();
    if (!cacheLoaded) {
      this.loadBundledSnapshot();
    }

    // Trigger non-blocking background refresh if cache is missing, outdated schema, or stale.
    if (!cacheLoaded || this.isCacheStale()) {
      void this.refreshFromModelsDev().catch(() => {});
    }
  }

  getRuntime(): ModelRuntime {
    return this.modelRuntime;
  }

  getCredentialStore(): AgentMemoryCredentialStore {
    return this.credentialStore;
  }

  getConfig(): AgentConfig {
    return this.config;
  }

  setBashConfirm(enabled: boolean): void {
    this.config = {
      ...this.config,
      bash_confirm: enabled,
    };
  }

  private hasEnabledCustomModels(ep: AgentCustomEndpoint): boolean {
    return ep.models.some((m) => m.enabled !== false);
  }

  getConfiguredProviderCount(): number {
    const standardCount = Object.entries(this.config.providers).filter(([pid, cred]) =>
      hasProviderCredential(pid, cred)
    ).length;
    const customCount = this.config.custom_endpoints.filter((ep) =>
      this.hasEnabledCustomModels(ep)
    ).length;
    return standardCount + customCount;
  }

  private get cachePath(): string {
    return path.join(this.env.dataDir, "models_dev_cache.json");
  }

  private isCacheStale(): boolean {
    const ts = Date.parse(this.catalogUpdatedAt);
    if (!Number.isFinite(ts)) return true;
    return Date.now() - ts > CACHE_TTL_MS;
  }

  private loadDiskCache(): boolean {
    try {
      if (!fs.existsSync(this.cachePath)) return false;
      const parsed = JSON.parse(fs.readFileSync(this.cachePath, "utf8")) as CatalogCacheFile;
      if (
        parsed &&
        parsed.schema_version === CATALOG_SCHEMA_VERSION &&
        parsed.providers &&
        Object.keys(parsed.providers).length > 0
      ) {
        this.catalogProviders = parsed.providers;
        this.catalogUpdatedAt = parsed.updated_at || new Date().toISOString();
        this.catalogSource = "cache";
        return true;
      }
    } catch (err) {
      if (!isEnoentError(err)) {
        catalogLog.warning`failed to read models cache path=${this.cachePath} error=${formatError(err)}`;
      }
    }
    return false;
  }

  private loadBundledSnapshot(): void {
    const snapPath = path.join(this.env.bundleDir, "models_snapshot.json");
    try {
      const parsed = JSON.parse(fs.readFileSync(snapPath, "utf8")) as {
        schema_version?: number;
        generated_at?: string;
        providers?: Record<string, SnapshotProvider>;
      };
      if (parsed?.providers) {
        this.catalogProviders = parsed.providers;
        this.catalogUpdatedAt = parsed.generated_at || new Date().toISOString();
        this.catalogSource = "snapshot";
      }
    } catch (err) {
      if (!isEnoentError(err)) {
        catalogLog.warning`failed to load bundled models snapshot path=${snapPath} error=${formatError(err)}`;
      }
      this.catalogProviders = {};
      this.catalogSource = "snapshot";
    }
  }

  async refreshFromModelsDev(): Promise<boolean> {
    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }
    this.refreshInFlight = (async () => {
      try {
        if (!this.env.modelsDevUrl || this.env.modelsDevUrl === "disabled") {
          return false;
        }
        const resp = await fetch(this.env.modelsDevUrl, {
          headers: { "User-Agent": "ComfyCarry-Agent/1.0" },
          signal: AbortSignal.timeout(12_000),
        });
        if (!resp.ok) return false;
        const raw = (await resp.json()) as Record<string, ModelsDevRawProvider>;
        const normalized = normalizeModelsDevRaw(raw, parseReasoningOptions);
        if (Object.keys(normalized).length === 0) return false;

        this.catalogProviders = normalized;
        this.catalogUpdatedAt = new Date().toISOString();
        this.catalogSource = "live";

        try {
          writeFileAtomicSync(
            this.cachePath,
            JSON.stringify({
              schema_version: CATALOG_SCHEMA_VERSION,
              updated_at: this.catalogUpdatedAt,
              providers: normalized,
            })
          );
        } catch (err) {
          catalogLog.warning`failed to write models cache path=${this.cachePath} error=${formatError(err)}`;
        }

        // Re-apply latest config serialized behind any concurrent config reload.
        await this.reapplyCurrentConfig();
        return true;
      } catch (err) {
        catalogLog.debug`models.dev refresh failed error=${formatError(err)}`;
        return false;
      } finally {
        this.refreshInFlight = null;
      }
    })();
    return this.refreshInFlight;
  }

  private syncBedrockIamEnv(nextEnv?: Record<string, string>): void {
    const nextKeys = new Set(Object.keys(nextEnv || {}));
    for (const [key, original] of Array.from(this.managedBedrockEnvOriginals.entries())) {
      if (!nextKeys.has(key)) {
        if (original === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = original;
        }
        this.managedBedrockEnvOriginals.delete(key);
      }
    }
    if (nextEnv) {
      for (const [key, value] of Object.entries(nextEnv)) {
        if (!this.managedBedrockEnvOriginals.has(key)) {
          this.managedBedrockEnvOriginals.set(key, process.env[key]);
        }
        process.env[key] = value;
      }
    }
  }

  async applyConfig(nextRaw: AgentConfig): Promise<void> {
    const next = normalizeAgentConfig(nextRaw);
    const op = this.applyConfigChain
      .catch(() => {})
      .then(() => this.applyConfigUnlocked(next));
    this.applyConfigChain = op;
    return op;
  }

  private reapplyCurrentConfig(): Promise<void> {
    const op = this.applyConfigChain
      .catch(() => {})
      .then(() => this.applyConfigUnlocked(this.config));
    this.applyConfigChain = op;
    return op;
  }

  private async applyConfigUnlocked(next: AgentConfig): Promise<void> {
    const prevProviderIds = new Set([
      ...Object.keys(this.config.providers),
      ...this.config.custom_endpoints.map((e) => e.id),
      ...this.registeredDynamicProviders,
    ]);

    // Clear previous dynamic registrations
    for (const pid of prevProviderIds) {
      if (this.registeredDynamicProviders.has(pid)) {
        try {
          this.modelRuntime.unregisterProvider(pid);
        } catch (err) {
          catalogLog.debug`failed to unregister provider=${pid} error=${formatError(err)}`;
        }
        this.registeredDynamicProviders.delete(pid);
      }
    }

    this.config = next;

    // Persist or clear Google Vertex Service Account JSON file on disk (0o600)
    const vertexSa = syncGoogleVertexServiceAccountFile(
      this.env.dataDir,
      next.providers["google-vertex"]?.service_account_json
    );
    if (vertexSa.error) {
      catalogLog.warning`ignoring invalid google-vertex service_account_json: ${vertexSa.error}`;
    }

    const nextCredentials = new Map<string, Credential>();
    let nextBedrockIamEnv: Record<string, string> | undefined;

    // Apply standard provider credentials and optional base_url overrides
    for (const [pid, cred] of Object.entries(next.providers)) {
      const built = buildProviderCredential(
        pid,
        cred,
        pid === "google-vertex" ? vertexSa : undefined
      );
      if (built.credential) {
        nextCredentials.set(pid, built.credential);
      }
      if (pid === "amazon-bedrock" && built.bedrockIamEnv) {
        nextBedrockIamEnv = built.bedrockIamEnv;
      }

      if (this.builtinProviderIds.has(pid)) {
        if (cred.base_url) {
          const injectDummyKey = !cred.api_key && !NO_DUMMY_API_KEY_PROVIDERS.has(pid);
          this.modelRuntime.registerProvider(pid, {
            baseUrl: cred.base_url,
            ...(injectDummyKey ? { apiKey: "no-key" } : {}),
          });
          this.registeredDynamicProviders.add(pid);
        }
      } else {
        // Provider from models.dev not built into pi-ai: register dynamically if we have baseUrl
        const mdProvider = this.catalogProviders[pid];
        const baseUrl = cred.base_url || mdProvider?.api;
        if (baseUrl && mdProvider) {
          const api = mapNpmToPiApi(mdProvider.npm);
          const models = Object.values(mdProvider.models).map((m) =>
            buildRegisteredProviderModel({
              id: m.id,
              name: m.name,
              reasoning: Boolean(m.reasoning),
              vision: Boolean(m.vision),
              contextWindow: m.context_window,
              maxTokens: m.max_tokens,
              snapshotLevels: m.thinking_levels,
              snapshotCanDisable: m.thinking_can_disable,
            })
          );
          if (models.length > 0) {
            this.modelRuntime.registerProvider(pid, {
              baseUrl,
              apiKey: cred.api_key || "dummy-key",
              api,
              models,
            });
            this.registeredDynamicProviders.add(pid);
          }
        }
      }
    }

    this.credentialStore.replaceAll(nextCredentials);
    this.syncBedrockIamEnv(nextBedrockIamEnv);

    // Apply custom endpoints
    for (const ep of next.custom_endpoints) {
      this.registerCustomEndpoint(ep);
    }

    // Refresh local availability snapshot for affected built-in providers so ModelRuntime.hasConfiguredAuth stays current.
    const affectedBuiltins = Array.from(
      new Set([...prevProviderIds, ...Object.keys(next.providers)])
    ).filter((pid) => this.builtinProviderIds.has(pid));
    if (affectedBuiltins.length > 0) {
      try {
        await this.modelRuntime.refresh({
          allowNetwork: false,
          providers: affectedBuiltins,
        });
      } catch (err) {
        catalogLog.warning`model runtime local refresh failed error=${formatError(err)}`;
      }
    }
  }

  private registerCustomEndpoint(ep: AgentCustomEndpoint): void {
    const models = ep.models.map((m) =>
      buildRegisteredProviderModel({
        id: m.id,
        name: m.name || m.id,
        reasoning: Boolean(m.reasoning),
        vision: Boolean(m.vision),
        contextWindow: m.context_window || 128000,
        maxTokens: m.max_tokens || 8192,
        snapshotLevels: m.thinking_levels,
        snapshotCanDisable: m.thinking_can_disable,
      })
    );
    if (models.length === 0) return;
    this.modelRuntime.registerProvider(ep.id, {
      baseUrl: ep.base_url,
      apiKey: ep.api_key || "no-key",
      api: ep.api,
      models,
    });
    this.registeredDynamicProviders.add(ep.id);
  }

  private isProviderConfigured(providerId: string): boolean {
    const cred = this.config.providers[providerId];
    if (hasProviderCredential(providerId, cred)) return true;
    const ep = this.config.custom_endpoints.find((e) => e.id === providerId);
    if (ep) return this.hasEnabledCustomModels(ep);
    return false;
  }

  private getPiModelThinkingCapabilities(model?: Model<Api>): ThinkingCapabilities | undefined {
    if (!model?.reasoning) return undefined;
    // Only treat pi-ai levels as authoritative when the model defines an explicit thinkingLevelMap
    const maybeMapped = model as Model<Api> & { thinkingLevelMap?: Record<string, unknown> };
    if (!maybeMapped.thinkingLevelMap) return undefined;
    const supported = getSupportedThinkingLevels(model);
    return {
      thinking_levels: normalizeThinkingLevels(supported),
      thinking_can_disable: supported.includes("off"),
    };
  }

  getCatalog(options?: { includeNoTools?: boolean }): ModelCatalogResponse {
    const includeNoTools = Boolean(options?.includeNoTools);
    const providerMap = new Map<string, CatalogProvider>();
    const fullProviderModels = new Map<string, Map<string, CatalogModel>>();

    // 1. Seed from pi-ai built-in providers (authoritative native protocols)
    for (const p of this.modelRuntime.getProviders()) {
      if (HIDDEN_PROVIDERS.has(p.id)) continue;
      if (this.config.custom_endpoints.some((e) => e.id === p.id)) continue;
      const mdProvider = this.catalogProviders[p.id];
      const piModels = this.modelRuntime.getModels(p.id);
      const fullModelMap = new Map<string, CatalogModel>();

      for (const m of piModels) {
        if (!isAllowedCatalogModel(p.id, m.id)) continue;
        const mdModel = mdProvider?.models[m.id];
        const toolCall = mdModel ? mdModel.tool_call : true;
        const reasoning = Boolean(m.reasoning || mdModel?.reasoning);
        const piCaps = this.getPiModelThinkingCapabilities(m);
        const thinkingCaps = computeThinkingCapabilities({
          reasoning,
          snapshotLevels: mdModel?.thinking_levels,
          snapshotCanDisable: mdModel?.thinking_can_disable,
          piLevels: piCaps?.thinking_levels,
          piCanDisable: piCaps?.thinking_can_disable,
        });
        fullModelMap.set(m.id, {
          id: m.id,
          name: mdModel?.name || m.name || m.id,
          provider: p.id,
          tool_call: toolCall,
          vision: Array.isArray(m.input) ? m.input.includes("image") : Boolean(mdModel?.vision),
          reasoning,
          thinking_levels: thinkingCaps.thinking_levels,
          thinking_can_disable: thinkingCaps.thinking_can_disable,
          context_window: m.contextWindow || mdModel?.context_window || 128000,
          max_tokens: m.maxTokens || mdModel?.max_tokens || 8192,
        });
      }

      // Supplement with newer models from models.dev for this provider
      if (mdProvider) {
        for (const mdModel of Object.values(mdProvider.models)) {
          if (mdModel.deprecated) continue;
          if (!isAllowedCatalogModel(p.id, mdModel.id)) continue;
          if (fullModelMap.has(mdModel.id)) continue;
          fullModelMap.set(mdModel.id, buildCatalogModelFromSnapshot(p.id, mdModel));
        }
      }

      fullProviderModels.set(p.id, fullModelMap);
      const models = includeNoTools
        ? Array.from(fullModelMap.values())
        : Array.from(fullModelMap.values()).filter((m) => m.tool_call);
      if (models.length === 0) continue;
      const defaultBaseUrl =
        piModels.find((m) => typeof m.baseUrl === "string" && m.baseUrl.trim())?.baseUrl?.trim() ||
        mdProvider?.api?.trim() ||
        undefined;
      providerMap.set(p.id, {
        id: p.id,
        name: mdProvider?.name || p.id,
        is_custom: false,
        configured: this.isProviderConfigured(p.id),
        ...(defaultBaseUrl ? { base_url: defaultBaseUrl } : {}),
        doc: mdProvider?.doc || undefined,
        env: mdProvider?.env,
        models,
      });
    }

    // 2. Add remaining providers from models.dev (OpenAI-compatible / Anthropic / Google)
    for (const mdProvider of Object.values(this.catalogProviders)) {
      if (HIDDEN_PROVIDERS.has(mdProvider.id)) continue;
      if (providerMap.has(mdProvider.id) || fullProviderModels.has(mdProvider.id)) continue;
      if (this.config.custom_endpoints.some((e) => e.id === mdProvider.id)) continue;
      if (!mdProvider.api) continue;
      const fullModelMap = new Map<string, CatalogModel>();
      for (const m of Object.values(mdProvider.models)) {
        if (m.deprecated) continue;
        if (!isAllowedCatalogModel(mdProvider.id, m.id)) continue;
        fullModelMap.set(m.id, buildCatalogModelFromSnapshot(mdProvider.id, m));
      }
      fullProviderModels.set(mdProvider.id, fullModelMap);
      const models = includeNoTools
        ? Array.from(fullModelMap.values())
        : Array.from(fullModelMap.values()).filter((m) => m.tool_call);
      if (models.length === 0) continue;
      providerMap.set(mdProvider.id, {
        id: mdProvider.id,
        name: mdProvider.name || mdProvider.id,
        is_custom: false,
        configured: this.isProviderConfigured(mdProvider.id),
        ...(mdProvider.api?.trim() ? { base_url: mdProvider.api.trim() } : {}),
        doc: mdProvider.doc || undefined,
        env: mdProvider.env,
        models,
      });
    }

    // 3. Add custom endpoints
    for (const ep of this.config.custom_endpoints) {
      const fullModelMap = new Map<string, CatalogModel>();
      const models: CatalogModel[] = [];
      for (const m of ep.models) {
        const toolCall = m.tool_call !== false;
        const reasoning = Boolean(m.reasoning);
        const thinkingCaps = computeThinkingCapabilities({
          reasoning,
          snapshotLevels: m.thinking_levels,
          snapshotCanDisable: m.thinking_can_disable,
        });
        const item: CatalogModel = {
          id: m.id,
          name: m.name || m.id,
          provider: ep.id,
          tool_call: toolCall,
          vision: Boolean(m.vision),
          reasoning,
          thinking_levels: thinkingCaps.thinking_levels,
          thinking_can_disable: thinkingCaps.thinking_can_disable,
          context_window: m.context_window || 128000,
          max_tokens: m.max_tokens || 8192,
        };
        fullModelMap.set(m.id, item);
        if (includeNoTools || toolCall) {
          models.push(item);
        }
      }
      fullProviderModels.set(ep.id, fullModelMap);
      providerMap.set(ep.id, {
        id: ep.id,
        name: ep.name || ep.id,
        is_custom: true,
        configured: this.hasEnabledCustomModels(ep),
        models,
      });
    }

    // Sort: custom & configured first, then popular providers, then alphabetical
    const PRIORITY = new Map<string, number>([
      ["openai", 1],
      ["anthropic", 2],
      ["google", 3],
      ["openrouter", 4],
      ["deepseek", 5],
      ["xai", 6],
      ["moonshotai-cn", 7],
      ["moonshotai", 8],
      ["zai", 9],
      ["zhipuai", 10],
      ["minimax-cn", 11],
      ["minimax", 12],
      ["alibaba-cn", 13],
      ["siliconflow-cn", 14],
    ]);

    const providers = Array.from(providerMap.values()).sort((a, b) => {
      if (a.configured !== b.configured) return a.configured ? -1 : 1;
      if (a.is_custom !== b.is_custom) return a.is_custom ? -1 : 1;
      const pa = PRIORITY.get(a.id) ?? 999;
      const pb = PRIORITY.get(b.id) ?? 999;
      if (pa !== pb) return pa - pb;
      return a.name.localeCompare(b.name);
    });

    const configuredModels: CatalogModel[] = [];
    const seenConfigured = new Set<string>();
    const pushConfigured = (m: CatalogModel) => {
      const key = `${m.provider}\0${m.id}`;
      if (seenConfigured.has(key)) return;
      seenConfigured.add(key);
      configuredModels.push(m);
    };

    // Built-in / models.dev providers in user-configured order
    for (const [pid, cred] of Object.entries(this.config.providers)) {
      if (!hasProviderCredential(pid, cred)) continue;
      const fullMap = fullProviderModels.get(pid);
      if (!fullMap) continue;
      const disabledSet = new Set(cred.disabled_models || []);
      for (const m of fullMap.values()) {
        if (!includeNoTools && !m.tool_call) continue;
        if (disabledSet.has(m.id)) continue;
        pushConfigured(m);
      }
    }

    // Custom endpoints in user-configured order
    for (const ep of this.config.custom_endpoints) {
      const fullMap = fullProviderModels.get(ep.id);
      if (!fullMap) continue;
      for (const m of ep.models) {
        if (m.enabled === false) continue;
        const found = fullMap.get(m.id);
        if (!found) continue;
        if (!includeNoTools && !found.tool_call) continue;
        pushConfigured(found);
      }
    }

    return {
      providers,
      configured_models: configuredModels,
      source: this.catalogSource,
      updated_at: this.catalogUpdatedAt,
    };
  }

  getDefaultModelMeta(): CatalogModel | undefined {
    const configured = this.getCatalog({ includeNoTools: false }).configured_models;
    const dp = this.config.default_provider.trim();
    const dm = this.config.default_model.trim();
    if (dp && dm) {
      const matched = configured.find((m) => m.provider === dp && m.id === dm);
      if (matched) return matched;
    }
    if (configured.length > 0) {
      return configured[0];
    }
    const allConfigured = this.getCatalog({ includeNoTools: true }).configured_models;
    if (dp && dm) {
      const matched = allConfigured.find((m) => m.provider === dp && m.id === dm);
      if (matched) return matched;
    }
    return allConfigured[0];
  }

  resolveDefaultModelMeta(providerId?: string, modelId?: string): CatalogModel | undefined {
    const pid = (providerId || "").trim();
    const mid = (modelId || "").trim();
    if (pid && mid) {
      const catalog = this.getCatalog({ includeNoTools: true });
      const inConfigured = catalog.configured_models.find(
        (m) => m.provider === pid && m.id === mid
      );
      if (inConfigured) return inConfigured;
      const prov = catalog.providers.find((p) => p.id === pid);
      const inProvider = prov?.models.find((m) => m.id === mid);
      if (inProvider) return inProvider;
    }
    return this.getDefaultModelMeta();
  }

  resolveModel(
    providerId?: string,
    modelId?: string
  ): { model: Model<Api>; meta: CatalogModel } | { error: string } {
    let pid = (providerId || "").trim();
    let mid = (modelId || "").trim();
    if (!pid || !mid) {
      // Fallback to configured default (if present in configured_models) or configured_models[0]
      const fallback = this.getDefaultModelMeta();
      if (!fallback) {
        return { error: "尚未配置 AI 模型，请先在设置中配置供应商密钥或自定义端点。" };
      }
      pid = fallback.provider;
      mid = fallback.id;
    }

    let model = this.modelRuntime.getModel(pid, mid);

    // If model is in models.dev for an existing configured provider but not in pi-ai's static list,
    // clone a clean template model without inheriting template thinkingLevelMap / compat overrides.
    if (!model) {
      const mdProvider = this.catalogProviders[pid];
      const mdModel = mdProvider?.models[mid];
      const existingProviderModels = this.modelRuntime.getModels(pid);
      if (mdModel && isAllowedCatalogModel(pid, mdModel.id) && existingProviderModels.length > 0) {
        const template = selectClonedModelTemplate(
          existingProviderModels,
          mdModel.id,
          mdProvider?.npm
        );
        const cleanTemplate = stripTemplateModelOverrides(template);
        const clonedMap = resolveThinkingLevelMap({
          reasoning: Boolean(mdModel.reasoning),
          snapshotLevels: mdModel.thinking_levels,
          snapshotCanDisable: mdModel.thinking_can_disable,
        });
        model = {
          ...cleanTemplate,
          id: mdModel.id,
          name: mdModel.name,
          reasoning: mdModel.reasoning,
          input: mdModel.vision ? ["text", "image"] : ["text"],
          contextWindow: mdModel.context_window,
          maxTokens: mdModel.max_tokens,
          ...(clonedMap ? { thinkingLevelMap: clonedMap } : {}),
        } as Model<Api>;
      }
    }

    if (!model) {
      return { error: `未找到模型 ${pid}/${mid}，请检查供应商配置或刷新模型目录。` };
    }

    // Check credentials for non-custom providers
    const isCustom = this.config.custom_endpoints.some((e) => e.id === pid);
    const cred = this.config.providers[pid];
    if (!isCustom && !hasProviderCredential(pid, cred)) {
      return { error: `供应商 ${pid} 尚未配置鉴权凭证，请先在 AI 助手配置中填写 API Key 或服务账号。` };
    }

    const mdModel = this.catalogProviders[pid]?.models[mid];
    const customModel = this.config.custom_endpoints
      .find((e) => e.id === pid)
      ?.models.find((m) => m.id === mid);

    const vision = customModel
      ? Boolean(customModel.vision)
      : Array.isArray(model.input)
        ? model.input.includes("image")
        : Boolean(mdModel?.vision);

    const reasoning = Boolean(model.reasoning || mdModel?.reasoning || customModel?.reasoning);
    const piCaps = customModel ? undefined : this.getPiModelThinkingCapabilities(model);
    const thinkingCaps = computeThinkingCapabilities({
      reasoning,
      snapshotLevels: customModel ? customModel.thinking_levels : mdModel?.thinking_levels,
      snapshotCanDisable: customModel ? customModel.thinking_can_disable : mdModel?.thinking_can_disable,
      piLevels: piCaps?.thinking_levels,
      piCanDisable: piCaps?.thinking_can_disable,
    });

    const meta: CatalogModel = {
      id: model.id,
      name: model.name || model.id,
      provider: pid,
      tool_call: customModel ? customModel.tool_call !== false : mdModel ? mdModel.tool_call : true,
      vision,
      reasoning,
      thinking_levels: thinkingCaps.thinking_levels,
      thinking_can_disable: thinkingCaps.thinking_can_disable,
      context_window: model.contextWindow || 128000,
      max_tokens: model.maxTokens || 8192,
    };

    return { model, meta };
  }

  async fetchCustomModels(payload: FetchCustomModelsRequest): Promise<FetchCustomModelsResult> {
    const catalog = this.getCatalog({ includeNoTools: true });
    return fetchCustomEndpointModels(payload, catalog.providers);
  }

  async testConnection(payload: {
    provider?: string;
    model?: string;
    api_key?: string;
    base_url?: string;
    service_account_json?: string;
    extra?: Record<string, string>;
    api?: CustomEndpointApi;
    custom_endpoint?: Partial<AgentCustomEndpoint>;
  }): Promise<{ ok: boolean; status?: number; latency_ms: number; reply?: string; error?: string }> {
    const started = Date.now();
    const tmpCredStore = new AgentMemoryCredentialStore();
    const tmpRuntime = await ModelRuntime.create({
      credentials: tmpCredStore,
      modelsPath: null,
      refreshOnCreate: false,
    });

    let cleanupTempSa: (() => void) | undefined;

    try {
      const ep = payload.custom_endpoint;
      const providerId = (payload.provider || ep?.id || "__test__").trim();
      const modelId = (payload.model || ep?.models?.[0]?.id || "").trim();
      if (!modelId) {
        return { ok: false, status: 400, latency_ms: Date.now() - started, error: "缺少模型 ID (model)" };
      }

      const savedProvider = this.config.providers[providerId];
      const savedCustom = this.config.custom_endpoints.find((e) => e.id === providerId);
      const extra = mergeExtraRecords(savedProvider?.extra, payload.extra);
      const authMode = (extra?.auth_mode || "").trim().toLowerCase();
      const isCustom = Boolean(
        ep ||
          payload.api ||
          savedCustom ||
          !this.builtinProviderIds.has(providerId)
      );
      const skipSavedApiKey = providerId === "amazon-bedrock" && authMode === "iam";
      const apiKey = (
        payload.api_key ??
        ep?.api_key ??
        (skipSavedApiKey ? undefined : savedProvider?.api_key) ??
        savedCustom?.api_key ??
        ""
      ).trim();
      const explicitOrSavedBaseUrl = (
        payload.base_url ??
        ep?.base_url ??
        savedProvider?.base_url ??
        savedCustom?.base_url ??
        ""
      )
        .trim()
        .replace(/\/+$/, "");
      // Only fall back to models.dev `api` URL for non-builtin/custom providers so built-in native endpoints are never overwritten.
      const baseUrl = isCustom
        ? explicitOrSavedBaseUrl ||
          (this.catalogProviders[providerId]?.api || "").trim().replace(/\/+$/, "")
        : explicitOrSavedBaseUrl;
      const serviceAccountJson = (
        payload.service_account_json !== undefined
          ? payload.service_account_json
          : savedProvider?.service_account_json || ""
      ).trim();

      let testModel: Model<Api> | undefined;
      let extraRequestEnv: Record<string, string> | undefined;

      if (isCustom) {
        if (!baseUrl) {
          return {
            ok: false,
            status: 400,
            latency_ms: Date.now() - started,
            error: "自定义或未知供应商缺少 base_url",
          };
        }
        const api: CustomEndpointApi =
          payload.api ||
          ep?.api ||
          savedCustom?.api ||
          mapNpmToPiApi(this.catalogProviders[providerId]?.npm);
        tmpRuntime.registerProvider(providerId, {
          baseUrl,
          apiKey: apiKey || "no-key",
          api,
          models: [
            {
              id: modelId,
              name: modelId,
              reasoning: false,
              input: ["text"],
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
              contextWindow: 32000,
              maxTokens: 256,
            },
          ],
        });
        testModel = tmpRuntime.getModel(providerId, modelId);
      } else {
        const mergedCred: AgentProviderCredential = {
          ...(apiKey ? { api_key: apiKey } : {}),
          ...(baseUrl ? { base_url: baseUrl } : {}),
          ...(serviceAccountJson ? { service_account_json: serviceAccountJson } : {}),
          ...(extra ? { extra } : {}),
        };

        let saInfo: { filePath?: string; projectId?: string } | undefined;
        if (
          providerId === "google-vertex" &&
          serviceAccountJson &&
          !(authMode === "api_key" && apiKey)
        ) {
          const parsed = parseGoogleServiceAccountJson(serviceAccountJson);
          if (!parsed.valid) {
            return { ok: false, status: 400, latency_ms: Date.now() - started, error: parsed.error };
          }
          const written = writeTempGoogleVertexServiceAccountFile(
            this.env.dataDir,
            serviceAccountJson
          );
          if ("error" in written) {
            return { ok: false, status: 400, latency_ms: Date.now() - started, error: written.error };
          }
          cleanupTempSa = written.cleanup;
          saInfo = { filePath: written.filePath, projectId: written.projectId };

          const effectiveProject = (extra?.GOOGLE_CLOUD_PROJECT || written.projectId || "").trim();
          if (!effectiveProject) {
            return {
              ok: false,
              status: 400,
              latency_ms: Date.now() - started,
              error: "Google Vertex AI 服务账号模式缺少 Project ID (GOOGLE_CLOUD_PROJECT)",
            };
          }
        }

        if (!hasProviderCredential(providerId, mergedCred)) {
          return {
            ok: false,
            status: 400,
            latency_ms: Date.now() - started,
            error: `供应商 ${providerId} 缺少鉴权凭证`,
          };
        }

        if (providerId === "cloudflare-workers-ai" && !extra?.CLOUDFLARE_ACCOUNT_ID) {
          return {
            ok: false,
            status: 400,
            latency_ms: Date.now() - started,
            error: "Cloudflare Workers AI 缺少 Account ID (CLOUDFLARE_ACCOUNT_ID)",
          };
        }
        if (
          providerId === "cloudflare-ai-gateway" &&
          (!extra?.CLOUDFLARE_ACCOUNT_ID || !extra?.CLOUDFLARE_GATEWAY_ID)
        ) {
          return {
            ok: false,
            status: 400,
            latency_ms: Date.now() - started,
            error: "Cloudflare AI Gateway 缺少 Account ID 或 Gateway ID",
          };
        }

        const built = buildProviderCredential(providerId, mergedCred, saInfo);
        if (built.credential) {
          tmpCredStore.setCredential(providerId, built.credential);
        }
        if (built.bedrockIamEnv) {
          extraRequestEnv = built.bedrockIamEnv;
        }

        if (baseUrl) {
          const injectDummyKey = !apiKey && !NO_DUMMY_API_KEY_PROVIDERS.has(providerId);
          tmpRuntime.registerProvider(providerId, {
            baseUrl,
            ...(injectDummyKey ? { apiKey: "no-key" } : {}),
          });
        }

        testModel = tmpRuntime.getModel(providerId, modelId);
        if (!testModel) {
          const existingModels = tmpRuntime.getModels(providerId);
          if (existingModels.length > 0) {
            const fallback = selectClonedModelTemplate(
              existingModels,
              modelId,
              this.catalogProviders[providerId]?.npm
            );
            const cleanFallback = stripTemplateModelOverrides(fallback);
            testModel = { ...cleanFallback, id: modelId, name: modelId };
          }
        }
      }

      if (!testModel) {
        return {
          ok: false,
          latency_ms: Date.now() - started,
          error: `无法解析测试模型 ${providerId}/${modelId}`,
        };
      }

      const result = await tmpRuntime.completeSimple(
        testModel,
        {
          systemPrompt: "Reply with OK.",
          messages: [
            { role: "user", content: [{ type: "text", text: "ping" }], timestamp: Date.now() },
          ],
        },
        {
          maxTokens: 32,
          signal: AbortSignal.timeout(20_000),
          ...(extraRequestEnv ? { env: extraRequestEnv } : {}),
        }
      );

      if (result.stopReason === "error") {
        return {
          ok: false,
          latency_ms: Date.now() - started,
          error: result.errorMessage || "模型返回错误",
        };
      }

      const reply = result.content
        .filter((c): c is { type: "text"; text: string } => c.type === "text")
        .map((c) => c.text)
        .join("")
        .trim();

      return {
        ok: true,
        latency_ms: Date.now() - started,
        reply: reply || "OK",
      };
    } catch (err) {
      return {
        ok: false,
        latency_ms: Date.now() - started,
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      cleanupTempSa?.();
    }
  }
}
