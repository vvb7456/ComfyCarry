import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { FlaskClient } from "../flask-client.js";
import { createGenerateNativeTools } from "./native/generate-tools.js";
import {
  createModelDownloadNativeTools,
  resolveDownloadTarget,
  type ResolvedDownloadTarget,
} from "./native/model-download-tools.js";
import { createPromptNativeTools } from "./native/prompt-tools.js";
import { createRuntimeNativeTools } from "./native/runtime-tools.js";
import {
  wrapSafeExecute,
  type NativeSkillContext,
  type NativeTaskContext,
  type NativeToolContext,
} from "./native/shared.js";
import { createSystemNativeTools } from "./native/system-tools.js";

export {
  resolveDownloadTarget,
  type NativeSkillContext,
  type NativeTaskContext,
  type ResolvedDownloadTarget,
};

export function createNativeTools(
  flask: FlaskClient,
  maxOutputChars = 16_000,
  getModelVision?: () => boolean,
  taskCtx?: NativeTaskContext,
  skillCtx?: NativeSkillContext
): ToolDefinition[] {
  const ctx: NativeToolContext = {
    flask,
    maxOutputChars,
    getModelVision,
    taskCtx,
    skillCtx,
  };
  const tools: ToolDefinition[] = [
    ...createGenerateNativeTools(ctx),
    ...createPromptNativeTools(ctx),
    ...createModelDownloadNativeTools(ctx),
    ...createSystemNativeTools(ctx),
    ...createRuntimeNativeTools(ctx),
  ];
  return tools.map((t) => wrapSafeExecute(t, maxOutputChars));
}
