import type { ToolMetadataCategory } from "../types.js";
import { isDangerousCommand } from "./dangerous-command.js";

export type ToolCategory = "native" | "ui" | "bash";

export type ViewRefreshScope =
  | "queue"
  | "history"
  | "downloads"
  | "favorites"
  | "generate_options"
  | "local_models"
  | "wildcards"
  | "background_run";

export interface ToolRegistryEntry {
  category: ToolMetadataCategory;
  kind: ToolCategory;
  defaultNative: boolean;
  defaultBash: boolean;
  /** Human-readable Chinese label & description for the dashboard tool settings UI (never sent to the LLM). */
  label: string;
  description: string;
  /** True only for genuinely irreversible native tools; `bash` uses command-level inspection. */
  destructive?: boolean | ((args: Record<string, unknown>) => boolean);
  /** Activate frontend UI takeover overlay while executing. */
  takeover?: boolean;
  /** Never re-dispatch on SSE reconnect once sent to the browser. */
  nonIdempotent?: boolean;
  /** Frontend view scopes automatically refreshed after a successful execution. */
  refreshScopes?:
    | readonly ViewRefreshScope[]
    | ((args: Record<string, unknown>) => readonly ViewRefreshScope[]);
  /** Human-readable live action summary shown during takeover or confirmation. */
  describeAction?: (args: Record<string, unknown>) => string;
}

