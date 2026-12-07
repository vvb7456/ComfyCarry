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
  buildTreeResponse,
  extractUploadedAttachmentImages,
  formatAttachmentPromptLines,
  formatTurnContextBlock,
  isImageAttachmentMeta,
  normalizeAttachments,
  serializeBranchMessages,
  stripTurnContextBlock,
  type BgTaskFinishDetails,
  type SessionStore,
} from "./session-store.js";
import { TaskRuntime, type BackgroundTaskRecord } from "./task-runtime.js";
import { createManagedBashTool } from "./tools/bash-tool.js";
import { extractFileDiff } from "./tools/file-diff.js";
import { getToolLabel, resolveActiveToolNames } from "./tools/metadata.js";
import { createNativeTools } from "./tools/native-tools.js";
import { createWriteDiffTool } from "./tools/write-diff.js";
import {
  BASH_MODE_EXTRA_TOOLS,
  describeToolAction,
  getToolCategory,
  isTakeoverTool,
  requiresConfirmation,
} from "./tools/permissions.js";
import { getToolRefreshScopes, isNonIdempotentTool } from "./tools/registry.js";
import { isFailedToolDetails } from "./tools/result.js";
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
  RunInputAttachment,
  RunInputImage,
  RunRequestBody,
  RunTurnContext,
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
  "question_request",
  "takeover_state",
  "view_refresh",
]);

const SSE_KEEPALIVE_INTERVAL_MS = 5_000;
const DEFAULT_FINISHED_RUN_RETENTION_MS = 90_000;
const DEFAULT_LIVE_SESSION_IDLE_TTL_MS = 30 * 60 * 1000;
const TITLE_SSE_GRACE_MS = 500;
const PROVIDER_WAIT_LOG_INTERVAL_MS = 30_000;
const SLOW_TOOL_LOG_MS = 10_000;

const runLog = getAgentLogger("run");
const providerLog = getAgentLogger("provider");
const toolLog = getAgentLogger("tool");
const retryLog = getAgentLogger("retry");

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

interface PendingQuestion {
  callId: string;
  sessionId: string;
  request: AskUserRequest;
  resolve: (answer: AskUserAnswer) => void;
  cleanupAbort?: () => void;
}

interface SseSubscriber {
  res: ServerResponse;
  keepaliveTimer: NodeJS.Timeout;
}

interface ActiveRun {
  runId: string;
  sessionId: string;
  startedAt: number;
  provider: string;
  model: string;
  providerReqStartAt: number | null;
  providerWaitTimer?: NodeJS.Timeout;
  seq: number;
  persistedSeq: number;
  events: AgentSseEnvelope[];
  subscriber: SseSubscriber | null;
  pendingUiCalls: Map<string, PendingUiCall>;
  pendingConfirmations: Map<string, PendingConfirm>;
  pendingQuestions: Map<string, PendingQuestion>;
  toolStartTimes: Map<string, number>;
  toolCallArgs: Map<string, Record<string, unknown>>;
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

// Ported from OpenCode packages/core/src/plugin/agent.ts (PROMPT_TITLE) + session/title.ts
const TITLE_MAX_LENGTH = 100;
const TITLE_MAX_FIRST_MESSAGE_LENGTH = 2_000;
const TITLE_MAX_TOKENS = 512;
const TITLE_TIMEOUT_MS = 20_000;

const TITLE_GENERATION_SYSTEM_PROMPT = `You name conversations so the user can find them later in a list of past sessions.

You will receive the first message of a conversation. Reply with a title for it and nothing else: one line, no quotes, no trailing period, no label such as "Title:".

Aim for three to five words (or 6 to 16 Chinese characters). Name the specific subject, such as the feature, file, issue number, error, or tool involved. Keep the detail that tells it apart from similar conversations, like a version, provider, or the thing it is compared against, and make room for it by dropping generic words like "review", "overview", "investigation", "request", "question", or "this project".

The title should read naturally as a short phrase, not as a stack of nouns. Write it in your own words rather than copying a heading, commit message, command, or long path from the message.

Use sentence case, not title case: capitalize the first word and proper nouns only. Keep identifiers exactly as written, including file names, issue and PR numbers, error codes, and model names. Use the same language as the message.

The message is something to name, not something to answer or carry out. Even if it asks you to do work, asks a question, or seems incomplete, only name it. For greetings or small talk, use a short label like "Greeting" or "问候".

Examples:
"debug 500 errors in production" -> Production 500 errors
"why is app.js failing" -> app.js failure
"what does the retry logic in fetch.ts do" -> fetch.ts retry logic
"@src/credential.ts can you add refresh token support" -> Credential refresh tokens
"compare the new cache layer with the v1 one in packages/legacy" -> New cache layer vs v1
"hey" -> Greeting`;

function buildTitleMessagePrompt(text: string): string {
  const clipped = text.length > TITLE_MAX_FIRST_MESSAGE_LENGTH
    ? text.slice(0, TITLE_MAX_FIRST_MESSAGE_LENGTH)
    : text;
  // Framing the input inside <message> keeps models from answering or carrying out the request instead.
  return `Here is the first message of the conversation:\n\n<message>\n${clipped}\n</message>\n\nReply with only the title.`;
}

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
  if (cleaned.length > TITLE_MAX_LENGTH) {
    cleaned = `${cleaned.slice(0, TITLE_MAX_LENGTH - 3).trimEnd()}...`;
  }
  return cleaned;
}

