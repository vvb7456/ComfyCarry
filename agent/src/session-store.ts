import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import type { RuntimeEnv } from "./config.js";
import { normalizeMode, normalizeThinking } from "./config.js";
import { writeFileAtomicSync } from "./fs-utils.js";
import { clipLogText, getAgentLogger, shortSessionId } from "./logger.js";
import {
  BG_TASK_FINISH_CUSTOM_TYPE,
  THINKING_META_CUSTOM_TYPE,
  TOOL_DENIED_CUSTOM_TYPE,
  buildTreeResponse,
  extractUploadedAttachmentImages,
  extractUserMessageContent,
  formatAttachmentPromptLines,
  formatTurnContextBlock,
  isImageAttachmentMeta,
  normalizeAttachments,
  normalizeTurnContext,
  serializeBranchMessages,
  stripTurnContextBlock,
  type BgTaskFinishDetails,
  type ToolDeniedEntryData,
} from "./session-serializer.js";
import { resolveEffectiveThinkingLevel } from "./thinking.js";
import type {
  AgentConfig,
  AgentDefaultThinking,
  AgentMode,
  CatalogModel,
  SessionMeta,
  SessionStatus,
  SessionSummary,
} from "./types.js";

export {
  BG_TASK_FINISH_CUSTOM_TYPE,
  THINKING_META_CUSTOM_TYPE,
  TOOL_DENIED_CUSTOM_TYPE,
  buildTreeResponse,
  extractUploadedAttachmentImages,
  extractUserMessageContent,
  formatAttachmentPromptLines,
  formatTurnContextBlock,
  isImageAttachmentMeta,
  normalizeAttachments,
  normalizeTurnContext,
  serializeBranchMessages,
  stripTurnContextBlock,
  type BgTaskFinishDetails,
  type ToolDeniedEntryData,
};

const storeLog = getAgentLogger("session-store");

function isEnoentError(err: unknown): boolean {
  return Boolean(err && typeof err === "object" && (err as NodeJS.ErrnoException).code === "ENOENT");
}

function formatError(err: unknown): string {
  return clipLogText(err instanceof Error ? err.message : String(err));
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
    if (/^[A-Za-z0-9_-]{1,128}$/.test(sessionId)) {
      const attRoot = path.resolve(this.env.dataDir, "attachments");
      const attDir = path.resolve(attRoot, sessionId);
      if (attDir.startsWith(`${attRoot}${path.sep}`)) {
        try {
          fs.rmSync(attDir, { recursive: true, force: true });
        } catch (err) {
          if (!isEnoentError(err)) {
            storeLog.warning`failed to delete session attachments session=${shortSessionId(sessionId)} error=${formatError(err)}`;
          }
        }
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
