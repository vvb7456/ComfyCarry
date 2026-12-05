import { isDangerousCommand } from "./dangerous-command.js";
import {
  BASH_MODE_EXTRA_TOOLS,
  getToolSpec,
  UI_TOOL_NAMES,
  type ToolCategory,
} from "./registry.js";

export { BASH_MODE_EXTRA_TOOLS, UI_TOOL_NAMES, type ToolCategory };

export function getToolCategory(toolName: string): ToolCategory {
  return getToolSpec(toolName)?.kind ?? "native";
}

export function requiresConfirmation(toolName: string, args: Record<string, unknown> = {}): boolean {
  if (toolName === "bash") {
    const cmd = typeof args.command === "string" ? args.command : "";
    return isDangerousCommand(cmd);
  }
  const destructive = getToolSpec(toolName)?.destructive;
  return typeof destructive === "function" ? destructive(args) : Boolean(destructive);
}

export function isTakeoverTool(toolName: string): boolean {
  return Boolean(getToolSpec(toolName)?.takeover);
}

export function describeToolAction(toolName: string, args: Record<string, unknown>): string {
  const custom = getToolSpec(toolName)?.describeAction;
  if (custom) return custom(args);
  return `执行工具 ${toolName}`;
}
