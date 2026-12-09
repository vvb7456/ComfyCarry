import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  SessionManager,
  type SessionEntry,
  type SessionMessageEntry,
} from "@earendil-works/pi-coding-agent";
import type { RuntimeEnv } from "./config.js";
import { normalizeMode, normalizeThinking } from "./config.js";
import { writeFileAtomicSync } from "./fs-utils.js";
import { clipLogText, getAgentLogger, shortSessionId } from "./logger.js";
import { resolveEffectiveThinkingLevel } from "./thinking.js";
import { extractFileDiff, type FileDiffInfo } from "./tools/file-diff.js";
import { getToolLabel } from "./tools/metadata.js";
import { getToolCategory } from "./tools/registry.js";
import type {
  AgentConfig,
  AgentDefaultThinking,
  AgentMode,
  CatalogModel,
  RunInputAttachment,
  RunTurnContext,
  SerializedImage,
  SerializedMessage,
  SerializedToolCall,
  SessionMeta,
  SessionStatus,
  SessionSummary,
  TreeNodeSummary,
} from "./types.js";

const storeLog = getAgentLogger("session-store");

function isEnoentError(err: unknown): boolean {
  return Boolean(err && typeof err === "object" && (err as NodeJS.ErrnoException).code === "ENOENT");
}

function formatError(err: unknown): string {
  return clipLogText(err instanceof Error ? err.message : String(err));
}

const ATTACHED_IMAGE_LINE_RE =
  /^\[Uploaded attachment:\s*([^\s|\]]+)(?:\s*\|([^\]]*))?\]$/gm;
const TURN_CONTEXT_BLOCK_RE = /\n*<turn_context>[\s\S]*?<\/turn_context>\n*/g;

const IMAGE_EXT_TO_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".gif": "image/gif",
};

const VIDEO_EXT_TO_MIME: Record<string, string> = {
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mkv": "video/x-matroska",
  ".avi": "video/x-msvideo",
};

function inferAttachmentMime(filename: string, explicitMime?: string): string {
  const clean = (explicitMime || "").split(";")[0].trim().toLowerCase();
  if (clean && clean !== "application/octet-stream") return clean;
  const ext = path.extname(filename).toLowerCase();
  if (IMAGE_EXT_TO_MIME[ext]) return IMAGE_EXT_TO_MIME[ext];
  if (VIDEO_EXT_TO_MIME[ext]) return VIDEO_EXT_TO_MIME[ext];
  if (ext === ".json") return "application/json";
  if (ext === ".pdf") return "application/pdf";
  if (ext === ".txt" || ext === ".log" || ext === ".md" || ext === ".py" || ext === ".yaml" || ext === ".yml" || ext === ".csv") {
    return "text/plain";
  }
  return clean || "application/octet-stream";
}

const RASTER_IMAGE_MIMES = new Set(Object.values(IMAGE_EXT_TO_MIME));

export function isImageAttachmentMeta(a: Pick<RunInputAttachment, "filename" | "mime_type">): boolean {
  const mime = inferAttachmentMime(a.filename, a.mime_type);
  return RASTER_IMAGE_MIMES.has(mime);
}

function isVideoAttachmentMeta(a: Pick<RunInputAttachment, "filename" | "mime_type">): boolean {
  const mime = inferAttachmentMime(a.filename, a.mime_type);
  return mime.startsWith("video/");
}

