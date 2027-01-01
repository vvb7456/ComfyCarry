import crypto from "node:crypto";
import type { ServerResponse } from "node:http";
import {
  AgentSession,
  calculateContextTokens,
  createAgentSession,
  createExtensionRuntime,
  estimateTokens,
  getLatestCompactionEntry,
  SettingsManager,
  type AgentSessionEvent,
  type Extension,
  type ResourceLoader,
  type SessionEntry,
  type SessionManager,
  type SessionMessageEntry,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { Api, ImageContent, Model } from "@earendil-works/pi-ai";
import { AGENT_MODEL_DEFAULTS } from "./contracts.js";
import type { CatalogService } from "./catalog.js";
import { normalizeMode, normalizeQueueMode, type RuntimeEnv } from "./config.js";
import { loadProjectContextFiles } from "./agents-md.js";
import { FlaskClient, truncateHeadTail } from "./flask-client.js";
import { clipLogText, formatDurationMs, getAgentLogger, shortSessionId } from "./logger.js";
import {
  buildDynamicSections,
  isManagedCloudEnvironment,
  STATIC_SYSTEM_PROMPT_PREAMBLE,
} from "./prompts.js";
import {
  BG_TASK_FINISH_CUSTOM_TYPE,
  THINKING_META_CUSTOM_TYPE,
  TOOL_DENIED_CUSTOM_TYPE,
  buildTreeResponse,
  extractUserMessageContent,
  formatAttachmentPromptLines,
  formatTurnContextBlock,
  isImageAttachmentMeta,
  normalizeAttachments,
  serializeBranchMessages,
  stripTurnContextBlock,
  type BgTaskFinishDetails,
  type SessionStore,
} from "./session-store.js";
import { escapeXmlAttr, MAX_SKILL_OUTPUT_CHARS } from "./skills.js";
import {
  extractComfyOutputImagePaths,
  TaskRuntime,
  type BackgroundTaskRecord,
} from "./task-runtime.js";
import { createManagedBashTool } from "./tools/bash-tool.js";
import { extractFileDiff } from "./tools/file-diff.js";
import { getToolLabel, isToolEnabledForMode, resolveActiveToolNames } from "./tools/metadata.js";
import { createNativeTools } from "./tools/native-tools.js";
import { createWriteDiffTool } from "./tools/write-diff.js";
import {
  BASH_MODE_EXTRA_TOOLS,
  describeToolAction,
  getToolCategory,
  getToolRefreshScopes,
  isNonIdempotentTool,
  isTakeoverTool,
  requiresConfirmation,
} from "./tools/registry.js";
import {
  extractToolResultSummary,
  isFailedToolDetails,
  shouldRefreshViewsForToolDetails,
} from "./tools/result.js";
import {
  isConcreteThinkingLevel,
  resolveEffectiveThinkingLevel,
  toPiThinkingLevel,
} from "./thinking.js";
import {
  createUiTools,
  type AskUserAnswer,
  type AskUserRequest,
} from "./tools/ui-tools.js";
import type {
  AgentDefaultThinking,
  AgentMode,
  AgentSseEnvelope,
  AgentThinkingLevel,
  CatalogModel,
  NavigateTreeAction,
  PendingConfirmationSnapshot,
  PendingQuestionSnapshot,
  RunInputAttachment,
  RunInputImage,
  RunTurnContext,
  SerializedImage,
  SessionContextUsage,
  SessionMeta,
  SessionQueuedMessages,
  SessionRetryInfo,
  SessionStatus,
  SessionUsageStats,
  SubmitMessageBody,
  TakeoverSnapshot,
} from "./types.js";

import {
  buildRestoredAttachmentImage,
  buildRestoredMessageImage,
  buildTitleMessagePrompt,
  buildUserPromptText,
  computeLastTurnMetricsFromEntries,
  computeStatsFromEntries,
  createActiveRun,
  DEFAULT_FINISHED_RUN_RETENTION_MS,
  DEFAULT_LIVE_SESSION_IDLE_TTL_MS,
  emptyUsageStats,
  estimateTokensFromManager,
  extractTitleFromAssistantContent,
  initSseResponse,
  normalizeImages,
  PROVIDER_WAIT_LOG_INTERVAL_MS,
  roundPercent,
  sanitizeBashEnv,
  serializeConfirmSnapshot,
  serializeQuestionSnapshot,
  serializeTakeoverSnapshot,
  SLOW_TOOL_LOG_MS,
  SSE_HEARTBEAT_INTERVAL_MS,
  TITLE_GENERATION_SYSTEM_PROMPT,
  TITLE_MAX_TOKENS,
  TITLE_TIMEOUT_MS,
  TRANSIENT_INTERACTIVE_EVENTS,
  writeEphemeralSseFrame,
  writeSseFrame,
  type ActiveRun,
  type EditorRestoredImage,
  type LiveSessionHandle,
  type PendingConfirm,
  type PendingQuestion,
  type PendingUiCall,
  type QueuedItemRecord,
  type SseConnection,
  type TaskFinishCustomMessage,
  type TurnPerformanceMetrics,
} from "./run-helpers.js";

export { sanitizeBashEnv };

const runLog = getAgentLogger("run");
const providerLog = getAgentLogger("provider");
const toolLog = getAgentLogger("tool");
const retryLog = getAgentLogger("retry");

export class RunManager {
  private readonly env: RuntimeEnv;
  private readonly managedCloud: boolean;
  private readonly catalog: CatalogService;
  private readonly store: SessionStore;
  private readonly flask: FlaskClient;
  private readonly taskRuntime: TaskRuntime;

  private readonly liveSessions = new Map<string, LiveSessionHandle>();
  private readonly pendingSessionOps = new Set<string>();
  private readonly pendingWakeupsBySession = new Map<string, TaskFinishCustomMessage[]>();
  private readonly drainingWakeups = new Set<string>();
  private readonly disposedSessions = new Set<string>();
  private readonly compactingSessions = new Set<string>();
  private readonly runs = new Map<string, ActiveRun>();
  private readonly uiCallToSession = new Map<string, string>();
  private readonly confirmCallToSession = new Map<string, string>();
  private readonly questionCallToSession = new Map<string, string>();
  private readonly titleGenAborts = new Map<string, AbortController>();
  private readonly lastTurnMetrics = new Map<string, TurnPerformanceMetrics>();
  private readonly shadowQueues = new Map<string, QueuedItemRecord[]>();
  private readonly rebuildingQueueSessions = new Set<string>();
  private queueItemSeq = 0;
  private readonly connections = new Map<string, SseConnection>();
  private idleSweepTimer?: NodeJS.Timeout;

  constructor(
    env: RuntimeEnv,
    catalog: CatalogService,
    store: SessionStore,
    managedCloud = isManagedCloudEnvironment()
  ) {
    this.env = env;
    this.managedCloud = managedCloud;
    this.catalog = catalog;
    this.store = store;
    this.flask = new FlaskClient(env);
    this.taskRuntime = new TaskRuntime(
      this.flask,
      env.dataDir,
      env.workspaceRoot,
      sanitizeBashEnv,
      (task) => this.handleTaskFinished(task),
      (task) => this.handleTaskStarted(task)
    );
    this.startIdleSessionSweep();
  }

  private getLiveConnection(connId: string | null | undefined): SseConnection | null {
    if (!connId) return null;
    const conn = this.connections.get(connId);
    if (!conn || conn.res.writableEnded || conn.res.destroyed) {
      return null;
    }
    return conn;
  }

  private getOwnerConnection(run: ActiveRun): SseConnection | null {
    return this.getLiveConnection(run.ownerConnId);
  }

  private releaseConnection(conn: SseConnection): void {
    clearInterval(conn.heartbeatTimer);
    if (this.connections.get(conn.id) !== conn) return;
    this.connections.delete(conn.id);
    for (const run of this.runs.values()) {
      if (run.ownerConnId === conn.id) {
        run.ownerConnId = null;
        if (!run.finished) {
          this.startDisconnectGraceForPendingUi(run);
        }
      }
    }
  }

  subscribeEventsStream(res: ServerResponse): SseConnection {
    initSseResponse(res);
    const id = `conn_${crypto.randomUUID()}`;
    const conn: SseConnection = {
      id,
      res,
      heartbeatTimer: setInterval(() => {
        if (res.writableEnded || res.destroyed) {
          this.releaseConnection(conn);
          return;
        }
        try {
          writeEphemeralSseFrame(res, "heartbeat", { ts: Date.now() });
        } catch {
          this.releaseConnection(conn);
          try {
            res.destroy();
          } catch {
            // ignore
          }
        }
      }, SSE_HEARTBEAT_INTERVAL_MS),
    };
    conn.heartbeatTimer.unref?.();
    this.connections.set(id, conn);

    const activeSessions: string[] = [];
    for (const [sid, run] of this.runs.entries()) {
      if (!run.finished) activeSessions.push(sid);
    }
    writeEphemeralSseFrame(res, "connected", {
      conn_id: id,
      active_sessions: activeSessions,
      compacting_sessions: Array.from(this.compactingSessions),
    });

    const cleanup = () => this.releaseConnection(conn);
    res.on("close", cleanup);
    res.on("error", cleanup);
    return conn;
  }

  private broadcastGlobalEvent(event: string, data: Record<string, unknown>): void {
    if (this.connections.size === 0) return;
    const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const conn of Array.from(this.connections.values())) {
      if (conn.res.writableEnded || conn.res.destroyed) {
        this.releaseConnection(conn);
        continue;
      }
      try {
        conn.res.write(frame);
      } catch {
        this.releaseConnection(conn);
      }
    }
  }

  getSessionStatus(sessionId: string): SessionStatus {
    if (this.compactingSessions.has(sessionId)) return "compacting";
    if (this.isSessionRunning(sessionId)) return "running";
    return "idle";
  }

  isSessionCompacting(sessionId: string): boolean {
    if (this.compactingSessions.has(sessionId)) return true;
    const live = this.liveSessions.get(sessionId);
    return Boolean(live?.session.isCompacting);
  }

  private emitSessionStatus(sessionId: string): void {
    const status = this.getSessionStatus(sessionId);
    const run = this.runs.get(sessionId);
    this.broadcastGlobalEvent("session_status", {
      session_id: sessionId,
      status,
      ...(status === "running" && run ? { run_id: run.runId } : {}),
      ...(status === "running" && run?.retryInfo ? { retry: run.retryInfo } : {}),
    });
  }

  private handleTaskStarted(task: BackgroundTaskRecord): void {
    const startPayload: Record<string, unknown> = {
      id: task.id,
      task_id: task.id,
      session_id: task.session_id,
      call_id: task.call_id,
      tool_name: task.tool_name,
      label: task.label,
      kind: task.kind,
      ...(task.target_id !== undefined ? { target_id: task.target_id } : {}),
      ...(task.target_ids && task.target_ids.length > 0 ? { target_ids: task.target_ids } : {}),
      ...(task.command !== undefined ? { command: task.command } : {}),
      status: task.status,
      started_at: task.started_at,
      summary: task.summary,
    };

    this.broadcastGlobalEvent("task_start", startPayload);
  }

  listSessionTasks(sessionId: string, opts?: { runningOnly?: boolean }): BackgroundTaskRecord[] {
    return opts?.runningOnly
      ? this.taskRuntime.listActiveTasks(sessionId)
      : this.taskRuntime.listTasks(sessionId);
  }

  async getTaskLiveStatus(taskId: string): Promise<Record<string, unknown> | null> {
    return this.taskRuntime.getLiveTaskStatus(taskId);
  }

  async cancelBackgroundTask(taskId: string): Promise<{
    ok: boolean;
    status?: number;
    error?: string;
    task?: BackgroundTaskRecord;
  }> {
    return this.taskRuntime.cancelTask(taskId);
  }

  private formatWakeupDigest(task: BackgroundTaskRecord): string | undefined {
    const res = task.result;
    if (res === undefined || res === null) return undefined;

    if (task.kind === "shell") {
      if (typeof res === "object") {
        const rec = res as Record<string, unknown>;
        const parts: string[] = [];
        if (typeof rec.exit_code === "number" && rec.exit_code !== 0) {
          parts.push(`exit_code=${rec.exit_code}`);
        }
        const out = typeof rec.output_tail === "string" ? rec.output_tail.trim() : "";
        if (out && out !== "(no output)") {
          parts.push(truncateHeadTail(out, 600));
        }
        return parts.length > 0 ? parts.join("\n") : undefined;
      }
      const raw = String(res).trim();
      return raw ? truncateHeadTail(raw, 600) : undefined;
    }

    if (task.kind === "interrogate" && typeof res === "object") {
      const rec = res as Record<string, unknown>;
      if (typeof rec.tags === "string" && rec.tags.trim()) {
        return `tags: ${truncateHeadTail(rec.tags.trim(), 600)}`;
      }
      return undefined;
    }

    if (task.kind === "preprocess" && typeof res === "object") {
      const rec = res as Record<string, unknown>;
      const parts: string[] = [];
      if (typeof rec.type === "string" && rec.type) parts.push(`type=${rec.type}`);
      if (typeof rec.output_filename === "string" && rec.output_filename) {
        parts.push(`output_filename=${rec.output_filename}`);
      }
      if (typeof rec.error === "string" && rec.error.trim()) {
        parts.push(`error: ${truncateHeadTail(rec.error.trim(), 300)}`);
      }
      return parts.length > 0 ? parts.join("; ") : undefined;
    }

    if (task.kind === "generation" && typeof res === "object") {
      const rec = res as Record<string, unknown>;
      const names = extractComfyOutputImagePaths(rec.images);
      const parts: string[] = [];
      if (names.length > 0) {
        const shown = names.slice(0, 5).join(", ");
        parts.push(`outputs: ${shown}${names.length > 5 ? ` (${names.length} total)` : ""}`);
      }
      if (typeof rec.error === "string" && rec.error.trim()) {
        parts.push(`error: ${truncateHeadTail(rec.error.trim(), 300)}`);
      }
      return parts.length > 0 ? parts.join("; ") : undefined;
    }

    if (task.kind === "download" && typeof res === "object") {
      const rec = res as Record<string, unknown>;
      if (Array.isArray(rec.items) && rec.items.length > 0) {
        const items = rec.items.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"));
        const priority = (status: string): number => {
          if (status === "failed" || status === "error" || status === "missing") return 0;
          if (status === "cancelled" || status === "removed") return 1;
          return 2;
        };
        const ordered = items
          .map((item, idx) => ({ item, idx, st: String(item.status || "unknown").toLowerCase() }))
          .sort((a, b) => priority(a.st) - priority(b.st) || a.idx - b.idx);
        const MAX_ITEMS = 20;
        const lines: string[] = [];
        for (const { item, st } of ordered.slice(0, MAX_ITEMS)) {
          const name = String(item.filename || item.download_id || "unknown");
          const err = typeof item.error === "string" && item.error.trim() ? item.error.trim() : "";
          const saveDir = typeof item.save_dir === "string" && item.save_dir.trim() ? item.save_dir.trim() : "";
          const localModelId = item.local_model_id;
          const extras: string[] = [];
          if (err) extras.push(`error=${truncateHeadTail(err, 180)}`);
          if (localModelId !== undefined) extras.push(`local_model_id=${localModelId}`);
          if (saveDir) extras.push(`save_dir=${saveDir}`);
          lines.push(`- ${name}: ${st}${extras.length > 0 ? ` (${extras.join(", ")})` : ""}`);
        }
        if (ordered.length > MAX_ITEMS) {
          lines.push(`... (+${ordered.length - MAX_ITEMS} more)`);
        }
        return lines.length > 0 ? truncateHeadTail(lines.join("\n"), 1600) : undefined;
      }
      const meta = rec.meta && typeof rec.meta === "object" ? (rec.meta as Record<string, unknown>) : undefined;
      const parts: string[] = [];
      if (typeof rec.filename === "string" && rec.filename) parts.push(`file=${rec.filename}`);
      if (meta && meta.local_model_id !== undefined) parts.push(`local_model_id=${meta.local_model_id}`);
      if (typeof rec.error === "string" && rec.error.trim()) {
        parts.push(`error=${truncateHeadTail(rec.error.trim(), 240)}`);
      }
      return parts.length > 0 ? parts.join(", ") : undefined;
    }

    if (task.kind === "plugin_queue" && typeof res === "object") {
      const rec = res as Record<string, unknown>;
      const parts: string[] = [];
      if (rec.needs_restart === true) parts.push("needs_restart=true");
      if (Array.isArray(rec.manager_errors) && rec.manager_errors.length > 0) {
        const errs = (rec.manager_errors as unknown[]).slice(-2).map((e) => String(e));
        parts.push(`manager_errors: ${truncateHeadTail(errs.join(" | "), 320)}`);
      }
      return parts.length > 0 ? parts.join("; ") : undefined;
    }

    return undefined;
  }

  private buildTaskFinishCustomMessage(task: BackgroundTaskRecord): TaskFinishCustomMessage {
    const digest = this.formatWakeupDigest(task);
    const sec = task.duration_ms !== undefined ? `${(task.duration_ms / 1000).toFixed(1)}s` : "";
    const content = [
      `<task-notification task_id="${escapeXmlAttr(task.id)}" label="${escapeXmlAttr(task.label)}" status="${escapeXmlAttr(task.status)}"${sec ? ` elapsed="${escapeXmlAttr(sec)}"` : ""}>`,
      "System event (not a user message).",
      `Summary: ${task.summary}`,
      ...(digest ? [`Details: ${digest}`] : []),
      "</task-notification>",
    ].join("\n");
    const resultText = [task.summary, ...(digest ? [digest] : [])].join("\n").trim();
    return {
      customType: BG_TASK_FINISH_CUSTOM_TYPE,
      content,
      display: false,
      details: {
        task_id: task.id,
        label: task.label,
        kind: task.kind,
        status: task.status,
        summary: task.summary,
        ...(task.duration_ms !== undefined ? { duration_ms: task.duration_ms } : {}),
        ...(resultText ? { result_text: resultText } : {}),
      },
    };
  }

  private handleTaskFinished(task: BackgroundTaskRecord): void {
    const resultPreview =
      task.result !== undefined
        ? truncateHeadTail(
            typeof task.result === "string" ? task.result : JSON.stringify(task.result, null, 2),
            4000
          )
        : undefined;
    const finishPayload: Record<string, unknown> = {
      session_id: task.session_id,
      task_id: task.id,
      call_id: task.call_id,
      tool: task.tool_name,
      label: task.label,
      kind: task.kind,
      status: task.status,
      summary: task.summary,
      ...(task.finished_at !== undefined ? { finished_at: task.finished_at } : {}),
      ...(task.exit_code !== undefined ? { exit_code: task.exit_code } : {}),
      ...(task.duration_ms !== undefined ? { duration_ms: task.duration_ms } : {}),
      ...(resultPreview !== undefined ? { result: resultPreview } : {}),
    };

    this.broadcastGlobalEvent("task_finish", finishPayload);

    if (task.status === "cancelled" || task.status === "lost") {
      return;
    }

    const customMsg = this.buildTaskFinishCustomMessage(task);
    this.enqueuePendingWakeup(task.session_id, customMsg);
    void this.drainPendingWakeups(task.session_id).catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      runLog.warning`task wakeup delivery failed session=${shortSessionId(task.session_id)} task=${task.id} error=${clipLogText(msg)}`;
    });
  }

  private enqueuePendingWakeup(sessionId: string, customMsg: TaskFinishCustomMessage): void {
    if (this.disposedSessions.has(sessionId) || !this.store.getMeta(sessionId)) return;
    const queue = this.pendingWakeupsBySession.get(sessionId) ?? [];
    const taskId = customMsg.details.task_id;
    const existingIdx = queue.findIndex((item) => item.details.task_id === taskId);
    if (existingIdx >= 0) {
      queue[existingIdx] = customMsg;
    } else {
      queue.push(customMsg);
    }
    this.pendingWakeupsBySession.set(sessionId, queue);
  }

  private releaseSessionOp(sessionId: string): void {
    this.pendingSessionOps.delete(sessionId);
    this.scheduleDrainPendingWakeups(sessionId);
  }

  private scheduleDrainPendingWakeups(sessionId: string): void {
    const queue = this.pendingWakeupsBySession.get(sessionId);
    if (!queue || queue.length === 0) return;
    queueMicrotask(() => {
      void this.drainPendingWakeups(sessionId).catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        runLog.warning`drainPendingWakeups failed session=${shortSessionId(sessionId)} error=${clipLogText(msg)}`;
      });
    });
  }

  private async drainPendingWakeups(sessionId: string): Promise<void> {
    if (this.drainingWakeups.has(sessionId)) return;
    if (this.pendingSessionOps.has(sessionId)) return;
    if (this.disposedSessions.has(sessionId) || !this.store.getMeta(sessionId)) {
      this.pendingWakeupsBySession.delete(sessionId);
      return;
    }
    const initialQueue = this.pendingWakeupsBySession.get(sessionId);
    if (!initialQueue || initialQueue.length === 0) return;

    this.drainingWakeups.add(sessionId);
    try {
      while (true) {
        if (this.disposedSessions.has(sessionId) || !this.store.getMeta(sessionId)) {
          this.pendingWakeupsBySession.delete(sessionId);
          return;
        }
        if (this.pendingSessionOps.has(sessionId)) {
          return;
        }
        const currentQueue = this.pendingWakeupsBySession.get(sessionId);
        if (!currentQueue || currentQueue.length === 0) {
          this.pendingWakeupsBySession.delete(sessionId);
          return;
        }

        if (this.compactingSessions.has(sessionId)) {
          return;
        }
        if (this.isSessionRunning(sessionId)) {
          const activeRun = this.runs.get(sessionId);
          const live = this.liveSessions.get(sessionId);
          if (!live || !activeRun || activeRun.aborted) return;
          // If the run has not entered streaming yet (or is in post-stream teardown),
          // wait for agent_start or finalizeRun to re-trigger draining.
          if (live.session.isStreaming === false) {
            return;
          }
          const nextMsg = currentQueue.shift()!;
          if (currentQueue.length === 0) {
            this.pendingWakeupsBySession.delete(sessionId);
          }
          runLog.info`task notification queued session=${shortSessionId(sessionId)} task=${nextMsg.details.task_id} via=steer`;
          try {
            await live.session.sendCustomMessage(nextMsg, {
              triggerTurn: true,
              deliverAs: "steer",
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            runLog.warning`failed to steer task notification session=${shortSessionId(sessionId)} task=${nextMsg.details.task_id} error=${clipLogText(msg)}`;
          }
          continue;
        }

        const nextMsg = currentQueue.shift()!;
        if (currentQueue.length === 0) {
          this.pendingWakeupsBySession.delete(sessionId);
        }
        runLog.info`task notification wakeup session=${shortSessionId(sessionId)} task=${nextMsg.details.task_id}`;
        await this.startBackgroundRun(sessionId, nextMsg);
        if (this.isSessionRunning(sessionId) || this.pendingSessionOps.has(sessionId)) {
          return;
        }
      }
    } finally {
      this.drainingWakeups.delete(sessionId);
      const remaining = this.pendingWakeupsBySession.get(sessionId);
      const activeRun = this.runs.get(sessionId);
      if (
        remaining &&
        remaining.length > 0 &&
        !this.pendingSessionOps.has(sessionId) &&
        !this.compactingSessions.has(sessionId) &&
        !this.disposedSessions.has(sessionId) &&
        (!this.isSessionRunning(sessionId) ||
          (!activeRun?.aborted && this.liveSessions.get(sessionId)?.session.isStreaming !== false))
      ) {
        this.scheduleDrainPendingWakeups(sessionId);
      }
    }
  }

  private async startBackgroundRun(
    sessionId: string,
    customMsg: TaskFinishCustomMessage
  ): Promise<void> {
    if (this.disposedSessions.has(sessionId)) return;
    const meta = this.store.getMeta(sessionId);
    if (!meta) return;
    if (this.isSessionRunning(sessionId) || this.pendingSessionOps.has(sessionId)) {
      this.enqueuePendingWakeup(sessionId, customMsg);
      return;
    }
    const cfg = this.catalog.getConfig();
    const mode = normalizeMode(meta.mode, cfg.default_mode);
    const provider = meta.provider.trim();
    const model = meta.model.trim();
    const thinking = meta.thinking;

    this.pendingSessionOps.add(sessionId);
    let ensured: Awaited<ReturnType<RunManager["ensureLiveSession"]>>;
    let run: ActiveRun;
    try {
      ensured = await this.ensureLiveSession(sessionId, mode, provider, model, thinking);
      if ("error" in ensured) {
        runLog.warning`wakeup ensureLiveSession failed session=${shortSessionId(sessionId)} error=${clipLogText(ensured.error)}`;
        return;
      }
      if (this.disposedSessions.has(sessionId) || !this.store.getMeta(sessionId)) {
        this.disposeLiveHandle(sessionId, ensured.handle);
        return;
      }
      const effectiveThinking = ensured.thinking;
      const effectiveProvider = ensured.resolvedMeta.provider || ensured.handle.session.model?.provider || provider;
      const effectiveModel = ensured.resolvedMeta.id || ensured.handle.session.model?.id || model;

      this.disposePreviousRun(sessionId);

      run = createActiveRun({
        sessionId,
        provider: effectiveProvider,
        model: effectiveModel,
        initialUserDelivered: true,
      });
      this.runs.set(sessionId, run);
      this.emitSessionStatus(sessionId);
      this.emitEvent(run, "run_start", {
        mode,
        provider: effectiveProvider,
        model: effectiveModel,
        thinking: effectiveThinking,
        wakeup: true,
      });
      runLog.info`started session=${shortSessionId(sessionId)} wakeup=true mode=${mode} provider=${effectiveProvider} model=${effectiveModel} thinking=${effectiveThinking}`;
      this.broadcastGlobalEvent("session_wakeup", {
        session_id: sessionId,
        run_id: run.runId,
      });
    } finally {
      this.releaseSessionOp(sessionId);
    }

    const session = ensured.handle.session;
    const sm = ensured.handle.sessionManager;
    const unsub = session.subscribe((ev: AgentSessionEvent) => {
      this.handleSessionEvent(run, session, sm, ev);
    });

    void (async () => {
      try {
        await session.sendCustomMessage(customMsg, { triggerTurn: true });
      } catch (err) {
        run.promptError = true;
        const msg = err instanceof Error ? err.message : String(err);
        if (!run.aborted) {
          runLog.error`wakeup prompt failed session=${shortSessionId(sessionId)} error=${clipLogText(msg)}`;
          this.emitEvent(run, "run_error", {
            error: msg,
          });
        }
      } finally {
        unsub();
        this.finalizeRun(run, session, sm);
      }
    })().catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      runLog.warning`wakeup run lifecycle error session=${shortSessionId(sessionId)} error=${clipLogText(msg)}`;
    });
  }

  private get liveSessionIdleTtlMs(): number {
    return this.env.liveSessionIdleTtlMs ?? DEFAULT_LIVE_SESSION_IDLE_TTL_MS;
  }

  private get finishedRunRetentionMs(): number {
    return this.env.finishedRunRetentionMs ?? DEFAULT_FINISHED_RUN_RETENTION_MS;
  }

  private startIdleSessionSweep(): void {
    const ttl = this.liveSessionIdleTtlMs;
    if (!Number.isFinite(ttl) || ttl <= 0) return;
    const sweepInterval = Math.min(Math.max(Math.floor(ttl / 3), 50), 5 * 60 * 1000);
    this.idleSweepTimer = setInterval(() => {
      this.evictIdleSessions();
    }, sweepInterval);
    this.idleSweepTimer.unref();
  }

  evictIdleSessions(now = Date.now()): number {
    const ttl = this.liveSessionIdleTtlMs;
    if (!Number.isFinite(ttl) || ttl <= 0) return 0;
    let evicted = 0;
    for (const [sessionId, handle] of Array.from(this.liveSessions.entries())) {
      if (now - handle.lastUsedAt < ttl) continue;
      if (this.isSessionRunning(sessionId) || this.pendingSessionOps.has(sessionId)) continue;
      if (handle.session.isCompacting) continue;
      this.disposeLiveHandle(sessionId, handle);
      evicted += 1;
    }
    return evicted;
  }

  getLiveSessionCount(): number {
    return this.liveSessions.size;
  }

  getBufferedRunCount(): number {
    return this.runs.size;
  }

  isSessionRunning(sessionId: string): boolean {
    const run = this.runs.get(sessionId);
    return Boolean(run && !run.finished);
  }

  getActiveRunCount(): number {
    let count = 0;
    for (const r of this.runs.values()) {
      if (!r.finished) count++;
    }
    return count;
  }

  private disposePreviousRun(sessionId: string): void {
    const prevRun = this.runs.get(sessionId);
    if (!prevRun) return;
    if (prevRun.cleanupTimer) {
      clearTimeout(prevRun.cleanupTimer);
      prevRun.cleanupTimer = undefined;
    }
    prevRun.ownerConnId = null;
  }

  private clearPendingInteractions(run: ActiveRun, reason: string): void {
    for (const callId of Array.from(run.pendingUiCalls.keys())) {
      this.settleUiCallError(run, callId, reason);
    }
    const clearedConfirms: string[] = [];
    for (const [callId, pending] of run.pendingConfirmations) {
      this.confirmCallToSession.delete(callId);
      clearedConfirms.push(callId);
      pending.resolve({ decision: "deny", reason });
    }
    run.pendingConfirmations.clear();
    if (clearedConfirms.length > 0) {
      this.broadcastGlobalEvent("interaction_resolved", {
        session_id: run.sessionId,
        kind: "confirm",
        call_ids: clearedConfirms,
        reason,
      });
    }
    const clearedQuestions: string[] = [];
    for (const [callId, pending] of Array.from(run.pendingQuestions.entries())) {
      clearedQuestions.push(callId);
      pending.resolve({ cancelled: true, selected: [] });
    }
    run.pendingQuestions.clear();
    if (clearedQuestions.length > 0) {
      this.broadcastGlobalEvent("interaction_resolved", {
        session_id: run.sessionId,
        kind: "question",
        call_ids: clearedQuestions,
        reason,
      });
    }
  }

  private hasOwnerConnection(run: ActiveRun): boolean {
    return this.getOwnerConnection(run) !== null;
  }

  private emitEvent(run: ActiveRun, event: string, data: Record<string, unknown>): AgentSseEnvelope {
    run.seq += 1;
    const envelope: AgentSseEnvelope = {
      seq: run.seq,
      event,
      data: { ...data, session_id: run.sessionId, run_id: run.runId, seq: run.seq },
    };
    run.events.push(envelope);
    if (run.events.length > 2000) {
      run.events.splice(0, run.events.length - 1500);
    }
    const owner = this.getOwnerConnection(run);
    if (owner) {
      writeSseFrame(owner.res, envelope);
    }
    return envelope;
  }

  private setTakeover(run: ActiveRun, active: boolean, summary = "", tool = "", callId = ""): void {
    if (!active && !run.takeoverActive) return;
    run.takeoverActive = active;
    run.takeoverSummary = active ? summary : "";
    run.takeoverTool = active ? tool : "";
    run.takeoverCallId = active ? callId : "";
    this.emitEvent(run, "takeover_state", {
      active,
      ...(summary ? { summary } : {}),
      ...(tool ? { tool } : {}),
      ...(callId ? { call_id: callId } : {}),
    });
  }

  private replayMissedEvents(run: ActiveRun, res: ServerResponse, afterSeq: number): boolean {
    if (afterSeq > 0 && run.events.length > 0 && afterSeq < run.events[0].seq - 1) {
      return true;
    }
    // Replay missed non-transient events; active interactive state is re-emitted once below from live state.
    for (const ev of run.events) {
      if (ev.seq <= afterSeq) continue;
      if (TRANSIENT_INTERACTIVE_EVENTS.has(ev.event)) continue;
      writeSseFrame(res, ev);
    }
    return false;
  }

  private flushLiveInteractiveState(run: ActiveRun, res: ServerResponse): void {
    if (run.finished) return;
    for (const pending of Array.from(run.pendingUiCalls.values())) {
      if (pending.graceTimer) {
        clearTimeout(pending.graceTimer);
        pending.graceTimer = undefined;
      }
      if (pending.dispatched && isNonIdempotentTool(pending.tool)) {
        this.settleUiCallError(
          run,
          pending.callId,
          "Browser disconnected before confirming submission; check generation queue or history first"
        );
        continue;
      }
      pending.dispatched = true;
      writeEphemeralSseFrame(res, "ui_tool_call", {
        call_id: pending.callId,
        tool: pending.tool,
        args: pending.args,
        session_id: run.sessionId,
        run_id: run.runId,
      });
    }
    for (const c of run.pendingConfirmations.values()) {
      writeEphemeralSseFrame(res, "confirm_request", {
        ...serializeConfirmSnapshot(c),
        session_id: run.sessionId,
        run_id: run.runId,
      });
    }
    for (const q of run.pendingQuestions.values()) {
      writeEphemeralSseFrame(res, "question_request", {
        ...serializeQuestionSnapshot(q),
        session_id: run.sessionId,
        run_id: run.runId,
      });
    }
    const takeover = serializeTakeoverSnapshot(run);
    if (takeover) {
      writeEphemeralSseFrame(res, "takeover_state", {
        ...takeover,
        session_id: run.sessionId,
        run_id: run.runId,
      });
    }
  }

  attachSession(
    sessionId: string,
    connId: string,
    afterSeq = 0,
    takeover = false
  ): {
    ok: boolean;
    status: number;
    code?: string;
    error?: string;
    session_status?: SessionStatus;
    attached?: boolean;
    run_id?: string;
    last_seq?: number;
    resync_required?: boolean;
  } {
    const conn = this.getLiveConnection((connId || "").trim());
    if (!conn) {
      return {
        ok: false,
        status: 400,
        code: "invalid_connection",
        error: "事件连接未就绪或已断开，请重连后重试",
      };
    }
    if (!this.store.getMeta(sessionId)) {
      return { ok: false, status: 404, error: "会话不存在" };
    }
    const run = this.runs.get(sessionId);
    if (!run) {
      return {
        ok: true,
        status: 200,
        session_status: this.getSessionStatus(sessionId),
        attached: false,
        last_seq: 0,
      };
    }
    if (run.finished) {
      const resyncRequired = afterSeq < run.seq ? this.replayMissedEvents(run, conn.res, afterSeq) : false;
      return {
        ok: true,
        status: 200,
        session_status: this.getSessionStatus(sessionId),
        attached: false,
        run_id: run.runId,
        last_seq: run.seq,
        ...(resyncRequired ? { resync_required: true } : {}),
      };
    }
    const prevOwner =
      run.ownerConnId && run.ownerConnId !== conn.id
        ? this.getLiveConnection(run.ownerConnId)
        : null;
    if (prevOwner && !takeover) {
      return {
        ok: false,
        status: 409,
        code: "session_in_use",
        error: "该会话正在其他窗口运行中",
      };
    }
    run.ownerConnId = conn.id;
    if (prevOwner) {
      // Settle already-dispatched UI tool calls on the old window so both windows cannot mutate UI concurrently.
      for (const pending of Array.from(run.pendingUiCalls.values())) {
        if (pending.dispatched) {
          this.settleUiCallError(
            run,
            pending.callId,
            "Session was taken over by another window before the UI action completed; verify state before retrying"
          );
        }
      }
      // Notify only this session on the previous connection without closing its global SSE stream.
      try {
        writeEphemeralSseFrame(prevOwner.res, "session_taken_over", {
          session_id: run.sessionId,
          run_id: run.runId,
        });
      } catch {
        this.releaseConnection(prevOwner);
        try {
          prevOwner.res.destroy();
        } catch {
          // ignore
        }
      }
    }
    const resyncRequired = this.replayMissedEvents(run, conn.res, afterSeq);
    this.flushLiveInteractiveState(run, conn.res);
    return {
      ok: true,
      status: 200,
      session_status: "running",
      attached: true,
      run_id: run.runId,
      last_seq: run.seq,
      ...(resyncRequired ? { resync_required: true } : {}),
    };
  }

  private startDisconnectGraceForPendingUi(run: ActiveRun): void {
    for (const pending of run.pendingUiCalls.values()) {
      if (pending.graceTimer) continue;
      pending.graceTimer = setTimeout(() => {
        if (this.hasOwnerConnection(run)) return;
        this.settleUiCallError(run, pending.callId, "Browser is not connected");
      }, this.env.uiReconnectGraceMs);
      pending.graceTimer.unref();
    }
  }

  private cleanupPendingUiCall(run: ActiveRun, callId: string): PendingUiCall | undefined {
    const pending = run.pendingUiCalls.get(callId);
    if (!pending) return undefined;
    clearTimeout(pending.timeoutTimer);
    if (pending.graceTimer) clearTimeout(pending.graceTimer);
    pending.cleanupAbort?.();
    pending.cleanupAbort = undefined;
    run.pendingUiCalls.delete(callId);
    this.uiCallToSession.delete(callId);
    return pending;
  }

  private settleUiCallError(run: ActiveRun, callId: string, errorMessage: string): void {
    const pending = this.cleanupPendingUiCall(run, callId);
    if (!pending) return;
    pending.resolve({ ok: false, error: errorMessage });
  }

  private async dispatchUiTool(
    sessionId: string,
    callId: string,
    toolName: string,
    args: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<{ ok: boolean; result?: unknown; error?: string }> {
    const run = this.runs.get(sessionId);
    if (!run || run.finished || run.aborted) {
      return { ok: false, error: "Run has already finished or been aborted" };
    }
    if (signal?.aborted) {
      return { ok: false, error: "Operation aborted" };
    }

    return new Promise((resolve) => {
      const timeoutTimer = setTimeout(() => {
        this.settleUiCallError(
          run,
          callId,
          `Frontend tool ${toolName} timed out waiting for browser response (${Math.round(this.env.uiToolTimeoutMs / 1000)}s)`
        );
      }, this.env.uiToolTimeoutMs);
      timeoutTimer.unref();

      const dispatched = this.hasOwnerConnection(run);
      const pending: PendingUiCall = {
        callId,
        tool: toolName,
        args,
        dispatched,
        resolve,
        timeoutTimer,
      };
      run.pendingUiCalls.set(callId, pending);
      this.uiCallToSession.set(callId, sessionId);

      const onAbort = () => {
        this.settleUiCallError(run, callId, "Operation aborted by user");
      };
      if (signal) {
        signal.addEventListener("abort", onAbort, { once: true });
        pending.cleanupAbort = () => {
          signal.removeEventListener("abort", onAbort);
        };
      }

      this.emitEvent(run, "ui_tool_call", {
        call_id: callId,
        tool: toolName,
        args,
      });

      if (!dispatched) {
        this.startDisconnectGraceForPendingUi(run);
      }
    });
  }

  submitToolResult(
    callId: string,
    payload: { ok?: boolean; result?: unknown; error?: string }
  ): { ok: boolean; status: number; error?: string } {
    const sessionId = this.uiCallToSession.get(callId);
    if (!sessionId) {
      return { ok: false, status: 404, error: "未找到挂起的前端工具调用（可能已超时或完成）" };
    }
    const run = this.runs.get(sessionId);
    const pending = run?.pendingUiCalls.get(callId);
    if (!run || !pending) {
      this.uiCallToSession.delete(callId);
      return { ok: false, status: 404, error: "工具调用已失效" };
    }

    this.cleanupPendingUiCall(run, callId);

    pending.resolve({
      ok: payload.ok !== false,
      result: payload.result,
      error: payload.error,
    });
    return { ok: true, status: 200 };
  }

  submitConfirmation(
    callId: string,
    payload: { decision?: "allow" | "allow_always" | "deny"; reason?: string }
  ): { ok: boolean; status: number; error?: string; auto_allowed_call_ids?: string[] } {
    const sessionId = this.confirmCallToSession.get(callId);
    if (!sessionId) {
      return { ok: false, status: 404, error: "未找到待确认的工具调用" };
    }
    const run = this.runs.get(sessionId);
    const pending = run?.pendingConfirmations.get(callId);
    if (!run || !pending) {
      this.confirmCallToSession.delete(callId);
      return { ok: false, status: 404, error: "待确认请求已失效" };
    }
    const allowAlways = payload.decision === "allow_always";
    const decision: "allow" | "deny" =
      payload.decision === "allow" || allowAlways ? "allow" : "deny";
    run.pendingConfirmations.delete(callId);
    this.confirmCallToSession.delete(callId);

    const autoAllowedCallIds: string[] = [];
    if (allowAlways) {
      this.catalog.setBashConfirm(false);
      // Unblock any sibling confirmations already queued in the same run.
      for (const [otherId, otherPending] of Array.from(run.pendingConfirmations.entries())) {
        run.pendingConfirmations.delete(otherId);
        this.confirmCallToSession.delete(otherId);
        autoAllowedCallIds.push(otherId);
        otherPending.resolve({ decision: "allow" });
      }
    }

    pending.resolve({ decision, reason: payload.reason });
    this.broadcastGlobalEvent("interaction_resolved", {
      session_id: run.sessionId,
      kind: "confirm",
      call_ids: [callId, ...autoAllowedCallIds],
      decision: allowAlways ? "allow_always" : decision,
    });
    return {
      ok: true,
      status: 200,
      ...(autoAllowedCallIds.length > 0 ? { auto_allowed_call_ids: autoAllowedCallIds } : {}),
    };
  }

  private dispatchQuestion(
    sessionId: string,
    callId: string,
    request: AskUserRequest,
    signal?: AbortSignal
  ): Promise<AskUserAnswer> {
    const run = this.runs.get(sessionId);
    if (!run || run.finished || run.aborted) {
      return Promise.resolve({ cancelled: true, selected: [] });
    }
    // Release UI takeover overlay before asking the user for input
    this.setTakeover(run, false);

    return new Promise<AskUserAnswer>((resolve) => {
      const settle = (answer: AskUserAnswer) => {
        const existing = run.pendingQuestions.get(callId);
        if (!existing) return;
        existing.cleanupAbort?.();
        run.pendingQuestions.delete(callId);
        this.questionCallToSession.delete(callId);
        resolve(answer);
      };

      const pending: PendingQuestion = {
        callId,
        request,
        resolve: settle,
      };
      if (signal) {
        const onAbort = () => settle({ cancelled: true, selected: [] });
        if (signal.aborted) {
          resolve({ cancelled: true, selected: [] });
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
        pending.cleanupAbort = () => signal.removeEventListener("abort", onAbort);
      }

      run.pendingQuestions.set(callId, pending);
      this.questionCallToSession.set(callId, sessionId);
      this.emitEvent(run, "question_request", {
        call_id: callId,
        question: request.question,
        options: request.options,
        multi_select: Boolean(request.multi_select),
        allow_custom: request.allow_custom !== false,
      });
    });
  }

  submitQuestionAnswer(
    callId: string,
    payload: { selected?: string[]; custom_text?: string; cancelled?: boolean }
  ): { ok: boolean; status: number; error?: string } {
    const sessionId = this.questionCallToSession.get(callId);
    if (!sessionId) {
      return { ok: false, status: 404, error: "未找到待回答的提问" };
    }
    const run = this.runs.get(sessionId);
    const pending = run?.pendingQuestions.get(callId);
    if (!run || !pending) {
      this.questionCallToSession.delete(callId);
      return { ok: false, status: 404, error: "待回答提问已失效" };
    }
    const selected = Array.isArray(payload.selected)
      ? payload.selected.map((s) => String(s).trim()).filter(Boolean)
      : [];
    const customText = typeof payload.custom_text === "string" ? payload.custom_text.trim() : "";
    pending.resolve({
      cancelled: Boolean(payload.cancelled),
      selected,
      ...(customText ? { custom_text: customText } : {}),
    });
    this.broadcastGlobalEvent("interaction_resolved", {
      session_id: run.sessionId,
      kind: "question",
      call_ids: [callId],
      cancelled: Boolean(payload.cancelled),
    });
    return { ok: true, status: 200 };
  }

  private async ensureLiveSession(
    sessionId: string,
    mode: AgentMode,
    providerId?: string,
    modelId?: string,
    thinking?: AgentDefaultThinking
  ): Promise<
    | { handle: LiveSessionHandle; modelVision: boolean; resolvedMeta: CatalogModel; thinking: AgentThinkingLevel }
    | { error: string; status: number }
  > {
    if (this.disposedSessions.has(sessionId) || !this.store.getMeta(sessionId)) {
      return { error: "会话不存在", status: 404 };
    }
    const resolved = this.catalog.resolveModel(providerId, modelId);
    if ("error" in resolved) {
      return { error: resolved.error, status: 400 };
    }
    const effectiveThinking = resolveEffectiveThinkingLevel({
      requested: thinking,
      configDefault: this.catalog.getConfig().default_thinking,
      model: resolved.meta,
    });

    let handle = this.liveSessions.get(sessionId);
    if (!handle) {
      const sm = this.store.openManager(sessionId);
      if (!sm) {
        return { error: "会话不存在", status: 404 };
      }

      // Mutable box read by tools, ResourceLoader & before_agent_start so mode/model switches take effect immediately
      const stateRef: { mode: AgentMode; vision: boolean; modelName: string } = {
        mode,
        vision: Boolean(resolved.meta.vision),
        modelName: resolved.meta.name || resolved.meta.id,
      };

      const taskCtx = { runtime: this.taskRuntime, sessionId };
      const skillCtx = {
        bundleDir: this.env.bundleDir,
        dataDir: this.env.dataDir,
        getMode: () => stateRef.mode,
      };
      const nativeTools: ToolDefinition[] = createNativeTools(
        this.flask,
        this.env.maxToolOutputChars,
        () => stateRef.vision,
        taskCtx,
        skillCtx
      );
      const uiTools: ToolDefinition[] = createUiTools(
        (callId, toolName, args, signal) =>
          this.dispatchUiTool(sessionId, callId, toolName, args, signal),
        (callId, req, signal) => this.dispatchQuestion(sessionId, callId, req, signal),
        taskCtx,
        this.env.maxToolOutputChars
      );
      const allCustomTools = [...nativeTools, ...uiTools];
      const nativeToolNames = allCustomTools.map((t) => t.name);
      // Override built-in bash & write tools while keeping both gated to bash mode via BASH_MODE_EXTRA_TOOLS.
      const managedBashTool = createManagedBashTool(
        this.taskRuntime,
        sessionId,
        this.env.maxToolOutputChars
      );
      const writeDiffTool = createWriteDiffTool(this.env.workspaceRoot);

      const guardExtension = this.buildGuardExtension(sessionId, sm, stateRef);
      const resourceLoader: ResourceLoader = {
        getExtensions: () => ({
          extensions: [guardExtension],
          errors: [],
          runtime: createExtensionRuntime(),
        }),
        getSkills: () => ({ skills: [], diagnostics: [] }),
        getPrompts: () => ({ prompts: [], diagnostics: [] }),
        getThemes: () => ({ themes: [], diagnostics: [] }),
        getAgentsFiles: () => ({
          agentsFiles: loadProjectContextFiles(this.env.dataDir, this.env.workspaceRoot),
        }),
        getSystemPrompt: () => STATIC_SYSTEM_PROMPT_PREAMBLE,
        getSystemPromptSource: () => undefined,
        getAppendSystemPrompt: () => [],
        getAppendSystemPromptSources: () => [],
        extendResources: () => {},
        reload: async () => {},
      };

      const cfg = this.catalog.getConfig();
      // Omit `tools` so ALL built-in tools (bash, read, edit, write, grep, find) are registered,
      // then restrict active tools via setActiveToolsByName().
      const { session } = await createAgentSession({
        cwd: this.env.workspaceRoot,
        agentDir: this.env.dataDir,
        model: resolved.model,
        thinkingLevel: toPiThinkingLevel(effectiveThinking),
        modelRuntime: this.catalog.getRuntime(),
        resourceLoader,
        sessionManager: sm,
        settingsManager: SettingsManager.inMemory({
          compaction: { enabled: cfg.auto_compaction !== false },
          retry: { enabled: true, maxRetries: 2 },
        }),
        customTools: [...allCustomTools, managedBashTool, writeDiffTool],
      });

      if (this.disposedSessions.has(sessionId) || !this.store.getMeta(sessionId)) {
        try {
          session.dispose();
        } catch {
          // ignore
        }
        return { error: "会话不存在", status: 404 };
      }

      handle = {
        session,
        sessionManager: sm,
        mode,
        nativeToolNames,
        modelVision: resolved.meta.vision,
        stateRef,
        lastUsedAt: Date.now(),
      };

      this.liveSessions.set(sessionId, handle);
      this.applyActiveMode(handle, mode);
    } else {
      handle.lastUsedAt = Date.now();
      handle.modelVision = resolved.meta.vision;
      handle.stateRef.vision = Boolean(resolved.meta.vision);
      handle.stateRef.modelName = resolved.meta.name || resolved.meta.id;
      this.applyActiveMode(handle, mode);
      handle.session.setAutoCompactionEnabled(this.catalog.getConfig().auto_compaction !== false);
      const curModel = handle.session.model as (Model<Api> & { thinkingLevelMap?: unknown }) | undefined;
      const nextModel = resolved.model as Model<Api> & { thinkingLevelMap?: unknown };
      const modelChanged =
        !curModel ||
        curModel.provider !== nextModel.provider ||
        curModel.id !== nextModel.id ||
        curModel.baseUrl !== nextModel.baseUrl ||
        curModel.api !== nextModel.api ||
        curModel.reasoning !== nextModel.reasoning ||
        curModel.contextWindow !== nextModel.contextWindow ||
        curModel.maxTokens !== nextModel.maxTokens ||
        JSON.stringify(curModel.thinkingLevelMap ?? null) !==
          JSON.stringify(nextModel.thinkingLevelMap ?? null);
      if (modelChanged) {
        try {
          await handle.session.setModel(nextModel);
        } catch (err) {
          runLog.debug`setModel failed, recreating session=${shortSessionId(sessionId)} error=${clipLogText(err instanceof Error ? err.message : String(err))}`;
          // Fallback: dispose and recreate if model switch requires fresh runtime binding
          this.disposeLiveHandle(sessionId, handle);
          return this.ensureLiveSession(sessionId, mode, providerId, modelId, thinking);
        }
        if (this.disposedSessions.has(sessionId) || !this.store.getMeta(sessionId)) {
          this.disposeLiveHandle(sessionId, handle);
          return { error: "会话不存在", status: 404 };
        }
      }
      const nextPiThinking = toPiThinkingLevel(effectiveThinking);
      if (handle.session.thinkingLevel !== nextPiThinking) {
        handle.session.setThinkingLevel(nextPiThinking);
      }
    }

    return {
      handle,
      modelVision: resolved.meta.vision,
      resolvedMeta: resolved.meta,
      thinking: effectiveThinking,
    };
  }

  refreshActiveSessionsConfig(): void {
    const autoCompaction = this.catalog.getConfig().auto_compaction !== false;
    for (const [sessionId, handle] of this.liveSessions.entries()) {
      try {
        this.applyActiveMode(handle, handle.mode);
        handle.session.setAutoCompactionEnabled(autoCompaction);
      } catch (err) {
        runLog.warning`failed to refresh active session config session=${shortSessionId(sessionId)} error=${clipLogText(err instanceof Error ? err.message : String(err))}`;
      }
    }
  }

  private applyActiveMode(handle: LiveSessionHandle, mode: AgentMode): void {
    handle.mode = mode;
    handle.stateRef.mode = mode;
    const allRegisteredNames = [...handle.nativeToolNames, ...BASH_MODE_EXTRA_TOOLS];
    const activeNames = resolveActiveToolNames(allRegisteredNames, mode, this.catalog.getConfig());
    handle.session.setActiveToolsByName(activeNames);
  }

  private buildGuardExtension(
    sessionId: string,
    sessionManager: SessionManager,
    stateRef: { mode: AgentMode; vision: boolean; modelName: string }
  ): Extension {
    const handlers = new Map<string, Array<(...args: unknown[]) => unknown>>();

    // Inject dynamic prompt sections and refresh whitelisted AGENTS.md before each run so Pi diffs
    // only changed sections while keeping the static preamble prefix cache-warm.
    handlers.set("before_agent_start", [
      async (rawEvent: unknown) => {
        const event = rawEvent as {
          systemPromptOptions?: {
            sections?: Record<string, string>;
            contextFiles?: Array<{ path: string; content: string }>;
          };
        };
        if (!event.systemPromptOptions) return undefined;
        const readSkillEnabled = isToolEnabledForMode(
          "read_skill",
          stateRef.mode,
          this.catalog.getConfig()
        );
        const dynamicSections = buildDynamicSections({
          mode: stateRef.mode,
          managedCloud: this.managedCloud,
          bundleDir: this.env.bundleDir,
          dataDir: this.env.dataDir,
          modelDisplayName: stateRef.modelName,
          vision: stateRef.vision,
          readSkillEnabled,
          logDiagnostics: true,
        });
        const nextSections: Record<string, string> = {
          ...(event.systemPromptOptions.sections ?? {}),
          mode_policy: dynamicSections.mode_policy,
        };
        if (dynamicSections.runtime_context) {
          nextSections.runtime_context = dynamicSections.runtime_context;
        } else {
          delete nextSections.runtime_context;
        }
        if (dynamicSections.available_skills) {
          nextSections.available_skills = dynamicSections.available_skills;
        } else {
          delete nextSections.available_skills;
        }
        event.systemPromptOptions.sections = nextSections;
        event.systemPromptOptions.contextFiles = loadProjectContextFiles(
          this.env.dataDir,
          this.env.workspaceRoot
        );
        return undefined;
      },
    ]);

    handlers.set("before_provider_request", [
      async () => {
        const run = this.runs.get(sessionId);
        if (run && !run.finished && !run.aborted) {
          this.clearProviderWaitTimer(run);
          const reqStart = Date.now();
          run.providerReqStartAt = reqStart;
          const sid = shortSessionId(sessionId);
          providerLog.info`request session=${sid} provider=${run.provider} model=${run.model}`;
          const timer = setInterval(() => {
            if (run.finished || run.aborted || run.providerReqStartAt !== reqStart) {
              clearInterval(timer);
              return;
            }
            providerLog.warning`waiting for upstream response session=${sid} provider=${run.provider} model=${run.model} elapsed=${formatDurationMs(Date.now() - reqStart)}`;
          }, PROVIDER_WAIT_LOG_INTERVAL_MS);
          timer.unref();
          run.providerWaitTimer = timer;
        }
        return undefined;
      },
    ]);

    handlers.set("after_provider_response", [
      async (rawEvent: unknown) => {
        const event = rawEvent as { status?: number };
        const run = this.runs.get(sessionId);
        if (!run) return undefined;
        const elapsed =
          run.providerReqStartAt !== null ? formatDurationMs(Date.now() - run.providerReqStartAt) : "-";
        this.clearProviderWaitTimer(run);
        const sid = shortSessionId(sessionId);
        const status = typeof event.status === "number" ? event.status : 0;
        if (status >= 500) {
          providerLog.error`response session=${sid} provider=${run.provider} model=${run.model} status=${status} elapsed=${elapsed}`;
        } else if (status >= 400) {
          providerLog.warning`response session=${sid} provider=${run.provider} model=${run.model} status=${status} elapsed=${elapsed}`;
        } else {
          providerLog.info`response session=${sid} provider=${run.provider} model=${run.model} status=${status} elapsed=${elapsed}`;
        }
        return undefined;
      },
    ]);

    handlers.set("tool_call", [
      async (rawEvent: unknown) => {
        const event = rawEvent as {
          toolName: string;
          toolCallId: string;
          input: Record<string, unknown>;
        };
        const run = this.runs.get(sessionId);
        if (!run || run.aborted) {
          return { block: true, reason: "Run aborted", terminate: true };
        }

        if (
          this.catalog.getConfig().bash_confirm !== false &&
          requiresConfirmation(event.toolName, event.input || {})
        ) {
          // Temporarily release takeover overlay while waiting for user confirmation
          this.setTakeover(run, false);
          const category = getToolCategory(event.toolName);
          const label = getToolLabel(event.toolName);
          const summary = describeToolAction(event.toolName, event.input || {});

          const decision = await new Promise<{ decision: "allow" | "deny"; reason?: string }>(
            (resolve) => {
              const pending: PendingConfirm = {
                callId: event.toolCallId,
                tool: event.toolName,
                label,
                category,
                args: event.input || {},
                summary,
                resolve,
              };
              run.pendingConfirmations.set(event.toolCallId, pending);
              this.confirmCallToSession.set(event.toolCallId, sessionId);
              this.emitEvent(run, "confirm_request", serializeConfirmSnapshot(pending) as unknown as Record<string, unknown>);
            }
          );

          if (run.aborted) {
            return { block: true, reason: "Run aborted by user", terminate: true };
          }
          if (decision.decision !== "allow") {
            run.deniedToolCallIds.add(event.toolCallId);
            // 通过 Pi 原生自定义元数据条目持久化结构化拒绝记录，避免刷新历史时靠错误文案猜状态
            sessionManager.appendCustomEntry(TOOL_DENIED_CUSTOM_TYPE, {
              call_id: event.toolCallId,
              tool: event.toolName,
              ...(decision.reason ? { reason: decision.reason } : {}),
            });
            return {
              block: true,
              reason: `User denied tool execution (${event.toolName})${decision.reason ? `: ${decision.reason}` : ""}`,
            };
          }
        }

        // Trigger takeover overlay ONLY for UI interactive/mutating tools
        if (isTakeoverTool(event.toolName)) {
          const summary = describeToolAction(event.toolName, event.input || {});
          this.setTakeover(run, true, summary, event.toolName, event.toolCallId);
        }

        return undefined;
      },
    ]);

    handlers.set("tool_result", [
      async (rawEvent: unknown) => {
        const event = rawEvent as {
          toolName?: string;
          content?: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
        };
        if (!Array.isArray(event.content)) return undefined;
        const limit =
          event.toolName === "read_skill"
            ? Math.max(this.env.maxToolOutputChars, MAX_SKILL_OUTPUT_CHARS)
            : this.env.maxToolOutputChars;
        let changed = false;
        const nextContent = event.content.map((part) => {
          if (part.type === "text" && typeof part.text === "string" && part.text.length > limit) {
            changed = true;
            return { ...part, text: truncateHeadTail(part.text, limit) };
          }
          return part;
        });
        return changed ? { content: nextContent } : undefined;
      },
    ]);

    return {
      path: "comfycarry:guard",
      resolvedPath: "comfycarry:guard",
      sourceInfo: { path: "comfycarry:guard", source: "inline", scope: "temporary", origin: "top-level" },
      handlers: handlers as Extension["handlers"],
      tools: new Map(),
      messageRenderers: new Map(),
      commands: new Map(),
      flags: new Map(),
      shortcuts: new Map(),
    };
  }

  private extractRetryPromptInput(
    entry: SessionEntry
  ): { text: string; images: ImageContent[] } | null {
    if (entry.type !== "message") return null;
    const msg = entry.message as unknown as Record<string, unknown>;
    if (msg?.role !== "user") return null;
    const content = msg.content;
    if (typeof content === "string") {
      return { text: content, images: [] };
    }
    if (!Array.isArray(content)) return null;
    const textParts: string[] = [];
    const images: ImageContent[] = [];
    for (const block of content as Array<Record<string, unknown>>) {
      if (!block || typeof block !== "object") continue;
      if (block.type === "text" && typeof block.text === "string") {
        textParts.push(block.text);
      } else if (block.type === "image" && typeof block.data === "string") {
        images.push({
          type: "image",
          data: block.data,
          mimeType: typeof block.mimeType === "string" && block.mimeType ? block.mimeType : "image/png",
        });
      }
    }
    return { text: textParts.join("\n"), images };
  }

  async submitMessage(
    sessionId: string,
    body: SubmitMessageBody
  ): Promise<{
    ok: boolean;
    status: number;
    code?: string;
    error?: string;
    result_status?: "started" | "queued";
    behavior?: "steer" | "followUp";
    run_id?: string;
    session_id?: string;
    queued?: SessionQueuedMessages;
  }> {
    const meta = this.store.getMeta(sessionId);
    if (!meta) {
      return { ok: false, status: 404, error: "会话不存在" };
    }
    if (this.isSessionCompacting(sessionId)) {
      return {
        ok: false,
        status: 409,
        code: "session_compacting",
        error: "会话正在压缩上下文，请稍候",
      };
    }
    if (this.pendingSessionOps.has(sessionId)) {
      return {
        ok: false,
        status: 409,
        code: "session_busy",
        error: "会话正在处理其他操作，请稍候重试",
      };
    }

    const connId = typeof body.conn_id === "string" ? body.conn_id.trim() : "";
    const liveConn = this.getLiveConnection(connId);
    const isRetry = Boolean(body.retry);
    const text = typeof body.text === "string" ? body.text.trim() : "";
    const images = normalizeImages(body.images);
    const attachments = normalizeAttachments(body.attachments);

    // Running session: queue via Pi native prompt(streamingBehavior) so template expansion rules match idle turns.
    const existingRun = this.runs.get(sessionId);
    if (existingRun && !existingRun.finished) {
      if (isRetry) {
        return { ok: false, status: 409, code: "session_running", error: "会话正在运行中，无法重试" };
      }
      if (
        existingRun.ownerConnId &&
        connId &&
        existingRun.ownerConnId !== connId &&
        this.getLiveConnection(existingRun.ownerConnId)
      ) {
        return {
          ok: false,
          status: 409,
          code: "session_in_use",
          error: "该会话正在其他窗口运行中",
        };
      }
      if (!existingRun.ownerConnId && liveConn) {
        existingRun.ownerConnId = liveConn.id;
        this.flushLiveInteractiveState(existingRun, liveConn.res);
      }
      const handle = this.liveSessions.get(sessionId);
      if (!handle) {
        return { ok: false, status: 409, code: "session_busy", error: "会话正在初始化，请稍候重试" };
      }
      if (!text && images.length === 0 && attachments.length === 0) {
        return { ok: false, status: 400, error: "消息内容不能为空" };
      }
      if (images.length > 0 && !handle.modelVision) {
        const m = handle.session.model;
        const modelLabel = m ? `${m.provider}/${m.id}` : sessionId;
        return {
          ok: false,
          status: 400,
          error: `当前模型 (${modelLabel}) 不支持视觉图片输入，请切换支持视觉的模型或移除图片附件后重试。`,
        };
      }
      handle.lastUsedAt = Date.now();
      const effectiveText = buildUserPromptText(
        text,
        attachments,
        body.turn_context,
        this.env.workspaceRoot
      );
      const behavior = normalizeQueueMode(body.behavior, this.catalog.getConfig().queue_mode);
      const record: QueuedItemRecord = {
        id: `q_${Date.now().toString(36)}_${++this.queueItemSeq}`,
        kind: behavior,
        displayText: text,
        effectiveText,
        images,
        attachments,
      };
      const existingShadow = this.shadowQueues.get(sessionId) ?? [];
      existingShadow.push(record);
      this.shadowQueues.set(sessionId, existingShadow);
      try {
        if (handle.session.isStreaming) {
          await handle.session.prompt(effectiveText, {
            ...(images.length > 0 ? { images } : {}),
            streamingBehavior: behavior,
            expandPromptTemplates: false,
          });
        } else if (behavior === "followUp") {
          await handle.session.followUp(effectiveText, images.length > 0 ? images : undefined);
        } else {
          await handle.session.steer(effectiveText, images.length > 0 ? images : undefined);
        }
      } catch (err) {
        const idx = existingShadow.indexOf(record);
        if (idx >= 0) existingShadow.splice(idx, 1);
        if (existingShadow.length === 0) this.shadowQueues.delete(sessionId);
        throw err;
      }
      return {
        ok: true,
        status: 200,
        result_status: "queued",
        behavior,
        run_id: existingRun.runId,
        session_id: sessionId,
        queued: this.getQueuedMessages(sessionId, handle.session),
      };
    }

    if (!isRetry && !text && images.length === 0 && attachments.length === 0) {
      return { ok: false, status: 400, error: "消息内容不能为空" };
    }
    let promptText = buildUserPromptText(
      text,
      attachments,
      body.turn_context,
      this.env.workspaceRoot
    );
    let promptImages = images;

    const cfg = this.catalog.getConfig();
    const mode = normalizeMode(body.mode, normalizeMode(meta.mode, cfg.default_mode));
    const explicitProvider = typeof body.provider === "string" ? body.provider.trim() : "";
    const explicitModel = typeof body.model === "string" ? body.model.trim() : "";
    const provider = explicitProvider || meta.provider.trim();
    const model = explicitModel || meta.model.trim();

    let requestedThinking: AgentDefaultThinking | undefined;
    if (isConcreteThinkingLevel(body.thinking)) {
      requestedThinking = body.thinking.trim();
    } else if (body.thinking === "" || body.thinking === "auto") {
      requestedThinking = "auto";
    } else {
      const modelChanged =
        !meta.provider ||
        !meta.model ||
        (Boolean(explicitProvider) && explicitProvider !== meta.provider) ||
        (Boolean(explicitModel) && explicitModel !== meta.model);
      requestedThinking = modelChanged ? undefined : meta.thinking;
    }

    this.pendingSessionOps.add(sessionId);
    let ensured: Awaited<ReturnType<RunManager["ensureLiveSession"]>>;
    let run: ActiveRun;
    let isFirstTurn = false;
    try {
      ensured = await this.ensureLiveSession(
        sessionId,
        mode,
        provider,
        model,
        requestedThinking
      );
      if ("error" in ensured) {
        return { ok: false, status: ensured.status, error: ensured.error };
      }
      const effectiveThinking = ensured.thinking;
      const effectiveProvider = ensured.resolvedMeta.provider || ensured.handle.session.model?.provider || provider;
      const effectiveModel = ensured.resolvedMeta.id || ensured.handle.session.model?.id || model;

      if (promptImages.length > 0 && !ensured.modelVision) {
        return {
          ok: false,
          status: 400,
          error: `当前模型 (${effectiveProvider}/${effectiveModel}) 不支持视觉图片输入，请切换支持视觉的模型或移除图片附件后重试。`,
        };
      }

      if (isRetry) {
        const sm = ensured.handle.sessionManager;
        const session = ensured.handle.session;
        const branch = sm.getBranch();
        let targetUserEntry: SessionEntry | null = null;
        for (let i = branch.length - 1; i >= 0; i--) {
          const entry = branch[i];
          if (entry?.type !== "message") continue;
          const msg = entry.message as unknown as Record<string, unknown>;
          const role = typeof msg?.role === "string" ? msg.role : "";
          const stopReason = typeof msg?.stopReason === "string" ? msg.stopReason : "";
          if (role === "assistant") {
            if (stopReason !== "error" && stopReason !== "aborted") {
              break;
            }
            // Walk back from the failed/aborted assistant message to the originating user message.
            for (let j = i - 1; j >= 0; j--) {
              const prev = branch[j];
              if (prev?.type === "message" && (prev.message as unknown as Record<string, unknown>)?.role === "user") {
                targetUserEntry = prev;
                break;
              }
            }
            break;
          }
          if (role === "user") {
            targetUserEntry = entry;
            break;
          }
          break;
        }
        const retryInput = targetUserEntry ? this.extractRetryPromptInput(targetUserEntry) : null;
        if (!targetUserEntry || !retryInput) {
          return {
            ok: false,
            status: 400,
            error: "当前没有可重试的失败或中断消息",
          };
        }
        if (retryInput.images.length > 0 && !ensured.modelVision) {
          return {
            ok: false,
            status: 400,
            error: `当前模型 (${effectiveProvider}/${effectiveModel}) 不支持视觉图片输入，请切换支持视觉的模型或移除图片附件后重试。`,
          };
        }
        // Rewind to before the user entry so session.prompt() runs the full AgentSession lifecycle cleanly.
        if (targetUserEntry.parentId) {
          sm.branch(targetUserEntry.parentId);
        } else {
          sm.resetLeaf();
        }
        session.refreshContext();
        promptText = retryInput.text;
        promptImages = retryInput.images;
      }

      // Persist session overrides and auto-title
      this.store.updateMeta(sessionId, {
        mode,
        provider: effectiveProvider,
        model: effectiveModel,
        thinking: effectiveThinking,
        leaf_id: ensured.handle.sessionManager.getLeafId(),
      });
      if (!isRetry) {
        this.store.touch(sessionId, text);
      }

      if (this.disposedSessions.has(sessionId) || !this.store.getMeta(sessionId)) {
        this.disposeLiveHandle(sessionId, ensured.handle);
        return { ok: false, status: 404, error: "会话不存在" };
      }

      this.disposePreviousRun(sessionId);

      const priorBranchMessages = serializeBranchMessages(ensured.handle.sessionManager.getBranch());
      isFirstTurn = !priorBranchMessages.some((m) => m.role === "user");

      run = createActiveRun({
        sessionId,
        provider: effectiveProvider,
        model: effectiveModel,
        initialUserDelivered: false,
        ownerConnId: liveConn ? liveConn.id : null,
      });
      this.runs.set(sessionId, run);
      this.emitSessionStatus(sessionId);

      this.emitEvent(run, "run_start", {
        mode,
        provider: effectiveProvider,
        model: effectiveModel,
        thinking: effectiveThinking,
      });
      runLog.info`started session=${shortSessionId(sessionId)} mode=${mode} provider=${effectiveProvider} model=${effectiveModel} thinking=${effectiveThinking}${isRetry ? " retry=true" : ""}`;
    } finally {
      this.releaseSessionOp(sessionId);
    }

    const session = ensured.handle.session;
    const sm = ensured.handle.sessionManager;
    const unsub = session.subscribe((ev: AgentSessionEvent) => {
      this.handleSessionEvent(run, session, sm, ev);
    });

    if (isFirstTurn) {
      const metaNow = this.store.getMeta(run.sessionId);
      const titleSeed = (text || (attachments.length > 0 ? "图片处理" : "请分析这张图片。")).trim();
      if (metaNow && !metaNow.title_customized && titleSeed) {
        void this.generateSessionTitleAsync(run.sessionId, session.model, titleSeed);
      }
    }

    void (async () => {
      try {
        await session.prompt(promptText, {
          ...(promptImages.length > 0 ? { images: promptImages } : {}),
          expandPromptTemplates: false,
        });
      } catch (err) {
        run.promptError = true;
        const msg = err instanceof Error ? err.message : String(err);
        if (!run.aborted) {
          runLog.error`prompt failed session=${shortSessionId(sessionId)} error=${clipLogText(msg)}`;
          this.emitEvent(run, "run_error", {
            error: msg,
          });
        }
      } finally {
        unsub();
        this.finalizeRun(run, session, sm);
      }
    })();

    return {
      ok: true,
      status: 200,
      result_status: "started",
      run_id: run.runId,
      session_id: sessionId,
    };
  }

  private resolveModelContextWindow(meta?: SessionMeta, session?: AgentSession): number {
    const liveCw = session?.model?.contextWindow;
    if (typeof liveCw === "number" && Number.isFinite(liveCw) && liveCw > 0) {
      return liveCw;
    }
    const catalogMeta = this.catalog.resolveDefaultModelMeta(meta?.provider, meta?.model);
    if (
      catalogMeta &&
      typeof catalogMeta.context_window === "number" &&
      Number.isFinite(catalogMeta.context_window) &&
      catalogMeta.context_window > 0
    ) {
      return catalogMeta.context_window;
    }
    return AGENT_MODEL_DEFAULTS.context_window;
  }

  private getContextUsageSnapshot(
    meta: SessionMeta | undefined,
    sm: SessionManager,
    session?: AgentSession
  ): SessionContextUsage {
    const fallbackCw = this.resolveModelContextWindow(meta, session);

    let stats: SessionUsageStats | undefined;
    if (session) {
      try {
        const s = session.getSessionStats();
        stats = {
          input_tokens: Number(s.tokens?.input) || 0,
          output_tokens: Number(s.tokens?.output) || 0,
          cache_read_tokens: Number(s.tokens?.cacheRead) || 0,
          cache_write_tokens: Number(s.tokens?.cacheWrite) || 0,
          total_cost: Number(s.cost) || 0,
          message_count: Number(s.totalMessages) || 0,
          tool_call_count: Number(s.toolCalls) || 0,
        };
      } catch (err) {
        runLog.debug`live session stats fallback session=${shortSessionId(meta?.id || "")} error=${clipLogText(err instanceof Error ? err.message : String(err))}`;
      }
    }
    if (!stats) {
      try {
        stats = computeStatsFromEntries(sm.getEntries());
      } catch (err) {
        runLog.debug`entry stats computation failed session=${shortSessionId(meta?.id || "")} error=${clipLogText(err instanceof Error ? err.message : String(err))}`;
        stats = emptyUsageStats();
      }
    }

    const liveMetrics = meta?.id ? this.lastTurnMetrics.get(meta.id) : undefined;
    let perfMetrics = liveMetrics;
    if (!perfMetrics) {
      try {
        perfMetrics = computeLastTurnMetricsFromEntries(sm.getBranch());
      } catch (err) {
        runLog.debug`turn metrics computation failed session=${shortSessionId(meta?.id || "")} error=${clipLogText(err instanceof Error ? err.message : String(err))}`;
        perfMetrics = undefined;
      }
    }
    if (perfMetrics) {
      if (perfMetrics.ttft_ms !== undefined) stats.ttft_ms = perfMetrics.ttft_ms;
      if (perfMetrics.tokens_per_second !== undefined) stats.tokens_per_second = perfMetrics.tokens_per_second;
      if (perfMetrics.duration_ms !== undefined) stats.duration_ms = perfMetrics.duration_ms;
    }

    if (session) {
      try {
        const cu = session.getContextUsage();
        const contextWindow =
          cu && typeof cu.contextWindow === "number" && Number.isFinite(cu.contextWindow) && cu.contextWindow > 0
            ? cu.contextWindow
            : fallbackCw;
        if (cu && typeof cu.tokens === "number" && Number.isFinite(cu.tokens)) {
          const tokens = Math.max(0, Math.round(cu.tokens));
          const percent =
            typeof cu.percent === "number" && Number.isFinite(cu.percent)
              ? Math.round(cu.percent * 100) / 100
              : roundPercent(tokens, contextWindow);
          return { tokens, context_window: contextWindow, percent, stats };
        }
        // After compaction (before next assistant reply), pi returns tokens: null; estimate from projection.
        const tokens = estimateTokensFromManager(sm);
        return {
          tokens,
          context_window: contextWindow,
          percent: roundPercent(tokens, contextWindow),
          stats,
        };
      } catch (err) {
        runLog.debug`live context usage fallback session=${shortSessionId(meta?.id || "")} error=${clipLogText(err instanceof Error ? err.message : String(err))}`;
      }
    }

    const tokens = estimateTokensFromManager(sm);
    return {
      tokens,
      context_window: fallbackCw,
      percent: roundPercent(tokens, fallbackCw),
      stats,
    };
  }

  private reconcileShadowQueue(sessionId: string, steeringLen: number, followUpLen: number): QueuedItemRecord[] {
    const list = this.shadowQueues.get(sessionId);
    if (!list || list.length === 0) return [];
    let curSteer = list.filter((x) => x.kind === "steer").length;
    let curFollow = list.filter((x) => x.kind === "followUp").length;
    const next: QueuedItemRecord[] = [];
    for (const item of list) {
      if (item.kind === "steer" && curSteer > steeringLen) {
        curSteer -= 1;
        continue;
      }
      if (item.kind === "followUp" && curFollow > followUpLen) {
        curFollow -= 1;
        continue;
      }
      next.push(item);
    }
    if (next.length === 0) {
      this.shadowQueues.delete(sessionId);
    } else {
      this.shadowQueues.set(sessionId, next);
    }
    return next;
  }

  private serializeQueuePayload(
    sessionId: string,
    steering: string[],
    followUp: string[]
  ): SessionQueuedMessages {
    const reconciled = this.reconcileShadowQueue(sessionId, steering.length, followUp.length);
    const items = reconciled.map((item) => {
      const imageCount = item.attachments.length + item.images.length;
      return {
        id: item.id,
        kind: item.kind,
        text: item.displayText,
        ...(imageCount > 0 ? { image_count: imageCount } : {}),
      };
    });
    return {
      steering,
      follow_up: followUp,
      items,
    };
  }

  private getQueuedMessages(sessionId: string, session?: AgentSession): SessionQueuedMessages {
    if (!session) {
      return { steering: [], follow_up: [], items: [] };
    }
    try {
      const steering = Array.from(session.getSteeringMessages()).map((m) => stripTurnContextBlock(m));
      const followUp = Array.from(session.getFollowUpMessages()).map((m) => stripTurnContextBlock(m));
      return this.serializeQueuePayload(sessionId, steering, followUp);
    } catch {
      return { steering: [], follow_up: [], items: [] };
    }
  }

  // AgentSession.clearQueue() clears all agent queues including system custom messages
  // (e.g. bg_task_finish notifications); preserve and restore those when rebuilding user queues.
  private clearUserQueuesPreservingCustom(session: AgentSession): void {
    const agent = session.agent as unknown as {
      steeringQueue?: { peek?: () => unknown[] };
      followUpQueue?: { peek?: () => unknown[] };
      steer?: (msg: unknown) => void;
      followUp?: (msg: unknown) => void;
    };
    const isCustom = (m: unknown): boolean =>
      Boolean(m && typeof m === "object" && (m as { role?: unknown }).role === "custom");
    const customSteering = (agent.steeringQueue?.peek?.() ?? []).filter(isCustom);
    const customFollowUp = (agent.followUpQueue?.peek?.() ?? []).filter(isCustom);
    session.clearQueue();
    for (const msg of customSteering) agent.steer?.(msg);
    for (const msg of customFollowUp) agent.followUp?.(msg);
  }

  private async rebuildSessionQueues(sessionId: string, handle: LiveSessionHandle, remaining: QueuedItemRecord[]): Promise<void> {
    this.rebuildingQueueSessions.add(sessionId);
    try {
      this.clearUserQueuesPreservingCustom(handle.session);
      const internal = handle.session as unknown as {
        _queueSteer?: (text: string, images?: ImageContent[]) => Promise<void> | void;
        _queueFollowUp?: (text: string, images?: ImageContent[]) => Promise<void> | void;
      };
      for (const item of remaining) {
        const imgs = item.images.length > 0 ? item.images : undefined;
        if (item.kind === "followUp") {
          if (typeof internal._queueFollowUp === "function") {
            await internal._queueFollowUp(item.effectiveText, imgs);
          } else {
            await handle.session.followUp(item.effectiveText, imgs);
          }
        } else {
          if (typeof internal._queueSteer === "function") {
            await internal._queueSteer(item.effectiveText, imgs);
          } else {
            await handle.session.steer(item.effectiveText, imgs);
          }
        }
      }
      if (remaining.length === 0) {
        this.shadowQueues.delete(sessionId);
      } else {
        this.shadowQueues.set(sessionId, remaining);
      }
    } finally {
      this.rebuildingQueueSessions.delete(sessionId);
    }
    const run = this.runs.get(sessionId);
    if (run && !run.finished) {
      const payload = this.getQueuedMessages(sessionId, handle.session);
      this.emitEvent(run, "queue_update", payload as unknown as Record<string, unknown>);
    }
  }

  private emitContextUsage(run: ActiveRun, session: AgentSession, sm: SessionManager): void {
    const snapshot = this.getContextUsageSnapshot(this.store.getMeta(run.sessionId), sm, session);
    this.emitEvent(run, "context_usage", snapshot as unknown as Record<string, unknown>);
  }

  private handleSessionEvent(
    run: ActiveRun,
    session: AgentSession,
    sm: SessionManager,
    ev: AgentSessionEvent
  ): void {
    if (ev.type === "agent_start") {
      this.scheduleDrainPendingWakeups(run.sessionId);
      return;
    }
    if (ev.type === "message_start") {
      const msg = ev.message as unknown as Record<string, unknown>;
      if (msg?.role === "assistant") {
        // Clear wait timer defensively for transports that don't emit after_provider_response.
        this.clearProviderWaitTimer(run);
        // pi-ai stamps message.timestamp before the HTTP request begins, whereas message_start fires after response headers arrive.
        const msgTs =
          typeof msg.timestamp === "number" && Number.isFinite(msg.timestamp) && msg.timestamp > 0
            ? msg.timestamp
            : Date.now();
        run.assistantTurnStartAt = msgTs;
        run.assistantFirstTokenAt = null;
        run.thinkingStartedAt = null;
        run.thinkingDurationMs = 0;
        return;
      }
      if (msg?.role === "user") {
        if (!run.initialUserDelivered) {
          run.initialUserDelivered = true;
        } else {
          const { text, images } = extractUserMessageContent(msg.content);
          this.emitEvent(run, "user_message", {
            text,
            ...(images.length > 0 ? { images } : {}),
          });
        }
      }
      return;
    }

    if (ev.type === "message_update") {
      const ame = ev.assistantMessageEvent;
      if (
        run.assistantFirstTokenAt === null &&
        (ame.type === "text_delta" ||
          ame.type === "thinking_delta" ||
          ame.type === "toolcall_delta")
      ) {
        run.assistantFirstTokenAt = Date.now();
      }
      if (ame.type === "thinking_start") {
        if (run.thinkingStartedAt === null) {
          run.thinkingStartedAt = Date.now();
        }
      } else if (ame.type === "thinking_delta") {
        if (run.thinkingStartedAt === null) {
          run.thinkingStartedAt = Date.now();
        }
        this.emitEvent(run, "thinking_delta", { delta: ame.delta });
      } else if (ame.type === "thinking_end") {
        if (run.thinkingStartedAt !== null) {
          run.thinkingDurationMs += Math.max(1, Date.now() - run.thinkingStartedAt);
          run.thinkingStartedAt = null;
        }
      } else if (ame.type === "text_delta") {
        if (run.thinkingStartedAt !== null) {
          run.thinkingDurationMs += Math.max(1, Date.now() - run.thinkingStartedAt);
          run.thinkingStartedAt = null;
        }
        this.emitEvent(run, "text_delta", { delta: ame.delta });
      } else if (ame.type === "toolcall_start" || ame.type === "toolcall_delta") {
        if (run.thinkingStartedAt !== null) {
          run.thinkingDurationMs += Math.max(1, Date.now() - run.thinkingStartedAt);
          run.thinkingStartedAt = null;
        }
      }
      return;
    }

    if (ev.type === "compaction_start") {
      runLog.info`compaction started session=${shortSessionId(run.sessionId)} reason=${ev.reason || "auto"}`;
      this.emitEvent(run, "compaction_start", {
        ...(ev.reason ? { reason: ev.reason } : {}),
      });
      return;
    }

    if (ev.type === "compaction_end") {
      const sid = shortSessionId(run.sessionId);
      if (ev.errorMessage || ev.aborted) {
        runLog.warning`compaction ended session=${sid} aborted=${Boolean(ev.aborted)} error=${clipLogText(ev.errorMessage || "none")}`;
      } else {
        runLog.info`compaction finished session=${sid} tokens_before=${ev.result?.tokensBefore ?? "-"}`;
      }
      this.emitEvent(run, "compaction_end", {
        ...(ev.reason ? { reason: ev.reason } : {}),
        aborted: Boolean(ev.aborted),
        will_retry: Boolean(ev.willRetry),
        ...(ev.result?.tokensBefore !== undefined ? { tokens_before: ev.result.tokensBefore } : {}),
        ...(typeof ev.result?.summary === "string" ? { summary: ev.result.summary } : {}),
        ...(ev.errorMessage ? { error_message: ev.errorMessage } : {}),
      });
      run.persistedSeq = Math.max(run.persistedSeq, run.seq);
      this.emitContextUsage(run, session, sm);
      return;
    }

    if (ev.type === "auto_retry_start") {
      retryLog.warning`retrying session=${shortSessionId(run.sessionId)} attempt=${ev.attempt}/${ev.maxAttempts} delay=${ev.delayMs ?? 0}ms error=${clipLogText(ev.errorMessage || "unknown")}`;
      const delayMs = ev.delayMs;
      run.retryInfo = {
        attempt: ev.attempt,
        max_attempts: ev.maxAttempts,
        ...(delayMs !== undefined ? { delay_ms: delayMs, next: Date.now() + delayMs } : {}),
        ...(ev.errorMessage ? { error_message: ev.errorMessage } : {}),
      };
      this.emitSessionStatus(run.sessionId);
      this.emitEvent(run, "auto_retry_start", {
        attempt: ev.attempt,
        max_attempts: ev.maxAttempts,
        ...(delayMs !== undefined ? { delay_ms: delayMs, next: run.retryInfo.next } : {}),
        ...(ev.errorMessage ? { error_message: ev.errorMessage } : {}),
      });
      return;
    }

    if (ev.type === "auto_retry_end") {
      const sid = shortSessionId(run.sessionId);
      run.retryInfo = undefined;
      this.emitSessionStatus(run.sessionId);
      if (ev.success) {
        retryLog.info`retry succeeded session=${sid} attempt=${ev.attempt}`;
      } else {
        retryLog.error`retry exhausted session=${sid} attempt=${ev.attempt} error=${clipLogText(ev.finalError || "unknown")}`;
      }
      this.emitEvent(run, "auto_retry_end", {
        success: Boolean(ev.success),
        attempt: ev.attempt,
        ...(ev.finalError ? { final_error: ev.finalError } : {}),
      });
      return;
    }

    if (ev.type === "queue_update") {
      if (this.rebuildingQueueSessions.has(run.sessionId)) return;
      let steering: string[] = [];
      let followUp: string[] = [];
      try {
        steering = Array.from(session.getSteeringMessages()).map((m) => stripTurnContextBlock(m));
        followUp = Array.from(session.getFollowUpMessages()).map((m) => stripTurnContextBlock(m));
      } catch {
        steering = Array.isArray(ev.steering)
          ? Array.from(ev.steering).map((m) => stripTurnContextBlock(String(m)))
          : [];
        followUp = Array.isArray(ev.followUp)
          ? Array.from(ev.followUp).map((m) => stripTurnContextBlock(String(m)))
          : [];
      }
      const payload = this.serializeQueuePayload(run.sessionId, steering, followUp);
      this.emitEvent(run, "queue_update", payload as unknown as Record<string, unknown>);
      return;
    }

    if (ev.type === "tool_execution_start") {
      const argsObj =
        ev.args && typeof ev.args === "object" ? (ev.args as Record<string, unknown>) : {};
      run.toolStartTimes.set(ev.toolCallId, Date.now());
      run.toolCallArgs.set(ev.toolCallId, argsObj);
      this.emitEvent(run, "tool_start", {
        call_id: ev.toolCallId,
        tool: ev.toolName,
        label: getToolLabel(ev.toolName),
        category: getToolCategory(ev.toolName),
        arguments: argsObj,
      });
      return;
    }

    if (ev.type === "tool_execution_update") {
      const partial = ev.partialResult as { content?: Array<{ type: string; text?: string }> } | undefined;
      const text = Array.isArray(partial?.content)
        ? partial.content
            .filter((c) => c.type === "text" && typeof c.text === "string")
            .map((c) => c.text)
            .join("")
        : "";
      this.emitEvent(run, "tool_update", {
        call_id: ev.toolCallId,
        tool: ev.toolName,
        text: truncateHeadTail(text, 2000),
      });
      return;
    }

    if (ev.type === "tool_execution_end") {
      const started = run.toolStartTimes.get(ev.toolCallId);
      run.toolStartTimes.delete(ev.toolCallId);
      const callArgs = run.toolCallArgs.get(ev.toolCallId) ?? {};
      run.toolCallArgs.delete(ev.toolCallId);
      const durationMs = started ? Date.now() - started : undefined;
      const resultObj = ev.result as
        | {
            content?: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
            details?: unknown;
          }
        | undefined;
      const textParts: string[] = [];
      const images: Array<{ data: string; mime_type: string }> = [];
      if (Array.isArray(resultObj?.content)) {
        for (const c of resultObj.content) {
          if (c.type === "text" && typeof c.text === "string") {
            textParts.push(c.text);
          } else if (c.type === "image" && typeof c.data === "string") {
            images.push({ data: c.data, mime_type: c.mimeType || "image/png" });
          }
        }
      }
      const resultText = truncateHeadTail(textParts.join("\n"), 4000);
      const isError = Boolean(ev.isError);
      const wasDenied = run.deniedToolCallIds.delete(ev.toolCallId);
      const denied = isError && wasDenied;
      const detailsRec =
        resultObj?.details && typeof resultObj.details === "object"
          ? (resultObj.details as Record<string, unknown>)
          : null;
      const isBackground = Boolean(detailsRec?.background === true && typeof detailsRec?.task_id === "string");
      const bgTaskId = isBackground ? String(detailsRec!.task_id) : undefined;
      const fileDiff = extractFileDiff({
        toolName: ev.toolName,
        args: callArgs,
        details: resultObj?.details,
        isError,
      });
      const resultSummary = extractToolResultSummary(
        ev.toolName,
        callArgs,
        resultObj?.details,
        isError
      );
      const sid = shortSessionId(run.sessionId);
      const dur = durationMs !== undefined ? formatDurationMs(durationMs) : "-";
      if (denied) {
        toolLog.info`denied session=${sid} tool=${ev.toolName} duration=${dur}`;
      } else if (isError) {
        toolLog.warning`failed session=${sid} tool=${ev.toolName} duration=${dur} error=${clipLogText(resultText || "error")}`;
      } else if (ev.toolName !== "ask_user" && durationMs !== undefined && durationMs >= SLOW_TOOL_LOG_MS) {
        toolLog.info`slow session=${sid} tool=${ev.toolName} duration=${dur}`;
      } else {
        toolLog.debug`ok session=${sid} tool=${ev.toolName} duration=${dur}`;
      }
      this.emitEvent(run, "tool_end", {
        call_id: ev.toolCallId,
        tool: ev.toolName,
        label: getToolLabel(ev.toolName),
        category: getToolCategory(ev.toolName),
        is_error: isError,
        denied,
        result: resultText,
        ...(isBackground ? { background: true, task_id: bgTaskId } : {}),
        ...(images.length > 0 ? { images } : {}),
        ...(fileDiff ? { file_diff: fileDiff } : {}),
        ...(resultSummary ? { result_summary: resultSummary } : {}),
        ...(durationMs !== undefined ? { duration_ms: durationMs } : {}),
      });
      if (shouldRefreshViewsForToolDetails(resultObj?.details, isError)) {
        const refreshScopes = getToolRefreshScopes(ev.toolName, callArgs);
        if (refreshScopes.length > 0) {
          this.emitEvent(run, "view_refresh", {
            scopes: [...refreshScopes],
            tool: ev.toolName,
            call_id: ev.toolCallId,
          });
        }
      }
      return;
    }

    if (ev.type === "message_end") {
      const msg = ev.message as unknown as Record<string, unknown>;
      const isUserMessage = msg?.role === "user";
      if (msg?.role === "assistant") {
        const stopReason = typeof msg.stopReason === "string" ? msg.stopReason : "";
        const errorMessage = typeof msg.errorMessage === "string" ? msg.errorMessage : "";
        run.lastAssistantStopReason = stopReason;
        if (stopReason !== "error" && stopReason !== "aborted") {
          const startAt =
            run.assistantTurnStartAt ??
            (typeof msg.timestamp === "number" && Number.isFinite(msg.timestamp) && msg.timestamp > 0
              ? msg.timestamp
              : null);
          const rawDuration =
            typeof msg.durationMs === "number" && Number.isFinite(msg.durationMs) && msg.durationMs > 0
              ? Math.round(msg.durationMs)
              : startAt !== null
                ? Math.max(0, Date.now() - startAt)
                : undefined;
          let ttftMs =
            startAt !== null && run.assistantFirstTokenAt !== null
              ? Math.max(0, Math.round(run.assistantFirstTokenAt - startAt))
              : undefined;
          if (ttftMs !== undefined && rawDuration !== undefined && ttftMs > rawDuration) {
            ttftMs = rawDuration;
          }
          const usageObj =
            msg.usage && typeof msg.usage === "object"
              ? (msg.usage as Record<string, unknown>)
              : null;
          const outputTokens = usageObj ? Number(usageObj.output) : 0;
          let tps: number | undefined;
          if (Number.isFinite(outputTokens) && outputTokens > 0) {
            const decodeMs =
              rawDuration !== undefined && ttftMs !== undefined
                ? rawDuration - ttftMs
                : undefined;
            const denomMs =
              decodeMs !== undefined && decodeMs >= 100
                ? decodeMs
                : rawDuration !== undefined && rawDuration >= 50
                  ? rawDuration
                  : undefined;
            if (denomMs !== undefined) {
              tps = Math.round((outputTokens / (denomMs / 1000)) * 10) / 10;
            }
          }
          if (ttftMs !== undefined || tps !== undefined || rawDuration !== undefined) {
            this.lastTurnMetrics.set(run.sessionId, {
              ...(ttftMs !== undefined ? { ttft_ms: ttftMs } : {}),
              ...(tps !== undefined ? { tokens_per_second: tps } : {}),
              ...(rawDuration !== undefined ? { duration_ms: rawDuration } : {}),
            });
          }
        }
        run.assistantTurnStartAt = null;
        run.assistantFirstTokenAt = null;
        if (stopReason === "error" && errorMessage) {
          runLog.error`assistant error session=${shortSessionId(run.sessionId)} error=${clipLogText(errorMessage)}`;
          this.emitEvent(run, "run_error", { error: errorMessage });
        }
        const content = Array.isArray(msg.content) ? (msg.content as Array<Record<string, unknown>>) : [];
        const text = content
          .filter((c) => c.type === "text" && typeof c.text === "string")
          .map((c) => c.text)
          .join("");
        const thinking = content
          .filter((c) => c.type === "thinking" && typeof c.thinking === "string")
          .map((c) => c.thinking)
          .join("");
        if (run.thinkingStartedAt !== null) {
          run.thinkingDurationMs += Math.max(1, Date.now() - run.thinkingStartedAt);
          run.thinkingStartedAt = null;
        }
        const finalThinkingDurationMs = thinking && run.thinkingDurationMs > 0 ? run.thinkingDurationMs : undefined;
        run.thinkingDurationMs = 0;
        this.emitEvent(run, "message_complete", {
          role: "assistant",
          text,
          ...(thinking ? { thinking } : {}),
          ...(finalThinkingDurationMs !== undefined ? { thinking_duration_ms: finalThinkingDurationMs } : {}),
          stop_reason: stopReason,
        });
        const seqAtEnd = run.seq;
        queueMicrotask(() => {
          if (finalThinkingDurationMs !== undefined) {
            try {
              const leaf = sm.getLeafEntry();
              if (leaf?.type === "message" && leaf.message.role === "assistant") {
                sm.appendCustomEntry(THINKING_META_CUSTOM_TYPE, {
                  entry_id: leaf.id,
                  duration_ms: finalThinkingDurationMs,
                });
              }
            } catch {
              // ignore non-critical thinking duration persistence failure
            }
          }
          run.persistedSeq = Math.max(run.persistedSeq, seqAtEnd, run.seq);
          if (!run.finished) {
            this.emitContextUsage(run, session, sm);
          }
        });
        return;
      }
      // AgentSession persists message_end to SessionManager synchronously right after notifying listeners.
      const seqAtEnd = run.seq;
      queueMicrotask(() => {
        if (isUserMessage && !run.finished) {
          const leaf = sm.getLeafEntry();
          if (leaf?.type === "message" && leaf.message.role === "user") {
            this.emitEvent(run, "user_entry", { entry_id: leaf.id });
          }
        }
        run.persistedSeq = Math.max(run.persistedSeq, seqAtEnd, run.seq);
        if (!run.finished) {
          this.emitContextUsage(run, session, sm);
        }
      });
    }
  }

  private clearProviderWaitTimer(run: ActiveRun): void {
    if (run.providerWaitTimer) {
      clearInterval(run.providerWaitTimer);
      run.providerWaitTimer = undefined;
    }
    run.providerReqStartAt = null;
  }

  private finalizeRun(run: ActiveRun, session: AgentSession, sm: SessionManager): void {
    if (run.finished) return;
    run.finished = true;
    run.endedAt = Date.now();
    this.clearProviderWaitTimer(run);

    const totalDur = formatDurationMs(run.endedAt - run.startedAt);
    const sid = shortSessionId(run.sessionId);
    const stop = run.aborted ? "aborted" : run.lastAssistantStopReason || (run.promptError ? "error" : "done");
    const lastMetrics = this.lastTurnMetrics.get(run.sessionId);
    const ttftPart = lastMetrics?.ttft_ms !== undefined ? ` ttft=${formatDurationMs(lastMetrics.ttft_ms)}` : "";
    if (run.aborted) {
      runLog.warning`finished session=${sid} stop=aborted duration=${totalDur}`;
    } else if (run.promptError || run.lastAssistantStopReason === "error") {
      runLog.error`finished session=${sid} stop=${stop} duration=${totalDur}${ttftPart}`;
    } else {
      runLog.info`finished session=${sid} stop=${stop} duration=${totalDur}${ttftPart}`;
    }

    // Release takeover overlay unconditionally
    this.setTakeover(run, false);

    // Clean any dangling pending UI calls, confirmations, or questions
    this.clearPendingInteractions(run, "Run ended");

    this.shadowQueues.delete(run.sessionId);
    this.store.syncSessionState(run.sessionId, sm, { touch: true });
    const handle = this.liveSessions.get(run.sessionId);
    if (handle) {
      handle.lastUsedAt = Date.now();
    }

    this.emitContextUsage(run, session, sm);

    run.retryInfo = undefined;
    this.emitEvent(run, "run_end", {
      aborted: run.aborted,
      leaf_id: sm.getLeafId(),
    });
    run.persistedSeq = run.seq;
    run.ownerConnId = null;
    this.emitSessionStatus(run.sessionId);

    const retentionMs = this.finishedRunRetentionMs;
    if (Number.isFinite(retentionMs) && retentionMs >= 0) {
      run.cleanupTimer = setTimeout(() => {
        if (this.runs.get(run.sessionId) === run && run.finished) {
          this.runs.delete(run.sessionId);
        }
      }, retentionMs);
      run.cleanupTimer.unref();
    }

    if (!this.disposedSessions.has(run.sessionId)) {
      this.scheduleDrainPendingWakeups(run.sessionId);
    }
  }

  cancelTitleGeneration(sessionId: string): void {
    const controller = this.titleGenAborts.get(sessionId);
    if (controller) {
      controller.abort();
      this.titleGenAborts.delete(sessionId);
    }
  }

  appendSessionInfo(sessionId: string, title: string): void {
    const trimmed = title.trim();
    if (!trimmed) return;
    try {
      const handle = this.liveSessions.get(sessionId);
      const sm = handle ? handle.sessionManager : this.store.openManager(sessionId);
      if (sm) {
        sm.appendSessionInfo(trimmed);
        this.store.updateLeafId(sessionId, sm.getLeafId());
      }
    } catch (err) {
      runLog.warning`failed to sync session title to jsonl session=${shortSessionId(sessionId)} error=${clipLogText(err instanceof Error ? err.message : String(err))}`;
    }
  }

  private async generateSessionTitleAsync(
    sessionId: string,
    sessionModel: Model<Api> | undefined,
    userText: string
  ): Promise<void> {
    const existingController = this.titleGenAborts.get(sessionId);
    if (existingController) {
      existingController.abort();
    }
    const controller = new AbortController();
    this.titleGenAborts.set(sessionId, controller);

    try {
      const metaBefore = this.store.getMeta(sessionId);
      if (!metaBefore || metaBefore.title_customized) return;

      let targetModel = sessionModel;
      if (!targetModel) {
        const resolved = this.catalog.resolveModel(metaBefore.provider, metaBefore.model);
        if (!("error" in resolved)) {
          targetModel = resolved.model;
        }
      }
      if (!targetModel) return;

      const titleContext = {
        systemPrompt: TITLE_GENERATION_SYSTEM_PROMPT,
        messages: [
          {
            role: "user" as const,
            content: [{ type: "text" as const, text: buildTitleMessagePrompt(userText) }],
            timestamp: Date.now(),
          },
        ],
      };

      const attemptTitle = async (reasoning?: "minimal" | "low"): Promise<string> => {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(TITLE_TIMEOUT_MS)]);
        const result = await this.catalog.getRuntime().completeSimple(
          targetModel,
          titleContext,
          {
            maxTokens: TITLE_MAX_TOKENS,
            ...(reasoning ? { reasoning } : {}),
            signal,
          }
        );
        if (controller.signal.aborted || result.stopReason === "error" || result.stopReason === "aborted") {
          return "";
        }
        return extractTitleFromAssistantContent(result.content);
      };

      let generatedTitle = await attemptTitle();
      // Reasoning-only models may reject disabled thinking or exhaust output budget; fall back once to minimal reasoning.
      if (!generatedTitle && !controller.signal.aborted && targetModel.reasoning) {
        const fallbackLevel = targetModel.thinkingLevelMap?.minimal === null ? "low" : "minimal";
        generatedTitle = await attemptTitle(fallbackLevel);
      }
      if (!generatedTitle || controller.signal.aborted) return;

      // Re-check right before committing in case user manually renamed or deleted session during LLM call
      const latestMeta = this.store.getMeta(sessionId);
      if (!latestMeta || latestMeta.title_customized) return;

      const updated = this.store.setAutoGeneratedTitle(sessionId, generatedTitle);
      if (!updated) return;

      this.appendSessionInfo(sessionId, updated.title);

      this.broadcastGlobalEvent("session_title_updated", {
        session_id: sessionId,
        title: updated.title,
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        runLog.warning`title generation failed session=${shortSessionId(sessionId)} error=${clipLogText(err instanceof Error ? err.message : String(err))}`;
      }
    } finally {
      if (this.titleGenAborts.get(sessionId) === controller) {
        this.titleGenAborts.delete(sessionId);
      }
    }
  }

  async abort(sessionId: string): Promise<{ ok: boolean; status: number; aborted: boolean; error?: string }> {
    if (!this.store.getMeta(sessionId)) {
      return { ok: false, status: 404, aborted: false, error: "会话不存在" };
    }
    // Clear pre-abort queued wakeups so an explicit user stop leaves the session quietly idle.
    this.pendingWakeupsBySession.delete(sessionId);

    const handle = this.liveSessions.get(sessionId);
    if (this.compactingSessions.has(sessionId)) {
      if (handle) {
        try {
          handle.session.abortCompaction();
        } catch {
          // ignore
        }
      }
      return { ok: true, status: 200, aborted: true };
    }

    const run = this.runs.get(sessionId);
    if (!run || run.finished) {
      return { ok: true, status: 200, aborted: false };
    }
    run.aborted = true;
    this.clearProviderWaitTimer(run);
    runLog.warning`abort requested session=${shortSessionId(sessionId)}`;
    this.setTakeover(run, false);

    // Immediately reject pending UI tools and confirmations so any suspended tool unblocks
    this.clearPendingInteractions(run, "Run aborted by user");

    this.shadowQueues.delete(sessionId);
    if (handle) {
      try {
        handle.session.clearQueue();
      } catch {
        // ignore
      }
      try {
        await handle.session.abort();
      } catch {
        // ignore
      }
      this.finalizeRun(run, handle.session, handle.sessionManager);
    }
    return { ok: true, status: 200, aborted: true };
  }

  clearQueue(sessionId: string): {
    ok: boolean;
    status: number;
    error?: string;
    queued?: SessionQueuedMessages;
  } {
    const meta = this.store.getMeta(sessionId);
    if (!meta) {
      return { ok: false, status: 404, error: "会话不存在" };
    }
    this.shadowQueues.delete(sessionId);
    const handle = this.liveSessions.get(sessionId);
    if (handle) {
      const run = this.runs.get(sessionId);
      const seqBefore = run?.seq ?? 0;
      this.clearUserQueuesPreservingCustom(handle.session);
      if (run && !run.finished && run.seq === seqBefore) {
        this.emitEvent(run, "queue_update", { steering: [], follow_up: [], items: [] });
      }
    }
    return {
      ok: true,
      status: 200,
      queued: { steering: [], follow_up: [], items: [] },
    };
  }

  async removeQueueItem(
    sessionId: string,
    itemId: string
  ): Promise<
    | {
        ok: true;
        status: 200;
        removed: {
          text: string;
          images: EditorRestoredImage[];
        };
        queued: SessionQueuedMessages;
      }
    | { ok: false; status: number; error: string }
  > {
    const handle = this.liveSessions.get(sessionId);
    if (!handle || !this.isSessionRunning(sessionId)) {
      return { ok: false, status: 409, error: "当前会话未在运行中" };
    }
    const steeringLen = handle.session.getSteeringMessages().length;
    const followUpLen = handle.session.getFollowUpMessages().length;
    const current = this.reconcileShadowQueue(sessionId, steeringLen, followUpLen);
    const idx = current.findIndex((item) => item.id === itemId);
    if (idx < 0) {
      return { ok: false, status: 404, error: "该排队消息已发送或不存在" };
    }
    const [removed] = current.splice(idx, 1);
    await this.rebuildSessionQueues(sessionId, handle, current);

    const restoredImages: EditorRestoredImage[] = [
      ...removed.attachments.map(buildRestoredAttachmentImage),
      ...removed.images.map((img) => ({
        data: img.data,
        mime_type: img.mimeType || "image/png",
      })),
    ];

    return {
      ok: true,
      status: 200,
      removed: {
        text: removed.displayText,
        images: restoredImages,
      },
      queued: this.getQueuedMessages(sessionId, handle.session),
    };
  }

  async promoteQueueItem(
    sessionId: string,
    itemId: string
  ): Promise<
    | { ok: true; status: 200; queued: SessionQueuedMessages }
    | { ok: false; status: number; error: string }
  > {
    const handle = this.liveSessions.get(sessionId);
    if (!handle || !this.isSessionRunning(sessionId)) {
      return { ok: false, status: 409, error: "当前会话未在运行中" };
    }
    const steeringLen = handle.session.getSteeringMessages().length;
    const followUpLen = handle.session.getFollowUpMessages().length;
    const current = this.reconcileShadowQueue(sessionId, steeringLen, followUpLen);
    const target = current.find((item) => item.id === itemId);
    if (!target) {
      return { ok: false, status: 404, error: "该排队消息已发送或不存在" };
    }
    if (target.kind !== "steer") {
      target.kind = "steer";
      await this.rebuildSessionQueues(sessionId, handle, current);
    }
    return {
      ok: true,
      status: 200,
      queued: this.getQueuedMessages(sessionId, handle.session),
    };
  }

  async compactSession(
    sessionId: string,
    customInstructions?: string
  ): Promise<
    | {
        ok: true;
        status: 202;
        session_id: string;
        session_status: "compacting";
      }
    | { ok: false; status: number; code?: string; error: string }
  > {
    const meta = this.store.getMeta(sessionId);
    if (!meta) {
      return { ok: false, status: 404, error: "会话不存在" };
    }
    if (this.isSessionRunning(sessionId)) {
      return {
        ok: false,
        status: 409,
        code: "session_running",
        error: "会话正在运行中，请等待结束或先停止后再压缩上下文",
      };
    }
    if (this.isSessionCompacting(sessionId)) {
      return {
        ok: false,
        status: 409,
        code: "session_compacting",
        error: "会话正在压缩上下文，请稍候",
      };
    }
    if (this.pendingSessionOps.has(sessionId)) {
      return {
        ok: false,
        status: 409,
        code: "session_busy",
        error: "会话正在处理其他操作，请稍候",
      };
    }

    this.pendingSessionOps.add(sessionId);
    let ensured: Awaited<ReturnType<RunManager["ensureLiveSession"]>>;
    try {
      const cfg = this.catalog.getConfig();
      const mode = normalizeMode(meta.mode, cfg.default_mode);
      ensured = await this.ensureLiveSession(
        sessionId,
        mode,
        meta.provider,
        meta.model,
        meta.thinking
      );
      if ("error" in ensured) {
        return { ok: false, status: ensured.status, error: ensured.error };
      }
      if (this.disposedSessions.has(sessionId) || !this.store.getMeta(sessionId)) {
        this.disposeLiveHandle(sessionId, ensured.handle);
        return { ok: false, status: 404, error: "会话不存在" };
      }
      this.compactingSessions.add(sessionId);
      this.emitSessionStatus(sessionId);
      this.broadcastGlobalEvent("compaction_start", {
        session_id: sessionId,
        reason: "manual",
      });
    } finally {
      this.releaseSessionOp(sessionId);
    }

    const instructions = typeof customInstructions === "string" ? customInstructions.trim() : "";
    const handle = ensured.handle;
    void (async () => {
      let nativeAborted: boolean | undefined;
      const unsub = handle.session.subscribe((ev: AgentSessionEvent) => {
        if (ev.type === "compaction_end") {
          nativeAborted = Boolean(ev.aborted);
        }
      });
      try {
        const result = await handle.session.compact(instructions || undefined);
        handle.lastUsedAt = Date.now();
        const sm = handle.sessionManager;
        const latestMeta = this.store.syncSessionState(sessionId, sm, { touch: true }) || meta;
        const contextUsage = this.getContextUsageSnapshot(latestMeta, sm, handle.session);
        this.broadcastGlobalEvent("compaction_end", {
          session_id: sessionId,
          reason: "manual",
          aborted: Boolean(nativeAborted),
          leaf_id: sm.getLeafId(),
          context_usage: contextUsage,
          ...(result?.tokensBefore !== undefined ? { tokens_before: result.tokensBefore } : {}),
          ...(typeof result?.summary === "string" ? { summary: result.summary } : {}),
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const aborted = nativeAborted === true;
        runLog.warning`manual compaction ended session=${shortSessionId(sessionId)} aborted=${aborted} error=${clipLogText(message)}`;
        this.broadcastGlobalEvent("compaction_end", {
          session_id: sessionId,
          reason: "manual",
          aborted,
          error_message: message || "压缩上下文失败",
        });
      } finally {
        unsub();
        this.compactingSessions.delete(sessionId);
        this.emitSessionStatus(sessionId);
        if (!this.disposedSessions.has(sessionId)) {
          this.scheduleDrainPendingWakeups(sessionId);
        }
      }
    })();

    return {
      ok: true,
      status: 202,
      session_id: sessionId,
      session_status: "compacting",
    };
  }

  private extractRollbackEditorDraft(
    entry: ReturnType<SessionManager["getEntry"]>
  ): {
    text: string;
    images: EditorRestoredImage[];
  } | undefined {
    if (!entry) return undefined;
    const raw = entry as unknown as Record<string, unknown>;
    let content: unknown;
    if (raw.type === "message") {
      const msg = raw.message as Record<string, unknown> | undefined;
      if (msg?.role !== "user") return undefined;
      content = msg.content;
    } else if (raw.type === "custom_message") {
      content = raw.content;
    } else {
      return undefined;
    }
    const extracted = extractUserMessageContent(content);
    let text = extracted.text;
    // Strip synthetic placeholder text injected when the user originally sent attachments without caption.
    if (
      extracted.images.length > 0 &&
      (text === "请查看我上传的图片。" || text === "请查看我上传的附件。" || text === "请分析这张图片。")
    ) {
      text = "";
    }
    return { text, images: extracted.images.map(buildRestoredMessageImage) };
  }

  private disposeLiveHandle(sessionId: string, handle: LiveSessionHandle): void {
    try {
      handle.session.dispose();
    } catch {
      // ignore
    }
    if (this.liveSessions.get(sessionId) === handle) {
      this.liveSessions.delete(sessionId);
    }
  }

  async navigateTree(
    sessionId: string,
    targetId: string,
    abortRunning = true,
    action: NavigateTreeAction = "switch_branch"
  ): Promise<
    | {
        ok: true;
        leaf_id: string | null;
        prev_leaf_id: string | null;
        messages: ReturnType<typeof serializeBranchMessages>;
        tree: ReturnType<typeof buildTreeResponse>;
        context_usage: SessionContextUsage;
        editor_text?: string;
        editor_images?: EditorRestoredImage[];
      }
    | { ok: false; status: number; code?: string; error: string }
  > {
    const meta = this.store.getMeta(sessionId);
    if (!meta) {
      return { ok: false, status: 404, error: "会话不存在" };
    }
    if (this.isSessionCompacting(sessionId)) {
      return { ok: false, status: 409, code: "session_compacting", error: "会话正在压缩上下文，请稍候" };
    }
    if (this.pendingSessionOps.has(sessionId)) {
      return { ok: false, status: 409, code: "session_busy", error: "会话正在忙碌中，请稍候" };
    }
    if (this.isSessionRunning(sessionId) && !abortRunning) {
      return { ok: false, status: 409, code: "session_running", error: "会话正在运行中，请先停止再切换版本节点" };
    }

    // Hold session lock across abort() so concurrent submitMessage/compact cannot slip in before navigateTree runs.
    this.pendingSessionOps.add(sessionId);
    try {
      if (this.isSessionRunning(sessionId)) {
        await this.abort(sessionId);
      }
      const handle = this.liveSessions.get(sessionId);
      const sm = handle ? handle.sessionManager : this.store.openManager(sessionId);
      if (!sm) {
        return { ok: false, status: 404, error: "会话不存在" };
      }

      if (handle) {
        try {
          handle.session.clearQueue();
        } catch {
          // ignore
        }
      }

      const prevLeafId = sm.getLeafId();
      const entry = sm.getEntry(targetId);
      if (!entry) {
        return { ok: false, status: 404, error: `未找到目标节点 ${targetId}` };
      }

      let editorDraft:
        | {
            text: string;
            images: EditorRestoredImage[];
          }
        | undefined;

      if (action === "edit_user") {
        const draft = this.extractRollbackEditorDraft(entry);
        if (draft === undefined) {
          return { ok: false, status: 400, error: "只能撤回并重新编辑用户消息节点" };
        }
        editorDraft = draft;
        if (entry.parentId === null) {
          sm.resetLeaf();
        } else {
          sm.branch(entry.parentId);
        }
      } else if (prevLeafId === targetId) {
        const tree = buildTreeResponse(sm);
        return {
          ok: true,
          leaf_id: tree.leaf_id,
          prev_leaf_id: prevLeafId,
          messages: serializeBranchMessages(sm.getBranch(), sm.getEntries()),
          tree,
          context_usage: this.getContextUsageSnapshot(meta, sm, handle?.session),
        };
      } else {
        sm.branch(targetId);
      }

      if (handle) {
        handle.session.refreshContext();
        handle.lastUsedAt = Date.now();
      }

      this.lastTurnMetrics.delete(sessionId);
      const latestMeta = this.store.syncSessionState(sessionId, sm, { touch: true }) || meta;
      const tree = buildTreeResponse(sm);
      return {
        ok: true,
        leaf_id: tree.leaf_id,
        prev_leaf_id: prevLeafId,
        messages: serializeBranchMessages(sm.getBranch(), sm.getEntries()),
        tree,
        context_usage: this.getContextUsageSnapshot(latestMeta, sm, handle?.session),
        ...(editorDraft !== undefined ? { editor_text: editorDraft.text } : {}),
        ...(editorDraft && editorDraft.images.length > 0 ? { editor_images: editorDraft.images } : {}),
      };
    } finally {
      this.releaseSessionOp(sessionId);
    }
  }

  getSessionDetail(sessionId: string, connId?: string) {
    const meta = this.store.getMeta(sessionId);
    if (!meta) return undefined;
    const handle = this.liveSessions.get(sessionId);
    if (handle) {
      handle.lastUsedAt = Date.now();
    }
    const sm = handle ? handle.sessionManager : this.store.openManager(sessionId);
    if (!sm) return undefined;
    const activeRun = this.runs.get(sessionId);
    const status = this.getSessionStatus(sessionId);
    const running = status === "running";
    const cleanConnId = (connId || "").trim();
    const inUseByOther = Boolean(
      running &&
        activeRun?.ownerConnId &&
        activeRun.ownerConnId !== cleanConnId &&
        this.getLiveConnection(activeRun.ownerConnId)
    );
    const pendingConfirmations: PendingConfirmationSnapshot[] =
      running && activeRun
        ? Array.from(activeRun.pendingConfirmations.values()).map(serializeConfirmSnapshot)
        : [];
    const pendingQuestions: PendingQuestionSnapshot[] =
      running && activeRun
        ? Array.from(activeRun.pendingQuestions.values()).map(serializeQuestionSnapshot)
        : [];
    const takeover: TakeoverSnapshot | null =
      running && activeRun ? serializeTakeoverSnapshot(activeRun) : null;

    const tree = buildTreeResponse(sm);
    return {
      ...meta,
      status,
      running,
      ...(running && activeRun?.retryInfo ? { retry_info: activeRun.retryInfo } : {}),
      in_use_by_other: inUseByOther,
      last_seq: running && activeRun ? activeRun.persistedSeq : 0,
      leaf_id: tree.leaf_id,
      messages: serializeBranchMessages(sm.getBranch(), sm.getEntries()),
      tree,
      context_usage: this.getContextUsageSnapshot(meta, sm, handle?.session),
      queued: this.getQueuedMessages(sessionId, handle?.session),
      active_tasks: this.taskRuntime.listActiveTasks(sessionId),
      pending_confirmations: pendingConfirmations,
      pending_questions: pendingQuestions,
      ...(takeover ? { takeover } : {}),
    };
  }

  getSessionTree(sessionId: string) {
    const handle = this.liveSessions.get(sessionId);
    const sm = handle ? handle.sessionManager : this.store.openManager(sessionId);
    if (!sm) return undefined;
    return buildTreeResponse(sm);
  }

  async disposeSession(sessionId: string): Promise<void> {
    this.disposedSessions.add(sessionId);
    this.pendingWakeupsBySession.delete(sessionId);
    this.taskRuntime.cancelSessionTasks(sessionId);
    const titleAbort = this.titleGenAborts.get(sessionId);
    if (titleAbort) {
      titleAbort.abort();
      this.titleGenAborts.delete(sessionId);
    }
    if (this.isSessionRunning(sessionId) || this.compactingSessions.has(sessionId)) {
      await this.abort(sessionId);
    }
    this.compactingSessions.delete(sessionId);
    const existingRun = this.runs.get(sessionId);
    if (existingRun) {
      if (existingRun.cleanupTimer) {
        clearTimeout(existingRun.cleanupTimer);
        existingRun.cleanupTimer = undefined;
      }
      existingRun.ownerConnId = null;
    }
    const handle = this.liveSessions.get(sessionId);
    if (handle) {
      this.disposeLiveHandle(sessionId, handle);
    }
    this.runs.delete(sessionId);
    this.lastTurnMetrics.delete(sessionId);
    this.shadowQueues.delete(sessionId);
  }

  async shutdownAll(): Promise<void> {
    this.pendingWakeupsBySession.clear();
    this.disposedSessions.clear();
    this.compactingSessions.clear();
    this.taskRuntime.dispose();
    for (const conn of Array.from(this.connections.values())) {
      clearInterval(conn.heartbeatTimer);
      try {
        if (!conn.res.writableEnded && !conn.res.destroyed) conn.res.end();
      } catch {
        // ignore
      }
    }
    this.connections.clear();
    if (this.idleSweepTimer) {
      clearInterval(this.idleSweepTimer);
      this.idleSweepTimer = undefined;
    }
    for (const ac of this.titleGenAborts.values()) {
      ac.abort();
    }
    this.titleGenAborts.clear();
    await Promise.allSettled(
      Array.from(this.runs.keys()).map(async (sessionId) => {
        await this.abort(sessionId);
        const run = this.runs.get(sessionId);
        if (run) {
          if (run.cleanupTimer) {
            clearTimeout(run.cleanupTimer);
            run.cleanupTimer = undefined;
          }
          run.ownerConnId = null;
        }
      })
    );
    this.runs.clear();
    for (const handle of this.liveSessions.values()) {
      try {
        handle.session.dispose();
      } catch {
        // ignore
      }
    }
    this.liveSessions.clear();
  }
}
