import {
  defineTool,
  formatDimensionNote,
  resizeImage,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { FlaskClient } from "../../flask-client.js";
import { compactDownloadTaskPayload } from "../../task-runtime.js";
import {
  findOfficialModelVersionById,
  type OfficialModelVersion,
} from "../official-models.js";
import {
  formatFlaskError,
  lookupKnownErrorHint,
  toolError,
  toolOk,
  type ToolTextResult,
} from "../result.js";
import {
  encodePathSegments,
  type NativeTaskContext,
  type NativeToolContext,
  type TrackAsyncJobParams,
  type TrackAsyncJobResult,
} from "./shared.js";

const MAX_MEDIA_FETCH_BYTES = 50 * 1024 * 1024;
const MAX_INLINE_IMAGE_BASE64_BYTES = Math.floor(4.5 * 1024 * 1024);

function detectImageMimeType(buf: Buffer, contentType: string, filename: string): string {
  if (buf.length >= 12) {
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
    if (
      buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
      buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
    ) {
      return "image/webp";
    }
    if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return "image/gif";
  }
  const cleanCt = (contentType || "").split(";")[0].trim().toLowerCase();
  if (cleanCt.startsWith("image/")) return cleanCt;
  const lower = filename.toLowerCase();
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  return "image/png";
}

interface DownloadCheckEntry {
  installed?: boolean;
  downloading?: boolean;
}

async function checkOfficialWeights(
  flask: FlaskClient,
  paths: string[],
  signal?: AbortSignal
): Promise<DownloadCheckEntry[] | null> {
  const depCheck = await flask
    .requestJson<{ results?: DownloadCheckEntry[] }>(
      "POST",
      "/api/downloads/check",
      { body: { files: paths.map((p) => ({ path: p })) }, signal }
    )
    .catch(() => null);
  if (
    depCheck?.ok &&
    Array.isArray(depCheck.data?.results) &&
    depCheck.data.results.length === paths.length
  ) {
    return depCheck.data.results;
  }
  return null;
}

function buildMissingWeightFile(
  spec: OfficialModelVersion | undefined,
  targetPath: string,
  downloading: boolean,
  includeUrlFallback: boolean
): Record<string, unknown> {
  return {
    filename: spec?.filename || targetPath.split("/").pop() || targetPath,
    target_path: targetPath,
    ...(spec?.sha256
      ? { sha256: spec.sha256 }
      : includeUrlFallback && spec?.url
        ? { url: spec.url }
        : {}),
    ...(spec?.size_bytes ? { size_mb: Math.round(spec.size_bytes / (1024 * 1024)) } : {}),
    ...(downloading ? { downloading: true } : {}),
  };
}

async function runAndTrackPromptJob(
  taskCtx: NativeTaskContext,
  jobOpts: TrackAsyncJobParams,
  maxOutputChars: number,
  handlers: {
    onDone: (tracked: TrackAsyncJobResult) => Record<string, unknown>;
    backgroundBase: Record<string, unknown>;
  }
): Promise<ToolTextResult> {
  const tracked = await taskCtx.runtime.trackAsyncJob({
    sessionId: taskCtx.sessionId,
    ...jobOpts,
  });
  if (!tracked.background) {
    if (tracked.status === "done") {
      return toolOk(handlers.onDone(tracked), maxOutputChars);
    }
    return toolError({ error: tracked.summary, data: tracked.result }, maxOutputChars);
  }
  return toolOk(
    {
      ok: true,
      ...handlers.backgroundBase,
      background: true,
      task_id: tracked.task_id,
      status: tracked.status,
      summary: tracked.summary,
    },
    maxOutputChars
  );
}

const WD14_TAGGER_DIR = "{ComfyUI}/custom_nodes/ComfyUI-WD14-Tagger/models";

const KNOWN_WD14_TAGGER_VERSION_IDS: ReadonlyArray<{
  model: string;
  label: string;
  versionIds: readonly [number, number];
}> = [
  { model: "wd-eva02-large-tagger-v3", label: "WD EVA02 Large v3", versionIds: [-10000468, -10000469] },
  { model: "wd-vit-tagger-v3", label: "WD ViT v3", versionIds: [-10000470, -10000471] },
];

function getRequiredPreprocessorVersionIds(type: string, lineartAnime?: boolean): number[] {
  if (type === "pose") return [-10000386, -10000387];
  if (type === "depth") return [-10000388];
  if (type === "lineart") return lineartAnime ? [-10000437] : [-10000435, -10000436];
  return [];
}

function capStringList(
  names: unknown,
  maxItems = 150
): { list: string[]; total: number; truncated: boolean } {
  const arr = Array.isArray(names) ? names.filter((n): n is string => typeof n === "string") : [];
  return {
    list: arr.slice(0, maxItems),
    total: arr.length,
    truncated: arr.length > maxItems,
  };
}

function pickRecordKeys(
  raw: unknown,
  allowedKeys: Set<string>
): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (allowedKeys.has(k)) out[k] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

const DEFAULT_LORA_TRIGGER_LIMIT = 3;

function normalizeTriggerWordList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    const out: string[] = [];
    for (const item of raw) {
      if (typeof item !== "string") continue;
      for (const part of item.split(",")) {
        const w = part.trim();
        if (w) out.push(w);
      }
    }
    return out;
  }
  if (typeof raw === "string") {
    return raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function compactLoraTriggers(
  rawTriggers: unknown,
  rawTriggerMeta: unknown,
  allowedKeys: Set<string>,
  fullTriggers: boolean
): Record<string, unknown> | undefined {
  const pickedMeta = pickRecordKeys(rawTriggerMeta, allowedKeys);
  const pickedRaw = pickRecordKeys(rawTriggers, allowedKeys);
  const keys = new Set<string>([
    ...Object.keys(pickedMeta || {}),
    ...Object.keys(pickedRaw || {}),
  ]);
  if (keys.size === 0) return undefined;

  const out: Record<string, unknown> = {};
  for (const k of keys) {
    const metaObj =
      pickedMeta && pickedMeta[k] && typeof pickedMeta[k] === "object" && !Array.isArray(pickedMeta[k])
        ? (pickedMeta[k] as Record<string, unknown>)
        : undefined;
    const words =
      metaObj && Array.isArray(metaObj.words)
        ? normalizeTriggerWordList(metaObj.words)
        : normalizeTriggerWordList(pickedRaw?.[k]);
    if (words.length === 0) continue;

    const sources =
      metaObj && Array.isArray(metaObj.sources)
        ? metaObj.sources.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
        : [];
    const truncated = !fullTriggers && words.length > DEFAULT_LORA_TRIGGER_LIMIT;
    out[k] = {
      words: truncated ? words.slice(0, DEFAULT_LORA_TRIGGER_LIMIT) : words,
      total: words.length,
      ...(truncated ? { truncated: true } : {}),
      ...(sources.length > 0 ? { sources } : {}),
    };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function filterGenerateOptions(
  raw: Record<string, unknown>,
  modelType?: string,
  detailed = false,
  fullTriggers = false
): Record<string, unknown> {
  // 架构兼容性过滤已统一由后端 /api/generate/options?model_type=... 完成，此处仅做数量截断与字段精简。
  const ckpts = capStringList(raw.checkpoints);
  const loras = capStringList(raw.loras);
  const unets = capStringList(raw.unets);
  const clips = Array.isArray(raw.clips) ? raw.clips.slice(0, 150) : [];
  const vaes = Array.isArray(raw.vaes) ? raw.vaes.slice(0, 150) : [];

  const ckptSet = new Set(ckpts.list);
  const loraSet = new Set(loras.list);
  const unetSet = new Set(unets.list);

  const out: Record<string, unknown> = {
    ...(modelType ? { filtered_model_type: modelType } : {}),
    checkpoints: ckpts.list,
    ...(ckpts.truncated ? { checkpoints_total: ckpts.total } : {}),
    unets: unets.list,
    ...(unets.truncated ? { unets_total: unets.total } : {}),
    loras: loras.list,
    ...(loras.truncated ? { loras_total: loras.total } : {}),
    clips,
    vaes,
    samplers: raw.samplers,
    schedulers: raw.schedulers,
    controlnet_models: raw.controlnet_models,
    seedvr2_models: raw.seedvr2_models,
    aurasr_installed: raw.aurasr_installed,
    ultralytics_bbox_models: raw.ultralytics_bbox_models,
    sam_models: raw.sam_models,
    ...(Array.isArray(raw.latent_upscale_models)
      ? { latent_upscale_models: raw.latent_upscale_models.slice(0, 150) }
      : {}),
  };

  for (const key of ["unknown_checkpoints", "unknown_unets", "unknown_loras", "unknown_controlnets"] as const) {
    if (Array.isArray(raw[key]) && (raw[key] as unknown[]).length > 0) {
      out[key] = (raw[key] as unknown[]).slice(0, 150);
    }
  }

  const triggers = compactLoraTriggers(raw.lora_triggers, raw.lora_trigger_meta, loraSet, fullTriggers);
  if (triggers) out.lora_triggers = triggers;

  if (detailed) {
    const compactInfoMap = (rec: Record<string, unknown> | undefined) => {
      if (!rec) return undefined;
      const compacted: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(rec)) {
        const cleaned = compactDownloadTaskPayload(v);
        if (
          !fullTriggers &&
          cleaned &&
          typeof cleaned === "object" &&
          !Array.isArray(cleaned) &&
          Array.isArray((cleaned as Record<string, unknown>).trainedWords)
        ) {
          const item = { ...(cleaned as Record<string, unknown>) };
          const words = item.trainedWords as unknown[];
          if (words.length > DEFAULT_LORA_TRIGGER_LIMIT) {
            item.trainedWords = words.slice(0, DEFAULT_LORA_TRIGGER_LIMIT);
            item.trainedWords_total = words.length;
            item.trainedWords_truncated = true;
          }
          compacted[k] = item;
        } else {
          compacted[k] = cleaned;
        }
      }
      return compacted;
    };
    const cInfo = compactInfoMap(pickRecordKeys(raw.checkpoint_info, ckptSet));
    const lInfo = compactInfoMap(pickRecordKeys(raw.lora_info, loraSet));
    const uInfo = compactInfoMap(pickRecordKeys(raw.unet_info, unetSet));
    if (cInfo) out.checkpoint_info = cInfo;
    if (lInfo) out.lora_info = lInfo;
    if (uInfo) out.unet_info = uInfo;
  }

  return out;
}

export function createGenerateNativeTools(ctx: NativeToolContext): ToolDefinition[] {
  const { flask, maxOutputChars, getModelVision, taskCtx } = ctx;
  // === 1. 生图与创作辅助 ===
  const genGetOptions = defineTool({
    name: "gen_get_options",
    label: "查询本地可用模型与采样选项",
    description:
      "List installed ComfyUI checkpoints, UNets, LoRAs (with triggers), CLIPs, VAEs, latent upscalers, ControlNets, upscalers, samplers, and schedulers.",
    parameters: Type.Object({
      model_type: Type.Optional(
        Type.String({ description: "Architecture filter (e.g. sdxl, pony, illustrious, flux1, flux2dev, zimage, wan22_i2v, ltx25)" })
      ),
      detailed: Type.Optional(
        Type.Boolean({ description: "Include full model metadata (default: false)" })
      ),
      full_triggers: Type.Optional(
        Type.Boolean({
          description: "Return all LoRA trigger words without the default 3-tag truncation (default: false)",
        })
      ),
      include_embeddings: Type.Optional(
        Type.Boolean({ description: "Also fetch local embeddings (default: false)" })
      ),
      refresh: Type.Optional(Type.Boolean({ description: "Force refresh cache (default: false)" })),
    }),
    async execute(_id, params, signal) {
      const optQuery: Record<string, string> = {};
      if (params.refresh) optQuery.refresh = "1";
      if (params.model_type?.trim()) optQuery.model_type = params.model_type.trim();
      const [optResp, embResp] = await Promise.all([
        flask.requestJson<Record<string, unknown>>("GET", "/api/generate/options", {
          query: Object.keys(optQuery).length > 0 ? optQuery : undefined,
          signal,
        }),
        params.include_embeddings
          ? flask
              .requestJson<Record<string, unknown>>("GET", "/api/generate/embeddings", { signal })
              .catch(() => ({ ok: false, status: 500, data: {} as Record<string, unknown> }))
          : Promise.resolve(null),
      ]);
      if (!optResp.ok) {
        const supported =
          optResp.data &&
          typeof optResp.data === "object" &&
          Array.isArray((optResp.data as Record<string, unknown>).supported_model_types)
            ? ((optResp.data as Record<string, unknown>).supported_model_types as string[])
            : [];
        return formatFlaskError(
          optResp,
          maxOutputChars,
          supported.length > 0 ? `Supported model_type values: ${supported.join(", ")}.` : undefined
        );
      }
      const trimmed =
        optResp.data && typeof optResp.data === "object"
          ? filterGenerateOptions(optResp.data, params.model_type, Boolean(params.detailed), Boolean(params.full_triggers))
          : { raw: optResp.data };
      if (embResp) {
        trimmed.embeddings = embResp.ok ? embResp.data?.embeddings ?? [] : [];
      }
      return toolOk(trimmed, maxOutputChars);
    },
  });

  const genGetRuns = defineTool({
    name: "gen_get_runs",
    label: "查询生图队列、进度与历史",
    description: "Inspect ComfyUI queue, live progress, background-run state, and recent history.",
    parameters: Type.Object({
      scope: Type.Optional(
        Type.Union([Type.Literal("all"), Type.Literal("queue"), Type.Literal("history")], {
          description: "Default: all",
        })
      ),
      limit: Type.Optional(Type.Number({ description: "History items (1-20, default: 5)" })),
      prompt_id: Type.Optional(Type.String({ description: "Check status/outputs of a specific prompt_id" })),
    }),
    async execute(_id, params, signal) {
      const targetPid = params.prompt_id?.trim() || "";
      const scope = targetPid ? "all" : params.scope || "all";
      const wantQueue = scope === "all" || scope === "queue";
      const wantHistory = scope === "all" || scope === "history";
      const limit = Math.min(20, Math.max(1, Number(params.limit || 5)));

      const [queueResp, bgResp, histResp] = await Promise.all([
        wantQueue ? flask.requestJson<Record<string, unknown>>("GET", "/api/comfyui/queue", { signal }) : Promise.resolve(null),
        wantQueue ? flask.requestJson("GET", "/api/generate/background", { signal }) : Promise.resolve(null),
        wantHistory
          ? flask.requestJson<Record<string, unknown>>("GET", "/api/comfyui/history", {
              query: targetPid ? { prompt_id: targetPid } : { limit },
              signal,
            })
          : Promise.resolve(null),
      ]);

      const summarizeQueueItems = (rawList: unknown) => {
        if (!Array.isArray(rawList)) return [];
        return rawList.map((item) => {
          if (Array.isArray(item)) {
            const num = item[0];
            const pid = typeof item[1] === "string" ? item[1] : String(item[1] ?? "");
            const graph = item[2] && typeof item[2] === "object" ? Object.keys(item[2] as Record<string, unknown>).length : undefined;
            return { number: num, prompt_id: pid, ...(graph !== undefined ? { node_count: graph } : {}) };
          }
          return item;
        });
      };

      const out: Record<string, unknown> = {};
      let runningIds: string[] = [];
      let pendingIds: string[] = [];
      let liveProgress: unknown = undefined;

      if (queueResp) {
        const qData = queueResp.data && typeof queueResp.data === "object" ? (queueResp.data as Record<string, unknown>) : {};
        const queueErrKey = typeof qData.error_key === "string" && qData.error_key ? qData.error_key : undefined;
        out.queue_ok = queueResp.ok && !queueErrKey;
        const running = summarizeQueueItems(qData.queue_running);
        const pending = summarizeQueueItems(qData.queue_pending);
        runningIds = running.map((r) => String((r as Record<string, unknown>).prompt_id || "")).filter(Boolean);
        pendingIds = pending.map((r) => String((r as Record<string, unknown>).prompt_id || "")).filter(Boolean);
        liveProgress = qData.live_progress;
        out.queue = {
          queue_running: running,
          queue_pending: pending,
          ...(liveProgress ? { live_progress: liveProgress } : {}),
          ...(queueErrKey ? { error_key: queueErrKey } : {}),
        };
      }
      if (bgResp) {
        out.background_ok = bgResp.ok;
        out.background = bgResp.data;
      }
      if (histResp) {
        if (!histResp.ok && !wantQueue) {
          return formatFlaskError(histResp, maxOutputChars);
        }
        out.history_ok = histResp.ok;
        out.history = histResp.data;
      }
      if (wantQueue && !wantHistory && out.queue_ok === false) {
        return toolError(
          {
            status: queueResp?.ok ? undefined : queueResp?.status,
            error: "Failed to query ComfyUI queue",
            data: queueResp?.data,
            hint: "Check ComfyUI status with sys_inspect(sections=['comfyui']).",
          },
          maxOutputChars
        );
      }
      if (wantQueue && wantHistory && out.queue_ok === false && out.history_ok === false) {
        return toolError(
          {
            error: "Failed to query ComfyUI queue/history",
            data: queueResp?.data ?? histResp?.data,
            hint: "Check ComfyUI status with sys_inspect(sections=['comfyui']).",
          },
          maxOutputChars
        );
      }

      if (targetPid) {
        const histList = Array.isArray((histResp?.data as Record<string, unknown> | undefined)?.history)
          ? ((histResp!.data as Record<string, unknown>).history as Array<Record<string, unknown>>)
          : [];
        const histHit = histList.find((h) => h.prompt_id === targetPid);
        if (histHit) {
          out.prompt_id = targetPid;
          const rawStatus = typeof histHit.status === "string" ? histHit.status.toLowerCase() : "";
          const completedFlag = histHit.completed !== false;
          const promptStatus =
            rawStatus === "interrupted" || (!completedFlag && rawStatus !== "error")
              ? "interrupted"
              : rawStatus === "error"
                ? "error"
                : "completed";
          out.prompt_status = promptStatus;
          out.completed = promptStatus === "completed";
          out.images = histHit.images ?? [];
          if (promptStatus === "interrupted") {
            out.note = "Generation was interrupted before producing complete output.";
          } else if (promptStatus === "error" && typeof histHit.error === "string" && histHit.error) {
            out.error = histHit.error;
          }
        } else if (runningIds.includes(targetPid)) {
          out.prompt_id = targetPid;
          out.prompt_status = "running";
          if (liveProgress) out.live_progress = liveProgress;
          out.note = "Prompt is currently executing in ComfyUI and has not written to history yet.";
        } else if (pendingIds.includes(targetPid)) {
          out.prompt_id = targetPid;
          out.prompt_status = "pending";
          out.queue_position = pendingIds.indexOf(targetPid) + 1;
          out.note = "Prompt is waiting in the ComfyUI queue.";
        } else {
          out.prompt_id = targetPid;
          out.prompt_status = "not_found";
        }
      }
      return toolOk(out, maxOutputChars);
    },
  });

  const viewMedia = defineTool({
    name: "view_media",
    label: "查看图片或视频帧",
    description:
      "Load an image or sampled video frames (with metadata) from ComfyUI output/input/temp or chat attachments for visual inspection.",
    parameters: Type.Object({
      filename: Type.String({ description: "Relative file path (may include subfolder)" }),
      source: Type.Optional(
        Type.Union(
          [
            Type.Literal("output"),
            Type.Literal("input"),
            Type.Literal("temp"),
            Type.Literal("attachment"),
          ],
          { description: "Media location (default: output)" }
        )
      ),
      subfolder: Type.Optional(Type.String({ description: "Optional subfolder prefix" })),
      frames: Type.Optional(
        Type.Number({ minimum: 1, maximum: 9, description: "Video grid frame count (1-9, default: 4)" })
      ),
      timestamp: Type.Optional(
        Type.Number({ minimum: 0, description: "Video timestamp in seconds for single-frame view (overrides frames)" })
      ),
    }),
    async execute(_id, params, signal) {
      const source = params.source || "output";
      if (getModelVision && !getModelVision()) {
        return toolError(
          { error: "Current model does not support vision image input" },
          maxOutputChars
        );
      }

      const lower = params.filename.toLowerCase();
      const useVideoThumb =
        params.timestamp !== undefined ||
        params.frames !== undefined ||
        lower.endsWith(".mp4") ||
        lower.endsWith(".webm") ||
        lower.endsWith(".mov") ||
        lower.endsWith(".mkv") ||
        lower.endsWith(".avi") ||
        lower.endsWith(".m4v") ||
        lower.endsWith(".gif");

      let resp: { ok: boolean; status: number; contentType: string; buffer: Buffer; error?: string };
      let videoInfo: Record<string, unknown> | undefined;
      let sampledLabel = "";

      if (source === "attachment" && !useVideoThumb) {
        const relName =
          params.subfolder && !params.filename.includes("/")
            ? `${params.subfolder.replace(/^\/+|\/+$/g, "")}/${params.filename.trim()}`
            : params.filename.trim();
        resp = await flask.requestBinary(
          `/api/agent/attachments/${encodePathSegments(relName)}`,
          { maxBytes: MAX_MEDIA_FETCH_BYTES, signal }
        );
      } else if (source === "input" && !useVideoThumb) {
        const relName =
          params.subfolder && !params.filename.includes("/")
            ? `${params.subfolder.replace(/^\/+|\/+$/g, "")}/${params.filename}`
            : params.filename;
        resp = await flask.requestBinary("/api/generate/input-image-preview", {
          query: { name: relName },
          maxBytes: MAX_MEDIA_FETCH_BYTES,
          signal,
        });
      } else {
        const endpoint = useVideoThumb ? "/api/comfyui/video-thumb" : "/api/comfyui/view";
        let filename = params.filename;
        let subfolder = params.subfolder || "";
        if (!subfolder && filename.includes("/")) {
          const idx = filename.lastIndexOf("/");
          subfolder = filename.slice(0, idx).replace(/^\/+|\/+$/g, "");
          filename = filename.slice(idx + 1);
        }

        const thumbQuery: Record<string, string | number | undefined> = {
          filename,
          subfolder,
          type: source,
        };
        if (useVideoThumb) {
          if (params.timestamp !== undefined && Number.isFinite(params.timestamp)) {
            const ts = Math.max(0, Number(params.timestamp));
            thumbQuery.timestamp = ts;
            sampledLabel = `video frame @ ${ts.toFixed(1)}s`;
          } else {
            const count = Math.min(9, Math.max(1, Math.round(Number(params.frames ?? 4))));
            thumbQuery.frames = count;
            sampledLabel = count > 1 ? `video ${count}-frame grid` : "video frame";
          }
        }

        const [binResp, infoResp] = await Promise.all([
          flask.requestBinary(endpoint, {
            query: thumbQuery,
            maxBytes: useVideoThumb ? 6 * 1024 * 1024 : MAX_MEDIA_FETCH_BYTES,
            signal,
          }),
          useVideoThumb
            ? flask
                .requestJson<Record<string, unknown>>("GET", "/api/comfyui/video-info", {
                  query: { filename, subfolder, type: source },
                  signal,
                })
                .catch(() => null)
            : Promise.resolve(null),
        ]);
        resp = binResp;
        if (infoResp?.ok && infoResp.data && typeof infoResp.data === "object") {
          videoInfo = infoResp.data;
        }
      }

      if (!resp.ok) {
        let parsedError: string | undefined;
        let parsedData: unknown;
        if (resp.error && resp.error.trim().startsWith("{")) {
          try {
            const parsed = JSON.parse(resp.error);
            if (parsed && typeof parsed === "object") {
              parsedData = parsed;
              const rec = parsed as Record<string, unknown>;
              const rawMsg =
                (typeof rec.error === "string" && rec.error.trim()) ||
                (typeof rec.detail === "string" && rec.detail.trim()) ||
                (typeof rec.message === "string" && rec.message.trim()) ||
                "";
              if (rawMsg) parsedError = rawMsg;
            }
          } catch {
            // keep raw error text
          }
        }
        const isAttachment404 = source === "attachment" && resp.status === 404;
        return toolError(
          {
            status: resp.status,
            error: isAttachment404 ? "Chat attachment not found" : parsedError || resp.error || "Failed to read media",
            ...(parsedData ? { data: parsedData } : {}),
            ...(isAttachment404
              ? { hint: "Verify filename comes from this session's uploaded attachments, or use source='output'|'input'|'temp' for ComfyUI files." }
              : {}),
          },
          maxOutputChars
        );
      }
      const rawMime = detectImageMimeType(resp.buffer, resp.contentType, params.filename);
      let imageData = resp.buffer.toString("base64");
      let mimeType = rawMime;
      let dimNote: string | undefined;
      let resizedOk = false;
      try {
        const resized = await resizeImage(resp.buffer, rawMime);
        if (resized) {
          imageData = resized.data;
          mimeType = resized.mimeType;
          dimNote = formatDimensionNote(resized);
          resizedOk = true;
        }
      } catch {
        // Fall back to original bytes only when within inline model size limit
      }
      if (!resizedOk && Buffer.byteLength(imageData, "utf8") > MAX_INLINE_IMAGE_BASE64_BYTES) {
        return toolError(
          {
            error: "Image is too large for inline vision context and could not be resized",
            hint: "Retry with a smaller image or verify Photon image resizer is available.",
          },
          maxOutputChars
        );
      }

      let videoSummary = "";
      if (videoInfo) {
        const metaParts: string[] = [];
        if (typeof videoInfo.duration_sec === "number") metaParts.push(`${videoInfo.duration_sec}s`);
        if (typeof videoInfo.width === "number" && typeof videoInfo.height === "number") {
          metaParts.push(`${videoInfo.width}x${videoInfo.height}`);
        }
        if (typeof videoInfo.fps === "number") metaParts.push(`${videoInfo.fps}fps`);
        if (typeof videoInfo.video_codec === "string") metaParts.push(videoInfo.video_codec);
        if (videoInfo.has_audio === true) {
          const audioDetail = [
            typeof videoInfo.audio_codec === "string" ? videoInfo.audio_codec : "",
            typeof videoInfo.audio_sample_rate === "number" ? `${videoInfo.audio_sample_rate}Hz` : "",
            typeof videoInfo.audio_channels === "number" ? `${videoInfo.audio_channels}ch` : "",
          ]
            .filter(Boolean)
            .join(" ");
          metaParts.push(audioDetail ? `audio: ${audioDetail}` : "audio: yes");
        } else if (videoInfo.has_audio === false) {
          metaParts.push("no audio");
        }
        if (metaParts.length > 0) {
          videoSummary = ` | ${metaParts.join(", ")}`;
        }
      }

      const modeTag = sampledLabel ? `${sampledLabel}${videoSummary}` : `${mimeType}, ${resp.buffer.byteLength} bytes`;
      const headerText = `Loaded ${source}/${params.subfolder ? `${params.subfolder}/` : ""}${params.filename} (${modeTag})${dimNote ? `\n${dimNote}` : ""}`;
      return {
        content: [
          {
            type: "text" as const,
            text: headerText,
          },
          {
            type: "image" as const,
            data: imageData,
            mimeType,
          },
        ],
        details: {
          filename: params.filename,
          subfolder: params.subfolder || "",
          source,
          mimeType,
          bytes: resp.buffer.byteLength,
          ...(videoInfo ? { video_info: videoInfo } : {}),
        },
      };
    },
  });

  const genMedia = defineTool({
    name: "gen_media",
    label: "管理生图产物与素材",
    description:
      "Manage ComfyUI media files (list, read_metadata, copy_to_input, delete). Use view_media for visual inspection.",
    parameters: Type.Object({
      action: Type.Union([
        Type.Literal("list"),
        Type.Literal("read_metadata"),
        Type.Literal("copy_to_input"),
        Type.Literal("delete"),
      ]),
      source: Type.Optional(
        Type.Union(
          [
            Type.Literal("output"),
            Type.Literal("input"),
            Type.Literal("temp"),
            Type.Literal("attachment"),
          ],
          {
            description: "Media location (default: output; list/delete: output|input only)",
          }
        )
      ),
      filename: Type.Optional(Type.String({ description: "Relative file path (may include subfolder)" })),
      paths: Type.Optional(Type.Array(Type.String(), { description: "Batch relative paths for delete (max 100)" })),
      subfolder: Type.Optional(Type.String({ description: "Subfolder filter (list) or prefix for filename" })),
      media_type: Type.Optional(
        Type.Union([Type.Literal("all"), Type.Literal("image"), Type.Literal("video")], {
          description: "list filter (default: all)",
        })
      ),
      q: Type.Optional(Type.String({ description: "Substring filter for list" })),
      limit: Type.Optional(Type.Number({ minimum: 1, maximum: 100, description: "list page size (1-100, default: 30)" })),
      offset: Type.Optional(Type.Number({ minimum: 0, description: "list offset (default: 0)" })),
      include_workflow: Type.Optional(
        Type.Boolean({ description: "read_metadata: include UI workflow JSON (default: false)" })
      ),
    }),
    async execute(_id, params, signal) {
      const source = params.source || "output";

      if (params.action === "list") {
        if (source !== "output" && source !== "input") {
          return toolError(
            {
              error: `Invalid source '${source}' for list`,
              hint: "Use source='output' or source='input' for action='list'.",
            },
            maxOutputChars
          );
        }
        const mediaType = params.media_type || "all";
        const limit = Math.min(100, Math.max(1, Number(params.limit ?? 30)));
        const offset = Math.max(0, Number(params.offset ?? 0));
        const resp = await flask.requestJson<Record<string, unknown>>("GET", "/api/generate/media", {
          query: {
            dir: source,
            subfolder: params.subfolder,
            media_type: mediaType,
            q: params.q,
            limit,
            offset,
          },
          signal,
        });
        if (!resp.ok) return formatFlaskError(resp, maxOutputChars);
        return toolOk(resp.data, maxOutputChars);
      }

      if (params.action === "read_metadata") {
        const filename = params.filename?.trim() || "";
        if (!filename) {
          return toolError(
            {
              error: "filename is required for read_metadata",
              hint: "Pass a relative path from gen_media(action='list'), gen_get_runs, or an attachment filename with source='attachment'.",
            },
            maxOutputChars
          );
        }
        const resp = await flask.requestJson<Record<string, unknown>>("GET", "/api/generate/media/metadata", {
          query: {
            type: source,
            filename,
            subfolder: params.subfolder,
            ...(params.include_workflow ? { include_workflow: "1" } : {}),
          },
          signal,
        });
        if (!resp.ok) return formatFlaskError(resp, maxOutputChars);
        const metaData =
          params.include_workflow &&
          resp.data &&
          typeof resp.data === "object" &&
          !Array.isArray(resp.data) &&
          !("workflow" in resp.data)
            ? { ...resp.data, workflow: null }
            : resp.data;
        return toolOk(metaData, maxOutputChars);
      }

      if (params.action === "delete") {
        if (source !== "output" && source !== "input") {
          return toolError(
            {
              error: `Invalid source '${source}' for delete`,
              hint: "Use source='output' or source='input' for action='delete'.",
            },
            maxOutputChars
          );
        }
        const rawList: string[] = [];
        if (Array.isArray(params.paths)) {
          for (const p of params.paths) {
            if (typeof p === "string" && p.trim()) rawList.push(p.trim());
          }
        }
        if (params.filename?.trim()) {
          const fn = params.filename.trim();
          const sub = params.subfolder?.trim().replace(/^\/+|\/+$/g, "") || "";
          rawList.push(sub && !fn.includes("/") ? `${sub}/${fn}` : fn);
        }
        const paths = [...new Set(rawList)];
        if (paths.length === 0) {
          return toolError(
            {
              error: "paths or filename is required for delete",
              hint: "Provide relative file paths obtained from gen_media(action='list', source='output'|'input').",
            },
            maxOutputChars
          );
        }
        const resp = await flask.requestJson<Record<string, unknown>>("POST", "/api/generate/media/batch-delete", {
          body: { dir: source, paths },
          signal,
        });
        if (!resp.ok) return formatFlaskError(resp, maxOutputChars);
        const delData = resp.data && typeof resp.data === "object" ? resp.data : {};
        const deletedArr = Array.isArray(delData.deleted) ? delData.deleted : [];
        const hasErrors =
          delData.errors && typeof delData.errors === "object" && Object.keys(delData.errors).length > 0;
        if (deletedArr.length === 0 && hasErrors) {
          return toolError(
            {
              error: "Failed to delete requested media files",
              extra: delData,
            },
            maxOutputChars
          );
        }
        if (deletedArr.length > 0 && hasErrors) {
          return toolOk({ ...delData, ok: true, partial: true }, maxOutputChars);
        }
        return toolOk(delData, maxOutputChars);
      }

      // action === "copy_to_input"
      const filename = params.filename?.trim() || "";
      if (!filename) {
        return toolError(
          {
            error: "filename is required for copy_to_input",
            hint: "Provide an attachment filename or an output path from gen_media(action='list') or gen_get_runs.",
          },
          maxOutputChars
        );
      }
      if (source === "input") {
        return toolError(
          {
            error: "source='input' cannot be copied into input/",
            hint: "File is already in input/. Use source='output', 'temp', or 'attachment'.",
          },
          maxOutputChars
        );
      }
      if (source === "attachment") {
        const relName =
          params.subfolder && !filename.includes("/")
            ? `${params.subfolder.replace(/^\/+|\/+$/g, "")}/${filename}`
            : filename;
        const resp = await flask.requestJson(
          "POST",
          `/api/agent/attachments/${encodePathSegments(relName)}/copy-to-input`,
          { signal }
        );
        return resp.ok
          ? toolOk({ ok: true, ...(typeof resp.data === "object" && resp.data ? resp.data : { data: resp.data }) }, maxOutputChars)
          : formatFlaskError(resp, maxOutputChars);
      }
      const resp = await flask.requestJson("POST", "/api/generate/copy-output-image", {
        body: {
          filename,
          subfolder: params.subfolder || "",
          type: source,
        },
        signal,
      });
      return resp.ok
        ? toolOk({ ok: true, ...(typeof resp.data === "object" && resp.data ? resp.data : { data: resp.data }) }, maxOutputChars)
        : formatFlaskError(resp, maxOutputChars);
    },
  });

  const genInterrogateImage = defineTool({
    name: "gen_interrogate_image",
    label: "WD14 图片标签反推",
    description:
      "Run ComfyUI WD14 Tagger on an image in input/ root to extract Danbooru tags.",
    parameters: Type.Object({
      input_name: Type.String({ description: "Image filename in input/ root (subdirectories not supported)" }),
      model: Type.Optional(Type.String({ description: "WD14 model name (omit for default)" })),
      threshold: Type.Optional(Type.Number({ minimum: 0, maximum: 1, description: "General tag threshold (default: 0.35)" })),
      character_threshold: Type.Optional(Type.Number({ minimum: 0, maximum: 1, description: "Character tag threshold (default: 0.85)" })),
      exclude_tags: Type.Optional(Type.String({ description: "Comma-separated excluded tags" })),
      replace_underscore: Type.Optional(Type.Boolean({ description: "Default: true" })),
      wait_seconds: Type.Optional(Type.Number({ description: "Sync wait in seconds before backgrounding (0-60, default: 15)" })),
    }),
    async execute(toolCallId, params, signal) {
      const inputName = (params.input_name || "").trim();
      if (!inputName) {
        return toolError(
          {
            status: 400,
            error_code: "missing_input_name",
            error: "input_name is required",
            hint: "Provide an image filename located directly in ComfyUI input/ root.",
          },
          maxOutputChars
        );
      }
      if (inputName.includes("/") || inputName.includes("\\")) {
        return toolError(
          {
            status: 400,
            error_code: "subdirectory_not_supported",
            error: `Subdirectory path '${inputName}' is not supported by gen_interrogate_image`,
            hint: "WD14 Tagger only reads images directly in ComfyUI input/ root. Copy the image to input/ root first (e.g. via gen_media(action='copy_to_input')) and pass only the root filename.",
          },
          maxOutputChars
        );
      }

      let resolvedModel = params.model?.trim() || "";
      const resolveKnownTagger = (def: (typeof KNOWN_WD14_TAGGER_VERSION_IDS)[number]) => {
        const specs = def.versionIds
          .map((vid) => findOfficialModelVersionById(vid)?.version)
          .filter((v): v is NonNullable<typeof v> => Boolean(v && v.target_path));
        const totalBytes = specs.reduce((sum, v) => sum + (v.size_bytes || 0), 0);
        return {
          model: def.model,
          label: def.label,
          size_mb: totalBytes ? Math.round(totalBytes / (1024 * 1024)) : undefined,
          specs,
          paths: specs.length === 2
            ? specs.map((v) => v.target_path)
            : [`${WD14_TAGGER_DIR}/${def.model}.onnx`, `${WD14_TAGGER_DIR}/${def.model}.csv`],
        };
      };

      const checkTargets = resolvedModel
        ? (() => {
            const knownDef = KNOWN_WD14_TAGGER_VERSION_IDS.find((m) => m.model === resolvedModel);
            if (knownDef) return [resolveKnownTagger(knownDef)];
            return [
              {
                model: resolvedModel,
                label: undefined,
                size_mb: undefined,
                specs: [],
                paths: [
                  `${WD14_TAGGER_DIR}/${resolvedModel}.onnx`,
                  `${WD14_TAGGER_DIR}/${resolvedModel}.csv`,
                ],
              },
            ];
          })()
        : KNOWN_WD14_TAGGER_VERSION_IDS.map(resolveKnownTagger);

      const allPaths = checkTargets.flatMap((t) => t.paths);
      const depResults = await checkOfficialWeights(flask, allPaths, signal);

      if (depResults) {
        let cursor = 0;
        let readyModel: string | null = null;
        let anyDownloading = false;
        const missingOptions: Array<Record<string, unknown>> = [];

        for (const item of checkTargets) {
          const slice = depResults.slice(cursor, cursor + item.paths.length);
          cursor += item.paths.length;
          const allInstalled = slice.every((r) => r?.installed === true);
          if (allInstalled) {
            readyModel = item.model;
            break;
          }
          if (slice.some((r) => r?.downloading === true)) anyDownloading = true;
          const missingFiles = item.paths
            .map((p, idx) =>
              slice[idx]?.installed === true
                ? null
                : buildMissingWeightFile(item.specs[idx], p, Boolean(slice[idx]?.downloading), false)
            )
            .filter(Boolean);
          missingOptions.push({
            model: item.model,
            ...(item.label ? { label: item.label } : {}),
            ...(item.size_mb ? { size_mb: item.size_mb } : {}),
            missing_files: missingFiles,
          });
        }

        if (!readyModel) {
          return toolError(
            {
              error_code: "tagger_weights_missing",
              error: anyDownloading
                ? "WD14 Tagger model weights are currently downloading"
                : "Required WD14 Tagger model weights are not installed",
              hint: anyDownloading
                ? "Wait for the active download to finish, then retry gen_interrogate_image."
                : "Download a WD14 Tagger model pair (.onnx and .csv) via download_submit(sha256=..., filename=...) first, then retry gen_interrogate_image.",
              extra: { options: missingOptions },
            },
            maxOutputChars
          );
        }
        if (!resolvedModel && readyModel !== "wd-eva02-large-tagger-v3") {
          resolvedModel = readyModel;
        }
      }

      const form = new FormData();
      form.append("input_name", inputName);
      const taggerParams: Record<string, unknown> = {};
      if (resolvedModel) taggerParams.model = resolvedModel;
      if (params.threshold !== undefined) taggerParams.threshold = params.threshold;
      if (params.character_threshold !== undefined) taggerParams.character_threshold = params.character_threshold;
      if (params.exclude_tags !== undefined) taggerParams.exclude_tags = params.exclude_tags;
      if (params.replace_underscore !== undefined) taggerParams.replace_underscore = params.replace_underscore;
      if (Object.keys(taggerParams).length > 0) {
        form.append("params", JSON.stringify(taggerParams));
      }

      const submitResp = await flask.requestFormData<{ prompt_id?: string }>(
        "/api/generate/interrogate",
        form,
        { timeoutMs: 25_000, signal }
      );
      if (!submitResp.ok || !submitResp.data?.prompt_id) {
        return formatFlaskError(
          submitResp,
          maxOutputChars,
          "Verify ComfyUI is running, a WD14 Tagger model is installed, and input_name exists in input/ root."
        );
      }

      const promptId = submitResp.data.prompt_id;
      if (taskCtx) {
        return runAndTrackPromptJob(
          taskCtx,
          {
            callId: toolCallId,
            toolName: "gen_interrogate_image",
            label: `Tagging (${params.input_name})`,
            kind: "interrogate",
            targetId: promptId,
            waitSeconds: params.wait_seconds ?? 15,
            signal,
          },
          maxOutputChars,
          {
            onDone: (tracked) => {
              const resObj =
                tracked.result && typeof tracked.result === "object"
                  ? (tracked.result as Record<string, unknown>)
                  : {};
              return { ok: true, prompt_id: promptId, tags: String(resObj.tags ?? "") };
            },
            backgroundBase: { prompt_id: promptId },
          }
        );
      }

      const resResp = await flask.requestJson<{ tags?: string; prompt_id?: string }>(
        "GET",
        "/api/generate/interrogate-result",
        { query: { prompt_id: promptId }, signal }
      );
      if (resResp.ok && typeof resResp.data?.tags === "string") {
        return toolOk({ ok: true, prompt_id: promptId, tags: resResp.data.tags }, maxOutputChars);
      }
      return toolOk({ ok: true, prompt_id: promptId, status: "running" }, maxOutputChars);
    },
  });

  const genPreprocessImage = defineTool({
    name: "gen_preprocess_image",
    label: "ControlNet 图像/视频预处理",
    description:
      "Preprocess an input/ image or video into a ControlNet map (returns output_filename for control_nets.<type>.image).",
    parameters: Type.Object({
      input_name: Type.String({ description: "Relative path in input/" }),
      type: Type.Union([
        Type.Literal("pose"),
        Type.Literal("canny"),
        Type.Literal("depth"),
        Type.Literal("lineart"),
      ], { description: "Preprocessor type" }),
      resolution: Type.Optional(Type.Number({ minimum: 64, description: "Target resolution in px (default: 1024)" })),
      detect_body: Type.Optional(Type.Boolean({ description: "(pose) default: true" })),
      detect_hand: Type.Optional(Type.Boolean({ description: "(pose) default: true" })),
      detect_face: Type.Optional(Type.Boolean({ description: "(pose) default: true" })),
      low_threshold: Type.Optional(Type.Number({ minimum: 0, maximum: 255, description: "(canny) default: 100" })),
      high_threshold: Type.Optional(Type.Number({ minimum: 0, maximum: 255, description: "(canny) default: 200" })),
      lineart_anime: Type.Optional(Type.Boolean({ description: "(lineart) anime mode" })),
      wait_seconds: Type.Optional(Type.Number({ description: "Sync wait in seconds before backgrounding (0-60, default: 15)" })),
    }),
    async execute(toolCallId, params, signal) {
      const inputName = (params.input_name || "").trim();
      if (!inputName) {
        return toolError(
          {
            status: 400,
            error_code: "missing_input_name",
            error: "input_name is required",
            hint: "Provide an existing file path relative to ComfyUI input/.",
          },
          maxOutputChars
        );
      }
      if (
        inputName.startsWith("/") ||
        inputName.startsWith("\\") ||
        inputName.split(/[\\/]/).includes("..")
      ) {
        return toolError(
          {
            status: 400,
            error_code: "invalid_file",
            error: `Invalid input_name '${inputName}'`,
            hint: "Pass a relative path inside ComfyUI input/ without leading slashes or '..'.",
          },
          maxOutputChars
        );
      }

      const reqVersionIds = getRequiredPreprocessorVersionIds(params.type, params.lineart_anime);
      if (reqVersionIds.length > 0) {
        const reqSpecs = reqVersionIds
          .map((vid) => findOfficialModelVersionById(vid))
          .filter((hit): hit is NonNullable<typeof hit> => Boolean(hit && hit.version.target_path));
        if (reqSpecs.length > 0) {
          // Batch input file existence check together with preprocessor weights in a single roundtrip.
          const inputCheckPath = `{ComfyUI}/input/${inputName.replace(/\\/g, "/")}`;
          const checkResults = await checkOfficialWeights(
            flask,
            [inputCheckPath, ...reqSpecs.map((s) => s.version.target_path)],
            signal
          );
          if (checkResults) {
            const [inputStatus, ...depResults] = checkResults;
            if (inputStatus?.installed === false) {
              return toolError(
                {
                  status: 404,
                  error_code: "file_not_found",
                  error: `Input file '${inputName}' not found in ComfyUI input/`,
                  hint: "Call gen_media(action='list', source='input') to verify available input filenames.",
                },
                maxOutputChars
              );
            }
            const missingFiles: Array<Record<string, unknown>> = [];
            let anyDownloading = false;
            reqSpecs.forEach((spec, idx) => {
              const st = depResults[idx];
              if (st?.installed === true) return;
              if (st?.downloading === true) anyDownloading = true;
              missingFiles.push(
                buildMissingWeightFile(
                  spec.version,
                  spec.version.target_path,
                  Boolean(st?.downloading),
                  true
                )
              );
            });
            if (missingFiles.length > 0) {
              return toolError(
                {
                  error_code: "preprocessor_weights_missing",
                  error: anyDownloading
                    ? `Preprocessor '${params.type}' weights are currently downloading`
                    : `Preprocessor '${params.type}' weights are not installed`,
                  hint: anyDownloading
                    ? "Wait for the active download to finish, then retry gen_preprocess_image."
                    : "Download the missing preprocessor weights via download_submit(sha256=...) first so they go through ComfyCarry's download engine, then retry gen_preprocess_image.",
                  extra: {
                    type: params.type,
                    missing_files: missingFiles,
                  },
                },
                maxOutputChars
              );
            }
          }
        }
      }

      const form = new FormData();
      form.append("input_name", inputName);
      form.append("type", params.type);
      const ppParams: Record<string, unknown> = {};
      if (params.resolution !== undefined) ppParams.resolution = params.resolution;
      if (params.detect_body !== undefined) ppParams.detect_body = params.detect_body;
      if (params.detect_hand !== undefined) ppParams.detect_hand = params.detect_hand;
      if (params.detect_face !== undefined) ppParams.detect_face = params.detect_face;
      if (params.low_threshold !== undefined) ppParams.low_threshold = params.low_threshold;
      if (params.high_threshold !== undefined) ppParams.high_threshold = params.high_threshold;
      if (params.lineart_anime !== undefined) ppParams.lineart_anime = params.lineart_anime;
      if (Object.keys(ppParams).length > 0) {
        form.append("params", JSON.stringify(ppParams));
      }

      const submitResp = await flask.requestFormData<{ prompt_id?: string; output_filename?: string }>(
        "/api/generate/preprocess",
        form,
        { timeoutMs: 25_000, signal }
      );
      if (!submitResp.ok || !submitResp.data?.prompt_id) {
        return formatFlaskError(
          submitResp,
          maxOutputChars,
          "Verify ComfyUI is running and input_name exists in input/."
        );
      }

      const promptId = submitResp.data.prompt_id;
      const outputFilename = submitResp.data.output_filename || "";
      if (taskCtx) {
        const base = {
          prompt_id: promptId,
          type: params.type,
          output_filename: outputFilename,
        };
        return runAndTrackPromptJob(
          taskCtx,
          {
            callId: toolCallId,
            toolName: "gen_preprocess_image",
            label: `Preprocess ${params.type} (${params.input_name})`,
            kind: "preprocess",
            targetId: promptId,
            waitSeconds: params.wait_seconds ?? 15,
            extra: { type: params.type, output_filename: outputFilename },
            signal,
          },
          maxOutputChars,
          {
            onDone: () => ({ ok: true, ...base }),
            backgroundBase: base,
          }
        );
      }

      return toolOk(
        {
          ok: true,
          prompt_id: promptId,
          type: params.type,
          output_filename: outputFilename,
          status: "running",
        },
        maxOutputChars
      );
    },
  });


  return [
    genGetOptions,
    genGetRuns,
    viewMedia,
    genMedia,
    genInterrogateImage,
    genPreprocessImage,
  ];
}
