import {
  defineTool,
  formatDimensionNote,
  resizeImage,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
  FlaskClient,
  stripHtml,
  truncateHeadTail,
} from "../flask-client.js";
import {
  formatCaughtError,
  formatFlaskError,
  toolError,
  toolOk,
  toolTextOk,
} from "./result.js";
import { findOfficialModelVersion, searchOfficialModels } from "./official-models.js";
import { listAvailableSkills, readSkillByName } from "../skills.js";
import { compactDownloadTaskPayload, type TaskRuntime } from "../task-runtime.js";
import type { AgentMode } from "../types.js";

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

export interface NativeTaskContext {
  runtime: TaskRuntime;
  sessionId: string;
}

export interface NativeSkillContext {
  bundleDir: string;
  dataDir: string;
  getMode: () => AgentMode;
}

const CIVITAI_TYPE_MAP: Record<string, string> = {
  checkpoint: "Checkpoint",
  checkpoints: "Checkpoint",
  lora: "LORA",
  loras: "LORA",
  locon: "LORA",
  embedding: "TextualInversion",
  embeddings: "TextualInversion",
  textualinversion: "TextualInversion",
  controlnet: "Controlnet",
  upscaler: "Upscaler",
  upscale: "Upscaler",
  upscale_models: "Upscaler",
  vae: "VAE",
  poses: "Poses",
};

const KNOWN_MODEL_DIR_KEYS = new Set([
  "checkpoints",
  "loras",
  "controlnet",
  "model_patches",
  "vae",
  "upscale_models",
  "embeddings",
  "clip",
  "unet",
  "clip_vision",
  "style_models",
  "ipadapter",
  "instantid",
  "hypernetworks",
  "gligen",
  "photomaker",
  "pulid",
  "diffusers",
  "diffusion_models",
  "text_encoders",
  "unet_gguf",
  "clip_gguf",
  "onnx",
  "latent_upscale_models",
  "vae_approx",
  "configs",
  "seedvr2",
  "ultralytics",
  "ultralytics_bbox",
  "ultralytics_segm",
  "sams",
  "animatediff_models",
  "animatediff_motion_lora",
  "mmdets_bbox",
  "mmdets_segm",
  "reactor",
  "insightface",
  "facerestore_models",
  "aura-sr",
  "lbw_models",
  "intrinsic_loras",
  "wildcards",
  "poses",
  "workflows",
]);

function escapeMeiliString(val: string): string {
  return val.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function normalizeCheckFileSpec(spec: {
  path?: string;
  save_dir?: string;
  model_type?: string;
  filename?: string;
}): Record<string, string> {
  const out: Record<string, string> = {};
  const rawPath = (spec.path || "").trim();
  const rawSaveDir = (spec.save_dir || "").trim();
  const rawModelType = (spec.model_type || "").trim();
  const rawFilename = (spec.filename || "").trim();

  if (rawPath) {
    if (rawPath.startsWith("/") || rawPath.startsWith("{")) {
      out.path = rawPath;
    } else if (rawPath.startsWith("models/")) {
      out.path = `{ComfyUI}/${rawPath}`;
    } else {
      const firstSeg = rawPath.split("/")[0] || "";
      out.path = KNOWN_MODEL_DIR_KEYS.has(firstSeg)
        ? `{ComfyUI}/models/${rawPath}`
        : `{ComfyUI}/${rawPath}`;
    }
    return out;
  }

  if (rawSaveDir) {
    out.save_dir =
      !rawSaveDir.includes("/") && KNOWN_MODEL_DIR_KEYS.has(rawSaveDir)
        ? `{ComfyUI}/models/${rawSaveDir}`
        : rawSaveDir;
  } else if (rawModelType) {
    out.save_dir = `{ComfyUI}/models/${rawModelType}`;
  }
  if (rawFilename) out.filename = rawFilename;
  return out;
}

function wrapSafeExecute(tool: ToolDefinition, maxOutputChars: number): ToolDefinition {
  const origExecute = tool.execute;
  return {
    ...tool,
    async execute(toolCallId, params, signal, onUpdate, ctx) {
      try {
        return await origExecute(toolCallId, params, signal, onUpdate, ctx);
      } catch (err) {
        if (signal?.aborted) throw err;
        return formatCaughtError(err, maxOutputChars);
      }
    },
  };
}

function encodePathSegments(relPath: string): string {
  return relPath
    .split("/")
    .filter((s) => s.length > 0)
    .map((s) => encodeURIComponent(s))
    .join("/");
}

function formatLogEntries(
  rawEntries: unknown[],
  opts: {
    query?: string;
    errorsOnly?: boolean;
    contextLines?: number;
    maxLines?: number;
  }
): { text: string; returned_lines: number; matched_lines?: number } {
  const normalized = rawEntries.map((e) => {
    if (typeof e === "string") {
      return { line: null as number | null, text: e, level: "info" };
    }
    if (e && typeof e === "object") {
      const obj = e as Record<string, unknown>;
      const text = typeof obj.text === "string" ? obj.text : JSON.stringify(e);
      const line = typeof obj.line === "number" && Number.isFinite(obj.line) ? obj.line : null;
      const level = typeof obj.level === "string" ? obj.level.toLowerCase() : "info";
      return { line, text, level };
    }
    return { line: null as number | null, text: JSON.stringify(e), level: "info" };
  });

  const fmtLine = (entry: { line: number | null; text: string }) =>
    entry.line !== null ? `[${entry.line}] ${entry.text}` : entry.text;

  const query = (opts.query || "").trim().toLowerCase();
  const errorsOnly = Boolean(opts.errorsOnly);

  if (!query && !errorsOnly) {
    const slice = opts.maxLines ? normalized.slice(-opts.maxLines) : normalized;
    const text = slice.map(fmtLine).join("\n");
    return { text, returned_lines: slice.length };
  }

  const errPattern = /error|exception|traceback|fatal|oom|out of memory|cuda error|warn/i;
  const infoTagPattern = /\[\s*INFO\s*\]/i;
  const okHttpAccessPattern = /"(?:GET|POST|PUT|DELETE|HEAD|OPTIONS|PATCH)\s+[^"]+"\s+[23]\d\d\b/;
  const hardErrInInfoPattern = /traceback|exception|out of memory|cuda error|\boom\b|runtimeerror|valueerror|keyerror/i;
  const matchedIndices: number[] = [];
  for (let i = 0; i < normalized.length; i++) {
    const entry = normalized[i]!;
    let hitErr = true;
    if (errorsOnly) {
      if (
        (infoTagPattern.test(entry.text) || okHttpAccessPattern.test(entry.text)) &&
        !hardErrInInfoPattern.test(entry.text)
      ) {
        hitErr = false;
      } else {
        hitErr = entry.level === "error" || entry.level === "warn" || errPattern.test(entry.text);
      }
    }
    const hitQuery = !query || entry.text.toLowerCase().includes(query);
    if (hitErr && hitQuery) {
      matchedIndices.push(i);
    }
  }

  if (matchedIndices.length === 0) {
    return { text: "", returned_lines: 0, matched_lines: 0 };
  }

  const ctx = Math.min(5, Math.max(0, Number(opts.contextLines ?? 2)));
  const ranges: Array<[number, number]> = [];
  for (const idx of matchedIndices) {
    const start = Math.max(0, idx - ctx);
    const end = Math.min(normalized.length - 1, idx + ctx);
    const prev = ranges[ranges.length - 1];
    if (prev && start <= prev[1] + 1) {
      prev[1] = Math.max(prev[1], end);
    } else {
      ranges.push([start, end]);
    }
  }

  const chunks: string[] = [];
  let returned = 0;
  const maxLines = opts.maxLines ?? 200;
  // Prefer most recent matches when output exceeds maxLines.
  const selectedRanges: Array<[number, number]> = [];
  for (let i = ranges.length - 1; i >= 0; i--) {
    const [s, e] = ranges[i]!;
    const remaining = maxLines - returned;
    if (remaining <= 0) break;
    const len = e - s + 1;
    if (len > remaining) {
      if (selectedRanges.length > 0) break;
      selectedRanges.unshift([e - remaining + 1, e]);
      returned += remaining;
      break;
    }
    selectedRanges.unshift([s, e]);
    returned += len;
  }
  for (const [s, e] of selectedRanges) {
    const block = normalized
      .slice(s, e + 1)
      .map(fmtLine)
      .join("\n");
    chunks.push(block);
  }
  return {
    text: chunks.join("\n---\n"),
    returned_lines: returned,
    matched_lines: matchedIndices.length,
  };
}

interface InstalledPluginRaw {
  cnr_id?: string;
  aux_id?: string;
  ver?: string;
  enabled?: boolean;
  is_nightly?: boolean;
}

interface AvailablePluginRaw {
  title?: string;
  description?: string;
  repository?: string;
  reference?: string;
  author?: string;
  stars?: number;
  version?: string;
  cnr_latest?: string;
  last_update?: string;
  files?: unknown;
  [key: string]: unknown;
}

function extractAvailablePacks(raw: unknown): Record<string, AvailablePluginRaw> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  if (obj.node_packs && typeof obj.node_packs === "object" && !Array.isArray(obj.node_packs)) {
    return obj.node_packs as Record<string, AvailablePluginRaw>;
  }
  return obj as Record<string, AvailablePluginRaw>;
}

function resolveInstalledEntry(
  installed: Record<string, InstalledPluginRaw>,
  target: string
): { dirName: string; entry: InstalledPluginRaw } | null {
  const trimmed = target.trim();
  if (!trimmed) return null;
  if (installed[trimmed]) return { dirName: trimmed, entry: installed[trimmed]! };
  const lower = trimmed.toLowerCase();
  for (const [dirName, entry] of Object.entries(installed)) {
    if (
      dirName.toLowerCase() === lower ||
      (entry.cnr_id && entry.cnr_id.toLowerCase() === lower) ||
      (entry.aux_id && entry.aux_id.toLowerCase() === lower)
    ) {
      return { dirName, entry };
    }
  }
  return null;
}

function resolveAvailableEntry(
  packs: Record<string, AvailablePluginRaw>,
  target: string
): { id: string; pack: AvailablePluginRaw } | null {
  const trimmed = target.trim();
  if (!trimmed) return null;
  if (packs[trimmed]) return { id: trimmed, pack: packs[trimmed]! };
  const lower = trimmed.toLowerCase();
  for (const [id, pack] of Object.entries(packs)) {
    if (
      id.toLowerCase() === lower ||
      (typeof pack.title === "string" && pack.title.toLowerCase() === lower)
    ) {
      return { id, pack };
    }
  }
  return null;
}

function normalizeWildcardName(raw: string): string {
  return raw
    .trim()
    .replace(/^\/+|\/+$/g, "")
    .replace(/\.txt$/i, "");
}

function matchesArchFilter(arch: string | undefined, modelType: string): boolean {
  const mt = modelType.trim().toLowerCase();
  if (!mt) return true;
  const a = (arch || "").trim().toLowerCase();
  if (!a || a === "unknown") return true;
  if (a === mt) return true;

  // Match shared architecture families so soft architectures (pony/illustrious/noobai -> sdxl,
  // flux1_schnell -> flux1, wan22_i2v -> wan, zimage_turbo -> zimage, etc.) filter accurately.
  if (mt === "sdxl" || mt === "pony" || mt === "illustrious" || mt === "noobai" || mt === "noobai_vpred") {
    return a.includes("sdxl") || a.includes("pony") || a.includes("illustrious") || a.includes("noob");
  }
  if (mt.startsWith("flux2")) return a.includes("flux2") || a.includes("flux.2");
  if (mt.startsWith("flux")) return (a.includes("flux") && !a.includes("flux2")) || a.includes("kontext");
  if (mt.startsWith("wan")) return a.includes("wan");
  if (mt.startsWith("zimage")) return a.includes("zimage") || a.includes("z-image");
  if (mt.startsWith("qwen")) return a.includes("qwen");
  if (mt.startsWith("krea")) return a.includes("krea");
  if (mt.startsWith("minimax")) return a.includes("minimax") || a.includes("hailuo");
  return a.includes(mt) || mt.includes(a);
}

