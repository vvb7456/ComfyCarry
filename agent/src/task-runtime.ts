import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs, { constants as fsConstants } from "node:fs";
import { access as fsAccess } from "node:fs/promises";
import { constants as osConstants } from "node:os";
import path from "node:path";
import { getShellConfig, type TruncationResult } from "@earendil-works/pi-coding-agent";
import { FlaskClient, truncateHeadTail } from "./flask-client.js";
import { writeFileAtomicSync } from "./fs-utils.js";
import {
  appendShellStatus,
  BASH_UPDATE_THROTTLE_MS,
  formatShellOutput,
  killProcessTree,
  OutputAccumulator,
  outputFileDetails,
  resolveTimeoutMs,
  waitForChildProcess,
} from "./shell-exec.js";

import {
  compactDownloadTaskPayload,
  extractComfyOutputImagePaths,
  findInstalledPluginMatch,
  formatBytesSpeed,
  formatCancelRespError,
  getTaskTempLogPath,
  isPidAlive,
  MANAGER_ERROR_LINE_RE,
  NON_INTERACTIVE_ENV,
  removeTempLogFile,
  sleepAbortable,
} from "./task-helpers.js";

export { compactDownloadTaskPayload, extractComfyOutputImagePaths };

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
  target_ids?: string[];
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
  signal?: NodeJS.Signals | null;
  output: string;
  error_reason?: string;
  truncation?: TruncationResult;
  full_output_path?: string;
  full_output_error?: string;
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

const POLL_INTERVAL_MS = 3_000;
const MAX_RETAINED_FINISHED = 60;


