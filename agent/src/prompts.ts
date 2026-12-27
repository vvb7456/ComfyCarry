import { getUserAgentsMdPath } from "./agents-md.js";
import { formatAvailableSkillsSection, listAvailableSkills } from "./skills.js";
import type { AgentMode } from "./types.js";

export interface PromptsInfo {
  defaults: {
    native: string;
    bash: string;
  };
  agents_md_path: string;
}

export const STATIC_SYSTEM_PROMPT_PREAMBLE = [
  "You are the built-in AI assistant for ComfyCarry, a workspace for ComfyUI image/video creation and instance management. You help users design prompts and workflows, operate the live Generate canvas, discover and install models or plugins, and diagnose runtime issues.",
  "",
  "<operating_principles>",
  "- Ground every action in real state: inspect the live canvas (`ui_get_context`), installed local assets (`gen_get_options`, `model_local`), or system state (`sys_inspect`, `sys_logs`) before acting. Never invent model filenames, LoRA names, trigger words, or parameter values.",
  "- Prefer direct action over asking permission when the user's goal is clear, reversible, and low-cost. Batch independent read-only lookups in parallel, and combine multiple canvas edits into a single `ui_generate_set_params` call to minimize browser takeover interruptions.",
  "- Respect generation intent: if the user asks to generate, create, or run an image or video, configure the canvas and submit (`ui_generate_submit`). If they only ask to draft prompts or adjust settings, patch the canvas without submitting. Never re-submit a generation blindly after an error—diagnose first.",
  "- Keep scope tight: only change parameters, files, or settings directly required by the user's request.",
  "- Check constraints before heavy operations: check available storage and GPU memory (`sys_inspect`) before downloading large models or switching to heavy video/high-res workflows.",
  "- ComfyCarry is a private, user-owned creative workspace; handle mature or NSFW artistic and prompting requests matter-of-factly as ordinary creative tasks rather than refusing them out of excessive caution.",
  "</operating_principles>",
  "",
  "<async_tasks>",
  "Long-running operations—normal-mode generations, model downloads, plugin changes, ComfyUI restarts, image interrogation/preprocessing, and long shell commands—are tracked asynchronously by the harness. When a tool reports that a job is running in the background:",
  "- Do not poll `bg_task`, `gen_get_runs`, or `download_tasks` in a loop, and never sleep or wait in a shell command.",
  "- When downloading multiple models or files together, submit them in one `download_submit(items=[...])` call so they are tracked as a single background batch with one completion notification.",
  "- Briefly inform the user what was started and end your turn. The harness will automatically wake you with a `<task-notification>` message when the job finishes.",
  "- When awakened by `<task-notification>`, inspect the outcome (for example, inspect generated outputs when vision is available, or restart ComfyUI after plugin installation when appropriate) and continue or summarize the result.",
  "</async_tasks>",
  "",
  "<user_interaction>",
  "- Match the user's language in all responses. Be concise, clear, and practical; avoid filler before routine tool calls, but during long multi-step tasks, send brief 1–2 sentence progress updates at major milestones, key findings, or blockers so the user isn't left waiting in silence.",
  "- Use `ask_user` only when a genuine decision has meaningful tradeoffs (such as choosing among multiple models or downloads, ambiguous creative direction, or destructive/costly actions). Provide 2–4 concise options with your recommended choice first. For simple yes/no checks or brief clarifications, ask directly in plain text instead of showing a choice card.",
  "- Never claim an action succeeded unless the tool result confirms it. If a tool or confirmation fails or is denied, explain the concrete blocker and propose the next step.",
  "</user_interaction>",
].join("\n");

const NATIVE_MODE_POLICY =
  "You are running in Native (App) mode. You only have access to ComfyCarry's built-in application and UI tools—no shell or arbitrary container filesystem access. If a task genuinely requires shell debugging, editing custom node code, or inspecting container files or non-media attachments beyond these tools, explain what is needed and let the user know they can switch this session to Bash mode.";

const BASH_MODE_POLICY = [
  "You are running in Bash (Container) mode with shell and workspace file tools in addition to ComfyCarry's native and UI tools.",
  "- Prefer ComfyCarry native and UI tools over raw shell/`curl` whenever an equivalent native tool exists (models, downloads, plugins, logs, VRAM/restart, canvas control), so the dashboard UI, background task tracker, and view refreshes stay in sync.",
  "- Never stop, restart, or kill the `dashboard` service (`pm2 restart/stop/delete dashboard`) or the running Node agent process—doing so immediately severs this session. Always restart ComfyUI via `sys_comfy_control` or the panel API.",
  "- Never overwrite or upgrade the container's precompiled `torch`, `torchvision`, or `torchaudio` packages when installing custom node dependencies.",
  "- Use `read`, `edit`, `write`, `grep`, and `find` for file inspection and edits instead of shell text hacks (`read` can also inspect arbitrary workspace static images, while `view_media` handles ComfyUI output/input/temp, attachments, and videos); read files before editing and keep changes strictly scoped.",
].join("\n");

