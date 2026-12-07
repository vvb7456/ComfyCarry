import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  getGoogleVertexServiceAccountPath,
  hasProviderCredential,
  parseGoogleServiceAccountJson,
  syncGoogleVertexServiceAccountFile,
} from "./credentials.js";
import { isConcreteThinkingLevel, normalizeThinkingLevels } from "./thinking.js";

export {
  getGoogleVertexServiceAccountPath,
  hasProviderCredential,
  parseGoogleServiceAccountJson,
  syncGoogleVertexServiceAccountFile,
};
import type {
  AgentConfig,
  AgentCustomEndpoint,
  AgentCustomModel,
  AgentDefaultThinking,
  AgentMode,
  AgentQueueMode,
  AgentThinkingLevel,
  AgentUiConfig,
  CustomEndpointApi,
} from "./types.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface RuntimeEnv {
  host: string;
  port: number;
  internalToken: string;
  flaskBaseUrl: string;
  workspaceRoot: string;
  dataDir: string;
  bundleDir: string;
  modelsDevUrl: string;
  uiToolTimeoutMs: number;
  uiReconnectGraceMs: number;
  maxToolOutputChars: number;
  finishedRunRetentionMs?: number;
  liveSessionIdleTtlMs?: number;
}

const VALID_MODES = new Set<AgentMode>(["default", "bash"]);
const VALID_SEND_KEYS = new Set<NonNullable<AgentUiConfig["send_key"]>>(["enter", "ctrl_enter"]);
const VALID_WINDOW_SIZES = new Set<NonNullable<AgentUiConfig["window_size"]>>([
  "compact",
  "standard",
  "wide",
]);
const VALID_FONT_SIZES = new Set<NonNullable<AgentUiConfig["font_size"]>>([
  "sm",
  "md",
  "lg",
]);
const VALID_CUSTOM_APIS = new Set<CustomEndpointApi>([
  "openai-completions",
  "openai-responses",
  "anthropic-messages",
  "google-generative-ai",
]);

export function resolveBundleDir(): string {
  // When bundled to comfycarry/agent/server.mjs, __dirname IS comfycarry/agent.
  // When running from source agent/src/, fallback to ../assets.
  if (fs.existsSync(path.join(__dirname, "models_snapshot.json"))) {
    return __dirname;
  }
  const srcAssets = path.resolve(__dirname, "..", "assets");
  if (fs.existsSync(path.join(srcAssets, "models_snapshot.json"))) {
    return srcAssets;
  }
  return __dirname;
}

export function loadRuntimeEnv(): RuntimeEnv {
  const workspaceRoot = (process.env.WORKSPACE_ROOT || "/workspace").trim() || "/workspace";
  const dataDir =
    (process.env.AGENT_DATA_DIR || "").trim() ||
    path.join(workspaceRoot, ".Pi_Agent");
  const portRaw = Number(process.env.AGENT_PORT || "15001");
  const port = Number.isFinite(portRaw) && portRaw >= 0 && portRaw <= 65535 ? portRaw : 15001;
  const flaskBaseUrl = (process.env.FLASK_BASE_URL || "http://127.0.0.1:5000")
    .trim()
    .replace(/\/+$/, "");

  return {
    host: (process.env.AGENT_HOST || "127.0.0.1").trim() || "127.0.0.1",
    port,
    internalToken: (process.env.AGENT_INTERNAL_TOKEN || "").trim(),
    flaskBaseUrl,
    workspaceRoot,
    dataDir,
    bundleDir: resolveBundleDir(),
    modelsDevUrl: (process.env.MODELS_DEV_URL || "https://models.dev/api.json").trim(),
    uiToolTimeoutMs: Math.max(1000, Number(process.env.AGENT_UI_TOOL_TIMEOUT_MS || "15000") || 15000),
    uiReconnectGraceMs: Math.max(
      200,
      Number(process.env.AGENT_UI_RECONNECT_GRACE_MS || "7000") || 7000
    ),
    maxToolOutputChars: Math.max(
      1000,
      Number(process.env.AGENT_MAX_TOOL_OUTPUT_CHARS || "16000") || 16000
    ),
  };
}

export function defaultAgentConfig(): AgentConfig {
  return {
    providers: {},
    custom_endpoints: [],
    default_provider: "",
    default_model: "",
    default_thinking: "auto",
    default_mode: "default",
    bash_confirm: true,
    queue_mode: "steer",
    auto_compaction: true,
    prompts: { native: "", bash: "" },
    tools: { native: {}, bash: {} },
  };
}

export function normalizeMode(value: unknown, fallback: AgentMode = "default"): AgentMode {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (trimmed === "native") return "default";
  if (trimmed === "full") return "bash";
  return VALID_MODES.has(trimmed as AgentMode) ? (trimmed as AgentMode) : fallback;
}

export function normalizeQueueMode(
  value: unknown,
  fallback: AgentQueueMode = "steer"
): AgentQueueMode {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (trimmed === "steer" || trimmed === "followUp") return trimmed;
  return fallback;
}

