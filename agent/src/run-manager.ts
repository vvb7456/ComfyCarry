import crypto from "node:crypto";
import type { ServerResponse } from "node:http";
import {
  AgentSession,
  calculateContextTokens,
  createAgentSession,
  createBashToolDefinition,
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
import type { CatalogService } from "./catalog.js";
import { normalizeMode, normalizeQueueMode, type RuntimeEnv } from "./config.js";
import { FlaskClient, truncateHeadTail } from "./flask-client.js";
import { resolveSystemPrompt } from "./prompts.js";
import {
  buildTreeResponse,
  serializeBranchMessages,
  type SessionStore,
} from "./session-store.js";
import { getToolLabel, resolveActiveToolNames } from "./tools/metadata.js";
import { createNativeTools } from "./tools/native-tools.js";
import {
  BASH_MODE_EXTRA_TOOLS,
  describeToolAction,
  getToolCategory,
  isMutatingTool,
  isTakeoverTool,
} from "./tools/permissions.js";
import {
  isConcreteThinkingLevel,
  resolveEffectiveThinkingLevel,
  toPiThinkingLevel,
} from "./thinking.js";
import { createUiTools } from "./tools/ui-tools.js";
import type {
  AgentDefaultThinking,
  AgentMode,
  AgentSseEnvelope,
  AgentThinkingLevel,
  CatalogModel,
  RunInputImage,
  RunRequestBody,
  SessionContextUsage,
  SessionMeta,
  SessionQueuedMessages,
  SessionUsageStats,
} from "./types.js";

const BASH_STRIPPED_ENV_VARS: readonly string[] = [
  "AGENT_INTERNAL_TOKEN",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SESSION_TOKEN",
  "PROVISIONING_TOKEN",
  "MANAGEMENT_API_KEY",
  "CF_TUNNEL_TOKEN",
  "CF_API_TOKEN",
];

export function sanitizeBashEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const sanitized: NodeJS.ProcessEnv = { ...env };
  for (const key of BASH_STRIPPED_ENV_VARS) {
    delete sanitized[key];
  }
  return sanitized;
}

const TRANSIENT_INTERACTIVE_EVENTS = new Set<string>([
  "ui_tool_call",
  "confirm_request",
  "takeover_state",
]);

const NON_IDEMPOTENT_UI_TOOLS = new Set<string>([
  "ui_generate_submit",
]);

const SSE_KEEPALIVE_INTERVAL_MS = 5_000;
const DEFAULT_FINISHED_RUN_RETENTION_MS = 90_000;
const DEFAULT_LIVE_SESSION_IDLE_TTL_MS = 30 * 60 * 1000;
const TITLE_SSE_GRACE_MS = 500;

interface PendingUiCall {
  callId: string;
  sessionId: string;
  tool: string;
  args: Record<string, unknown>;
  dispatched: boolean;
  resolve: (res: { ok: boolean; result?: unknown; error?: string }) => void;
  timeoutTimer: NodeJS.Timeout;
  graceTimer?: NodeJS.Timeout;
  cleanupAbort?: () => void;
}

interface PendingConfirm {
  callId: string;
  sessionId: string;
  tool: string;
  label: string;
  category: string;
  args: Record<string, unknown>;
  summary: string;
  resolve: (res: { decision: "allow" | "deny"; reason?: string }) => void;
}

interface SseSubscriber {
  res: ServerResponse;
  keepaliveTimer: NodeJS.Timeout;
}

interface ActiveRun {
  runId: string;
  sessionId: string;
  seq: number;
  persistedSeq: number;
  events: AgentSseEnvelope[];
  subscriber: SseSubscriber | null;
  pendingUiCalls: Map<string, PendingUiCall>;
  pendingConfirmations: Map<string, PendingConfirm>;
  toolStartTimes: Map<string, number>;
  takeoverActive: boolean;
  takeoverSummary: string;
  takeoverTool: string;
  takeoverCallId: string;
  assistantTurnStartAt: number | null;
  assistantFirstTokenAt: number | null;
  initialUserDelivered: boolean;
  isFirstTurn: boolean;
  initialUserText: string;
  titleGenStarted: boolean;
  titlePromise?: Promise<void>;
  closeSubscribersTimer?: NodeJS.Timeout;
  closeSubscribers?: () => void;
  cleanupTimer?: NodeJS.Timeout;
  promptError: boolean;
  lastAssistantStopReason: string;
  aborted: boolean;
  finished: boolean;
  endedAt?: number;
}

const TITLE_GENERATION_SYSTEM_PROMPT = [
  "Generate an ultra-short conversation title based on the user's message and assistant's reply.",
  "Rules:",
  "- Output ONLY the title text, nothing else.",
  "- Follow the exact language of the user's message.",
  "- Keep length to 8-18 characters (or 3-7 words for English).",
  '- No quotes, no brackets, no markdown, no prefixes like "Title:" or "标题：", and no trailing period or punctuation.',
].join("\n");