export class TaskRuntime {
  private readonly persistPath: string;
  private readonly tasks = new Map<string, BackgroundTaskRecord>();
  private readonly shellProcs = new Map<string, { proc: ChildProcess; accumulator: OutputAccumulator }>();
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
      const all = Array.from(this.tasks.values());
      const running = all.filter((t) => t.status === "running");
      const finished = all
        .filter((t) => t.status !== "running")
        .sort((a, b) => (b.finished_at || b.started_at) - (a.finished_at || a.started_at))
        .slice(0, MAX_RETAINED_FINISHED);
      const keep = [...running, ...finished];
      if (keep.length < all.length) {
        const keepIds = new Set(keep.map((t) => t.id));
        for (const [id, task] of Array.from(this.tasks.entries())) {
          if (!keepIds.has(id)) {
            this.tasks.delete(id);
            removeTempLogFile(getTaskTempLogPath(task));
          }
        }
      }
      writeFileAtomicSync(this.persistPath, JSON.stringify(keep, null, 2));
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
      const snap = procEntry
        ? procEntry.accumulator.snapshot({ persistIfTruncated: true, maxBytes: 6000 })
        : null;
      const formatted = procEntry && snap ? formatShellOutput(procEntry.accumulator, snap) : null;
      return {
        ...task,
        elapsed_s,
        output_tail: formatted?.text || "(no output)",
        ...(formatted?.fullOutputPath ? { full_output_path: formatted.fullOutputPath } : {}),
      };
    }

    const probe = await this.probeExternalJob(
      task.kind,
      task.target_id,
      signal,
      task.plugin_expect,
      task.extra,
      task.target_ids
    );
    return {
      ...task,
      elapsed_s,
      live: probe.live ?? probe.result,
      summary: probe.summary || task.summary,
    };
  }

  cancelSessionTasks(sessionId: string): void {
    for (const task of Array.from(this.tasks.values())) {
      if (task.session_id !== sessionId) continue;
      if (task.status === "running") {
        if (task.kind === "shell") {
          const procEntry = this.shellProcs.get(task.id);
          const pid = procEntry?.proc.pid ?? task.pid;
          if (pid) {
            killProcessTree(pid);
          }
          if (procEntry) {
            const tempPath = procEntry.accumulator.getTempFilePath();
            procEntry.accumulator.disableTempFile();
            procEntry.accumulator.finish();
            void procEntry.accumulator.closeTempFile().finally(() => {
              removeTempLogFile(tempPath);
            });
            removeTempLogFile(tempPath);
          }
        }
        removeTempLogFile(getTaskTempLogPath(task));
        this.completeTask(
          task,
          "cancelled",
          "Cancelled because session was disposed",
          undefined,
          false
        );
      } else {
        removeTempLogFile(getTaskTempLogPath(task));
      }
    }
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
  ): Promise<{
    ok: boolean;
    status?: number;
    already_finished?: boolean;
    error?: string;
    task?: BackgroundTaskRecord;
  }> {
    const task = this.tasks.get(taskId);
    if (!task) return { ok: false, status: 404, error: `Background task not found: ${taskId}` };
    if (task.status !== "running") {
      return { ok: true, status: 200, already_finished: true, task: { ...task } };
    }

    if (task.kind === "shell") {
      const procEntry = this.shellProcs.get(task.id);
      const pid = procEntry?.proc.pid ?? task.pid;
      if (pid) {
        killProcessTree(pid);
      }
      const snap = procEntry ? procEntry.accumulator.snapshot({ maxBytes: 4000 }) : null;
      const formatted = procEntry && snap ? formatShellOutput(procEntry.accumulator, snap) : null;
      if (procEntry) {
        procEntry.accumulator.finish();
        void procEntry.accumulator.closeTempFile().catch(() => {});
      }
      this.completeTask(
        task,
        "cancelled",
        "Background shell command terminated by user",
        {
          output_tail: formatted?.text || "(no output)",
          ...(formatted?.fullOutputPath ? { full_output_path: formatted.fullOutputPath } : {}),
        },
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
      if (!qResp.ok && qResp.status !== 404) {
        return {
          ok: false,
          status: 502,
          error: `Failed to inspect ComfyUI queue before cancelling ${task.kind} task ${task.target_id}: ${formatCancelRespError(qResp)}`,
          task: { ...task },
        };
      }
      const running = Array.isArray(qResp.data?.queue_running) ? qResp.data!.queue_running : [];
      const isRunning = running.some((item: unknown) => Array.isArray(item) && item[1] === task.target_id);
      const cancelResp = isRunning
        ? await this.flask.requestJson("POST", "/api/comfyui/interrupt", { signal })
        : await this.flask.requestJson("DELETE", `/api/comfyui/queue/${encodeURIComponent(task.target_id)}`, { signal });
      if (!cancelResp.ok && cancelResp.status !== 404) {
        return {
          ok: false,
          status: 502,
          error: `Failed to cancel ${task.kind} task ${task.target_id}: ${formatCancelRespError(cancelResp)}`,
          task: { ...task },
        };
      }
      this.completeTask(task, "cancelled", `Cancelled ${task.kind} task ${task.target_id}`, undefined, true);
      return { ok: true, task: { ...task } };
    }

    if (task.kind === "download") {
      const ids =
        Array.isArray(task.target_ids) && task.target_ids.length > 0
          ? task.target_ids
          : task.target_id
            ? [task.target_id]
            : [];
      if (ids.length > 0) {
        const failedIds: string[] = [];
        let lastError = "";
        let lastConflictError = "";
        let notFoundCount = 0;
        for (const dlId of ids) {
          const cancelResp = await this.flask.requestJson(
            "POST",
            `/api/downloads/${encodeURIComponent(dlId)}/cancel`,
            { signal }
          );
          if (cancelResp.ok) {
            continue;
          }
          if (cancelResp.status === 404) {
            notFoundCount += 1;
            continue;
          }
          if (cancelResp.status === 409) {
            lastConflictError = formatCancelRespError(cancelResp);
            continue;
          }
          failedIds.push(dlId);
          lastError = formatCancelRespError(cancelResp);
        }
        if (failedIds.length > 0) {
          return {
            ok: false,
            status: 502,
            error: `Failed to cancel download task ${failedIds.join(", ")}: ${lastError}`,
            task: { ...task },
          };
        }
        // 所有目标在后端均已彻底不存在时，停止追踪并记为已取消。
        if (notFoundCount === ids.length) {
          const summary =
            ids.length > 1
              ? `Cancelled batch download (${ids.length} files)`
              : `Cancelled download task ${ids[0]}`;
          this.completeTask(task, "cancelled", summary, undefined, true);
          return { ok: true, task: { ...task } };
        }
        // Command + Reconcile：下发取消指令后不臆断终态，直接向确定性状态源对账。
        const probe = await this.probeExternalJob(
          "download",
          task.target_id,
          signal,
          task.plugin_expect,
          task.extra,
          task.target_ids
        );
        if (probe.terminal) {
          this.completeTask(
            task,
            probe.status as Exclude<BackgroundTaskStatus, "running">,
            probe.summary,
            probe.result,
            true
          );
          return { ok: true, task: { ...task } };
        }
        const liveState = (probe.live as Record<string, unknown> | undefined)?.state;
        if (liveState === "unreachable") {
          return {
            ok: false,
            status: 502,
            error: `Unable to verify download cancellation status for ${ids.join(", ")}`,
            task: { ...task },
          };
        }
        return {
          ok: false,
          status: 409,
          error: lastConflictError || "Download is finalizing and cannot be cancelled",
          task: { ...task },
        };
      }
    }

    this.completeTask(task, "cancelled", `Stopped tracking task ${task.label}`, undefined, true);
    return { ok: true, task: { ...task } };
  }

  async runShellWithAutoBackground(opts: {
    sessionId: string;
    callId: string;
    command: string;
    label?: string;
    waitSeconds?: number;
    hardTimeoutSeconds?: number;
    maxOutputBytes?: number;
    signal?: AbortSignal;
    onOutputUpdate?: (update: {
      text: string;
      truncation?: TruncationResult;
      fullOutputPath?: string;
      fullOutputError?: string;
    }) => void;
  }): Promise<ShellRunResult> {
    const startedAt = Date.now();
    const perfStart = performance.now();

    const effectiveTimeoutSec = opts.hardTimeoutSeconds ?? 900;
    let hardTimeoutMs: number;
    try {
      hardTimeoutMs = resolveTimeoutMs(effectiveTimeoutSec) ?? 900_000;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        background: false,
        status: "error",
        exit_code: null,
        output: "",
        error_reason: msg,
        duration_ms: 0,
        summary: msg,
      };
    }

    if (opts.waitSeconds !== undefined && (!Number.isFinite(opts.waitSeconds) || opts.waitSeconds < 0)) {
      const msg = "Invalid wait_seconds: must be a non-negative finite number of seconds";
      return {
        background: false,
        status: "error",
        exit_code: null,
        output: "",
        error_reason: msg,
        duration_ms: 0,
        summary: msg,
      };
    }
    const waitMs = Math.min(60, opts.waitSeconds ?? 15) * 1000;

    if (opts.signal?.aborted) {
      return {
        background: false,
        status: "error",
        exit_code: 130,
        output: "",
        error_reason: "Command aborted",
        duration_ms: 0,
        summary: "Command aborted",
      };
    }

    let shellConfig: { shell: string; args: string[]; commandTransport?: "argv" | "stdin" };
    try {
      shellConfig = getShellConfig();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        background: false,
        status: "error",
        exit_code: null,
        output: "",
        error_reason: msg,
        duration_ms: 0,
        summary: msg,
      };
    }

    try {
      await fsAccess(this.workspaceRoot, fsConstants.F_OK);
    } catch {
      const msg = `Working directory does not exist: ${this.workspaceRoot}\nCannot execute bash commands.`;
      return {
        background: false,
        status: "error",
        exit_code: null,
        output: "",
        error_reason: msg,
        duration_ms: 0,
        summary: msg,
      };
    }

    const env = {
      ...this.sanitizeEnv(process.env),
      ...NON_INTERACTIVE_ENV,
    };

    const commandFromStdin = shellConfig.commandTransport === "stdin";
    const proc = spawn(
      shellConfig.shell,
      commandFromStdin ? shellConfig.args : [...shellConfig.args, opts.command],
      {
        cwd: this.workspaceRoot,
        env,
        detached: process.platform !== "win32",
        stdio: [commandFromStdin ? "pipe" : "ignore", "pipe", "pipe"],
        windowsHide: true,
      }
    );
    if (commandFromStdin) {
      proc.stdin?.on("error", () => {});
      proc.stdin?.end(opts.command);
    }

    const taskId = `task_${crypto.randomBytes(4).toString("hex")}`;
    const accumulator = new OutputAccumulator({
      maxBytes: opts.maxOutputBytes ?? 15_000,
      tempFilePrefix: "pi-bash",
    });

    let acceptingOutput = true;
    let promoted = false;
    let registeredTask: BackgroundTaskRecord | null = null;
    let shellExitedAfterMs: number | undefined;
    let timedOut = false;
    let aborted = false;
    let exitedBeforeDeadlineAfterMs: number | undefined;
    let hardTimer: ReturnType<typeof setTimeout> | null = null;
    let updateTimer: ReturnType<typeof setTimeout> | undefined;
    let updateDirty = false;
    let lastUpdateAt = 0;

    proc.once("exit", () => {
      shellExitedAfterMs = performance.now() - perfStart;
    });

    const clearHardTimer = () => {
      if (hardTimer) {
        clearTimeout(hardTimer);
        hardTimer = null;
      }
    };

    const clearUpdateTimer = () => {
      if (updateTimer) {
        clearTimeout(updateTimer);
        updateTimer = undefined;
      }
    };

    const emitOutputUpdate = () => {
      if (!opts.onOutputUpdate || promoted || !updateDirty) return;
      updateDirty = false;
      lastUpdateAt = Date.now();
      const snapshot = accumulator.snapshot({ persistIfTruncated: true });
      opts.onOutputUpdate({
        text: snapshot.content || "",
        truncation: snapshot.truncation.truncated ? snapshot.truncation : undefined,
        ...outputFileDetails(snapshot),
      });
    };

    const scheduleOutputUpdate = () => {
      if (!opts.onOutputUpdate || promoted) return;
      updateDirty = true;
      const delay = BASH_UPDATE_THROTTLE_MS - (Date.now() - lastUpdateAt);
      if (delay <= 0) {
        clearUpdateTimer();
        emitOutputUpdate();
        return;
      }
      updateTimer ??= setTimeout(() => {
        updateTimer = undefined;
        emitOutputUpdate();
      }, delay);
    };

    const onChunk = (chunk: Buffer) => {
      if (!acceptingOutput) return;
      accumulator.append(chunk);
      scheduleOutputUpdate();
    };

    proc.stdout?.on("data", onChunk);
    proc.stderr?.on("data", onChunk);

    hardTimer = setTimeout(() => {
      timedOut = true;
      exitedBeforeDeadlineAfterMs = shellExitedAfterMs;
      if (proc.pid) killProcessTree(proc.pid);
    }, hardTimeoutMs);
    hardTimer.unref?.();

    const onAbort = () => {
      if (!promoted) {
        aborted = true;
        if (proc.pid) killProcessTree(proc.pid);
      }
    };
    if (opts.signal) {
      if (opts.signal.aborted) onAbort();
      else opts.signal.addEventListener("abort", onAbort, { once: true });
    }

    let completed = false;
    let finalResult: ShellRunResult | null = null;

    const completionPromise = (async () => {
      let rawExitCode: number | null = null;
      let spawnErr: string | null = null;
      try {
        rawExitCode = await waitForChildProcess(proc);
      } catch (err) {
        spawnErr = err instanceof Error ? err.message : String(err);
      } finally {
        clearHardTimer();
        clearUpdateTimer();
      }

      acceptingOutput = false;
      accumulator.finish();
      emitOutputUpdate();
      // Trigger persistence for the background summary cap before closing the temp file so
      // 6KB..15KB background outputs never open an unclosed WriteStream after closeTempFile().
      const activeTask = this.tasks.get(taskId);
      if (promoted && activeTask && activeTask.status === "running" && !this.disposed) {
        accumulator.snapshot({ persistIfTruncated: true, maxBytes: 6000 });
      }
      await accumulator.closeTempFile();
      const snapshot = accumulator.snapshot();

      const signalCode = proc.signalCode;
      const resolvedExitCode =
        spawnErr !== null
          ? null
          : (rawExitCode ?? (signalCode ? 128 + (osConstants.signals[signalCode] ?? 0) : 1));

      let errorReason: string | undefined;
      if (spawnErr !== null) {
        errorReason = spawnErr;
      } else if (aborted) {
        errorReason = "Command aborted";
      } else if (timedOut) {
        errorReason = `Command timed out after ${effectiveTimeoutSec} seconds`;
        if (exitedBeforeDeadlineAfterMs !== undefined) {
          const afterSecs = Math.round(exitedBeforeDeadlineAfterMs / 100) / 10;
          errorReason += `. The shell exited with code ${resolvedExitCode ?? 1} after ${afterSecs} seconds, but background processes it started kept writing output until the timeout.`;
        }
      }

      const emptyFallback = errorReason ? "" : "(no output)";
      const formatted = formatShellOutput(accumulator, snapshot, emptyFallback);
      const ok = !errorReason && resolvedExitCode === 0;
      const durationMs = Math.max(0, Date.now() - startedAt);

      finalResult = {
        background: false,
        status: ok ? "done" : "error",
        exit_code: aborted ? 130 : timedOut ? 124 : resolvedExitCode,
        ...(signalCode ? { signal: signalCode } : {}),
        output: formatted.text,
        ...(errorReason ? { error_reason: errorReason } : {}),
        ...(formatted.truncation ? { truncation: formatted.truncation } : {}),
        ...(formatted.fullOutputPath ? { full_output_path: formatted.fullOutputPath } : {}),
        ...(formatted.fullOutputError ? { full_output_error: formatted.fullOutputError } : {}),
        duration_ms: durationMs,
        summary: ok
          ? "Command finished"
          : (errorReason ?? `Command exited with code ${resolvedExitCode ?? "error"}`),
      };
      completed = true;

      if (promoted && registeredTask) {
        const bgSnap = accumulator.snapshot({ maxBytes: 6000 });
        const bgFormatted = formatShellOutput(accumulator, bgSnap, errorReason ? "" : "(no output)");
        const bgOutput = errorReason
          ? appendShellStatus(bgFormatted.text, errorReason)
          : bgFormatted.text;
        this.completeTask(
          registeredTask,
          ok ? "done" : "error",
          ok
            ? `Shell command finished (exit 0): ${opts.command.slice(0, 80)}`
            : `Shell command failed (exit ${finalResult.exit_code ?? "err"}): ${opts.command.slice(0, 80)}`,
          {
            exit_code: finalResult.exit_code,
            output: bgOutput,
            ...(bgFormatted.fullOutputPath ? { full_output_path: bgFormatted.fullOutputPath } : {}),
            ...(signalCode ? { signal: signalCode } : {}),
          },
          true
        );
      }
    })();

    try {
      if (waitMs > 0 && !completed) {
        await Promise.race([
          completionPromise,
          sleepAbortable(waitMs, opts.signal).catch(() => {}),
        ]);
      }
      if (aborted || opts.signal?.aborted) {
        await completionPromise;
      }
    } finally {
      opts.signal?.removeEventListener("abort", onAbort);
    }

    if (completed && finalResult) {
      return finalResult;
    }

    // Still running after sync wait window -> promote to tracked background task
    promoted = true;
    clearUpdateTimer();
    const task: BackgroundTaskRecord = {
      id: taskId,
      session_id: opts.sessionId,
      call_id: opts.callId,
      tool_name: "bash",
      label: opts.label || `Shell: ${opts.command.slice(0, 48)}`,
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
    this.shellProcs.set(taskId, { proc, accumulator });
    this.persist();
    if (!this.disposed) {
      try {
        this.onStart?.({ ...task });
      } catch {
        // ignore listener failure
      }
    }

    const promoSnap = accumulator.snapshot({ persistIfTruncated: true, maxBytes: 3000 });
    const promoFormatted = formatShellOutput(accumulator, promoSnap);
    const promoLabel = opts.label?.trim();
    return {
      background: true,
      task_id: taskId,
      status: "running",
      output: promoFormatted.text,
      ...(promoFormatted.fullOutputPath ? { full_output_path: promoFormatted.fullOutputPath } : {}),
      duration_ms: Math.max(0, Date.now() - startedAt),
      summary: promoLabel
        ? `${promoLabel} promoted to background task (${taskId}) after ${Math.round(waitMs / 1000)}s; a notification will arrive on completion.`
        : `Promoted to background task (${taskId}) after ${Math.round(waitMs / 1000)}s; a notification will arrive on completion.`,
    };
  }

  async trackAsyncJob(opts: {
    sessionId: string;
    callId: string;
    toolName: string;
    label: string;
    kind: Exclude<BackgroundTaskKind, "shell">;
    targetId?: string;
    targetIds?: string[];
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
          opts.extra,
          opts.targetIds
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
      ...(opts.targetId !== undefined ? { target_id: opts.targetId } : {}),
      ...(opts.targetIds && opts.targetIds.length > 0 ? { target_ids: [...opts.targetIds] } : {}),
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
    extra?: Record<string, unknown>,
    targetIds?: string[]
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
        const names = extractComfyOutputImagePaths(imgs);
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
      const batchIds = Array.isArray(targetIds) && targetIds.length > 0 ? targetIds : null;
      if (!batchIds && !targetId) {
        return { terminal: true, status: "error", summary: "Missing download_id" };
      }
      const queryIds = batchIds ?? [targetId!];
      const resp = await this.flask
        .requestJson<Record<string, unknown>>("GET", "/api/downloads", {
          query: { ids: queryIds.join(",") },
          signal,
        })
        .catch(() => null);
      if (!resp || !resp.ok || !Array.isArray(resp.data?.tasks)) {
        return {
          terminal: false,
          status: "running",
          summary: "Waiting for download status sync",
          live: { state: "unreachable" },
        };
      }
      const tasks = resp.data!.tasks as Array<Record<string, unknown>>;

      if (batchIds) {
        const taskById = new Map<string, Record<string, unknown>>();
        for (const t of tasks) {
          const id = String(t.id ?? t.download_id ?? "");
          if (id) taskById.set(id, t);
        }
        const labelMap =
          extra?.download_labels && typeof extra.download_labels === "object"
            ? (extra.download_labels as Record<string, unknown>)
            : {};

        let doneCount = 0;
        let failedCount = 0;
        let missingCount = 0;
        let cancelledCount = 0;
        let activeCount = 0;
        let pendingCount = 0;
        let totalBytes = 0;
        let completedBytes = 0;
        let allHaveBytes = true;
        let progressSum = 0;
        let totalSpeedBytes = 0;

        const liveItems: Array<Record<string, unknown>> = [];
        const finalItems: Array<Record<string, unknown>> = [];

        for (const dlId of batchIds) {
          const hit = taskById.get(dlId);
          const fallbackName =
            typeof labelMap[dlId] === "string" && String(labelMap[dlId]).trim()
              ? String(labelMap[dlId]).trim()
              : dlId;

          if (!hit) {
            missingCount += 1;
            allHaveBytes = false;
            const errText = "Download task not found";
            liveItems.push({ download_id: dlId, filename: fallbackName, status: "missing", progress: 0, error: errText });
            finalItems.push({ download_id: dlId, filename: fallbackName, status: "missing", error: errText });
            continue;
          }

          const rawStatus = String(hit.status || "").toLowerCase();
          const filename = String(hit.filename || fallbackName);
          const itemTotal = typeof hit.total_bytes === "number" && hit.total_bytes > 0 ? hit.total_bytes : 0;
          const itemCompleted =
            typeof hit.completed_bytes === "number" && hit.completed_bytes >= 0 ? hit.completed_bytes : 0;
          const rawProgress =
            typeof hit.progress === "number" && Number.isFinite(hit.progress) ? hit.progress : 0;
          const rawSpeed =
            typeof hit.speed === "number" && Number.isFinite(hit.speed) && hit.speed > 0 ? hit.speed : 0;
          const itemErr = typeof hit.error === "string" && hit.error.trim() ? hit.error.trim() : undefined;

          if (itemTotal > 0) {
            totalBytes += itemTotal;
            completedBytes +=
              rawStatus === "complete" || rawStatus === "completed" ? itemTotal : Math.min(itemCompleted, itemTotal);
          } else {
            allHaveBytes = false;
          }

          if (rawStatus === "complete" || rawStatus === "completed") {
            doneCount += 1;
            progressSum += 100;
            const hitMeta = hit.meta && typeof hit.meta === "object" ? (hit.meta as Record<string, unknown>) : undefined;
            const localModelId = hitMeta?.local_model_id;
            liveItems.push({ download_id: dlId, filename, status: "complete", progress: 100 });
            finalItems.push({
              download_id: dlId,
              filename,
              ...(typeof hit.save_dir === "string" && hit.save_dir ? { save_dir: hit.save_dir } : {}),
              ...(localModelId !== undefined ? { local_model_id: localModelId } : {}),
              status: "complete",
            });
          } else if (rawStatus === "failed" || rawStatus === "error") {
            failedCount += 1;
            progressSum += Math.min(100, Math.max(0, rawProgress));
            liveItems.push({
              download_id: dlId,
              filename,
              status: "failed",
              progress: Math.round(rawProgress),
              ...(itemErr ? { error: itemErr } : {}),
            });
            finalItems.push({
              download_id: dlId,
              filename,
              status: "failed",
              ...(itemErr ? { error: itemErr } : {}),
            });
          } else if (rawStatus === "cancelled" || rawStatus === "removed") {
            cancelledCount += 1;
            progressSum += Math.min(100, Math.max(0, rawProgress));
            liveItems.push({ download_id: dlId, filename, status: "cancelled", progress: Math.round(rawProgress) });
            finalItems.push({ download_id: dlId, filename, status: "cancelled" });
          } else {
            if (rawStatus === "active") {
              activeCount += 1;
              totalSpeedBytes += rawSpeed;
            } else {
              pendingCount += 1;
            }
            const pct = Math.min(100, Math.max(0, rawProgress));
            progressSum += pct;
            const speedText = formatBytesSpeed(rawSpeed);
            liveItems.push({
              download_id: dlId,
              filename,
              status: rawStatus || "queued",
              progress: Math.round(pct),
              ...(speedText ? { speed: speedText, speed_bytes: rawSpeed } : {}),
              ...(itemTotal > 0 ? { total_bytes: itemTotal, completed_bytes: itemCompleted } : {}),
            });
          }
        }

        const total = batchIds.length;
        const finishedCount = doneCount + failedCount + missingCount + cancelledCount;
        const overallProgress =
          allHaveBytes && totalBytes > 0
            ? Math.min(100, Math.round((completedBytes / totalBytes) * 100))
            : Math.min(100, Math.round(progressSum / total));
        const speedText = formatBytesSpeed(totalSpeedBytes);

        if (activeCount > 0 || pendingCount > 0) {
          const summaryParts = [`Downloading ${finishedCount}/${total}`, `${overallProgress}%`];
          if (speedText) summaryParts.push(speedText);
          return {
            terminal: false,
            status: "running",
            summary: summaryParts.join(" · "),
            live: {
              batch: true,
              total,
              done_count: doneCount,
              finished_count: finishedCount,
              active_count: activeCount,
              failed_count: failedCount + missingCount,
              cancelled_count: cancelledCount,
              progress: overallProgress,
              ...(speedText ? { speed: speedText, speed_bytes: totalSpeedBytes } : {}),
              ...(totalBytes > 0 ? { total_bytes: totalBytes, completed_bytes: completedBytes } : {}),
              items: liveItems,
            },
          };
        }

        const finalResult = {
          batch: true,
          total,
          completed: doneCount,
          failed: failedCount,
          ...(missingCount > 0 ? { missing: missingCount } : {}),
          cancelled: cancelledCount,
          items: finalItems,
        };
        if (cancelledCount === total) {
          return {
            terminal: true,
            status: "cancelled",
            summary: `Batch download cancelled (${cancelledCount}/${total})`,
            result: finalResult,
          };
        }
        if (doneCount === total) {
          return {
            terminal: true,
            status: "done",
            summary: `Batch download completed (${doneCount}/${total})`,
            result: finalResult,
          };
        }
        const detailParts: string[] = [];
        if (failedCount > 0) detailParts.push(`${failedCount} failed`);
        if (missingCount > 0) detailParts.push(`${missingCount} missing`);
        if (cancelledCount > 0) detailParts.push(`${cancelledCount} cancelled`);
        if (doneCount === 0) {
          return {
            terminal: true,
            status: "error",
            summary: `Batch download failed (${detailParts.join(", ")})`,
            result: finalResult,
          };
        }
        return {
          terminal: true,
          status: "done",
          summary: `Batch download finished: ${doneCount}/${total} completed, ${detailParts.join(", ")}`,
          result: finalResult,
        };
      }

      const hit = tasks.find((t) => String(t.id ?? t.download_id ?? "") === targetId);
      if (!hit) {
        return {
          terminal: true,
          status: "error",
          summary: `Download task not found: ${targetId}`,
          result: { download_id: targetId, missing: true },
        };
      }
      const st = String(hit.status || "");
      const compactHit = compactDownloadTaskPayload(hit) as Record<string, unknown>;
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
      const rawSpeed =
        typeof hit.speed === "number" && Number.isFinite(hit.speed) && hit.speed > 0 ? hit.speed : 0;
      const speedText = formatBytesSpeed(rawSpeed);
      const pct =
        typeof hit.progress === "number" && Number.isFinite(hit.progress)
          ? `${Math.round(hit.progress)}%`
          : typeof hit.progress === "string" && hit.progress.trim()
            ? hit.progress.trim().endsWith("%")
              ? hit.progress.trim()
              : `${hit.progress.trim()}%`
            : "";
      const summaryParts = [`Downloading (${st}) ${pct}`.trim()];
      if (speedText) summaryParts.push(speedText);
      return {
        terminal: false,
        status: "running",
        summary: summaryParts.join(" · "),
        live: speedText ? { ...compactHit, speed: speedText, speed_bytes: rawSpeed } : compactHit,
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
        let verifiedDirName: string | undefined;
        let verifiedEntry: Record<string, unknown> | undefined;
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
              } else {
                verifiedDirName = matched.dirName;
                verifiedEntry = matched.entry;
              }
            } else if (pluginExpect.action === "install_git") {
              const beforeSet = new Set((pluginExpect.before_dirs || []).map((d) => d.toLowerCase()));
              const newDir = Object.keys(installedMap).find((d) => !beforeSet.has(d.toLowerCase()));
              if (!matched && !newDir) {
                verifyError = "Git plugin install did not take effect (no new plugin directory detected after queue finished)";
              } else if (matched) {
                verifiedDirName = matched.dirName;
                verifiedEntry = matched.entry;
              } else if (newDir) {
                verifiedDirName = newDir;
                verifiedEntry = installedMap[newDir];
              }
            } else if (pluginExpect.action === "uninstall") {
              if (matched) {
                verifyError = `Plugin uninstall did not take effect (${matched.dirName} still present in installed list)`;
              }
            } else if (pluginExpect.action === "disable") {
              if (!matched || matched.entry.enabled !== false) {
                verifyError = `Plugin disable did not take effect (${targetLabel} is still enabled)`;
              } else {
                verifiedDirName = matched.dirName;
                verifiedEntry = matched.entry;
              }
            } else if (pluginExpect.action === "enable") {
              if (!matched || matched.entry.enabled !== true) {
                verifyError = `Plugin enable did not take effect (${targetLabel} is still disabled)`;
              } else {
                verifiedDirName = matched.dirName;
                verifiedEntry = matched.entry;
              }
            } else if (pluginExpect.action === "update") {
              if (matched) {
                verifiedDirName = matched.dirName;
                verifiedEntry = matched.entry;
              }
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
          result: {
            queue_status: qData,
            pending_restart: pResp?.data,
            verified: Boolean(pluginExpect),
            ...(verifiedDirName ? { dir_name: verifiedDirName } : {}),
            ...(verifiedEntry
              ? {
                  enabled: verifiedEntry.enabled !== false,
                  ...(typeof verifiedEntry.ver === "string" ? { ver: verifiedEntry.ver } : {}),
                }
              : {}),
          },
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
      const externalTasks: BackgroundTaskRecord[] = [];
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

        externalTasks.push(task);
      }

      if (externalTasks.length > 0 && !this.disposed) {
        await Promise.allSettled(
          externalTasks.map(async (task) => {
            if (this.disposed || task.status !== "running") return;
            const probe = await this.probeExternalJob(
              task.kind as Exclude<BackgroundTaskKind, "shell">,
              task.target_id,
              undefined,
              task.plugin_expect,
              task.extra,
              task.target_ids
            );
            if (this.disposed || task.status !== "running") return;
            if (probe.terminal) {
              this.completeTask(
                task,
                probe.status as Exclude<BackgroundTaskStatus, "running">,
                probe.summary,
                probe.result,
                true
              );
              return;
            }

            // For ComfyUI prompt tasks, if neither in queue nor in history for 3 consecutive checks (~9s),
            // it was interrupted or ComfyUI restarted cleanly.
            const liveState = (probe.live as Record<string, unknown> | undefined)?.state;
            if (
              (task.kind === "generation" ||
                task.kind === "interrogate" ||
                task.kind === "preprocess") &&
              liveState === "missing"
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
            } else if (liveState !== "unreachable") {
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
          })
        );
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
    for (const [taskId, procEntry] of Array.from(this.shellProcs.entries())) {
      const task = this.tasks.get(taskId);
      const pid = procEntry.proc.pid ?? task?.pid;
      if (pid) {
        killProcessTree(pid);
      }
      const tempPath = procEntry.accumulator.getTempFilePath();
      procEntry.accumulator.disableTempFile();
      procEntry.accumulator.finish();
      void procEntry.accumulator.closeTempFile().finally(() => {
        removeTempLogFile(tempPath);
      });
      removeTempLogFile(tempPath);
      if (task && task.status === "running") {
        task.status = "cancelled";
        task.finished_at = Date.now();
        task.duration_ms = Math.max(0, task.finished_at - task.started_at);
        task.summary = "Background shell task terminated on shutdown";
      }
    }
    this.shellProcs.clear();
    for (const task of this.tasks.values()) {
      removeTempLogFile(getTaskTempLogPath(task));
    }
  }
}
