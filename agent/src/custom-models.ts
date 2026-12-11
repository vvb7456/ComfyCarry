// 直接导入 JSON 契约，避免引入 .js 兄弟模块导致 Node 24 原生 TS 单测解析失败
import agentConfigContract from "../../comfycarry/contracts/agent_config.json" with { type: "json" };
import type {
  CatalogModel,
  CatalogProvider,
  CustomEndpointApi,
  FetchCustomModelsRequest,
  FetchCustomModelsResult,
  FetchedCustomModel,
} from "./types.js";

const DEFAULT_CUSTOM_API = agentConfigContract.default_custom_api as CustomEndpointApi;

export const VALID_CUSTOM_APIS = new Set<CustomEndpointApi>(
  agentConfigContract.custom_apis as CustomEndpointApi[]
);

const DEFAULT_FETCH_TIMEOUT_MS = 15_000;

// First-party canonical providers should take precedence over multi-vendor aggregators
// when inferring model capabilities by ID.
const FIRST_PARTY_PRIORITY = new Map<string, number>([
  ["openai", 1],
  ["anthropic", 2],
  ["google", 3],
  ["deepseek", 4],
  ["xai", 5],
  ["moonshotai-cn", 6],
  ["moonshotai", 7],
  ["zai", 8],
  ["zhipuai", 9],
  ["minimax-cn", 10],
  ["minimax", 11],
  ["alibaba-cn", 12],
  ["alibaba", 13],
  ["mistral", 14],
  ["xiaomi", 15],
  ["volcengine", 16],
]);

const AGGREGATOR_PROVIDERS = new Set<string>([
  "openrouter",
  "siliconflow",
  "siliconflow-cn",
  "togetherai",
  "fireworks-ai",
  "azure",
  "amazon-bedrock",
  "google-vertex",
  "vercel",
  "cloudflare-workers-ai",
  "huggingface",
  "nvidia",
  "groq",
  "cerebras",
  "perplexity",
]);

export interface CatalogLookupIndex {
  exactById: Map<string, CatalogModel>;
  bySuffix: Map<string, CatalogModel>;
}

export interface ParsedUpstreamModelItem {
  id: string;
  displayName?: string;
  contextWindow?: number;
  maxTokens?: number;
}

function firstPositiveInt(...values: unknown[]): number | undefined {
  for (const val of values) {
    const n = typeof val === "number" ? val : typeof val === "string" && val.trim() ? Number(val) : NaN;
    if (Number.isFinite(n) && n > 0) {
      return Math.round(n);
    }
  }
  return undefined;
}

export function normalizeCustomApi(api?: unknown): CustomEndpointApi {
  if (typeof api === "string" && VALID_CUSTOM_APIS.has(api as CustomEndpointApi)) {
    return api as CustomEndpointApi;
  }
  return DEFAULT_CUSTOM_API;
}

export function validateBaseUrl(raw?: unknown): URL | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!parsed.hostname) return null;
    parsed.hash = "";
    return parsed;
  } catch {
    return null;
  }
}

export function buildCustomModelsUrls(parsedUrl: URL, api: CustomEndpointApi): string[] {
  const cleanPath = parsedUrl.pathname.replace(/\/+$/, "");
  const withPath = (nextPath: string): string => {
    const u = new URL(parsedUrl.toString());
    u.pathname = nextPath || "/";
    u.hash = "";
    return u.toString();
  };

  if (/\/models$/i.test(cleanPath)) {
    return [withPath(cleanPath)];
  }

  if (api === "google-generative-ai") {
    return [withPath(`${cleanPath}/models`)];
  }

  if (api === "anthropic-messages") {
    if (/\/v\d+$/i.test(cleanPath)) {
      return [withPath(`${cleanPath}/models`)];
    }
    return [withPath(`${cleanPath}/v1/models`), withPath(`${cleanPath}/models`)];
  }

  // openai-completions / openai-responses
  if (/\/v\d+[a-z0-9_-]*$/i.test(cleanPath)) {
    return [withPath(`${cleanPath}/models`)];
  }
  return [withPath(`${cleanPath}/v1/models`), withPath(`${cleanPath}/models`)];
}

export function buildCustomModelsHeaders(
  api: CustomEndpointApi,
  apiKey?: string
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  const key = typeof apiKey === "string" ? apiKey.trim() : "";

  if (api === "google-generative-ai") {
    if (key) {
      headers["x-goog-api-key"] = key;
    }
  } else if (api === "anthropic-messages") {
    headers["anthropic-version"] = "2023-06-01";
    if (key) {
      headers["x-api-key"] = key;
    }
  } else {
    if (key) {
      headers.Authorization = `Bearer ${key}`;
    }
  }
  return headers;
}

