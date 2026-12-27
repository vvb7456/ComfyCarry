import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { truncateHeadTail } from "../flask-client.js";
import type { TaskRuntime } from "../task-runtime.js";
import { formatCaughtError, toolError, toolOk } from "./result.js";

export type UiToolDispatcher = (
  callId: string,
  toolName: string,
  args: Record<string, unknown>,
  signal?: AbortSignal
) => Promise<{ ok: boolean; result?: unknown; error?: string }>;

export interface AskUserOption {
  label: string;
  description?: string;
}

export interface AskUserRequest {
  question: string;
  options: AskUserOption[];
  multi_select?: boolean;
  allow_custom?: boolean;
}

export interface AskUserAnswer {
  cancelled: boolean;
  selected: string[];
  custom_text?: string;
}

export type QuestionDispatcher = (
  callId: string,
  req: AskUserRequest,
  signal?: AbortSignal
) => Promise<AskUserAnswer>;

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  return err instanceof Error && err.name === "AbortError";
}

function wrapSafeUiExecute(tool: ToolDefinition, maxOutputChars: number): ToolDefinition {
  const origExecute = tool.execute;
  return {
    ...tool,
    async execute(toolCallId, params, signal, onUpdate, ctx) {
      try {
        return await origExecute(toolCallId, params, signal, onUpdate, ctx);
      } catch (err) {
        if (isAbortError(err, signal)) throw err;
        return formatCaughtError(err, maxOutputChars);
      }
    },
  };
}

function formatUiResult(
  res: { ok: boolean; result?: unknown; error?: string },
  maxChars = 16_000
) {
  if (!res.ok) {
    const errorMsg = res.error || "Frontend UI tool execution failed";
    const extra = isPlainRecord(res.result)
      ? res.result
      : Array.isArray(res.result)
        ? { result: res.result }
        : undefined;
    return toolError({ error: errorMsg, extra }, maxChars);
  }
  const rawText =
    typeof res.result === "string"
      ? res.result
      : JSON.stringify(res.result ?? { ok: true });
  return {
    content: [{ type: "text" as const, text: truncateHeadTail(rawText, maxChars) }],
    details: res.result ?? { ok: true },
  };
}

const createLoraItemSchema = (description?: string) =>
  Type.Object(
    {
      name: Type.String({ description: "Filename from gen_get_options" }),
      strength: Type.Optional(Type.Number({ description: "Default: 1.0" })),
      enabled: Type.Optional(Type.Boolean({ description: "Default: true" })),
      apply: Type.Optional(
        Type.Union([Type.Literal("high"), Type.Literal("low"), Type.Literal("both")], {
          description: "Dual-UNet video stage (e.g. Wan 2.2 14B)",
        })
      ),
    },
    description ? { description } : undefined
  );

const LoraItemSchema = createLoraItemSchema();

const ControlNetSlotSchema = Type.Object({
  enabled: Type.Optional(Type.Boolean()),
  model: Type.Optional(Type.String()),
  image: Type.Optional(
    Type.Union([Type.String(), Type.Null()], {
      description: "Relative path in input/ (e.g. openpose/xxx.png); null clears",
    })
  ),
  strength: Type.Optional(Type.Number({ description: "0-2" })),
  start: Type.Optional(Type.Number({ description: "0-1" })),
  end: Type.Optional(Type.Number({ description: "0-1" })),
});

export interface UiTaskContext {
  runtime: TaskRuntime;
  sessionId: string;
}