function formatBytesCompact(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace(/\.0$/, "")} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "")} MB`;
}

function sanitizeTurnField(value: unknown, maxLen = 64): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\r\n<>|]/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

export function normalizeTurnContext(raw: unknown): RunTurnContext | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const route = sanitizeTurnField(obj.route, 64);
  const tab = sanitizeTurnField(obj.tab, 48);
  const modelType = sanitizeTurnField(obj.model_type, 64);
  if (!route && !tab && !modelType) return undefined;
  return {
    ...(route ? { route } : {}),
    ...(tab ? { tab } : {}),
    ...(modelType ? { model_type: modelType } : {}),
  };
}

function formatLocalTimestamp(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const y = now.getFullYear();
  const mo = pad(now.getMonth() + 1);
  const d = pad(now.getDate());
  const h = pad(now.getHours());
  const mi = pad(now.getMinutes());
  const offsetMin = -now.getTimezoneOffset();
  let tz = "UTC";
  if (offsetMin !== 0) {
    const sign = offsetMin > 0 ? "+" : "-";
    const abs = Math.abs(offsetMin);
    const oh = Math.floor(abs / 60);
    const om = abs % 60;
    tz = om === 0 ? `UTC${sign}${oh}` : `UTC${sign}${oh}:${pad(om)}`;
  }
  return `${y}-${mo}-${d} ${h}:${mi} ${tz}`;
}

export function formatTurnContextBlock(rawCtx?: unknown, now = new Date()): string {
  const ctx = normalizeTurnContext(rawCtx);
  const parts = [`Time: ${formatLocalTimestamp(now)}`];
  if (ctx?.route) {
    const details: string[] = [];
    if (ctx.tab) details.push(`tab: ${ctx.tab}`);
    if (ctx.model_type) details.push(`model_type: ${ctx.model_type}`);
    parts.push(
      details.length > 0 ? `Page: ${ctx.route} (${details.join(", ")})` : `Page: ${ctx.route}`
    );
  }
  return `<turn_context>\n${parts.join(" | ")}\n</turn_context>`;
}

export function stripTurnContextBlock(rawText: string): string {
  if (!rawText || !rawText.includes("<turn_context>")) return rawText;
  return rawText.replace(TURN_CONTEXT_BLOCK_RE, "\n\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function normalizeAttachments(raw: unknown): RunInputAttachment[] {
  if (!Array.isArray(raw)) return [];
  const out: RunInputAttachment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const filename = typeof obj.filename === "string" ? obj.filename.trim() : "";
    if (!filename || filename.includes("..") || filename.startsWith("/")) continue;
    const width = typeof obj.width === "number" && Number.isFinite(obj.width) ? Math.round(obj.width) : undefined;
    const height = typeof obj.height === "number" && Number.isFinite(obj.height) ? Math.round(obj.height) : undefined;
    const size = typeof obj.size === "number" && Number.isFinite(obj.size) && obj.size >= 0 ? Math.round(obj.size) : undefined;
    const attPath = typeof obj.path === "string" && obj.path.trim() ? obj.path.trim().replace(/[\r\n|\]]/g, "") : undefined;
    const origName = typeof obj.name === "string" && obj.name.trim() ? obj.name.trim().replace(/[\r\n|\]]/g, "") : undefined;
    const mimeType = typeof obj.mime_type === "string" && obj.mime_type.trim() ? obj.mime_type.trim().replace(/[\r\n|\]]/g, "") : undefined;
    out.push({
      filename,
      ...(origName ? { name: origName } : {}),
      ...(width ? { width } : {}),
      ...(height ? { height } : {}),
      ...(size !== undefined ? { size } : {}),
      ...(attPath ? { path: attPath } : {}),
      ...(mimeType ? { mime_type: mimeType } : {}),
    });
  }
  return out;
}

export function formatAttachmentPromptLines(
  attachments: RunInputAttachment[],
  workspaceRoot?: string
): string {
  if (attachments.length === 0) return "";
  const rootPosix = (workspaceRoot || "").replace(/\\/g, "/").replace(/\/+$/, "");
  return attachments
    .map((a) => {
      const mime = inferAttachmentMime(a.filename, a.mime_type);
      const dims = a.width && a.height ? ` | ${a.width}x${a.height}` : "";
      const sizePart = typeof a.size === "number" && a.size > 0 ? ` | size=${a.size} (${formatBytesCompact(a.size)})` : "";
      const orig = a.name && a.name !== a.filename ? ` | original=${a.name}` : "";
      const absPath = a.path || (rootPosix ? `${rootPosix}/.Pi_Agent/attachments/${a.filename}` : `.Pi_Agent/attachments/${a.filename}`);
      const pathPart = ` | path=${absPath}`;
      const mimePart = ` | mime=${mime}`;
      if (isImageAttachmentMeta(a)) {
        return `[Uploaded attachment: ${a.filename}${dims}${orig}${pathPart}${mimePart} | use view_media(filename="${a.filename}", source="attachment") to inspect, gen_media(action="read_metadata", source="attachment", filename="${a.filename}") to read embedded prompt/parameters, or gen_media(action="copy_to_input", source="attachment", filename="${a.filename}") before using it in ComfyUI]`;
      }
      if (isVideoAttachmentMeta(a)) {
        return `[Uploaded attachment: ${a.filename}${sizePart}${orig}${pathPart}${mimePart} | use view_media(filename="${a.filename}", source="attachment") to preview sampled frames; to use it in ComfyUI, copy it into input/ via gen_media(action="copy_to_input", source="attachment", filename="${a.filename}")]`;
      }
      return `[Uploaded attachment: ${a.filename}${sizePart}${orig}${pathPart}${mimePart}]`;
    })
    .join("\n");
}

export function extractUploadedAttachmentImages(rawText: string): {
  text: string;
  images: SerializedImage[];
} {
  const images: SerializedImage[] = [];
  const withoutTurnCtx = stripTurnContextBlock(rawText);
  if (!withoutTurnCtx || !withoutTurnCtx.includes("[Uploaded attachment:")) {
    return { text: withoutTurnCtx, images };
  }
  const cleaned = withoutTurnCtx
    .replace(ATTACHED_IMAGE_LINE_RE, (_full, filename: string, metaRaw?: string) => {
      const cleanName = filename.trim();
      if (cleanName) {
        const url = `/api/agent/attachments/${encodeURIComponent(cleanName)}`;
        let origName: string | undefined;
        let mime: string | undefined;
        let attPath: string | undefined;
        let size: number | undefined;
        if (metaRaw) {
          for (const seg of metaRaw.split("|")) {
            const trimmed = seg.trim();
            if (trimmed.startsWith("original=")) {
              origName = trimmed.slice("original=".length).trim() || undefined;
            } else if (trimmed.startsWith("mime=")) {
              mime = trimmed.slice("mime=".length).trim() || undefined;
            } else if (trimmed.startsWith("path=")) {
              attPath = trimmed.slice("path=".length).trim() || undefined;
            } else if (trimmed.startsWith("size=")) {
              const n = parseInt(trimmed.slice("size=".length), 10);
              if (Number.isFinite(n) && n >= 0) size = n;
            }
          }
        }
        const resolvedMime = inferAttachmentMime(cleanName, mime);
        images.push({
          data: url,
          mime_type: resolvedMime,
          name: origName || cleanName,
          uploaded_filename: cleanName,
          ...(size !== undefined ? { size } : {}),
          ...(attPath ? { path: attPath } : {}),
        });
      }
      return "";
    })
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { text: cleaned, images };
}

type SerializedToolCallWithDiff = SerializedToolCall & { file_diff?: FileDiffInfo };

function extractTextAndImages(content: unknown): {
  text: string;
  thinking: string;
  images: SerializedImage[];
  toolCalls: SerializedToolCallWithDiff[];
} {
  const textParts: string[] = [];
  const thinkingParts: string[] = [];
  const images: SerializedImage[] = [];
  const toolCalls: SerializedToolCallWithDiff[] = [];

  if (typeof content === "string") {
    textParts.push(content);
  } else if (Array.isArray(content)) {
    for (const part of content) {
      if (!part || typeof part !== "object") continue;
      const p = part as Record<string, unknown>;
      if (p.type === "text" && typeof p.text === "string") {
        textParts.push(p.text);
      } else if (p.type === "thinking" && typeof p.thinking === "string") {
        thinkingParts.push(p.thinking);
      } else if (p.type === "image" && typeof p.data === "string") {
        images.push({
          data: p.data,
          mime_type:
            typeof p.mimeType === "string"
              ? p.mimeType
              : typeof p.mime_type === "string"
                ? p.mime_type
                : "image/png",
        });
      } else if (p.type === "toolCall" && typeof p.id === "string" && typeof p.name === "string") {
        toolCalls.push({
          id: p.id,
          name: p.name,
          label: getToolLabel(p.name),
          arguments:
            p.arguments && typeof p.arguments === "object" && !Array.isArray(p.arguments)
              ? (p.arguments as Record<string, unknown>)
              : {},
          category: getToolCategory(p.name),
          status: "done",
        });
      }
    }
  }

  return {
    text: textParts.join(""),
    thinking: thinkingParts.join(""),
    images,
    toolCalls,
  };
}

export function extractUserMessageContent(content: unknown): {
  text: string;
  images: SerializedImage[];
} {
  const extracted = extractTextAndImages(content);
  const fromMarkers = extractUploadedAttachmentImages(extracted.text);
  const inlineImages = extracted.images
    .filter((img) => Boolean(img.data))
    .map((img) => ({
      ...img,
      mime_type: img.mime_type.trim() || "image/png",
    }));
  return {
    text: fromMarkers.text,
    images: [...inlineImages, ...fromMarkers.images],
  };
}

export const BG_TASK_FINISH_CUSTOM_TYPE = "bg_task_finish";

export interface BgTaskFinishDetails {
  task_id: string;
  label: string;
  kind: string;
  status: string;
  summary: string;
  duration_ms?: number;
  result_text?: string;
}

export function serializeBranchMessages(entries: SessionEntry[]): SerializedMessage[] {
  const messages: SerializedMessage[] = [];
  const toolCallLookup = new Map<string, SerializedToolCallWithDiff>();

  for (const entry of entries) {
    if (entry.type === "custom_message") {
      if (entry.customType === BG_TASK_FINISH_CUSTOM_TYPE) {
        const d =
          entry.details && typeof entry.details === "object"
            ? (entry.details as Partial<BgTaskFinishDetails>)
            : {};
        const taskId = typeof d.task_id === "string" && d.task_id ? d.task_id : entry.id;
        const label = typeof d.label === "string" && d.label ? d.label : "Background task";
        const status = typeof d.status === "string" && d.status ? d.status : "done";
        const prefix = status === "done" ? "finish" : status;
        const resultText =
          typeof d.result_text === "string" && d.result_text
            ? d.result_text
            : typeof d.summary === "string" && d.summary
              ? d.summary
              : undefined;
        const durationMs =
          typeof d.duration_ms === "number" && Number.isFinite(d.duration_ms)
            ? d.duration_ms
            : undefined;
        messages.push({
          id: entry.id,
          parent_id: entry.parentId ?? null,
          role: "assistant",
          timestamp: Date.parse(entry.timestamp) || Date.now(),
          text: "",
          tool_calls: [
            {
              id: `finish_${taskId}`,
              name: "bg_task",
              label: `${prefix} · ${label}`,
              arguments: {},
              category: "native",
              status: status === "done" ? "done" : "error",
              ...(resultText ? { result: resultText } : {}),
              ...(durationMs !== undefined ? { duration_ms: durationMs } : {}),
            },
          ],
        });
      }
      continue;
    }
    if (entry.type !== "message") continue;
    const msgEntry = entry as SessionMessageEntry;
    const msg = msgEntry.message as unknown as Record<string, unknown>;
    if (!msg || typeof msg !== "object") continue;
    const role = String(msg.role || "");
    const timestamp = Number(msg.timestamp || Date.parse(entry.timestamp) || Date.now());

    if (role === "user") {
      const { text, images } = extractUserMessageContent(msg.content);
      messages.push({
        id: entry.id,
        parent_id: entry.parentId ?? null,
        role: "user",
        timestamp,
        text,
        ...(images.length > 0 ? { images } : {}),
      });
    } else if (role === "assistant") {
      const { text, thinking, images, toolCalls } = extractTextAndImages(msg.content);
      for (const tc of toolCalls) {
        toolCallLookup.set(tc.id, tc);
      }
      const stopReason = typeof msg.stopReason === "string" ? msg.stopReason : "";
      const errorMessage = typeof msg.errorMessage === "string" ? msg.errorMessage : "";
      messages.push({
        id: entry.id,
        parent_id: entry.parentId ?? null,
        role: "assistant",
        timestamp,
        text: text || (stopReason === "error" && errorMessage ? `[Error] ${errorMessage}` : ""),
        ...(thinking ? { thinking } : {}),
        ...(images.length > 0 ? { images } : {}),
        ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
        ...(stopReason === "aborted" ? { aborted: true } : {}),
        ...(stopReason === "error" ? { is_error: true } : {}),
      });
    } else if (role === "toolResult") {
      const toolCallId = typeof msg.toolCallId === "string" ? msg.toolCallId : "";
      const toolName = typeof msg.toolName === "string" ? msg.toolName : "";
      const isError = Boolean(msg.isError);
      const { text, images } = extractTextAndImages(msg.content);
      const matched = toolCallId ? toolCallLookup.get(toolCallId) : undefined;
      if (matched) {
        matched.result = text;
        if (images.length > 0) {
          matched.images = images;
        }
        const fileDiff = extractFileDiff({
          toolName: toolName || matched.name,
          args: matched.arguments,
          details: msg.details,
          isError,
        });
        if (fileDiff) {
          matched.file_diff = fileDiff;
        }
        matched.is_error = isError;
        matched.status = isError
          ? text.includes("用户拒绝")
            ? "denied"
            : "error"
          : "done";
      } else if (images.length > 0) {
        // Fallback standalone tool message only when no matching assistant toolCall was found
        messages.push({
          id: entry.id,
          parent_id: entry.parentId ?? null,
          role: "tool",
          timestamp,
          text,
          images,
          tool_call_id: toolCallId,
          tool_name: toolName,
          is_error: isError,
        });
      }
    }
  }

  return messages;
}

export function buildTreeResponse(sm: SessionManager): {
  leaf_id: string | null;
  nodes: TreeNodeSummary[];
} {
  const leafId = sm.getLeafId();
  const activeBranch = new Set(sm.getBranch().map((e) => e.id));
  const entries = sm.getEntries();
  const entryById = new Map<string, SessionEntry>();
  for (const e of entries) {
    entryById.set(e.id, e);
  }

  // Filter to user-visible tree nodes (skip toolResult, system, and metadata entries)
  const kept: Array<{ entry: SessionEntry; role: string; preview: string }> = [];
  const keptIds = new Set<string>();
  for (const e of entries) {
    if (e.type !== "message" && e.type !== "branch_summary" && e.type !== "compaction") {
      continue;
    }
    let role: string = e.type;
    let preview = "";
    if (e.type === "message") {
      const msg = (e as SessionMessageEntry).message as unknown as Record<string, unknown>;
      role = String(msg?.role || "message");
      if (role === "toolResult" || role === "system") continue;
      const { text, toolCalls } = extractTextAndImages(msg?.content);
      const cleanedText = role === "user" ? extractUploadedAttachmentImages(text).text : text.trim();
      preview =
        cleanedText ||
        (toolCalls.length > 0 ? `[调用工具: ${toolCalls.map((t) => t.name).join(", ")}]` : "");
    } else if (e.type === "branch_summary") {
      preview = String((e as unknown as Record<string, unknown>).summary || "分支摘要");
    } else if (e.type === "compaction") {
      preview = "上下文压缩检查点";
    }
    if (preview.length > 120) {
      preview = `${preview.slice(0, 120)}...`;
    }
    kept.push({ entry: e, role, preview });
    keptIds.add(e.id);
  }

  // Collapse each kept node's parent_id upward to its nearest kept ancestor
  const resolveKeptParent = (startParentId: string | null | undefined): string | null => {
    let cur = startParentId ?? null;
    const visited = new Set<string>();
    while (cur && !visited.has(cur)) {
      if (keptIds.has(cur)) return cur;
      visited.add(cur);
      cur = entryById.get(cur)?.parentId ?? null;
    }
    return null;
  };

  const collapsedParentById = new Map<string, string | null>();
  const childCounts = new Map<string, number>();
  for (const item of kept) {
    const parentId = resolveKeptParent(item.entry.parentId);
    collapsedParentById.set(item.entry.id, parentId);
    if (parentId) {
      childCounts.set(parentId, (childCounts.get(parentId) || 0) + 1);
    }
  }

  const nodes: TreeNodeSummary[] = kept.map(({ entry: e, role, preview }) => {
    const label = sm.getLabel(e.id);
    return {
      id: e.id,
      parent_id: collapsedParentById.get(e.id) ?? null,
      type: e.type,
      timestamp: e.timestamp,
      role,
      preview,
      ...(label ? { label } : {}),
      is_on_active_branch: activeBranch.has(e.id),
      children_count: childCounts.get(e.id) || 0,
    };
  });

  return { leaf_id: leafId, nodes };
}

export class SessionStore {
  private readonly env: RuntimeEnv;
  private readonly sessionsDir: string;
  private readonly indexPath: string;
  private index = new Map<string, SessionMeta>();

  constructor(env: RuntimeEnv) {
    this.env = env;
    this.sessionsDir = path.join(env.dataDir, "sessions");
    this.indexPath = path.join(env.dataDir, "sessions_index.json");
  }

  init(): void {
    fs.mkdirSync(this.sessionsDir, { recursive: true });
    this.loadIndex();
  }

  getSessionCount(): number {
    return this.index.size;
  }

  private loadIndex(): void {
    this.index.clear();
    try {
      if (fs.existsSync(this.indexPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.indexPath, "utf8")) as unknown[];
        if (Array.isArray(parsed)) {
          for (const raw of parsed) {
            if (!raw || typeof raw !== "object") continue;
            const item = raw as Record<string, unknown>;
            if (typeof item.id === "string" && typeof item.file === "string" && item.file) {
              const now = new Date().toISOString();
              const leafId =
                typeof item.leaf_id === "string"
                  ? item.leaf_id
                  : item.leaf_id === null
                    ? null
                    : undefined;
              const messageCount =
                typeof item.message_count === "number" &&
                Number.isFinite(item.message_count) &&
                item.message_count >= 0
                  ? Math.floor(item.message_count)
                  : undefined;
              this.index.set(item.id, {
                id: item.id,
                title: typeof item.title === "string" && item.title ? item.title : "新对话",
                title_customized: Boolean(item.title_customized),
                file: item.file,
                created_at: typeof item.created_at === "string" ? item.created_at : now,
                updated_at: typeof item.updated_at === "string" ? item.updated_at : now,
                mode: normalizeMode(item.mode, "native"),
                provider: typeof item.provider === "string" ? item.provider : "",
                model: typeof item.model === "string" ? item.model : "",
                thinking: normalizeThinking(item.thinking, "off"),
                ...(leafId !== undefined ? { leaf_id: leafId } : {}),
                ...(messageCount !== undefined ? { message_count: messageCount } : {}),
              });
            }
          }
        }
      }
    } catch (err) {
      if (!isEnoentError(err)) {
        storeLog.warning`failed to load sessions index path=${this.indexPath} error=${formatError(err)}`;
      }
    }

    // Reconcile any .jsonl session files present on disk that aren't in index
    try {
      for (const name of fs.readdirSync(this.sessionsDir)) {
        if (!name.endsWith(".jsonl")) continue;
        const fullPath = path.join(this.sessionsDir, name);
        const already = Array.from(this.index.values()).some((m) => m.file === fullPath);
        if (already) continue;
        try {
          const sm = SessionManager.open(fullPath, this.sessionsDir);
          const id = sm.getSessionId();
          const stat = fs.statSync(fullPath);
          this.index.set(id, {
            id,
            title: sm.getSessionName() || "新对话",
            title_customized: false,
            file: fullPath,
            created_at: stat.birthtime.toISOString(),
            updated_at: stat.mtime.toISOString(),
            mode: "native",
            provider: "",
            model: "",
            thinking: "off",
            leaf_id: sm.getLeafId(),
            message_count: serializeBranchMessages(sm.getBranch()).length,
          });
        } catch (err) {
          if (!isEnoentError(err)) {
            storeLog.warning`skipping unreadable session file file=${name} error=${formatError(err)}`;
          }
        }
      }
    } catch (err) {
      if (!isEnoentError(err)) {
        storeLog.warning`failed to scan sessions dir dir=${this.sessionsDir} error=${formatError(err)}`;
      }
    }
    this.saveIndex();
  }

  private saveIndex(): void {
    try {
      const list = Array.from(this.index.values());
      writeFileAtomicSync(this.indexPath, JSON.stringify(list, null, 2));
    } catch (err) {
      storeLog.warning`failed to persist sessions index path=${this.indexPath} error=${formatError(err)}`;
    }
  }

  createSession(
    cfg: AgentConfig,
    opts?: {
      title?: string;
      mode?: AgentMode;
      provider?: string;
      model?: string;
      thinking?: AgentDefaultThinking;
    },
    resolvedModel?: Pick<
      CatalogModel,
      "provider" | "id" | "reasoning" | "thinking_levels" | "thinking_can_disable"
    >
  ): { meta: SessionMeta; manager: SessionManager } {
    fs.mkdirSync(this.sessionsDir, { recursive: true });
    const id = crypto.randomUUID();
    const sm = SessionManager.create(this.env.workspaceRoot, this.sessionsDir, { id });
    const sessionFile = sm.getSessionFile() || path.join(this.sessionsDir, `${id}.jsonl`);
    const now = new Date().toISOString();
    const title = (opts?.title || "").trim() || "新对话";

    // Ensure session header is persisted immediately so open() works even before first message
    sm.appendSessionInfo(title);

    const provider = (opts?.provider?.trim() || resolvedModel?.provider || cfg.default_provider || "").trim();
    const model = (opts?.model?.trim() || resolvedModel?.id || cfg.default_model || "").trim();
    const thinking = resolveEffectiveThinkingLevel({
      requested: opts?.thinking,
      configDefault: cfg.default_thinking,
      model: resolvedModel,
    });

    const meta: SessionMeta = {
      id: sm.getSessionId(),
      title,
      title_customized: false,
      file: sessionFile,
      created_at: now,
      updated_at: now,
      mode: normalizeMode(opts?.mode, cfg.default_mode),
      provider,
      model,
      thinking,
      leaf_id: sm.getLeafId(),
      message_count: 0,
    };
    this.index.set(meta.id, meta);
    this.saveIndex();
    return { meta, manager: sm };
  }

  getMeta(sessionId: string): SessionMeta | undefined {
    return this.index.get(sessionId);
  }

  openManager(sessionId: string): SessionManager | undefined {
    const meta = this.index.get(sessionId);
    if (!meta) return undefined;
    if (!fs.existsSync(meta.file)) {
      const sm = SessionManager.create(this.env.workspaceRoot, this.sessionsDir, { id: meta.id });
      meta.file = sm.getSessionFile() || meta.file;
      sm.appendSessionInfo(meta.title);
      meta.leaf_id = sm.getLeafId();
      meta.message_count = 0;
      this.saveIndex();
      return sm;
    }
    const sm = SessionManager.open(meta.file, this.sessionsDir);
    if (meta.leaf_id === null) {
      sm.resetLeaf();
    } else if (typeof meta.leaf_id === "string" && meta.leaf_id && sm.getEntry(meta.leaf_id)) {
      sm.branch(meta.leaf_id);
    }
    return sm;
  }

  updateMeta(
    sessionId: string,
    patch: Partial<
      Pick<
        SessionMeta,
        "title" | "title_customized" | "mode" | "provider" | "model" | "thinking" | "leaf_id" | "message_count"
      >
    >
  ): SessionMeta | undefined {
    const existing = this.index.get(sessionId);
    if (!existing) return undefined;
    if (typeof patch.title === "string" && patch.title.trim()) {
      existing.title = patch.title.trim().slice(0, 120);
    }
    if (typeof patch.title_customized === "boolean") {
      existing.title_customized = patch.title_customized;
    }
    if (patch.mode !== undefined) {
      existing.mode = normalizeMode(patch.mode, existing.mode);
    }
    if (typeof patch.provider === "string") {
      existing.provider = patch.provider.trim();
    }
    if (typeof patch.model === "string") {
      existing.model = patch.model.trim();
    }
    if (patch.thinking !== undefined) {
      existing.thinking = normalizeThinking(patch.thinking, existing.thinking);
    }
    if (patch.leaf_id !== undefined) {
      existing.leaf_id = patch.leaf_id;
    }
    if (
      typeof patch.message_count === "number" &&
      Number.isFinite(patch.message_count) &&
      patch.message_count >= 0
    ) {
      existing.message_count = Math.floor(patch.message_count);
    }
    existing.updated_at = new Date().toISOString();
    this.index.set(sessionId, existing);
    this.saveIndex();
    return existing;
  }

  syncSessionState(
    sessionId: string,
    sm: SessionManager,
    opts?: { touch?: boolean }
  ): SessionMeta | undefined {
    const existing = this.index.get(sessionId);
    if (!existing) return undefined;
    existing.leaf_id = sm.getLeafId();
    existing.message_count = serializeBranchMessages(sm.getBranch()).length;
    if (opts?.touch !== false) {
      existing.updated_at = new Date().toISOString();
    }
    this.index.set(sessionId, existing);
    this.saveIndex();
    return existing;
  }

  updateLeafId(sessionId: string, leafId: string | null): void {
    const existing = this.index.get(sessionId);
    if (!existing || existing.leaf_id === leafId) return;
    existing.leaf_id = leafId;
    this.index.set(sessionId, existing);
    this.saveIndex();
  }

  setAutoGeneratedTitle(sessionId: string, title: string): SessionMeta | undefined {
    const existing = this.index.get(sessionId);
    if (!existing || existing.title_customized) return undefined;
    const cleaned = title.trim().slice(0, 120);
    if (!cleaned) return undefined;
    existing.title = cleaned;
    existing.title_customized = false;
    this.index.set(sessionId, existing);
    this.saveIndex();
    return existing;
  }

  touch(sessionId: string, autoTitleFromText?: string): void {
    const existing = this.index.get(sessionId);
    if (!existing) return;
    if (
      !existing.title_customized &&
      autoTitleFromText &&
      (existing.title === "新对话" || !existing.title)
    ) {
      const cleaned = autoTitleFromText.replace(/\s+/g, " ").trim();
      if (cleaned) {
        existing.title = cleaned.length > 36 ? `${cleaned.slice(0, 36)}…` : cleaned;
        existing.title_customized = false;
      }
    }
    existing.updated_at = new Date().toISOString();
    this.index.set(sessionId, existing);
    this.saveIndex();
  }

  deleteSession(sessionId: string): boolean {
    const existing = this.index.get(sessionId);
    if (!existing) return false;
    this.index.delete(sessionId);
    try {
      if (fs.existsSync(existing.file)) {
        fs.unlinkSync(existing.file);
      }
    } catch (err) {
      if (!isEnoentError(err)) {
        storeLog.warning`failed to delete session file session=${shortSessionId(sessionId)} error=${formatError(err)}`;
      }
    }
    this.saveIndex();
    return true;
  }

  listSessions(getStatusFn: (id: string) => SessionStatus): SessionSummary[] {
    const items: SessionSummary[] = [];
    let indexDirty = false;
    for (const meta of this.index.values()) {
      let messageCount = meta.message_count;
      if (typeof messageCount !== "number" || !Number.isFinite(messageCount) || messageCount < 0) {
        messageCount = 0;
        try {
          if (fs.existsSync(meta.file)) {
            const sm = this.openManager(meta.id);
            if (sm) {
              messageCount = serializeBranchMessages(sm.getBranch()).length;
            }
          }
        } catch (err) {
          if (!isEnoentError(err)) {
            storeLog.debug`failed to backfill message count session=${shortSessionId(meta.id)} error=${formatError(err)}`;
          }
        }
        meta.message_count = messageCount;
        indexDirty = true;
      }
      const status = getStatusFn(meta.id);
      items.push({
        ...meta,
        status,
        running: status === "running",
        message_count: messageCount,
      });
    }
    if (indexDirty) {
      this.saveIndex();
    }
    return items.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
  }
}
