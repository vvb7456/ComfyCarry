import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { FlaskClient, truncateHeadTail } from "./flask-client.js";

export type BackgroundTaskKind =
  | "shell"
  | "generation"
  | "interrogate"
  | "preprocess"
  | "download"
  | "plugin_queue"
  | "comfyui_ready";

export type BackgroundTaskStatus = "running" | "done" | "error" | "cancelled" | "lost";

export interface PluginQueueExpectation {
  action: "install" | "install_git" | "uninstall" | "disable" | "enable" | "update";
  plugin_id?: string;
  dir_name?: string;
  git_url?: string;
  before_ver?: string;
  before_enabled?: boolean;
  before_dirs?: string[];
  before_log_total?: number;
}

export interface BackgroundTaskRecord {
  id: string;
  session_id: string;
  call_id: string;
  tool_name: string;
  label: string;
  kind: BackgroundTaskKind;
  target_id?: string;
  command?: string;
  status: BackgroundTaskStatus;
  started_at: number;
  finished_at?: number;
  duration_ms?: number;
  summary: string;
  result?: unknown;
  exit_code?: number | null;
  pid?: number;
  max_duration_ms: number;
  plugin_expect?: PluginQueueExpectation;
  extra?: Record<string, unknown>;
}

export interface ShellRunResult {
  background: boolean;
  task_id?: string;
  status: BackgroundTaskStatus;
  exit_code?: number | null;
  output: string;
  duration_ms: number;
  summary: string;
}

export interface AsyncJobTrackResult {
  background: boolean;
  task_id?: string;
  status: BackgroundTaskStatus;
  summary: string;
  result?: unknown;
  duration_ms: number;
}

export type TaskFinishListener = (task: BackgroundTaskRecord) => void;
export type TaskStartListener = (task: BackgroundTaskRecord) => void;

const MAX_TAIL_CHARS = 32_000;
const POLL_INTERVAL_MS = 3_000;
const MAX_RETAINED_FINISHED = 60;

function compactCivitaiImages(images: unknown, maxCount = 2): unknown {
  if (!Array.isArray(images)) return images;
  return images.slice(0, maxCount).map((img) => {
    if (typeof img === "string") return img;
    if (img && typeof img === "object") {
      const rec = img as Record<string, unknown>;
      return {
        ...(rec.url !== undefined ? { url: rec.url } : {}),
        ...(rec.nsfw !== undefined ? { nsfw: rec.nsfw } : {}),
      };
    }
    return img;
  });
}

function compactHtmlSummary(raw: unknown, maxLen = 500): unknown {
  if (typeof raw !== "string") return raw;
  const plain = raw
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > maxLen ? `${plain.slice(0, maxLen)}…` : plain;
}

/**
 * Strip bloated CivitAI sample image arrays (full prompts/hashes/resources) and long HTML
 * descriptions from download task or local model payloads before returning to the LLM or
 * persisting in background task results.
 */