function normalizeUiConfig(raw: unknown): AgentUiConfig | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined;
  }
  const obj = raw as Record<string, unknown>;
  const out: AgentUiConfig = {};
  if (typeof obj.send_key === "string") {
    const sendKey = obj.send_key.trim();
    if (VALID_SEND_KEYS.has(sendKey as NonNullable<AgentUiConfig["send_key"]>)) {
      out.send_key = sendKey as AgentUiConfig["send_key"];
    }
  }
  if (typeof obj.sound_enabled === "boolean") {
    out.sound_enabled = obj.sound_enabled;
  }
  if (typeof obj.notify_enabled === "boolean") {
    out.notify_enabled = obj.notify_enabled;
  }
  if (typeof obj.window_size === "string") {
    const windowSize = obj.window_size.trim();
    if (VALID_WINDOW_SIZES.has(windowSize as NonNullable<AgentUiConfig["window_size"]>)) {
      out.window_size = windowSize as AgentUiConfig["window_size"];
    }
  }
  if (typeof obj.font_size === "string") {
    const fontSize = obj.font_size.trim();
    if (VALID_FONT_SIZES.has(fontSize as NonNullable<AgentUiConfig["font_size"]>)) {
      out.font_size = fontSize as AgentUiConfig["font_size"];
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function normalizeThinking(
  value: unknown,
  fallback: AgentThinkingLevel = "off"
): AgentThinkingLevel {
  return isConcreteThinkingLevel(value) ? value.trim() : fallback;
}

export function normalizeDefaultThinking(
  value: unknown,
  fallback: AgentDefaultThinking = "auto"
): AgentDefaultThinking {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "string") return fallback;
  const cleaned = value.trim();
  if (cleaned === "" || cleaned === "auto") return cleaned;
  return isConcreteThinkingLevel(cleaned) ? cleaned : fallback;
}

function normalizeToolOverrides(raw: unknown): Record<string, boolean> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const out: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const name = k.trim();
    if (!name || typeof v !== "boolean") continue;
    out[name] = v;
  }
  return out;
}

