import type { Api, Model } from "@earendil-works/pi-ai";
import type { SnapshotModel, SnapshotProvider } from "./models-dev.js";
import { computeThinkingCapabilities } from "./thinking.js";
import type {
  AgentThinkingLevel,
  CatalogModel,
  CustomEndpointApi,
  PiThinkingLevel,
} from "./types.js";

// Providers where injecting a dummy apiKey="no-key" breaks native ADC / IAM auth paths.
export const NO_DUMMY_API_KEY_PROVIDERS = new Set<string>(["google-vertex", "amazon-bedrock"]);

export interface CatalogCacheFile {
  schema_version?: number;
  updated_at: string;
  providers: Record<string, SnapshotProvider>;
}

export function resolveThinkingLevelMap(opts: {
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

export function buildRegisteredProviderModel(opts: {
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

export function buildCatalogModelFromSnapshot(providerId: string, mdModel: SnapshotModel): CatalogModel {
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

export function mapNpmToPiApi(npm?: string): CustomEndpointApi {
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

export function buildClonedThinkingLevelMap(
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

export function stripTemplateModelOverrides(template: Model<Api>): Model<Api> {
  const cloned = { ...template } as Model<Api> & {
    thinkingLevelMap?: unknown;
    compat?: unknown;
  };
  delete cloned.thinkingLevelMap;
  delete cloned.compat;
  return cloned;
}

export function mergeExtraRecords(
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

