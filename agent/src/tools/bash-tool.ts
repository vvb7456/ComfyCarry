import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { truncateHeadTail } from "../flask-client.js";
import type { TaskRuntime } from "../task-runtime.js";

export function createManagedBashTool(
  taskRuntime: TaskRuntime,
  sessionId: string,
  maxOutputChars = 16_000
): ToolDefinition {
  return defineTool({
    name: "bash",
    label: "终端命令",
    description:
      "Run a non-interactive shell command in the workspace (secrets stripped; 16KB output cap). Long commands auto-promote to a background task tracked by bg_task.",
    parameters: Type.Object({
      command: Type.String({ description: "Shell command" }),
      wait_seconds: Type.Optional(Type.Number({ description: "Sync wait in seconds (0-60, default: 15)" })),
      timeout: Type.Optional(Type.Number({ description: "Hard timeout in seconds (30-3600, default: 900)" })),
    }),
    async execute(toolCallId, params, signal, onUpdate) {
      const res = await taskRuntime.runShellWithAutoBackground({
        sessionId,
        callId: toolCallId,
        command: params.command,
        waitSeconds: params.wait_seconds,
        hardTimeoutSeconds: params.timeout,
        signal,
        onOutputUpdate: onUpdate
          ? (tail) => {
              onUpdate({
                content: [{ type: "text", text: tail }],
                details: { streaming: true },
              });
            }
          : undefined,
      });

      if (res.background) {
        const payload = {
          ok: true,
          background: true,
          task_id: res.task_id,
          status: res.status,
          summary: res.summary,
          output_tail: res.output,
        };
        return {
          content: [{ type: "text", text: truncateHeadTail(JSON.stringify(payload), maxOutputChars) }],
          details: payload,
        };
      }

      const text = truncateHeadTail(res.output, maxOutputChars);
      if (res.status !== "done") {
        const errText =
          res.exit_code !== null && res.exit_code !== undefined
            ? `Command exited with code ${res.exit_code}\n${text}`
            : text;
        return {
          content: [{ type: "text", text: errText }],
          details: {
            ok: false,
            exit_code: res.exit_code,
            duration_ms: res.duration_ms,
          },
          isError: true,
        };
      }
      return {
        content: [{ type: "text", text }],
        details: {
          ok: true,
          exit_code: res.exit_code ?? 0,
          duration_ms: res.duration_ms,
        },
      };
    },
  });
}