function stripUrlToken(rawUrl: string): string {
  if (!rawUrl || !rawUrl.includes("token=")) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    if (!parsed.searchParams.has("token")) return rawUrl;
    parsed.searchParams.delete("token");
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export function compactDownloadTaskPayload<T>(raw: T): T {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const copy: Record<string, unknown> = { ...(raw as Record<string, unknown>) };

  if (typeof copy.url === "string") {
    copy.url = stripUrlToken(copy.url);
  }
  if (typeof copy.description === "string") {
    copy.description = compactHtmlSummary(copy.description, 600);
  }
  if (Array.isArray(copy.images)) {
    copy.images = compactCivitaiImages(copy.images, 2);
  }
  if (copy.civitai_meta && typeof copy.civitai_meta === "object" && !Array.isArray(copy.civitai_meta)) {
    const cm = { ...(copy.civitai_meta as Record<string, unknown>) };
    if (Array.isArray(cm.images)) cm.images = compactCivitaiImages(cm.images, 2);
    if (typeof cm.description === "string") cm.description = compactHtmlSummary(cm.description, 500);
    copy.civitai_meta = cm;
  }
  if (copy.meta && typeof copy.meta === "object" && !Array.isArray(copy.meta)) {
    const metaCopy = { ...(copy.meta as Record<string, unknown>) };
    if (Array.isArray(metaCopy.images)) {
      metaCopy.images = compactCivitaiImages(metaCopy.images, 1);
    }
    if (
      metaCopy.source_data &&
      typeof metaCopy.source_data === "object" &&
      !Array.isArray(metaCopy.source_data)
    ) {
      const sd = { ...(metaCopy.source_data as Record<string, unknown>) };
      if (Array.isArray(sd.images)) {
        sd.images = compactCivitaiImages(sd.images, 1);
      }
      if (typeof sd.description === "string") {
        sd.description = compactHtmlSummary(sd.description, 400);
      }
      metaCopy.source_data = sd;
    }
    copy.meta = metaCopy;
  }
  return copy as T;
}

const MANAGER_ERROR_LINE_RE =
  /\[ComfyUI-Manager\].*(fail|error|cannot|skip|block|security)|ERROR:\s*An error occurred while|Installation failed|Failed to (disable|enable)|Cannot (update|resolve install target)|allow_flagged_nodepack_install|allow_git_url_install|KeyError:|Traceback \(most recent call last\)/i;

function normalizePluginKey(s?: string): string {
  return (s || "").trim().replace(/\/+$/, "").replace(/\.git$/i, "").toLowerCase();
}

function findInstalledPluginMatch(
  installed: Record<string, Record<string, unknown>>,
  expect: PluginQueueExpectation
): { dirName: string; entry: Record<string, unknown> } | null {
  const candidates = new Set<string>();
  if (expect.dir_name) candidates.add(normalizePluginKey(expect.dir_name));
  if (expect.plugin_id) candidates.add(normalizePluginKey(expect.plugin_id));
  if (expect.git_url) {
    const base = expect.git_url.trim().replace(/\/+$/, "").replace(/\.git$/i, "").split("/").pop();
    if (base) candidates.add(normalizePluginKey(base));
  }
  candidates.delete("");

  for (const [dirName, entry] of Object.entries(installed)) {
    if (!entry || typeof entry !== "object") continue;
    const keys = [
      normalizePluginKey(dirName),
      normalizePluginKey(typeof entry.cnr_id === "string" ? entry.cnr_id : ""),
      normalizePluginKey(typeof entry.aux_id === "string" ? entry.aux_id : ""),
    ].filter(Boolean);
    if (keys.some((k) => candidates.has(k))) {
      return { dirName, entry };
    }
  }
  return null;
}

const NON_INTERACTIVE_ENV: Record<string, string> = {
  GIT_TERMINAL_PROMPT: "0",
  PIP_NO_INPUT: "1",
  DEBIAN_FRONTEND: "noninteractive",
  CI: "1",
};

function appendRollingTail(prev: string, chunk: string): string {
  const next = prev + chunk;
  if (next.length <= MAX_TAIL_CHARS) return next;
  return next.slice(next.length - MAX_TAIL_CHARS);
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error("Aborted"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error("Aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function killProcessGroup(pid: number, sig: NodeJS.Signals = "SIGTERM"): void {
  try {
    process.kill(-pid, sig);
  } catch {
    try {
      process.kill(pid, sig);
    } catch {
      // already exited
    }
  }
}

export class TaskRuntime {
  private readonly persistPath: string;
  private readonly tasks = new Map<string, BackgroundTaskRecord>();
  private readonly shellProcs = new Map<string, { proc: ChildProcess; output: string }>();
  private readonly missingCounts = new Map<string, number>();
  private readonly pluginIncompleteCounts = new Map<string, number>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private polling = false;
  private disposed = false;

  constructor(
    private readonly flask: FlaskClient,
    dataDir: string,
    private readonly workspaceRoot: string,
    private readonly sanitizeEnv: (env: NodeJS.ProcessEnv) => NodeJS.ProcessEnv,
    private readonly onFinish: TaskFinishListener,
    private readonly onStart?: TaskStartListener
  ) {
    this.persistPath = path.join(dataDir, "tasks.json");
    this.loadAndReconcile();
  }

  private loadAndReconcile(): void {
    try {
      if (!fs.existsSync(this.persistPath)) return;
      const raw = JSON.parse(fs.readFileSync(this.persistPath, "utf8"));
      if (!Array.isArray(raw)) return;
      let changed = false;
      for (const item of raw) {
        if (!item || typeof item !== "object" || typeof item.id !== "string") continue;
        const rec = item as BackgroundTaskRecord;
        if (rec.status === "running" && rec.kind === "shell") {
          // Shell child handles do not survive daemon restarts; mark lost without firing stale wakeups.
          if (!rec.pid || !isPidAlive(rec.pid)) {
            rec.status = "lost";
            rec.finished_at = Date.now();
            rec.duration_ms = Math.max(0, rec.finished_at - rec.started_at);
            rec.summary = "Background shell task lost after agent restart";
            changed = true;
          }
        }
        this.tasks.set(rec.id, rec);
      }
      if (changed) this.persist();
      this.ensurePoller();
    } catch {
      // Ignore corrupt optional task state
    }
  }

  private persist(): void {
    try {
      fs.mkdirSync(path.dirname(this.persistPath), { recursive: true });
      const all = Array.from(this.tasks.values());
      const running = all.filter((t) => t.status === "running");
      const finished = all
        .filter((t) => t.status !== "running")
        .sort((a, b) => (b.finished_at || b.started_at) - (a.finished_at || a.started_at))
        .slice(0, MAX_RETAINED_FINISHED);
      const keep = [...running, ...finished];
      if (keep.length < all.length) {
        const keepIds = new Set(keep.map((t) => t.id));
        for (const id of this.tasks.keys()) {
          if (!keepIds.has(id)) this.tasks.delete(id);
        }
      }
      fs.writeFileSync(this.persistPath, JSON.stringify(keep, null, 2), "utf8");
    } catch {
      // non-fatal
    }
  }

  private hasActivePollableTasks(): boolean {
    for (const t of this.tasks.values()) {
      if (t.status === "running" && t.kind !== "shell") return true;
      if (t.status === "running" && t.kind === "shell" && !this.shellProcs.has(t.id)) return true;
    }
    return false;
  }

  private ensurePoller(): void {
    if (this.disposed) return;
    if (this.hasActivePollableTasks()) {
      if (!this.pollTimer) {
        this.pollTimer = setInterval(() => {
          void this.pollTick();
        }, POLL_INTERVAL_MS);
        this.pollTimer.unref?.();
      }
    } else if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private completeTask(
    task: BackgroundTaskRecord,
    status: Exclude<BackgroundTaskStatus, "running">,
    summary: string,
    result?: unknown,
    notify = true
  ): void {
    if (task.status !== "running") return;
    task.status = status;
    task.finished_at = Date.now();
    task.duration_ms = Math.max(0, task.finished_at - task.started_at);
    task.summary = summary;
    if (result !== undefined) task.result = result;
    this.shellProcs.delete(task.id);
    this.missingCounts.delete(task.id);
    this.pluginIncompleteCounts.delete(task.id);
    this.persist();
    this.ensurePoller();
    if (notify && !this.disposed) {
      try {
        this.onFinish({ ...task });
      } catch {
        // ignore listener failure
      }
    }
  }

  listTasks(sessionId?: string): BackgroundTaskRecord[] {
    const out: BackgroundTaskRecord[] = [];
    for (const t of this.tasks.values()) {
      if (sessionId && t.session_id !== sessionId) continue;
      out.push({ ...t });
    }
    out.sort((a, b) => b.started_at - a.started_at);
    return out;
  }

  listActiveTasks(sessionId?: string): BackgroundTaskRecord[] {
    return this.listTasks(sessionId).filter((t) => t.status === "running");
  }

  getTask(taskId: string): BackgroundTaskRecord | undefined {
    const t = this.tasks.get(taskId);
    return t ? { ...t } : undefined;
  }

  async getLiveTaskStatus(taskId: string, signal?: AbortSignal): Promise<Record<string, unknown> | null> {
    const task = this.tasks.get(taskId);
    if (!task) return null;
    const elapsed_s = Math.round(((task.finished_at ?? Date.now()) - task.started_at) / 100) / 10;

    if (task.status !== "running") {
      let outputTail: string | undefined;
      if (task.kind === "shell" && task.result && typeof task.result === "object") {
        const resObj = task.result as Record<string, unknown>;
        if (typeof resObj.output_tail === "string" && resObj.output_tail) {
          outputTail = resObj.output_tail;
        } else if (typeof resObj.output === "string" && resObj.output) {
          outputTail = truncateHeadTail(resObj.output, 6000);
        }
      }
      return {
        ...task,
        elapsed_s,
        ...(outputTail !== undefined ? { output_tail: outputTail } : {}),
      };
    }

    if (task.kind === "shell") {
      const procEntry = this.shellProcs.get(task.id);
      const tail = procEntry ? truncateHeadTail(procEntry.output, 6000) : "";
      return {
        ...task,
        elapsed_s,
        output_tail: tail || "(no output)",
      };
    }

    const probe = await this.probeExternalJob(task.kind, task.target_id, signal, task.plugin_expect);
    return {
      ...task,
      elapsed_s,
      live: probe.live ?? probe.result,
      summary: probe.summary || task.summary,
    };
  }

  cancelGenerationTasks(sessionId: string, opts?: { promptIds?: string[]; cancelAll?: boolean }): void {
    const idSet = opts?.promptIds?.length ? new Set(opts.promptIds) : null;
    for (const task of this.tasks.values()) {
      if (task.session_id !== sessionId || task.kind !== "generation" || task.status !== "running") {
        continue;
      }
      if (opts?.cancelAll || (idSet && task.target_id && idSet.has(task.target_id))) {
        this.completeTask(
          task,
          "cancelled",
          `Stopped tracking generation task (${task.target_id?.slice(0, 8) || task.id})`,
          undefined,
          true
        );
      }
    }
  }

  async cancelTask(
    taskId: string,
    signal?: AbortSignal
  ): Promise<{ ok: boolean; already_finished?: boolean; error?: string; task?: BackgroundTaskRecord }> {
    const task = this.tasks.get(taskId);
    if (!task) return { ok: false, error: `Background task not found: ${taskId}` };
    if (task.status !== "running") {
      return { ok: true, already_finished: true, task: { ...task } };
    }

    if (task.kind === "shell") {
      const pid = this.shellProcs.get(task.id)?.proc.pid ?? task.pid;
      if (pid) {
        killProcessGroup(pid, "SIGTERM");
        const killTimer = setTimeout(() => {
          if (isPidAlive(pid)) killProcessGroup(pid, "SIGKILL");
        }, 2000);
        killTimer.unref?.();
      }
      const tail = this.shellProcs.get(task.id)?.output || "";
      this.completeTask(
        task,
        "cancelled",
        "Background shell command terminated by user",
        { output_tail: truncateHeadTail(tail, 4000) },
        true
      );
      return { ok: true, task: { ...task } };
    }

    if (
      (task.kind === "generation" || task.kind === "interrogate" || task.kind === "preprocess") &&
      task.target_id
    ) {
      // Check whether it is running or pending to interrupt/delete appropriately
      const qResp = await this.flask.requestJson<Record<string, unknown>>("GET", "/api/comfyui/queue", { signal });
      const running = Array.isArray(qResp.data?.queue_running) ? qResp.data!.queue_running : [];
      const isRunning = running.some((item: unknown) => Array.isArray(item) && item[1] === task.target_id);
      if (isRunning) {
        await this.flask.requestJson("POST", "/api/comfyui/interrupt", { signal });
      } else {
        await this.flask.requestJson("DELETE", `/api/comfyui/queue/${encodeURIComponent(task.target_id)}`, { signal });
      }
      this.completeTask(task, "cancelled", `Cancelled ${task.kind} task ${task.target_id}`, undefined, true);
      return { ok: true, task: { ...task } };
    }

    if (task.kind === "download" && task.target_id) {
      await this.flask.requestJson("POST", `/api/downloads/${encodeURIComponent(task.target_id)}/cancel`, { signal });
      this.completeTask(task, "cancelled", `Cancelled download task ${task.target_id}`, undefined, true);
      return { ok: true, task: { ...task } };
    }

    this.completeTask(task, "cancelled", `Stopped tracking task ${task.label}`, undefined, true);
    return { ok: true, task: { ...task } };
  }

  async runShellWithAutoBackground(opts: {
    sessionId: string;
    callId: string;
    command: string;
    waitSeconds?: number;
    hardTimeoutSeconds?: number;
    signal?: AbortSignal;
    onOutputUpdate?: (tail: string) => void;
  }): Promise<ShellRunResult> {
    const startedAt = Date.now();
    const waitMs = Math.min(60, Math.max(0, Number(opts.waitSeconds ?? 15))) * 1000;
    const hardTimeoutMs = Math.min(3600, Math.max(30, Number(opts.hardTimeoutSeconds ?? 900))) * 1000;

    const env = {
      ...this.sanitizeEnv(process.env),
      ...NON_INTERACTIVE_ENV,
    };

    const proc = spawn("bash", ["-c", opts.command], {
      cwd: this.workspaceRoot,
      env,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const taskId = `task_${crypto.randomBytes(4).toString("hex")}`;
    let output = "";
    let exited = false;
    let exitCode: number | null = null;
    let spawnErr: string | null = null;
    let promoted = false;
    let registeredTask: BackgroundTaskRecord | null = null;
    let hardTimer: ReturnType<typeof setTimeout> | null = null;

    const clearHardTimer = () => {
      if (hardTimer) {
        clearTimeout(hardTimer);
        hardTimer = null;
      }
    };

    const onChunk = (chunk: Buffer) => {
      output = appendRollingTail(output, chunk.toString("utf8"));
      const entry = this.shellProcs.get(taskId);
      if (entry) entry.output = output;
      if (!promoted && opts.onOutputUpdate) {
        opts.onOutputUpdate(truncateHeadTail(output, 2000));
      }
    };

    proc.stdout?.on("data", onChunk);
    proc.stderr?.on("data", onChunk);

    let resolveExit: (() => void) | null = null;
    const exitPromise = new Promise<void>((resolve) => {
      resolveExit = resolve;
    });

    const handleFinish = (code: number | null, errMsg?: string) => {
      if (exited) return;
      exited = true;
      exitCode = code;
      if (errMsg) spawnErr = errMsg;
      clearHardTimer();
      resolveExit?.();

      if (promoted && registeredTask) {
        const finalOut = truncateHeadTail(output.trim() || errMsg || "(no output)", 6000);
        const ok = !errMsg && code === 0;
        this.completeTask(
          registeredTask,
          ok ? "done" : "error",
          ok
            ? `Shell command finished (exit 0): ${opts.command.slice(0, 80)}`
            : `Shell command failed (exit ${code ?? "err"}): ${opts.command.slice(0, 80)}`,
          { exit_code: code, output: finalOut },
          true
        );
      }
    };

    proc.on("error", (err) => handleFinish(1, err.message));
    proc.on("close", (code) => handleFinish(code));

    hardTimer = setTimeout(() => {
      if (exited) return;
      if (proc.pid) killProcessGroup(proc.pid, "SIGTERM");
      const forceKill = setTimeout(() => {
        if (proc.pid && isPidAlive(proc.pid)) killProcessGroup(proc.pid, "SIGKILL");
      }, 2000);
      forceKill.unref?.();
      handleFinish(124, `Command timed out after ${Math.round(hardTimeoutMs / 1000)}s and was terminated`);
    }, hardTimeoutMs);
    hardTimer.unref?.();

    const onAbort = () => {
      if (!promoted && !exited) {
        if (proc.pid) killProcessGroup(proc.pid, "SIGTERM");
        handleFinish(130, "Command aborted");
      }
    };
    opts.signal?.addEventListener("abort", onAbort, { once: true });

    try {
      if (waitMs > 0 && !exited) {
        await Promise.race([
          exitPromise,
          sleepAbortable(waitMs, opts.signal).catch(() => {}),
        ]);
      }
    } finally {
      opts.signal?.removeEventListener("abort", onAbort);
    }

    if (exited) {
      const durationMs = Math.max(0, Date.now() - startedAt);
      const finalOut = output.trim() || spawnErr || "(no output)";
      const ok = !spawnErr && exitCode === 0;
      return {
        background: false,
        status: ok ? "done" : "error",
        exit_code: exitCode,
        output: finalOut,
        duration_ms: durationMs,
        summary: ok ? "Command finished" : `Command exited with code ${exitCode ?? "error"}`,
      };
    }

    // Still running after sync wait window -> promote to tracked background task
    promoted = true;
    const task: BackgroundTaskRecord = {
      id: taskId,
      session_id: opts.sessionId,
      call_id: opts.callId,
      tool_name: "bash",
      label: `Shell: ${opts.command.slice(0, 48)}`,
      kind: "shell",
      command: opts.command,
      status: "running",
      started_at: startedAt,
      pid: proc.pid,
      summary: `Running in background (pid=${proc.pid ?? "?"})`,
      max_duration_ms: hardTimeoutMs,
    };
    registeredTask = task;
    this.tasks.set(taskId, task);
    this.shellProcs.set(taskId, { proc, output });
    this.persist();
    if (!this.disposed) {
      try {
        this.onStart?.({ ...task });
      } catch {
        // ignore listener failure
      }
    }

    return {
      background: true,
      task_id: taskId,
      status: "running",
      output: truncateHeadTail(output.trim() || "(no output)", 3000),
      duration_ms: Math.max(0, Date.now() - startedAt),
      summary: `Promoted to background task (${taskId}) after ${Math.round(waitMs / 1000)}s; a notification will arrive on completion.`,
    };
  }

  async trackAsyncJob(opts: {
    sessionId: string;
    callId: string;
    toolName: string;
    label: string;
    kind: Exclude<BackgroundTaskKind, "shell">;
    targetId?: string;
    waitSeconds?: number;
    maxDurationMinutes?: number;
    pluginExpect?: PluginQueueExpectation;
    extra?: Record<string, unknown>;
    signal?: AbortSignal;
  }): Promise<AsyncJobTrackResult> {
    const startedAt = Date.now();
    const waitMs = Math.min(60, Math.max(0, Number(opts.waitSeconds ?? 5))) * 1000;
    const defaultMaxMin =
      opts.kind === "comfyui_ready"
        ? 5
        : opts.kind === "interrogate" || opts.kind === "preprocess"
          ? 10
          : opts.kind === "plugin_queue"
            ? 20
            : 120;
    const maxDurationMs = Math.max(1, Number(opts.maxDurationMinutes ?? defaultMaxMin)) * 60_000;

    let lastProbe: {
      terminal: boolean;
      status: BackgroundTaskStatus;
      summary: string;
      result?: unknown;
      live?: unknown;
    } | null = null;

    if (waitMs > 0) {
      const deadline = Date.now() + waitMs;
      while (Date.now() < deadline) {
        await sleepAbortable(Math.min(1500, Math.max(200, deadline - Date.now())), opts.signal);
        lastProbe = await this.probeExternalJob(
          opts.kind,
          opts.targetId,
          opts.signal,
          opts.pluginExpect,
          opts.extra
        );
        if (lastProbe.terminal) {
          return {
            background: false,
            status: lastProbe.status,
            summary: lastProbe.summary,
            result: lastProbe.result,
            duration_ms: Math.max(0, Date.now() - startedAt),
          };
        }
      }
    }

    const taskId = `task_${crypto.randomBytes(4).toString("hex")}`;
    const task: BackgroundTaskRecord = {
      id: taskId,
      session_id: opts.sessionId,
      call_id: opts.callId,
      tool_name: opts.toolName,
      label: opts.label,
      kind: opts.kind,
      target_id: opts.targetId,
      status: "running",
      started_at: startedAt,
      summary: lastProbe?.summary || `${opts.label} running in background`,
      max_duration_ms: maxDurationMs,
      ...(opts.pluginExpect ? { plugin_expect: opts.pluginExpect } : {}),
      ...(opts.extra ? { extra: opts.extra } : {}),
    };
    this.tasks.set(taskId, task);
    this.persist();
    this.ensurePoller();
    if (!this.disposed) {
      try {
        this.onStart?.({ ...task });
      } catch {
        // ignore listener failure
      }
    }

    return {
      background: true,
      task_id: taskId,
      status: "running",
      summary: `${opts.label} promoted to background task (${taskId}); a notification will arrive on completion.`,
      result: lastProbe?.live,
      duration_ms: Math.max(0, Date.now() - startedAt),
    };
  }

  private async fetchRecentManagerErrors(beforeLogTotal?: number, signal?: AbortSignal): Promise<string[]> {
    try {
      const resp = await this.flask.requestJson<Record<string, unknown>>("GET", "/api/logs/comfy", {
        query: { lines: 100 },
        signal,
      });
      if (!resp.ok || !Array.isArray(resp.data?.entries)) return [];
      const entries = resp.data.entries as Array<{ line?: number; text?: string }>;
      const recent =
        typeof beforeLogTotal === "number" && beforeLogTotal > 0
          ? entries.filter((e) => typeof e.line === "number" && e.line > beforeLogTotal)
          : entries.slice(-30);
      const hits: string[] = [];
      const seen = new Set<number>();
      for (let i = 0; i < recent.length; i += 1) {
        const text = typeof recent[i]?.text === "string" ? recent[i].text!.trim() : "";
        if (!text || !MANAGER_ERROR_LINE_RE.test(text)) continue;
        // Include up to 2 trailing context lines so multi-line errors (e.g. "Installation failed:\n<reason>") stay intact.
        const lines = [text];
        seen.add(i);
        for (let k = 1; k <= 2 && i + k < recent.length; k += 1) {
          if (seen.has(i + k)) break;
          const nextText = typeof recent[i + k]?.text === "string" ? recent[i + k].text!.trim() : "";
          if (!nextText) break;
          if (/^\[(?:ComfyUI-Manager|START|FETCH)\]/i.test(nextText) && !MANAGER_ERROR_LINE_RE.test(nextText)) {
            break;
          }
          lines.push(nextText);
          seen.add(i + k);
        }
        const combined = lines.join(" | ");
        hits.push(combined.length > 420 ? `${combined.slice(0, 420)}…` : combined);
      }
      return hits.slice(-6);
    } catch {
      return [];
    }
  }

  private async probeExternalJob(
    kind: Exclude<BackgroundTaskKind, "shell">,
    targetId?: string,
    signal?: AbortSignal,
    pluginExpect?: PluginQueueExpectation,
    extra?: Record<string, unknown>
  ): Promise<{
    terminal: boolean;
    status: BackgroundTaskStatus;
    summary: string;
    result?: unknown;
    live?: unknown;
  }> {
    if (kind === "interrogate") {
      if (!targetId) {
        return { terminal: true, status: "error", summary: "Missing prompt_id" };
      }
      const [resResp, qResp] = await Promise.all([
        this.flask
          .requestJson<{ tags?: string; prompt_id?: string }>("GET", "/api/generate/interrogate-result", {
            query: { prompt_id: targetId },
            signal,
          })
          .catch(() => null),
        this.flask.requestJson<Record<string, unknown>>("GET", "/api/comfyui/queue", { signal }).catch(() => null),
      ]);
      if (resResp?.ok && typeof resResp.data?.tags === "string") {
        return {
          terminal: true,
          status: "done",
          summary: `Tagging completed (${targetId.slice(0, 8)})`,
          result: { prompt_id: targetId, tags: resResp.data.tags },
        };
      }
      if (resResp && resResp.status !== 404) {
        return {
          terminal: true,
          status: "error",
          summary: `Tagging failed (HTTP ${resResp.status})`,
          result: { prompt_id: targetId, status: resResp.status, data: resResp.data },
        };
      }
      const running = Array.isArray(qResp?.data?.queue_running) ? qResp!.data!.queue_running : [];
      const pending = Array.isArray(qResp?.data?.queue_pending) ? qResp!.data!.queue_pending : [];
      const inRunning = running.some((item: unknown) => Array.isArray(item) && item[1] === targetId);
      const inPending = pending.some((item: unknown) => Array.isArray(item) && item[1] === targetId);
      if (inRunning || inPending) {
        return {
          terminal: false,
          status: "running",
          summary: inRunning ? "Tagging running in ComfyUI" : "Tagging queued in ComfyUI",
          live: { state: inRunning ? "running" : "pending" },
        };
      }
      return {
        terminal: false,
        status: "running",
        summary: "Waiting for ComfyUI tagging result",
        live: { state: "missing" },
      };
    }

    if (kind === "generation" || kind === "preprocess") {
      if (!targetId) {
        return { terminal: true, status: "error", summary: "Missing prompt_id" };
      }
      const [qResp, hResp] = await Promise.all([
        this.flask.requestJson<Record<string, unknown>>("GET", "/api/comfyui/queue", { signal }).catch(() => null),
        this.flask
          .requestJson<Record<string, unknown>>("GET", "/api/comfyui/history", {
            query: { prompt_id: targetId, limit: 5 },
            signal,
          })
          .catch(() => null),
      ]);
      const histList = Array.isArray(hResp?.data?.history)
        ? (hResp!.data!.history as Array<Record<string, unknown>>)
        : [];
      const hit = histList.find((h) => h.prompt_id === targetId);
      if (hit) {
        const imgs = Array.isArray(hit.images) ? hit.images : [];
        const names = imgs
          .map((i: unknown) => (i && typeof i === "object" ? String((i as Record<string, unknown>).filename || "") : ""))
          .filter(Boolean);
        const rawStatus = typeof hit.status === "string" ? hit.status.toLowerCase() : "";
        const completedFlag = hit.completed !== false;
        const hitError = typeof hit.error === "string" && hit.error.trim() ? hit.error.trim() : undefined;
        const isPreprocess = kind === "preprocess";
        const kindLabel = isPreprocess ? "Preprocessing" : "Generation";
        const ppMeta = isPreprocess
          ? {
              ...(typeof extra?.type === "string" ? { type: extra.type } : {}),
              ...(typeof extra?.output_filename === "string" ? { output_filename: extra.output_filename } : {}),
            }
          : {};

        if (rawStatus === "interrupted" || (!completedFlag && rawStatus !== "error")) {
          return {
            terminal: true,
            status: "cancelled",
            summary: `${kindLabel} ${targetId} was interrupted`,
            result: { prompt_id: targetId, status: "interrupted", completed: false, ...ppMeta, images: imgs },
          };
        }
        if (rawStatus === "error") {
          return {
            terminal: true,
            status: "error",
            summary: hitError ? `${kindLabel} ${targetId} failed: ${hitError}` : `${kindLabel} ${targetId} failed`,
            result: {
              prompt_id: targetId,
              status: "error",
              completed: false,
              ...(hitError ? { error: hitError } : {}),
              ...ppMeta,
              images: imgs,
            },
          };
        }
        if (isPreprocess) {
          const outFile = typeof extra?.output_filename === "string" ? extra.output_filename : "";
          return {
            terminal: true,
            status: "done",
            summary: outFile ? `Preprocessing completed: ${outFile}` : `Preprocessing ${targetId} completed`,
            result: { prompt_id: targetId, status: "completed", completed: true, ...ppMeta },
          };
        }
        return {
          terminal: true,
          status: "done",
          summary: names.length > 0 ? `Generation completed: ${names.join(", ")}` : `Generation ${targetId} completed`,
          result: { prompt_id: targetId, status: "completed", completed: true, images: imgs },
        };
      }

      const running = Array.isArray(qResp?.data?.queue_running) ? qResp!.data!.queue_running : [];
      const pending = Array.isArray(qResp?.data?.queue_pending) ? qResp!.data!.queue_pending : [];
      const inRunning = running.some((item: unknown) => Array.isArray(item) && item[1] === targetId);
      const inPending = pending.some((item: unknown) => Array.isArray(item) && item[1] === targetId);
      const liveProg = qResp?.data?.live_progress;
      if (inRunning || inPending) {
        return {
          terminal: false,
          status: "running",
          summary: inRunning ? "Running in ComfyUI" : "Queued in ComfyUI",
          live: { state: inRunning ? "running" : "pending", live_progress: liveProg },
        };
      }
      return {
        terminal: false,
        status: "running",
        summary: "Waiting for ComfyUI queue/history sync",
        live: { state: "missing" },
      };
    }

    if (kind === "download") {
      if (!targetId) {
        return { terminal: true, status: "error", summary: "Missing download_id" };
      }
      const resp = await this.flask
        .requestJson<Record<string, unknown>>("GET", "/api/downloads/snapshot", { signal })
        .catch(() => null);
      const tasks = Array.isArray(resp?.data?.tasks)
        ? (resp!.data!.tasks as Array<Record<string, unknown>>)
        : [];
      const hit = tasks.find((t) => String(t.id ?? t.download_id ?? "") === targetId);
      if (!hit) {
        return {
          terminal: true,
          status: "done",
          summary: `Download ${targetId} left active queue (completed or cleared)`,
          result: { download_id: targetId, found: false },
        };
      }
      const st = String(hit.status || "");
      const compactHit = compactDownloadTaskPayload(hit);
      if (st === "completed" || st === "complete") {
        return {
          terminal: true,
          status: "done",
          summary: `Download completed: ${String(hit.filename || targetId)}`,
          result: compactHit,
        };
      }
      if (st === "error" || st === "failed" || st === "cancelled" || st === "removed") {
        const isCancelled = st === "cancelled" || st === "removed";
        const labelSt = isCancelled ? "cancelled" : "failed";
        return {
          terminal: true,
          status: isCancelled ? "cancelled" : "error",
          summary: `Download ${labelSt}: ${String(hit.error || hit.filename || targetId)}`,
          result: compactHit,
        };
      }
      return {
        terminal: false,
        status: "running",
        summary: `Downloading (${st}) ${hit.progress ?? ""}`.trim(),
        live: compactHit,
      };
    }

    if (kind === "plugin_queue") {
      const [qResp, pResp] = await Promise.all([
        this.flask.requestJson<Record<string, unknown>>("GET", "/api/plugins/queue-status", { signal }).catch(() => null),
        this.flask.requestJson<Record<string, unknown>>("GET", "/api/plugins/pending-restart", { signal }).catch(() => null),
      ]);
      const qData = qResp?.data && typeof qResp.data === "object" ? qResp.data : null;
      const processing = Boolean(qData?.is_processing) || Number(qData?.in_progress_count || 0) > 0;
      const totalCount = Number(qData?.total_count ?? 0);
      const doneCount = Number(qData?.done_count ?? 0);
      if (!processing && qResp?.ok) {
        if (totalCount > 0 && doneCount < totalCount) {
          return {
            terminal: false,
            status: "running",
            summary: `Waiting for plugin queue (${doneCount}/${totalCount})`,
            live: { state: "idle_incomplete", done_count: doneCount, total_count: totalCount, queue_status: qData },
          };
        }
        const needsRestart = Boolean(pResp?.data?.needs_restart);
        if (pluginExpect) {
          const instResp = await this.flask
            .requestJson<Record<string, Record<string, unknown>>>("GET", "/api/plugins/installed", { signal })
            .catch(() => null);
          const installedMap =
            instResp?.ok && instResp.data && typeof instResp.data === "object" ? instResp.data : null;
          if (installedMap) {
            const matched = findInstalledPluginMatch(installedMap, pluginExpect);
            const targetLabel = pluginExpect.plugin_id || pluginExpect.dir_name || pluginExpect.git_url || "target plugin";
            let verifyError: string | null = null;

            if (pluginExpect.action === "install") {
              if (!matched) {
                verifyError = `Plugin install did not take effect (${targetLabel} not found in installed list after queue finished)`;
              }
            } else if (pluginExpect.action === "install_git") {
              const beforeSet = new Set((pluginExpect.before_dirs || []).map((d) => d.toLowerCase()));
              const hasNewDir = Object.keys(installedMap).some((d) => !beforeSet.has(d.toLowerCase()));
              if (!matched && !hasNewDir) {
                verifyError = "Git plugin install did not take effect (no new plugin directory detected after queue finished)";
              }
            } else if (pluginExpect.action === "uninstall") {
              if (matched) {
                verifyError = `Plugin uninstall did not take effect (${matched.dirName} still present in installed list)`;
              }
            } else if (pluginExpect.action === "disable") {
              if (!matched || matched.entry.enabled !== false) {
                verifyError = `Plugin disable did not take effect (${targetLabel} is still enabled)`;
              }
            } else if (pluginExpect.action === "enable") {
              if (!matched || matched.entry.enabled !== true) {
                verifyError = `Plugin enable did not take effect (${targetLabel} is still disabled)`;
              }
            } else if (pluginExpect.action === "update") {
              const logErrs = await this.fetchRecentManagerErrors(pluginExpect.before_log_total, signal);
              if (logErrs.length > 0) {
                verifyError = `Plugin update failed: ${logErrs[logErrs.length - 1]}`;
                return {
                  terminal: true,
                  status: "error",
                  summary: verifyError,
                  result: {
                    queue_status: qData,
                    pending_restart: pResp?.data,
                    verified: false,
                    manager_errors: logErrs,
                  },
                };
              }
            }

            if (verifyError) {
              const logErrs = await this.fetchRecentManagerErrors(pluginExpect.before_log_total, signal);
              const detailSuffix = logErrs.length > 0 ? `; ComfyUI-Manager log: ${logErrs[logErrs.length - 1]}` : "";
              return {
                terminal: true,
                status: "error",
                summary: `${verifyError}${detailSuffix}`,
                result: {
                  queue_status: qData,
                  pending_restart: pResp?.data,
                  verified: false,
                  ...(logErrs.length > 0 ? { manager_errors: logErrs } : {}),
                },
              };
            }
          }
        }
        return {
          terminal: true,
          status: "done",
          summary: needsRestart ? "Plugin queue finished; restart ComfyUI to apply changes" : "Plugin queue finished",
          result: { queue_status: qData, pending_restart: pResp?.data, verified: Boolean(pluginExpect) },
        };
      }
      return {
        terminal: false,
        status: "running",
        summary: "Plugin queue running",
        live: qData,
      };
    }

    // comfyui_ready
    const statusResp = await this.flask
      .requestJson<Record<string, unknown>>("GET", "/api/comfyui/status", { signal })
      .catch(() => null);
    if (statusResp?.ok && statusResp.data?.online === true) {
      return {
        terminal: true,
        status: "done",
        summary: "ComfyUI restarted and is back online",
        result: statusResp.data,
      };
    }
    return {
      terminal: false,
      status: "running",
      summary: "ComfyUI is starting up",
      live: statusResp?.data,
    };
  }

  private async pollTick(): Promise<void> {
    if (this.polling || this.disposed) return;
    this.polling = true;
    try {
      const now = Date.now();
      for (const task of Array.from(this.tasks.values())) {
        if (task.status !== "running") continue;

        if (now - task.started_at > task.max_duration_ms) {
          this.completeTask(
            task,
            "error",
            `${task.label} exceeded max tracking duration (${Math.round(task.max_duration_ms / 60_000)}m)`,
            undefined,
            true
          );
          continue;
        }

        if (task.kind === "shell") {
          if (!this.shellProcs.has(task.id) && (!task.pid || !isPidAlive(task.pid))) {
            this.completeTask(task, "lost", "Background shell process exited", undefined, false);
          }
          continue;
        }

        const probe = await this.probeExternalJob(
          task.kind,
          task.target_id,
          undefined,
          task.plugin_expect,
          task.extra
        );
        if (probe.terminal) {
          this.completeTask(task, probe.status as Exclude<BackgroundTaskStatus, "running">, probe.summary, probe.result, true);
          continue;
        }

        // For ComfyUI prompt tasks, if neither in queue nor in history for 3 consecutive checks (~9s),
        // it was interrupted or ComfyUI restarted cleanly.
        if (
          (task.kind === "generation" || task.kind === "interrogate" || task.kind === "preprocess") &&
          (probe.live as Record<string, unknown> | undefined)?.state === "missing"
        ) {
          const misses = (this.missingCounts.get(task.id) ?? 0) + 1;
          this.missingCounts.set(task.id, misses);
          if (misses >= 3) {
            this.completeTask(
              task,
              "error",
              `ComfyUI ${task.kind} ${task.target_id} vanished from queue with no history output (interrupted or ComfyUI restarted)`,
              { prompt_id: task.target_id, missing: true },
              true
            );
          }
        } else {
          this.missingCounts.delete(task.id);
        }

        if (
          task.kind === "plugin_queue" &&
          (probe.live as Record<string, unknown> | undefined)?.state === "idle_incomplete"
        ) {
          const misses = (this.pluginIncompleteCounts.get(task.id) ?? 0) + 1;
          this.pluginIncompleteCounts.set(task.id, misses);
          if (misses >= 2) {
            const liveObj = probe.live as Record<string, unknown>;
            this.completeTask(
              task,
              "error",
              `Plugin queue stopped incomplete (${liveObj.done_count ?? 0}/${liveObj.total_count ?? 0})`,
              liveObj.queue_status,
              true
            );
          }
        } else {
          this.pluginIncompleteCounts.delete(task.id);
        }
      }
    } finally {
      this.polling = false;
      this.ensurePoller();
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.shellProcs.clear();
  }
}
