import type { RuntimeEnv } from "../config.js";
import { FlaskClient } from "../flask-client.js";
import type {
  AgentConfig,
  AgentMode,
  ToolMetadataCategory,
  ToolMetadataItem,
} from "../types.js";
import { createNativeTools } from "./native-tools.js";
import { BASH_MODE_EXTRA_TOOLS } from "./permissions.js";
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

export const BASH_TOOL_DEFINITIONS: ReadonlyArray<{
  name: (typeof BASH_MODE_EXTRA_TOOLS)[number];
  label: string;
  description: string;
}> = [
  {
    name: "bash",
    label: "终端命令",
    description: "在容器工作目录中执行 Shell 命令，用于环境排查、依赖安装或运维操作。",
  },
  {
    name: "read",
    label: "读取文件",
    description: "读取容器内指定路径的文本文件内容或图片文件。",
  },
  {
    name: "edit",
    label: "编辑文件",
    description: "对容器内已有文本文件执行精确片段替换修改。",
  },
  {
    name: "write",
    label: "写入文件",
    description: "在容器内创建新文件或覆写指定路径的完整文件内容。",
  },
  {
    name: "grep",
    label: "内容搜索",
    description: "按关键词或正则表达式在目录与文件中检索匹配内容。",
  },
  {
    name: "find",
    label: "查找文件",
    description: "按文件名或通配符模式在目录树中查找文件路径。",
  },
];

const NATIVE_TOOL_CATEGORIES: Record<string, ToolMetadataCategory> = {
  // generate
  get_generate_options: "generate",
  get_generate_queue: "generate",
  get_generate_history: "generate",
  view_generated_image: "generate",
  search_prompt_library: "generate",
  translate_prompt: "generate",
  list_wildcards: "generate",
  read_wildcard: "generate",
  write_wildcard: "generate",
  delete_wildcard: "generate",
  // models
  search_civitai_models: "models",
  get_civitai_model: "models",
  list_local_models: "models",
  get_local_model: "models",
  enrich_local_model: "models",
  list_favorites: "models",
  add_favorite: "models",
  remove_favorite: "models",
  // downloads
  check_downloads: "downloads",
  submit_download: "downloads",
  get_downloads: "downloads",
  control_download: "downloads",
  // system
  get_system_hardware: "system",
  get_system_overview: "system",
  get_comfyui_info: "system",
  get_ops_status: "system",
  get_service_logs: "system",
};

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

  for (const t of nativeTools) {
    descriptors.push({
      name: t.name,
      label: t.label || t.name,
      description: t.description || "",
      category: NATIVE_TOOL_CATEGORIES[t.name] || "system",
      default_native: true,
      default_bash: true,
    });
  }

  for (const t of uiTools) {
    descriptors.push({
      name: t.name,
      label: t.label || t.name,
      description: t.description || "",
      category: "ui",
      default_native: true,
      default_bash: true,
    });
  }

  for (const b of BASH_TOOL_DEFINITIONS) {
    descriptors.push({
      name: b.name,
      label: b.label,
      description: b.description,
      category: "bash",
      default_native: false,
      default_bash: true,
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
    return !BASH_TOOL_SET.has(toolName);
  }
  const override = cfg.tools?.bash?.[toolName];
  if (typeof override === "boolean") {
    return override;
  }
  if (typeof defaultEnabled === "boolean") {
    return defaultEnabled;
  }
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
