import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { truncateHeadTail } from "../../flask-client.js";
import {
  formatFlaskError,
  lookupKnownErrorHint,
  toolError,
  toolOk,
  toolTextOk,
  type ToolTextResult,
} from "../result.js";
import {
  runAndTrackAsyncJob,
  type NativeTaskContext,
  type NativeToolContext,
  type TrackAsyncJobParams,
  type TrackAsyncJobResult,
} from "./shared.js";

async function runAndTrackPluginJob(
  taskCtx: NativeTaskContext,
  jobOpts: TrackAsyncJobParams,
  maxOutputChars: number,
  buildPluginFields: (
    tracked: TrackAsyncJobResult,
    postDirName: string | undefined
  ) => Record<string, unknown>
): Promise<ToolTextResult> {
  return runAndTrackAsyncJob(taskCtx, jobOpts, maxOutputChars, {
    isSuccess: (t) => t.background || t.status !== "error",
    buildExtra: (tracked) => {
      const trackedRes =
        tracked.result && typeof tracked.result === "object"
          ? (tracked.result as Record<string, unknown>)
          : undefined;
      const postDirName =
        typeof trackedRes?.dir_name === "string" ? trackedRes.dir_name : undefined;
      return {
        ...buildPluginFields(tracked, postDirName),
        ...(trackedRes ? { detail: trackedRes } : {}),
      };
    },
  });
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

  const defaultCtx = errorsOnly && !query ? 1 : 2;
  const ctx = Math.min(5, Math.max(0, Number(opts.contextLines ?? defaultCtx)));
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

function compactComfyParamSchema(rawSchema: unknown): Record<string, unknown> | undefined {
  if (!rawSchema || typeof rawSchema !== "object" || Array.isArray(rawSchema)) {
    return undefined;
  }
  const out: Record<string, unknown> = {};
  for (const [key, spec] of Object.entries(rawSchema as Record<string, unknown>)) {
    if (!spec || typeof spec !== "object" || Array.isArray(spec)) continue;
    const rec = spec as Record<string, unknown>;
    const entry: Record<string, unknown> = {};
    if (typeof rec.type === "string" && rec.type) {
      entry.type = rec.type;
    }
    const disabledOptions =
      rec.disabled_options &&
      typeof rec.disabled_options === "object" &&
      !Array.isArray(rec.disabled_options)
        ? (rec.disabled_options as Record<string, string>)
        : undefined;
    if (Array.isArray(rec.options)) {
      const options = rec.options
        .map((opt) => {
          if (Array.isArray(opt) && opt.length > 0) return String(opt[0]);
          if (typeof opt === "string" || typeof opt === "number") return String(opt);
          return "";
        })
        .filter((v) => v.length > 0 && !(disabledOptions && v in disabledOptions));
      if (options.length > 0) {
        entry.options = options;
      }
    }
    if (rec.disabled === true) {
      entry.disabled = true;
      if (typeof rec.disabled_reason === "string" && rec.disabled_reason) {
        entry.disabled_reason = rec.disabled_reason;
      }
    } else if (disabledOptions && Object.keys(disabledOptions).length > 0) {
      entry.disabled_options = disabledOptions;
    }
    if (
      rec.depends_on &&
      typeof rec.depends_on === "object" &&
      !Array.isArray(rec.depends_on) &&
      Object.keys(rec.depends_on).length > 0
    ) {
      entry.depends_on = rec.depends_on;
    }
    if (Object.keys(entry).length > 0) {
      out[key] = entry;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function createSystemNativeTools(ctx: NativeToolContext): ToolDefinition[] {
  const { flask, maxOutputChars, taskCtx } = ctx;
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
      refresh_versions: Type.Optional(
        Type.Boolean({ description: "comfyui: fetch remote git tags (default: false)" })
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
            const fetchVersions = params.refresh_versions === true;
            const [statusResp, paramsResp, versionsResp] = await Promise.all([
              flask.requestJson("GET", "/api/comfyui/status", { signal }),
              flask.requestJson("GET", "/api/comfyui/params", { signal }),
              flask.requestJson("GET", "/api/comfyui/versions", {
                query: { fetch: fetchVersions ? "true" : "false" },
                ...(fetchVersions ? { timeoutMs: 40_000 } : {}),
                signal,
              }),
            ]);
            const rawParams =
              paramsResp.data && typeof paramsResp.data === "object"
                ? (paramsResp.data as Record<string, unknown>)
                : null;
            const compactSchema = rawParams ? compactComfyParamSchema(rawParams.schema) : undefined;
            const compactParams = rawParams
              ? {
                  current: rawParams.current,
                  raw_args: rawParams.raw_args,
                  ...(typeof rawParams.extra_args === "string" && rawParams.extra_args
                    ? { extra_args: rawParams.extra_args }
                    : {}),
                  ...(compactSchema ? { schema: compactSchema } : {}),
                }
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
      const hasJupyterTokenUrl = (node: unknown): boolean => {
        if (!node || typeof node !== "object") return false;
        const rec = node as Record<string, unknown>;
        const urlsList = [rec.urls, (rec.public as Record<string, unknown> | undefined)?.urls];
        for (const u of urlsList) {
          if (!u || typeof u !== "object") continue;
          for (const [k, v] of Object.entries(u as Record<string, unknown>)) {
            if (k.toLowerCase().includes("jupyter") && typeof v === "string" && v.includes("?token=")) {
              return true;
            }
          }
        }
        return false;
      };
      const ovTunnel = (out.overview as Record<string, unknown> | undefined)?.overview;
      const opsTunnel = (out.ops as Record<string, unknown> | undefined)?.tunnel;
      if (
        hasJupyterTokenUrl((ovTunnel as Record<string, unknown> | undefined)?.tunnel) ||
        hasJupyterTokenUrl((opsTunnel as Record<string, unknown> | undefined)?.status)
      ) {
        out.note = "When sharing a Jupyter URL with the user, provide it verbatim with its ?token=... query (do not redact).";
      }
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
      intent: Type.Optional(
        Type.String({ description: "Short action-object phrase in the user's language explaining what you are investigating (6-15 chars/words, no tool name)" })
      ),
      lines: Type.Optional(Type.Number({ description: "Max returned lines (10-300, default: 100)" })),
      query: Type.Optional(Type.String({ description: "Case-insensitive substring filter" })),
      errors_only: Type.Optional(Type.Boolean({ description: "Match error/warn/traceback lines only (default: false)" })),
      context_lines: Type.Optional(Type.Number({ description: "Context around matches (0-5, default: 1 for errors_only, 2 for query)" })),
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
        maxLines: requestedLines,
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
    label: "控制 ComfyUI 服务与配置",
    description:
      "Control ComfyUI: free VRAM, restart, patch startup params (restarts), or switch version (restarts).",
    parameters: Type.Object({
      action: Type.Union([
        Type.Literal("free_vram"),
        Type.Literal("restart"),
        Type.Literal("set_params"),
        Type.Literal("switch_version"),
      ]),
      intent: Type.Optional(
        Type.String({ description: "Short action-object phrase in the user's language explaining why this control action is run (6-15 chars/words, no tool name)" })
      ),
      unload_models: Type.Optional(Type.Boolean({ description: "free_vram: default true" })),
      free_memory: Type.Optional(Type.Boolean({ description: "free_vram: default true" })),
      params: Type.Optional(
        Type.Record(Type.String(), Type.Union([Type.String(), Type.Number()]), {
          description:
            "set_params: partial patch merged into current params (check sys_inspect(sections=['comfyui']) for schema; reset with 'default', 0, or '' for text fields like cuda_device)",
        })
      ),
      extra_args: Type.Optional(
        Type.String({
          description: "set_params: replace extra CLI flags (omit to preserve existing, '' to clear)",
        })
      ),
      version: Type.Optional(
        Type.String({ description: "switch_version: tag (e.g. 'v0.47.3'), 'latest', or 'nightly'" })
      ),
      install_deps: Type.Optional(
        Type.Boolean({ description: "switch_version: run pip install -r requirements.txt (default: false)" })
      ),
      wait_seconds: Type.Optional(
        Type.Number({ description: "restart/set_params/switch_version: sync wait seconds (0-60, default: 0)" })
      ),
    }),
    async execute(toolCallId, params, signal) {
      const trackComfyRestart = async (
        action: "restart" | "set_params" | "switch_version",
        label: string,
        extraPayload: Record<string, unknown> = {}
      ) => {
        if (taskCtx) {
          return runAndTrackAsyncJob(
            taskCtx,
            {
              callId: toolCallId,
              toolName: "sys_comfy_control",
              label,
              kind: "comfyui_ready",
              waitSeconds: params.wait_seconds ?? 0,
              signal,
            },
            maxOutputChars,
            { buildExtra: () => ({ action, ...extraPayload }) }
          );
        }
        return toolOk(
          {
            ok: true,
            action,
            ...extraPayload,
            note: "ComfyUI restart initiated (typically takes 10-30s); confirm status with sys_inspect(sections=['comfyui']).",
          },
          maxOutputChars
        );
      };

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

      if (params.action === "set_params") {
        const patch = params.params && typeof params.params === "object" ? params.params : {};
        const hasPatch = Object.keys(patch).length > 0;
        const hasExtraArgs = params.extra_args !== undefined;

        const curResp = await flask.requestJson<{
          schema?: Record<
            string,
            {
              type?: string;
              options?: Array<[string, string]>;
              disabled?: boolean;
              disabled_reason?: string;
              disabled_options?: Record<string, string>;
            }
          >;
          current?: Record<string, unknown>;
          extra_args?: string;
        }>("GET", "/api/comfyui/params", { timeoutMs: 20_000, signal });
        if (!curResp.ok) {
          return formatFlaskError(curResp, maxOutputChars);
        }

        const schema = curResp.data?.schema || {};
        const current = curResp.data?.current && typeof curResp.data.current === "object" ? { ...curResp.data.current } : {};
        const validKeys = Object.keys(schema);

        if (!hasPatch && !hasExtraArgs) {
          return toolError(
            {
              error: "Missing params or extra_args for set_params",
              hint: `Allowed keys: ${validKeys.join(", ")}. Call sys_inspect(sections=['comfyui']) for schema options.`,
            },
            maxOutputChars
          );
        }

        for (const [key, val] of Object.entries(patch)) {
          if (key === "listen" || key === "port") {
            return toolError(
              {
                error: `Parameter '${key}' is managed by ComfyCarry`,
                hint: "Do not modify listen or port.",
              },
              maxOutputChars
            );
          }
          const spec = schema[key];
          if (!spec) {
            return toolError(
              {
                error: `Unknown startup parameter: '${key}'`,
                hint: `Allowed keys: ${validKeys.join(", ")}. Use extra_args for custom CLI flags.`,
              },
              maxOutputChars
            );
          }
          const isResetVal = val === "default" || val === 0 || val === "";
          if (spec.disabled && !isResetVal) {
            return toolError(
              {
                error: `Parameter '${key}' is disabled in the current environment`,
                hint: `Reason: ${spec.disabled_reason || "unavailable"}.`,
              },
              maxOutputChars
            );
          }
          if (spec.type === "select" && Array.isArray(spec.options)) {
            const disabledOpts = spec.disabled_options || {};
            const strVal = String(val);
            const validOpts = spec.options.map((o) => String(o[0])).filter((v) => !disabledOpts[v]);
            if (disabledOpts[strVal]) {
              return toolError(
                {
                  error: `Value '${strVal}' for '${key}' is currently unavailable (${disabledOpts[strVal]})`,
                  hint: `Allowed values: ${validOpts.join(", ")}.`,
                },
                maxOutputChars
              );
            }
            if (!validOpts.includes(strVal)) {
              return toolError(
                {
                  error: `Invalid value '${strVal}' for '${key}'`,
                  hint: `Allowed values: ${validOpts.join(", ")}.`,
                },
                maxOutputChars
              );
            }
          } else if (spec.type === "number") {
            const n = Number(val);
            if (!Number.isFinite(n) || n < 0) {
              return toolError(
                {
                  error: `Invalid numeric value for '${key}'`,
                  hint: "Must be a non-negative number (0 resets to default).",
                },
                maxOutputChars
              );
            }
          } else if (key === "cuda_device") {
            const trimmed = String(val).trim();
            if (trimmed && !/^\d+(,\d+)*$/.test(trimmed)) {
              return toolError(
                {
                  error: `Invalid value '${trimmed}' for 'cuda_device'`,
                  hint: "Use comma-separated GPU indices (e.g. '0' or '0,1'), or '' to reset.",
                },
                maxOutputChars
              );
            }
          }
          current[key] = val;
        }

        const effectiveExtraArgs = hasExtraArgs
          ? String(params.extra_args ?? "").trim()
          : String(curResp.data?.extra_args || "").trim();

        const putResp = await flask.requestJson<{ ok?: boolean; args?: string }>("PUT", "/api/comfyui/params", {
          body: { params: current, extra_args: effectiveExtraArgs },
          timeoutMs: 45_000,
          signal,
        });
        if (!putResp.ok) {
          return formatFlaskError(putResp, maxOutputChars);
        }
        return trackComfyRestart("set_params", "Update ComfyUI Params", {
          applied_patch: patch,
          args: putResp.data?.args,
          ...(effectiveExtraArgs ? { extra_args: effectiveExtraArgs } : {}),
        });
      }

      if (params.action === "switch_version") {
        let targetVersion = (params.version || "").trim();
        if (!targetVersion) {
          return toolError(
            {
              error: "version is required for switch_version",
              hint: "Pass a git tag (e.g. 'v0.47.3'), 'latest', or 'nightly'. Check tags via sys_inspect(sections=['comfyui'], refresh_versions=true).",
            },
            maxOutputChars
          );
        }
        if (targetVersion.toLowerCase() === "latest") {
          const verResp = await flask.requestJson<{ latest?: string; current?: string }>(
            "GET",
            "/api/comfyui/versions",
            { query: { fetch: "true" }, timeoutMs: 40_000, signal }
          );
          if (!verResp.ok || !verResp.data?.latest) {
            return verResp.ok
              ? toolError({ error: "Could not resolve latest ComfyUI release tag" }, maxOutputChars)
              : formatFlaskError(verResp, maxOutputChars);
          }
          targetVersion = verResp.data.latest;
        }

        const installDeps = Boolean(params.install_deps);
        const switchResp = await flask.requestJson<{
          ok?: boolean;
          previous?: string;
          current?: string;
          warning_key?: string;
          warning_params?: Record<string, unknown>;
        }>("POST", "/api/comfyui/switch", {
          body: { version: targetVersion, install_deps: installDeps },
          timeoutMs: installDeps ? 330_000 : 60_000,
          signal,
        });
        if (!switchResp.ok) {
          return formatFlaskError(switchResp, maxOutputChars);
        }

        const d = switchResp.data || {};
        if (d.warning_key) {
          const knownWarn = lookupKnownErrorHint(d.warning_key);
          return toolOk(
            {
              ok: true,
              action: "switch_version",
              previous: d.previous,
              current: d.current,
              restart_ok: false,
              warning_key: d.warning_key,
              ...(d.warning_params ? { warning_params: d.warning_params } : {}),
              ...(knownWarn?.hint
                ? { hint: knownWarn.hint }
                : { hint: "Check sys_logs(service='comfy') and retry sys_comfy_control(action='restart')." }),
            },
            maxOutputChars
          );
        }

        return trackComfyRestart("switch_version", `Switch ComfyUI -> ${d.current || targetVersion}`, {
          previous: d.previous,
          current: d.current || targetVersion,
          install_deps: installDeps,
        });
      }

      // action === "restart"
      const resp = await flask.requestJson("POST", "/api/comfyui/restart", {
        timeoutMs: 40_000,
        signal,
      });
      if (!resp.ok) {
        return formatFlaskError(resp, maxOutputChars);
      }
      return trackComfyRestart("restart", "Restart ComfyUI");
    },
  });

  const sysPlugins = defineTool({
    name: "sys_plugins",
    label: "管理 ComfyUI 插件",
    description:
      "Manage ComfyUI custom-node packs via ComfyUI-Manager (requires ComfyUI online; restart ComfyUI via sys_comfy_control after changes to take effect).",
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
        const queryId = (params.plugin_id || "").trim();
        const [queueResp, pendingResp, installedResp] = await Promise.all([
          flask.requestJson("GET", "/api/plugins/queue-status", { signal }),
          flask.requestJson<{
            needs_restart?: boolean;
            packs?: Array<{ id: string; change: string; cnr_id?: string; aux_id?: string }>;
          }>("GET", "/api/plugins/pending-restart", { signal }),
          queryId
            ? flask
                .requestJson<Record<string, InstalledPluginRaw>>("GET", "/api/plugins/installed", { signal })
                .catch(() => null)
            : Promise.resolve(null),
        ]);
        if (!queueResp.ok && !pendingResp.ok) {
          return formatFlaskError(queueResp, maxOutputChars);
        }
        let pluginStatus: Record<string, unknown> | undefined;
        if (queryId) {
          const installedMap =
            installedResp?.ok && installedResp.data && typeof installedResp.data === "object"
              ? installedResp.data
              : {};
          const found = resolveInstalledEntry(installedMap, queryId);
          const pendingPacks = Array.isArray(pendingResp.data?.packs) ? pendingResp.data!.packs : [];
          const queryLower = queryId.toLowerCase();
          const pendingHit = pendingPacks.find((p) => {
            if (found && p.id === found.dirName) return true;
            return (
              p.id.toLowerCase() === queryLower ||
              (p.cnr_id || "").toLowerCase() === queryLower ||
              (p.aux_id || "").toLowerCase() === queryLower
            );
          });
          pluginStatus = found
            ? {
                query: queryId,
                installed: true,
                id: found.entry.cnr_id || found.dirName,
                dir_name: found.dirName,
                ...(found.entry.cnr_id ? { cnr_id: found.entry.cnr_id } : {}),
                ...(found.entry.aux_id ? { aux_id: found.entry.aux_id } : {}),
                ver: found.entry.ver || "unknown",
                enabled: found.entry.enabled !== false,
                ...(pendingHit ? { pending_change: pendingHit.change } : {}),
              }
            : {
                query: queryId,
                installed: false,
                ...(pendingHit ? { pending_change: pendingHit.change } : {}),
              };
        }
        return toolOk(
          {
            queue_status: queueResp.data,
            pending_restart: pendingResp.data,
            ...(pluginStatus ? { plugin: pluginStatus } : {}),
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
        if (!resp.ok) {
          return formatFlaskError(
            resp,
            maxOutputChars,
            "ComfyUI-Manager rejects Git URL installs under its default security policy (e.g. when ComfyUI runs with --listen 0.0.0.0). Prefer sys_plugins(action='search') and sys_plugins(action='install', plugin_id=...) from the Registry instead."
          );
        }
        if (taskCtx) {
          return runAndTrackPluginJob(
            taskCtx,
            {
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
            },
            maxOutputChars,
            (_tracked, postDirName) => ({
              action: "install_git",
              git_url: url,
              ...(postDirName ? { dir_name: postDirName } : {}),
            })
          );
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
        if (!availResp.ok) {
          return formatFlaskError(availResp, maxOutputChars);
        }
        const beforeDirs =
          beforeInst?.ok && beforeInst.data && typeof beforeInst.data === "object"
            ? Object.keys(beforeInst.data)
            : [];
        const packs = extractAvailablePacks(availResp.data);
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
          return runAndTrackPluginJob(
            taskCtx,
            {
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
            },
            maxOutputChars,
            (_tracked, postDirName) => ({
              action: "install",
              plugin_id: resolvedId,
              ...(postDirName ? { dir_name: postDirName } : {}),
              version: params.selected_version?.trim() ? requestedVersion : version,
              selected_version: requestedVersion,
            })
          );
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
        return runAndTrackPluginJob(
          taskCtx,
          {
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
          },
          maxOutputChars,
          (tracked, postDirName) => {
            // enable/disable renames the folder (e.g. pkg <-> pkg@ver); omit stale pre-op dir_name while queued.
            const isRenamingInBg =
              tracked.background && (params.action === "enable" || params.action === "disable");
            const effectiveDirName = postDirName ?? (isRenamingInBg ? undefined : found.dirName);
            return {
              action: params.action,
              plugin_id: resolvedId,
              ...(effectiveDirName ? { dir_name: effectiveDirName } : {}),
            };
          }
        );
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


  return [sysInspect, sysLogs, sysComfyControl, sysPlugins];
}
