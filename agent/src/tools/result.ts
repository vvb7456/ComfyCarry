import { truncateHeadTail, type FlaskJsonResponse } from "../flask-client.js";

export interface ToolTextResult {
  content: Array<{ type: "text"; text: string }>;
  details: unknown;
  isError?: boolean;
}

const KNOWN_ERROR_HINTS: Record<string, { message: string; hint?: string }> = {
  civitai_key_required: {
    message: "CivitAI API Key is not configured",
    hint: "Ask the user to configure their CivitAI API Key in Models -> CivitAI -> Settings.",
  },
  dl_civitai_key_required: {
    message: "CivitAI API Key is required to download CivitAI models",
    hint: "Ask the user to configure their CivitAI API Key in Models -> CivitAI -> Settings.",
  },
  search_timeout: {
    message: "CivitAI search timed out",
    hint: "Retry later or simplify the search query.",
  },
  search_unavailable: {
    message: "CivitAI search service is temporarily unavailable",
    hint: "Check network connectivity or retry later.",
  },
  civitai_api_timeout: {
    message: "CivitAI API request timed out",
    hint: "Retry later.",
  },
  civitai_api_failed: {
    message: "CivitAI API request failed",
    hint: "Verify the CivitAI API key or retry later.",
  },
  civitai_not_found: {
    message: "Model or file not found on CivitAI",
    hint: "This model ID or SHA256 is not indexed or public on CivitAI; do not retry.",
  },
  dl_no_retry_needed: {
    message: "Download task cannot be retried in its current state",
    hint: "Only failed tasks can be retried; call download_submit to re-download cancelled or completed tasks.",
  },
  dl_retry_failed: {
    message: "Failed to retry download task",
    hint: "Inspect detail for the root cause before retrying or re-submitting.",
  },
  folder_not_empty: {
    message: "Wildcard folder is not empty",
    hint: "Delete files inside the folder first, then call delete_folder.",
  },
  folder_not_found: {
    message: "Wildcard folder not found",
    hint: "Call wildcard(action='list') to verify existing folder names.",
  },
  dl_url_required: {
    message: "Missing download url",
    hint: "Provide url for direct downloads, or pass source='civitai' with model_id.",
  },
  dl_model_id_required: {
    message: "Missing CivitAI model_id",
    hint: "Use model_search to find the exact CivitAI model_id first.",
  },
  dl_filename_required: {
    message: "Missing or invalid filename",
    hint: "Filename must be non-empty and contain no '/'.",
  },
  dl_save_dir_or_model_type_required: {
    message: "Missing target directory",
    hint: "Provide model_type (e.g. checkpoints, loras, vae) or save_dir.",
  },
  path_invalid: {
    message: "Invalid or out-of-bounds target path",
    hint: "Prefer model_type over manually constructing paths.",
  },
  path_outside: {
    message: "Target path is outside the allowed workspace",
    hint: "Save files inside {workspace} or {ComfyUI}, or pass model_type.",
  },
  path_is_root: {
    message: "Target path cannot be the workspace root directory",
    hint: "Provide a file or subdirectory path inside {workspace} or {ComfyUI}.",
  },
  dl_probe_auth: {
    message: "Download requires additional authorization or payment",
    hint: "Inform the user that this file is gated and cannot be downloaded automatically.",
  },
  dl_early_access: {
    message: "Model version is in CivitAI Early Access",
    hint: "Try another public version or inform the user that it requires credits.",
  },
  dl_no_downloadable: {
    message: "Model version has no downloadable weight files",
    hint: "Check other versions of this model.",
  },
  dl_civitai_invalid: {
    message: "Invalid CivitAI model parameters",
    hint: "Verify model_id and version_id.",
  },
  dl_civitai_runtime: {
    message: "Failed to resolve CivitAI model download",
    hint: "Inspect detail for the cause (API error, unavailable file, or invalid model ID).",
  },
  dl_cannot_cancel: {
    message: "Download task cannot be cancelled in its current state",
    hint: "Only active, queued, or paused downloads can be cancelled.",
  },
  dl_cannot_pause: {
    message: "Download task cannot be paused in its current state",
    hint: "Only active or queued downloads can be paused.",
  },
  dl_cannot_resume: {
    message: "Download task cannot be resumed in its current state",
    hint: "Only paused downloads can be resumed.",
  },
  dl_task_not_found: {
    message: "Download task not found",
    hint: "Call download_tasks(action='snapshot') to get active download_id values.",
  },
  dl_submit_failed: {
    message: "Failed to submit download to aria2",
    hint: "Inspect detail and check download service health or URL reachability.",
  },
  model_not_found: {
    message: "Local model record not found",
    hint: "Call model_local(action='list') to verify local_model_id.",
  },
  not_in_comfy_dir: {
    message: "Path is outside the allowed ComfyUI directory",
    hint: "Use paths inside the ComfyUI workspace or pass model_type.",
  },
  file_not_found: {
    message: "Target file not found",
    hint: "Verify the filename exists in the expected directory.",
  },
  fav_not_found: {
    message: "Favorite entry not found",
    hint: "Call model_favorites(action='list') to verify fav_key or model_id.",
  },
  fav_model_id_required: {
    message: "Missing model_id for favorite operation",
  },
  comfyui_offline: {
    message: "ComfyUI is offline",
    hint: "Check ComfyUI status with sys_inspect(sections=['comfyui']) or restart via sys_comfy_control.",
  },
  workflow_build_failed: {
    message: "Failed to build ComfyUI workflow",
    hint: "Inspect detail for missing models, invalid parameters, or unsupported workflow options.",
  },
  submit_failed: {
    message: "Failed to submit workflow to ComfyUI",
    hint: "Inspect detail and verify ComfyUI is healthy.",
  },
  install_failed: {
    message: "Plugin installation request failed",
    hint: "Inspect detail and check sys_logs(service='comfy') for ComfyUI-Manager errors.",
  },
  uninstall_failed: {
    message: "Plugin uninstall request failed",
    hint: "Inspect detail and verify plugin_id via sys_plugins(action='list').",
  },
  update_failed: {
    message: "Plugin update request failed",
    hint: "Inspect detail and check sys_logs(service='comfy').",
  },
  action_failed: {
    message: "Plugin action request failed",
    hint: "Inspect detail and verify plugin state via sys_plugins(action='list').",
  },
  result_not_found: {
    message: "Job result is not available in ComfyUI history yet",
  },
  missing_parent: {
    message: "Missing required parent parameter",
    hint: "Pass numeric subgroup ID (from prompt_library(action='tree')) when action='tags'.",
  },
  subgroup_not_found: {
    message: "Prompt library subgroup not found",
    hint: "Call prompt_library(action='tree') to verify valid 2nd-level subgroup IDs.",
  },
  unsupported_preprocess_type: {
    message: "Unsupported ControlNet preprocessor type",
    hint: "Use one of: pose, canny, depth, lineart.",
  },
  no_image_or_input: {
    message: "Missing input image",
    hint: "Provide input_name for an existing image in ComfyUI input/.",
  },
  wildcard_not_found: {
    message: "Wildcard file not found",
    hint: "Call wildcard(action='list') to check existing names.",
  },
  invalid_wildcard_name: {
    message: "Invalid wildcard name",
    hint: "Use a relative name without traversal or illegal characters.",
  },
  no_comfyui: {
    message: "Cannot connect to ComfyUI",
    hint: "ComfyUI may be offline or restarting; inspect with sys_inspect(sections=['comfyui']) or sys_logs(service='comfy').",
  },
  unreachable: {
    message: "ComfyUI is temporarily unreachable",
    hint: "ComfyUI may be restarting or stopped; check comfy logs or retry later.",
  },
  free_failed: {
    message: "Failed to free ComfyUI VRAM",
    hint: "Verify ComfyUI is running, or restart via sys_comfy_control(action='restart').",
  },
  unknown_needs_files: {
    message: "Plugin is missing repository/source metadata (files)",
    hint: "Call sys_plugins(action='list') or sys_plugins(action='search') to get the exact plugin_id.",
  },
  url_required: {
    message: "Missing Git repository URL",
    hint: "Provide an http:// or https:// git_url for install_git.",
  },
  invalid_extra_args: {
    message: "Invalid extra CLI arguments",
    hint: "Check quoting/syntax in extra_args and avoid reserved flags.",
  },
  unsupported_args: {
    message: "ComfyUI does not support one or more startup flags",
    hint: "Remove unsupported flags via sys_comfy_control(action='set_params') and restart.",
  },
  args_check_failed: {
    message: "Failed to validate ComfyUI startup flags",
    hint: "Check ComfyUI status or inspect sys_logs(service='comfy').",
  },
  switch_not_git: {
    message: "ComfyUI directory is not a Git repository",
    hint: "Version switching requires a Git-managed ComfyUI installation.",
  },
  switch_failed: {
    message: "Failed to switch ComfyUI version",
    hint: "Verify the tag via sys_inspect(sections=['comfyui'], refresh_versions=true) and check detail.",
  },
  switch_restart: {
    message: "ComfyUI version switched, but automatic restart failed",
    hint: "Check sys_logs(service='comfy') and retry sys_comfy_control(action='restart').",
  },
  invalid_model_type: {
    message: "Unsupported model_type architecture",
    hint: "Call gen_get_options without model_type to inspect available architectures.",
  },
  invalid_param: {
    message: "Invalid parameter value",
  },
  attachment_not_found: {
    message: "Attachment file not found",
    hint: "Verify the exact attachment filename from the user message.",
  },
  invalid_file: {
    message: "Invalid or unsupported file path",
    hint: "Verify the relative path contains no traversal and matches an allowed media/file type.",
  },
  missing_param: {
    message: "Missing required parameter",
  },
  upstream_error: {
    message: "Upstream service returned an error",
    hint: "Check service status or logs and retry later.",
  },
  missing_version: {
    message: "Missing target version",
    hint: "Provide a git tag, 'latest', or 'nightly'.",
  },
  invalid_hash: {
    message: "Invalid SHA256 hash",
    hint: "Provide a valid 64-character hex SHA256 digest.",
  },
};

