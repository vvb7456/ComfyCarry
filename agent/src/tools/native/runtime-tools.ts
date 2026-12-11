import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { listAvailableSkills, readSkillByName } from "../../skills.js";
import { toolError, toolOk, toolTextOk } from "../result.js";
import type { NativeToolContext } from "./shared.js";

export function createRuntimeNativeTools(ctx: NativeToolContext): ToolDefinition[] {
  const { maxOutputChars, taskCtx, skillCtx } = ctx;
  const bgTask = defineTool({
    name: "bg_task",
    label: "管理后台任务",
    description:
      "List, inspect, or cancel background tasks in this session (cancel terminates shell/generation/interrogate/preprocess/download jobs, and stops tracking for plugin_queue/comfyui_ready).",
    parameters: Type.Object({
      action: Type.Union([Type.Literal("list"), Type.Literal("status"), Type.Literal("cancel")]),
      task_id: Type.Optional(Type.String({ description: "Required for status/cancel" })),
      status: Type.Optional(
        Type.Union([Type.Literal("all"), Type.Literal("running"), Type.Literal("finished")], {
          description: "Default: all",
        })
      ),
      limit: Type.Optional(Type.Number({ description: "1-50 (default: 20)" })),
    }),
    async execute(_id, params, signal) {
      if (!taskCtx) {
        return toolError({ error: "Background task management is unavailable in this context" }, maxOutputChars);
      }
      if (params.action === "list") {
        const all = taskCtx.runtime.listTasks(taskCtx.sessionId);
        const statusFilter = params.status || "all";
        const limit = Math.min(50, Math.max(1, Number(params.limit || 20)));
        const runningCount = all.filter((t) => t.status === "running").length;
        let filtered = all;
        if (statusFilter === "running") {
          filtered = all.filter((t) => t.status === "running");
        } else if (statusFilter === "finished") {
          filtered = all.filter((t) => t.status !== "running");
        }
        // Running tasks always surface first, then newest finished tasks
        const sorted = [...filtered].sort((a, b) => {
          const aRun = a.status === "running" ? 0 : 1;
          const bRun = b.status === "running" ? 0 : 1;
          if (aRun !== bRun) return aRun - bRun;
          return (b.finished_at ?? b.started_at) - (a.finished_at ?? a.started_at);
        });
        const sliced = sorted.slice(0, limit);
        const compactTasks = sliced.map((t) => ({
          id: t.id,
          tool_name: t.tool_name,
          label: t.label,
          kind: t.kind,
          ...(t.target_id !== undefined ? { target_id: t.target_id } : {}),
          status: t.status,
          started_at: t.started_at,
          ...(t.finished_at !== undefined ? { finished_at: t.finished_at } : {}),
          ...(t.duration_ms !== undefined ? { duration_ms: t.duration_ms } : {}),
          ...(t.exit_code !== undefined ? { exit_code: t.exit_code } : {}),
          summary: t.summary,
          ...(t.result !== undefined ? { has_result: true } : {}),
        }));
        return toolOk(
          {
            total: filtered.length,
            running_count: runningCount,
            returned: compactTasks.length,
            truncated: sliced.length < filtered.length,
            tasks: compactTasks,
            ...(compactTasks.some((t) => t.has_result)
              ? { note: "List returns summaries only; call bg_task(action='status', task_id='...') for full output." }
              : {}),
          },
          maxOutputChars
        );
      }
      const tid = params.task_id?.trim() || "";
      if (!tid) {
        return toolError(
          { error: `task_id is required for ${params.action}`, hint: "Call bg_task(action='list') first to get task_id." },
          maxOutputChars
        );
      }
      if (params.action === "status") {
        const st = await taskCtx.runtime.getLiveTaskStatus(tid, signal);
        if (!st) {
          return toolError({ status: 404, error: `Background task not found: ${tid}` }, maxOutputChars);
        }
        return toolOk(st, maxOutputChars);
      }
      const res = await taskCtx.runtime.cancelTask(tid, signal);
      if (!res.ok) {
        return toolError({ error: res.error || "Failed to cancel background task" }, maxOutputChars);
      }
      return toolOk(
        { ok: true, ...(res.already_finished ? { already_finished: true } : {}), task: res.task },
        maxOutputChars
      );
    },
  });

  const readSkill = defineTool({
    name: "read_skill",
    label: "读取技能与参考指南",
    description:
      "Read a built-in or user skill guide by its exact name listed in <available_skills>.",
    parameters: Type.Object({
      name: Type.String({ description: "Skill name from <available_skills>" }),
    }),
    async execute(_id, params) {
      if (!skillCtx) {
        return toolError({ error: "Skill loader is unavailable in this context" }, maxOutputChars);
      }
      const mode = skillCtx.getMode();
      const requested = params.name.trim();
      if (!requested) {
        return toolError({ error: "name is required" }, maxOutputChars);
      }
      const skill = readSkillByName(requested, mode, skillCtx.bundleDir, skillCtx.dataDir);
      if (!skill) {
        const available = listAvailableSkills(mode, skillCtx.bundleDir, skillCtx.dataDir).map(
          (s) => s.name
        );
        return toolError(
          {
            error: `Skill not found or unavailable in current mode: ${requested}`,
            hint:
              available.length > 0
                ? `Available skills: ${available.join(", ")}.`
                : "No skills are available in the current mode.",
          },
          maxOutputChars
        );
      }
      const header = `# Skill: ${skill.name} (${skill.source})\n\n`;
      return toolTextOk(
        `${header}${skill.content}`,
        { name: skill.name, source: skill.source, modes: skill.modes },
        maxOutputChars
      );
    },
  });

  return [bgTask, readSkill];
}
