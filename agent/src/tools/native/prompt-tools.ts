import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { extractFlaskErrorInfo, formatFlaskError, toolError, toolOk } from "../result.js";
import { encodePathSegments, type NativeToolContext } from "./shared.js";

function normalizeWildcardName(raw: string): string {
  return raw
    .trim()
    .replace(/^\/+|\/+$/g, "")
    .replace(/\.txt$/i, "");
}

export function createPromptNativeTools(ctx: NativeToolContext): ToolDefinition[] {
  const { flask, maxOutputChars } = ctx;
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
        const q = (params.q || "").trim();
        if (!q) {
          return toolError(
            {
              status: 400,
              error_code: "missing_query",
              error: "q is required for autocomplete",
              hint: "Provide a search keyword in q (e.g. q='1girl').",
            },
            maxOutputChars
          );
        }
        const resp = await flask.requestJson("GET", "/api/prompt-library/autocomplete", {
          query: { q, limit: Math.min(50, Math.max(1, Number(params.limit || 20))) },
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
        if (params.parent === undefined || !Number.isFinite(Number(params.parent))) {
          return toolError(
            {
              status: 400,
              error_code: "missing_parent",
              error: "parent is required for tags",
              hint: "Pass a 2nd-level subgroup ID from prompt_library(action='tree').",
            },
            maxOutputChars
          );
        }
        const resp = await flask.requestJson("GET", "/api/prompt-library/tags", {
          query: { parent: params.parent },
          signal,
        });
        return resp.ok ? wrapEmptyWithInitHint(resp.data) : formatFlaskError(resp, maxOutputChars);
      }
      const requestedTexts = (params.texts || [])
        .map((t) => (typeof t === "string" ? t.trim() : ""))
        .filter(Boolean)
        .slice(0, 50);
      if (requestedTexts.length === 0) {
        return toolError(
          {
            status: 400,
            error_code: "missing_texts",
            error: "texts is required for resolve",
            hint: "Provide one or more non-empty tag strings in texts.",
          },
          maxOutputChars
        );
      }
      const resp = await flask.requestJson("POST", "/api/prompt-library/resolve", {
        body: { texts: requestedTexts },
        signal,
      });
      if (!resp.ok) return formatFlaskError(resp, maxOutputChars);
      const rawObj =
        resp.data && typeof resp.data === "object" && !Array.isArray(resp.data)
          ? (resp.data as Record<string, unknown>)
          : {};
      const resolvedMap =
        rawObj.data && typeof rawObj.data === "object" && !Array.isArray(rawObj.data)
          ? (rawObj.data as Record<string, unknown>)
          : {};
      const seen = new Set<string>();
      const unresolved: string[] = [];
      for (const text of requestedTexts) {
        if (seen.has(text)) continue;
        seen.add(text);
        if (!(text in resolvedMap)) {
          unresolved.push(text);
        }
      }
      return wrapEmptyWithInitHint({
        ...rawObj,
        ...(unresolved.length > 0 ? { unresolved } : {}),
      });
    },
  });

  const wildcard = defineTool({
    name: "wildcard",
    label: "管理通配符",
    description:
      "Manage ComfyUI wildcards (list, read, save, rename, create_folder, delete_folder, delete). save overwrites <name>.txt; delete and delete_folder support batch names[]; delete_folder requires an empty folder; use __name__ in prompts.",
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
      names: Type.Optional(Type.Array(Type.String(), { description: "Batch wildcard or folder paths for delete or delete_folder (1-50)" })),
      content: Type.Optional(Type.String({ description: "Full text for save (one entry per line)" })),
      new_name: Type.Optional(Type.String({ description: "New path for rename" })),
    }),
    async execute(_id, params, signal) {
      if (params.action === "list") {
        const resp = await flask.requestJson("GET", "/api/generate/wildcards", { signal });
        return resp.ok ? toolOk(resp.data, maxOutputChars) : formatFlaskError(resp, maxOutputChars);
      }
      if (params.action === "delete" || params.action === "delete_folder") {
        const rawNames: string[] = [];
        if (typeof params.name === "string" && params.name.trim()) rawNames.push(params.name);
        if (Array.isArray(params.names)) rawNames.push(...params.names);
        const cleaned = Array.from(new Set(rawNames.map(normalizeWildcardName).filter(Boolean)));
        if (cleaned.length === 0) {
          return toolError({ error: `name or names is required for ${params.action}` }, maxOutputChars);
        }
        if (cleaned.length > 50) {
          return toolError({ error: "names supports at most 50 entries per call" }, maxOutputChars);
        }
        const endpointBase =
          params.action === "delete_folder" ? "/api/generate/wildcard-folders" : "/api/generate/wildcards";
        if (cleaned.length === 1 && !Array.isArray(params.names)) {
          const singleName = cleaned[0]!;
          const resp = await flask.requestJson(
            "DELETE",
            `${endpointBase}/${encodePathSegments(singleName)}`,
            { signal }
          );
          return resp.ok
            ? toolOk({ ok: true, action: params.action, name: singleName, data: resp.data }, maxOutputChars)
            : formatFlaskError(resp, maxOutputChars);
        }
        const succeeded: Array<Record<string, unknown>> = [];
        const failed: Array<Record<string, unknown>> = [];
        for (const targetName of cleaned) {
          const resp = await flask.requestJson(
            "DELETE",
            `${endpointBase}/${encodePathSegments(targetName)}`,
            { signal }
          );
          if (resp.ok) {
            succeeded.push({ name: targetName, data: resp.data });
          } else {
            const info = extractFlaskErrorInfo({ status: resp.status, data: resp.data });
            failed.push({ name: targetName, status: resp.status, ...info });
          }
        }
        const batchPayload: Record<string, unknown> = {
          action: params.action,
          total: cleaned.length,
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
                  ? `${params.action} partially failed: ${succeeded.length}/${cleaned.length} succeeded, ${failed.length} failed`
                  : `All ${cleaned.length} ${params.action} operations failed`,
              extra: { ...batchPayload, status: succeeded.length > 0 ? "partial" : "error" },
            },
            maxOutputChars
          );
        }
        return toolOk({ ok: true, ...batchPayload }, maxOutputChars);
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


  return [promptLibrary, wildcard];
}
