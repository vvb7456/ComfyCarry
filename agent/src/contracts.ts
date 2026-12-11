import agentConfigContract from "../../comfycarry/contracts/agent_config.json" with { type: "json" };
import modelDirsContract from "../../comfycarry/contracts/model_dirs.json" with { type: "json" };
import type { AgentMode, AgentQueueMode } from "./types.js";

export const MODEL_DIRS: Readonly<Record<string, string>> = modelDirsContract.dirs;

export const AGENT_MODES: readonly AgentMode[] = agentConfigContract.modes as AgentMode[];
export const AGENT_QUEUE_MODES: readonly AgentQueueMode[] =
  agentConfigContract.queue_modes as AgentQueueMode[];
export const EXTRA_SECRET_KEYS: readonly string[] = agentConfigContract.extra_secret_keys;

export const AGENT_MODEL_DEFAULTS = agentConfigContract.model_defaults;
export const AGENT_CONFIG_DEFAULTS = agentConfigContract.defaults;