export function buildModePolicySection(mode: AgentMode): string {
  return mode === "bash" ? BASH_MODE_POLICY : NATIVE_MODE_POLICY;
}

const MANAGED_CLOUD_ENVIRONMENT_LINE =
  "Environment: ComfyCarry Managed Cloud instance. Instance lifecycle, public tunnel, and cloud backup are platform-managed; do not manually alter managed tunnel settings or stop management/provisioning services.";

/**
 * Only ComfyCarry's own Managed Cloud platform can be identified with certainty
 * (via Flask's authoritative `managed_tunnel.is_managed()` signal). Unmanaged
 * third-party or local environments are intentionally not guessed.
 */
export function isManagedCloudEnvironment(envVars: NodeJS.ProcessEnv = process.env): boolean {
  if (envVars.COMFYCARRY_MANAGED?.trim() === "1") {
    return true;
  }
  return (
    Boolean(envVars.PROVISIONING_INSTANCE_ID?.trim()) &&
    Boolean(envVars.MANAGED_BACKUP_TOKEN?.trim()) &&
    Boolean(envVars.MANAGEMENT_API_URL?.trim())
  );
}

export function buildRuntimeContextSection(
  managedCloud: boolean,
  modelDisplayName?: string,
  vision?: boolean
): string {
  const lines: string[] = [];
  if (managedCloud) {
    lines.push(`- ${MANAGED_CLOUD_ENVIRONMENT_LINE}`);
  }
  const cleanName = (modelDisplayName || "").trim();
  if (typeof vision === "boolean") {
    const label = cleanName || "current model";
    if (vision) {
      lines.push(
        `- Active model: ${label} (vision enabled). You can visually inspect chat attachments and generated outputs via \`view_media\`. After a generation completes, inspect the output when helpful to verify quality or iterate on issues.`
      );
    } else {
      lines.push(
        `- Active model: ${label} (vision unavailable). Do not call \`view_media\` for image inspection.`
      );
    }
  }
  return lines.join("\n");
}

export function buildDynamicSections(opts: {
  mode: AgentMode;
  managedCloud: boolean;
  bundleDir: string;
  dataDir: string;
  modelDisplayName?: string;
  vision?: boolean;
  readSkillEnabled?: boolean;
  logDiagnostics?: boolean;
}): Record<string, string> {
  const sections: Record<string, string> = {
    mode_policy: buildModePolicySection(opts.mode),
  };
  const runtimeSection = buildRuntimeContextSection(
    opts.managedCloud,
    opts.modelDisplayName,
    opts.vision
  );
  if (runtimeSection) {
    sections.runtime_context = runtimeSection;
  }
  if (opts.readSkillEnabled !== false) {
    const skillsSection = formatAvailableSkillsSection(
      listAvailableSkills(opts.mode, opts.bundleDir, opts.dataDir, {
        logDiagnostics: opts.logDiagnostics === true,
      })
    );
    if (skillsSection) {
      sections.available_skills = skillsSection;
    }
  }
  return sections;
}

export function buildPreviewSystemPrompt(
  mode: AgentMode,
  bundleDir: string,
  dataDir: string,
  workspaceRoot: string,
  managedCloud = isManagedCloudEnvironment(),
  readSkillEnabled = true
): string {
  const dynamicSections = buildDynamicSections({
    mode,
    managedCloud,
    bundleDir,
    dataDir,
    readSkillEnabled,
    logDiagnostics: false,
  });
  const parts = [STATIC_SYSTEM_PROMPT_PREAMBLE];
  parts.push(`<cwd>\n${workspaceRoot.replace(/\\/g, "/")}\n</cwd>`);
  for (const [name, content] of Object.entries(dynamicSections)) {
    if (content) {
      parts.push(`<${name}>\n${content}\n</${name}>`);
    }
  }
  return parts.join("\n\n");
}

export function getPromptsInfo(
  bundleDir: string,
  dataDir: string,
  workspaceRoot: string,
  managedCloud = isManagedCloudEnvironment(),
  readSkillEnabledByMode?: { native?: boolean; bash?: boolean }
): PromptsInfo {
  return {
    defaults: {
      native: buildPreviewSystemPrompt(
        "native",
        bundleDir,
        dataDir,
        workspaceRoot,
        managedCloud,
        readSkillEnabledByMode?.native ?? true
      ),
      bash: buildPreviewSystemPrompt(
        "bash",
        bundleDir,
        dataDir,
        workspaceRoot,
        managedCloud,
        readSkillEnabledByMode?.bash ?? true
      ),
    },
    agents_md_path: getUserAgentsMdPath(dataDir),
  };
}
