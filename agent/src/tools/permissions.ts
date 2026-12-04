export type ToolCategory = "native" | "ui" | "bash";

export const BASH_MODE_EXTRA_TOOLS = [
  "bash",
  "read",
  "edit",
  "write",
  "grep",
  "find",
] as const;

export const UI_TOOL_NAMES = [
  "ui_get_context",
  "ui_navigate",
  "ui_generate_set_params",
  "ui_generate_submit",
  "ui_generate_interrupt",
  "ui_refresh_view",
] as const;

export const TAKEOVER_UI_TOOLS = new Set<string>([
  "ui_navigate",
  "ui_generate_set_params",
  "ui_generate_submit",
  "ui_generate_interrupt",
]);

export const MUTATING_TOOLS = new Set<string>([
  "ui_generate_submit",
  "write_wildcard",
  "delete_wildcard",
  "add_favorite",
  "remove_favorite",
  "submit_download",
  "control_download",
  "enrich_local_model",
  "bash",
  "edit",
  "write",
]);

const BASH_TOOL_SET = new Set<string>(BASH_MODE_EXTRA_TOOLS);
const UI_TOOL_SET = new Set<string>(UI_TOOL_NAMES);

export function getToolCategory(toolName: string): ToolCategory {
  if (BASH_TOOL_SET.has(toolName)) return "bash";
  if (UI_TOOL_SET.has(toolName)) return "ui";
  return "native";
}

export function isMutatingTool(toolName: string): boolean {
  return MUTATING_TOOLS.has(toolName);
}

export function isTakeoverTool(toolName: string): boolean {
  return TAKEOVER_UI_TOOLS.has(toolName);
}

export function describeToolAction(toolName: string, args: Record<string, unknown>): string {
  switch (toolName) {
    case "ui_navigate": {
      const target = typeof args.route === "string" ? args.route : typeof args.path === "string" ? args.path : "";
      const tab = typeof args.tab === "string" ? ` (${args.tab})` : "";
      return `AI 正在切换页面${target ? `到 ${target}${tab}` : ""}…`;
    }
    case "ui_generate_set_params":
      return "AI 正在更新生图画布参数…";
    case "ui_generate_submit":
      return args.background ? "AI 正在启动后台连续生图…" : "AI 正在校验并提交生图任务…";
    case "ui_generate_interrupt":
      return "AI 正在中断当前生图任务…";
    case "bash": {
      const cmd = typeof args.command === "string" ? args.command.trim() : "";
      return cmd ? `执行终端命令: ${cmd.slice(0, 80)}` : "执行终端命令";
    }
    case "write":
    case "edit": {
      const p = typeof args.path === "string" ? args.path : "";
      return `${toolName === "write" ? "写入" : "编辑"}文件${p ? `: ${p}` : ""}`;
    }
    case "submit_download": {
      const label =
        typeof args.filename === "string"
          ? args.filename
          : args.model_id
            ? `CivitAI #${args.model_id}`
            : typeof args.url === "string"
              ? args.url.slice(0, 60)
              : "";
      return `提交下载任务${label ? `: ${label}` : ""}`;
    }
    case "control_download":
      return `下载控制 (${String(args.action || "")})`;
    case "write_wildcard":
      return `保存通配符: ${String(args.name || "")}`;
    case "delete_wildcard":
      return `删除通配符: ${String(args.name || "")}`;
    case "add_favorite":
      return `添加模型收藏: ${String(args.name || args.model_id || "")}`;
    case "remove_favorite":
      return `移除模型收藏: ${String(args.fav_key || args.model_id || "")}`;
    case "enrich_local_model":
      return `补全本地模型元数据 #${String(args.local_model_id || "")}`;
    default:
      return `执行工具 ${toolName}`;
  }
}