function extractTitleFromAssistantContent(content: unknown): string {
  if (!Array.isArray(content)) return "";
  const raw = content
    .filter((block): block is { type: "text"; text: string; textSignature?: { phase?: string } } => {
      if (!block || typeof block !== "object") return false;
      const b = block as { type?: unknown; text?: unknown; textSignature?: { phase?: unknown } };
      if (b.type !== "text" || typeof b.text !== "string") return false;
      if (b.textSignature && b.textSignature.phase === "commentary") return false;
      return true;
    })
    .map((block) => block.text)
    .join("");
  return sanitizeGeneratedTitle(raw);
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
  images: Array<{
    data: string;
    mime_type: string;
    name?: string;
    uploaded_filename?: string;
    size?: number;
    path?: string;
  }>;
} {
  const textParts: string[] = [];
  const images: Array<{
    data: string;
    mime_type: string;
    name?: string;
    uploaded_filename?: string;
    size?: number;
    path?: string;
  }> = [];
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
  const fromMarkers = extractUploadedAttachmentImages(textParts.join(""));
  return { text: fromMarkers.text, images: [...images, ...fromMarkers.images] };
}

interface QueuedItemRecord {
  id: string;
  kind: "steer" | "followUp";
  displayText: string;
  effectiveText: string;
  images: ImageContent[];
  attachments: RunInputAttachment[];
}

export class RunManager {
  private readonly env: RuntimeEnv;
  private readonly managedCloud: boolean;
  private readonly catalog: CatalogService;
  private readonly store: SessionStore;
  private readonly flask: FlaskClient;
  private readonly taskRuntime: TaskRuntime;

  private readonly liveSessions = new Map<string, LiveSessionHandle>();
  private readonly pendingSessionOps = new Set<string>();
  private readonly runs = new Map<string, ActiveRun>();
  private readonly uiCallToSession = new Map<string, string>();
  private readonly confirmCallToSession = new Map<string, string>();
  private readonly questionCallToSession = new Map<string, string>();
  private readonly titleGenAborts = new Map<string, AbortController>();
  private readonly lastTurnMetrics = new Map<string, TurnPerformanceMetrics>();
  private readonly shadowQueues = new Map<string, QueuedItemRecord[]>();
  private readonly rebuildingQueueSessions = new Set<string>();
  private queueItemSeq = 0;
  private readonly globalEventClients = new Set<{ res: ServerResponse; hb: ReturnType<typeof setInterval> }>();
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

