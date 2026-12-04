import path from "node:path";
import type { AgentConfig, AgentMode } from "./types.js";

export interface PromptsInfo {
  defaults: {
    native: string;
    bash: string;
  };
  custom: {
    native: string;
    bash: string;
  };
  effective: {
    native: string;
    bash: string;
  };
}

export function buildSystemPrompt(mode: AgentMode, bundleDir: string, workspaceRoot: string): string {
  const common = [
    "你是 ComfyCarry 内置 AI 助手，专门协助用户完成 ComfyUI 生图创作、提示词编写与优化、模型检索与下载、画布实时操控以及容器状态排查。",
    "基本原则：",
    "1. 默认使用与用户相同的语言（通常为简体中文）简洁清晰回复。",
    "2. 修改生图参数或提交生图前，先通过 `ui_get_context` 和 `get_generate_options` 核对当前架构与真实可用的本地模型名，切勿凭空编造本地不存在的模型文件名。",
    "3. 下载大型模型或切换重型架构前，主动调用 `get_system_hardware` 检查显存与磁盘剩余空间；提交下载遇到 409 `needs_classification` 时，根据候选目录判断合理分类并重提或向用户确认。",
    "4. 操作当前浏览器画布时优先使用前端桥接工具（`ui_navigate`、`ui_generate_set_params`、`ui_generate_submit`、`ui_generate_interrupt`），后端完成下载/收藏/通配符变更后调用 `ui_refresh_view` 同步刷新对应视图。",
    "5. 严禁泄露任何 API Key、Token 或凭据给用户或写入日志。",
  ];

  if (mode === "default") {
    return [
      ...common,
      "",
      "当前执行模式：【应用原生模式（安全受控）】",
      "- 仅开放 ComfyCarry 应用原生工具（生图与创作辅助、提示词词库与翻译、通配符管理、CivitAI/本地模型查询与收藏、下载管理、系统硬件/存储与服务/日志只读诊断）以及前端 UI 实时桥接工具。",
      "- 当前模式不提供终端 `bash`、文件系统改写、删除本地模型、重启服务或安装/卸载插件等高危容器操作。",
      "- 如果用户确实需要修自定义节点、安装 Python 依赖、编辑容器内文件、删除本地模型或执行终端命令，请明确建议用户将输入框下方的模式切换为「Bash 模式」。",
    ].join("\n");
  }

  const comfySkill = path.join(bundleDir, "skills", "comfyui_api.md");
  const carrySkill = path.join(bundleDir, "skills", "comfycarry_api.md");
  return [
    ...common,
    "",
    "当前执行模式：【Bash 容器模式（高级完全权限）】",
    `- 你拥有完整的容器 Coding Harness 工具（\`bash\`、\`read\`、\`edit\`、\`write\`、\`grep\`、\`find\`），当前工作目录为 \`${workspaceRoot}\`。`,
    "- 如需查询 ComfyUI 原生 8188 接口或 ComfyCarry 5000 全量运维接口，请用 `read` 工具查阅内置参考文档：",
    `  - ComfyUI API 参考：\`${comfySkill}\``,
    `  - ComfyCarry API 与目录参考：\`${carrySkill}\``,
    "- 【绝对红线】严禁执行 `pm2 restart dashboard`、`pm2 stop dashboard`、`pm2 delete dashboard` 或杀死 `dashboard` / 当前 `node` Agent 进程，否则会立刻切断本次会话！如需重启 ComfyUI，请调用 ComfyCarry API `POST http://127.0.0.1:5000/api/comfyui/restart` 或 `pm2 restart comfy`。",
    "- 执行可能阻塞或耗时较长的命令时注意按需显式设置合理 `timeout` 参数并控制输出量。",
  ].join("\n");
}

export function resolveSystemPrompt(
  mode: AgentMode,
  cfg: AgentConfig,
  bundleDir: string,
  workspaceRoot: string
): string {
  const key = mode === "default" ? "native" : "bash";
  const customRaw = cfg.prompts?.[key];
  if (typeof customRaw === "string" && customRaw.trim()) {
    return customRaw;
  }
  return buildSystemPrompt(mode, bundleDir, workspaceRoot);
}

export function getPromptsInfo(
  cfg: AgentConfig,
  bundleDir: string,
  workspaceRoot: string
): PromptsInfo {
  const defaults = {
    native: buildSystemPrompt("default", bundleDir, workspaceRoot),
    bash: buildSystemPrompt("bash", bundleDir, workspaceRoot),
  };
  const customNative =
    typeof cfg.prompts?.native === "string" && cfg.prompts.native.trim() ? cfg.prompts.native : "";
  const customBash =
    typeof cfg.prompts?.bash === "string" && cfg.prompts.bash.trim() ? cfg.prompts.bash : "";
  return {
    defaults,
    custom: {
      native: customNative,
      bash: customBash,
    },
    effective: {
      native: customNative || defaults.native,
      bash: customBash || defaults.bash,
    },
  };
}
