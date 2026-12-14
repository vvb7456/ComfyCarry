export interface ComfyStatus {
  online: boolean
  pm2_status: string
  /** ComfyUI 实际监听端口 (后端由应用变量 COMFYUI_URL 解析, 默认 8188) */
  port: number
  system: {
    comfyui_version: string
    python_version: string
    pytorch_version: string
  }
  queue_running: number
  queue_pending: number
  pm2_uptime: number
  pm2_restarts: number
  args: string[]
}

export type ParamOption = string | [string, string]

export interface ParamSchema {
  type: string
  label: string
  value: string | number | boolean
  options?: ParamOption[]
  disabled?: boolean
  disabled_reason?: string
  disabled_options?: Record<string, string>
  help?: string
  depends_on?: Record<string, string | boolean>
  flag?: string
  flag_map?: Record<string, string>
  flag_prefix?: string
}

export interface ComfyParamsResponse {
  schema?: Record<string, ParamSchema>
  current?: Record<string, string | number | boolean>
  raw_args?: string[]
}

export interface ComfyParamsSaveResponse {
  ok?: boolean
  error?: string
  args?: string
}

export interface ComfyQueueResponse {
  queue_running?: unknown[]
  queue_pending?: unknown[]
}

export interface ComfyHistoryItem {
  prompt_id: string
  completed?: boolean
  timestamp?: number | string
  images?: Array<{
    filename: string
    subfolder: string
    type: string
    animated?: boolean
  }>
  [key: string]: unknown
}

export interface ComfyHistoryResponse {
  history?: ComfyHistoryItem[]
  error_key?: string
  error_params?: Record<string, unknown>
}

export interface ComfyVersionsResponse {
  versions: string[]
  current: string | null
  latest: string | null
  has_git: boolean
}

/** 文案三条通道都是 key + params, 用 utils/apiError.ts 渲染 */
export interface ComfyVersionSwitchResponse {
  ok: boolean
  message_key?: string
  message_params?: Record<string, unknown>
  error_key?: string
  error_params?: Record<string, unknown>
  warning_key?: string
  warning_params?: Record<string, unknown>
  previous?: string
  current?: string
}
