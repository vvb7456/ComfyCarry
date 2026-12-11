// 直接导入 JSON 契约，避免引入 .js 兄弟模块导致 Node 24 原生 TS 单测解析失败
import agentConfigContract from "../../comfycarry/contracts/agent_config.json" with { type: "json" };
import type { AgentDefaultThinking, AgentThinkingLevel, PiThinkingLevel } from "./types.js";

const AGENT_THINKING_CONTRACT = agentConfigContract.thinking;

export const ORDERED_THINKING_LEVELS: readonly string[] = AGENT_THINKING_CONTRACT.ordered_levels;

export const BUDGET_THINKING_LEVELS: readonly string[] = [
  "minimal",
  "low",
  "medium",
  "high",
];

export const DEFAULT_REASONING_THINKING_LEVELS: readonly string[] =
  AGENT_THINKING_CONTRACT.default_reasoning_levels;

export interface ThinkingCapabilities {
  thinking_levels: AgentThinkingLevel[];
  thinking_can_disable: boolean;
}

export interface ThinkingModelLike {
  reasoning?: boolean;
  thinking_levels?: AgentThinkingLevel[];
  thinking_can_disable?: boolean;
}

const KNOWN_LEVEL_ORDER = new Map<string, number>(
  ORDERED_THINKING_LEVELS.map((lvl, idx) => [lvl, idx])
);

const EXCLUDED_ACTIVE_LEVELS = new Set<string>(
  AGENT_THINKING_CONTRACT.excluded_active_levels.map((lvl) => lvl.toLowerCase())
);

const VALID_CONCRETE_THINKING_PATTERN = new RegExp(AGENT_THINKING_CONTRACT.pattern);

const PI_THINKING_LEVELS = new Set<PiThinkingLevel>([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);

export function isConcreteThinkingLevel(value: unknown): value is AgentThinkingLevel {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === "auto") return false;
  return VALID_CONCRETE_THINKING_PATTERN.test(trimmed);
}

export function isAutoThinkingValue(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value !== "string") return false;
  const trimmed = value.trim().toLowerCase();
  return trimmed === "" || trimmed === "auto";
}

export function normalizeThinkingLevels(rawLevels: readonly unknown[]): AgentThinkingLevel[] {
  const seenLower = new Set<string>();
  const collected: Array<{ raw: string; rank: number }> = [];

  for (let i = 0; i < rawLevels.length; i++) {
    const item = rawLevels[i];
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    const lowered = trimmed.toLowerCase();
    if (!trimmed || EXCLUDED_ACTIVE_LEVELS.has(lowered)) continue;
    if (!VALID_CONCRETE_THINKING_PATTERN.test(trimmed)) continue;
    if (seenLower.has(lowered)) continue;
    seenLower.add(lowered);
    const knownRank = KNOWN_LEVEL_ORDER.get(lowered);
    collected.push({
      raw: trimmed,
      rank: knownRank !== undefined ? knownRank : 1000 + i,
    });
  }

  collected.sort((a, b) => a.rank - b.rank);
  return collected.map((c) => c.raw);
}

/**
 * Parse models.dev `reasoning_options` strictly according to its 4 upstream semantics:
 * 1. Contains `{ type: "effort", values: [...] }` -> raw values minus `none`/`off`; `thinking_can_disable` from toggle or `none`/`off`.
 * 2. Contains `{ type: "budget_tokens" }` without `effort` -> `["minimal", "low", "medium", "high"]`; `thinking_can_disable` from toggle.
 * 3. Only `[{ type: "toggle" }]` -> `thinking_levels: []`, `thinking_can_disable: true`.
 * 4. Empty array `[]` (fixed reasoning) -> `thinking_levels: []`, `thinking_can_disable: false`.
 *
 * Returns `undefined` only when `reasoning` is true and `rawOptions` is not an array (i.e. models.dev did not specify `reasoning_options`).
 */
export function parseReasoningOptions(
  reasoning: boolean,
  rawOptions: unknown
): ThinkingCapabilities | undefined {
  if (!reasoning) {
    return { thinking_levels: [], thinking_can_disable: false };
  }
  if (!Array.isArray(rawOptions)) {
    return undefined;
  }
  if (rawOptions.length === 0) {
    return { thinking_levels: [], thinking_can_disable: false };
  }

  let hasToggle = false;
  let hasBudgetTokens = false;
  let hasEffort = false;
  let effortAllowsDisable = false;
  const effortValues: unknown[] = [];

  for (const entry of rawOptions) {
    if (typeof entry === "string") {
      const lowered = entry.trim().toLowerCase();
      if (lowered === "none" || lowered === "off") {
        effortAllowsDisable = true;
      }
      hasEffort = true;
      effortValues.push(entry);
      continue;
    }
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    const entryType = typeof obj.type === "string" ? obj.type.trim().toLowerCase() : "";

    if (entryType === "toggle") {
      hasToggle = true;
      continue;
    }
    if (entryType === "budget_tokens") {
      hasBudgetTokens = true;
      continue;
    }

    const rawVals = Array.isArray(obj.values)
      ? obj.values
      : Array.isArray(obj.levels)
        ? obj.levels
        : undefined;
    if (entryType === "effort" || rawVals !== undefined) {
      if (rawVals && rawVals.length > 0) {
        hasEffort = true;
        for (const v of rawVals) {
          if (typeof v === "string") {
            const lowered = v.trim().toLowerCase();
            if (lowered === "none" || lowered === "off") {
              effortAllowsDisable = true;
            }
          }
          effortValues.push(v);
        }
      }
    }
  }

  if (hasEffort) {
    return {
      thinking_levels: normalizeThinkingLevels(effortValues),
      thinking_can_disable: hasToggle || effortAllowsDisable,
    };
  }
  if (hasBudgetTokens) {
    return {
      thinking_levels: [...BUDGET_THINKING_LEVELS],
      thinking_can_disable: hasToggle,
    };
  }
  if (hasToggle) {
    return {
      thinking_levels: [],
      thinking_can_disable: true,
    };
  }
  return {
    thinking_levels: [],
    thinking_can_disable: false,
  };
}

