import type {
  AgentConfig,
  AgentMode,
  ToolMetadataCategory,
  ToolMetadataItem,
} from "../types.js";
import {
  BASH_MODE_EXTRA_TOOLS,
  getToolSpec,
  TOOL_REGISTRY,
  type ToolCategory,
} from "./registry.js";

interface BaseToolDescriptor {
  name: string;
  label: string;
  description: string;
  category: ToolMetadataCategory;
  default_native: boolean;
  default_bash: boolean;
}

const KIND_ORDER: readonly ToolCategory[] = ["native", "ui", "bash"];
const BASH_TOOL_SET = new Set<string>(BASH_MODE_EXTRA_TOOLS);

let cachedBaseDescriptors: BaseToolDescriptor[] | null = null;
let cachedLabelMap: Map<string, string> | null = null;

function ensureCatalogCache(): {
  descriptors: BaseToolDescriptor[];
  labelMap: Map<string, string>;
} {
  if (cachedBaseDescriptors && cachedLabelMap) {
    return { descriptors: cachedBaseDescriptors, labelMap: cachedLabelMap };
  }

  const entries = Object.entries(TOOL_REGISTRY);
  const descriptors: BaseToolDescriptor[] = [];

  for (const kind of KIND_ORDER) {
    for (const [name, spec] of entries) {
      if (spec.kind !== kind) continue;
      descriptors.push({
        name,
        label: spec.label || name,
        description: spec.description || "",
        category: spec.category,
        default_native: spec.defaultNative,
        default_bash: spec.defaultBash,
      });
    }
  }

  const labelMap = new Map<string, string>();
  for (const d of descriptors) {
    labelMap.set(d.name, d.label);
  }

  cachedBaseDescriptors = descriptors;
  cachedLabelMap = labelMap;
  return { descriptors, labelMap };
}

export function getToolLabel(toolName: string): string {
  const { labelMap } = ensureCatalogCache();
  return labelMap.get(toolName) || toolName;
}

export function isToolEnabledForMode(
  toolName: string,
  mode: AgentMode,
  cfg: AgentConfig,
  defaultEnabled?: boolean
): boolean {
  if (mode === "native") {
    if (typeof defaultEnabled === "boolean") {
      return defaultEnabled;
    }
    const spec = getToolSpec(toolName);
    if (spec) return spec.defaultNative;
    return !BASH_TOOL_SET.has(toolName);
  }
  const override = cfg.tools?.bash?.[toolName];
  if (typeof override === "boolean") {
    return override;
  }
  if (typeof defaultEnabled === "boolean") {
    return defaultEnabled;
  }
  const spec = getToolSpec(toolName);
  if (spec) return spec.defaultBash;
  return true;
}

export function getToolsMetadata(cfg: AgentConfig): ToolMetadataItem[] {
  const { descriptors } = ensureCatalogCache();
  return descriptors.map((d) => ({
    ...d,
    enabled_native: isToolEnabledForMode(d.name, "native", cfg, d.default_native),
    enabled_bash: isToolEnabledForMode(d.name, "bash", cfg, d.default_bash),
  }));
}

export function resolveActiveToolNames(
  allToolNames: readonly string[],
  mode: AgentMode,
  cfg: AgentConfig
): string[] {
  return allToolNames.filter((name) => isToolEnabledForMode(name, mode, cfg));
}