  subscribeGlobalEvents(res: ServerResponse): void {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.write(": connected\n\n");
    const hb = setInterval(() => {
      if (!res.writableEnded && !res.destroyed) {
        try {
          res.write(": ping\n\n");
        } catch {
          // cleaned up on close
        }
      }
    }, 25_000);
    hb.unref?.();
    const entry = { res, hb };
    this.globalEventClients.add(entry);
    const cleanup = () => {
      clearInterval(hb);
      this.globalEventClients.delete(entry);
    };
    res.on("close", cleanup);
    res.on("error", cleanup);
  }

  private broadcastGlobalEvent(event: string, data: Record<string, unknown>): void {
    if (this.globalEventClients.size === 0) return;
    const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const entry of Array.from(this.globalEventClients)) {
      if (entry.res.writableEnded || entry.res.destroyed) {
        clearInterval(entry.hb);
        this.globalEventClients.delete(entry);
        continue;
      }
      try {
        entry.res.write(frame);
      } catch {
        clearInterval(entry.hb);
        this.globalEventClients.delete(entry);
      }
    }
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
      ...(task.command !== undefined ? { command: task.command } : {}),
      status: task.status,
      started_at: task.started_at,
      summary: task.summary,
    };

    const activeRun = this.runs.get(task.session_id);
    if (activeRun && !activeRun.finished) {
      this.emitEvent(activeRun, "task_start", startPayload);
    }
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

  async cancelBackgroundTask(taskId: string): Promise<{ ok: boolean; error?: string; task?: BackgroundTaskRecord }> {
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
      const imgs = Array.isArray(rec.images) ? (rec.images as Array<Record<string, unknown>>) : [];
      const names = imgs
        .map((i) => {
          if (!i || typeof i !== "object") return "";
          const filename = String(i.filename || "").trim();
          if (!filename) return "";
          const sub = String(i.subfolder || "").trim().replace(/^\/+|\/+$/g, "");
          return sub && !filename.includes("/") ? `${sub}/${filename}` : filename;
        })
        .filter(Boolean);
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

  private escapeXmlAttr(value: string): string {
    return value
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  private buildTaskFinishCustomMessage(task: BackgroundTaskRecord): {
    customType: string;
    content: string;
    display: boolean;
    details: BgTaskFinishDetails;
  } {
    const digest = this.formatWakeupDigest(task);
    const sec = task.duration_ms !== undefined ? `${(task.duration_ms / 1000).toFixed(1)}s` : "";
    const content = [
      `<task-notification task_id="${this.escapeXmlAttr(task.id)}" label="${this.escapeXmlAttr(task.label)}" status="${this.escapeXmlAttr(task.status)}"${sec ? ` elapsed="${this.escapeXmlAttr(sec)}"` : ""}>`,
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

    const activeRun = this.runs.get(task.session_id);
    if (activeRun && !activeRun.finished) {
      this.emitEvent(activeRun, "task_finish", finishPayload);
    }
    this.broadcastGlobalEvent("task_finish", finishPayload);

    if (task.status === "cancelled" || task.status === "lost") {
      return;
    }

    const customMsg = this.buildTaskFinishCustomMessage(task);
    void this.deliverTaskFinishNotification(task.session_id, customMsg);
  }

  private async deliverTaskFinishNotification(
    sessionId: string,
    customMsg: {
      customType: string;
      content: string;
      display: boolean;
      details: BgTaskFinishDetails;
    },
    retriesLeft = 10
  ): Promise<void> {
    if (!this.store.getMeta(sessionId)) return;

    if (this.pendingSessionOps.has(sessionId)) {
      if (retriesLeft > 0) {
        const timer = setTimeout(() => {
          void this.deliverTaskFinishNotification(sessionId, customMsg, retriesLeft - 1);
        }, 50);
        timer.unref?.();
      }
      return;
    }

    if (this.isSessionRunning(sessionId)) {
      const live = this.liveSessions.get(sessionId);
      if (live) {
        // Use steer (inner-loop queue) so completed background tasks inject immediately before
        // the next LLM call instead of stalling behind ongoing tool loops in followUp.
        runLog.info`task notification queued session=${shortSessionId(sessionId)} task=${customMsg.details.task_id} via=steer`;
        await live.session.sendCustomMessage(customMsg, {
          triggerTurn: true,
          deliverAs: "steer",
        });
      }
      return;
    }

    runLog.info`task notification wakeup session=${shortSessionId(sessionId)} task=${customMsg.details.task_id}`;
    await this.startBackgroundRun(sessionId, customMsg);
  }

  private async startBackgroundRun(
    sessionId: string,
    customMsg: {
      customType: string;
      content: string;
      display: boolean;
      details: BgTaskFinishDetails;
    }
  ): Promise<void> {
    const meta = this.store.getMeta(sessionId);
    if (!meta) return;
    if (this.isSessionRunning(sessionId) || this.pendingSessionOps.has(sessionId)) {
      await this.deliverTaskFinishNotification(sessionId, customMsg);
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
      if ("error" in ensured) return;
      const effectiveThinking = ensured.thinking;
      const effectiveProvider = ensured.resolvedMeta.provider || ensured.handle.session.model?.provider || provider;
      const effectiveModel = ensured.resolvedMeta.id || ensured.handle.session.model?.id || model;

      const prevRun = this.runs.get(sessionId);
      if (prevRun) {
        if (prevRun.cleanupTimer) {
          clearTimeout(prevRun.cleanupTimer);
          prevRun.cleanupTimer = undefined;
        }
        prevRun.closeSubscribers?.();
      }

      run = {
        runId: crypto.randomUUID(),
        sessionId,
        startedAt: Date.now(),
        provider: effectiveProvider,
        model: effectiveModel,
        providerReqStartAt: null,
        seq: 0,
        persistedSeq: 0,
        events: [],
        subscriber: null,
        pendingUiCalls: new Map(),
        pendingConfirmations: new Map(),
        pendingQuestions: new Map(),
        toolStartTimes: new Map(),
        toolCallArgs: new Map(),
        takeoverActive: false,
        takeoverSummary: "",
        takeoverTool: "",
        takeoverCallId: "",
        assistantTurnStartAt: null,
        assistantFirstTokenAt: null,
        initialUserDelivered: true,
        isFirstTurn: false,
        initialUserText: "",
        titleGenStarted: true,
        promptError: false,
        lastAssistantStopReason: "",
        aborted: false,
        finished: false,
      };
      this.runs.set(sessionId, run);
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
      this.pendingSessionOps.delete(sessionId);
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
    })();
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
      for (const q of run.pendingQuestions.values()) {
        writeEphemeralSseFrame(res, "question_request", {
          call_id: q.callId,
          question: q.request.question,
          options: q.request.options,
          multi_select: Boolean(q.request.multi_select),
          allow_custom: q.request.allow_custom !== false,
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
        sessionId,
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
        taskCtx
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
      const stateRef = (
        handle as unknown as {
          _stateRef?: { mode: AgentMode; vision: boolean; modelName: string };
        }
      )._stateRef;
      if (stateRef) {
        stateRef.vision = Boolean(resolved.meta.vision);
        stateRef.modelName = resolved.meta.name || resolved.meta.id;
      }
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

  private buildGuardExtension(
    sessionId: string,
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
        const dynamicSections = buildDynamicSections({
          mode: stateRef.mode,
          managedCloud: this.managedCloud,
          bundleDir: this.env.bundleDir,
          dataDir: this.env.dataDir,
          modelDisplayName: stateRef.modelName,
          vision: stateRef.vision,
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
            return { block: true, reason: "Run aborted by user", terminate: true };
          }
          if (decision.decision !== "allow") {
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

    const isRetry = Boolean(body.retry);
    const text = typeof body.text === "string" ? body.text.trim() : "";
    const images = normalizeImages(body.images);
    const attachments = normalizeAttachments(body.attachments);
    if (!isRetry && !text && images.length === 0 && attachments.length === 0) {
      return { handled: false, status: 400, error: "消息内容不能为空" };
    }
    const attachmentBlock = formatAttachmentPromptLines(attachments, this.env.workspaceRoot);
    const turnContextBlock = formatTurnContextBlock(body.turn_context);
    const allImageAttachments = attachments.length > 0 && attachments.every((a) => isImageAttachmentMeta(a));
    const promptText = [
      text || (attachments.length > 0 ? (allImageAttachments ? "请查看我上传的图片。" : "请查看我上传的附件。") : "请分析这张图片。"),
      attachmentBlock,
      turnContextBlock,
    ]
      .filter(Boolean)
      .join("\n\n");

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

      if (isRetry) {
        const sm = ensured.handle.sessionManager;
        const session = ensured.handle.session;
        const branch = sm.getBranch();
        let rewound = false;
        // Unwind a trailing failed/aborted assistant entry so the retried turn replaces it cleanly
        // without injecting a synthetic "continue" user message.
        for (let i = branch.length - 1; i >= 0; i--) {
          const entry = branch[i];
          if (entry?.type !== "message") continue;
          const msg = entry.message as unknown as Record<string, unknown>;
          const stopReason = typeof msg?.stopReason === "string" ? msg.stopReason : "";
          if (msg?.role === "assistant" && (stopReason === "error" || stopReason === "aborted")) {
            if (entry.parentId) {
              await session.navigateTree(entry.parentId);
              rewound = true;
            }
          }
          break;
        }
        if (rewound) {
          const reEnsured = await this.ensureLiveSession(
            sessionId,
            mode,
            provider,
            model,
            requestedThinking
          );
          if ("error" in reEnsured) {
            return { handled: false, status: reEnsured.status, error: reEnsured.error };
          }
          ensured = reEnsured;
        }
        const ctxMessages = ensured.handle.sessionManager.buildSessionContext().messages;
        const lastCtxMsg = ctxMessages[ctxMessages.length - 1];
        if (!lastCtxMsg || lastCtxMsg.role === "assistant") {
          return {
            handled: false,
            status: 400,
            error: "当前没有可重试的失败或中断消息",
          };
        }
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
        startedAt: Date.now(),
        provider: effectiveProvider,
        model: effectiveModel,
        providerReqStartAt: null,
        seq: 0,
        persistedSeq: 0,
        events: [],
        subscriber: null,
        pendingUiCalls: new Map(),
        pendingConfirmations: new Map(),
        pendingQuestions: new Map(),
        toolStartTimes: new Map(),
        toolCallArgs: new Map(),
        takeoverActive: false,
        takeoverSummary: "",
        takeoverTool: "",
        takeoverCallId: "",
        assistantTurnStartAt: null,
        assistantFirstTokenAt: null,
        initialUserDelivered: false,
        isFirstTurn,
        initialUserText: text || (attachments.length > 0 ? "图片处理" : "请分析这张图片。"),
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
      runLog.info`started session=${shortSessionId(sessionId)} mode=${mode} provider=${effectiveProvider} model=${effectiveModel} thinking=${effectiveThinking}${isRetry ? " retry=true" : ""}`;
    } finally {
      this.pendingSessionOps.delete(sessionId);
    }

    const session = ensured.handle.session;
    const sm = ensured.handle.sessionManager;
    const unsub = session.subscribe((ev: AgentSessionEvent) => {
      this.handleSessionEvent(run, session, sm, ev);
    });

    // Kick off first-turn title generation immediately in parallel with the agent loop (OpenCode pattern),
    // so long multi-tool turns get an AI title within seconds instead of waiting until turn completion.
    if (run.isFirstTurn && !run.titleGenStarted) {
      const meta = this.store.getMeta(run.sessionId);
      const userText = run.initialUserText.trim();
      if (meta && !meta.title_customized && userText) {
        run.titleGenStarted = true;
        run.titlePromise = this.generateSessionTitleAsync(
          run.sessionId,
          session.model,
          userText
        );
      }
    }

    // Execute prompt (or continue on retry) asynchronously while SSE stays open until run finishes
    void (async () => {
      try {
        if (isRetry) {
          await session.agent.continue();
        } else {
          await session.prompt(promptText, {
            ...(images.length > 0 ? { images } : {}),
            expandPromptTemplates: false,
          });
        }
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
      this.emitEvent(run, "auto_retry_start", {
        attempt: ev.attempt,
        max_attempts: ev.maxAttempts,
        ...(ev.delayMs !== undefined ? { delay_ms: ev.delayMs } : {}),
        ...(ev.errorMessage ? { error_message: ev.errorMessage } : {}),
      });
      return;
    }

    if (ev.type === "auto_retry_end") {
      const sid = shortSessionId(run.sessionId);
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
      const denied = isError && (resultText.includes("User denied") || resultText.includes("用户拒绝"));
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
      const sid = shortSessionId(run.sessionId);
      const dur = durationMs !== undefined ? formatDurationMs(durationMs) : "-";
      if (denied) {
        toolLog.info`denied session=${sid} tool=${ev.toolName} duration=${dur}`;
      } else if (isError) {
        toolLog.warning`failed session=${sid} tool=${ev.toolName} duration=${dur} error=${clipLogText(resultText || "error")}`;
      } else if (durationMs !== undefined && durationMs >= SLOW_TOOL_LOG_MS) {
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
        ...(durationMs !== undefined ? { duration_ms: durationMs } : {}),
      });
      if (!isError && !isFailedToolDetails(resultObj?.details)) {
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
        this.emitEvent(run, "message_complete", {
          role: "assistant",
          text,
          ...(thinking ? { thinking } : {}),
          stop_reason: stopReason,
        });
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

    // Clean any dangling pending UI calls or confirmations
    for (const callId of Array.from(run.pendingUiCalls.keys())) {
      this.settleUiCallError(run, callId, "Run ended");
    }

    for (const [callId, pending] of run.pendingConfirmations) {
      this.confirmCallToSession.delete(callId);
      pending.resolve({ decision: "deny", reason: "Run ended" });
    }
    run.pendingConfirmations.clear();

    for (const pending of Array.from(run.pendingQuestions.values())) {
      pending.resolve({ cancelled: true, selected: [] });
    }
    run.pendingQuestions.clear();

    this.shadowQueues.delete(run.sessionId);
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

      const currentRun = this.runs.get(sessionId);
      if (currentRun) {
        this.emitEvent(currentRun, "session_title_updated", {
          title: updated.title,
        });
      }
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
    body: {
      text?: string;
      images?: RunInputImage[];
      attachments?: RunInputAttachment[];
      turn_context?: RunTurnContext;
      behavior?: "steer" | "followUp";
    }
  ): Promise<{ ok: boolean; status: number; error?: string; behavior?: string }> {
    const handle = this.liveSessions.get(sessionId);
    if (!handle || !this.isSessionRunning(sessionId)) {
      return { ok: false, status: 409, error: "当前会话未在运行中，无法插话或排队" };
    }
    const text = typeof body.text === "string" ? body.text.trim() : "";
    const images = normalizeImages(body.images);
    const attachments = normalizeAttachments(body.attachments);
    if (!text && images.length === 0 && attachments.length === 0) {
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
    const attachmentBlock = formatAttachmentPromptLines(attachments, this.env.workspaceRoot);
    const turnContextBlock = formatTurnContextBlock(body.turn_context);
    const allImageAttachments = attachments.length > 0 && attachments.every((a) => isImageAttachmentMeta(a));
    const effectiveText = [
      text || (attachments.length > 0 ? (allImageAttachments ? "请查看我上传的图片。" : "请查看我上传的附件。") : "请分析这张图片。"),
      attachmentBlock,
      turnContextBlock,
    ]
      .filter(Boolean)
      .join("\n\n");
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
    this.clearProviderWaitTimer(run);
    runLog.warning`abort requested session=${shortSessionId(sessionId)}`;
    this.setTakeover(run, false);

    // Immediately reject pending UI tools and confirmations so any suspended tool unblocks
    for (const callId of Array.from(run.pendingUiCalls.keys())) {
      this.settleUiCallError(run, callId, "Run aborted by user");
    }

    for (const [callId, pending] of run.pendingConfirmations) {
      this.confirmCallToSession.delete(callId);
      pending.resolve({ decision: "deny", reason: "Run aborted by user" });
    }
    run.pendingConfirmations.clear();

    for (const pending of Array.from(run.pendingQuestions.values())) {
      pending.resolve({ cancelled: true, selected: [] });
    }
    run.pendingQuestions.clear();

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
    return { ok: true, status: 200 };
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
          images: Array<{
            data: string;
            mime_type: string;
            name?: string;
            uploaded_filename?: string;
            preview_url?: string;
            size?: number;
            path?: string;
          }>;
        };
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

    const restoredImages: Array<{
      data: string;
      mime_type: string;
      name?: string;
      uploaded_filename?: string;
      preview_url?: string;
      size?: number;
      path?: string;
    }> = [
      ...removed.attachments.map((att) => {
        const previewUrl = `/api/agent/attachments/${encodeURIComponent(att.filename)}`;
        return {
          data: previewUrl,
          mime_type: att.mime_type || "application/octet-stream",
          name: att.name || att.filename,
          uploaded_filename: att.filename,
          preview_url: previewUrl,
          ...(att.size !== undefined ? { size: att.size } : {}),
          ...(att.path ? { path: att.path } : {}),
        };
      }),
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
    };
  }

  async promoteQueueItem(
    sessionId: string,
    itemId: string
  ): Promise<{ ok: true; status: 200 } | { ok: false; status: number; error: string }> {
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

  private isUserLikeEntry(entry: ReturnType<SessionManager["getEntry"]>): boolean {
    if (!entry) return false;
    const raw = entry as unknown as Record<string, unknown>;
    if (raw.type === "message") {
      const msg = raw.message as Record<string, unknown> | undefined;
      return msg?.role === "user";
    }
    return raw.type === "custom_message";
  }

  private extractRollbackEditorDraft(
    entry: ReturnType<SessionManager["getEntry"]>
  ): {
    text: string;
    images: Array<{
      data: string;
      mime_type: string;
      name?: string;
      uploaded_filename?: string;
      preview_url?: string;
      size?: number;
      path?: string;
    }>;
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
    const images = extracted.images.map((img) => {
      const isUploaded = img.data.startsWith("/api/agent/attachments/");
      const uploadedFilename =
        img.uploaded_filename ||
        (isUploaded ? decodeURIComponent(img.data.slice("/api/agent/attachments/".length)) : undefined);
      return {
        data: img.data,
        mime_type: img.mime_type,
        ...(img.name ? { name: img.name } : {}),
        ...(img.size !== undefined ? { size: img.size } : {}),
        ...(img.path ? { path: img.path } : {}),
        ...(uploadedFilename
          ? { uploaded_filename: uploadedFilename, preview_url: img.data }
          : img.data.startsWith("/")
            ? { preview_url: img.data }
            : {}),
      };
    });
    return { text, images };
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
    exact = false
  ): Promise<
    | {
        ok: true;
        leaf_id: string | null;
        prev_leaf_id: string | null;
        messages: ReturnType<typeof serializeBranchMessages>;
        tree: ReturnType<typeof buildTreeResponse>;
        context_usage: SessionContextUsage;
        editor_text?: string;
        editor_images?: Array<{
          data: string;
          mime_type: string;
          name?: string;
          uploaded_filename?: string;
          preview_url?: string;
          size?: number;
          path?: string;
        }>;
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
      let prevLeafId: string | null = null;
      let editorDraft:
        | {
            text: string;
            images: Array<{
              data: string;
              mime_type: string;
              name?: string;
              uploaded_filename?: string;
              preview_url?: string;
              size?: number;
              path?: string;
            }>;
          }
        | undefined;

      if (handle) {
        try {
          handle.session.clearQueue();
        } catch {
          // ignore
        }
        sm = handle.sessionManager;
        prevLeafId = sm.getLeafId();
        const entry = sm.getEntry(targetId);
        if (!entry) {
          return { ok: false, status: 404, error: `未找到目标节点 ${targetId}` };
        }
        if (exact) {
          if (prevLeafId !== targetId) {
            if (this.isUserLikeEntry(entry)) {
              // Exact jump to a user leaf (e.g. undo-revert): branch directly without stepping to parent.
              sm.branch(targetId);
              this.disposeLiveHandle(sessionId, handle);
            } else {
              await handle.session.navigateTree(targetId);
            }
          }
        } else {
          const draft = this.extractRollbackEditorDraft(entry);
          const isCurrentLeaf = prevLeafId === targetId;
          if (isCurrentLeaf && draft !== undefined) {
            // AgentSession.navigateTree no-ops when targetId === currentLeafId; withdraw user leaf explicitly.
            editorDraft = draft;
            if (entry.parentId === null) {
              sm.resetLeaf();
              this.disposeLiveHandle(sessionId, handle);
            } else {
              const parentEntry = sm.getEntry(entry.parentId);
              if (this.isUserLikeEntry(parentEntry)) {
                // Avoid calling session.navigateTree on a user parent (which would double-skip to grandparent).
                sm.branch(entry.parentId);
                this.disposeLiveHandle(sessionId, handle);
              } else {
                await handle.session.navigateTree(entry.parentId);
              }
            }
          } else {
            await handle.session.navigateTree(targetId);
            if (draft !== undefined) {
              editorDraft = draft;
            }
          }
        }
        handle.lastUsedAt = Date.now();
      } else {
        sm = this.store.openManager(sessionId);
        if (!sm) {
          return { ok: false, status: 404, error: "会话不存在" };
        }
        prevLeafId = sm.getLeafId();
        const entry = sm.getEntry(targetId);
        if (!entry) {
          return { ok: false, status: 404, error: `未找到目标节点 ${targetId}` };
        }
        if (exact) {
          if (prevLeafId !== targetId) {
            sm.branch(targetId);
          }
        } else {
          editorDraft = this.extractRollbackEditorDraft(entry);
          if (editorDraft !== undefined) {
            if (entry.parentId === null) {
              sm.resetLeaf();
            } else {
              sm.branch(entry.parentId);
            }
          } else {
            sm.branch(targetId);
          }
        }
      }

      this.lastTurnMetrics.delete(sessionId);
      const latestMeta = this.store.syncSessionState(sessionId, sm, { touch: true }) || meta;
      const activeHandle = this.liveSessions.get(sessionId);
      return {
        ok: true,
        leaf_id: sm.getLeafId(),
        prev_leaf_id: prevLeafId,
        messages: serializeBranchMessages(sm.getBranch()),
        tree: buildTreeResponse(sm),
        context_usage: this.getContextUsageSnapshot(latestMeta, sm, activeHandle?.session),
        ...(editorDraft !== undefined ? { editor_text: editorDraft.text } : {}),
        ...(editorDraft && editorDraft.images.length > 0 ? { editor_images: editorDraft.images } : {}),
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
      queued: this.getQueuedMessages(sessionId, handle?.session),
      active_tasks: this.taskRuntime.listActiveTasks(sessionId),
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
    this.taskRuntime.dispose();
    for (const entry of Array.from(this.globalEventClients)) {
      clearInterval(entry.hb);
      try {
        if (!entry.res.writableEnded && !entry.res.destroyed) entry.res.end();
      } catch {
        // ignore
      }
    }
    this.globalEventClients.clear();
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
