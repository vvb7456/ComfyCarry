import type { RuntimeEnv } from "../config.js";
import { FlaskClient } from "../flask-client.js";
import type {
  AgentConfig,
  AgentMode,
  ToolMetadataCategory,
  ToolMetadataItem,
} from "../types.js";
import { createNativeTools } from "./native-tools.js";
import { BASH_MODE_EXTRA_TOOLS, getToolSpec, TOOL_REGISTRY } from "./registry.js";
import { createUiTools } from "./ui-tools.js";

interface BaseToolDescriptor {
  name: string;
  label: string;
  description: string;
  category: ToolMetadataCategory;
  default_native: boolean;
  default_bash: boolean;
}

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

  const dummyFlask = new FlaskClient({
    flaskBaseUrl: "http://127.0.0.1:5000",
    internalToken: "",
  } as RuntimeEnv);
  const dummyDispatch = async () => ({ ok: false, error: "not executable in metadata context" });

  const nativeTools = createNativeTools(dummyFlask);
  const uiTools = createUiTools(dummyDispatch);

  const descriptors: BaseToolDescriptor[] = [];

  for (const t of [...nativeTools, ...uiTools]) {
    const spec = getToolSpec(t.name);
    descriptors.push({
      name: t.name,
      label: spec?.label || t.label || t.name,
      description: spec?.description || t.description || "",
      category: spec?.category ?? "system",
      default_native: spec?.defaultNative ?? true,
      default_bash: spec?.defaultBash ?? true,
    });
  }

  for (const name of BASH_MODE_EXTRA_TOOLS) {
    const spec = TOOL_REGISTRY[name];
    descriptors.push({
      name,
      label: spec?.label || name,
      description: spec?.description || "",
      category: spec?.category ?? "bash",
      default_native: spec?.defaultNative ?? false,
      default_bash: spec?.defaultBash ?? true,
    });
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
  if (mode === "default") {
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
    enabled_native: isToolEnabledForMode(d.name, "default", cfg, d.default_native),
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
