import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { stripHtml } from "../../flask-client.js";
import { MODEL_DIRS } from "../../contracts.js";
import { compactDownloadTaskPayload } from "../../task-runtime.js";
import {
  findOfficialModelVersion,
  findOfficialModelVersionsBySha256,
  searchOfficialModels,
} from "../official-models.js";
import { extractFlaskErrorInfo, formatFlaskError, toolError, toolOk } from "../result.js";
import {
  encodePathSegments,
  runAndTrackAsyncJob,
  type NativeToolContext,
} from "./shared.js";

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

function isKnownModelDirKey(key: string): boolean {
  return Object.prototype.hasOwnProperty.call(MODEL_DIRS, key);
}

function escapeMeiliString(val: string): string {
  return val.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function resolveModelDirTemplate(key: string): string {
  const rel = isKnownModelDirKey(key) ? MODEL_DIRS[key] : `models/${key}`;
  return `{ComfyUI}/${rel}`;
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
      const slashIdx = rawPath.indexOf("/");
      const firstSeg = slashIdx >= 0 ? rawPath.slice(0, slashIdx) : rawPath;
      const rest = slashIdx >= 0 ? rawPath.slice(slashIdx + 1) : "";
      if (isKnownModelDirKey(firstSeg)) {
        const dirTpl = resolveModelDirTemplate(firstSeg);
        out.path = rest ? `${dirTpl}/${rest}` : dirTpl;
      } else {
        out.path = `{ComfyUI}/${rawPath}`;
      }
    }
    return out;
  }

  if (rawSaveDir) {
    out.save_dir =
      !rawSaveDir.includes("/") && isKnownModelDirKey(rawSaveDir)
        ? resolveModelDirTemplate(rawSaveDir)
        : rawSaveDir;
  } else if (rawModelType) {
    out.save_dir = resolveModelDirTemplate(rawModelType);
  }
  if (rawFilename) out.filename = rawFilename;
  return out;
}

const FILE_EXT_RE = /^[^/].*\.(?=[a-z0-9]{1,12}$)(?=.*[a-z])[a-z0-9]+$/i;

function isDirectoryTargetPath(targetPath: string, explicitFilename: string): boolean {
  if (!targetPath) return false;
  if (targetPath.endsWith("/")) return true;
  if (explicitFilename && targetPath.endsWith(`/${explicitFilename}`)) return false;
  const slashIdx = targetPath.lastIndexOf("/");
  const lastSeg = slashIdx >= 0 ? targetPath.slice(slashIdx + 1) : targetPath;
  if (!lastSeg) return true;
  if (lastSeg.startsWith("{") && lastSeg.endsWith("}")) return true;
  const lowerSeg = lastSeg.toLowerCase();
  if (isKnownModelDirKey(lastSeg) || isKnownModelDirKey(lowerSeg)) {
    return true;
  }
  return !FILE_EXT_RE.test(lastSeg);
}

export interface ResolvedDownloadTarget {
  modelType: string;
  saveDir: string;
  filename: string;
  targetPath: string;
  isDirectoryPath: boolean;
}

