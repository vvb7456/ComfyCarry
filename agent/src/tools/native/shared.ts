import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { FlaskClient } from "../../flask-client.js";
import type { TaskRuntime } from "../../task-runtime.js";
import type { AgentMode } from "../../types.js";
import {
  formatCaughtError,
  toolError,
  toolOk,
  type ToolTextResult,
} from "../result.js";

export interface NativeTaskContext {
  runtime: TaskRuntime;
  sessionId: string;
}

export interface NativeSkillContext {
  bundleDir: string;
  dataDir: string;
  getMode: () => AgentMode;
}

export type TrackAsyncJobParams = Omit<Parameters<TaskRuntime["trackAsyncJob"]>[0], "sessionId">;
export type TrackAsyncJobResult = Awaited<ReturnType<TaskRuntime["trackAsyncJob"]>>;

export interface NativeToolContext {
  flask: FlaskClient;
  maxOutputChars: number;
  getModelVision?: () => boolean;
  taskCtx?: NativeTaskContext;
  skillCtx?: NativeSkillContext;
}

export async function runAndTrackAsyncJob(
  taskCtx: NativeTaskContext,
  jobOpts: TrackAsyncJobParams,
  maxOutputChars: number,
  handlers: {
    buildExtra: (tracked: TrackAsyncJobResult) => Record<string, unknown>;
    formatSummary?: (tracked: TrackAsyncJobResult) => string;
    isSuccess?: (tracked: TrackAsyncJobResult) => boolean;
  }
): Promise<ToolTextResult> {
  const tracked = await taskCtx.runtime.trackAsyncJob({
    sessionId: taskCtx.sessionId,
    ...jobOpts,
  });
  const ok = handlers.isSuccess
    ? handlers.isSuccess(tracked)
    : tracked.background || (tracked.status !== "error" && tracked.status !== "cancelled");
  const summary = handlers.formatSummary ? handlers.formatSummary(tracked) : tracked.summary;
  const payload: Record<string, unknown> = {
    ...handlers.buildExtra(tracked),
    background: tracked.background,
    ...(tracked.task_id ? { task_id: tracked.task_id } : {}),
    status: tracked.status,
    summary,
  };
  return ok
    ? toolOk({ ok: true, ...payload }, maxOutputChars)
    : toolError({ error: summary, extra: payload }, maxOutputChars);
}

export function wrapSafeExecute(tool: ToolDefinition, maxOutputChars: number): ToolDefinition {
  const origExecute = tool.execute;
  return {
    ...tool,
    async execute(toolCallId, params, signal, onUpdate, ctx) {
      try {
        return await origExecute(toolCallId, params, signal, onUpdate, ctx);
      } catch (err) {
        if (signal?.aborted) throw err;
        return formatCaughtError(err, maxOutputChars);
      }
    },
  };
}

export function encodePathSegments(relPath: string): string {
  return relPath
    .split("/")
    .filter((s) => s.length > 0)
    .map((s) => encodeURIComponent(s))
    .join("/");
}
