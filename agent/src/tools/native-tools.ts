import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
  FlaskClient,
  redactSecretsDeep,
  stripHtml,
  truncateHeadTail,
} from "../flask-client.js";

function jsonResult(data: unknown, maxChars = 16_000) {
  const text = truncateHeadTail(JSON.stringify(data, null, 2), maxChars);
  return {
    content: [{ type: "text" as const, text }],
    details: data,
  };
}

function encodePathSegments(relPath: string): string {
  return relPath
    .split("/")
    .filter((s) => s.length > 0)
    .map((s) => encodeURIComponent(s))
    .join("/");
}

function filterGenerateOptions(raw: Record<string, unknown>, modelType?: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(raw)) {
    // Strip verbose preview maps to save tokens
    if (key.endsWith("_previews") || key === "previews") continue;
    if (Array.isArray(val) && val.length > 150) {
      out[key] = val.slice(0, 150);
      out[`${key}_truncated_total`] = val.length;
    } else {
      out[key] = val;
    }
  }
  if (modelType) {
    const mt = modelType.toLowerCase();
    // If model_types / presets map exists, keep matching architecture entries highlighted
    if (out.presets && typeof out.presets === "object" && !Array.isArray(out.presets)) {
      const presets = out.presets as Record<string, unknown>;
      const filtered: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(presets)) {
        if (k.toLowerCase().includes(mt)) filtered[k] = v;
      }
      if (Object.keys(filtered).length > 0) {
        out.presets = filtered;
      }
    }
    out._filtered_model_type = modelType;
  }
  return out;
}

function trimCivitaiHit(item: Record<string, unknown>): Record<string, unknown> {
  const versions = Array.isArray(item.modelVersions)
    ? (item.modelVersions as Record<string, unknown>[]).slice(0, 5).map((v) => ({
        id: v.id,
        name: v.name,
        baseModel: v.baseModel,
        trainedWords: Array.isArray(v.trainedWords) ? v.trainedWords.slice(0, 10) : undefined,
        files: Array.isArray(v.files)
          ? (v.files as Record<string, unknown>[]).slice(0, 3).map((f) => ({
              id: f.id,
              name: f.name,
              sizeKB: f.sizeKB,
              primary: f.primary,
            }))
          : undefined,
      }))
    : undefined;

  const images = Array.isArray(item.images)
    ? (item.images as Record<string, unknown>[]).slice(0, 1).map((img) => img.url).filter(Boolean)
    : undefined;

  return {
    id: item.id,
    name: item.name,
    type: item.type,
    nsfw: item.nsfw,
    tags: Array.isArray(item.tags) ? item.tags.slice(0, 10) : undefined,
    stats: item.stats ?? item.metrics,
    version: item.version,
    versions,
    preview_url: images?.[0],
  };
}