export function resolveDownloadTarget(opts: {
  targetPath?: string;
  filename?: string;
  modelType?: string;
  fallbackFilename?: string;
  fallbackTargetPath?: string;
  fallbackModelType?: string;
}): ResolvedDownloadTarget {
  let modelType = (opts.modelType || "").trim();
  let rawTargetPath = (opts.targetPath || "").trim();
  const explicitFilename = (opts.filename || "").trim();
  const fallbackFilename = (opts.fallbackFilename || "").trim();

  // Poka-Yoke: if model passes a short MODEL_DIRS key like "loras" into target_path, lift it to model_type.
  if (!modelType && rawTargetPath && !rawTargetPath.includes("/") && isKnownModelDirKey(rawTargetPath)) {
    modelType = rawTargetPath;
    rawTargetPath = "";
  }

  // Only inherit official target_path when the caller did not already specify a directory or model_type.
  if (!rawTargetPath && !modelType && opts.fallbackTargetPath?.trim()) {
    rawTargetPath = opts.fallbackTargetPath.trim();
  }
  if (!modelType && opts.fallbackModelType?.trim()) {
    modelType = opts.fallbackModelType.trim();
  }

  if (!rawTargetPath) {
    return {
      modelType,
      saveDir: "",
      filename: explicitFilename || fallbackFilename,
      targetPath: "",
      isDirectoryPath: false,
    };
  }

  if (isDirectoryTargetPath(rawTargetPath, explicitFilename)) {
    const saveDir = rawTargetPath.replace(/\/+$/, "");
    const filename = explicitFilename || fallbackFilename;
    return {
      modelType,
      saveDir,
      filename,
      targetPath: filename ? `${saveDir}/${filename}` : "",
      isDirectoryPath: true,
    };
  }

  if (explicitFilename && rawTargetPath.endsWith(`/${explicitFilename}`)) {
    const saveDir = rawTargetPath.slice(0, rawTargetPath.length - explicitFilename.length - 1);
    return {
      modelType,
      saveDir,
      filename: explicitFilename,
      targetPath: rawTargetPath,
      isDirectoryPath: false,
    };
  }

  if (rawTargetPath.includes("/")) {
    const idx = rawTargetPath.lastIndexOf("/");
    const saveDir = rawTargetPath.slice(0, idx);
    const pathBase = rawTargetPath.slice(idx + 1);
    const filename = explicitFilename || pathBase;
    const targetPath =
      explicitFilename && explicitFilename !== pathBase ? `${saveDir}/${explicitFilename}` : rawTargetPath;
    return {
      modelType,
      saveDir,
      filename,
      targetPath,
      isDirectoryPath: false,
    };
  }

  return {
    modelType,
    saveDir: "",
    filename: explicitFilename || rawTargetPath,
    targetPath: "",
    isDirectoryPath: false,
  };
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

export function createModelDownloadNativeTools(ctx: NativeToolContext): ToolDefinition[] {
  const { flask, maxOutputChars, taskCtx } = ctx;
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
          sort_by: params.sort_by === "downloads" ? "downloads" : "relevancy",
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
    description: "Manage locally installed models (list, detail, enrich from CivitAI, or delete; delete and enrich support batch local_model_ids).",
    parameters: Type.Object({
      action: Type.Optional(
        Type.Union([
          Type.Literal("list"),
          Type.Literal("detail"),
          Type.Literal("enrich"),
          Type.Literal("delete"),
        ], { description: "Default: detail if local_model_id is set, else list" })
      ),
      category: Type.Optional(Type.String({ description: "list category (default: all, excludes auxiliary; e.g. checkpoints, loras, vae, or 'auxiliary' for tagger/preprocessor weights)" })),
      search: Type.Optional(Type.String({ description: "list substring filter" })),
      limit: Type.Optional(Type.Number({ description: "list limit (1-150, default: 60)" })),
      local_model_id: Type.Optional(Type.Number({ description: "Required for detail; single target for enrich/delete" })),
      local_model_ids: Type.Optional(Type.Array(Type.Number(), { description: "Batch target IDs for delete or enrich (1-50)" })),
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
            `${m.display_name || m.name || ""} ${m.filename || ""} ${m.base_model || ""}`.toLowerCase().includes(kw)
          );
        }
        const limit = Math.min(150, Math.max(1, Number(params.limit || 60)));
        const trimmed = models.slice(0, limit).map((m) => {
          const words = Array.isArray(m.trigger_words)
            ? m.trigger_words
            : Array.isArray(m.trained_words)
              ? m.trained_words
              : undefined;
          const sourceType = typeof m.source_type === "string" && m.source_type ? m.source_type : undefined;
          const isCivitai =
            sourceType === "civitai" || (!sourceType && (m.civitai_model_id != null || m.civitai_version_id != null));
          const civModelId = isCivitai ? (m.source_model_id ?? m.civitai_model_id) : undefined;
          const civVerId = isCivitai ? (m.source_version_id ?? m.civitai_version_id) : undefined;
          return {
            id: m.id,
            category: m.category,
            filename: m.filename,
            name: m.display_name ?? m.name,
            base_model: m.base_model,
            size_bytes: m.size_bytes,
            ...(sourceType ? { source_type: sourceType } : {}),
            ...(civModelId !== undefined && civModelId !== null ? { civitai_model_id: civModelId } : {}),
            ...(civVerId !== undefined && civVerId !== null ? { civitai_version_id: civVerId } : {}),
            ...(!isCivitai && m.source_model_id !== undefined && m.source_model_id !== null
              ? { source_model_id: m.source_model_id }
              : {}),
            ...(!isCivitai && m.source_version_id !== undefined && m.source_version_id !== null
              ? { source_version_id: m.source_version_id }
              : {}),
            ...(words && words.length > 0 ? { trained_words: words.slice(0, 8) } : {}),
          };
        });
        return toolOk({ total: models.length, returned: trimmed.length, models: trimmed }, maxOutputChars);
      }

      if (action === "delete" || action === "enrich") {
        const rawIds: number[] = [];
        if (params.local_model_id !== undefined) rawIds.push(params.local_model_id);
        if (Array.isArray(params.local_model_ids)) rawIds.push(...params.local_model_ids);
        const ids = Array.from(new Set(rawIds.filter((n) => Number.isFinite(n))));
        if (ids.length === 0) {
          return toolError(
            {
              error: `local_model_id or local_model_ids is required for ${action}`,
              hint: "Call model_local(action='list') first to get model IDs.",
            },
            maxOutputChars
          );
        }
        if (ids.length > 50) {
          return toolError({ error: "local_model_ids supports at most 50 IDs per call" }, maxOutputChars);
        }
        if (ids.length === 1 && !Array.isArray(params.local_model_ids)) {
          const id = ids[0]!;
          if (action === "delete") {
            const resp = await flask.requestJson("DELETE", `/api/local-models/${id}`, { signal });
            return resp.ok
              ? toolOk({ ok: true, action: "delete", local_model_id: id, data: resp.data }, maxOutputChars)
              : formatFlaskError(resp, maxOutputChars);
          }
          const resp = await flask.requestJson<Record<string, unknown>>(
            "POST",
            `/api/local-models/${id}/enrich`,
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

        const succeeded: Array<Record<string, unknown>> = [];
        const failed: Array<Record<string, unknown>> = [];
        for (const id of ids) {
          if (action === "delete") {
            const resp = await flask.requestJson("DELETE", `/api/local-models/${id}`, { signal });
            if (resp.ok) {
              succeeded.push({ local_model_id: id, data: resp.data });
            } else {
              const info = extractFlaskErrorInfo({ status: resp.status, data: resp.data });
              failed.push({ local_model_id: id, status: resp.status, ...info });
            }
          } else {
            const resp = await flask.requestJson<Record<string, unknown>>(
              "POST",
              `/api/local-models/${id}/enrich`,
              { timeoutMs: 60_000, signal }
            );
            if (resp.ok) {
              const raw = resp.data && typeof resp.data === "object" ? { ...resp.data } : resp.data;
              if (raw && typeof raw === "object") {
                const rec = raw as Record<string, unknown>;
                if (rec.model && typeof rec.model === "object") {
                  rec.model = compactDownloadTaskPayload(rec.model);
                }
                succeeded.push({ local_model_id: id, data: compactDownloadTaskPayload(rec) });
              } else {
                succeeded.push({ local_model_id: id, data: raw });
              }
            } else {
              const errKey =
                resp.data && typeof resp.data === "object" && typeof resp.data.error_key === "string"
                  ? resp.data.error_key
                  : "";
              const localNotFoundHint = errKey.endsWith("civitai_not_found")
                ? "Local model file exists, but its SHA256 is not indexed on CivitAI; do not retry."
                : undefined;
              const info = extractFlaskErrorInfo({
                status: resp.status,
                data: resp.data,
                hint: localNotFoundHint,
              });
              failed.push({ local_model_id: id, status: resp.status, ...info });
            }
          }
        }
        const batchPayload: Record<string, unknown> = {
          action,
          total: ids.length,
          succeeded_count: succeeded.length,
          failed_count: failed.length,
          ...(succeeded.length > 0 ? { succeeded } : {}),
          ...(failed.length > 0 ? { failed } : {}),
        };
        if (failed.length > 0) {
          return toolError(
            {
              error:
                succeeded.length > 0
                  ? `${action} partially failed: ${succeeded.length}/${ids.length} succeeded, ${failed.length} failed`
                  : `All ${ids.length} ${action} operations failed`,
              extra: { ...batchPayload, status: succeeded.length > 0 ? "partial" : "error" },
            },
            maxOutputChars
          );
        }
        return toolOk({ ok: true, ...batchPayload }, maxOutputChars);
      }

      if (params.local_model_id === undefined) {
        return toolError(
          { error: `local_model_id is required for ${action}`, hint: "Call model_local(action='list') first to get model IDs." },
          maxOutputChars
        );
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
      "Query or control downloads: snapshot, check (searches subdirs with model_type+filename), pause/resume/cancel, retry (failed tasks only; reuses download_id and increments retry count), or clear (completed/failed/cancelled). pause/resume/cancel/retry support batch download_ids.",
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
      download_id: Type.Optional(Type.String({ description: "Filter for snapshot, or single target for pause/resume/cancel/retry" })),
      download_ids: Type.Optional(Type.Array(Type.String(), { description: "Batch target download IDs for pause/resume/cancel/retry (1-50)" })),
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
          cancelled: allTasks.filter((t) => t.status === "cancelled" || t.status === "removed").length,
        };
        const rawResources: unknown[] = Array.isArray(snap.resources)
          ? snap.resources
          : snap.resources && typeof snap.resources === "object"
            ? Object.values(snap.resources as Record<string, unknown>)
            : [];
        const installedResourcesCount = rawResources.filter(
          (r) => r && typeof r === "object" && (r as Record<string, unknown>).state === "installed"
        ).length;
        const out: Record<string, unknown> = {
          summary,
          tasks,
          ...(params.include_resources
            ? {
                resources: rawResources.map((r) => compactDownloadTaskPayload(r)),
                installed_resources_count: installedResourcesCount,
              }
            : {
                resources_count: rawResources.length,
                installed_resources_count: installedResourcesCount,
              }),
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

      const rawIds: string[] = [];
      if (typeof params.download_id === "string" && params.download_id.trim()) {
        rawIds.push(params.download_id.trim());
      }
      if (Array.isArray(params.download_ids)) {
        for (const id of params.download_ids) {
          if (typeof id === "string" && id.trim()) rawIds.push(id.trim());
        }
      }
      const ids = Array.from(new Set(rawIds));
      if (ids.length === 0) {
        return toolError(
          {
            error: `download_id or download_ids is required for ${action}`,
            hint: "Call download_tasks(action='snapshot') first to get download_id.",
          },
          maxOutputChars
        );
      }
      if (ids.length > 50) {
        return toolError({ error: "download_ids supports at most 50 IDs per call" }, maxOutputChars);
      }
      if (ids.length === 1 && !Array.isArray(params.download_ids)) {
        const resp = await flask.requestJson(
          "POST",
          `/api/downloads/${encodeURIComponent(ids[0]!)}/${action}`,
          { signal }
        );
        if (!resp.ok) {
          return formatFlaskError(resp, maxOutputChars);
        }
        return toolOk({ ok: true, status: resp.status, data: resp.data }, maxOutputChars);
      }

      const succeeded: Array<Record<string, unknown>> = [];
      const failed: Array<Record<string, unknown>> = [];
      for (const id of ids) {
        const resp = await flask.requestJson(
          "POST",
          `/api/downloads/${encodeURIComponent(id)}/${action}`,
          { signal }
        );
        if (resp.ok) {
          succeeded.push({ download_id: id, data: resp.data });
        } else {
          const info = extractFlaskErrorInfo({ status: resp.status, data: resp.data });
          failed.push({ download_id: id, status: resp.status, ...info });
        }
      }
      const batchPayload: Record<string, unknown> = {
        action,
        total: ids.length,
        succeeded_count: succeeded.length,
        failed_count: failed.length,
        ...(succeeded.length > 0 ? { succeeded } : {}),
        ...(failed.length > 0 ? { failed } : {}),
      };
      if (failed.length > 0) {
        return toolError(
          {
            error:
              succeeded.length > 0
                ? `${action} partially failed: ${succeeded.length}/${ids.length} succeeded, ${failed.length} failed`
                : `All ${ids.length} ${action} operations failed`,
            extra: { ...batchPayload, status: succeeded.length > 0 ? "partial" : "error" },
          },
          maxOutputChars
        );
      }
      return toolOk({ ok: true, ...batchPayload }, maxOutputChars);
    },
  });

  const DownloadItemSchema = Type.Object({
    source: Type.Optional(Type.Union([Type.Literal("civitai"), Type.Literal("whitelist"), Type.Literal("url")], { description: "Optional override; auto-inferred if omitted" })),
    model_id: Type.Optional(Type.Number({ description: "CivitAI model ID" })),
    version_id: Type.Optional(Type.Number({ description: "CivitAI version ID" })),
    url: Type.Optional(Type.String({ description: "Direct URL (auto-resolved for official sha256)" })),
    filename: Type.Optional(Type.String({ description: "Target basename without '/'" })),
    model_type: Type.Optional(Type.String({ description: "ComfyUI model dir key (e.g. checkpoints, loras, vae)" })),
    target_path: Type.Optional(Type.String({ description: "Override save dir or full path for whitelist/url downloads (must be inside {workspace} or {ComfyUI}); ignored for CivitAI (auto-classifies and returns 409 dir_options when ambiguous)" })),
    dir_keys: Type.Optional(Type.Record(Type.String(), Type.String(), { description: "409 needs_classification map: {filename: dir_key}" })),
    sha256: Type.Optional(Type.String({ description: "Official catalog SHA256" })),
    headers: Type.Optional(Type.Record(Type.String(), Type.String(), { description: "Custom HTTP headers (whitelist/url only)" })),
  });

  type DownloadItemParams = {
    source?: "civitai" | "whitelist" | "url";
    model_id?: number;
    version_id?: number;
    url?: string;
    filename?: string;
    model_type?: string;
    target_path?: string;
    dir_keys?: Record<string, string>;
    sha256?: string;
    headers?: Record<string, string>;
  };

  type SingleDownloadOutcome =
    | { outcome: "already_complete"; data: Record<string, unknown>; existed: boolean; label: string }
    | { outcome: "submitted"; download_id: string; data: Record<string, unknown>; label: string }
    | { outcome: "needs_classification"; detail: unknown; label: string }
    | {
        outcome: "error";
        label: string;
        status?: number;
        error?: string;
        error_code?: string;
        hint?: string;
        data?: unknown;
        extra?: Record<string, unknown>;
      };

  async function submitSingleDownloadItem(
    item: DownloadItemParams,
    signal?: AbortSignal
  ): Promise<SingleDownloadOutcome> {
    const inferredSource: "civitai" | "whitelist" | "url" =
      item.source ||
      (item.model_id !== undefined ? "civitai" : item.sha256 ? "whitelist" : "url");

    const rawTargetPath = item.target_path?.trim() || "";
    const rawFilename = item.filename?.trim() || "";
    let resolvedFilename = rawFilename;
    const fallbackLabel =
      rawFilename ||
      (item.model_id !== undefined ? `CivitAI #${item.model_id}` : item.sha256?.slice(0, 12) || item.url || "download");

    const body: Record<string, unknown> = { source: inferredSource };
    if (inferredSource === "civitai") {
      if (item.model_id === undefined) {
        return { outcome: "error", label: fallbackLabel, error: "model_id is required for CivitAI downloads" };
      }
      const rawModelType = item.model_type?.trim() || "";
      const liftedModelType =
        !rawModelType && rawTargetPath && !rawTargetPath.includes("/") && isKnownModelDirKey(rawTargetPath)
          ? rawTargetPath
          : rawModelType;
      resolvedFilename = rawFilename;
      body.model_id = item.model_id;
      if (item.version_id !== undefined) body.version_id = item.version_id;
      if (liftedModelType) body.model_type = liftedModelType;
      if (rawFilename) body.custom_filename = rawFilename;
      if (item.dir_keys) body.dir_keys = item.dir_keys;
    } else if (inferredSource === "whitelist") {
      const shaCandidates = item.sha256 ? findOfficialModelVersionsBySha256(item.sha256) : [];
      const officialHit = findOfficialModelVersion({
        sha256: item.sha256,
        url: item.url,
        filename: rawFilename,
        target_path: rawTargetPath,
        strict: true,
      });
      if (item.sha256 && !officialHit && !item.url && shaCandidates.length > 1) {
        return {
          outcome: "error",
          label: fallbackLabel,
          status: 409,
          error_code: "ambiguous_sha256",
          error: `SHA256 '${item.sha256}' matches multiple official catalog files`,
          hint: "Pass filename or target_path to select the target file.",
          extra: {
            candidates: shaCandidates.map((m) => ({
              filename: m.version.filename,
              target_path: m.version.target_path,
            })),
          },
        };
      }
      const resolvedUrl = (item.url || officialHit?.version.url || "").trim();
      if (item.sha256 && !resolvedUrl) {
        return {
          outcome: "error",
          label: fallbackLabel,
          status: 404,
          error_code: "sha256_not_found",
          error: `SHA256 '${item.sha256}' was not found in the official model catalog`,
          hint: "Use model_search(source='official') for catalog entries, model_get_remote(sha256=...) for CivitAI models, or provide a direct url.",
        };
      }
      const target = resolveDownloadTarget({
        targetPath: item.target_path,
        filename: item.filename,
        modelType: item.model_type,
        fallbackFilename: officialHit?.version.filename,
        fallbackTargetPath: officialHit?.version.target_path,
        fallbackModelType: officialHit?.version.model_type,
      });
      resolvedFilename = target.filename;
      body.url = resolvedUrl;
      body.filename = target.filename;
      if (target.modelType) body.model_type = target.modelType;
      if (target.targetPath) body.target_path = target.targetPath;
      if (item.headers) body.headers = item.headers;
      const meta: Record<string, unknown> = {};
      const resolvedSha = (item.sha256 || officialHit?.version.sha256 || "").trim();
      if (resolvedSha) meta.sha256 = resolvedSha;
      if (target.modelType) meta.category = target.modelType;
      if (officialHit) {
        const { entry, version } = officialHit;
        meta.model_id = String(entry.id);
        meta.version_id = String(version.id);
        meta.model_name = entry.name;
        if (version.name) meta.version_name = version.name;
        if (entry.type) meta.model_type = entry.type;
        if (version.provider) meta.provider = version.provider;
        if (version.base_model) meta.base_model = version.base_model;
        if (version.architecture) meta.architecture = version.architecture;
        if (typeof version.is_model === "boolean") meta.is_model = version.is_model;
        if (version.size_bytes > 0) meta.size_bytes = version.size_bytes;
        if (version.trained_words.length > 0) meta.trained_words = version.trained_words;
        const coverUrl = version.image_url || entry.image_url || "";
        if (coverUrl) meta.image_url = coverUrl;
        if (Array.isArray(version.images) && version.images.length > 0) meta.images = version.images;
        if (entry.author) meta.author = entry.author;
        if (entry.source_url) meta.source_url = entry.source_url;
      }
      if (Object.keys(meta).length > 0) body.meta = meta;
    } else {
      const target = resolveDownloadTarget({
        targetPath: item.target_path,
        filename: item.filename,
        modelType: item.model_type,
      });
      resolvedFilename = target.filename;
      body.url = item.url || "";
      body.filename = target.filename;
      if (target.modelType) body.model_type = target.modelType;
      if (target.saveDir) body.save_dir = target.saveDir;
      if (item.headers) body.headers = item.headers;
    }

    const resp = await flask.requestJson<Record<string, unknown>>("POST", "/api/downloads", {
      body,
      timeoutMs: 40_000,
      signal,
    });
    if (resp.status === 409) {
      return {
        outcome: "needs_classification",
        label: resolvedFilename || fallbackLabel,
        detail: resp.data,
      };
    }
    if (!resp.ok) {
      return {
        outcome: "error",
        label: resolvedFilename || fallbackLabel,
        status: resp.status,
        data: resp.data,
      };
    }
    const dlData = compactDownloadTaskPayload(
      resp.data && typeof resp.data === "object" ? { ...resp.data } : {}
    ) as Record<string, unknown>;
    const dlId =
      typeof dlData.download_id === "string"
        ? dlData.download_id
        : typeof dlData.id === "string"
          ? dlData.id
          : "";
    const dlStatus = String(dlData.status || "").toLowerCase();
    const dlMeta =
      dlData.meta && typeof dlData.meta === "object" ? (dlData.meta as Record<string, unknown>) : null;
    const existed = dlData.existed === true || dlMeta?.existed === true;
    const alreadyComplete = existed || dlStatus === "complete" || dlStatus === "completed";
    const labelName = String(resolvedFilename || dlData.filename || dlId || fallbackLabel);
    if (alreadyComplete) {
      return { outcome: "already_complete", data: dlData, existed, label: labelName };
    }
    return { outcome: "submitted", download_id: dlId, data: dlData, label: labelName };
  }

  const downloadSubmit = defineTool({
    name: "download_submit",
    label: "提交模型或文件下载",
    description:
      "Submit one or multiple (via items[]) model/file downloads into the workspace. Multiple items are tracked as a single background batch with one completion notification. Source infers: model_id -> civitai, sha256 -> whitelist (auto-fills official catalog fields & registers metadata), else url.",
    parameters: Type.Object({
      items: Type.Optional(
        Type.Array(DownloadItemSchema, {
          description: "Batch download list (1-20 items); tracked together as one background task with one completion notification",
        })
      ),
      intent: Type.Optional(
        Type.String({ description: "Short action-object phrase in the user's language explaining what is being downloaded (6-15 chars/words, no tool name)" })
      ),
      source: Type.Optional(Type.Union([Type.Literal("civitai"), Type.Literal("whitelist"), Type.Literal("url")], { description: "Optional override; auto-inferred if omitted" })),
      model_id: Type.Optional(Type.Number({ description: "CivitAI model ID" })),
      version_id: Type.Optional(Type.Number({ description: "CivitAI version ID" })),
      url: Type.Optional(Type.String({ description: "Direct URL (auto-resolved for official sha256)" })),
      filename: Type.Optional(Type.String({ description: "Target basename without '/'" })),
      model_type: Type.Optional(Type.String({ description: "ComfyUI model dir key (e.g. checkpoints, loras, vae)" })),
      target_path: Type.Optional(Type.String({ description: "Override save dir or full path for whitelist/url downloads (must be inside {workspace} or {ComfyUI}); ignored for CivitAI (auto-classifies and returns 409 dir_options when ambiguous)" })),
      dir_keys: Type.Optional(Type.Record(Type.String(), Type.String(), { description: "409 needs_classification map: {filename: dir_key}" })),
      sha256: Type.Optional(Type.String({ description: "Official catalog SHA256" })),
      headers: Type.Optional(Type.Record(Type.String(), Type.String(), { description: "Custom HTTP headers (whitelist/url only)" })),
      wait_seconds: Type.Optional(Type.Number({ description: "Sync wait in seconds (0-60, default: 0)" })),
    }),
    async execute(toolCallId, params, signal) {
      if (params.items !== undefined) {
        if (!Array.isArray(params.items) || params.items.length === 0) {
          return toolError({ error: "items must be a non-empty array (1-20 items)" }, maxOutputChars);
        }
        if (params.items.length > 20) {
          return toolError({ error: "items supports at most 20 files per call" }, maxOutputChars);
        }
        const alreadyComplete: Array<{ index: number; filename: string; status: string; data: Record<string, unknown> }> = [];
        const submitted: Array<{ index: number; download_id: string; filename: string; data: Record<string, unknown> }> = [];
        const deduplicated: Array<{ index: number; download_id: string; filename: string; status: "deduplicated" }> = [];
        const seenDownloadIds = new Set<string>();
        const needsClassification: Array<{ index: number; label: string; detail: unknown }> = [];
        const failed: Array<{
          index: number;
          label: string;
          status?: number;
          error?: string;
          error_code?: string;
          detail?: string;
          hint?: string;
        }> = [];

        for (let i = 0; i < params.items.length; i += 1) {
          const res = await submitSingleDownloadItem(params.items[i]!, signal);
          if (res.outcome === "already_complete") {
            alreadyComplete.push({
              index: i,
              filename: res.label,
              status: res.existed ? "already_exists" : "done",
              data: res.data,
            });
          } else if (res.outcome === "submitted") {
            if (!res.download_id || !seenDownloadIds.has(res.download_id)) {
              if (res.download_id) seenDownloadIds.add(res.download_id);
              submitted.push({
                index: i,
                download_id: res.download_id,
                filename: res.label,
                data: res.data,
              });
            } else {
              deduplicated.push({
                index: i,
                download_id: res.download_id,
                filename: res.label,
                status: "deduplicated",
              });
            }
          } else if (res.outcome === "needs_classification") {
            needsClassification.push({ index: i, label: res.label, detail: res.detail });
          } else {
            const parsedErr = extractFlaskErrorInfo({
              status: res.status,
              error: res.error,
              error_code: res.error_code,
              hint: res.hint,
              data: res.data,
            });
            failed.push({
              index: i,
              label: res.label,
              ...(res.status !== undefined ? { status: res.status } : {}),
              ...parsedErr,
              ...(res.extra || {}),
            });
          }
        }

        const total = params.items.length;
        const batchExtras: Record<string, unknown> = {
          total,
          submitted: submitted.length,
          ...(deduplicated.length > 0 ? { deduplicated } : {}),
          ...(alreadyComplete.length > 0
            ? {
                already_complete: alreadyComplete.map((a) => ({
                  index: a.index,
                  filename: a.filename,
                  status: a.status,
                })),
              }
            : {}),
          ...(needsClassification.length > 0 ? { needs_classification: needsClassification } : {}),
          ...(failed.length > 0 ? { failed } : {}),
        };

        if (submitted.length === 0) {
          if (alreadyComplete.length === 0) {
            return toolError(
              {
                error:
                  needsClassification.length > 0 && failed.length === 0
                    ? "Target directory classification required for batch items"
                    : "All batch download submissions failed",
                hint:
                  needsClassification.length > 0
                    ? "Re-submit items requiring classification with dir_keys based on detail.dir_options."
                    : "Inspect failed[].error for root causes.",
                extra: {
                  ...batchExtras,
                  ...(needsClassification.length > 0 ? { status: "needs_classification" } : {}),
                },
              },
              maxOutputChars
            );
          }
          const hasErrors = failed.length > 0 || needsClassification.length > 0;
          if (hasErrors) {
            return toolError(
              {
                error: `${alreadyComplete.length}/${total} already installed; ${failed.length + needsClassification.length} need attention`,
                hint:
                  needsClassification.length > 0 && failed.length === 0
                    ? "Re-submit items requiring classification with dir_keys based on detail.dir_options."
                    : "Inspect failed[].error for root causes.",
                extra: {
                  ...batchExtras,
                  background: false,
                  status: "partial",
                  summary: `${alreadyComplete.length}/${total} already installed; ${failed.length + needsClassification.length} need attention`,
                },
              },
              maxOutputChars
            );
          }
          return toolOk(
            {
              ok: true,
              ...batchExtras,
              background: false,
              status: "done",
              summary: `All ${alreadyComplete.length} file(s) already installed`,
            },
            maxOutputChars
          );
        }

        const trackedIds = submitted.map((s) => s.download_id).filter(Boolean);
        const downloadLabels: Record<string, string> = {};
        for (const s of submitted) {
          if (s.download_id) downloadLabels[s.download_id] = s.filename;
        }
        const batchTasksSummary = submitted.map((s) => ({
          index: s.index,
          download_id: s.download_id,
          filename: s.filename,
        }));

        const unqueuedParts: string[] = [];
        if (needsClassification.length > 0) {
          unqueuedParts.push(`${needsClassification.length} need directory classification`);
        }
        if (failed.length > 0) {
          unqueuedParts.push(`${failed.length} failed to submit`);
        }
        const unqueuedHint =
          needsClassification.length > 0 && failed.length === 0
            ? "Some items were not queued and require directory classification. Handle needs_classification[] now (re-submit with dir_keys based on detail.dir_options or ask the user) before waiting for the background task notification."
            : unqueuedParts.length > 0
              ? "Some items were not queued (see needs_classification[] / failed[]). Address or report them to the user now before waiting for the background task notification."
              : undefined;

        if (taskCtx && trackedIds.length > 0) {
          const isMulti = trackedIds.length > 1;
          const intentLabel = params.intent?.trim();
          const taskLabel =
            intentLabel ||
            (isMulti ? `Batch download (${trackedIds.length} files)` : `Download ${submitted[0]!.filename}`);
          return runAndTrackAsyncJob(
            taskCtx,
            {
              callId: toolCallId,
              toolName: "download_submit",
              label: taskLabel,
              kind: "download",
              ...(isMulti ? { targetIds: trackedIds, extra: { download_labels: downloadLabels } } : { targetId: trackedIds[0] }),
              waitSeconds: params.wait_seconds ?? 0,
              signal,
            },
            maxOutputChars,
            {
              formatSummary: (tracked) =>
                unqueuedParts.length > 0
                  ? `${tracked.summary} (not queued: ${unqueuedParts.join(", ")})`
                  : tracked.summary,
              buildExtra: (tracked) => {
                const trackedObj =
                  !tracked.background && tracked.result && typeof tracked.result === "object"
                    ? (tracked.result as Record<string, unknown>)
                    : null;
                return {
                  ...batchExtras,
                  tasks: batchTasksSummary,
                  ...(unqueuedHint ? { hint: unqueuedHint } : {}),
                  ...(trackedObj ? { data: trackedObj } : {}),
                };
              },
            }
          );
        }

        return toolOk(
          {
            ok: true,
            ...batchExtras,
            tasks: batchTasksSummary,
            ...(unqueuedHint ? { hint: unqueuedHint } : {}),
          },
          maxOutputChars
        );
      }

      const single = await submitSingleDownloadItem(params, signal);
      if (single.outcome === "needs_classification") {
        return toolError(
          {
            error: "Target directory classification required",
            hint: "Backend could not infer target directory; re-submit with dir_keys based on detail.dir_options or ask the user.",
            extra: {
              status: "needs_classification",
              needs_classification: true,
              detail: single.detail,
            },
          },
          maxOutputChars
        );
      }
      if (single.outcome === "error") {
        if (single.data !== undefined && !single.error) {
          return formatFlaskError(
            { ok: false, status: single.status ?? 500, data: single.data },
            maxOutputChars
          );
        }
        return toolError(
          {
            ...(single.status !== undefined ? { status: single.status } : {}),
            ...(single.error ? { error: single.error } : {}),
            ...(single.error_code ? { error_code: single.error_code } : {}),
            ...(single.hint ? { hint: single.hint } : {}),
            ...(single.extra ? { extra: single.extra } : {}),
          },
          maxOutputChars
        );
      }
      if (single.outcome === "already_complete") {
        return toolOk(
          {
            ok: true,
            data: single.data,
            background: false,
            status: single.existed ? "already_exists" : "done",
            summary: single.existed
              ? `File already exists: ${single.label}`
              : `Download completed: ${single.label}`,
          },
          maxOutputChars
        );
      }
      if (taskCtx && single.download_id) {
        const intentLabel = params.intent?.trim();
        return runAndTrackAsyncJob(
          taskCtx,
          {
            callId: toolCallId,
            toolName: "download_submit",
            label: intentLabel || `Download ${single.label}`,
            kind: "download",
            targetId: single.download_id,
            waitSeconds: params.wait_seconds ?? 0,
            signal,
          },
          maxOutputChars,
          {
            buildExtra: (tracked) => {
              const trackedObj =
                !tracked.background && tracked.result && typeof tracked.result === "object"
                  ? (tracked.result as Record<string, unknown>)
                  : null;
              const finalData = trackedObj && trackedObj.found !== false ? trackedObj : single.data;
              return { data: finalData };
            },
          }
        );
      }
      return toolOk({ ok: true, data: single.data }, maxOutputChars);
    },
  });


  return [
    modelSearch,
    modelGetRemote,
    modelLocal,
    modelFavorites,
    downloadTasks,
    downloadSubmit,
  ];
}
