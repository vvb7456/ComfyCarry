import agentConfigContract from '../../../comfycarry/contracts/agent_config.json' with { type: 'json' }
import modelDirsContract from '../../../comfycarry/contracts/model_dirs.json' with { type: 'json' }

export type ModelDirKey = keyof typeof modelDirsContract.dirs

export const MODEL_DIRS_CONTRACT: Readonly<Record<ModelDirKey, string>> = modelDirsContract.dirs
export const AGENT_CONFIG_CONTRACT = agentConfigContract