function sanitizeGeneratedTitle(raw: string): string {
  const firstLine = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return "";
  let cleaned = firstLine
    .replace(/^(?:标题|会话标题|对话标题|title|session title)\s*[:：\-—]\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
  let prev = "";
  while (cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned
      .replace(/^[\s"'`“”‘’《》【】「」*#_]+/, "")
      .replace(/[\s"'`“”‘’《》【】「」*#_]+$/, "")
      .replace(/[。．.!！?？；;：:,，、]+$/, "")
      .trim();
  }
  if (cleaned.length > 60) {
    cleaned = cleaned.slice(0, 60).trim();
  }
  return cleaned;
}

function emptyUsageStats(): SessionUsageStats {
  return {
    input_tokens: 0,
    output_tokens: 0,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    total_cost: 0,
    message_count: 0,
    tool_call_count: 0,
  };
}

function addRawUsage(target: SessionUsageStats, rawUsage: unknown): void {
  if (!rawUsage || typeof rawUsage !== "object") return;
  const u = rawUsage as Record<string, unknown>;
  const input = Number(u.input);
  const output = Number(u.output);
  const cacheRead = Number(u.cacheRead);
  const cacheWrite = Number(u.cacheWrite);
  const costObj = u.cost && typeof u.cost === "object" ? (u.cost as Record<string, unknown>) : undefined;
  const costTotal = Number(costObj?.total);
  if (Number.isFinite(input)) target.input_tokens += input;
  if (Number.isFinite(output)) target.output_tokens += output;
  if (Number.isFinite(cacheRead)) target.cache_read_tokens += cacheRead;
  if (Number.isFinite(cacheWrite)) target.cache_write_tokens += cacheWrite;
  if (Number.isFinite(costTotal)) target.total_cost += costTotal;
}

function computeStatsFromEntries(entries: SessionEntry[]): SessionUsageStats {
  const stats = emptyUsageStats();
  for (const entry of entries) {
    const rawEntry = entry as unknown as Record<string, unknown>;
    if (entry.type === "usage") {
      addRawUsage(stats, rawEntry.usage);
    } else if ((entry.type === "branch_summary" || entry.type === "compaction") && rawEntry.usage) {
      addRawUsage(stats, rawEntry.usage);
    }
    if (entry.type !== "message") continue;
    stats.message_count += 1;
    const msg = (entry as SessionMessageEntry).message as unknown as Record<string, unknown>;
    if (!msg || typeof msg !== "object") continue;
    if (msg.role === "toolResult" && msg.usage) {
      addRawUsage(stats, msg.usage);
    } else if (msg.role === "assistant") {
      if (Array.isArray(msg.content)) {
        for (const part of msg.content) {
          if (part && typeof part === "object" && (part as Record<string, unknown>).type === "toolCall") {
            stats.tool_call_count += 1;
          }
        }
      }
      addRawUsage(stats, msg.usage);
    }
  }
  return stats;
}

interface TurnPerformanceMetrics {
  ttft_ms?: number;
  tokens_per_second?: number;
  duration_ms?: number;
}

function computeLastTurnMetricsFromEntries(entries: SessionEntry[]): TurnPerformanceMetrics | undefined {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    if (entry.type !== "message") continue;
    const msg = (entry as SessionMessageEntry).message as unknown as Record<string, unknown>;
    if (!msg || msg.role !== "assistant") continue;
    const stopReason = typeof msg.stopReason === "string" ? msg.stopReason : "";
    if (stopReason === "error" || stopReason === "aborted") continue;
    const rawDuration = typeof msg.durationMs === "number" && Number.isFinite(msg.durationMs) && msg.durationMs > 0
      ? Math.round(msg.durationMs)
      : undefined;
    const usageObj = msg.usage && typeof msg.usage === "object"
      ? (msg.usage as Record<string, unknown>)
      : null;
    const outputTokens = usageObj ? Number(usageObj.output) : 0;
    const tps =
      rawDuration !== undefined && rawDuration >= 50 && Number.isFinite(outputTokens) && outputTokens > 0
        ? Math.round((outputTokens / (rawDuration / 1000)) * 10) / 10
        : undefined;
    if (rawDuration !== undefined || tps !== undefined) {
      return {
        ...(tps !== undefined ? { tokens_per_second: tps } : {}),
        ...(rawDuration !== undefined ? { duration_ms: rawDuration } : {}),
      };
    }
    return undefined;
  }
  return undefined;
}

function roundPercent(tokens: number, contextWindow: number): number {
  if (!Number.isFinite(tokens) || !Number.isFinite(contextWindow) || contextWindow <= 0) {
    return 0;
  }
  return Math.round(((tokens / contextWindow) * 100) * 100) / 100;
}

function estimateTokensFromManager(sm: SessionManager): number {
  try {
    const branch = sm.getBranch();
    const projection = sm.buildSessionProjection();
    if (!projection.messages || projection.messages.length === 0) {
      return 0;
    }

    const latestCompaction = getLatestCompactionEntry(branch);
    let invalidatingIdx = latestCompaction
      ? branch.findIndex((e) => e.id === latestCompaction.id)
      : -1;
    for (let i = branch.length - 1; i > invalidatingIdx; i--) {
      if (branch[i].type === "context_edit") {
        invalidatingIdx = i;
        break;
      }
    }

    for (let i = branch.length - 1; i > invalidatingIdx; i--) {
      const entry = branch[i];
      if (entry.type !== "message") continue;
      const msg = (entry as SessionMessageEntry).message as unknown as Record<string, unknown>;
      if (
        msg?.role === "assistant" &&
        msg.stopReason !== "aborted" &&
        msg.stopReason !== "error" &&
        msg.usage &&
        typeof msg.usage === "object"
      ) {
        const usageTokens = calculateContextTokens(msg.usage as Parameters<typeof calculateContextTokens>[0]);
        if (usageTokens > 0) {
          let trailing = 0;
          for (let j = i + 1; j < branch.length; j++) {
            const after = branch[j];
            if (after.type === "message") {
              trailing += estimateTokens((after as SessionMessageEntry).message);
            }
          }
          return Math.max(0, Math.round(usageTokens + trailing));
        }
      }
    }

    let estimated = 0;
    for (const msg of projection.messages) {
      estimated += estimateTokens(msg);
    }
    return Math.max(0, Math.round(estimated));
  } catch {
    return 0;
  }
}

interface LiveSessionHandle {
  sessionId: string;
  session: AgentSession;
  sessionManager: SessionManager;
  mode: AgentMode;
  nativeToolNames: string[];
  modelVision: boolean;
  lastUsedAt: number;
}

function writeSseFrame(res: ServerResponse, envelope: AgentSseEnvelope): void {
  if (res.writableEnded || res.destroyed) return;
  try {
    res.write(
      `id: ${envelope.seq}\nevent: ${envelope.event}\ndata: ${JSON.stringify(envelope.data)}\n\n`
    );
  } catch {
    // Client closed socket
  }
}

// Re-delivered pending interactive state intentionally omits `id:` and `seq` so clients do not drop it as <= lastSeq.
function writeEphemeralSseFrame(
  res: ServerResponse,
  event: string,
  data: Record<string, unknown>
): void {
  if (res.writableEnded || res.destroyed) return;
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch {
    // Client closed socket
  }
}

export function initSseResponse(res: ServerResponse): void {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
}

function normalizeImages(images?: RunInputImage[]): ImageContent[] {
  if (!Array.isArray(images)) return [];
  const out: ImageContent[] = [];
  for (const img of images) {
    if (!img || typeof img.data !== "string" || !img.data.trim()) continue;
    let raw = img.data.trim();
    let mimeType = img.mime_type || img.mimeType || "image/png";
    // Strip data URL prefix if caller sent data:image/...;base64,...
    const match = /^data:([^;]+);base64,(.+)$/i.exec(raw);
    if (match) {
      mimeType = match[1];
      raw = match[2];
    }
    out.push({ type: "image", data: raw, mimeType });
  }
  return out;
}

function extractUserMessageContent(content: unknown): {
  text: string;
  images: Array<{ data: string; mime_type: string }>;
} {
  const textParts: string[] = [];
  const images: Array<{ data: string; mime_type: string }> = [];
  if (typeof content === "string") {
    textParts.push(content);
  } else if (Array.isArray(content)) {
    for (const part of content) {
      if (!part || typeof part !== "object") continue;
      const p = part as Record<string, unknown>;
      if (p.type === "text" && typeof p.text === "string") {
        textParts.push(p.text);
      } else if (p.type === "image" && typeof p.data === "string" && p.data) {
        const mimeType =
          typeof p.mimeType === "string" && p.mimeType.trim()
            ? p.mimeType.trim()
            : typeof p.mime_type === "string" && p.mime_type.trim()
              ? p.mime_type.trim()
              : "image/png";
        images.push({
          data: p.data,
          mime_type: mimeType,
        });
      }
    }
  }
  return { text: textParts.join(""), images };
}

export class RunManager {
  private readonly env: RuntimeEnv;
  private readonly catalog: CatalogService;
  private readonly store: SessionStore;
  private readonly flask: FlaskClient;

  private readonly liveSessions = new Map<string, LiveSessionHandle>();
  private readonly pendingSessionOps = new Set<string>();
  private readonly runs = new Map<string, ActiveRun>();
  private readonly uiCallToSession = new Map<string, string>();
  private readonly confirmCallToSession = new Map<string, string>();
  private readonly titleGenAborts = new Map<string, AbortController>();
  private readonly lastTurnMetrics = new Map<string, TurnPerformanceMetrics>();
  private idleSweepTimer?: NodeJS.Timeout;

  constructor(env: RuntimeEnv, catalog: CatalogService, store: SessionStore) {
    this.env = env;
    this.catalog = catalog;
    this.store = store;
    this.flask = new FlaskClient(env);
    this.startIdleSessionSweep();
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
      try {
        handle.session.dispose();
      } catch {
        // ignore
      }
      this.liveSessions.delete(sessionId);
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

  private hasLiveSubscriber(run: ActiveRun): boolean {
    const sub = run.subscriber;
    return Boolean(sub && !sub.res.writableEnded && !sub.res.destroyed);
  }

  private releaseSubscriber(run: ActiveRun, sub: SseSubscriber): void {
    clearInterval(sub.keepaliveTimer);
    if (run.subscriber === sub) {
      run.subscriber = null;
    }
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
    if (this.hasLiveSubscriber(run) && run.subscriber) {
      writeSseFrame(run.subscriber.res, envelope);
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

  private replayMissedEvents(run: ActiveRun, res: ServerResponse, afterSeq: number): void {
    // Replay missed non-transient events; active interactive state is re-emitted once below from live state.
    for (const ev of run.events) {
      if (ev.seq <= afterSeq) continue;
      if (TRANSIENT_INTERACTIVE_EVENTS.has(ev.event)) continue;
      writeSseFrame(res, ev);
    }
  }

  private attachSubscriber(run: ActiveRun, res: ServerResponse, afterSeq: number): SseSubscriber {
    initSseResponse(res);
    this.replayMissedEvents(run, res, afterSeq);

    const handleDisconnect = (sub: SseSubscriber) => {
      const wasActive = run.subscriber === sub;
      this.releaseSubscriber(run, sub);
      if (wasActive && !run.finished && !this.hasLiveSubscriber(run)) {
        this.startDisconnectGraceForPendingUi(run);
      }
    };

    const sub: SseSubscriber = {
      res,
      keepaliveTimer: setInterval(() => {
        if (res.writableEnded || res.destroyed) {
          handleDisconnect(sub);
          return;
        }
        try {
          res.write(": keepalive\n\n");
        } catch {
          handleDisconnect(sub);
          try {
            res.destroy();
          } catch {
            // ignore
          }
        }
      }, SSE_KEEPALIVE_INTERVAL_MS),
    };
    sub.keepaliveTimer.unref();

    run.subscriber = sub;

    if (!run.finished) {
      for (const pending of Array.from(run.pendingUiCalls.values())) {
        if (pending.graceTimer) {
          clearTimeout(pending.graceTimer);
          pending.graceTimer = undefined;
        }
        if (pending.dispatched && NON_IDEMPOTENT_UI_TOOLS.has(pending.tool)) {
          this.settleUiCallError(
            run,
            pending.callId,
            "浏览器在提交回执前断开了连接，请先查询生图队列或历史确认是否已提交"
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
          call_id: c.callId,
          tool: c.tool,
          label: c.label,
          category: c.category,
          arguments: c.args,
          summary: c.summary,
          session_id: run.sessionId,
          run_id: run.runId,
        });
      }
      if (run.takeoverActive) {
        writeEphemeralSseFrame(res, "takeover_state", {
          active: true,
          ...(run.takeoverSummary ? { summary: run.takeoverSummary } : {}),
          ...(run.takeoverTool ? { tool: run.takeoverTool } : {}),
          ...(run.takeoverCallId ? { call_id: run.takeoverCallId } : {}),
          session_id: run.sessionId,
          run_id: run.runId,
        });
      }
    }

    res.on("close", () => {
      handleDisconnect(sub);
    });

    return sub;
  }

  private startDisconnectGraceForPendingUi(run: ActiveRun): void {
    for (const pending of run.pendingUiCalls.values()) {
      if (pending.graceTimer) continue;
      pending.graceTimer = setTimeout(() => {
        if (this.hasLiveSubscriber(run)) return;
        this.settleUiCallError(run, pending.callId, "浏览器当前未连接");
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
      return { ok: false, error: "当前运行已结束或被中止" };
    }
    if (signal?.aborted) {
      return { ok: false, error: "操作已中止" };
    }

    return new Promise((resolve) => {
      const timeoutTimer = setTimeout(() => {
        this.settleUiCallError(
          run,
          callId,
          `前端工具 ${toolName} 等待浏览器回执超时 (${Math.round(this.env.uiToolTimeoutMs / 1000)}s)`
        );
      }, this.env.uiToolTimeoutMs);
      timeoutTimer.unref();

      const dispatched = this.hasLiveSubscriber(run);
      const pending: PendingUiCall = {
        callId,
        sessionId,
        tool: toolName,
        args,
        dispatched,
        resolve,
        timeoutTimer,
      };
      run.pendingUiCalls.set(callId, pending);
      this.uiCallToSession.set(callId, sessionId);

      const onAbort = () => {
        this.settleUiCallError(run, callId, "操作已被用户中止");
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
    payload: { decision?: "allow" | "deny"; reason?: string }
  ): { ok: boolean; status: number; error?: string } {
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
    const decision = payload.decision === "allow" ? "allow" : "deny";
    run.pendingConfirmations.delete(callId);
    this.confirmCallToSession.delete(callId);
    pending.resolve({ decision, reason: payload.reason });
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

      const nativeTools: ToolDefinition[] = createNativeTools(this.flask, this.env.maxToolOutputChars);
      const uiTools: ToolDefinition[] = createUiTools((callId, toolName, args, signal) =>
        this.dispatchUiTool(sessionId, callId, toolName, args, signal)
      );
      const allCustomTools = [...nativeTools, ...uiTools];
      const nativeToolNames = allCustomTools.map((t) => t.name);
      // Override built-in bash tool to strip sensitive agent/host env vars from spawned shells.
      const sanitizedBashTool = createBashToolDefinition(this.env.workspaceRoot, {
        spawnHook: (ctx) => ({
          ...ctx,
          env: sanitizeBashEnv(ctx.env),
        }),
      }) as unknown as ToolDefinition;

      // Mutable box read by inline guard extension & ResourceLoader so mode switches take effect immediately
      const stateRef: { mode: AgentMode } = { mode };

      const guardExtension = this.buildGuardExtension(sessionId, stateRef);
      const resourceLoader: ResourceLoader = {
        getExtensions: () => ({
          extensions: [guardExtension],
          errors: [],
          runtime: createExtensionRuntime(),
        }),
        getSkills: () => ({ skills: [], diagnostics: [] }),
        getPrompts: () => ({ prompts: [], diagnostics: [] }),
        getThemes: () => ({ themes: [], diagnostics: [] }),
        getAgentsFiles: () => ({ agentsFiles: [] }),
        getSystemPrompt: () =>
          resolveSystemPrompt(
            stateRef.mode,
            this.catalog.getConfig(),
            this.env.bundleDir,
            this.env.workspaceRoot
          ),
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
        customTools: [...allCustomTools, sanitizedBashTool],
      });

      handle = {
        sessionId,
        session,
        sessionManager: sm,
        mode,
        nativeToolNames,
        modelVision: resolved.meta.vision,
        lastUsedAt: Date.now(),
      };

      // Bind dynamic stateRef onto handle via closure sync
      const origHandle = handle;
      Object.defineProperty(origHandle, "_stateRef", { value: stateRef, enumerable: false });
      this.liveSessions.set(sessionId, origHandle);
      this.applyActiveMode(origHandle, mode);
    } else {
      handle.lastUsedAt = Date.now();
      handle.modelVision = resolved.meta.vision;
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
        } catch {
          // Fallback: dispose and recreate if model switch requires fresh runtime binding
          handle.session.dispose();
          this.liveSessions.delete(sessionId);
          return this.ensureLiveSession(sessionId, mode, providerId, modelId, thinking);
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
    for (const handle of this.liveSessions.values()) {
      try {
        this.applyActiveMode(handle, handle.mode);
        handle.session.setAutoCompactionEnabled(autoCompaction);
      } catch {
        // Non-fatal; next run will also reapply config
      }
    }
  }

  private applyActiveMode(handle: LiveSessionHandle, mode: AgentMode): void {
    handle.mode = mode;
    const stateRef = (handle as unknown as { _stateRef?: { mode: AgentMode } })._stateRef;
    if (stateRef) {
      stateRef.mode = mode;
    }
    const allRegisteredNames = [...handle.nativeToolNames, ...BASH_MODE_EXTRA_TOOLS];
    const activeNames = resolveActiveToolNames(allRegisteredNames, mode, this.catalog.getConfig());
    handle.session.setActiveToolsByName(activeNames);
  }

  private buildGuardExtension(sessionId: string, stateRef: { mode: AgentMode }): Extension {
    const handlers = new Map<string, Array<(...args: unknown[]) => unknown>>();

    handlers.set("tool_call", [
      async (rawEvent: unknown) => {
        const event = rawEvent as {
          toolName: string;
          toolCallId: string;
          input: Record<string, unknown>;
        };
        const run = this.runs.get(sessionId);
        if (!run || run.aborted) {
          return { block: true, reason: "运行已被中止", terminate: true };
        }

        if (
          stateRef.mode === "bash" &&
          this.catalog.getConfig().bash_confirm !== false &&
          isMutatingTool(event.toolName)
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
                sessionId,
                tool: event.toolName,
                label,
                category,
                args: event.input || {},
                summary,
                resolve,
              };
              run.pendingConfirmations.set(event.toolCallId, pending);
              this.confirmCallToSession.set(event.toolCallId, sessionId);
              this.emitEvent(run, "confirm_request", {
                call_id: event.toolCallId,
                tool: event.toolName,
                label,
                category,
                arguments: event.input || {},
                summary,
              });
            }
          );

          if (run.aborted) {
            return { block: true, reason: "运行已被用户中止", terminate: true };
          }
          if (decision.decision !== "allow") {
            return {
              block: true,
              reason: `用户拒绝执行操作 (${event.toolName})${decision.reason ? `：${decision.reason}` : ""}`,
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
          content?: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
        };
        if (!Array.isArray(event.content)) return undefined;
        let changed = false;
        const nextContent = event.content.map((part) => {
          if (part.type === "text" && typeof part.text === "string" && part.text.length > this.env.maxToolOutputChars) {
            changed = true;
            return { ...part, text: truncateHeadTail(part.text, this.env.maxToolOutputChars) };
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

  async startRun(
    sessionId: string,
    body: RunRequestBody,
    res: ServerResponse
  ): Promise<{ handled: boolean; status?: number; error?: string }> {
    const meta = this.store.getMeta(sessionId);
    if (!meta) {
      return { handled: false, status: 404, error: "会话不存在" };
    }
    const existingLive = this.liveSessions.get(sessionId);
    if (existingLive?.session.isCompacting) {
      return { handled: false, status: 409, error: "会话正在压缩上下文，请稍候" };
    }
    if (this.isSessionRunning(sessionId) || this.pendingSessionOps.has(sessionId)) {
      return { handled: false, status: 409, error: "该会话正在运行中，请使用插话 (steer) 或等待结束" };
    }

    const text = typeof body.text === "string" ? body.text.trim() : "";
    const images = normalizeImages(body.images);
    if (!text && images.length === 0) {
      return { handled: false, status: 400, error: "消息内容不能为空" };
    }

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
    try {
      ensured = await this.ensureLiveSession(
        sessionId,
        mode,
        provider,
        model,
        requestedThinking
      );
      if ("error" in ensured) {
        return { handled: false, status: ensured.status, error: ensured.error };
      }
      const effectiveThinking = ensured.thinking;
      const effectiveProvider = ensured.resolvedMeta.provider || ensured.handle.session.model?.provider || provider;
      const effectiveModel = ensured.resolvedMeta.id || ensured.handle.session.model?.id || model;

      // Reject image attachments upfront if selected model does not support vision
      if (images.length > 0 && !ensured.modelVision) {
        return {
          handled: false,
          status: 400,
          error: `当前模型 (${effectiveProvider}/${effectiveModel}) 不支持视觉图片输入，请切换支持视觉的模型或移除图片附件后重试。`,
        };
      }

      // Persist session overrides and auto-title
      this.store.updateMeta(sessionId, {
        mode,
        provider: effectiveProvider,
        model: effectiveModel,
        thinking: effectiveThinking,
      });
      this.store.touch(sessionId, text);

      const prevRun = this.runs.get(sessionId);
      if (prevRun) {
        if (prevRun.cleanupTimer) {
          clearTimeout(prevRun.cleanupTimer);
          prevRun.cleanupTimer = undefined;
        }
        prevRun.closeSubscribers?.();
      }

      const priorBranchMessages = serializeBranchMessages(ensured.handle.sessionManager.getBranch());
      const isFirstTurn = !priorBranchMessages.some((m) => m.role === "user");

      const runId = crypto.randomUUID();
      run = {
        runId,
        sessionId,
        seq: 0,
        persistedSeq: 0,
        events: [],
        subscriber: null,
        pendingUiCalls: new Map(),
        pendingConfirmations: new Map(),
        toolStartTimes: new Map(),
        takeoverActive: false,
        takeoverSummary: "",
        takeoverTool: "",
        takeoverCallId: "",
        assistantTurnStartAt: null,
        assistantFirstTokenAt: null,
        initialUserDelivered: false,
        isFirstTurn,
        initialUserText: text || "请分析这张图片。",
        titleGenStarted: false,
        promptError: false,
        lastAssistantStopReason: "",
        aborted: false,
        finished: false,
      };
      this.runs.set(sessionId, run);

      this.attachSubscriber(run, res, 0);

      this.emitEvent(run, "run_start", {
        mode,
        provider: effectiveProvider,
        model: effectiveModel,
        thinking: effectiveThinking,
      });
    } finally {
      this.pendingSessionOps.delete(sessionId);
    }

    const session = ensured.handle.session;
    const sm = ensured.handle.sessionManager;
    const unsub = session.subscribe((ev: AgentSessionEvent) => {
      this.handleSessionEvent(run, session, sm, ev);
    });

    // Execute prompt asynchronously while SSE stays open until run finishes
    void (async () => {
      try {
        await session.prompt(text || "请分析这张图片。", {
          ...(images.length > 0 ? { images } : {}),
          expandPromptTemplates: false,
        });
      } catch (err) {
        run.promptError = true;
        if (!run.aborted) {
          this.emitEvent(run, "run_error", {
            error: err instanceof Error ? err.message : String(err),
          });
        }
      } finally {
        unsub();
        this.finalizeRun(run, session, sm);
      }
    })();

    return { handled: true };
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
    return 128000;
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
      } catch {
        // Fallback to disk entries below
      }
    }
    if (!stats) {
      try {
        stats = computeStatsFromEntries(sm.getEntries());
      } catch {
        stats = emptyUsageStats();
      }
    }

    const liveMetrics = meta?.id ? this.lastTurnMetrics.get(meta.id) : undefined;
    let perfMetrics = liveMetrics;
    if (!perfMetrics) {
      try {
        perfMetrics = computeLastTurnMetricsFromEntries(sm.getBranch());
      } catch {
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
      } catch {
        // Fallback to manager estimation below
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

  private getQueuedMessages(session?: AgentSession): SessionQueuedMessages {
    if (!session) {
      return { steering: [], follow_up: [] };
    }
    try {
      return {
        steering: Array.from(session.getSteeringMessages()),
        follow_up: Array.from(session.getFollowUpMessages()),
      };
    } catch {
      return { steering: [], follow_up: [] };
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
    if (ev.type === "message_start") {
      const msg = ev.message as unknown as Record<string, unknown>;
      if (msg?.role === "assistant") {
        // pi-ai stamps message.timestamp before the HTTP request begins, whereas message_start fires after response headers arrive.
        const msgTs =
          typeof msg.timestamp === "number" && Number.isFinite(msg.timestamp) && msg.timestamp > 0
            ? msg.timestamp
            : Date.now();
        run.assistantTurnStartAt = msgTs;
        run.assistantFirstTokenAt = null;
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
      if (ame.type === "text_delta") {
        this.emitEvent(run, "text_delta", { delta: ame.delta });
      } else if (ame.type === "thinking_delta") {
        this.emitEvent(run, "thinking_delta", { delta: ame.delta });
      }
      return;
    }

    if (ev.type === "compaction_start") {
      this.emitEvent(run, "compaction_start", {
        ...(ev.reason ? { reason: ev.reason } : {}),
      });
      return;
    }

    if (ev.type === "compaction_end") {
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
      this.emitEvent(run, "auto_retry_start", {
        attempt: ev.attempt,
        max_attempts: ev.maxAttempts,
        ...(ev.delayMs !== undefined ? { delay_ms: ev.delayMs } : {}),
        ...(ev.errorMessage ? { error_message: ev.errorMessage } : {}),
      });
      return;
    }

    if (ev.type === "auto_retry_end") {
      this.emitEvent(run, "auto_retry_end", {
        success: Boolean(ev.success),
        attempt: ev.attempt,
        ...(ev.finalError ? { final_error: ev.finalError } : {}),
      });
      return;
    }

    if (ev.type === "queue_update") {
      let steering: string[] = [];
      let followUp: string[] = [];
      try {
        steering = Array.from(session.getSteeringMessages());
        followUp = Array.from(session.getFollowUpMessages());
      } catch {
        steering = Array.isArray(ev.steering) ? Array.from(ev.steering) : [];
        followUp = Array.isArray(ev.followUp) ? Array.from(ev.followUp) : [];
      }
      this.emitEvent(run, "queue_update", {
        steering,
        follow_up: followUp,
      });
      return;
    }

    if (ev.type === "tool_execution_start") {
      run.toolStartTimes.set(ev.toolCallId, Date.now());
      this.emitEvent(run, "tool_start", {
        call_id: ev.toolCallId,
        tool: ev.toolName,
        label: getToolLabel(ev.toolName),
        category: getToolCategory(ev.toolName),
        arguments:
          ev.args && typeof ev.args === "object" ? (ev.args as Record<string, unknown>) : {},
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
      const durationMs = started ? Date.now() - started : undefined;
      const resultObj = ev.result as
        | { content?: Array<{ type: string; text?: string; data?: string; mimeType?: string }> }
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
      const denied = isError && resultText.includes("用户拒绝");
      this.emitEvent(run, "tool_end", {
        call_id: ev.toolCallId,
        tool: ev.toolName,
        label: getToolLabel(ev.toolName),
        category: getToolCategory(ev.toolName),
        is_error: isError,
        denied,
        result: resultText,
        ...(images.length > 0 ? { images } : {}),
        ...(durationMs !== undefined ? { duration_ms: durationMs } : {}),
      });
      return;
    }

    if (ev.type === "message_end") {
      const msg = ev.message as unknown as Record<string, unknown>;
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
        this.emitEvent(run, "message_complete", {
          role: "assistant",
          text,
          ...(thinking ? { thinking } : {}),
          stop_reason: stopReason,
        });

        // Kick off first-turn title generation as soon as the final assistant reply lands so SSE can deliver it live.
        if (
          run.isFirstTurn &&
          !run.titleGenStarted &&
          !run.aborted &&
          !run.promptError &&
          stopReason !== "toolUse" &&
          stopReason !== "error" &&
          stopReason !== "aborted"
        ) {
          const meta = this.store.getMeta(run.sessionId);
          const userText = run.initialUserText.trim();
          if (meta && !meta.title_customized && userText) {
            run.titleGenStarted = true;
            run.titlePromise = this.generateSessionTitleAsync(
              run.sessionId,
              session.model,
              userText,
              text.trim()
            );
          }
        }
      }
      // AgentSession persists message_end to SessionManager synchronously right after notifying listeners.
      const seqAtEnd = run.seq;
      queueMicrotask(() => {
        run.persistedSeq = Math.max(run.persistedSeq, seqAtEnd);
        if (!run.finished) {
          this.emitContextUsage(run, session, sm);
        }
      });
    }
  }

  private finalizeRun(run: ActiveRun, session: AgentSession, sm: SessionManager): void {
    if (run.finished) return;
    run.finished = true;
    run.endedAt = Date.now();

    // Release takeover overlay unconditionally
    this.setTakeover(run, false);

    // Clean any dangling pending UI calls or confirmations
    for (const callId of Array.from(run.pendingUiCalls.keys())) {
      this.settleUiCallError(run, callId, "运行已结束");
    }

    for (const [callId, pending] of run.pendingConfirmations) {
      this.confirmCallToSession.delete(callId);
      pending.resolve({ decision: "deny", reason: "运行已结束" });
    }
    run.pendingConfirmations.clear();

    this.store.syncSessionState(run.sessionId, sm, { touch: true });
    const handle = this.liveSessions.get(run.sessionId);
    if (handle) {
      handle.lastUsedAt = Date.now();
    }

    this.emitContextUsage(run, session, sm);

    this.emitEvent(run, "run_end", {
      aborted: run.aborted,
      leaf_id: sm.getLeafId(),
    });
    run.persistedSeq = run.seq;

    // Fallback trigger for first-turn title generation if not started during message_end
    const status = run.aborted
      ? "aborted"
      : run.promptError || run.lastAssistantStopReason === "error"
        ? "error"
        : "completed";
    if (status === "completed" && run.isFirstTurn && !run.titleGenStarted) {
      const meta = this.store.getMeta(run.sessionId);
      if (meta && !meta.title_customized) {
        const branchMsgs = serializeBranchMessages(sm.getBranch());
        const firstUser = branchMsgs.find((m) => m.role === "user");
        const lastAssistant = [...branchMsgs].reverse().find((m) => m.role === "assistant");
        const userText = (firstUser?.text || run.initialUserText || "").trim();
        const assistantText = (lastAssistant?.text || "").trim();
        if (userText && lastAssistant) {
          run.titleGenStarted = true;
          run.titlePromise = this.generateSessionTitleAsync(
            run.sessionId,
            session.model,
            userText,
            assistantText
          );
        }
      }
    }

    const closeSubscribers = () => {
      if (run.closeSubscribersTimer) {
        clearTimeout(run.closeSubscribersTimer);
        run.closeSubscribersTimer = undefined;
      }
      const sub = run.subscriber;
      if (sub) {
        this.releaseSubscriber(run, sub);
        if (!sub.res.writableEnded && !sub.res.destroyed) {
          try {
            sub.res.end();
          } catch {
            // ignore
          }
        }
      }
    };
    run.closeSubscribers = closeSubscribers;

    // Hold SSE open briefly if first-turn auto-title is in flight so session_title_updated can arrive live.
    if (run.titlePromise && !run.aborted && this.hasLiveSubscriber(run)) {
      run.closeSubscribersTimer = setTimeout(closeSubscribers, TITLE_SSE_GRACE_MS);
      run.closeSubscribersTimer.unref();
      void run.titlePromise.finally(() => {
        closeSubscribers();
      });
    } else {
      closeSubscribers();
    }

    const retentionMs = this.finishedRunRetentionMs;
    if (Number.isFinite(retentionMs) && retentionMs >= 0) {
      run.cleanupTimer = setTimeout(() => {
        if (this.runs.get(run.sessionId) === run && run.finished) {
          run.closeSubscribers?.();
          this.runs.delete(run.sessionId);
        }
      }, retentionMs);
      run.cleanupTimer.unref();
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
    } catch {
      // Non-fatal JSONL metadata sync
    }
  }

  private async generateSessionTitleAsync(
    sessionId: string,
    sessionModel: Model<Api> | undefined,
    userText: string,
    assistantText: string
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

      const userSnippet = userText.slice(0, 500);
      const assistantSnippet = assistantText.slice(0, 500);
      const promptText = assistantSnippet
        ? `User: ${userSnippet}\nAssistant: ${assistantSnippet}`
        : `User: ${userSnippet}`;

      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]);
      const result = await this.catalog.getRuntime().completeSimple(
        targetModel,
        {
          systemPrompt: TITLE_GENERATION_SYSTEM_PROMPT,
          messages: [
            {
              role: "user",
              content: [{ type: "text", text: promptText }],
              timestamp: Date.now(),
            },
          ],
        },
        {
          maxTokens: 48,
          signal,
        }
      );

      if (controller.signal.aborted || result.stopReason === "error" || result.stopReason === "aborted") {
        return;
      }

      const rawText = result.content
        .filter((c): c is { type: "text"; text: string } => c.type === "text")
        .map((c) => c.text)
        .join("");
      const generatedTitle = sanitizeGeneratedTitle(rawText);
      if (!generatedTitle) return;

      // Re-check right before committing in case user manually renamed or deleted session during LLM call
      const latestMeta = this.store.getMeta(sessionId);
      if (!latestMeta || latestMeta.title_customized) return;

      const updated = this.store.setAutoGeneratedTitle(sessionId, generatedTitle);
      if (!updated) return;

      this.appendSessionInfo(sessionId, updated.title);

      const currentRun = this.runs.get(sessionId);
      if (currentRun) {
        this.emitEvent(currentRun, "session_title_updated", {
          title: updated.title,
        });
      }
    } catch {
      // Silently ignore any error or timeout so main flow and first-sentence truncation stay intact
    } finally {
      if (this.titleGenAborts.get(sessionId) === controller) {
        this.titleGenAborts.delete(sessionId);
      }
    }
  }

  subscribeEvents(
    sessionId: string,
    afterSeq: number,
    res: ServerResponse
  ): { handled: boolean; status?: number; code?: string; error?: string } {
    const run = this.runs.get(sessionId);
    if (!run) {
      // No active or recently buffered run: send an empty SSE stream that closes immediately
      initSseResponse(res);
      res.write(`event: run_end\ndata: ${JSON.stringify({ session_id: sessionId, idle: true })}\n\n`);
      res.end();
      return { handled: true };
    }
    if (run.finished) {
      initSseResponse(res);
      this.replayMissedEvents(run, res, afterSeq);
      if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
      return { handled: true };
    }
    if (this.hasLiveSubscriber(run)) {
      return {
        handled: false,
        status: 409,
        code: "session_in_use",
        error: "该会话正在其他窗口运行中",
      };
    }
    this.attachSubscriber(run, res, afterSeq);
    return { handled: true };
  }

  async steer(
    sessionId: string,
    body: { text?: string; images?: RunInputImage[]; behavior?: "steer" | "followUp" }
  ): Promise<{ ok: boolean; status: number; error?: string; behavior?: string }> {
    const handle = this.liveSessions.get(sessionId);
    if (!handle || !this.isSessionRunning(sessionId)) {
      return { ok: false, status: 409, error: "当前会话未在运行中，无法插话或排队" };
    }
    const text = typeof body.text === "string" ? body.text.trim() : "";
    const images = normalizeImages(body.images);
    if (!text && images.length === 0) {
      return { ok: false, status: 400, error: "插话内容不能为空" };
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
    const effectiveText = text || "请分析这张图片。";
    const behavior = normalizeQueueMode(body.behavior, this.catalog.getConfig().queue_mode);
    if (behavior === "followUp") {
      await handle.session.followUp(effectiveText, images.length > 0 ? images : undefined);
    } else {
      await handle.session.steer(effectiveText, images.length > 0 ? images : undefined);
    }
    return { ok: true, status: 200, behavior };
  }

  async abort(sessionId: string): Promise<{ ok: boolean; aborted: boolean }> {
    const run = this.runs.get(sessionId);
    const handle = this.liveSessions.get(sessionId);
    if (!run || run.finished) {
      return { ok: true, aborted: false };
    }
    run.aborted = true;
    this.setTakeover(run, false);

    // Immediately reject pending UI tools and confirmations so any suspended tool unblocks
    for (const callId of Array.from(run.pendingUiCalls.keys())) {
      this.settleUiCallError(run, callId, "运行已被用户中止");
    }

    for (const [callId, pending] of run.pendingConfirmations) {
      this.confirmCallToSession.delete(callId);
      pending.resolve({ decision: "deny", reason: "运行已被用户中止" });
    }
    run.pendingConfirmations.clear();

    if (handle) {
      try {
        await handle.session.abort();
      } catch {
        // ignore
      }
    }
    if (handle) {
      this.finalizeRun(run, handle.session, handle.sessionManager);
    }
    return { ok: true, aborted: true };
  }

  clearQueue(sessionId: string): { ok: boolean; status: number; error?: string } {
    const meta = this.store.getMeta(sessionId);
    if (!meta) {
      return { ok: false, status: 404, error: "会话不存在" };
    }
    const handle = this.liveSessions.get(sessionId);
    if (handle) {
      const run = this.runs.get(sessionId);
      const seqBefore = run?.seq ?? 0;
      handle.session.clearQueue();
      if (run && !run.finished && run.seq === seqBefore) {
        this.emitEvent(run, "queue_update", { steering: [], follow_up: [] });
      }
    }
    return { ok: true, status: 200 };
  }

  async compactSession(
    sessionId: string,
    customInstructions?: string
  ): Promise<
    | {
        ok: true;
        session_id: string;
        context_usage: SessionContextUsage;
        messages: ReturnType<typeof serializeBranchMessages>;
        tree: ReturnType<typeof buildTreeResponse>;
        leaf_id: string | null;
      }
    | { ok: false; status: number; error: string }
  > {
    const meta = this.store.getMeta(sessionId);
    if (!meta) {
      return { ok: false, status: 404, error: "会话不存在" };
    }
    if (this.isSessionRunning(sessionId)) {
      return { ok: false, status: 409, error: "会话正在运行中，请等待结束或先停止后再压缩上下文" };
    }
    const existingLive = this.liveSessions.get(sessionId);
    if (existingLive?.session.isCompacting || this.pendingSessionOps.has(sessionId)) {
      return { ok: false, status: 409, error: "会话正在压缩上下文，请稍候" };
    }

    this.pendingSessionOps.add(sessionId);
    try {
      const cfg = this.catalog.getConfig();
      const mode = normalizeMode(meta.mode, cfg.default_mode);
      const ensured = await this.ensureLiveSession(
        sessionId,
        mode,
        meta.provider,
        meta.model,
        meta.thinking
      );
      if ("error" in ensured) {
        return { ok: false, status: ensured.status, error: ensured.error };
      }

      const instructions = typeof customInstructions === "string" ? customInstructions.trim() : "";
      try {
        await ensured.handle.session.compact(instructions || undefined);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const isClientError = /nothing to compact|already compacted|too small|no model/i.test(message);
        return {
          ok: false,
          status: isClientError ? 400 : 500,
          error: message || "压缩上下文失败",
        };
      }

      ensured.handle.lastUsedAt = Date.now();
      const sm = ensured.handle.sessionManager;
      const latestMeta = this.store.syncSessionState(sessionId, sm, { touch: true }) || meta;
      return {
        ok: true,
        session_id: sessionId,
        context_usage: this.getContextUsageSnapshot(latestMeta, sm, ensured.handle.session),
        messages: serializeBranchMessages(sm.getBranch()),
        tree: buildTreeResponse(sm),
        leaf_id: sm.getLeafId(),
      };
    } finally {
      this.pendingSessionOps.delete(sessionId);
    }
  }

  private extractRollbackEditorText(entry: ReturnType<SessionManager["getEntry"]>): string | undefined {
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
    if (typeof content === "string") return content;
    if (Array.isArray(content)) {
      return content
        .filter((c): c is { type: string; text: string } => Boolean(c && typeof c === "object" && (c as { type?: unknown }).type === "text" && typeof (c as { text?: unknown }).text === "string"))
        .map((c) => c.text)
        .join("");
    }
    return "";
  }

  async navigateTree(
    sessionId: string,
    targetId: string,
    abortRunning = true
  ): Promise<
    | {
        ok: true;
        leaf_id: string | null;
        messages: ReturnType<typeof serializeBranchMessages>;
        tree: ReturnType<typeof buildTreeResponse>;
        context_usage: SessionContextUsage;
        editor_text?: string;
      }
    | { ok: false; status: number; error: string }
  > {
    const meta = this.store.getMeta(sessionId);
    if (!meta) {
      return { ok: false, status: 404, error: "会话不存在" };
    }
    const existingLive = this.liveSessions.get(sessionId);
    if (existingLive?.session.isCompacting || this.pendingSessionOps.has(sessionId)) {
      return { ok: false, status: 409, error: "会话正在忙碌中，请稍候" };
    }
    if (this.isSessionRunning(sessionId) && !abortRunning) {
      return { ok: false, status: 409, error: "会话正在运行中，请先停止再切换版本节点" };
    }

    // Hold session lock across abort() so concurrent startRun/compact cannot slip in before navigateTree runs.
    this.pendingSessionOps.add(sessionId);
    try {
      if (this.isSessionRunning(sessionId)) {
        await this.abort(sessionId);
      }
      const handle = this.liveSessions.get(sessionId);
      let sm: SessionManager | undefined;
      let editorText: string | undefined;
      if (handle) {
        const entry = handle.sessionManager.getEntry(targetId);
        if (!entry) {
          return { ok: false, status: 404, error: `未找到目标节点 ${targetId}` };
        }
        const fallbackEditorText = this.extractRollbackEditorText(entry);
        const isCurrentLeaf = handle.sessionManager.getLeafId() === targetId;
        if (isCurrentLeaf && fallbackEditorText !== undefined) {
          // AgentSession.navigateTree no-ops when targetId === currentLeafId; withdraw user leaf explicitly.
          editorText = fallbackEditorText;
          if (entry.parentId === null) {
            handle.sessionManager.resetLeaf();
            try {
              handle.session.dispose();
            } catch {
              // ignore
            }
            this.liveSessions.delete(sessionId);
          } else {
            await handle.session.navigateTree(entry.parentId);
          }
        } else {
          const navResult = await handle.session.navigateTree(targetId);
          if (typeof navResult?.editorText === "string") {
            editorText = navResult.editorText;
          } else if (fallbackEditorText !== undefined) {
            editorText = fallbackEditorText;
          }
        }
        handle.lastUsedAt = Date.now();
        sm = handle.sessionManager;
      } else {
        sm = this.store.openManager(sessionId);
        if (!sm) {
          return { ok: false, status: 404, error: "会话不存在" };
        }
        const entry = sm.getEntry(targetId);
        if (!entry) {
          return { ok: false, status: 404, error: `未找到目标节点 ${targetId}` };
        }
        editorText = this.extractRollbackEditorText(entry);
        if (editorText !== undefined) {
          if (entry.parentId === null) {
            sm.resetLeaf();
          } else {
            sm.branch(entry.parentId);
          }
        } else {
          sm.branch(targetId);
        }
      }

      this.lastTurnMetrics.delete(sessionId);
      const latestMeta = this.store.syncSessionState(sessionId, sm, { touch: true }) || meta;
      const activeHandle = this.liveSessions.get(sessionId);
      return {
        ok: true,
        leaf_id: sm.getLeafId(),
        messages: serializeBranchMessages(sm.getBranch()),
        tree: buildTreeResponse(sm),
        context_usage: this.getContextUsageSnapshot(latestMeta, sm, activeHandle?.session),
        ...(editorText !== undefined ? { editor_text: editorText } : {}),
      };
    } finally {
      this.pendingSessionOps.delete(sessionId);
    }
  }

  getSessionDetail(sessionId: string) {
    const meta = this.store.getMeta(sessionId);
    if (!meta) return undefined;
    const handle = this.liveSessions.get(sessionId);
    if (handle) {
      handle.lastUsedAt = Date.now();
    }
    const sm = handle ? handle.sessionManager : this.store.openManager(sessionId);
    if (!sm) return undefined;
    const activeRun = this.runs.get(sessionId);
    const running = Boolean(activeRun && !activeRun.finished);
    return {
      ...meta,
      running,
      last_seq: running && activeRun ? activeRun.persistedSeq : 0,
      leaf_id: sm.getLeafId(),
      messages: serializeBranchMessages(sm.getBranch()),
      tree: buildTreeResponse(sm),
      context_usage: this.getContextUsageSnapshot(meta, sm, handle?.session),
      queued: this.getQueuedMessages(handle?.session),
    };
  }

  getSessionTree(sessionId: string) {
    const handle = this.liveSessions.get(sessionId);
    const sm = handle ? handle.sessionManager : this.store.openManager(sessionId);
    if (!sm) return undefined;
    return buildTreeResponse(sm);
  }

  async disposeSession(sessionId: string): Promise<void> {
    const titleAbort = this.titleGenAborts.get(sessionId);
    if (titleAbort) {
      titleAbort.abort();
      this.titleGenAborts.delete(sessionId);
    }
    if (this.isSessionRunning(sessionId)) {
      await this.abort(sessionId);
    }
    const existingRun = this.runs.get(sessionId);
    if (existingRun) {
      if (existingRun.cleanupTimer) {
        clearTimeout(existingRun.cleanupTimer);
        existingRun.cleanupTimer = undefined;
      }
      existingRun.closeSubscribers?.();
    }
    const handle = this.liveSessions.get(sessionId);
    if (handle) {
      handle.session.dispose();
      this.liveSessions.delete(sessionId);
    }
    this.runs.delete(sessionId);
    this.lastTurnMetrics.delete(sessionId);
  }

  async shutdownAll(): Promise<void> {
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
          run.closeSubscribers?.();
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