export function computeThinkingCapabilities(opts: {
  reasoning: boolean;
  reasoningOptions?: unknown;
  snapshotLevels?: readonly unknown[];
  snapshotCanDisable?: boolean;
  piLevels?: readonly unknown[];
  piCanDisable?: boolean;
}): ThinkingCapabilities {
  if (!opts.reasoning) {
    return { thinking_levels: [], thinking_can_disable: false };
  }
  const fromOptions = parseReasoningOptions(true, opts.reasoningOptions);
  if (fromOptions) {
    return fromOptions;
  }
  if (Array.isArray(opts.snapshotLevels)) {
    const normalized = normalizeThinkingLevels(opts.snapshotLevels);
    const canDisable =
      typeof opts.snapshotCanDisable === "boolean"
        ? opts.snapshotCanDisable
        : normalized.length > 0;
    return {
      thinking_levels: normalized,
      thinking_can_disable: canDisable,
    };
  }
  if (Array.isArray(opts.piLevels)) {
    const normalized = normalizeThinkingLevels(opts.piLevels);
    const canDisable =
      typeof opts.piCanDisable === "boolean"
        ? opts.piCanDisable
        : opts.piLevels.some(
            (v) =>
              typeof v === "string" &&
              (v.trim().toLowerCase() === "off" || v.trim().toLowerCase() === "none")
          );
    return {
      thinking_levels: normalized,
      thinking_can_disable: canDisable,
    };
  }
  return {
    thinking_levels: [...DEFAULT_REASONING_THINKING_LEVELS],
    thinking_can_disable: true,
  };
}

export function getAllowedThinkingLevels(model?: ThinkingModelLike): AgentThinkingLevel[] {
  if (!model?.reasoning) {
    return ["off"];
  }
  const levels = Array.isArray(model.thinking_levels)
    ? normalizeThinkingLevels(model.thinking_levels)
    : [...DEFAULT_REASONING_THINKING_LEVELS];
  if (levels.length === 0) {
    if (model.thinking_can_disable === true) {
      return ["off", "on"];
    }
    if (model.thinking_can_disable === false) {
      return [];
    }
    return ["off"];
  }
  const canDisable = model.thinking_can_disable ?? true;
  return [...(canDisable ? ["off"] : []), ...levels];
}

export function getDefaultThinkingLevel(model?: ThinkingModelLike): AgentThinkingLevel {
  if (!model?.reasoning) {
    return "off";
  }
  const levels = Array.isArray(model.thinking_levels)
    ? normalizeThinkingLevels(model.thinking_levels)
    : [...DEFAULT_REASONING_THINKING_LEVELS];

  if (levels.length === 0) {
    if (model.thinking_can_disable === false) {
      return "default";
    }
    if (model.thinking_can_disable === true) {
      return "on";
    }
    return "off";
  }
  if (levels.length === 1) {
    return levels[0];
  }
  return levels[levels.length - 2];
}

export function resolveEffectiveThinkingLevel(opts: {
  requested?: unknown;
  configDefault?: AgentDefaultThinking | unknown;
  model?: ThinkingModelLike;
}): AgentThinkingLevel {
  const model = opts.model;
  const matchAllowed = (candidate: string): AgentThinkingLevel | undefined => {
    if (!model) {
      return candidate;
    }
    const allowed = getAllowedThinkingLevels(model);
    const lowered = candidate.toLowerCase();
    return allowed.find((lvl) => lvl.toLowerCase() === lowered);
  };

  if (typeof opts.requested === "string") {
    const reqLower = opts.requested.trim().toLowerCase();
    if (reqLower === "" || reqLower === "auto") {
      return getDefaultThinkingLevel(model);
    }
  }
  if (isConcreteThinkingLevel(opts.requested)) {
    const matched = matchAllowed(opts.requested.trim());
    return matched ?? getDefaultThinkingLevel(model);
  }
  if (isAutoThinkingValue(opts.configDefault)) {
    return getDefaultThinkingLevel(model);
  }
  if (isConcreteThinkingLevel(opts.configDefault)) {
    const matched = matchAllowed(opts.configDefault.trim());
    return matched ?? getDefaultThinkingLevel(model);
  }
  return getDefaultThinkingLevel(model);
}

/**
 * Adapt any upstream thinking level string to pi-ai / pi-agent-core's native ThinkingLevel union
 * before passing into createAgentSession / session.setThinkingLevel.
 */
export function toPiThinkingLevel(level: string): PiThinkingLevel {
  const lowered = (level || "").trim().toLowerCase();
  if (PI_THINKING_LEVELS.has(lowered as PiThinkingLevel)) {
    return lowered as PiThinkingLevel;
  }
  if (!lowered || lowered === "none" || lowered === "disabled") return "off";
  if (lowered.includes("max") || lowered.includes("ultra")) return "max";
  if (lowered.includes("xhigh") || lowered.includes("extra")) return "xhigh";
  if (lowered.includes("high")) return "high";
  if (lowered.includes("min")) return "minimal";
  if (lowered.includes("low")) return "low";
  return "medium";
}