export function createNativeTools(flask: FlaskClient, maxOutputChars = 16_000): ToolDefinition[] {
  // === 1. 生图与创作辅助 ===
  const getGenerateOptions = defineTool({
    name: "get_generate_options",
    label: "查询生图可用模型与参数选项",
    description:
      "获取 ComfyUI 当前可用的本地大模型、UNet、VAE、CLIP、LoRA、ControlNet、采样器与调度器列表。可按 model_type 过滤精简返回。",
    parameters: Type.Object({
      model_type: Type.Optional(Type.String({ description: "可选架构名过滤（如 sdxl/flux/zimage/wan）" })),
      refresh: Type.Optional(Type.Boolean({ description: "是否强制刷新缓存（默认 false）" })),
    }),
    async execute(_id, params, signal) {
      const resp = await flask.requestJson<Record<string, unknown>>("GET", "/api/generate/options", {
        query: params.refresh ? { refresh: "1" } : undefined,
        signal,
      });
      if (!resp.ok) {
        return jsonResult({ ok: false, status: resp.status, error: resp.data }, maxOutputChars);
      }
      const trimmed =
        resp.data && typeof resp.data === "object"
          ? filterGenerateOptions(resp.data, params.model_type)
          : resp.data;
      return jsonResult(trimmed, maxOutputChars);
    },
  });

  const getGenerateQueue = defineTool({
    name: "get_generate_queue",
    label: "查询生图队列与后台连跑状态",
    description: "查询 ComfyUI 当前执行中与排队中的生图任务队列，以及后台连续生成会话状态。",
    parameters: Type.Object({}),
    async execute(_id, _params, signal) {
      const [queueResp, bgResp] = await Promise.all([
        flask.requestJson("GET", "/api/comfyui/queue", { signal }),
        flask.requestJson("GET", "/api/generate/background", { signal }),
      ]);
      return jsonResult(
        {
          queue_ok: queueResp.ok,
          queue: queueResp.data,
          background_ok: bgResp.ok,
          background: bgResp.data,
        },
        maxOutputChars
      );
    },
  });

  const getGenerateHistory = defineTool({
    name: "get_generate_history",
    label: "查询生图历史记录",
    description: "查询 ComfyUI 最近的生图历史任务与产物图片/视频文件名列表。",
    parameters: Type.Object({
      limit: Type.Optional(Type.Number({ description: "最多返回条数（默认 5，最大 20）" })),
      prompt_id: Type.Optional(Type.String({ description: "可选，按指定 prompt_id 查询" })),
    }),
    async execute(_id, params, signal) {
      const limit = Math.min(20, Math.max(1, Number(params.limit || 5)));
      const resp = await flask.requestJson<Record<string, unknown>>("GET", "/api/comfyui/history", {
        query: { limit, prompt_id: params.prompt_id },
        signal,
      });
      if (!resp.ok) {
        return jsonResult({ ok: false, status: resp.status, error: resp.data }, maxOutputChars);
      }
      return jsonResult(resp.data, maxOutputChars);
    },
  });

  const viewGeneratedImage = defineTool({
    name: "view_generated_image",
    label: "查看生成成品图",
    description:
      "读取 ComfyUI 的输出/临时/输入图片（或视频首帧缩略图）并以图片附件回传，用于视觉审图、画质排查或反推提示词。",
    parameters: Type.Object({
      filename: Type.String({ description: "媒体文件名" }),
      subfolder: Type.Optional(Type.String({ description: "可选子目录" })),
      type: Type.Optional(
        Type.Union([Type.Literal("output"), Type.Literal("temp"), Type.Literal("input")], {
          description: "目录类型（默认 output）",
        })
      ),
      is_video: Type.Optional(Type.Boolean({ description: "若是视频文件设为 true，将抽取首帧缩略图" })),
    }),
    async execute(_id, params, signal) {
      const lower = params.filename.toLowerCase();
      const useVideoThumb =
        Boolean(params.is_video) ||
        lower.endsWith(".mp4") ||
        lower.endsWith(".webm") ||
        lower.endsWith(".mov") ||
        lower.endsWith(".gif");
      const endpoint = useVideoThumb ? "/api/comfyui/video-thumb" : "/api/comfyui/view";
      const resp = await flask.requestBinary(endpoint, {
        query: {
          filename: params.filename,
          subfolder: params.subfolder || "",
          type: params.type || "output",
        },
        maxBytes: 6 * 1024 * 1024,
        signal,
      });
      if (!resp.ok) {
        return jsonResult(
          { ok: false, status: resp.status, error: resp.error || "读取媒体失败" },
          maxOutputChars
        );
      }
      const mimeType = resp.contentType.startsWith("image/") ? resp.contentType : "image/png";
      return {
        content: [
          {
            type: "text" as const,
            text: `已加载 ${params.type || "output"}/${params.subfolder ? `${params.subfolder}/` : ""}${params.filename} (${mimeType}, ${resp.buffer.byteLength} bytes)`,
          },
          {
            type: "image" as const,
            data: resp.buffer.toString("base64"),
            mimeType,
          },
        ],
        details: {
          filename: params.filename,
          subfolder: params.subfolder || "",
          type: params.type || "output",
          mimeType,
          bytes: resp.buffer.byteLength,
        },
      };
    },
  });

  const searchPromptLibrary = defineTool({
    name: "search_prompt_library",
    label: "搜索提示词词库",
    description:
      "查询本地提示词词库：支持关键词自动补全 (autocomplete)、查看分类树 (tree)、读取子分组标签 (tags)、或批量解析标签中文含义 (resolve)。",
    parameters: Type.Object({
      action: Type.Union([
        Type.Literal("autocomplete"),
        Type.Literal("tree"),
        Type.Literal("tags"),
        Type.Literal("resolve"),
      ]),
      q: Type.Optional(Type.String({ description: "autocomplete 关键词" })),
      limit: Type.Optional(Type.Number({ description: "autocomplete 返回上限（默认 20，最大 50）" })),
      parent: Type.Optional(Type.Number({ description: "tags 模式的二级分组 ID" })),
      texts: Type.Optional(Type.Array(Type.String(), { description: "resolve 模式的标签列表（最多 50 个）" })),
    }),
    async execute(_id, params, signal) {
      if (params.action === "autocomplete") {
        const resp = await flask.requestJson("GET", "/api/prompt-library/autocomplete", {
          query: { q: params.q || "", limit: Math.min(50, Math.max(1, Number(params.limit || 20))) },
          signal,
        });
        return jsonResult(resp.data, maxOutputChars);
      }
      if (params.action === "tree") {
        const resp = await flask.requestJson("GET", "/api/prompt-library/tree", { signal });
        return jsonResult(resp.data, maxOutputChars);
      }
      if (params.action === "tags") {
        const resp = await flask.requestJson("GET", "/api/prompt-library/tags", {
          query: { parent: params.parent },
          signal,
        });
        return jsonResult(resp.data, maxOutputChars);
      }
      const resp = await flask.requestJson("POST", "/api/prompt-library/resolve", {
        body: { texts: (params.texts || []).slice(0, 50) },
        signal,
      });
      return jsonResult(resp.data, maxOutputChars);
    },
  });

  const translatePrompt = defineTool({
    name: "translate_prompt",
    label: "翻译提示词",
    description: "调用面板内置翻译服务在中英文之间翻译提示词文本。",
    parameters: Type.Object({
      text: Type.String({ description: "待翻译文本" }),
      from: Type.Optional(Type.String({ description: "源语言（默认 en）" })),
      to: Type.Optional(Type.String({ description: "目标语言（默认 zh）" })),
      provider: Type.Optional(Type.String({ description: "可选指定翻译引擎" })),
    }),
    async execute(_id, params, signal) {
      const resp = await flask.requestJson("POST", "/api/prompt-library/translate", {
        body: {
          text: params.text,
          from: params.from || "en",
          to: params.to || "zh",
          ...(params.provider ? { provider: params.provider } : {}),
        },
        signal,
      });
      return jsonResult(resp.data, maxOutputChars);
    },
  });

  const listWildcards = defineTool({
    name: "list_wildcards",
    label: "列出通配符文件",
    description: "列出 ComfyUI wildcards 目录下的所有通配符文件与分类文件夹。",
    parameters: Type.Object({}),
    async execute(_id, _params, signal) {
      const resp = await flask.requestJson("GET", "/api/generate/wildcards", { signal });
      return jsonResult(resp.data, maxOutputChars);
    },
  });

  const readWildcard = defineTool({
    name: "read_wildcard",
    label: "读取通配符内容",
    description: "读取指定通配符文件的文本内容。",
    parameters: Type.Object({
      name: Type.String({ description: "通配符相对路径（如 styles/lighting.txt 或 lighting）" }),
    }),
    async execute(_id, params, signal) {
      const resp = await flask.requestJson(
        "GET",
        `/api/generate/wildcards/${encodePathSegments(params.name)}`,
        { signal }
      );
      return jsonResult(resp.data, maxOutputChars);
    },
  });

  const writeWildcard = defineTool({
    name: "write_wildcard",
    label: "新建或更新通配符",
    description: "新建或更新指定通配符文件的文本内容（每行一个候选项）。",
    parameters: Type.Object({
      name: Type.String({ description: "通配符相对路径" }),
      content: Type.String({ description: "通配符完整文本内容" }),
    }),
    async execute(_id, params, signal) {
      const resp = await flask.requestJson(
        "PUT",
        `/api/generate/wildcards/${encodePathSegments(params.name)}`,
        { body: { content: params.content }, signal }
      );
      return jsonResult({ ok: resp.ok, status: resp.status, data: resp.data }, maxOutputChars);
    },
  });

  const deleteWildcard = defineTool({
    name: "delete_wildcard",
    label: "删除通配符",
    description: "删除指定的通配符文本文件。",
    parameters: Type.Object({
      name: Type.String({ description: "通配符相对路径" }),
    }),
    async execute(_id, params, signal) {
      const resp = await flask.requestJson(
        "DELETE",
        `/api/generate/wildcards/${encodePathSegments(params.name)}`,
        { signal }
      );
      return jsonResult({ ok: resp.ok, status: resp.status, data: resp.data }, maxOutputChars);
    },
  });

  // === 2. 模型发现与资产 ===
  const searchCivitaiModels = defineTool({
    name: "search_civitai_models",
    label: "搜索 CivitAI 模型",
    description:
      "通过 CivitAI Meilisearch 代理搜索模型（Checkpoint、LoRA 等），自动精简返回字段仅保留核心元信息。",
    parameters: Type.Object({
      q: Type.String({ description: "搜索关键词" }),
      limit: Type.Optional(Type.Number({ description: "返回条数（默认 10，最大 20）" })),
      offset: Type.Optional(Type.Number({ description: "分页偏移（默认 0）" })),
      filter: Type.Optional(
        Type.Union([Type.String(), Type.Array(Type.String())], {
          description: "Meilisearch 过滤表达式，如 type = LORA",
        })
      ),
      sort: Type.Optional(Type.Array(Type.String(), { description: "排序字段，如 ['stats.downloadCount:desc']" })),
    }),
    async execute(_id, params, signal) {
      const body: Record<string, unknown> = {
        q: params.q,
        limit: Math.min(20, Math.max(1, Number(params.limit || 10))),
        offset: Math.max(0, Number(params.offset || 0)),
      };
      if (params.filter) body.filter = params.filter;
      if (params.sort) body.sort = params.sort;

      const resp = await flask.requestJson<Record<string, unknown>>("POST", "/api/civitai/search", {
        body,
        timeoutMs: 25_000,
        signal,
      });
      if (!resp.ok) {
        return jsonResult({ ok: false, status: resp.status, error: resp.data }, maxOutputChars);
      }
      const hits = Array.isArray(resp.data?.hits)
        ? (resp.data.hits as Record<string, unknown>[]).map(trimCivitaiHit)
        : [];
      return jsonResult(
        {
          total: resp.data?.estimatedTotalHits ?? hits.length,
          hits,
        },
        maxOutputChars
      );
    },
  });

  const getCivitaiModel = defineTool({
    name: "get_civitai_model",
    label: "获取 CivitAI 模型详情",
    description:
      "获取指定 CivitAI 模型 ID 的版本列表、底模类型、触发词、文件大小以及各版本是否支持直接下载标志。",
    parameters: Type.Object({
      model_id: Type.Number({ description: "CivitAI 模型 ID" }),
    }),
    async execute(_id, params, signal) {
      const [detailResp, flagsResp] = await Promise.all([
        flask.requestJson<Record<string, unknown>>("GET", `/api/civitai/models/${params.model_id}`, {
          timeoutMs: 25_000,
          signal,
        }),
        flask
          .requestJson<Record<string, unknown>>(
            "GET",
            `/api/civitai/models/${params.model_id}/download-flags`,
            { timeoutMs: 15_000, signal }
          )
          .catch(() => ({ ok: false, status: 500, data: {} as Record<string, unknown> })),
      ]);

      if (!detailResp.ok) {
        return jsonResult({ ok: false, status: detailResp.status, error: detailResp.data }, maxOutputChars);
      }

      const d = detailResp.data || {};
      const flags = (flagsResp.ok && flagsResp.data?.flags && typeof flagsResp.data.flags === "object"
        ? flagsResp.data.flags
        : {}) as Record<string, boolean>;

      const versions = Array.isArray(d.modelVersions)
        ? (d.modelVersions as Record<string, unknown>[]).slice(0, 12).map((v) => ({
            id: v.id,
            name: v.name,
            baseModel: v.baseModel,
            trainedWords: Array.isArray(v.trainedWords) ? v.trainedWords.slice(0, 20) : [],
            description: stripHtml(v.description, 300),
            downloadable: flags[String(v.id)] ?? true,
            files: Array.isArray(v.files)
              ? (v.files as Record<string, unknown>[]).slice(0, 5).map((f) => ({
                  id: f.id,
                  name: f.name,
                  type: f.type,
                  sizeKB: f.sizeKB,
                  primary: f.primary,
                  downloadUrl: f.downloadUrl,
                }))
              : [],
          }))
        : [];

      return jsonResult(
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

  const listLocalModels = defineTool({
    name: "list_local_models",
    label: "列出本地已安装模型",
    description: "列出本地 ComfyUI 已安装的模型清单，可按分类（checkpoints/loras/vae/controlnet 等）过滤。",
    parameters: Type.Object({
      category: Type.Optional(Type.String({ description: "模型分类（默认 all）" })),
      search: Type.Optional(Type.String({ description: "可选按名称关键词过滤" })),
      limit: Type.Optional(Type.Number({ description: "最多返回条数（默认 60，最大 150）" })),
    }),
    async execute(_id, params, signal) {
      const resp = await flask.requestJson<Record<string, unknown>>("GET", "/api/local-models", {
        query: { category: params.category || "all" },
        signal,
      });
      if (!resp.ok) {
        return jsonResult({ ok: false, status: resp.status, error: resp.data }, maxOutputChars);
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
      return jsonResult(
        {
          total: models.length,
          returned: trimmed.length,
          models: trimmed,
        },
        maxOutputChars
      );
    },
  });

  const getLocalModel = defineTool({
    name: "get_local_model",
    label: "查看本地模型详情",
    description: "获取单个本地模型的完整元数据（触发词、底模、来源信息、文件大小等）。",
    parameters: Type.Object({
      local_model_id: Type.Number({ description: "本地模型 ID" }),
    }),
    async execute(_id, params, signal) {
      const resp = await flask.requestJson<Record<string, unknown>>(
        "GET",
        `/api/local-models/${params.local_model_id}`,
        { signal }
      );
      if (!resp.ok) {
        return jsonResult({ ok: false, status: resp.status, error: resp.data }, maxOutputChars);
      }
      const d = { ...(resp.data || {}) };
      if (typeof d.description === "string") {
        d.description = stripHtml(d.description, 600);
      }
      return jsonResult(d, maxOutputChars);
    },
  });

  const enrichLocalModel = defineTool({
    name: "enrich_local_model",
    label: "补全本地模型元数据",
    description: "计算本地模型哈希并联网从 CivitAI 补全元数据、触发词与预览图。",
    parameters: Type.Object({
      local_model_id: Type.Number({ description: "本地模型 ID" }),
    }),
    async execute(_id, params, signal) {
      const resp = await flask.requestJson(
        "POST",
        `/api/local-models/${params.local_model_id}/enrich`,
        { timeoutMs: 45_000, signal }
      );
      return jsonResult({ ok: resp.ok, status: resp.status, data: resp.data }, maxOutputChars);
    },
  });

  const listFavorites = defineTool({
    name: "list_favorites",
    label: "查询模型收藏夹",
    description: "列出用户已收藏的模型列表。",
    parameters: Type.Object({}),
    async execute(_id, _params, signal) {
      const resp = await flask.requestJson("GET", "/api/favorites", { signal });
      return jsonResult(resp.data, maxOutputChars);
    },
  });

  const addFavorite = defineTool({
    name: "add_favorite",
    label: "添加模型收藏",
    description: "将模型或指定版本添加到模型收藏夹。",
    parameters: Type.Object({
      model_id: Type.Number({ description: "CivitAI 模型 ID" }),
      version_id: Type.Optional(Type.Number({ description: "可选版本 ID" })),
      name: Type.Optional(Type.String({ description: "模型名称" })),
      model_type: Type.Optional(Type.String({ description: "模型类型（Checkpoint/LORA 等）" })),
      base_model: Type.Optional(Type.String({ description: "底模架构" })),
      image_url: Type.Optional(Type.String({ description: "预览图 URL" })),
      fav_key: Type.Optional(Type.String({ description: "可选收藏唯一键" })),
    }),
    async execute(_id, params, signal) {
      const resp = await flask.requestJson("POST", "/api/favorites", {
        body: params,
        signal,
      });
      return jsonResult({ ok: resp.ok, status: resp.status, data: resp.data }, maxOutputChars);
    },
  });

  const removeFavorite = defineTool({
    name: "remove_favorite",
    label: "移除模型收藏",
    description: "按 fav_key 移除单条收藏，或按 model_id 批量移除该模型的收藏。",
    parameters: Type.Object({
      fav_key: Type.Optional(Type.String({ description: "单条收藏键名" })),
      model_id: Type.Optional(Type.Number({ description: "模型 ID（批量移除该模型所有版本收藏）" })),
    }),
    async execute(_id, params, signal) {
      if (params.fav_key) {
        const resp = await flask.requestJson(
          "DELETE",
          `/api/favorites/${encodePathSegments(params.fav_key)}`,
          { signal }
        );
        return jsonResult({ ok: resp.ok, status: resp.status, data: resp.data }, maxOutputChars);
      }
      if (params.model_id !== undefined) {
        const resp = await flask.requestJson("DELETE", "/api/favorites", {
          query: { model_id: params.model_id },
          signal,
        });
        return jsonResult({ ok: resp.ok, status: resp.status, data: resp.data }, maxOutputChars);
      }
      return jsonResult({ ok: false, error: "必须提供 fav_key 或 model_id" }, maxOutputChars);
    },
  });

  // === 3. 下载管理 ===
  const checkDownloads = defineTool({
    name: "check_downloads",
    label: "检查模型是否已安装或下载中",
    description: "检查单个或批量模型文件是否已存在于本地，或正在下载队列中。",
    parameters: Type.Object({
      path: Type.Optional(Type.String({ description: "单文件相对路径" })),
      save_dir: Type.Optional(Type.String({ description: "保存目录" })),
      filename: Type.Optional(Type.String({ description: "文件名" })),
      files: Type.Optional(
        Type.Array(
          Type.Object({
            path: Type.Optional(Type.String()),
            save_dir: Type.Optional(Type.String()),
            filename: Type.Optional(Type.String()),
          }),
          { description: "批量检查文件列表" }
        )
      ),
    }),
    async execute(_id, params, signal) {
      const resp = await flask.requestJson("POST", "/api/downloads/check", {
        body: params,
        signal,
      });
      return jsonResult(resp.data, maxOutputChars);
    },
  });

  const submitDownload = defineTool({
    name: "submit_download",
    label: "提交模型或文件下载",
    description:
      "提交下载任务（支持 CivitAI 模型、通用 URL 或白名单依赖）。若后端返回 409 needs_classification，会把 pending_files 与 dir_options 返回给你，便于结合模型类型补充 dir_keys 重新提交或询问用户。",
    parameters: Type.Object({
      source: Type.Optional(
        Type.Union([Type.Literal("url"), Type.Literal("civitai"), Type.Literal("whitelist")], {
          description: "下载来源类型（默认根据字段推断）",
        })
      ),
      url: Type.Optional(Type.String({ description: "直链 URL（通用下载）" })),
      save_dir: Type.Optional(Type.String({ description: "保存子目录，如 checkpoints / loras / vae" })),
      model_type: Type.Optional(Type.String({ description: "模型类型" })),
      filename: Type.Optional(Type.String({ description: "目标文件名" })),
      model_id: Type.Optional(Type.Number({ description: "CivitAI 模型 ID" })),
      version_id: Type.Optional(Type.Number({ description: "CivitAI 版本 ID" })),
      dir_keys: Type.Optional(
        Type.Record(Type.String(), Type.String(), {
          description: "针对 409 needs_classification 指定各文件对应的目标目录键映射",
        })
      ),
      extra: Type.Optional(Type.Record(Type.String(), Type.Unknown(), { description: "其他透传字段" })),
    }),
    async execute(_id, params, signal) {
      const { extra, ...rest } = params;
      const body = { ...rest, ...(extra || {}) };
      const resp = await flask.requestJson<Record<string, unknown>>("POST", "/api/downloads", {
        body,
        timeoutMs: 30_000,
        signal,
      });
      if (resp.status === 409) {
        return jsonResult(
          {
            ok: false,
            status: 409,
            needs_classification: true,
            detail: resp.data,
          },
          maxOutputChars
        );
      }
      return jsonResult({ ok: resp.ok, status: resp.status, data: resp.data }, maxOutputChars);
    },
  });

  const getDownloads = defineTool({
    name: "get_downloads",
    label: "查看下载任务与进度",
    description: "获取当前全部下载任务的实时快照（进度、速度、状态、错误信息）。",
    parameters: Type.Object({}),
    async execute(_id, _params, signal) {
      const resp = await flask.requestJson("GET", "/api/downloads/snapshot", { signal });
      return jsonResult(resp.data, maxOutputChars);
    },
  });

  const controlDownload = defineTool({
    name: "control_download",
    label: "控制下载任务",
    description: "对下载任务执行暂停 (pause)、恢复 (resume)、取消 (cancel)、重试 (retry) 或清理已完成记录 (clear)。",
    parameters: Type.Object({
      action: Type.Union([
        Type.Literal("pause"),
        Type.Literal("resume"),
        Type.Literal("cancel"),
        Type.Literal("retry"),
        Type.Literal("clear"),
      ]),
      download_id: Type.Optional(Type.String({ description: "目标下载任务 ID（clear 时不需要）" })),
    }),
    async execute(_id, params, signal) {
      if (params.action === "clear") {
        const resp = await flask.requestJson("POST", "/api/downloads/clear", { signal });
        return jsonResult({ ok: resp.ok, status: resp.status, data: resp.data }, maxOutputChars);
      }
      if (!params.download_id) {
        return jsonResult({ ok: false, error: `操作 ${params.action} 需要提供 download_id` }, maxOutputChars);
      }
      const resp = await flask.requestJson(
        "POST",
        `/api/downloads/${encodeURIComponent(params.download_id)}/${params.action}`,
        { signal }
      );
      return jsonResult({ ok: resp.ok, status: resp.status, data: resp.data }, maxOutputChars);
    },
  });

  // === 4. 系统硬件与运维只读 ===
  const getSystemHardware = defineTool({
    name: "get_system_hardware",
    label: "查看系统硬件与磁盘存储",
    description:
      "只读查询完整硬件资源与存储占用：CPU 负载/核心、内存与 Swap 占用、每张 GPU 型号/显存已用与剩余/温度/利用率/功耗，以及各挂载点磁盘容量与工作区/各分类模型占用概览。",
    parameters: Type.Object({}),
    async execute(_id, _params, signal) {
      const [statsResp, storageResp] = await Promise.all([
        flask.requestJson("GET", "/api/system/stats", { signal }),
        flask
          .requestJson("GET", "/api/system/storage", { signal })
          .catch(() => ({ ok: false, status: 404, data: { error: "storage endpoint unavailable" } })),
      ]);
      return jsonResult(
        {
          stats_ok: statsResp.ok,
          stats: statsResp.data,
          storage_ok: storageResp.ok,
          storage: storageResp.data,
        },
        maxOutputChars
      );
    },
  });

  const getSystemOverview = defineTool({
    name: "get_system_overview",
    label: "查看系统全局总览",
    description: "只读获取系统全局状态总览、PM2 服务状态、后台活跃状态及当前版本号。",
    parameters: Type.Object({}),
    async execute(_id, _params, signal) {
      const [overviewResp, activityResp, versionResp] = await Promise.all([
        flask.requestJson("GET", "/api/overview", { signal }),
        flask.requestJson("GET", "/api/activity", { signal }),
        flask.requestJson("GET", "/api/version", { signal }),
      ]);
      return jsonResult(
        redactSecretsDeep({
          overview: overviewResp.data,
          activity: activityResp.data,
          version: versionResp.data,
        }),
        maxOutputChars
      );
    },
  });

  const getComfyuiInfo = defineTool({
    name: "get_comfyui_info",
    label: "查看 ComfyUI 状态与插件信息",
    description:
      "只读查询 ComfyUI 运行状态、启动参数、本地版本信息以及可选的已安装插件列表与重启提示状态。",
    parameters: Type.Object({
      include_plugins: Type.Optional(Type.Boolean({ description: "是否一并查询已安装插件（默认 true）" })),
    }),
    async execute(_id, params, signal) {
      const includePlugins = params.include_plugins !== false;
      const baseCalls = [
        flask.requestJson("GET", "/api/comfyui/status", { signal }),
        flask.requestJson("GET", "/api/comfyui/params", { signal }),
        flask.requestJson("GET", "/api/comfyui/versions", { query: { fetch: "false" }, signal }),
      ];
      const [statusResp, paramsResp, versionsResp] = await Promise.all(baseCalls);
      const out: Record<string, unknown> = {
        status: statusResp.data,
        params: paramsResp.data,
        versions: versionsResp.data,
      };
      if (includePlugins) {
        const [installedResp, pendingResp, queueResp] = await Promise.all([
          flask.requestJson("GET", "/api/plugins/installed", { signal }),
          flask.requestJson("GET", "/api/plugins/pending-restart", { signal }),
          flask.requestJson("GET", "/api/plugins/queue-status", { signal }),
        ]);
        out.plugins = {
          installed_ok: installedResp.ok,
          installed: installedResp.data,
          pending_restart: pendingResp.data,
          queue_status: queueResp.data,
        };
      }
      return jsonResult(out, maxOutputChars);
    },
  });

  const getOpsStatus = defineTool({
    name: "get_ops_status",
    label: "查看运维服务状态（只读脱敏）",
    description:
      "只读查看同步、隧道、Jupyter、SSH 及面板系统设置概览。所有敏感凭据（API Key、CivitAI Key、URL Token）均自动脱敏移除。",
    parameters: Type.Object({
      sections: Type.Optional(
        Type.Array(
          Type.Union([
            Type.Literal("sync"),
            Type.Literal("tunnel"),
            Type.Literal("jupyter"),
            Type.Literal("ssh"),
            Type.Literal("settings"),
          ]),
          { description: "要查看的模块列表（默认全部）" }
        )
      ),
    }),
    async execute(_id, params, signal) {
      const sections = new Set(
        params.sections && params.sections.length > 0
          ? params.sections
          : (["sync", "tunnel", "jupyter", "ssh", "settings"] as const)
      );
      const out: Record<string, unknown> = {};
      const jobs: Promise<void>[] = [];

      if (sections.has("sync")) {
        jobs.push(
          Promise.all([
            flask.requestJson("GET", "/api/sync/status", { signal }),
            flask.requestJson("GET", "/api/sync/remotes", { signal }),
            flask.requestJson("GET", "/api/sync/jobs", { query: { page: 1, limit: 5 }, signal }),
          ]).then(([s, r, j]) => {
            out.sync = { status: s.data, remotes: r.data, recent_jobs: j.data };
          })
        );
      }
      if (sections.has("tunnel")) {
        // NEVER call /api/tunnel/config (exposes api_token); always redact URL query tokens.
        jobs.push(
          Promise.all([
            flask.requestJson("GET", "/api/tunnel/status", { signal }),
            flask.requestJson("GET", "/api/tunnel/public/status", { signal }),
          ]).then(([t, p]) => {
            out.tunnel = { status: t.data, public_status: p.data };
          })
        );
      }
      if (sections.has("jupyter")) {
        jobs.push(
          flask.requestJson("GET", "/api/jupyter/status", { signal }).then((r) => {
            out.jupyter = r.data;
          })
        );
      }
      if (sections.has("ssh")) {
        jobs.push(
          Promise.all([
            flask.requestJson("GET", "/api/ssh/status", { signal }),
            flask.requestJson("GET", "/api/ssh/keys", { signal }),
          ]).then(([s, k]) => {
            out.ssh = { status: s.data, keys: k.data };
          })
        );
      }
      if (sections.has("settings")) {
        jobs.push(
          flask.requestJson("GET", "/api/settings", { signal }).then((r) => {
            out.settings = r.data;
          })
        );
      }

      await Promise.all(jobs);
      return jsonResult(redactSecretsDeep(out), maxOutputChars);
    },
  });

  const getServiceLogs = defineTool({
    name: "get_service_logs",
    label: "读取服务运行日志",
    description:
      "只读获取指定服务最近的运行日志（支持 comfy / dashboard / jupyter / tunnel / sync / ssh / agent），默认 100 行、最多 150 行并自动截断过长文本。",
    parameters: Type.Object({
      service: Type.Union([
        Type.Literal("comfy"),
        Type.Literal("dashboard"),
        Type.Literal("jupyter"),
        Type.Literal("tunnel"),
        Type.Literal("sync"),
        Type.Literal("ssh"),
        Type.Literal("agent"),
      ]),
      lines: Type.Optional(Type.Number({ description: "读取行数（默认 100，范围 10~150）" })),
    }),
    async execute(_id, params, signal) {
      const lines = Math.min(150, Math.max(10, Number(params.lines || 100)));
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
      const resp = await flask.requestJson<Record<string, unknown>>("GET", endpoint, {
        query: { lines },
        signal,
      });
      if (!resp.ok) {
        return jsonResult({ ok: false, status: resp.status, error: resp.data }, maxOutputChars);
      }
      const entries = Array.isArray(resp.data?.entries) ? resp.data.entries : [];
      const joined = entries
        .map((e) => {
          if (typeof e === "string") return e;
          if (e && typeof e === "object") {
            const obj = e as Record<string, unknown>;
            if (typeof obj.text === "string") {
              const prefix =
                typeof obj.line === "number" && Number.isFinite(obj.line) ? `[${obj.line}] ` : "";
              return `${prefix}${obj.text}`;
            }
          }
          return JSON.stringify(e);
        })
        .join("\n");
      const text = truncateHeadTail(joined, Math.min(maxOutputChars, 14_000));
      return jsonResult(
        {
          service: params.service,
          total: resp.data?.total ?? entries.length,
          returned_lines: entries.length,
          logs: text,
        },
        maxOutputChars
      );
    },
  });

  return [
    getGenerateOptions,
    getGenerateQueue,
    getGenerateHistory,
    viewGeneratedImage,
    searchPromptLibrary,
    translatePrompt,
    listWildcards,
    readWildcard,
    writeWildcard,
    deleteWildcard,
    searchCivitaiModels,
    getCivitaiModel,
    listLocalModels,
    getLocalModel,
    enrichLocalModel,
    listFavorites,
    addFavorite,
    removeFavorite,
    checkDownloads,
    submitDownload,
    getDownloads,
    controlDownload,
    getSystemHardware,
    getSystemOverview,
    getComfyuiInfo,
    getOpsStatus,
    getServiceLogs,
  ];
}