function firstNonEmptyString(...values: unknown[]): string {
  for (const v of values) {
    if (typeof v === "string") {
      const trimmed = v.trim();
      if (trimmed) return trimmed;
    }
  }
  return "";
}

function stripModelsPrefix(rawId: string): string {
  return rawId.replace(/^models\//i, "").trim();
}

export function parseUpstreamModelsPayload(
  payload: unknown
): ParsedUpstreamModelItem[] | { error: string } {
  let rawItems: unknown[] | null = null;
  if (Array.isArray(payload)) {
    rawItems = payload;
  } else if (payload && typeof payload === "object") {
    const obj = payload as Record<string, unknown>;
    if (Array.isArray(obj.data)) {
      rawItems = obj.data;
    } else if (Array.isArray(obj.models)) {
      rawItems = obj.models;
    }
  }

  if (!rawItems) {
    return { error: "无法解析上游模型列表响应（期望 data/models 数组或顶层数组）" };
  }

  const seen = new Set<string>();
  const results: ParsedUpstreamModelItem[] = [];

  for (const item of rawItems) {
    let id = "";
    let displayName: string | undefined;
    let contextWindow: number | undefined;
    let maxTokens: number | undefined;

    if (typeof item === "string") {
      id = stripModelsPrefix(item.trim());
    } else if (item && typeof item === "object") {
      const rec = item as Record<string, unknown>;
      const rawId = firstNonEmptyString(rec.id, rec.name, rec.model);
      id = stripModelsPrefix(rawId);
      const rawDisplay = firstNonEmptyString(rec.display_name, rec.displayName, rec.name);
      if (rawDisplay && rawDisplay !== id && rawDisplay !== `models/${id}`) {
        displayName = rawDisplay;
      }
      const limitObj = rec.limit && typeof rec.limit === "object" ? (rec.limit as Record<string, unknown>) : undefined;
      const topProv =
        rec.top_provider && typeof rec.top_provider === "object"
          ? (rec.top_provider as Record<string, unknown>)
          : undefined;
      contextWindow = firstPositiveInt(
        rec.context_window,
        rec.context_length,
        rec.max_context_length,
        rec.max_model_len,
        rec.inputTokenLimit,
        rec.input_token_limit,
        limitObj?.context,
        topProv?.context_length
      );
      maxTokens = firstPositiveInt(
        rec.max_tokens,
        rec.max_output_tokens,
        rec.outputTokenLimit,
        rec.output_token_limit,
        limitObj?.output,
        topProv?.max_completion_tokens
      );
    }

    if (!id || seen.has(id)) continue;
    seen.add(id);
    results.push({
      id,
      ...(displayName ? { displayName } : {}),
      ...(contextWindow ? { contextWindow } : {}),
      ...(maxTokens ? { maxTokens } : {}),
    });
  }

  return results;
}

export function buildCatalogLookupIndex(providers: readonly CatalogProvider[]): CatalogLookupIndex {
  const sorted = providers
    .filter((p) => !p.is_custom)
    .slice()
    .sort((a, b) => {
      const aggA = AGGREGATOR_PROVIDERS.has(a.id) ? 1 : 0;
      const aggB = AGGREGATOR_PROVIDERS.has(b.id) ? 1 : 0;
      if (aggA !== aggB) return aggA - aggB;
      const pa = FIRST_PARTY_PRIORITY.get(a.id) ?? 500;
      const pb = FIRST_PARTY_PRIORITY.get(b.id) ?? 500;
      if (pa !== pb) return pa - pb;
      return a.id.localeCompare(b.id);
    });

  const exactById = new Map<string, CatalogModel>();
  const bySuffix = new Map<string, CatalogModel>();

  for (const provider of sorted) {
    for (const model of provider.models) {
      const lowerId = model.id.toLowerCase();
      if (!exactById.has(lowerId)) {
        exactById.set(lowerId, model);
      }
      const slashIdx = lowerId.lastIndexOf("/");
      if (slashIdx !== -1) {
        const suffix = lowerId.slice(slashIdx + 1);
        if (suffix && !bySuffix.has(suffix)) {
          bySuffix.set(suffix, model);
        }
      }
    }
  }

  return { exactById, bySuffix };
}

export function inferModelCapabilities(
  item: ParsedUpstreamModelItem,
  index: CatalogLookupIndex
): FetchedCustomModel {
  const lowerId = item.id.toLowerCase();
  const slashIdx = lowerId.lastIndexOf("/");
  const suffix = slashIdx !== -1 ? lowerId.slice(slashIdx + 1) : "";

  const matched =
    index.exactById.get(lowerId) ??
    (suffix ? index.exactById.get(suffix) : undefined) ??
    index.bySuffix.get(lowerId) ??
    (suffix ? index.bySuffix.get(suffix) : undefined);

  if (matched) {
    return {
      id: item.id,
      name: item.displayName || matched.name || item.id,
      reasoning: matched.reasoning,
      vision: matched.vision,
      tool_call: matched.tool_call,
      context_window: item.contextWindow ?? matched.context_window,
      max_tokens: item.maxTokens ?? matched.max_tokens,
      thinking_levels: matched.thinking_levels,
      ...(typeof matched.thinking_can_disable === "boolean"
        ? { thinking_can_disable: matched.thinking_can_disable }
        : {}),
    };
  }

  return {
    id: item.id,
    name: item.displayName || item.id,
    reasoning: false,
    vision: false,
    tool_call: true,
    ...(item.contextWindow ? { context_window: item.contextWindow } : {}),
    ...(item.maxTokens ? { max_tokens: item.maxTokens } : {}),
  };
}

function extractUpstreamErrorDetail(rawText: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) return "";
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (parsed && typeof parsed === "object") {
      const errField = parsed.error;
      if (typeof errField === "string" && errField.trim()) {
        return errField.trim().slice(0, 300);
      }
      if (errField && typeof errField === "object") {
        const msg = (errField as Record<string, unknown>).message;
        if (typeof msg === "string" && msg.trim()) {
          return msg.trim().slice(0, 300);
        }
      }
      if (typeof parsed.message === "string" && parsed.message.trim()) {
        return parsed.message.trim().slice(0, 300);
      }
    }
  } catch {
    // Not JSON; fall through to raw text snippet
  }
  return trimmed.slice(0, 300);
}