function filterModelListByArch(
  names: unknown,
  archMap: unknown,
  modelType?: string
): { list: string[]; total: number; truncated: boolean } {
  const arr = Array.isArray(names) ? names.filter((n): n is string => typeof n === "string") : [];
  const map =
    archMap && typeof archMap === "object" && !Array.isArray(archMap)
      ? (archMap as Record<string, string>)
      : {};
  const filtered = modelType
    ? arr.filter((n) => matchesArchFilter(map[n], modelType))
    : arr;
  const maxItems = 150;
  return {
    list: filtered.slice(0, maxItems),
    total: filtered.length,
    truncated: filtered.length > maxItems,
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

function compactLoraTriggers(
  raw: unknown,
  allowedKeys: Set<string>,
  detailed: boolean
): Record<string, unknown> | undefined {
  const picked = pickRecordKeys(raw, allowedKeys);
  if (!picked || detailed) return picked;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(picked)) {
    if (Array.isArray(v)) {
      const strs = v.filter((x): x is string => typeof x === "string");
      out[k] = strs.length > 12 ? [...strs.slice(0, 12), `...(+${strs.length - 12})`] : strs;
    } else if (typeof v === "string") {
      out[k] = v.length > 220 ? `${v.slice(0, 220)}…` : v;
    } else {
      out[k] = v;
    }
  }
  return out;
}

function filterGenerateOptions(
  raw: Record<string, unknown>,
  modelType?: string,
  detailed = false
): Record<string, unknown> {
  const ckpts = filterModelListByArch(raw.checkpoints, raw.checkpoint_archs, modelType);
  const loras = filterModelListByArch(raw.loras, raw.lora_archs, modelType);
  const unets = filterModelListByArch(raw.unets, raw.unet_archs, modelType);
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
  };

  const triggers = compactLoraTriggers(raw.lora_triggers, loraSet, detailed);
  if (triggers) out.lora_triggers = triggers;

  if (detailed) {
    const compactInfoMap = (rec: Record<string, unknown> | undefined) => {
      if (!rec) return undefined;
      const compacted: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(rec)) {
        compacted[k] = compactDownloadTaskPayload(v);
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

function trimCivitaiHit(item: Record<string, unknown>): Record<string, unknown> {
  const rawVersions = Array.isArray(item.versions)
    ? (item.versions as Record<string, unknown>[])
    : Array.isArray(item.modelVersions)
      ? (item.modelVersions as Record<string, unknown>[])
      : item.version && typeof item.version === "object"
        ? [item.version as Record<string, unknown>]
        : [];

  const versions = rawVersions.slice(0, 5).map((v) => ({
    id: v.id,
    name: v.name,
    base_model: v.baseModel,
    trained_words: Array.isArray(v.trainedWords) ? v.trainedWords.slice(0, 10) : undefined,
    files: Array.isArray(v.files)
      ? (v.files as Record<string, unknown>[]).slice(0, 3).map((f) => ({
          id: f.id,
          name: f.name,
          size_kb: f.sizeKB,
          primary: f.primary,
        }))
      : undefined,
  }));

  const rawImages = Array.isArray(item.images)
    ? (item.images as Record<string, unknown>[])
    : item.version && typeof item.version === "object" && Array.isArray((item.version as Record<string, unknown>).images)
      ? ((item.version as Record<string, unknown>).images as Record<string, unknown>[])
      : [];
  const rawPreview = rawImages.find((img) => typeof img?.url === "string")?.url as string | undefined;
  const previewUrl = rawPreview
    ? /^https?:\/\//i.test(rawPreview)
      ? rawPreview
      : `https://image.civitai.com/xG1nkqKTMzGDvpLrqFT7WA/${rawPreview}/width=450/default.jpg`
    : undefined;
  const userObj = item.user && typeof item.user === "object" ? (item.user as Record<string, unknown>) : undefined;

  return {
    id: item.id,
    name: item.name,
    type: item.type,
    author: typeof userObj?.username === "string" ? userObj.username : undefined,
    availability: item.availability,
    nsfw_level: Array.isArray(item.nsfwLevel) ? item.nsfwLevel[0] : item.nsfwLevel ?? item.nsfw,
    metrics: item.metrics ?? item.stats,
    versions: versions.length > 0 ? versions : undefined,
    preview_url: previewUrl,
  };
}

export function createNativeTools(
  flask: FlaskClient,
  maxOutputChars = 16_000,
  getModelVision?: () => boolean,
  taskCtx?: NativeTaskContext,
  skillCtx?: NativeSkillContext
): ToolDefinition[] {
  // === 1. 生图与创作辅助 ===
  const genGetOptions = defineTool({
    name: "gen_get_options",
    label: "查询本地可用模型与采样选项",
    description:
      "List installed ComfyUI checkpoints, UNets, LoRAs (with triggers), CLIPs, VAEs, ControlNets, upscalers, samplers, and schedulers (capped at 150 per category).",
    parameters: Type.Object({
      model_type: Type.Optional(
        Type.String({ description: "Architecture filter (e.g. sdxl, pony, illustrious, flux1, flux2dev, zimage, wan22_i2v)" })
      ),
      detailed: Type.Optional(
        Type.Boolean({ description: "Include full metadata & untruncated LoRA triggers (default: false)" })
      ),
      include_embeddings: Type.Optional(
        Type.Boolean({ description: "Also fetch local embeddings (default: false)" })
      ),
      refresh: Type.Optional(Type.Boolean({ description: "Force refresh cache (default: false)" })),
    }),
    async execute(_id, params, signal) {
      const [optResp, embResp] = await Promise.all([
        flask.requestJson<Record<string, unknown>>("GET", "/api/generate/options", {
          query: params.refresh ? { refresh: "1" } : undefined,
          signal,
        }),
        params.include_embeddings
          ? flask
              .requestJson<Record<string, unknown>>("GET", "/api/generate/embeddings", { signal })
              .catch(() => ({ ok: false, status: 500, data: {} as Record<string, unknown> }))
          : Promise.resolve(null),
      ]);
      if (!optResp.ok) {
        return formatFlaskError(optResp, maxOutputChars);
      }
      const trimmed =
        optResp.data && typeof optResp.data === "object"
          ? filterGenerateOptions(optResp.data, params.model_type, Boolean(params.detailed))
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
        out.queue_ok = queueResp.ok;
        const qData = queueResp.data && typeof queueResp.data === "object" ? queueResp.data : {};
        const running = summarizeQueueItems((qData as Record<string, unknown>).queue_running);
        const pending = summarizeQueueItems((qData as Record<string, unknown>).queue_pending);
        runningIds = running.map((r) => String((r as Record<string, unknown>).prompt_id || "")).filter(Boolean);
        pendingIds = pending.map((r) => String((r as Record<string, unknown>).prompt_id || "")).filter(Boolean);
        liveProgress = (qData as Record<string, unknown>).live_progress;
        out.queue = {
          queue_running: running,
          queue_pending: pending,
          ...(liveProgress ? { live_progress: liveProgress } : {}),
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

  const genViewMedia = defineTool({
    name: "gen_view_media",
    label: "查看图片或视频首帧",
    description: "Load an image or video first-frame thumbnail (max 6MB) for visual inspection.",
    parameters: Type.Object({
      filename: Type.String({ description: "Filename (may include subfolder for ComfyUI dirs)" }),
      subfolder: Type.Optional(Type.String({ description: "Optional subfolder" })),
      type: Type.Optional(
        Type.Union(
          [
            Type.Literal("output"),
            Type.Literal("temp"),
            Type.Literal("input"),
            Type.Literal("attachment"),
          ],
          { description: "Default: output" }
        )
      ),
      is_video: Type.Optional(Type.Boolean({ description: "Extract video first frame" })),
    }),
    async execute(_id, params, signal) {
      const mediaType = params.type || "output";
      if (getModelVision && !getModelVision()) {
        return toolError(
          { error: "Current model does not support vision image input" },
          maxOutputChars
        );
      }

      const lower = params.filename.toLowerCase();
      const useVideoThumb =
        Boolean(params.is_video) ||
        lower.endsWith(".mp4") ||
        lower.endsWith(".webm") ||
        lower.endsWith(".mov") ||
        lower.endsWith(".mkv") ||
        lower.endsWith(".avi") ||
        lower.endsWith(".m4v") ||
        lower.endsWith(".gif");

      let resp: { ok: boolean; status: number; contentType: string; buffer: Buffer; error?: string };
      if (mediaType === "attachment" && !useVideoThumb) {
        resp = await flask.requestBinary(
          `/api/agent/attachments/${encodeURIComponent(params.filename.trim())}`,
          { maxBytes: 6 * 1024 * 1024, signal }
        );
      } else if (mediaType === "input" && !useVideoThumb) {
        const relName =
          params.subfolder && !params.filename.includes("/")
            ? `${params.subfolder.replace(/^\/+|\/+$/g, "")}/${params.filename}`
            : params.filename;
        resp = await flask.requestBinary("/api/generate/input-image-preview", {
          query: { name: relName },
          maxBytes: 6 * 1024 * 1024,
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
        resp = await flask.requestBinary(endpoint, {
          query: {
            filename,
            subfolder,
            type: mediaType,
          },
          maxBytes: 6 * 1024 * 1024,
          signal,
        });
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
        const isAttachment404 = mediaType === "attachment" && resp.status === 404;
        return toolError(
          {
            status: resp.status,
            error: isAttachment404 ? "Chat attachment not found" : parsedError || resp.error || "Failed to read media",
            ...(parsedData ? { data: parsedData } : {}),
            ...(isAttachment404
              ? { hint: "Verify filename comes from this session's uploaded attachments, or use output/input/temp for ComfyUI files." }
              : {}),
          },
          maxOutputChars
        );
      }
      const rawMime = detectImageMimeType(resp.buffer, resp.contentType, params.filename);
      let imageData = resp.buffer.toString("base64");
      let mimeType = rawMime;
      let dimNote: string | undefined;
      try {
        const resized = await resizeImage(resp.buffer, rawMime);
        if (resized) {
          imageData = resized.data;
          mimeType = resized.mimeType;
          dimNote = formatDimensionNote(resized);
        }
      } catch {
        // Fall back to original bytes when resize worker/WASM is unavailable
      }
      const headerText = `Loaded ${mediaType}/${params.subfolder ? `${params.subfolder}/` : ""}${params.filename} (${mimeType}, ${resp.buffer.byteLength} bytes)${dimNote ? `\n${dimNote}` : ""}`;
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
          type: mediaType,
          mimeType,
          bytes: resp.buffer.byteLength,
        },
      };
    },
  });

  const genInputMedia = defineTool({
    name: "gen_input_media",
    label: "管理生图输入素材",
    description:
      "List ComfyUI input/ media or copy a static image (attachment/output/temp) into input/ root (returns the new filename).",
    parameters: Type.Object({
      action: Type.Union([Type.Literal("list"), Type.Literal("copy_to_input")]),
      source_type: Type.Optional(
        Type.Union([Type.Literal("attachment"), Type.Literal("output"), Type.Literal("temp")], {
          description: "copy_to_input source (default: output)",
        })
      ),
      filename: Type.Optional(Type.String({ description: "Required for copy_to_input" })),
      subfolder: Type.Optional(Type.String({ description: "Single-level subfolder for list or output/temp copy" })),
      media_type: Type.Optional(
        Type.Union([Type.Literal("image"), Type.Literal("video")], {
          description: "list filter (default: image)",
        })
      ),
    }),
    async execute(_id, params, signal) {
      if (params.action === "list") {
        const mediaType = params.media_type || "image";
        const resp = await flask.requestJson<Record<string, unknown>>("GET", "/api/generate/input-images", {
          query: {
            subfolder: params.subfolder,
            media_type: params.media_type,
          },
          signal,
        });
        if (!resp.ok) return formatFlaskError(resp, maxOutputChars);
        const items = Array.isArray(resp.data?.images) ? resp.data.images : [];
        return toolOk(
          {
            media_type: mediaType,
            files: items,
            ...(mediaType === "video" ? { videos: items } : { images: items }),
          },
          maxOutputChars
        );
      }
      if (!params.filename) {
        return toolError(
          {
            error: "filename is required for copy_to_input",
            hint: "Provide an attachment filename or an output filename from gen_get_runs(scope='history').",
          },
          maxOutputChars
        );
      }
      const sourceType = params.source_type || "output";
      if (sourceType === "attachment") {
        const resp = await flask.requestJson(
          "POST",
          `/api/agent/attachments/${encodeURIComponent(params.filename.trim())}/copy-to-input`,
          { signal }
        );
        return resp.ok
          ? toolOk({ ok: true, ...(typeof resp.data === "object" && resp.data ? resp.data : { data: resp.data }) }, maxOutputChars)
          : formatFlaskError(resp, maxOutputChars);
      }
      const resp = await flask.requestJson("POST", "/api/generate/copy-output-image", {
        body: {
          filename: params.filename,
          subfolder: params.subfolder || "",
          type: sourceType,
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
      "Run ComfyUI WD14 Tagger on an image in input/ root to extract Danbooru tags (async-tracked via bg_task if slower than wait_seconds).",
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
      const form = new FormData();
      form.append("input_name", params.input_name);
      const taggerParams: Record<string, unknown> = {};
      if (params.model) taggerParams.model = params.model;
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
        const tracked = await taskCtx.runtime.trackAsyncJob({
          sessionId: taskCtx.sessionId,
          callId: toolCallId,
          toolName: "gen_interrogate_image",
          label: `Tagging (${params.input_name})`,
          kind: "interrogate",
          targetId: promptId,
          waitSeconds: params.wait_seconds ?? 15,
          signal,
        });
        if (!tracked.background) {
          if (tracked.status === "done") {
            const resObj =
              tracked.result && typeof tracked.result === "object"
                ? (tracked.result as Record<string, unknown>)
                : {};
            return toolOk(
              { ok: true, prompt_id: promptId, tags: String(resObj.tags ?? "") },
              maxOutputChars
            );
          }
          return toolError(
            { error: tracked.summary, data: tracked.result },
            maxOutputChars
          );
        }
        return toolOk(
          {
            ok: true,
            prompt_id: promptId,
            background: true,
            task_id: tracked.task_id,
            status: tracked.status,
            summary: tracked.summary,
          },
          maxOutputChars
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
      "Preprocess an input/ image or video into a ControlNet map (returns output_filename for control_nets.<type>.image; async-tracked via bg_task if slower than wait_seconds).",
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
      const form = new FormData();
      form.append("input_name", params.input_name);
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
        const tracked = await taskCtx.runtime.trackAsyncJob({
          sessionId: taskCtx.sessionId,
          callId: toolCallId,
          toolName: "gen_preprocess_image",
          label: `Preprocess ${params.type} (${params.input_name})`,
          kind: "preprocess",
          targetId: promptId,
          waitSeconds: params.wait_seconds ?? 15,
          extra: { type: params.type, output_filename: outputFilename },
          signal,
        });
        if (!tracked.background) {
          if (tracked.status === "done") {
            return toolOk(
              {
                ok: true,
                prompt_id: promptId,
                type: params.type,
                output_filename: outputFilename,
              },
              maxOutputChars
            );
          }
          return toolError(
            { error: tracked.summary, data: tracked.result },
            maxOutputChars
          );
        }
        return toolOk(
          {
            ok: true,
            prompt_id: promptId,
            type: params.type,
            output_filename: outputFilename,
            background: true,
            task_id: tracked.task_id,
            status: tracked.status,
            summary: tracked.summary,
          },
          maxOutputChars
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

  const promptLibrary = defineTool({
    name: "prompt_library",
    label: "查询提示词词库",
    description: "Query local Danbooru prompt library: autocomplete (requires q), tags (requires parent), resolve (requires texts), or tree (full catalog, prefer autocomplete).",
    parameters: Type.Object({
      action: Type.Union([
        Type.Literal("autocomplete"),
        Type.Literal("tree"),
        Type.Literal("tags"),
        Type.Literal("resolve"),
      ]),
      q: Type.Optional(Type.String({ description: "Required for autocomplete" })),
      limit: Type.Optional(Type.Number({ description: "autocomplete limit (1-50, default: 20)" })),
      parent: Type.Optional(Type.Number({ description: "Required for tags: 2nd-level group ID from tree" })),
      texts: Type.Optional(Type.Array(Type.String(), { description: "Required for resolve: tags to look up (max 50)" })),
    }),
    async execute(_id, params, signal) {
      const wrapEmptyWithInitHint = async (respData: unknown) => {
        const obj = respData && typeof respData === "object" ? (respData as Record<string, unknown>) : null;
        const inner = obj?.data;
        const isEmpty =
          (Array.isArray(inner) && inner.length === 0) ||
          (inner && typeof inner === "object" && !Array.isArray(inner) && Object.keys(inner).length === 0);
        if (isEmpty) {
          const statusResp = await flask
            .requestJson<{ initialized?: boolean }>("GET", "/api/prompt-library/status", { signal })
            .catch(() => null);
          if (statusResp?.ok && statusResp.data?.initialized === false) {
            return toolOk(
              {
                ...obj,
                initialized: false,
                hint: "Local prompt library is not initialized yet; ask the user to click 'Tag Editor' on the Generate page to download and initialize it.",
              },
              maxOutputChars
            );
          }
        }
        return toolOk(respData, maxOutputChars);
      };

      if (params.action === "autocomplete") {
        const resp = await flask.requestJson("GET", "/api/prompt-library/autocomplete", {
          query: { q: params.q || "", limit: Math.min(50, Math.max(1, Number(params.limit || 20))) },
          signal,
        });
        return resp.ok ? wrapEmptyWithInitHint(resp.data) : formatFlaskError(resp, maxOutputChars);
      }
      if (params.action === "tree") {
        const resp = await flask.requestJson("GET", "/api/prompt-library/tree", { signal });
        if (!resp.ok) return formatFlaskError(resp, maxOutputChars);
        const raw = resp.data;
        if (raw && typeof raw === "object" && !Array.isArray(raw) && Array.isArray((raw as Record<string, unknown>).data)) {
          const obj = raw as Record<string, unknown>;
          const compactGroups = (obj.data as unknown[]).map((group) => {
            if (!group || typeof group !== "object") return group;
            const g = { ...(group as Record<string, unknown>) };
            if (Array.isArray(g.tags)) {
              g.tag_count = g.tags.length;
              delete g.tags;
            }
            if (Array.isArray(g.subgroups)) {
              g.subgroups = g.subgroups.map((sub) => {
                if (!sub || typeof sub !== "object") return sub;
                const s = { ...(sub as Record<string, unknown>) };
                if (Array.isArray(s.tags)) {
                  s.tag_count = s.tags.length;
                  delete s.tags;
                }
                return s;
              });
            }
            return g;
          });
          return wrapEmptyWithInitHint({
            ...obj,
            data: compactGroups,
            ...(compactGroups.length > 0
              ? { hint: "Use prompt_library(action='tags', parent=<subgroup_id>) to load tags for a specific category." }
              : {}),
          });
        }
        return wrapEmptyWithInitHint(raw);
      }
      if (params.action === "tags") {
        const resp = await flask.requestJson("GET", "/api/prompt-library/tags", {
          query: { parent: params.parent },
          signal,
        });
        return resp.ok ? wrapEmptyWithInitHint(resp.data) : formatFlaskError(resp, maxOutputChars);
      }
      const resp = await flask.requestJson("POST", "/api/prompt-library/resolve", {
        body: { texts: (params.texts || []).slice(0, 50) },
        signal,
      });
      return resp.ok ? wrapEmptyWithInitHint(resp.data) : formatFlaskError(resp, maxOutputChars);
    },
  });

  const wildcard = defineTool({
    name: "wildcard",
    label: "管理通配符",
    description:
      "Manage ComfyUI wildcards (list, read, save, rename, create_folder, delete_folder, delete). save overwrites <name>.txt; delete_folder requires an empty folder; use __name__ in prompts. Call dependent create/save/read/delete operations sequentially rather than in parallel.",
    parameters: Type.Object({
      action: Type.Union([
        Type.Literal("list"),
        Type.Literal("read"),
        Type.Literal("save"),
        Type.Literal("rename"),
        Type.Literal("create_folder"),
        Type.Literal("delete_folder"),
        Type.Literal("delete"),
      ]),
      name: Type.Optional(Type.String({ description: "Wildcard or folder path (e.g. styles/lighting); omit for list" })),
      content: Type.Optional(Type.String({ description: "Full text for save (one entry per line)" })),
      new_name: Type.Optional(Type.String({ description: "New path for rename" })),
    }),
    async execute(_id, params, signal) {
      if (params.action === "list") {
        const resp = await flask.requestJson("GET", "/api/generate/wildcards", { signal });
        return resp.ok ? toolOk(resp.data, maxOutputChars) : formatFlaskError(resp, maxOutputChars);
      }
      const cleanName = normalizeWildcardName(params.name || "");
      if (!cleanName) {
        return toolError({ error: `name is required for ${params.action}` }, maxOutputChars);
      }
      if (params.action === "read") {
        const resp = await flask.requestJson(
          "GET",
          `/api/generate/wildcards/${encodePathSegments(cleanName)}`,
          { signal }
        );
        return resp.ok ? toolOk(resp.data, maxOutputChars) : formatFlaskError(resp, maxOutputChars);
      }
      if (params.action === "create_folder") {
        const resp = await flask.requestJson(
          "POST",
          `/api/generate/wildcard-folders/${encodePathSegments(cleanName)}`,
          { signal }
        );
        return resp.ok
          ? toolOk({ ok: true, action: "create_folder", name: cleanName, data: resp.data }, maxOutputChars)
          : formatFlaskError(resp, maxOutputChars);
      }
      if (params.action === "delete_folder") {
        const resp = await flask.requestJson(
          "DELETE",
          `/api/generate/wildcard-folders/${encodePathSegments(cleanName)}`,
          { signal }
        );
        return resp.ok
          ? toolOk({ ok: true, action: "delete_folder", name: cleanName, data: resp.data }, maxOutputChars)
          : formatFlaskError(resp, maxOutputChars);
      }
      if (params.action === "rename") {
        const cleanNew = normalizeWildcardName(params.new_name || "");
        if (!cleanNew) {
          return toolError({ error: "new_name is required for rename" }, maxOutputChars);
        }
        const resp = await flask.requestJson(
          "POST",
          `/api/generate/wildcards/${encodePathSegments(cleanName)}/rename`,
          { body: { new_name: cleanNew }, signal }
        );
        return resp.ok
          ? toolOk({ ok: true, action: "rename", name: cleanName, new_name: cleanNew, data: resp.data }, maxOutputChars)
          : formatFlaskError(resp, maxOutputChars);
      }
      if (params.action === "delete") {
        const resp = await flask.requestJson(
          "DELETE",
          `/api/generate/wildcards/${encodePathSegments(cleanName)}`,
          { signal }
        );
        return resp.ok
          ? toolOk({ ok: true, action: "delete", name: cleanName, data: resp.data }, maxOutputChars)
          : formatFlaskError(resp, maxOutputChars);
      }
      const resp = await flask.requestJson(
        "PUT",
        `/api/generate/wildcards/${encodePathSegments(cleanName)}`,
        { body: { content: params.content ?? "" }, signal }
      );
      return resp.ok
        ? toolOk({ ok: true, action: "save", name: cleanName, data: resp.data }, maxOutputChars)
        : formatFlaskError(resp, maxOutputChars);
    },
  });

  // === 2. 模型发现、本地资产与收藏 ===
  const modelSearch = defineTool({
    name: "model_search",
    label: "搜索在线与官方推荐模型",
    description:
      "Search downloadable models: civitai (community, requires CivitAI API key) or official (offline built-in catalog with negative IDs, direct url & sha256).",
    parameters: Type.Object({
      q: Type.Optional(Type.String({ description: "Keywords (omit to browse popular)" })),
      source: Type.Optional(
        Type.Union([Type.Literal("civitai"), Type.Literal("official")], {
          description: "Default: civitai",
        })
      ),
      model_type: Type.Optional(Type.String({ description: "civitai: Checkpoint|LORA|TextualInversion|Controlnet|Upscaler|VAE; official: ComfyUI dir key" })),
      base_model: Type.Optional(Type.String({ description: "Base model filter (e.g. 'SDXL 1.0', 'Flux.1 D')" })),
      sort_by: Type.Optional(
        Type.Union(
          [
            Type.Literal("relevancy"),
            Type.Literal("downloads"),
            Type.Literal("rating"),
            Type.Literal("newest"),
          ],
          { description: "Default: relevancy (official supports relevancy/downloads)" }
        )
      ),
      limit: Type.Optional(Type.Number({ description: "1-20 (default: 10)" })),
      offset: Type.Optional(Type.Number({ description: "Default: 0" })),
    }),
    async execute(_id, params, signal) {
      const source = params.source || "civitai";
      const limit = Math.min(20, Math.max(1, Number(params.limit || 10)));
      const offset = Math.max(0, Number(params.offset || 0));

      if (source === "official") {
        const res = searchOfficialModels({
          q: params.q,
          model_type: params.model_type,
          base_model: params.base_model,
          sort_by: params.sort_by,
          limit,
          offset,
        });
        return toolOk({ source: "official", ...res }, maxOutputChars);
      }

      const queryText = (params.q || "").trim();
      const filters: string[] = [];
      if (params.model_type && params.model_type.trim()) {
        const rawType = params.model_type.trim();
        const mapped = CIVITAI_TYPE_MAP[rawType.toLowerCase()] || rawType;
        filters.push(`type = "${escapeMeiliString(mapped)}"`);
      }
      if (params.base_model && params.base_model.trim()) {
        filters.push(`version.baseModel = "${escapeMeiliString(params.base_model.trim())}"`);
      }

      let sort: string[] = [];
      if (params.sort_by === "downloads") sort = ["metrics.downloadCount:desc"];
      else if (params.sort_by === "rating") sort = ["metrics.thumbsUpCount:desc"];
      else if (params.sort_by === "newest") sort = ["createdAt:desc"];
      else if (!queryText) sort = ["metrics.downloadCount:desc"];

      const queryObj: Record<string, unknown> = {
        indexUid: "models_v9",
        q: queryText,
        limit,
        offset,
        attributesToRetrieve: [
          "id",
          "name",
          "type",
          "metrics",
          "images",
          "version",
          "versions",
          "lastVersionAtUnix",
          "user",
          "nsfwLevel",
          "availability",
        ],
      };
      if (filters.length > 0) queryObj.filter = filters;
      if (sort.length > 0) queryObj.sort = sort;

      const resp = await flask.requestJson<Record<string, unknown>>("POST", "/api/civitai/search", {
        body: { queries: [queryObj] },
        timeoutMs: 35_000,
        signal,
      });
      if (!resp.ok) {
        return formatFlaskError(resp, maxOutputChars);
      }

      const firstResult = Array.isArray(resp.data?.results)
        ? (resp.data.results[0] as Record<string, unknown> | undefined)
        : resp.data;
      const rawHits = Array.isArray(firstResult?.hits)
        ? (firstResult.hits as Record<string, unknown>[])
        : [];
      const hits = rawHits.map(trimCivitaiHit);

      return toolOk(
        {
          source: "civitai",
          total: firstResult?.estimatedTotalHits ?? hits.length,
          hits,
        },
        maxOutputChars
      );
    },
  });

  const modelGetRemote = defineTool({
    name: "model_get_remote",
    label: "获取 CivitAI 模型详情",
    description:
      "Fetch CivitAI model versions, files, downloadability, and trigger words by positive CivitAI model_id or file sha256 (do not pass negative official catalog IDs).",
    parameters: Type.Object({
      model_id: Type.Optional(Type.Number({ description: "CivitAI model ID (positive integer)" })),
      sha256: Type.Optional(Type.String({ description: "File SHA256 hash lookup" })),
    }),
    async execute(_id, params, signal) {
      if (params.sha256 && params.sha256.trim()) {
        const digest = params.sha256.trim().toLowerCase();
        const resp = await flask.requestJson<Record<string, unknown>>(
          "GET",
          `/api/civitai/by-hash/${encodeURIComponent(digest)}`,
          { timeoutMs: 35_000, signal }
        );
        if (!resp.ok) {
          return formatFlaskError(resp, maxOutputChars);
        }
        const raw = resp.data || {};
        const modelInfo =
          raw.model && typeof raw.model === "object" ? (raw.model as Record<string, unknown>) : undefined;
        const rawTrained = Array.isArray(raw.trained_words)
          ? raw.trained_words
          : Array.isArray(raw.trainedWords)
            ? raw.trainedWords
            : undefined;
        const files = Array.isArray(raw.files)
          ? (raw.files as Record<string, unknown>[]).slice(0, 5).map((f) => ({
              id: f.id,
              name: f.name,
              type: f.type,
              size_kb: f.sizeKB,
              primary: f.primary,
              hashes: f.hashes,
              download_url: f.downloadUrl,
            }))
          : undefined;
        const modelId = raw.model_id ?? raw.modelId;
        return toolOk(
          {
            model_id: modelId,
            version_id: raw.version_id ?? raw.id,
            model_name: raw.model_name ?? modelInfo?.name,
            version_name: raw.version_name ?? raw.name,
            model_type: raw.model_type ?? modelInfo?.type,
            base_model: raw.base_model ?? raw.baseModel,
            availability: raw.availability,
            trained_words: rawTrained ? rawTrained.slice(0, 20) : undefined,
            description: raw.description ? stripHtml(raw.description, 400) : undefined,
            files,
          },
          maxOutputChars
        );
      }

      if (params.model_id === undefined) {
        return toolError(
          { error: "Either model_id or sha256 is required", hint: "Search with model_search first or provide a file sha256." },
          maxOutputChars
        );
      }
      if (params.model_id < 0) {
        return toolError(
          {
            error: "model_get_remote only supports positive CivitAI model_id values",
            hint: "Negative IDs belong to the built-in official catalog; model_search(source='official') already returns url, sha256, and target_path for download_submit.",
          },
          maxOutputChars
        );
      }

      const [detailResp, flagsResp] = await Promise.all([
        flask.requestJson<Record<string, unknown>>("GET", `/api/civitai/models/${params.model_id}`, {
          timeoutMs: 35_000,
          signal,
        }),
        flask
          .requestJson<Record<string, unknown>>(
            "GET",
            `/api/civitai/models/${params.model_id}/download-flags`,
            { timeoutMs: 20_000, signal }
          )
          .catch(() => ({ ok: false, status: 500, data: {} as Record<string, unknown> })),
      ]);

      if (!detailResp.ok) {
        return formatFlaskError(detailResp, maxOutputChars);
      }

      const d = detailResp.data || {};
      const flags = (flagsResp.ok && flagsResp.data?.flags && typeof flagsResp.data.flags === "object"
        ? flagsResp.data.flags
        : {}) as Record<string, boolean>;

      const versions = Array.isArray(d.modelVersions)
        ? (d.modelVersions as Record<string, unknown>[]).slice(0, 12).map((v) => ({
            id: v.id,
            name: v.name,
            base_model: v.baseModel,
            trained_words: Array.isArray(v.trainedWords) ? v.trainedWords.slice(0, 20) : [],
            description: stripHtml(v.description, 300),
            downloadable: flags[String(v.id)] ?? true,
            files: Array.isArray(v.files)
              ? (v.files as Record<string, unknown>[]).slice(0, 5).map((f) => ({
                  id: f.id,
                  name: f.name,
                  type: f.type,
                  size_kb: f.sizeKB,
                  primary: f.primary,
                  download_url: f.downloadUrl,
                }))
              : [],
          }))
        : [];

      return toolOk(
        {
          id: d.id,
          name: d.name,
          type: d.type,
          nsfw: d.nsfw,
          tags: Array.isArray(d.tags) ? d.tags.slice(0, 15) : [],
          description: stripHtml(d.description, 600),
          stats: d.stats,
          versions,
        },
        maxOutputChars
      );
    },
  });

  const modelLocal = defineTool({
    name: "model_local",
    label: "管理本地已安装模型",
    description: "Manage locally installed models (list, detail, enrich from CivitAI, or delete).",
    parameters: Type.Object({
      action: Type.Optional(
        Type.Union([
          Type.Literal("list"),
          Type.Literal("detail"),
          Type.Literal("enrich"),
          Type.Literal("delete"),
        ], { description: "Default: detail if local_model_id is set, else list" })
      ),
      category: Type.Optional(Type.String({ description: "list category (default: all; e.g. checkpoints, loras, vae)" })),
      search: Type.Optional(Type.String({ description: "list substring filter" })),
      limit: Type.Optional(Type.Number({ description: "list limit (1-150, default: 60)" })),
      local_model_id: Type.Optional(Type.Number({ description: "Required for detail, enrich, delete" })),
    }),
    async execute(_id, params, signal) {
      const action = params.action || (params.local_model_id !== undefined ? "detail" : "list");

      if (action === "list") {
        const resp = await flask.requestJson<Record<string, unknown>>("GET", "/api/local-models", {
          query: { category: params.category || "all" },
          signal,
        });
        if (!resp.ok) {
          return formatFlaskError(resp, maxOutputChars);
        }
        let models = Array.isArray(resp.data?.models) ? (resp.data.models as Record<string, unknown>[]) : [];
        if (params.search) {
          const kw = params.search.toLowerCase();
          models = models.filter((m) =>
            `${m.name || ""} ${m.filename || ""} ${m.base_model || ""}`.toLowerCase().includes(kw)
          );
        }
        const limit = Math.min(150, Math.max(1, Number(params.limit || 60)));
        const trimmed = models.slice(0, limit).map((m) => ({
          id: m.id,
          category: m.category,
          filename: m.filename,
          name: m.name,
          base_model: m.base_model,
          size_bytes: m.size_bytes,
          civitai_model_id: m.civitai_model_id,
          civitai_version_id: m.civitai_version_id,
          trained_words: Array.isArray(m.trained_words) ? m.trained_words.slice(0, 8) : undefined,
        }));
        return toolOk({ total: models.length, returned: trimmed.length, models: trimmed }, maxOutputChars);
      }

      if (params.local_model_id === undefined) {
        return toolError(
          { error: `local_model_id is required for ${action}`, hint: "Call model_local(action='list') first to get model IDs." },
          maxOutputChars
        );
      }

      if (action === "delete") {
        const resp = await flask.requestJson(
          "DELETE",
          `/api/local-models/${params.local_model_id}`,
          { signal }
        );
        return resp.ok
          ? toolOk({ ok: true, action: "delete", local_model_id: params.local_model_id, data: resp.data }, maxOutputChars)
          : formatFlaskError(resp, maxOutputChars);
      }

      if (action === "enrich") {
        const resp = await flask.requestJson<Record<string, unknown>>(
          "POST",
          `/api/local-models/${params.local_model_id}/enrich`,
          { timeoutMs: 60_000, signal }
        );
        if (!resp.ok) {
          const errKey =
            resp.data && typeof resp.data === "object" && typeof resp.data.error_key === "string"
              ? resp.data.error_key
              : "";
          const localNotFoundHint = errKey.endsWith("civitai_not_found")
            ? "Local model file exists, but its SHA256 is not indexed on CivitAI (e.g. official base weights or private models); do not retry."
            : undefined;
          return formatFlaskError(resp, maxOutputChars, localNotFoundHint);
        }
        const raw = resp.data && typeof resp.data === "object" ? { ...resp.data } : resp.data;
        if (raw && typeof raw === "object") {
          const rec = raw as Record<string, unknown>;
          if (rec.model && typeof rec.model === "object") {
            rec.model = compactDownloadTaskPayload(rec.model);
          }
          return toolOk({ ok: true, status: resp.status, data: compactDownloadTaskPayload(rec) }, maxOutputChars);
        }
        return toolOk({ ok: true, status: resp.status, data: raw }, maxOutputChars);
      }

      const resp = await flask.requestJson<Record<string, unknown>>(
        "GET",
        `/api/local-models/${params.local_model_id}`,
        { signal }
      );
      if (!resp.ok) {
        return formatFlaskError(resp, maxOutputChars);
      }
      const d = compactDownloadTaskPayload({ ...(resp.data || {}) });
      if (typeof d.description === "string") {
        d.description = stripHtml(d.description, 600);
      }
      return toolOk(d, maxOutputChars);
    },
  });

  const modelFavorites = defineTool({
    name: "model_favorites",
    label: "管理模型收藏",
    description:
      "List, add, or remove model favorites. For add, pass name (and version_id/model_type/base_model/image_url when known) because the backend does not auto-fetch CivitAI metadata.",
    parameters: Type.Object({
      action: Type.Union([Type.Literal("list"), Type.Literal("add"), Type.Literal("remove")]),
      model_id: Type.Optional(Type.Number({ description: "CivitAI model ID (required for add; remove deletes all versions of this model)" })),
      version_id: Type.Optional(Type.Number({ description: "Model version ID (for add)" })),
      name: Type.Optional(Type.String({ description: "Display name (recommended for add)" })),
      model_type: Type.Optional(Type.String({ description: "Model type (for add)" })),
      base_model: Type.Optional(Type.String({ description: "Base model architecture (for add)" })),
      image_url: Type.Optional(Type.String({ description: "Preview image URL (for add)" })),
      fav_key: Type.Optional(Type.String({ description: "Single favorite key ('model_id' or 'model_id:version_id') for remove/add" })),
    }),
    async execute(_id, params, signal) {
      if (params.action === "list") {
        const resp = await flask.requestJson("GET", "/api/favorites", { signal });
        return resp.ok ? toolOk(resp.data, maxOutputChars) : formatFlaskError(resp, maxOutputChars);
      }
      if (params.action === "add") {
        if (params.model_id === undefined) {
          return toolError({ error: "model_id is required to add a favorite" }, maxOutputChars);
        }
        const { action: _a, ...body } = params;
        const resp = await flask.requestJson("POST", "/api/favorites", { body, signal });
        return resp.ok
          ? toolOk({ ok: true, status: resp.status, data: resp.data }, maxOutputChars)
          : formatFlaskError(resp, maxOutputChars);
      }
      if (params.fav_key) {
        const resp = await flask.requestJson(
          "DELETE",
          `/api/favorites/${encodePathSegments(params.fav_key)}`,
          { signal }
        );
        return resp.ok
          ? toolOk({ ok: true, status: resp.status, data: resp.data }, maxOutputChars)
          : formatFlaskError(resp, maxOutputChars);
      }
      if (params.model_id !== undefined) {
        const resp = await flask.requestJson("DELETE", "/api/favorites", {
          query: { model_id: params.model_id },
          signal,
        });
        return resp.ok
          ? toolOk({ ok: true, status: resp.status, data: resp.data }, maxOutputChars)
          : formatFlaskError(resp, maxOutputChars);
      }
      return toolError(
        { error: "Either fav_key or model_id is required to remove favorites", hint: "Call model_favorites(action='list') first to get fav_key or model_id." },
        maxOutputChars
      );
    },
  });

  // === 3. 下载管理 ===
  const downloadTasks = defineTool({
    name: "download_tasks",
    label: "查询与控制下载任务",
    description:
      "Query or control downloads: snapshot, check (searches subdirs with model_type+filename), pause/resume/cancel, retry (failed tasks only; returns a new download_id), or clear (completed/failed/cancelled).",
    parameters: Type.Object({
      action: Type.Optional(
        Type.Union([
          Type.Literal("snapshot"),
          Type.Literal("check"),
          Type.Literal("pause"),
          Type.Literal("resume"),
          Type.Literal("cancel"),
          Type.Literal("retry"),
          Type.Literal("clear"),
        ], { description: "Default: check if file params set, else snapshot" })
      ),
      download_id: Type.Optional(Type.String({ description: "Filter for snapshot, or target for pause/resume/cancel/retry" })),
      include_resources: Type.Optional(Type.Boolean({ description: "snapshot: include full installed-resource history (default: false)" })),
      path: Type.Optional(Type.String({ description: "check: path like checkpoints/sdxl.safetensors or {ComfyUI}/models/..." })),
      model_type: Type.Optional(Type.String({ description: "check: ComfyUI dir key paired with filename" })),
      filename: Type.Optional(Type.String({ description: "check: target filename" })),
      files: Type.Optional(
        Type.Array(
          Type.Object({
            path: Type.Optional(Type.String()),
            model_type: Type.Optional(Type.String()),
            filename: Type.Optional(Type.String()),
          }),
          { description: "check: batch file specs" }
        )
      ),
    }),
    async execute(_id, params, signal) {
      const hasCheckArgs = Boolean(
        params.path || params.filename || params.model_type || params.files?.length
      );
      const action = params.action || (hasCheckArgs ? "check" : "snapshot");

      if (action === "snapshot") {
        const resp = await flask.requestJson<Record<string, unknown>>("GET", "/api/downloads/snapshot", { signal });
        if (!resp.ok) return formatFlaskError(resp, maxOutputChars);
        const snap = resp.data && typeof resp.data === "object" ? resp.data : {};
        const allTasks = Array.isArray(snap.tasks) ? (snap.tasks as Array<Record<string, unknown>>) : [];
        const targetId = params.download_id?.trim();
        const tasks = (
          targetId
            ? allTasks.filter((t) => String(t.id ?? t.download_id ?? "") === targetId)
            : allTasks
        ).map((t) => compactDownloadTaskPayload(t));
        const summary = {
          total: allTasks.length,
          active: allTasks.filter((t) => t.status === "active" || t.status === "queued" || t.status === "waiting").length,
          paused: allTasks.filter((t) => t.status === "paused").length,
          completed: allTasks.filter((t) => t.status === "completed" || t.status === "complete").length,
          error: allTasks.filter((t) => t.status === "error" || t.status === "failed").length,
        };
        const rawResources: unknown[] = Array.isArray(snap.resources)
          ? snap.resources
          : snap.resources && typeof snap.resources === "object"
            ? Object.values(snap.resources as Record<string, unknown>)
            : [];
        const out: Record<string, unknown> = {
          summary,
          tasks,
          ...(params.include_resources
            ? { resources: rawResources.map((r) => compactDownloadTaskPayload(r)) }
            : { resources_count: rawResources.length }),
        };
        return toolOk(out, maxOutputChars);
      }

      if (action === "check") {
        const body = params.files?.length
          ? { files: params.files.map(normalizeCheckFileSpec) }
          : normalizeCheckFileSpec(params);
        const resp = await flask.requestJson("POST", "/api/downloads/check", { body, signal });
        return resp.ok ? toolOk(resp.data, maxOutputChars) : formatFlaskError(resp, maxOutputChars);
      }

      if (action === "clear") {
        const resp = await flask.requestJson("POST", "/api/downloads/clear", { signal });
        return resp.ok
          ? toolOk({ ok: true, status: resp.status, data: resp.data }, maxOutputChars)
          : formatFlaskError(resp, maxOutputChars);
      }

      if (!params.download_id) {
        return toolError(
          {
            error: `download_id is required for ${action}`,
            hint: "Call download_tasks(action='snapshot') first to get download_id.",
          },
          maxOutputChars
        );
      }
      const resp = await flask.requestJson(
        "POST",
        `/api/downloads/${encodeURIComponent(params.download_id)}/${action}`,
        { signal }
      );
      if (!resp.ok) {
        return formatFlaskError(resp, maxOutputChars);
      }
      return toolOk({ ok: true, status: resp.status, data: resp.data }, maxOutputChars);
    },
  });

  const downloadSubmit = defineTool({
    name: "download_submit",
    label: "提交模型或文件下载",
    description:
      "Submit a model/file download (async-tracked via bg_task). Source infers: model_id -> civitai, sha256 -> whitelist (auto-fills official catalog fields & registers metadata), else url.",
    parameters: Type.Object({
      source: Type.Optional(Type.Union([Type.Literal("civitai"), Type.Literal("whitelist"), Type.Literal("url")], { description: "Optional override; auto-inferred if omitted" })),
      model_id: Type.Optional(Type.Number({ description: "CivitAI model ID" })),
      version_id: Type.Optional(Type.Number({ description: "CivitAI version ID" })),
      url: Type.Optional(Type.String({ description: "Direct URL (auto-resolved for official sha256)" })),
      filename: Type.Optional(Type.String({ description: "Target basename without '/'" })),
      model_type: Type.Optional(Type.String({ description: "ComfyUI model dir key (e.g. checkpoints, loras, vae)" })),
      target_path: Type.Optional(Type.String({ description: "Override save dir or full path" })),
      dir_keys: Type.Optional(Type.Record(Type.String(), Type.String(), { description: "409 needs_classification map: {filename: dir_key}" })),
      sha256: Type.Optional(Type.String({ description: "Official catalog SHA256" })),
      headers: Type.Optional(Type.Record(Type.String(), Type.String(), { description: "Custom HTTP headers (whitelist/url only)" })),
      wait_seconds: Type.Optional(Type.Number({ description: "Sync wait in seconds (0-60, default: 0)" })),
    }),
    async execute(toolCallId, params, signal) {
      const inferredSource: "civitai" | "whitelist" | "url" =
        params.source ||
        (params.model_id !== undefined ? "civitai" : params.sha256 ? "whitelist" : "url");

      let modelType = params.model_type?.trim() || "";
      let targetPath = params.target_path?.trim() || "";
      let filename = params.filename?.trim() || "";
      // Poka-Yoke: if model passes a short MODEL_DIRS key like "loras" into target_path, lift it to model_type.
      if (!modelType && targetPath && !targetPath.includes("/") && KNOWN_MODEL_DIR_KEYS.has(targetPath)) {
        modelType = targetPath;
        targetPath = "";
      }

      const body: Record<string, unknown> = { source: inferredSource };
      if (inferredSource === "civitai") {
        if (params.model_id === undefined) {
          return toolError({ error: "model_id is required for CivitAI downloads" }, maxOutputChars);
        }
        body.model_id = params.model_id;
        if (params.version_id !== undefined) body.version_id = params.version_id;
        if (modelType) body.model_type = modelType;
        if (filename) body.custom_filename = filename;
        if (params.dir_keys) body.dir_keys = params.dir_keys;
        if (targetPath) {
          const fullTarget =
            filename && !targetPath.endsWith(`/${filename}`) && targetPath.endsWith("/")
              ? `${targetPath.replace(/\/+$/, "")}/${filename}`
              : targetPath;
          body.target_path = fullTarget;
        }
      } else if (inferredSource === "whitelist") {
        const officialHit = findOfficialModelVersion({
          sha256: params.sha256,
          url: params.url,
        });
        const resolvedUrl = (params.url || officialHit?.version.url || "").trim();
        if (!filename && targetPath.includes("/")) {
          const idx = targetPath.lastIndexOf("/");
          filename = targetPath.slice(idx + 1);
        }
        if (!filename && officialHit?.version.filename) {
          filename = officialHit.version.filename;
        }
        // Preserve official target_path (e.g. custom_nodes/... detector weights) before falling back to model_type.
        if (!targetPath && officialHit?.version.target_path) {
          targetPath = officialHit.version.target_path;
        }
        if (!modelType && officialHit?.version.model_type) {
          modelType = officialHit.version.model_type;
        }
        body.url = resolvedUrl;
        body.filename = filename;
        if (modelType) body.model_type = modelType;
        if (targetPath) {
          body.target_path =
            filename && !targetPath.endsWith(`/${filename}`) && !/\.[a-z0-9]{2,12}$/i.test(targetPath)
              ? `${targetPath.replace(/\/+$/, "")}/${filename}`
              : targetPath;
        }
        if (params.headers) body.headers = params.headers;
        const meta: Record<string, unknown> = {};
        const resolvedSha = (params.sha256 || officialHit?.version.sha256 || "").trim();
        if (resolvedSha) meta.sha256 = resolvedSha;
        if (modelType) meta.category = modelType;
        if (officialHit) {
          meta.model_name = officialHit.entry.name;
          if (officialHit.version.base_model) meta.base_model = officialHit.version.base_model;
          if (typeof officialHit.version.is_model === "boolean") meta.is_model = officialHit.version.is_model;
        }
        if (Object.keys(meta).length > 0) body.meta = meta;
      } else {
        let saveDir = "";
        if (targetPath) {
          if (!filename && targetPath.includes("/") && !targetPath.endsWith("/")) {
            const idx = targetPath.lastIndexOf("/");
            saveDir = targetPath.slice(0, idx);
            filename = targetPath.slice(idx + 1);
          } else if (filename && targetPath.endsWith(`/${filename}`)) {
            saveDir = targetPath.slice(0, targetPath.length - filename.length - 1);
          } else {
            saveDir = targetPath.replace(/\/+$/, "");
          }
        }
        body.url = params.url || "";
        body.filename = filename;
        if (modelType) body.model_type = modelType;
        if (saveDir) body.save_dir = saveDir;
        if (params.headers) body.headers = params.headers;
      }

      const resp = await flask.requestJson<Record<string, unknown>>("POST", "/api/downloads", {
        body,
        timeoutMs: 40_000,
        signal,
      });
      if (resp.status === 409) {
        const payload = {
          ok: false,
          http_status: 409,
          needs_classification: true,
          detail: resp.data,
          hint: "Backend could not infer target directory; re-submit with dir_keys based on detail.dir_options or ask the user.",
        };
        return {
          ...toolOk(payload, maxOutputChars),
          isError: true,
        };
      }
      if (!resp.ok) {
        return formatFlaskError(resp, maxOutputChars);
      }
      const dlData = compactDownloadTaskPayload(
        resp.data && typeof resp.data === "object" ? { ...resp.data } : {}
      );
      const dlId =
        typeof dlData.download_id === "string"
          ? dlData.download_id
          : typeof dlData.id === "string"
            ? dlData.id
            : "";
      const dlStatus = String(dlData.status || "").toLowerCase();
      const dlMeta = dlData.meta && typeof dlData.meta === "object" ? (dlData.meta as Record<string, unknown>) : null;
      const alreadyComplete =
        dlData.existed === true ||
        dlMeta?.existed === true ||
        dlStatus === "complete" ||
        dlStatus === "completed";
      const labelName = String(filename || dlData.filename || dlId);
      if (alreadyComplete) {
        return toolOk(
          {
            ok: true,
            http_status: resp.status,
            data: dlData,
            background: false,
            status: "done",
            summary:
              dlData.existed === true || dlMeta?.existed === true
                ? `File already exists: ${labelName}`
                : `Download completed: ${labelName}`,
          },
          maxOutputChars
        );
      }
      if (taskCtx && dlId) {
        const tracked = await taskCtx.runtime.trackAsyncJob({
          sessionId: taskCtx.sessionId,
          callId: toolCallId,
          toolName: "download_submit",
          label: `Download ${labelName}`,
          kind: "download",
          targetId: dlId,
          waitSeconds: params.wait_seconds ?? 0,
          signal,
        });
        const failed = !tracked.background && (tracked.status === "error" || tracked.status === "cancelled");
        return {
          ...toolOk(
            {
              ok: !failed,
              http_status: resp.status,
              data: dlData,
              background: tracked.background,
              ...(tracked.task_id ? { task_id: tracked.task_id } : {}),
              status: tracked.status,
              summary: tracked.summary,
            },
            maxOutputChars
          ),
          ...(failed ? { isError: true } : {}),
        };
      }
      return toolOk({ ok: true, http_status: resp.status, data: dlData }, maxOutputChars);
    },
  });

  // === 4. 系统诊断、日志与受控运维 ===
  const sysInspect = defineTool({
    name: "sys_inspect",
    label: "查看系统与服务状态",
    description:
      "Read-only inspection of hardware, service overview, ComfyUI status/args/versions, and ops config (ops_sections applies only when sections includes 'ops').",
    parameters: Type.Object({
      sections: Type.Optional(
        Type.Array(
          Type.Union([
            Type.Literal("hardware"),
            Type.Literal("overview"),
            Type.Literal("comfyui"),
            Type.Literal("ops"),
          ]),
          { description: "Default: ['overview', 'hardware']" }
        )
      ),
      ops_sections: Type.Optional(
        Type.Array(
          Type.Union([
            Type.Literal("sync"),
            Type.Literal("tunnel"),
            Type.Literal("jupyter"),
            Type.Literal("ssh"),
            Type.Literal("settings"),
          ]),
          { description: "Filter sub-modules when sections includes ops (default: all)" }
        )
      ),
    }),
    async execute(_id, params, signal) {
      const sections = new Set(
        params.sections && params.sections.length > 0
          ? params.sections
          : (["overview", "hardware"] as const)
      );
      const out: Record<string, unknown> = {};
      const jobs: Promise<void>[] = [];

      if (sections.has("hardware")) {
        jobs.push(
          Promise.all([
            flask.requestJson("GET", "/api/system/stats", { signal }),
            flask
              .requestJson("GET", "/api/system/storage", { signal })
              .catch(() => ({ ok: false, status: 404, data: { error: "storage endpoint unavailable" } })),
          ]).then(([statsResp, storageResp]) => {
            out.hardware = {
              stats_ok: statsResp.ok,
              stats: statsResp.data,
              storage_ok: storageResp.ok,
              storage: storageResp.data,
            };
          })
        );
      }

      if (sections.has("overview")) {
        jobs.push(
          Promise.all([
            flask.requestJson("GET", "/api/overview", { signal }),
            flask.requestJson("GET", "/api/activity", { signal }),
            flask.requestJson("GET", "/api/version", { signal }),
          ]).then(([overviewResp, activityResp, versionResp]) => {
            const ov =
              overviewResp.data && typeof overviewResp.data === "object"
                ? { ...(overviewResp.data as Record<string, unknown>) }
                : overviewResp.data;
            if (sections.has("hardware") && ov && typeof ov === "object" && "system" in ov) {
              delete (ov as Record<string, unknown>).system;
            }
            if (ov && typeof ov === "object" && "version" in ov && versionResp.data) {
              delete (ov as Record<string, unknown>).version;
            }
            out.overview = {
              overview: ov,
              activity: activityResp.data,
              version: versionResp.data,
            };
          })
        );
      }

      if (sections.has("comfyui")) {
        jobs.push(
          (async () => {
            const [statusResp, paramsResp, versionsResp] = await Promise.all([
              flask.requestJson("GET", "/api/comfyui/status", { signal }),
              flask.requestJson("GET", "/api/comfyui/params", { signal }),
              flask.requestJson("GET", "/api/comfyui/versions", { query: { fetch: "false" }, signal }),
            ]);
            const rawParams =
              paramsResp.data && typeof paramsResp.data === "object"
                ? (paramsResp.data as Record<string, unknown>)
                : null;
            const compactParams = rawParams
              ? { current: rawParams.current, raw_args: rawParams.raw_args }
              : paramsResp.data;
            const rawVersions =
              versionsResp.data && typeof versionsResp.data === "object"
                ? (versionsResp.data as Record<string, unknown>)
                : null;
            const compactVersions = rawVersions
              ? {
                  current: rawVersions.current,
                  latest: rawVersions.latest,
                  has_git: rawVersions.has_git,
                  recent_versions: Array.isArray(rawVersions.versions)
                    ? rawVersions.versions.slice(0, 10)
                    : undefined,
                  versions_total: Array.isArray(rawVersions.versions)
                    ? rawVersions.versions.length
                    : undefined,
                }
              : versionsResp.data;
            const statusCopy =
              statusResp.data && typeof statusResp.data === "object"
                ? { ...(statusResp.data as Record<string, unknown>) }
                : statusResp.data;
            if (statusCopy && typeof statusCopy === "object" && compactParams) {
              delete (statusCopy as Record<string, unknown>).params;
              delete (statusCopy as Record<string, unknown>).args;
              const sysObj = (statusCopy as Record<string, unknown>).system;
              if (sysObj && typeof sysObj === "object" && "argv" in (sysObj as Record<string, unknown>)) {
                const sysClone = { ...(sysObj as Record<string, unknown>) };
                delete sysClone.argv;
                (statusCopy as Record<string, unknown>).system = sysClone;
              }
            }
            out.comfyui = {
              status: statusCopy,
              params: compactParams,
              versions: compactVersions,
            };
          })()
        );
      }

      if (sections.has("ops")) {
        const opsSet = new Set(
          params.ops_sections && params.ops_sections.length > 0
            ? params.ops_sections
            : (["sync", "tunnel", "jupyter", "ssh", "settings"] as const)
        );
        const opsOut: Record<string, unknown> = {};
        const opsJobs: Promise<void>[] = [];
        if (opsSet.has("sync")) {
          opsJobs.push(
            Promise.all([
              flask.requestJson("GET", "/api/sync/status", { signal }),
              flask.requestJson("GET", "/api/sync/remotes", { signal }),
              flask.requestJson("GET", "/api/sync/jobs", { query: { page: 1, limit: 5 }, signal }),
            ]).then(([s, r, j]) => {
              const sData =
                s.data && typeof s.data === "object"
                  ? { ...(s.data as Record<string, unknown>) }
                  : s.data;
              if (sData && typeof sData === "object" && "templates" in sData) {
                delete (sData as Record<string, unknown>).templates;
              }
              opsOut.sync = { status: sData, remotes: r.data, recent_jobs: j.data };
            })
          );
        }
        if (opsSet.has("tunnel")) {
          // NEVER call /api/tunnel/config (exposes api_token).
          opsJobs.push(
            Promise.all([
              flask.requestJson("GET", "/api/tunnel/status", { signal }),
              flask.requestJson("GET", "/api/tunnel/public/status", { signal }),
            ]).then(([t, p]) => {
              opsOut.tunnel = { status: t.data, public_status: p.data };
            })
          );
        }
        if (opsSet.has("jupyter")) {
          opsJobs.push(
            flask.requestJson("GET", "/api/jupyter/status", { signal }).then((r) => {
              opsOut.jupyter = r.data;
            })
          );
        }
        if (opsSet.has("ssh")) {
          opsJobs.push(
            Promise.all([
              flask.requestJson("GET", "/api/ssh/status", { signal }),
              flask.requestJson("GET", "/api/ssh/keys", { signal }),
            ]).then(([s, k]) => {
              opsOut.ssh = { status: s.data, keys: k.data };
            })
          );
        }
        if (opsSet.has("settings")) {
          opsJobs.push(
            flask.requestJson("GET", "/api/settings", { signal }).then((r) => {
              if (r.data && typeof r.data === "object" && !Array.isArray(r.data)) {
                const copy = { ...(r.data as Record<string, unknown>) };
                if ("api_key" in copy) {
                  copy.api_key_set = Boolean(copy.api_key);
                  delete copy.api_key;
                }
                if ("civitai_key" in copy) {
                  copy.civitai_key_set = Boolean(copy.civitai_key_set ?? copy.civitai_key);
                  delete copy.civitai_key;
                }
                opsOut.settings = copy;
              } else {
                opsOut.settings = r.data;
              }
            })
          );
        }
        jobs.push(
          Promise.all(opsJobs).then(() => {
            out.ops = opsOut;
          })
        );
      }

      await Promise.all(jobs);
      return toolOk(out, maxOutputChars);
    },
  });

  const sysLogs = defineTool({
    name: "sys_logs",
    label: "查看与检索服务日志",
    description: "Read or filter recent service logs (returns plain text with line numbers).",
    parameters: Type.Object({
      service: Type.Union([
        Type.Literal("comfy"),
        Type.Literal("dashboard"),
        Type.Literal("jupyter"),
        Type.Literal("tunnel"),
        Type.Literal("sync"),
        Type.Literal("ssh"),
        Type.Literal("agent"),
      ], { description: "Target service name" }),
      lines: Type.Optional(Type.Number({ description: "Unfiltered tail lines (10-300, default: 100)" })),
      query: Type.Optional(Type.String({ description: "Case-insensitive substring filter" })),
      errors_only: Type.Optional(Type.Boolean({ description: "Match error/warn/traceback lines only (default: false)" })),
      context_lines: Type.Optional(Type.Number({ description: "Context around matches (0-5, default: 2)" })),
      before: Type.Optional(Type.Number({ description: "1-based exclusive upper line cursor [before-lines, before)" })),
    }),
    async execute(_id, params, signal) {
      const hasFilter = Boolean((params.query && params.query.trim()) || params.errors_only);
      const requestedLines = Math.min(300, Math.max(10, Number(params.lines || 100)));
      const fetchLines = hasFilter ? Math.min(800, Math.max(requestedLines, 600)) : requestedLines;

      let endpoint: string;
      switch (params.service) {
        case "tunnel":
          endpoint = "/api/tunnel/logs";
          break;
        case "sync":
          endpoint = "/api/sync/logs";
          break;
        case "ssh":
          endpoint = "/api/ssh/logs";
          break;
        case "jupyter":
          endpoint = "/api/jupyter/logs";
          break;
        case "agent":
          endpoint = "/api/agent/logs";
          break;
        case "comfy":
        case "dashboard":
          endpoint = `/api/logs/${params.service}`;
          break;
      }

      const queryParams: Record<string, string | number | undefined> = {
        lines: fetchLines,
        before: params.before !== undefined ? Math.max(1, Math.floor(params.before)) : undefined,
      };
      const resp = await flask.requestJson<Record<string, unknown>>("GET", endpoint, {
        query: queryParams,
        signal,
      });
      if (!resp.ok) {
        return formatFlaskError(resp, maxOutputChars);
      }

      const entries = Array.isArray(resp.data?.entries) ? resp.data.entries : [];
      const formatted = formatLogEntries(entries, {
        query: params.query,
        errorsOnly: params.errors_only,
        contextLines: params.context_lines,
        maxLines: hasFilter ? 180 : requestedLines,
      });
      const text = truncateHeadTail(formatted.text, Math.min(maxOutputChars, 14_000));
      const total = resp.data?.total ?? entries.length;
      const metaDetails = {
        service: params.service,
        total,
        scanned_lines: entries.length,
        returned_lines: formatted.returned_lines,
        ...(formatted.matched_lines !== undefined ? { matched_lines: formatted.matched_lines } : {}),
        logs: text,
      };
      const header = [
        `service=${params.service}`,
        `total=${total}`,
        `scanned=${entries.length}`,
        `returned=${formatted.returned_lines}`,
        ...(formatted.matched_lines !== undefined ? [`matched=${formatted.matched_lines}`] : []),
      ].join(" ");
      return toolTextOk(`${header}\n${text}`, metaDetails, maxOutputChars);
    },
  });

  const sysComfyControl = defineTool({
    name: "sys_comfy_control",
    label: "控制 ComfyUI 显存与重启",
    description: "Free ComfyUI VRAM or restart ComfyUI (restart is tracked asynchronously).",
    parameters: Type.Object({
      action: Type.Union([Type.Literal("free_vram"), Type.Literal("restart")]),
      unload_models: Type.Optional(Type.Boolean({ description: "free_vram: default true" })),
      free_memory: Type.Optional(Type.Boolean({ description: "free_vram: default true" })),
      wait_seconds: Type.Optional(Type.Number({ description: "restart: sync wait in seconds (0-60, default: 0)" })),
    }),
    async execute(toolCallId, params, signal) {
      if (params.action === "free_vram") {
        const resp = await flask.requestJson("POST", "/api/comfyui/free", {
          body: {
            unload_models: params.unload_models !== false,
            free_memory: params.free_memory !== false,
          },
          timeoutMs: 25_000,
          signal,
        });
        return resp.ok
          ? toolOk({ ok: true, action: "free_vram", data: resp.data }, maxOutputChars)
          : formatFlaskError(resp, maxOutputChars);
      }

      const resp = await flask.requestJson("POST", "/api/comfyui/restart", {
        timeoutMs: 40_000,
        signal,
      });
      if (!resp.ok) {
        return formatFlaskError(resp, maxOutputChars);
      }
      if (taskCtx) {
        const tracked = await taskCtx.runtime.trackAsyncJob({
          sessionId: taskCtx.sessionId,
          callId: toolCallId,
          toolName: "sys_comfy_control",
          label: "Restart ComfyUI",
          kind: "comfyui_ready",
          waitSeconds: params.wait_seconds ?? 0,
          signal,
        });
        const failed = !tracked.background && (tracked.status === "error" || tracked.status === "cancelled");
        return {
          ...toolOk(
            {
              ok: !failed,
              action: "restart",
              background: tracked.background,
              ...(tracked.task_id ? { task_id: tracked.task_id } : {}),
              status: tracked.status,
              summary: tracked.summary,
            },
            maxOutputChars
          ),
          ...(failed ? { isError: true } : {}),
        };
      }
      return toolOk(
        {
          ok: true,
          action: "restart",
          note: "ComfyUI restart initiated (typically takes 10-30s); confirm status with sys_inspect(sections=['comfyui']).",
        },
        maxOutputChars
      );
    },
  });

  const sysPlugins = defineTool({
    name: "sys_plugins",
    label: "管理 ComfyUI 插件",
    description:
      "Manage ComfyUI custom-node packs via ComfyUI-Manager (requires ComfyUI online; mutating ops run asynchronously and need sys_comfy_control(action='restart') to take effect).",
    parameters: Type.Object({
      action: Type.Union([
        Type.Literal("list"),
        Type.Literal("search"),
        Type.Literal("status"),
        Type.Literal("install"),
        Type.Literal("install_git"),
        Type.Literal("update"),
        Type.Literal("enable"),
        Type.Literal("disable"),
        Type.Literal("uninstall"),
      ]),
      q: Type.Optional(Type.String({ description: "Filter/query for list or search" })),
      status_filter: Type.Optional(
        Type.Union([
          Type.Literal("all"),
          Type.Literal("disabled"),
          Type.Literal("pending_restart"),
        ], { description: "Default: all" })
      ),
      plugin_id: Type.Optional(Type.String({ description: "Pack ID, cnr_id, or custom_nodes dir" })),
      selected_version: Type.Optional(Type.String({ description: "Default: latest" })),
      git_url: Type.Optional(Type.String({ description: "http(s) Git URL for install_git" })),
      limit: Type.Optional(Type.Number({ description: "Max items to return" })),
      offset: Type.Optional(Type.Number({ description: "Default: 0" })),
      wait_seconds: Type.Optional(Type.Number({ description: "Sync wait in seconds (0-60, default: 0)" })),
    }),
    async execute(toolCallId, params, signal) {
      const isList = params.action === "list";
      const limit = isList
        ? Math.min(100, Math.max(1, Number(params.limit || 50)))
        : Math.min(50, Math.max(1, Number(params.limit || 15)));
      const offset = Math.max(0, Math.floor(Number(params.offset || 0)));

      if (params.action === "status") {
        const [queueResp, pendingResp] = await Promise.all([
          flask.requestJson("GET", "/api/plugins/queue-status", { signal }),
          flask.requestJson("GET", "/api/plugins/pending-restart", { signal }),
        ]);
        if (!queueResp.ok && !pendingResp.ok) {
          return formatFlaskError(queueResp, maxOutputChars);
        }
        return toolOk(
          {
            queue_status: queueResp.data,
            pending_restart: pendingResp.data,
          },
          maxOutputChars
        );
      }

      if (params.action === "list") {
        const [installedResp, pendingResp, queueResp] = await Promise.all([
          flask.requestJson<Record<string, InstalledPluginRaw>>("GET", "/api/plugins/installed", { signal }),
          flask.requestJson<{
            needs_restart?: boolean;
            packs?: Array<{ id: string; change: string; cnr_id?: string; aux_id?: string }>;
          }>(
            "GET",
            "/api/plugins/pending-restart",
            { signal }
          ),
          flask.requestJson("GET", "/api/plugins/queue-status", { signal }),
        ]);
        if (!installedResp.ok) {
          return formatFlaskError(installedResp, maxOutputChars);
        }
        const installed = installedResp.data && typeof installedResp.data === "object" ? installedResp.data : {};
        const pendingPacks = Array.isArray(pendingResp.data?.packs) ? pendingResp.data!.packs : [];
        const pendingMap = new Map<string, string>();
        for (const p of pendingPacks) {
          pendingMap.set(p.id, p.change);
        }
        const q = (params.q || "").trim().toLowerCase();
        const filter = params.status_filter || "all";

        let items: Array<{
          id: string;
          dir_name: string;
          cnr_id?: string;
          aux_id?: string;
          ver: string;
          enabled: boolean;
          installed?: boolean;
          pending_change?: string;
        }> = Object.entries(installed).map(([dirName, info]) => ({
          id: info.cnr_id || dirName,
          dir_name: dirName,
          cnr_id: info.cnr_id || undefined,
          aux_id: info.aux_id || undefined,
          ver: info.ver || "unknown",
          enabled: info.enabled !== false,
          pending_change: pendingMap.get(dirName),
        }));

        if (filter === "disabled") items = items.filter((i) => !i.enabled);
        else if (filter === "pending_restart") {
          items = items.filter((i) => Boolean(i.pending_change));
          for (const p of pendingPacks) {
            if (p.change === "removed" && !(p.id in installed)) {
              items.push({
                id: p.cnr_id || p.id,
                dir_name: p.id,
                cnr_id: p.cnr_id || undefined,
                aux_id: p.aux_id || undefined,
                ver: "removed",
                enabled: false,
                installed: false,
                pending_change: "removed",
              });
            }
          }
        }
        if (q) {
          items = items.filter((i) =>
            `${i.id} ${i.dir_name} ${i.cnr_id || ""} ${i.aux_id || ""}`.toLowerCase().includes(q)
          );
        }
        items.sort((a, b) => a.dir_name.localeCompare(b.dir_name));

        return toolOk(
          {
            total: items.length,
            offset,
            needs_restart: Boolean(pendingResp.data?.needs_restart),
            ...(pendingPacks.length > 0 ? { pending_packs: pendingPacks } : {}),
            queue_status: queueResp.data,
            plugins: items.slice(offset, offset + limit),
            truncated: offset + limit < items.length,
          },
          maxOutputChars
        );
      }

      if (params.action === "search") {
        const [availResp, installedResp] = await Promise.all([
          flask.requestJson("GET", "/api/plugins/available", { timeoutMs: 65_000, signal }),
          flask
            .requestJson<Record<string, InstalledPluginRaw>>("GET", "/api/plugins/installed", { signal })
            .catch(() => ({ ok: false, status: 500, data: {} as Record<string, InstalledPluginRaw> })),
        ]);
        if (!availResp.ok) {
          return formatFlaskError(availResp, maxOutputChars);
        }
        const packs = extractAvailablePacks(availResp.data);
        const installedSet = new Set<string>();
        if (installedResp.ok && installedResp.data && typeof installedResp.data === "object") {
          for (const [dir, info] of Object.entries(installedResp.data)) {
            installedSet.add(dir.toLowerCase());
            if (info.cnr_id) installedSet.add(info.cnr_id.toLowerCase());
          }
        }
        const terms = (params.q || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
        const scored: Array<{ id: string; pack: AvailablePluginRaw; score: number }> = [];
        for (const [id, pack] of Object.entries(packs)) {
          const title = String(pack.title || id);
          const desc = String(pack.description || "");
          const author = String(pack.author || "");
          const repo = String(pack.repository || pack.reference || "");
          const hay = `${id} ${title} ${desc} ${author} ${repo}`.toLowerCase();
          if (terms.length > 0 && !terms.every((t) => hay.includes(t))) continue;
          let score = 0;
          const idLower = id.toLowerCase();
          const titleLower = title.toLowerCase();
          for (const t of terms) {
            if (idLower === t || titleLower === t) score += 20;
            else if (idLower.includes(t) || titleLower.includes(t)) score += 10;
            else score += 2;
          }
          scored.push({ id, pack, score });
        }
        scored.sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score;
          return (Number(b.pack.stars) || 0) - (Number(a.pack.stars) || 0);
        });

        return toolOk(
          {
            total: scored.length,
            offset,
            hits: scored.slice(offset, offset + limit).map(({ id, pack }) => ({
              id,
              title: pack.title || id,
              author: pack.author || undefined,
              stars: pack.stars ?? 0,
              version: pack.version || pack.cnr_latest || "unknown",
              installed: installedSet.has(id.toLowerCase()),
              repository: pack.repository || pack.reference || undefined,
              description: pack.description ? String(pack.description).slice(0, 180) : undefined,
            })),
          },
          maxOutputChars
        );
      }

      const fetchComfyLogTotal = async (): Promise<number | undefined> => {
        try {
          const r = await flask.requestJson<{ total?: number }>("GET", "/api/logs/comfy", {
            query: { lines: 1 },
            signal,
          });
          return r.ok && typeof r.data?.total === "number" ? r.data.total : undefined;
        } catch {
          return undefined;
        }
      };

      const buildInstalledPluginPayload = (
        dirName: string,
        entry: InstalledPluginRaw,
        action: string
      ): Record<string, unknown> => {
        const cnrId = (entry.cnr_id || "").trim();
        const ver = (entry.ver || "").trim();
        const isGitSha = /^[0-9a-f]{7,40}$/i.test(ver);
        const repoUrl = entry.aux_id ? `https://github.com/${entry.aux_id}` : "";

        // Non-CNR git repos or invalid installs are tracked by ComfyUI-Manager under unknown_* keyed by folder basename.
        if (!cnrId || !ver || ver === "unknown") {
          const repoBase = repoUrl.replace(/\/+$/, "").replace(/\.git$/i, "").split("/").pop();
          const fileRef = repoBase && repoBase === dirName ? repoUrl : dirName;
          const payload: Record<string, unknown> = {
            id: dirName,
            version: "unknown",
            files: [fileRef],
          };
          if (action === "enable") {
            payload.selected_version = "unknown";
          }
          return payload;
        }

        // Git repo that also declares a cnr_id is tracked by ComfyUI-Manager as "nightly" (never pass raw git commit SHA).
        if (isGitSha || ver === "nightly" || Boolean(entry.aux_id)) {
          const payload: Record<string, unknown> = {
            id: cnrId,
            version: "nightly",
          };
          if (repoUrl) payload.repository = repoUrl;
          if (action === "enable") payload.selected_version = "nightly";
          return payload;
        }

        return {
          id: cnrId,
          version: ver,
        };
      };

      if (params.action === "install_git") {
        const url = (params.git_url || "").trim();
        if (!/^https?:\/\//i.test(url)) {
          return toolError(
            { error: "git_url must be an http:// or https:// Git repository URL" },
            maxOutputChars
          );
        }
        const [beforeInst, beforeLogTotal] = await Promise.all([
          flask
            .requestJson<Record<string, InstalledPluginRaw>>("GET", "/api/plugins/installed", { signal })
            .catch(() => null),
          fetchComfyLogTotal(),
        ]);
        const beforeDirs =
          beforeInst?.ok && beforeInst.data && typeof beforeInst.data === "object"
            ? Object.keys(beforeInst.data)
            : [];
        const resp = await flask.requestJson("POST", "/api/plugins/install-git", {
          body: { url },
          timeoutMs: 40_000,
          signal,
        });
        if (!resp.ok) return formatFlaskError(resp, maxOutputChars);
        if (taskCtx) {
          const tracked = await taskCtx.runtime.trackAsyncJob({
            sessionId: taskCtx.sessionId,
            callId: toolCallId,
            toolName: "sys_plugins",
            label: `Install plugin (${url.split("/").pop() || "git"})`,
            kind: "plugin_queue",
            waitSeconds: params.wait_seconds ?? 0,
            pluginExpect: {
              action: "install_git",
              git_url: url,
              before_dirs: beforeDirs,
              before_log_total: beforeLogTotal,
            },
            signal,
          });
          const ok = tracked.background || tracked.status !== "error";
          return {
            ...toolOk(
              {
                ok,
                action: "install_git",
                git_url: url,
                background: tracked.background,
                ...(tracked.task_id ? { task_id: tracked.task_id } : {}),
                status: tracked.status,
                summary: tracked.summary,
                ...(tracked.result && typeof tracked.result === "object" ? { detail: tracked.result } : {}),
              },
              maxOutputChars
            ),
            ...(ok ? {} : { isError: true }),
          };
        }
        return toolOk(
          {
            ok: true,
            action: "install_git",
            git_url: url,
            note: "Git plugin installation queued; check sys_plugins(action='status') and restart ComfyUI afterwards.",
          },
          maxOutputChars
        );
      }

      const targetId = (params.plugin_id || "").trim();
      if (!targetId) {
        return toolError(
          {
            error: `plugin_id is required for ${params.action}`,
            hint: "Call sys_plugins(action='search') or sys_plugins(action='list') to get the exact plugin_id.",
          },
          maxOutputChars
        );
      }

      if (params.action === "install") {
        const [availResp, beforeInst, beforeLogTotal] = await Promise.all([
          flask.requestJson("GET", "/api/plugins/available", {
            timeoutMs: 65_000,
            signal,
          }),
          flask
            .requestJson<Record<string, InstalledPluginRaw>>("GET", "/api/plugins/installed", { signal })
            .catch(() => null),
          fetchComfyLogTotal(),
        ]);
        const beforeDirs =
          beforeInst?.ok && beforeInst.data && typeof beforeInst.data === "object"
            ? Object.keys(beforeInst.data)
            : [];
        const packs = availResp.ok ? extractAvailablePacks(availResp.data) : {};
        const matched = resolveAvailableEntry(packs, targetId);
        const resolvedId = matched?.id || targetId;
        const pack = matched?.pack || {};
        const version = pack.version || "unknown";
        const requestedVersion = params.selected_version?.trim() || "latest";
        const body: Record<string, unknown> = {
          id: resolvedId,
          version,
          selected_version: requestedVersion,
        };
        if (pack.files) body.files = pack.files;
        if (pack.repository || pack.reference) {
          body.repository = pack.repository || pack.reference;
        }
        if (version === "unknown" && !body.files) {
          return toolError(
            {
              error: `Plugin '${targetId}' not found in registry`,
              hint: "Check the exact plugin_id with sys_plugins(action='search'), or use install_git with a Git URL.",
            },
            maxOutputChars
          );
        }
        const resp = await flask.requestJson("POST", "/api/plugins/install", {
          body,
          timeoutMs: 40_000,
          signal,
        });
        if (!resp.ok) return formatFlaskError(resp, maxOutputChars);
        if (taskCtx) {
          const tracked = await taskCtx.runtime.trackAsyncJob({
            sessionId: taskCtx.sessionId,
            callId: toolCallId,
            toolName: "sys_plugins",
            label: `Install plugin (${resolvedId})`,
            kind: "plugin_queue",
            waitSeconds: params.wait_seconds ?? 0,
            pluginExpect: {
              action: "install",
              plugin_id: resolvedId,
              git_url: typeof body.repository === "string" ? body.repository : undefined,
              before_dirs: beforeDirs,
              before_log_total: beforeLogTotal,
            },
            signal,
          });
          const ok = tracked.background || tracked.status !== "error";
          return {
            ...toolOk(
              {
                ok,
                action: "install",
                plugin_id: resolvedId,
                version: params.selected_version?.trim() ? requestedVersion : version,
                selected_version: requestedVersion,
                background: tracked.background,
                ...(tracked.task_id ? { task_id: tracked.task_id } : {}),
                status: tracked.status,
                summary: tracked.summary,
                ...(tracked.result && typeof tracked.result === "object" ? { detail: tracked.result } : {}),
              },
              maxOutputChars
            ),
            ...(ok ? {} : { isError: true }),
          };
        }
        return toolOk(
          {
            ok: true,
            action: "install",
            plugin_id: resolvedId,
            version: params.selected_version?.trim() ? requestedVersion : version,
            selected_version: requestedVersion,
            note: "Plugin installation queued; restart ComfyUI after completion to apply changes.",
          },
          maxOutputChars
        );
      }

      // update / enable / disable / uninstall: resolve from installed map so Manager gets exact id/version/files
      const [installedResp, beforeLogTotal] = await Promise.all([
        flask.requestJson<Record<string, InstalledPluginRaw>>(
          "GET",
          "/api/plugins/installed",
          { signal }
        ),
        fetchComfyLogTotal(),
      ]);
      if (!installedResp.ok) {
        return formatFlaskError(installedResp, maxOutputChars);
      }
      const installedMap =
        installedResp.data && typeof installedResp.data === "object" ? installedResp.data : {};
      const found = resolveInstalledEntry(installedMap, targetId);
      if (!found) {
        return toolError(
          {
            status: 404,
            error: `Installed plugin not found: ${targetId}`,
            hint: "Call sys_plugins(action='list') to check installed plugin IDs and directory names.",
          },
          maxOutputChars
        );
      }

      const resolvedId = found.entry.cnr_id || found.dirName;
      const body = buildInstalledPluginPayload(found.dirName, found.entry, params.action);

      const resp = await flask.requestJson("POST", `/api/plugins/${params.action}`, {
        body,
        timeoutMs: 40_000,
        signal,
      });
      if (!resp.ok) return formatFlaskError(resp, maxOutputChars);
      if (taskCtx) {
        const tracked = await taskCtx.runtime.trackAsyncJob({
          sessionId: taskCtx.sessionId,
          callId: toolCallId,
          toolName: "sys_plugins",
          label: `Plugin ${params.action} (${resolvedId})`,
          kind: "plugin_queue",
          waitSeconds: params.wait_seconds ?? 0,
          pluginExpect: {
            action: params.action,
            plugin_id: resolvedId,
            dir_name: found.dirName,
            before_ver: found.entry.ver,
            before_enabled: found.entry.enabled !== false,
            before_log_total: beforeLogTotal,
          },
          signal,
        });
        const ok = tracked.background || tracked.status !== "error";
        return {
          ...toolOk(
            {
              ok,
              action: params.action,
              plugin_id: resolvedId,
              dir_name: found.dirName,
              background: tracked.background,
              ...(tracked.task_id ? { task_id: tracked.task_id } : {}),
              status: tracked.status,
              summary: tracked.summary,
              ...(tracked.result && typeof tracked.result === "object" ? { detail: tracked.result } : {}),
            },
            maxOutputChars
          ),
          ...(ok ? {} : { isError: true }),
        };
      }
      return toolOk(
        {
          ok: true,
          action: params.action,
          plugin_id: resolvedId,
          dir_name: found.dirName,
          note: "Plugin operation queued; restart ComfyUI after completion if needed.",
        },
        maxOutputChars
      );
    },
  });

  const bgTask = defineTool({
    name: "bg_task",
    label: "管理后台任务",
    description:
      "List, inspect, or cancel background tasks in this session (cancel terminates shell/generation/interrogate/preprocess/download jobs, and stops tracking for plugin_queue/comfyui_ready).",
    parameters: Type.Object({
      action: Type.Union([Type.Literal("list"), Type.Literal("status"), Type.Literal("cancel")]),
      task_id: Type.Optional(Type.String({ description: "Required for status/cancel" })),
      status: Type.Optional(
        Type.Union([Type.Literal("all"), Type.Literal("running"), Type.Literal("finished")], {
          description: "Default: all",
        })
      ),
      limit: Type.Optional(Type.Number({ description: "1-50 (default: 20)" })),
    }),
    async execute(_id, params, signal) {
      if (!taskCtx) {
        return toolError({ error: "Background task management is unavailable in this context" }, maxOutputChars);
      }
      if (params.action === "list") {
        const all = taskCtx.runtime.listTasks(taskCtx.sessionId);
        const statusFilter = params.status || "all";
        const limit = Math.min(50, Math.max(1, Number(params.limit || 20)));
        const runningCount = all.filter((t) => t.status === "running").length;
        let filtered = all;
        if (statusFilter === "running") {
          filtered = all.filter((t) => t.status === "running");
        } else if (statusFilter === "finished") {
          filtered = all.filter((t) => t.status !== "running");
        }
        // Running tasks always surface first, then newest finished tasks
        const sorted = [...filtered].sort((a, b) => {
          const aRun = a.status === "running" ? 0 : 1;
          const bRun = b.status === "running" ? 0 : 1;
          if (aRun !== bRun) return aRun - bRun;
          return (b.finished_at ?? b.started_at) - (a.finished_at ?? a.started_at);
        });
        const sliced = sorted.slice(0, limit);
        const compactTasks = sliced.map((t) => ({
          id: t.id,
          tool_name: t.tool_name,
          label: t.label,
          kind: t.kind,
          ...(t.target_id !== undefined ? { target_id: t.target_id } : {}),
          status: t.status,
          started_at: t.started_at,
          ...(t.finished_at !== undefined ? { finished_at: t.finished_at } : {}),
          ...(t.duration_ms !== undefined ? { duration_ms: t.duration_ms } : {}),
          ...(t.exit_code !== undefined ? { exit_code: t.exit_code } : {}),
          summary: t.summary,
          ...(t.result !== undefined ? { has_result: true } : {}),
        }));
        return toolOk(
          {
            total: filtered.length,
            running_count: runningCount,
            returned: compactTasks.length,
            truncated: sliced.length < filtered.length,
            tasks: compactTasks,
            ...(compactTasks.some((t) => t.has_result)
              ? { note: "List returns summaries only; call bg_task(action='status', task_id='...') for full output." }
              : {}),
          },
          maxOutputChars
        );
      }
      const tid = params.task_id?.trim() || "";
      if (!tid) {
        return toolError(
          { error: `task_id is required for ${params.action}`, hint: "Call bg_task(action='list') first to get task_id." },
          maxOutputChars
        );
      }
      if (params.action === "status") {
        const st = await taskCtx.runtime.getLiveTaskStatus(tid, signal);
        if (!st) {
          return toolError({ status: 404, error: `Background task not found: ${tid}` }, maxOutputChars);
        }
        return toolOk(st, maxOutputChars);
      }
      const res = await taskCtx.runtime.cancelTask(tid, signal);
      if (!res.ok) {
        return toolError({ error: res.error || "Failed to cancel background task" }, maxOutputChars);
      }
      return toolOk(
        { ok: true, ...(res.already_finished ? { already_finished: true } : {}), task: res.task },
        maxOutputChars
      );
    },
  });

  const readSkill = defineTool({
    name: "read_skill",
    label: "读取技能与参考指南",
    description:
      "Read a built-in or user skill guide by its exact name listed in <available_skills>.",
    parameters: Type.Object({
      name: Type.String({ description: "Skill name from <available_skills>" }),
    }),
    async execute(_id, params) {
      if (!skillCtx) {
        return toolError({ error: "Skill loader is unavailable in this context" }, maxOutputChars);
      }
      const mode = skillCtx.getMode();
      const requested = params.name.trim();
      if (!requested) {
        return toolError({ error: "name is required" }, maxOutputChars);
      }
      const skill = readSkillByName(requested, mode, skillCtx.bundleDir, skillCtx.dataDir);
      if (!skill) {
        const available = listAvailableSkills(mode, skillCtx.bundleDir, skillCtx.dataDir).map(
          (s) => s.name
        );
        return toolError(
          {
            error: `Skill not found or unavailable in current mode: ${requested}`,
            data: { available_skills: available },
          },
          maxOutputChars
        );
      }
      const header = `# Skill: ${skill.name} (${skill.source})\n\n`;
      return toolTextOk(
        `${header}${skill.content}`,
        { name: skill.name, source: skill.source, modes: skill.modes },
        maxOutputChars
      );
    },
  });

  const tools: ToolDefinition[] = [
    genGetOptions,
    genGetRuns,
    genViewMedia,
    genInputMedia,
    genInterrogateImage,
    genPreprocessImage,
    promptLibrary,
    wildcard,
    modelSearch,
    modelGetRemote,
    modelLocal,
    modelFavorites,
    downloadTasks,
    downloadSubmit,
    sysInspect,
    sysLogs,
    sysComfyControl,
    sysPlugins,
    bgTask,
    readSkill,
  ];
  return tools.map((t) => wrapSafeExecute(t, maxOutputChars));
}