export function normalizeAgentConfig(raw: unknown): AgentConfig {
  const base = defaultAgentConfig();
  if (!raw || typeof raw !== "object") {
    return base;
  }
  const obj = raw as Record<string, unknown>;

  const providers: AgentConfig["providers"] = {};
  if (obj.providers && typeof obj.providers === "object" && !Array.isArray(obj.providers)) {
    for (const [pid, val] of Object.entries(obj.providers as Record<string, unknown>)) {
      const cleanId = pid.trim();
      if (!cleanId || !val || typeof val !== "object") continue;
      const pv = val as Record<string, unknown>;
      const apiKey = typeof pv.api_key === "string" ? pv.api_key.trim() : undefined;
      const baseUrl = typeof pv.base_url === "string" ? pv.base_url.trim().replace(/\/+$/, "") : undefined;
      const serviceAccountJson =
        typeof pv.service_account_json === "string" && pv.service_account_json.trim()
          ? pv.service_account_json.trim()
          : undefined;
      let extra: Record<string, string> | undefined;
      if (pv.extra && typeof pv.extra === "object" && !Array.isArray(pv.extra)) {
        const cleanedExtra: Record<string, string> = {};
        for (const [ek, ev] of Object.entries(pv.extra as Record<string, unknown>)) {
          const key = ek.trim();
          if (!key || typeof ev !== "string") continue;
          const val = ev.trim();
          if (!val) continue;
          cleanedExtra[key] = val;
        }
        if (Object.keys(cleanedExtra).length > 0) {
          extra = cleanedExtra;
        }
      }
      const disabledModels: string[] = [];
      if (Array.isArray(pv.disabled_models)) {
        const seen = new Set<string>();
        for (const item of pv.disabled_models) {
          if (typeof item !== "string") continue;
          const mid = item.trim();
          if (!mid || seen.has(mid)) continue;
          seen.add(mid);
          disabledModels.push(mid);
        }
      }
      providers[cleanId] = {
        ...(apiKey ? { api_key: apiKey } : {}),
        ...(baseUrl ? { base_url: baseUrl } : {}),
        ...(serviceAccountJson ? { service_account_json: serviceAccountJson } : {}),
        ...(extra ? { extra } : {}),
        disabled_models: disabledModels,
      };
    }
  }

  const customEndpoints: AgentCustomEndpoint[] = [];
  if (Array.isArray(obj.custom_endpoints)) {
    const seenIds = new Set<string>();
    for (const item of obj.custom_endpoints) {
      if (!item || typeof item !== "object") continue;
      const ep = item as Record<string, unknown>;
      const id = typeof ep.id === "string" ? ep.id.trim() : "";
      const baseUrl = typeof ep.base_url === "string" ? ep.base_url.trim().replace(/\/+$/, "") : "";
      if (!id || !baseUrl || seenIds.has(id)) continue;
      seenIds.add(id);
      const api: CustomEndpointApi =
        typeof ep.api === "string" && VALID_CUSTOM_APIS.has(ep.api as CustomEndpointApi)
          ? (ep.api as CustomEndpointApi)
          : "openai-completions";
      const models: AgentCustomModel[] = [];
      if (Array.isArray(ep.models)) {
        for (const m of ep.models) {
          if (!m || typeof m !== "object") continue;
          const mo = m as Record<string, unknown>;
          const mid = typeof mo.id === "string" ? mo.id.trim() : "";
          if (!mid) continue;
          const thinkingLevels = Array.isArray(mo.thinking_levels)
            ? normalizeThinkingLevels(mo.thinking_levels)
            : undefined;
          models.push({
            id: mid,
            name: typeof mo.name === "string" && mo.name.trim() ? mo.name.trim() : mid,
            enabled: mo.enabled !== false,
            reasoning: Boolean(mo.reasoning),
            vision: Boolean(mo.vision),
            tool_call: mo.tool_call !== false,
            context_window: Number(mo.context_window) > 0 ? Number(mo.context_window) : 128000,
            max_tokens: Number(mo.max_tokens) > 0 ? Number(mo.max_tokens) : 8192,
            ...(thinkingLevels && thinkingLevels.length > 0 ? { thinking_levels: thinkingLevels } : {}),
          });
        }
      }
      customEndpoints.push({
        id,
        name: typeof ep.name === "string" && ep.name.trim() ? ep.name.trim() : id,
        api,
        base_url: baseUrl,
        api_key: typeof ep.api_key === "string" ? ep.api_key.trim() : "",
        models,
      });
    }
  }

  const rawPrompts =
    obj.prompts && typeof obj.prompts === "object" && !Array.isArray(obj.prompts)
      ? (obj.prompts as Record<string, unknown>)
      : {};
  const prompts = {
    native: typeof rawPrompts.native === "string" && rawPrompts.native.trim() ? rawPrompts.native : "",
    bash: typeof rawPrompts.bash === "string" && rawPrompts.bash.trim() ? rawPrompts.bash : "",
  };

  const rawTools =
    obj.tools && typeof obj.tools === "object" && !Array.isArray(obj.tools)
      ? (obj.tools as Record<string, unknown>)
      : {};
  const tools = {
    native: {},
    bash: normalizeToolOverrides(rawTools.bash),
  };

  const ui = normalizeUiConfig(obj.ui);

  return {
    providers,
    custom_endpoints: customEndpoints,
    default_provider: typeof obj.default_provider === "string" ? obj.default_provider.trim() : "",
    default_model: typeof obj.default_model === "string" ? obj.default_model.trim() : "",
    default_thinking: normalizeDefaultThinking(obj.default_thinking, "auto"),
    default_mode: normalizeMode(obj.default_mode, "default"),
    bash_confirm: typeof obj.bash_confirm === "boolean" ? obj.bash_confirm : true,
    queue_mode: normalizeQueueMode(obj.queue_mode, "steer"),
    auto_compaction: typeof obj.auto_compaction === "boolean" ? obj.auto_compaction : true,
    prompts,
    tools,
    ...(ui ? { ui } : {}),
  };
}

export async function bootstrapConfigFromFlask(
  env: RuntimeEnv,
  onConfig: (cfg: AgentConfig) => Promise<void>,
  signal?: AbortSignal,
  fallbackRetryMs = 15_000,
  initialDelays: readonly number[] = [200, 500, 1000, 2000, 3000]
): Promise<void> {
  if (!env.flaskBaseUrl) return;
  let attempt = 0;
  while (!signal?.aborted) {
    try {
      const headers: Record<string, string> = { Accept: "application/json" };
      if (env.internalToken) {
        headers["X-Agent-Internal-Token"] = env.internalToken;
      }
      const resp = await fetch(`${env.flaskBaseUrl}/api/agent/internal/config`, {
        method: "GET",
        headers,
        signal: AbortSignal.any(
          signal ? [signal, AbortSignal.timeout(4000)] : [AbortSignal.timeout(4000)]
        ),
      });
      if (signal?.aborted) {
        await resp.body?.cancel().catch(() => {});
        return;
      }
      if (resp.ok) {
        const data = (await resp.json()) as Record<string, unknown>;
        if (signal?.aborted) return;
        const rawCfg =
          data && typeof data === "object" && "config" in data && data.config && typeof data.config === "object"
            ? data.config
            : data;
        await onConfig(normalizeAgentConfig(rawCfg));
        return;
      }
      await resp.body?.cancel().catch(() => {});
    } catch {
      // Retry silently while Flask finishes booting
    }
    if (signal?.aborted) return;
    const waitMs = attempt < initialDelays.length ? initialDelays[attempt] : fallbackRetryMs;
    attempt += 1;
    await new Promise<void>((resolve) => {
      const onAbort = () => {
        clearTimeout(t);
        resolve();
      };
      const t = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, waitMs);
      t.unref();
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
}
