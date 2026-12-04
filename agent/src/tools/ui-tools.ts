import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export type UiToolDispatcher = (
  callId: string,
  toolName: string,
  args: Record<string, unknown>,
  signal?: AbortSignal
) => Promise<{ ok: boolean; result?: unknown; error?: string }>;

function formatUiResult(res: { ok: boolean; result?: unknown; error?: string }) {
  if (!res.ok) {
    throw new Error(res.error || "前端 UI 工具执行失败");
  }
  const text =
    typeof res.result === "string"
      ? res.result
      : JSON.stringify(res.result ?? { ok: true }, null, 2);
  return {
    content: [{ type: "text" as const, text }],
    details: res.result ?? { ok: true },
  };
}

export function createUiTools(dispatch: UiToolDispatcher): ToolDefinition[] {
  const uiGetContext = defineTool({
    name: "ui_get_context",
    label: "获取当前页面上下文",
    description:
      "获取当前浏览器标签页所在的路由、页面标题、以及生图画布的当前关键状态（任务、架构、底模、正反面提示词、参数、LoRA、参考图、缺失文件告警、队列/后台运行状态）。只读，不会弹出接管遮罩。",
    parameters: Type.Object({}),
    async execute(toolCallId, params, signal) {
      const res = await dispatch(toolCallId, "ui_get_context", params as Record<string, unknown>, signal);
      return formatUiResult(res);
    },
  });

  const uiNavigate = defineTool({
    name: "ui_navigate",
    label: "切换面板页面",
    description:
      "跳转到 ComfyCarry 面板内的任意页面或切换子标签，例如生图页 (generate，可选 panel=queue|history)、模型页 (models，可选 tab=local|civitai|huggingface, type=...)、下载页 (downloads)、设置页 (settings) 等。",
    parameters: Type.Object({
      route: Type.String({
        description:
          "目标路由名称或路径，如 generate / models / downloads / overview / comfyui / plugins / sync / tunnel / jupyter / ssh / settings",
      }),
      tab: Type.Optional(Type.String({ description: "可选子标签，如 local / civitai / huggingface" })),
      type: Type.Optional(Type.String({ description: "可选模型类型筛选参数" })),
      panel: Type.Optional(Type.String({ description: "可选生图页侧栏面板，如 queue / history" })),
      query: Type.Optional(Type.Record(Type.String(), Type.String(), { description: "附加 URL query 参数" })),
    }),
    async execute(toolCallId, params, signal) {
      const res = await dispatch(toolCallId, "ui_navigate", params as Record<string, unknown>, signal);
      return formatUiResult(res);
    },
  });

  const uiGenerateSetParams = defineTool({
    name: "ui_generate_set_params",
    label: "修改生图画布参数",
    description:
      "实时修改当前浏览器生图画布的参数（如果当前不在生图页会自动跳转并等待就绪）。可设置任务、模型架构、底模或拆分件、正负面提示词、分辨率、步数、CFG、采样器、调度器、种子、LoRA、图生图/ControlNet/参考图等，并走响应式防抖落盘。",
    parameters: Type.Object({
      task: Type.Optional(
        Type.Union([Type.Literal("image"), Type.Literal("video")], {
          description: '生图任务类型："image"（图片生成）或 "video"（视频生成）',
        })
      ),
      model_type: Type.Optional(
        Type.String({
          description: "生图模型架构键名，如 sdxl / flux1 / flux2dev / zimage / wan22_i2v / wan22_t2v",
        })
      ),
      checkpoint: Type.Optional(Type.String({ description: "底模 (Checkpoint) 文件名" })),
      unet: Type.Optional(Type.String({ description: "独立 UNet / Diffusion 模型文件名" })),
      vae: Type.Optional(Type.String({ description: "VAE 模型文件名" })),
      clip: Type.Optional(Type.String({ description: "CLIP / Text Encoder 模型文件名" })),
      clip2: Type.Optional(Type.String({ description: "第二个 CLIP 模型文件名（如双编码器架构）" })),
      positive: Type.Optional(Type.String({ description: "正面提示词" })),
      negative: Type.Optional(Type.String({ description: "负面提示词" })),
      width: Type.Optional(Type.Number({ description: "图片宽度（像素）" })),
      height: Type.Optional(Type.Number({ description: "图片高度（像素）" })),
      steps: Type.Optional(Type.Number({ description: "采样步数" })),
      cfg: Type.Optional(Type.Number({ description: "CFG 引导系数" })),
      sampler: Type.Optional(Type.String({ description: "采样器名称" })),
      scheduler: Type.Optional(Type.String({ description: "调度器名称" })),
      seed: Type.Optional(Type.Number({ description: "随机种子（-1 表示随机）" })),
      batch_size: Type.Optional(Type.Number({ description: "单批生成张数" })),
      denoise: Type.Optional(Type.Number({ description: "重绘幅度 (0~1)" })),
      loras: Type.Optional(
        Type.Array(
          Type.Object({
            name: Type.String(),
            strength_model: Type.Optional(Type.Number()),
            strength_clip: Type.Optional(Type.Number()),
            enabled: Type.Optional(Type.Boolean()),
          }),
          { description: "LoRA 列表（传入将替换当前 LoRA 列表）" }
        )
      ),
      extra: Type.Optional(
        Type.Record(Type.String(), Type.Unknown(), {
          description:
            "其他架构专属扩展字段（与前端 agentBridge 对齐）：i2i / control_nets / hires / upscale / face_detailer / refs / video / mode / fast / resolution",
        })
      ),
    }),
    async execute(toolCallId, params, signal) {
      const res = await dispatch(toolCallId, "ui_generate_set_params", params as Record<string, unknown>, signal);
      return formatUiResult(res);
    },
  });

  const uiGenerateSubmit = defineTool({
    name: "ui_generate_submit",
    label: "提交生图任务",
    description:
      "触发当前生图画布的真实参数校验与生图提交逻辑（自动跳转生图页并等待就绪），返回校验错误或提交后的 prompt_id。",
    parameters: Type.Object({
      background: Type.Optional(
        Type.Boolean({ description: "是否启动后台连续生成模式（默认 false，即普通单次提交）" })
      ),
    }),
    async execute(toolCallId, params, signal) {
      const res = await dispatch(toolCallId, "ui_generate_submit", params as Record<string, unknown>, signal);
      return formatUiResult(res);
    },
  });

  const uiGenerateInterrupt = defineTool({
    name: "ui_generate_interrupt",
    label: "中断当前生图",
    description: "中断当前正在执行的 ComfyUI 生图任务，并停止后台连续生成或 Live 循环。",
    parameters: Type.Object({}),
    async execute(toolCallId, params, signal) {
      const res = await dispatch(toolCallId, "ui_generate_interrupt", params as Record<string, unknown>, signal);
      return formatUiResult(res);
    },
  });

  const uiRefreshView = defineTool({
    name: "ui_refresh_view",
    label: "刷新前端视图",
    description:
      "在后端完成下载、收藏、通配符或模型文件变更后，通知浏览器刷新对应视图状态（queue/history/downloads/favorites/generate_options/local_models/wildcards）。",
    parameters: Type.Object({
      scopes: Type.Array(
        Type.Union([
          Type.Literal("queue"),
          Type.Literal("history"),
          Type.Literal("downloads"),
          Type.Literal("favorites"),
          Type.Literal("generate_options"),
          Type.Literal("local_models"),
          Type.Literal("wildcards"),
        ]),
        { description: "需要刷新的视图范围列表", minItems: 1 }
      ),
    }),
    async execute(toolCallId, params, signal) {
      const res = await dispatch(toolCallId, "ui_refresh_view", params as Record<string, unknown>, signal);
      return formatUiResult(res);
    },
  });

  return [
    uiGetContext,
    uiNavigate,
    uiGenerateSetParams,
    uiGenerateSubmit,
    uiGenerateInterrupt,
    uiRefreshView,
  ];
}