export const TOOL_REGISTRY: Record<string, ToolRegistryEntry> = {
  // === 1. 生图与创作辅助 (native / generate) ===
  gen_get_options: {
    category: "generate",
    kind: "native",
    defaultNative: true,
    defaultBash: true,
    label: "查询本地可用模型与采样选项",
    description: "查看当前 ComfyUI 本地已安装的各类模型、采样器、调度器、放大器与 LoRA 触发词。",
  },
  gen_get_runs: {
    category: "generate",
    kind: "native",
    defaultNative: true,
    defaultBash: true,
    label: "查询生图队列、进度与历史",
    description: "查看当前运行中与排队中的生图任务、实时节点进度、后台连跑状态及最近历史输出。",
  },
  view_media: {
    category: "generate",
    kind: "native",
    defaultNative: true,
    defaultBash: true,
    label: "查看图片或视频帧",
    description: "读取聊天附件或 ComfyUI 输出/输入/临时目录中的图片、视频多帧网格拼图或指定时间点画面，并附带基础音视频信息。",
  },
  gen_media: {
    category: "generate",
    kind: "native",
    defaultNative: true,
    defaultBash: true,
    label: "管理生图产物与素材",
    description: "浏览 ComfyUI 输出/输入目录的媒体文件、读取图片/视频内嵌生成元数据、复制素材到输入目录，或删除指定媒体文件。",
    destructive: (args) => args.action === "delete",
    refreshScopes: (args) =>
      args.action === "delete" && (args.source === undefined || args.source === "output")
        ? ["history"]
        : [],
    describeAction: (args) => {
      const action = String(args.action || "");
      const source = String(args.source || "output");
      if (action === "delete") {
        const paths = Array.isArray(args.paths) ? args.paths.map(String).filter(Boolean) : [];
        if (typeof args.filename === "string" && args.filename.trim() && !paths.includes(args.filename.trim())) {
          paths.push(args.filename.trim());
        }
        const preview = paths.slice(0, 3).join(", ") + (paths.length > 3 ? ` 等 ${paths.length} 项` : "");
        return `删除 ${source} 媒体文件: ${preview || "(未指定)"}`;
      }
      if (action === "copy_to_input") return `复制素材到 input/: ${String(args.filename || "")}`;
      if (action === "read_metadata") return `读取媒体元数据: ${String(args.filename || "")}`;
      return `浏览 ${source} 媒体目录`;
    },
  },
  gen_interrogate_image: {
    category: "generate",
    kind: "native",
    defaultNative: true,
    defaultBash: true,
    label: "WD14 图片标签反推",
    description: "对输入目录中的图片运行 WD14 Tagger 反推，提取 Danbooru 风格标签文本。",
  },
  gen_preprocess_image: {
    category: "generate",
    kind: "native",
    defaultNative: true,
    defaultBash: true,
    label: "ControlNet 图像/视频预处理",
    description: "对输入图片或视频执行姿态、边缘、深度、线稿等 ControlNet 预处理并输出控制图。",
  },
  prompt_library: {
    category: "generate",
    kind: "native",
    defaultNative: true,
    defaultBash: true,
    label: "查询提示词词库",
    description: "检索本地 Danbooru 提示词库的自动补全、分类树、分组标签以及中英文翻译。",
  },
  wildcard: {
    category: "generate",
    kind: "native",
    defaultNative: true,
    defaultBash: true,
    label: "管理通配符",
    description: "列出、读取、保存、重命名、新建目录或删除 ComfyUI 通配符文件。",
    destructive: (args) => args.action === "delete" || args.action === "delete_folder",
    refreshScopes: (args) =>
      args.action === "list" || args.action === "read" ? [] : ["wildcards"],
    describeAction: (args) => {
      const action = String(args.action || "");
      const nameList = Array.isArray(args.names) ? args.names.map(String).filter(Boolean) : [];
      const single = typeof args.name === "string" ? args.name.trim() : "";
      if (single && !nameList.includes(single)) nameList.unshift(single);
      const preview =
        nameList.length > 1
          ? `${nameList.slice(0, 3).join(", ")}${nameList.length > 3 ? ` 等 ${nameList.length} 项` : ` (${nameList.length} 项)`}`
          : (nameList[0] || "");
      if (action === "delete") return `删除通配符: ${preview || "(未指定)"}`;
      if (action === "delete_folder") return `删除空通配符目录: ${preview || "(未指定)"}`;
      if (action === "rename") return `重命名通配符: ${single}`;
      if (action === "create_folder") return `新建通配符目录: ${single}`;
      if (action === "save") return `保存通配符: ${single}`;
      return `通配符操作 (${action})`;
    },
  },

  // === 2. 模型发现、本地资产与收藏 (native / models) ===
  model_search: {
    category: "models",
    kind: "native",
    defaultNative: true,
    defaultBash: true,
    label: "搜索在线与官方推荐模型",
    description: "搜索 CivitAI 社区模型或 ComfyCarry 内置官方/HuggingFace 推荐模型目录。",
  },
  model_get_remote: {
    category: "models",
    kind: "native",
    defaultNative: true,
    defaultBash: true,
    label: "获取 CivitAI 模型详情",
    description: "按模型 ID 或文件 SHA256 查询 CivitAI 版本信息、文件列表、底模与触发词。",
  },
  model_local: {
    category: "models",
    kind: "native",
    defaultNative: true,
    defaultBash: true,
    label: "管理本地已安装模型",
    description: "查询本地已扫描模型清单与详情、联网补全元数据触发词，或删除本地模型文件。",
    destructive: (args) => args.action === "delete",
    refreshScopes: (args) =>
      args.action === "delete"
        ? ["local_models", "generate_options", "downloads"]
        : args.action === "enrich"
          ? ["local_models", "generate_options"]
          : [],
    describeAction: (args) => {
      const idList = Array.isArray(args.local_model_ids)
        ? args.local_model_ids.map((n) => `#${n}`)
        : [];
      if (args.local_model_id !== undefined) {
        const single = `#${args.local_model_id}`;
        if (!idList.includes(single)) idList.unshift(single);
      }
      const preview =
        idList.length > 1
          ? `${idList.length} 个 (${idList.slice(0, 3).join(", ")}${idList.length > 3 ? " 等" : ""})`
          : (idList[0] || "");
      if (args.action === "delete") return `删除本地模型 ${preview}`.trim();
      if (args.action === "enrich") return `补全本地模型元数据 ${preview}`.trim();
      return "查询本地模型";
    },
  },
  model_favorites: {
    category: "models",
    kind: "native",
    defaultNative: true,
    defaultBash: true,
    label: "管理模型收藏",
    description: "查看、添加或移除用户收藏的模型记录。",
    refreshScopes: (args) =>
      args.action === "add" || args.action === "remove" ? ["favorites"] : [],
    describeAction: (args) => `管理模型收藏 (${String(args.action || "")})`,
  },

  // === 3. 下载管理 (native / downloads) ===
  download_tasks: {
    category: "downloads",
    kind: "native",
    defaultNative: true,
    defaultBash: true,
    label: "查询与控制下载任务",
    description: "查看下载队列与本地安装状态，或对下载任务执行暂停、恢复、取消、重试与清理。",
    refreshScopes: (args) => {
      const act = typeof args.action === "string" ? args.action : "";
      if (!act || act === "snapshot" || act === "check") return [];
      return ["downloads"];
    },
    describeAction: (args) => {
      const action = String(args.action || "snapshot");
      const ids = Array.isArray(args.download_ids) ? args.download_ids.map(String).filter(Boolean) : [];
      if (ids.length > 1) return `批量下载任务操作 (${action} · ${ids.length} 项)`;
      return `下载任务操作 (${action})`;
    },
  },
  download_submit: {
    category: "downloads",
    kind: "native",
    defaultNative: true,
    defaultBash: true,
    label: "提交模型或文件下载",
    description: "提交单个或批量 CivitAI、官方白名单或自定义直链下载任务，并自动在后台聚合追踪完成状态。",
    refreshScopes: ["downloads"],
    describeAction: (args) => {
      if (Array.isArray(args.items) && args.items.length > 0) {
        return `批量提交 ${args.items.length} 项下载任务`;
      }
      const label =
        typeof args.filename === "string"
          ? args.filename
          : args.model_id
            ? `CivitAI #${args.model_id}`
            : typeof args.url === "string"
              ? args.url.slice(0, 60)
              : "";
      return `提交下载任务${label ? `: ${label}` : ""}`;
    },
  },

  // === 4. 系统诊断、日志与受控运维 (native / system) ===
  sys_inspect: {
    category: "system",
    kind: "native",
    defaultNative: true,
    defaultBash: true,
    label: "查看系统与服务状态",
    description: "只读查看 CPU/内存/GPU 显存与磁盘空间、服务总览、ComfyUI 状态及运维配置。",
  },
  sys_logs: {
    category: "system",
    kind: "native",
    defaultNative: true,
    defaultBash: true,
    label: "查看与检索服务日志",
    description: "读取或按关键词/错误级别过滤 ComfyUI、面板、Jupyter、隧道与同步等服务日志。",
  },
  sys_comfy_control: {
    category: "system",
    kind: "native",
    defaultNative: true,
    defaultBash: true,
    label: "控制 ComfyUI 服务与配置",
    description: "释放显存、重启 ComfyUI、增量修改启动参数或切换 ComfyUI 版本（重启类动作异步追踪就绪状态）。",
    destructive: (args) => args.action === "switch_version",
    describeAction: (args) => {
      const action = String(args.action || "");
      if (action === "restart") return "重启 ComfyUI 服务";
      if (action === "set_params") {
        const p = args.params && typeof args.params === "object" ? Object.keys(args.params as Record<string, unknown>) : [];
        const hasExtra = typeof args.extra_args === "string";
        const summary = [...p.slice(0, 4), ...(hasExtra ? ["extra_args"] : [])].join(", ");
        return summary ? `修改 ComfyUI 启动参数 (${summary}) 并重启` : "修改 ComfyUI 启动参数并重启";
      }
      if (action === "switch_version") {
        const ver = String(args.version || "").trim() || "(未指定)";
        return args.install_deps
          ? `切换 ComfyUI 版本至 ${ver}（同时更新依赖并重启）`
          : `切换 ComfyUI 版本至 ${ver} 并重启`;
      }
      return "释放 ComfyUI 显存与模型缓存";
    },
  },
  sys_plugins: {
    category: "system",
    kind: "native",
    defaultNative: true,
    defaultBash: true,
    label: "管理 ComfyUI 插件",
    description: "查看、搜索、安装、更新、启停或卸载 ComfyUI 自定义节点插件。",
    destructive: (args) => args.action === "uninstall",
    describeAction: (args) => {
      const target = String(args.plugin_id || args.git_url || "").trim();
      const action = String(args.action || "list");
      return target ? `ComfyUI 插件操作 (${action}): ${target}` : `ComfyUI 插件操作 (${action})`;
    },
  },
  bg_task: {
    category: "system",
    kind: "native",
    defaultNative: true,
    defaultBash: true,
    label: "管理后台任务",
    description: "查看当前会话中正在运行或已结束的后台任务进度与输出，或取消后台任务。",
    describeAction: (args) => `管理后台任务 (${String(args.action || "list")})`,
  },
  read_skill: {
    category: "system",
    kind: "native",
    defaultNative: true,
    defaultBash: true,
    label: "读取技能与参考指南",
    description: "按名称只读加载内置或用户自定义的技能文档及其目录内的附属参考文件（提示词指南、工作流规范、接口参考等）。",
  },

  // === 5. 前端 UI 桥接 (ui) ===
  ui_get_context: {
    category: "ui",
    kind: "ui",
    defaultNative: true,
    defaultBash: true,
    label: "获取当前页面上下文",
    description: "只读获取浏览器当前页面路由以及生图画布的完整模型、参数、队列与告警状态。",
  },
  ui_navigate: {
    category: "ui",
    kind: "ui",
    defaultNative: true,
    defaultBash: true,
    label: "切换面板页面",
    description: "在浏览器中跳转到 ComfyCarry 面板的指定页面或子标签。",
    takeover: true,
    describeAction: (args) => {
      const target = typeof args.route === "string" ? args.route : "";
      const tab = typeof args.tab === "string" ? `/${args.tab}` : "";
      return target ? `切换页面 · ${target}${tab}` : "切换页面";
    },
  },
  ui_generate_set_params: {
    category: "ui",
    kind: "ui",
    defaultNative: true,
    defaultBash: true,
    label: "修改生图画布参数",
    description: "实时修改浏览器生图画布的架构、模型、提示词、采样、LoRA、图生图、ControlNet 与视频参数。",
    takeover: true,
    describeAction: () => "更新画布参数",
  },
  ui_generate_submit: {
    category: "ui",
    kind: "ui",
    defaultNative: true,
    defaultBash: true,
    label: "提交生图任务",
    description: "触发当前生图画布的真实参数校验并提交单次、后台连跑或实时生成任务。",
    takeover: true,
    nonIdempotent: true,
    describeAction: (args) =>
      args.mode === "background" ? "启动后台连跑" : "提交生图",
  },
  ui_generate_interrupt: {
    category: "ui",
    kind: "ui",
    defaultNative: true,
    defaultBash: true,
    label: "停止生图或清理队列",
    description: "中断当前运行中的生图或后台连跑任务，或精准移除排队中的任务。",
    takeover: true,
    describeAction: () => "停止生图",
  },
  ask_user: {
    category: "ui",
    kind: "ui",
    defaultNative: true,
    defaultBash: true,
    label: "向用户提问",
    description: "在输入框上方弹出紧凑选项卡片，向用户确认方案偏好或补充必要决策。",
  },

  // === 6. 容器终端与文件 (bash) ===
  bash: {
    category: "bash",
    kind: "bash",
    defaultNative: false,
    defaultBash: true,
    label: "终端命令",
    description: "在容器工作目录中执行 Shell 命令，耗时命令自动转入后台并在完成后通知。",
    describeAction: (args) => {
      const cmd = typeof args.command === "string" ? args.command.trim() : "";
      return cmd ? `执行终端命令: ${cmd.slice(0, 80)}` : "执行终端命令";
    },
  },
  read: {
    category: "bash",
    kind: "bash",
    defaultNative: false,
    defaultBash: true,
    label: "读取文件",
    description: "读取容器内指定路径的文本文件内容或图片文件。",
  },
  edit: {
    category: "bash",
    kind: "bash",
    defaultNative: false,
    defaultBash: true,
    label: "编辑文件",
    description: "对容器内已有文本文件执行精确片段替换修改。",
    describeAction: (args) => {
      const p = typeof args.path === "string" ? args.path : "";
      return `编辑文件${p ? `: ${p}` : ""}`;
    },
  },
  write: {
    category: "bash",
    kind: "bash",
    defaultNative: false,
    defaultBash: true,
    label: "写入文件",
    description: "在容器内创建新文件或覆写指定路径的完整文件内容。",
    describeAction: (args) => {
      const p = typeof args.path === "string" ? args.path : "";
      return `写入文件${p ? `: ${p}` : ""}`;
    },
  },
  grep: {
    category: "bash",
    kind: "bash",
    defaultNative: false,
    defaultBash: true,
    label: "内容搜索",
    description: "按关键词或正则表达式在目录与文件中检索匹配内容。",
  },
  find: {
    category: "bash",
    kind: "bash",
    defaultNative: false,
    defaultBash: true,
    label: "查找文件",
    description: "按文件名或通配符模式在目录树中查找文件路径。",
  },
};

export const BASH_MODE_EXTRA_TOOLS = Object.entries(TOOL_REGISTRY)
  .filter(([, entry]) => entry.kind === "bash")
  .map(([name]) => name);

export function getToolSpec(toolName: string): ToolRegistryEntry | undefined {
  return TOOL_REGISTRY[toolName];
}

export function getToolRefreshScopes(
  toolName: string,
  args: Record<string, unknown> = {}
): readonly ViewRefreshScope[] {
  const scopes = TOOL_REGISTRY[toolName]?.refreshScopes;
  if (!scopes) return [];
  return typeof scopes === "function" ? scopes(args) : scopes;
}

export function isNonIdempotentTool(toolName: string): boolean {
  return Boolean(TOOL_REGISTRY[toolName]?.nonIdempotent);
}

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
  const intent = typeof args.intent === "string" ? args.intent.trim() : "";
  if (intent && toolName !== "bash" && !requiresConfirmation(toolName, args)) {
    return intent;
  }
  const custom = getToolSpec(toolName)?.describeAction;
  if (custom) {
    const desc = custom(args);
    return intent ? `${intent} (${desc})` : desc;
  }
  return intent || `执行工具 ${toolName}`;
}
