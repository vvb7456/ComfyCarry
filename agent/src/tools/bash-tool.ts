import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { truncateHeadTail } from "../flask-client.js";
import { appendShellStatus } from "../shell-exec.js";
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
      "Execute a bash command in the workspace. Returns combined stdout and stderr; large output is tail-truncated and saved to a temp file for inspection with read.",
    parameters: Type.Object({
      command: Type.String({ description: "Shell command to execute" }),
      intent: Type.Optional(
        Type.String({ description: "Short action-object phrase in the user's language explaining the purpose (6-15 chars/words, no tool name)" })
      ),
      wait_seconds: Type.Optional(
        Type.Number({ description: "Sync wait in seconds before backgrounding (0-60, default: 15)" })
      ),
      timeout: Type.Optional(Type.Number({ description: "Hard timeout in seconds (default: 900)" })),
    }),
    async execute(toolCallId, params, signal, onUpdate) {
      if (onUpdate) {
        onUpdate({ content: [], details: undefined });
      }

      const maxOutputBytes = Math.max(2048, maxOutputChars - 512);
      const res = await taskRuntime.runShellWithAutoBackground({
        sessionId,
        callId: toolCallId,
        command: params.command,
        label: params.intent?.trim() || undefined,
        waitSeconds: params.wait_seconds,
        hardTimeoutSeconds: params.timeout,
        maxOutputBytes,
        signal,
        onOutputUpdate: onUpdate
          ? (update) => {
              onUpdate({
                content: [{ type: "text", text: update.text }],
                details: {
                  streaming: true,
                  ...(update.truncation ? { truncation: update.truncation } : {}),
                  ...(update.fullOutputPath ? { fullOutputPath: update.fullOutputPath } : {}),
                  ...(update.fullOutputError ? { fullOutputError: update.fullOutputError } : {}),
                },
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
          ...(res.full_output_path ? { full_output_path: res.full_output_path } : {}),
        };
        return {
          content: [{ type: "text", text: truncateHeadTail(JSON.stringify(payload), maxOutputChars) }],
          details: payload,
        };
      }

      const fileAndTruncDetails = {
        ...(res.truncation ? { truncation: res.truncation } : {}),
        ...(res.full_output_path ? { fullOutputPath: res.full_output_path } : {}),
        ...(res.full_output_error ? { fullOutputError: res.full_output_error } : {}),
      };

      if (res.status !== "done") {
        let errText: string;
        if (res.error_reason) {
          errText = appendShellStatus(res.output, res.error_reason);
        } else if (res.exit_code !== null && res.exit_code !== undefined) {
          const statusLine = res.signal
            ? `Command exited with code ${res.exit_code} (signal ${res.signal})`
            : `Command exited with code ${res.exit_code}`;
          errText = appendShellStatus(res.output, statusLine);
        } else {
          errText = res.output || "(no output)";
        }
        return {
          content: [{ type: "text", text: errText }],
          details: {
            ok: false,
            exit_code: res.exit_code,
            ...(res.signal ? { signal: res.signal } : {}),
            duration_ms: res.duration_ms,
            ...fileAndTruncDetails,
          },
          isError: true,
        };
      }

      return {
        content: [{ type: "text", text: res.output }],
        details: {
          ok: true,
          exit_code: res.exit_code ?? 0,
          duration_ms: res.duration_ms,
          ...fileAndTruncDetails,
        },
      };
    },
  });
}
