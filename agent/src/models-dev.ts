// 直接导入 JSON 契约，避免引入 .js 兄弟模块导致 Node 24 原生 TS 单测解析失败
import agentConfigContract from "../../comfycarry/contracts/agent_config.json" with { type: "json" };
import type { ThinkingCapabilities } from "./thinking.js";

const AGENT_MODEL_DEFAULTS = agentConfigContract.model_defaults;
import type { AgentThinkingLevel } from "./types.js";

export const CATALOG_SCHEMA_VERSION = 2;

export const NON_CHAT_TYPES = new Set([
  "image",
  "embedding",
  "video",
  "transcription",
  "speech",
  "reranking",
]);

// OAuth-only providers not yet supported via OAuth login flow are hidden from the catalog.
export const HIDDEN_PROVIDERS = new Set<string>(["openai-codex"]);

export interface ModelsDevRawModel {
  id?: string;
  name?: string;
  type?: string;
  status?: string;
  tool_call?: boolean;
  reasoning?: boolean;
  reasoning_options?: unknown;
  modalities?: { input?: string[]; output?: string[] };
  limit?: { context?: number; output?: number };
}

export interface ModelsDevRawProvider {
  id?: string;
  name?: string;
  npm?: string;
  api?: string;
  doc?: string;
  env?: string[];
  models?: Record<string, ModelsDevRawModel>;
}

export interface SnapshotModel {
  id: string;
  name: string;
  tool_call: boolean;
  reasoning: boolean;
  thinking_levels?: AgentThinkingLevel[];
  thinking_can_disable?: boolean;
  deprecated?: boolean;
  vision: boolean;
  context_window: number;
  max_tokens: number;
}

export interface SnapshotProvider {
  id: string;
  name: string;
  npm?: string;
  api?: string;
  doc?: string;
  env?: string[];
  models: Record<string, SnapshotModel>;
}

export function isAllowedCatalogModel(providerId: string, modelId: string): boolean {
  // @google/genai Vertex SDK only handles native Gemini models, not Model Garden third-party endpoints.
  if (providerId === "google-vertex") {
    return modelId.toLowerCase().startsWith("gemini");
  }
  return true;
}

export function normalizeModelsDevProvider(
  pid: string,
  pv: ModelsDevRawProvider | undefined,
  parseReasoning: (reasoning: boolean, rawOptions: unknown) => ThinkingCapabilities | undefined
): SnapshotProvider | undefined {
  if (!pv || typeof pv !== "object") return undefined;
  if (HIDDEN_PROVIDERS.has(pid)) return undefined;
  const models: Record<string, SnapshotModel> = {};
  for (const [mid, mv] of Object.entries(pv.models || {})) {
    if (!mv || typeof mv !== "object") continue;
    if (mv.type && NON_CHAT_TYPES.has(String(mv.type))) continue;
    const modelId = mv.id || mid;
    if (!isAllowedCatalogModel(pid, modelId)) continue;
    const inputMods = Array.isArray(mv.modalities?.input) ? mv.modalities.input : ["text"];
    const outputMods = Array.isArray(mv.modalities?.output) ? mv.modalities.output : ["text"];
    if (!outputMods.includes("text")) continue;
    const reasoning = Boolean(mv.reasoning);
    const deprecated = mv.status === "deprecated";
    const parsedThinking = reasoning ? parseReasoning(true, mv.reasoning_options) : undefined;
    models[mid] = {
      id: modelId,
      name: mv.name || mid,
      tool_call: mv.tool_call !== false,
      reasoning,
      ...(parsedThinking
        ? {
            thinking_levels: parsedThinking.thinking_levels,
            thinking_can_disable: parsedThinking.thinking_can_disable,
          }
        : {}),
      ...(deprecated ? { deprecated: true } : {}),
      vision: inputMods.includes("image"),
      context_window: Number(mv.limit?.context) || AGENT_MODEL_DEFAULTS.context_window,
      max_tokens: Number(mv.limit?.output) || AGENT_MODEL_DEFAULTS.max_tokens,
    };
  }
  if (Object.keys(models).length === 0) return undefined;
  return {
    id: pv.id || pid,
    name: pv.name || pid,
    npm: pv.npm || "",
    api: pv.api || "",
    doc: pv.doc || "",
    env: Array.isArray(pv.env) ? pv.env : [],
    models,
  };
}

export function normalizeModelsDevRaw(
  raw: Record<string, ModelsDevRawProvider>,
  parseReasoning: (reasoning: boolean, rawOptions: unknown) => ThinkingCapabilities | undefined,
  options?: {
    providerIds?: readonly string[];
    keepProvider?: (pid: string, pv: ModelsDevRawProvider) => boolean;
  }
): Record<string, SnapshotProvider> {
  const providers: Record<string, SnapshotProvider> = {};
  const entries: Array<[string, ModelsDevRawProvider | undefined]> = options?.providerIds
    ? options.providerIds.map((pid) => [pid, raw[pid]])
    : Object.entries(raw);

  for (const [pid, pv] of entries) {
    if (!pv || typeof pv !== "object") continue;
    if (options?.keepProvider && !options.keepProvider(pid, pv)) continue;
    const normalized = normalizeModelsDevProvider(pid, pv, parseReasoning);
    if (normalized) {
      providers[pid] = normalized;
    }
  }
  return providers;
}