export function createUiTools(
  dispatch: UiToolDispatcher,
  dispatchQuestion?: QuestionDispatcher,
  taskCtx?: UiTaskContext,
  maxOutputChars = 16_000
): ToolDefinition[] {
  const uiGetContext = defineTool({
    name: "ui_get_context",
    label: "获取当前页面上下文",
    description: "Read-only snapshot of the current route and Generate canvas state.",
    parameters: Type.Object({}),
    async execute(toolCallId, params, signal) {
      const res = await dispatch(toolCallId, "ui_get_context", params as Record<string, unknown>, signal);
      return formatUiResult(res, maxOutputChars);
    },
  });

  const uiNavigate = defineTool({
    name: "ui_navigate",
    label: "切换面板页面",
    description: "Navigate the browser to a ComfyCarry page, sub-tab, or drawer.",
    parameters: Type.Object({
      route: Type.Union([
        Type.Literal("dashboard"),
        Type.Literal("generate"),
        Type.Literal("models"),
        Type.Literal("downloads"),
        Type.Literal("comfyui"),
        Type.Literal("plugins"),
        Type.Literal("sync"),
        Type.Literal("tunnel"),
        Type.Literal("jupyter"),
        Type.Literal("ssh"),
        Type.Literal("agent"),
        Type.Literal("settings"),
      ], { description: "Target route ('plugins' opens ComfyUI Plugins tab; 'downloads' opens Models Downloads drawer)" }),
      tab: Type.Optional(
        Type.String({
          description: "Sub-tab (models: local|civitai|huggingface; comfyui: run|plugins; agent: overview|config; sync: sync|clients)",
        })
      ),
      panel: Type.Optional(Type.String({ description: "Drawer panel (generate: queue|history; models: downloads)" })),
      query: Type.Optional(Type.Record(Type.String(), Type.String(), { description: "Extra URL query params" })),
    }),
    async execute(toolCallId, params, signal) {
      const res = await dispatch(toolCallId, "ui_navigate", params as Record<string, unknown>, signal);
      return formatUiResult(res, maxOutputChars);
    },
  });

  const uiGenerateSetParams = defineTool({
    name: "ui_generate_set_params",
    label: "修改生图画布参数",
    description: "Patch live Generate canvas parameters (auto-navigates to Generate page; requires ComfyUI online and idle background loop). Pass only fields to change.",
    parameters: Type.Object({
      intent: Type.Optional(
        Type.String({ description: "Short action-object phrase in the user's language explaining these canvas changes (6-15 chars/words, no tool name)" })
      ),
      task: Type.Optional(
        Type.Union([
          Type.Literal("image"),
          Type.Literal("video"),
          Type.Literal("txt2img"),
          Type.Literal("img2img"),
          Type.Literal("inpaint"),
        ], { description: "Task/canvas mode" })
      ),
      model_type: Type.Optional(Type.String({ description: "Architecture key (e.g. sdxl, flux1, wan22_i2v, ltx25_distilled)" })),
      mode: Type.Optional(Type.String({ description: "Sub-mode (e.g. t2v, i2v, ref)" })),
      fast: Type.Optional(Type.Boolean({ description: "Fast/turbo mode" })),
      checkpoint: Type.Optional(Type.String({ description: "Checkpoint filename (clears unet)" })),
      unet: Type.Optional(Type.String({ description: "UNet filename (clears checkpoint)" })),
      unet_high: Type.Optional(Type.String({ description: "High-noise UNet" })),
      unet_low: Type.Optional(Type.String({ description: "Low-noise UNet" })),
      vae: Type.Optional(Type.String({ description: "VAE filename" })),
      vae_override: Type.Optional(Type.String({ description: "External VAE override" })),
      audio_vae: Type.Optional(Type.String({ description: "Audio VAE filename" })),
      clip: Type.Optional(Type.String({ description: "CLIP / text encoder filename" })),
      clip2: Type.Optional(Type.String({ description: "Secondary CLIP filename" })),
      clip_skip: Type.Optional(Type.Number({ minimum: 1, maximum: 4, description: "CLIP skip (1-4)" })),
      positive: Type.Optional(Type.String({ description: "Positive prompt" })),
      negative: Type.Optional(Type.String({ description: "Negative prompt" })),
      resolution: Type.Optional(Type.String({ description: "Preset '<W>x<H>' (e.g. '1024x1024', '1280x720'), 'custom', or 'ref' (video i2v)" })),
      width: Type.Optional(Type.Number({ minimum: 64, description: "Width in px" })),
      height: Type.Optional(Type.Number({ minimum: 64, description: "Height in px" })),
      steps: Type.Optional(Type.Number({ minimum: 1, description: "Sampling steps" })),
      cfg: Type.Optional(Type.Number({ minimum: 0, description: "CFG scale" })),
      sampler: Type.Optional(Type.String({ description: "Sampler name" })),
      scheduler: Type.Optional(Type.String({ description: "Scheduler name" })),
      seed: Type.Optional(Type.Number({ description: "-1 = random, >=0 = fixed" })),
      batch_size: Type.Optional(Type.Number({ minimum: 1, description: "Batch size" })),
      prefix: Type.Optional(Type.String({ description: "Output filename prefix" })),
      format: Type.Optional(
        Type.Union(
          [
            Type.Literal("png"),
            Type.Literal("jpeg"),
            Type.Literal("webp"),
            Type.Literal("tiff"),
            Type.Literal("bmp"),
          ],
          { description: "Output format" }
        )
      ),
      run_mode: Type.Optional(Type.Union([Type.Literal("normal"), Type.Literal("live"), Type.Literal("background")], { description: "Run mode" })),
      max_iterations: Type.Optional(Type.Number({ minimum: 0, description: "Background loop limit (0 = unlimited)" })),
      loras: Type.Optional(Type.Array(LoraItemSchema, { description: "Replaces full LoRA list" })),
      add_lora: Type.Optional(createLoraItemSchema("Add or update a single LoRA")),
      remove_lora: Type.Optional(Type.String({ description: "LoRA filename to remove" })),
      i2i: Type.Optional(
        Type.Object(
          {
            enabled: Type.Optional(Type.Boolean()),
            mode: Type.Optional(Type.Union([Type.Literal("i2i"), Type.Literal("inpaint")])),
            image: Type.Optional(Type.Union([Type.String(), Type.Null()], { description: "input/ filename; null clears" })),
            mask: Type.Optional(Type.Union([Type.String(), Type.Null()], { description: "input/ mask; null clears" })),
            denoise: Type.Optional(Type.Number({ description: "0-1" })),
            grow_mask_by: Type.Optional(Type.Number()),
          },
          { description: "Image-to-image / inpaint settings" }
        )
      ),
      control_nets: Type.Optional(
        Type.Record(Type.String(), ControlNetSlotSchema, {
          description: "Slots: pose, canny, depth, lineart, tile",
        })
      ),
      hires: Type.Optional(
        Type.Object(
          {
            enabled: Type.Optional(Type.Boolean()),
            scale: Type.Optional(Type.Number()),
            upscale_method: Type.Optional(
              Type.Union([
                Type.Literal("bislerp"),
                Type.Literal("bicubic"),
                Type.Literal("bilinear"),
                Type.Literal("area"),
                Type.Literal("nearest-exact"),
              ])
            ),
            denoise: Type.Optional(Type.Number({ description: "0-1" })),
            steps: Type.Optional(Type.Number()),
            cfg: Type.Optional(Type.Number()),
            sampler: Type.Optional(Type.String()),
            scheduler: Type.Optional(Type.String()),
            seed_mode: Type.Optional(Type.Union([Type.Literal("random"), Type.Literal("fixed")])),
            seed_value: Type.Optional(Type.Number({ description: "Fixed hires seed (>=0)" })),
            seed: Type.Optional(Type.Number({ description: "Shorthand: -1 = random, >=0 = fixed" })),
          },
          { description: "HiRes Fix settings" }
        )
      ),
      upscale: Type.Optional(
        Type.Object(
          {
            enabled: Type.Optional(Type.Boolean()),
            engine: Type.Optional(Type.Union([Type.Literal("aurasr"), Type.Literal("seedvr2")])),
            factor: Type.Optional(Type.Number()),
            mode: Type.Optional(
              Type.Union(
                [
                  Type.Literal("4x_overlapped_checkboard"),
                  Type.Literal("4x_overlapped_constant"),
                  Type.Literal("4x"),
                ],
                { description: "AuraSR mode" }
              )
            ),
            tile: Type.Optional(Type.Number({ description: "AuraSR tile size" })),
            downscale: Type.Optional(
              Type.Union(
                [
                  Type.Literal("lanczos"),
                  Type.Literal("bicubic"),
                  Type.Literal("bilinear"),
                  Type.Literal("area"),
                  Type.Literal("nearest-exact"),
                ],
                { description: "AuraSR downscale method" }
              )
            ),
            svr_model: Type.Optional(Type.String({ description: "SeedVR2 model filename" })),
            svr_color_correction: Type.Optional(
              Type.Union(
                [
                  Type.Literal("lab"),
                  Type.Literal("wavelet"),
                  Type.Literal("wavelet_adaptive"),
                  Type.Literal("hsv"),
                  Type.Literal("adain"),
                  Type.Literal("none"),
                ],
                { description: "SeedVR2 color correction" }
              )
            ),
            svr_input_noise: Type.Optional(Type.Number({ description: "SeedVR2 input noise" })),
            svr_latent_noise: Type.Optional(Type.Number({ description: "SeedVR2 latent noise" })),
            svr_tiled_vae: Type.Optional(Type.Boolean({ description: "SeedVR2 tiled VAE (saves VRAM)" })),
          },
          { description: "Standalone upscaler (AuraSR / SeedVR2)" }
        )
      ),
      face_detailer: Type.Optional(
        Type.Object(
          {
            enabled: Type.Optional(Type.Boolean()),
            detection_model: Type.Optional(Type.String({ description: "Detector filename (e.g. face_yolov8m.pt)" })),
            use_sam: Type.Optional(Type.Boolean({ description: "Use SAM segmentation mask" })),
            denoise: Type.Optional(Type.Number({ description: "0-1" })),
            steps: Type.Optional(Type.Number()),
            prompt: Type.Optional(Type.String({ description: "Override prompt ('' inherits main prompt)" })),
            cfg: Type.Optional(Type.Number()),
            sampler: Type.Optional(Type.String()),
            scheduler: Type.Optional(Type.String()),
            guide_size: Type.Optional(Type.Number()),
            crop_factor: Type.Optional(Type.Number()),
            bbox_threshold: Type.Optional(Type.Number({ description: "0-1" })),
            feather: Type.Optional(Type.Number()),
          },
          { description: "Face Detailer settings" }
        )
      ),
      refs: Type.Optional(
        Type.Array(
          Type.Object({
            name: Type.String({ description: "Filename in input/" }),
            type: Type.Optional(Type.Union([Type.Literal("image"), Type.Literal("video"), Type.Literal("audio")])),
          }),
          { description: "Multi-modal reference list (replaces current list)" }
        )
      ),
      video: Type.Optional(
        Type.Object(
          {
            mode: Type.Optional(Type.Union([Type.Literal("t2v"), Type.Literal("i2v"), Type.Literal("ref")])),
            ref_image: Type.Optional(
              Type.Union([Type.String(), Type.Null()], { description: "First frame in input/; null clears" })
            ),
            last_image: Type.Optional(
              Type.Union([Type.String(), Type.Null()], { description: "End frame in input/; null clears" })
            ),
            duration_s: Type.Optional(Type.Number({ description: "Duration in seconds" })),
            resolution: Type.Optional(Type.String({ description: "Preset '<W>x<H>', 'custom', or 'ref'" })),
            width: Type.Optional(Type.Number({ minimum: 64 })),
            height: Type.Optional(Type.Number({ minimum: 64 })),
            refs: Type.Optional(
              Type.Array(
                Type.Object({
                  name: Type.String({ description: "Filename in input/" }),
                  type: Type.Optional(Type.Union([Type.Literal("image"), Type.Literal("video"), Type.Literal("audio")])),
                })
              )
            ),
          },
          { description: "Video generation settings" }
        )
      ),
    }),
    async execute(toolCallId, params, signal) {
      const { intent: _intent, ...patchParams } = params as Record<string, unknown>;
      const res = await dispatch(toolCallId, "ui_generate_set_params", patchParams, signal);
      return formatUiResult(res, maxOutputChars);
    },
  });

  const uiGenerateSubmit = defineTool({
    name: "ui_generate_submit",
    label: "提交生图任务",
    description:
      "Validate and submit the current Generate canvas (auto-navigates to Generate page). Modes: normal = single tracked run; live = auto-rerun on param change; background = frozen-canvas random-seed loop.",
    parameters: Type.Object({
      mode: Type.Optional(
        Type.Union([Type.Literal("normal"), Type.Literal("background"), Type.Literal("live")], {
          description: "Default: normal",
        })
      ),
      wait_seconds: Type.Optional(Type.Number({ description: "Normal mode sync wait in seconds (0-60, default: 0)" })),
    }),
    async execute(toolCallId, params, signal) {
      const uiArgs: Record<string, unknown> = {};
      if (params.mode !== undefined) uiArgs.mode = params.mode;
      const res = await dispatch(toolCallId, "ui_generate_submit", uiArgs, signal);
      if (!res.ok) return formatUiResult(res, maxOutputChars);

      const rec = isPlainRecord(res.result) ? res.result : null;
      const promptId = typeof rec?.prompt_id === "string" ? rec.prompt_id : "";
      const mode = typeof rec?.mode === "string" ? rec.mode : params.mode || "normal";
      if (taskCtx && promptId && rec?.submitted === true && mode === "normal") {
        const tracked = await taskCtx.runtime.trackAsyncJob({
          sessionId: taskCtx.sessionId,
          callId: toolCallId,
          toolName: "ui_generate_submit",
          label: `Generate (${promptId.slice(0, 8)})`,
          kind: "generation",
          targetId: promptId,
          waitSeconds: params.wait_seconds ?? 0,
          signal,
        });
        const failed = !tracked.background && (tracked.status === "error" || tracked.status === "cancelled");
        const payload = {
          ...rec,
          background: tracked.background,
          ...(tracked.task_id ? { task_id: tracked.task_id } : {}),
          status: tracked.status,
          summary: tracked.summary,
          ...(tracked.result && typeof tracked.result === "object" ? { task_result: tracked.result } : {}),
        };
        return failed
          ? toolError({ error: tracked.summary, extra: payload }, maxOutputChars)
          : toolOk({ ...payload, ok: true }, maxOutputChars);
      }
      return formatUiResult(res, maxOutputChars);
    },
  });

  const uiGenerateInterrupt = defineTool({
    name: "ui_generate_interrupt",
    label: "停止生图或清理队列",
    description: "Stop the running generation/background loop and/or remove queued prompts.",
    parameters: Type.Object({
      target: Type.Optional(
        Type.Union([Type.Literal("auto"), Type.Literal("background"), Type.Literal("comfyui"), Type.Literal("none")], {
          description: "Default: auto",
        })
      ),
      clear_queue: Type.Optional(Type.Boolean({ description: "Clear all queued prompts" })),
      delete_prompt_ids: Type.Optional(Type.Array(Type.String(), { description: "Specific prompt_ids to remove" })),
    }),
    async execute(toolCallId, params, signal) {
      const res = await dispatch(toolCallId, "ui_generate_interrupt", params as Record<string, unknown>, signal);
      if (res.ok && taskCtx) {
        if (params.clear_queue || params.target === "comfyui" || params.target === "auto" || !params.target) {
          taskCtx.runtime.cancelGenerationTasks(taskCtx.sessionId, { cancelAll: true });
        } else if (params.delete_prompt_ids?.length) {
          taskCtx.runtime.cancelGenerationTasks(taskCtx.sessionId, { promptIds: params.delete_prompt_ids });
        }
      }
      return formatUiResult(res, maxOutputChars);
    },
  });

  const askUser = defineTool({
    name: "ask_user",
    label: "向用户提问",
    description: "Show a compact choice card and wait for user input when a decision or preference is genuinely needed (returns { cancelled, selected, custom_text? }).",
    parameters: Type.Object({
      question: Type.String({ description: "Concise question to ask the user" }),
      options: Type.Array(
        Type.Object({
          label: Type.String({ description: "Short option label" }),
          description: Type.Optional(Type.String({ description: "Optional option detail" })),
        }),
        { description: "1-6 options", minItems: 1, maxItems: 6 }
      ),
      multi_select: Type.Optional(Type.Boolean({ description: "Allow multiple selections (default: false)" })),
      allow_custom: Type.Optional(Type.Boolean({ description: "Allow free-text input (default: true)" })),
    }),
    async execute(toolCallId, params, signal) {
      if (!dispatchQuestion) {
        return toolError(
          { error: "Interactive user prompts are not supported in this environment" },
          maxOutputChars
        );
      }
      const answer = await dispatchQuestion(
        toolCallId,
        {
          question: params.question,
          options: params.options,
          multi_select: Boolean(params.multi_select),
          allow_custom: params.allow_custom !== false,
        },
        signal
      );
      return toolOk(answer, maxOutputChars);
    },
  });

  const tools: ToolDefinition[] = [
    uiGetContext,
    uiNavigate,
    uiGenerateSetParams,
    uiGenerateSubmit,
    uiGenerateInterrupt,
    askUser,
  ];
  return tools.map((t) => wrapSafeUiExecute(t, maxOutputChars));
}
