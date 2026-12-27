import path from "node:path";
import type {
  SessionEntry,
  SessionManager,
  SessionMessageEntry,
} from "@earendil-works/pi-coding-agent";
import { extractFileDiff, type FileDiffInfo } from "./tools/file-diff.js";
import { getToolLabel } from "./tools/metadata.js";
import { getToolCategory } from "./tools/registry.js";
import { extractToolResultSummary } from "./tools/result.js";
import type {
  RunInputAttachment,
  RunTurnContext,
  SerializedImage,
  SerializedMessage,
  SerializedToolCall,
  TreeNodeSummary,
} from "./types.js";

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
    if (!filename || filename.includes("..") || filename.includes("\\") || filename.startsWith("/")) continue;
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
        const url = `/api/agent/attachments/${cleanName
          .split("/")
          .filter((seg) => seg.length > 0)
          .map((seg) => encodeURIComponent(seg))
          .join("/")}`;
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
export const TOOL_DENIED_CUSTOM_TYPE = "comfycarry_tool_denial";
export const THINKING_META_CUSTOM_TYPE = "comfycarry_thinking_meta";

export interface ToolDeniedEntryData {
  call_id: string;
  tool?: string;
  reason?: string;
}

export interface ThinkingMetaEntryData {
  entry_id: string;
  duration_ms: number;
}

export interface BgTaskFinishDetails {
  task_id: string;
  label: string;
  kind: string;
  status: string;
  summary: string;
  duration_ms?: number;
  result_text?: string;
}

export function serializeBranchMessages(
  entries: SessionEntry[],
  allEntries?: SessionEntry[]
): SerializedMessage[] {
  const messages: SerializedMessage[] = [];
  const toolCallLookup = new Map<string, SerializedToolCallWithDiff>();
  const deniedCallIds = new Set<string>();
  const thinkingDurationByEntryId = new Map<string, number>();

  for (const entry of entries) {
    if (entry.type === "custom" && entry.customType === TOOL_DENIED_CUSTOM_TYPE) {
      const data = entry.data as Partial<ToolDeniedEntryData> | undefined;
      if (typeof data?.call_id === "string" && data.call_id) {
        deniedCallIds.add(data.call_id);
      }
    }
  }
  for (const entry of allEntries ?? entries) {
    if (entry.type === "custom" && entry.customType === THINKING_META_CUSTOM_TYPE) {
      const data = entry.data as Partial<ThinkingMetaEntryData> | undefined;
      if (
        typeof data?.entry_id === "string" &&
        data.entry_id &&
        typeof data.duration_ms === "number" &&
        Number.isFinite(data.duration_ms) &&
        data.duration_ms > 0
      ) {
        thinkingDurationByEntryId.set(data.entry_id, Math.round(data.duration_ms));
      }
    }
  }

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
          kind: "task_finish",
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
              is_async_finish: true,
              ...(resultText ? { result: resultText } : {}),
              ...(durationMs !== undefined ? { duration_ms: durationMs } : {}),
            },
          ],
        });
      }
      continue;
    }
    if (entry.type === "compaction") {
      const compRec = entry as unknown as Record<string, unknown>;
      const summary = typeof compRec.summary === "string" ? compRec.summary : "";
      const rawTokensBefore = compRec.tokensBefore;
      const tokensBefore =
        typeof rawTokensBefore === "number" && Number.isFinite(rawTokensBefore) && rawTokensBefore > 0
          ? Math.round(rawTokensBefore)
          : undefined;
      messages.push({
        id: entry.id,
        parent_id: entry.parentId ?? null,
        role: "system",
        kind: "compaction",
        timestamp: Date.parse(entry.timestamp) || Date.now(),
        text: summary,
        ...(tokensBefore !== undefined ? { tokens_before: tokensBefore } : {}),
      });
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
      const thinkingDurationMs = thinkingDurationByEntryId.get(entry.id);
      messages.push({
        id: entry.id,
        parent_id: entry.parentId ?? null,
        role: "assistant",
        timestamp,
        text: text || (stopReason === "error" && errorMessage ? `[Error] ${errorMessage}` : ""),
        ...(thinking ? { thinking } : {}),
        ...(thinking && thinkingDurationMs !== undefined ? { thinking_duration_ms: thinkingDurationMs } : {}),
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
        const resultSummary = extractToolResultSummary(
          toolName || matched.name,
          matched.arguments,
          msg.details,
          isError
        );
        if (resultSummary) {
          matched.result_summary = resultSummary;
        }
        matched.is_error = isError;
        matched.status = isError
          ? deniedCallIds.has(toolCallId)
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

  const visibleLeafId = leafId ? resolveKeptParent(leafId) : null;
  return { leaf_id: visibleLeafId, nodes };
}