// Strip i18n namespaces such as "models.err.dl_url_required" -> "dl_url_required"
function stripErrorKeyNamespace(rawKey: string): string {
  const lastDot = rawKey.lastIndexOf(".");
  return lastDot >= 0 ? rawKey.slice(lastDot + 1) : rawKey;
}

export function lookupKnownErrorHint(rawKey?: string): { message: string; hint?: string } | undefined {
  if (!rawKey) return undefined;
  return KNOWN_ERROR_HINTS[stripErrorKeyNamespace(rawKey)];
}

function extractErrorKey(data: unknown): string | undefined {
  if (!data || typeof data !== "object") return undefined;
  const rec = data as Record<string, unknown>;
  const raw =
    (typeof rec.error_key === "string" && rec.error_key) ||
    (typeof rec.error === "string" && rec.error) ||
    (typeof rec.code === "string" && rec.code) ||
    "";
  return raw ? stripErrorKeyNamespace(raw) : undefined;
}

function extractRawDetail(data: unknown): string | undefined {
  if (typeof data === "string" && data.trim()) return data.trim();
  if (!data || typeof data !== "object") return undefined;
  const rec = data as Record<string, unknown>;
  for (const key of ["detail", "message", "error", "raw"]) {
    const val = rec[key];
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  const params = rec.error_params;
  if (params && typeof params === "object") {
    const pRec = params as Record<string, unknown>;
    for (const key of ["detail", "message", "error"]) {
      const val = pRec[key];
      if (typeof val === "string" && val.trim()) return val.trim();
    }
    const entries = Object.entries(pRec).filter(
      ([, v]) => v !== undefined && v !== null && String(v).trim() !== ""
    );
    if (entries.length > 0) {
      return entries.map(([k, v]) => `${k}=${String(v)}`).join(", ");
    }
  }
  return undefined;
}

function fallbackHttpHint(status: number): string | undefined {
  if (status === 404) return "Target resource not found; query the latest list to verify its ID or name.";
  if (status === 401 || status === 403) return "Insufficient permissions or credentials; check the relevant API key or auth configuration.";
  if (status === 502 || status === 503 || status === 504) {
    return "Upstream or backend service is temporarily unavailable; check service status or retry later.";
  }
  return undefined;
}

export function toolOk(data: unknown, maxChars = 16_000): ToolTextResult {
  const text = truncateHeadTail(JSON.stringify(data), maxChars);
  return {
    content: [{ type: "text" as const, text }],
    details: data,
  };
}

export function toolTextOk(text: string, details: unknown, maxChars = 16_000): ToolTextResult {
  return {
    content: [{ type: "text" as const, text: truncateHeadTail(text, maxChars) }],
    details,
  };
}

export interface ParsedToolErrorInfo {
  error: string;
  error_code?: string;
  detail?: string;
  hint?: string;
}

export function extractFlaskErrorInfo(opts: {
  status?: number;
  error?: string;
  error_code?: string;
  hint?: string;
  data?: unknown;
}): ParsedToolErrorInfo {
  const errorKey = opts.error_code || extractErrorKey(opts.data);
  const known = errorKey ? KNOWN_ERROR_HINTS[errorKey] : undefined;
  const rawDetail = extractRawDetail(opts.data);
  const message =
    opts.error ||
    known?.message ||
    rawDetail ||
    (opts.status ? `Request failed (HTTP ${opts.status})` : "Tool execution failed");
  const hint = opts.hint || known?.hint || (opts.status ? fallbackHttpHint(opts.status) : undefined);
  return {
    error: message,
    ...(errorKey ? { error_code: errorKey } : {}),
    ...(rawDetail && rawDetail !== message ? { detail: rawDetail } : {}),
    ...(hint ? { hint } : {}),
  };
}

export function toolError(
  opts: {
    status?: number;
    error?: string;
    error_code?: string;
    hint?: string;
    data?: unknown;
    extra?: Record<string, unknown>;
  },
  maxChars = 16_000
): ToolTextResult {
  const parsed = extractFlaskErrorInfo(opts);

  const payload: Record<string, unknown> = {
    ...(opts.extra || {}),
    ok: false,
    ...(opts.status !== undefined ? { status: opts.status } : {}),
    error: parsed.error,
    ...(parsed.error_code ? { error_code: parsed.error_code } : {}),
    ...(parsed.detail ? { detail: parsed.detail } : {}),
    ...(parsed.hint ? { hint: parsed.hint } : {}),
  };

  return {
    content: [{ type: "text" as const, text: truncateHeadTail(JSON.stringify(payload), maxChars) }],
    details: payload,
    isError: true,
  };
}

export function formatFlaskError(
  resp: FlaskJsonResponse<unknown>,
  maxChars = 16_000,
  extraHint?: string
): ToolTextResult {
  return toolError({ status: resp.status, data: resp.data, hint: extraHint }, maxChars);
}

export function formatCaughtError(err: unknown, maxChars = 16_000): ToolTextResult {
  const isTimeout =
    err instanceof Error &&
    (err.name === "TimeoutError" || /timed?\s*out/i.test(err.message));
  if (isTimeout) {
    return toolError(
      {
        status: 504,
        error: "Backend request timed out",
        hint: "The operation is taking longer than expected or upstream is slow; check service status or retry later.",
      },
      maxChars
    );
  }
  const msg = err instanceof Error ? err.message : String(err);
  return toolError({ error: msg }, maxChars);
}

/**
 * Determine whether a tool result represents a failed outcome (used to skip
 * automatic frontend view refreshes when a mutating call did not succeed).
 */
export function isFailedToolDetails(details: unknown): boolean {
  if (!details || typeof details !== "object") return false;
  const rec = details as Record<string, unknown>;
  return rec.ok === false;
}

/**
 * Emit frontend view refreshes for fully successful calls AND partial-success batch calls
 * where at least one mutation succeeded on disk/DB.
 */
export function shouldRefreshViewsForToolDetails(details: unknown, isError: boolean): boolean {
  if (!isError && !isFailedToolDetails(details)) return true;
  if (!details || typeof details !== "object") return false;
  const rec = details as Record<string, unknown>;
  if (rec.status === "partial") return true;
  if (typeof rec.succeeded_count === "number" && rec.succeeded_count > 0) return true;
  if (typeof rec.submitted === "number" && rec.submitted > 0) return true;
  return false;
}

export type ToolResultSummary =
  | { kind: "count"; count: number; total?: number }
  | { kind: "downloads_batch"; submitted: number; existed?: number; failed?: number; total: number }
  | { kind: "download_single"; status: "running" | "already_exists" | "done" }
  | { kind: "download_check"; installed: number; total: number }
  | { kind: "queue"; running: number; pending: number };

/**
 * Extract a compact, language-neutral UI badge summary directly from Pi's structured
 * `AgentToolResult.details` (zero LLM token cost; never mutates model-facing `content`).
 */
export function extractToolResultSummary(
  toolName: string,
  args: Record<string, unknown>,
  details: unknown,
  isError: boolean
): ToolResultSummary | undefined {
  if (isError || !details || typeof details !== "object") return undefined;
  const rec = details as Record<string, unknown>;
  if (rec.ok === false) return undefined;

  if (toolName === "model_search") {
    const hits = Array.isArray(rec.hits) ? rec.hits : Array.isArray(rec.models) ? rec.models : null;
    if (!hits) return undefined;
    const total = typeof rec.total === "number" && rec.total > hits.length ? rec.total : undefined;
    return { kind: "count", count: hits.length, ...(total !== undefined ? { total } : {}) };
  }

  if (toolName === "download_submit") {
    if (typeof rec.total === "number" && rec.total > 0) {
      const submitted = typeof rec.submitted === "number" ? rec.submitted : 0;
      const existed = Array.isArray(rec.already_complete) ? rec.already_complete.length : 0;
      const failed =
        (Array.isArray(rec.failed) ? rec.failed.length : 0) +
        (Array.isArray(rec.needs_classification) ? rec.needs_classification.length : 0);
      return {
        kind: "downloads_batch",
        submitted,
        total: rec.total,
        ...(existed > 0 ? { existed } : {}),
        ...(failed > 0 ? { failed } : {}),
      };
    }
    const st = String(rec.status || "");
    if (st === "already_exists") return { kind: "download_single", status: "already_exists" };
    if (rec.background === true || st === "running") return { kind: "download_single", status: "running" };
    if (st === "done" || st === "complete" || st === "completed") return { kind: "download_single", status: "done" };
    return undefined;
  }

  if (toolName === "download_tasks") {
    const action = typeof args.action === "string" ? args.action : "";
    if (action === "check" || Array.isArray(rec.results) || typeof rec.installed === "boolean") {
      const results = Array.isArray(rec.results) ? (rec.results as Array<Record<string, unknown>>) : null;
      if (results && results.length > 0) {
        const installed = results.filter((r) => r.installed === true || r.exists === true).length;
        return { kind: "download_check", installed, total: results.length };
      }
      if (typeof rec.installed === "boolean") {
        return { kind: "download_check", installed: rec.installed ? 1 : 0, total: 1 };
      }
    }
    if (rec.summary && typeof rec.summary === "object") {
      const s = rec.summary as Record<string, unknown>;
      const total = typeof s.total === "number" ? s.total : undefined;
      if (total !== undefined) return { kind: "count", count: total };
    }
    return undefined;
  }

  if (toolName === "model_local" && (!args.action || args.action === "list")) {
    const items = Array.isArray(rec.models) ? rec.models : Array.isArray(rec.items) ? rec.items : null;
    if (items) {
      const total = typeof rec.total === "number" && rec.total > items.length ? rec.total : undefined;
      return { kind: "count", count: items.length, ...(total !== undefined ? { total } : {}) };
    }
  }

  if (toolName === "gen_get_runs") {
    const q = rec.queue && typeof rec.queue === "object" ? (rec.queue as Record<string, unknown>) : rec;
    const running = Array.isArray(q.queue_running) ? q.queue_running.length : typeof q.running === "number" ? q.running : undefined;
    const pending = Array.isArray(q.queue_pending) ? q.queue_pending.length : typeof q.pending === "number" ? q.pending : undefined;
    if (running !== undefined || pending !== undefined) {
      return { kind: "queue", running: running ?? 0, pending: pending ?? 0 };
    }
  }

  if (toolName === "sys_plugins" && (args.action === "list" || args.action === "search")) {
    const items = Array.isArray(rec.plugins)
      ? rec.plugins
      : Array.isArray(rec.hits)
        ? rec.hits
        : Array.isArray(rec.items)
          ? rec.items
          : null;
    if (items) {
      const total = typeof rec.total === "number" && rec.total > items.length ? rec.total : undefined;
      return { kind: "count", count: items.length, ...(total !== undefined ? { total } : {}) };
    }
  }

  return undefined;
}