function formatFetchError(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === "TimeoutError" || err.name === "AbortError") {
      return "请求上游模型列表超时（15s）";
    }
    const cause = (err as Error & { cause?: unknown }).cause;
    if (cause instanceof Error && cause.message) {
      return `${err.message}: ${cause.message}`;
    }
    return err.message;
  }
  return String(err);
}

export async function fetchCustomEndpointModels(
  req: FetchCustomModelsRequest,
  providers: readonly CatalogProvider[],
  options?: { timeoutMs?: number }
): Promise<FetchCustomModelsResult> {
  const parsedUrl = validateBaseUrl(req.base_url);
  if (!parsedUrl) {
    return {
      ok: false,
      status: 400,
      error: "Invalid base_url",
      error_key: "agent.config.custom.invalid_base_url",
    };
  }

  const api = normalizeCustomApi(req.api);
  const candidateUrls = buildCustomModelsUrls(parsedUrl, api);
  const headers = buildCustomModelsHeaders(api, req.api_key);
  const signal = AbortSignal.timeout(options?.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS);

  try {
    let finalUrl = candidateUrls[0];
    let resp: Response | undefined;

    for (let i = 0; i < candidateUrls.length; i++) {
      finalUrl = candidateUrls[i];
      resp = await fetch(finalUrl, {
        method: "GET",
        headers,
        signal,
      });
      if (resp.status === 404 && i < candidateUrls.length - 1) {
        try {
          await resp.body?.cancel();
        } catch {
          // ignore
        }
        continue;
      }
      break;
    }

    if (!resp) {
      return { ok: false, status: 502, error: "未能向上游发起请求" };
    }

    const rawText = await resp.text();
    if (!resp.ok) {
      const detail = extractUpstreamErrorDetail(rawText);
      return {
        ok: false,
        status: 502,
        error: `上游返回 HTTP ${resp.status}${detail ? `: ${detail}` : ""}`,
      };
    }

    let json: unknown;
    try {
      json = JSON.parse(rawText);
    } catch {
      return { ok: false, status: 502, error: "上游响应不是有效的 JSON" };
    }

    const parsed = parseUpstreamModelsPayload(json);
    if (!Array.isArray(parsed)) {
      return { ok: false, status: 502, error: parsed.error };
    }

    const lookup = buildCatalogLookupIndex(providers);
    const models = parsed.map((item) => inferModelCapabilities(item, lookup));

    return {
      ok: true,
      url: finalUrl,
      models,
    };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: formatFetchError(err),
    };
  }
}
