import { AGENT_CONFIG_CONTRACT } from '@/config/contracts'

export type AgentMode = 'native' | 'bash'

export const AGENT_MODES: readonly AgentMode[] = AGENT_CONFIG_CONTRACT.modes as AgentMode[]
const VALID_AGENT_MODES = new Set<string>(AGENT_MODES)

export function normalizeAgentMode(value: unknown): AgentMode {
  if (typeof value === 'string' && VALID_AGENT_MODES.has(value.trim())) {
    return value.trim() as AgentMode
  }
  return AGENT_CONFIG_CONTRACT.defaults.default_mode as AgentMode
}

export type AgentQueueMode = 'steer' | 'followUp'
export const AGENT_QUEUE_MODES: readonly AgentQueueMode[] =
  AGENT_CONFIG_CONTRACT.queue_modes as AgentQueueMode[]

export type AgentSendKey = 'enter' | 'ctrl_enter'
export const AGENT_UI_SEND_KEYS: readonly AgentSendKey[] =
  AGENT_CONFIG_CONTRACT.ui.send_keys as AgentSendKey[]

export type AgentWindowSizePreset = 'compact' | 'standard' | 'wide'
export const AGENT_UI_WINDOW_SIZES: readonly AgentWindowSizePreset[] =
  AGENT_CONFIG_CONTRACT.ui.window_sizes as AgentWindowSizePreset[]

export const AGENT_WINDOW_SIZE_PRESETS: Record<
  AgentWindowSizePreset,
  { width: number; height: number }
> = {
  compact: { width: 560, height: 680 },
  standard: { width: 860, height: 760 },
  wide: { width: 1120, height: 860 },
}

export type AgentFontSizePreset = 'sm' | 'md' | 'lg'
export const AGENT_UI_FONT_SIZES: readonly AgentFontSizePreset[] =
  AGENT_CONFIG_CONTRACT.ui.font_sizes as AgentFontSizePreset[]

export const AGENT_FONT_SIZE_PX: Record<AgentFontSizePreset, number> = {
  sm: 13,
  md: 14,
  lg: 16,
}

export interface AgentUiSettings {
  send_key: AgentSendKey
  sound_enabled: boolean
  notify_enabled: boolean
  window_size: AgentWindowSizePreset
  font_size: AgentFontSizePreset
}

export function createDefaultAgentUiSettings(): AgentUiSettings {
  return {
    send_key: AGENT_CONFIG_CONTRACT.ui.defaults.send_key as AgentSendKey,
    sound_enabled: AGENT_CONFIG_CONTRACT.ui.defaults.sound_enabled,
    notify_enabled: AGENT_CONFIG_CONTRACT.ui.defaults.notify_enabled,
    window_size: AGENT_CONFIG_CONTRACT.ui.defaults.window_size as AgentWindowSizePreset,
    font_size: AGENT_CONFIG_CONTRACT.ui.defaults.font_size as AgentFontSizePreset,
  }
}

export type AgentThinkingLevel = 'off' | 'on' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | (string & {})

export type AgentDefaultThinking = AgentThinkingLevel | '' | 'auto'

export const AGENT_THINKING_PATTERN = new RegExp(AGENT_CONFIG_CONTRACT.thinking.pattern)
const ORDERED_THINKING_RANK = new Map<string, number>(
  AGENT_CONFIG_CONTRACT.thinking.ordered_levels.map((lvl, idx) => [lvl.toLowerCase(), idx]),
)
const EXCLUDED_ACTIVE_THINKING_VALUES = new Set<string>(
  AGENT_CONFIG_CONTRACT.thinking.excluded_active_levels.map(lvl => lvl.toLowerCase()),
)
const DEFAULT_REASONING_THINKING_LEVELS: readonly AgentThinkingLevel[] =
  AGENT_CONFIG_CONTRACT.thinking.default_reasoning_levels

export type AgentCustomApiType =
  | 'openai-completions'
  | 'openai-responses'
  | 'anthropic-messages'
  | 'google-generative-ai'

export const AGENT_CUSTOM_APIS: readonly AgentCustomApiType[] =
  AGENT_CONFIG_CONTRACT.custom_apis as AgentCustomApiType[]
export const DEFAULT_CUSTOM_API: AgentCustomApiType =
  AGENT_CONFIG_CONTRACT.default_custom_api as AgentCustomApiType
export const AGENT_MODEL_DEFAULTS = AGENT_CONFIG_CONTRACT.model_defaults

export interface AgentProviderCredential {
  /** 提交更新时传入：undefined 保留原值，"" 清空，非空更新；GET 返回通常不含明文 */
  api_key?: string
  api_key_set?: boolean
  api_key_masked?: string
  base_url?: string
  /** 用户在该内置提供商下关闭的模型 ID 列表（默认空数组表示全部工具模型启用） */
  disabled_models?: string[]
  /** Google Vertex AI 服务账号 JSON（提交时：undefined 保留，"" 清空，非空更新） */
  service_account_json?: string
  service_account_set?: boolean
  service_account_project?: string
  /** 特殊提供商附加参数（如 GOOGLE_CLOUD_PROJECT / AWS_REGION / CLOUDFLARE_ACCOUNT_ID / auth_mode 等） */
  extra?: Record<string, string>
  /** 服务端标记已保存的敏感 extra 键（如 AWS_SECRET_ACCESS_KEY / AWS_SESSION_TOKEN） */
  extra_secret_set?: Record<string, boolean>
}

export function isValidGoogleServiceAccountJson(raw?: string | null): boolean {
  if (typeof raw !== 'string' || !raw.trim()) return false
  try {
    const parsed = JSON.parse(raw.trim())
    return Boolean(
      parsed
      && typeof parsed === 'object'
      && !Array.isArray(parsed)
      && (parsed as Record<string, unknown>).type === 'service_account',
    )
  } catch {
    return false
  }
}

export function hasProviderCredential(
  cred?: AgentProviderCredential | null,
  providerId?: string,
): boolean {
  if (!cred) return false
  const extra = cred.extra ?? {}
  const secretSet = cred.extra_secret_set ?? {}
  const hasAwsAk = Boolean(extra.AWS_ACCESS_KEY_ID?.trim())
  const hasAwsSk = Boolean(extra.AWS_SECRET_ACCESS_KEY?.trim()) || Boolean(secretSet.AWS_SECRET_ACCESS_KEY)
  // Bedrock 显式处于 IAM 模式时，仅检查 IAM 凭据，与后端及 Node credentials.ts 保持一致
  if (extra.auth_mode === 'iam' && (!providerId || providerId === 'amazon-bedrock')) {
    return (hasAwsAk && hasAwsSk) || Boolean(extra.AWS_PROFILE?.trim())
  }
  if (cred.api_key_set || Boolean(cred.api_key?.trim())) return true
  if (cred.base_url?.trim()) return true
  if (cred.service_account_set || isValidGoogleServiceAccountJson(cred.service_account_json)) return true
  if ((hasAwsAk && hasAwsSk) || Boolean(extra.AWS_PROFILE?.trim())) return true
  if (
    Boolean(extra.GOOGLE_APPLICATION_CREDENTIALS?.trim()) &&
    Boolean(extra.GOOGLE_CLOUD_PROJECT?.trim()) &&
    Boolean(extra.GOOGLE_CLOUD_LOCATION?.trim())
  ) {
    return true
  }
  return false
}

export interface AgentCustomModel {
  id: string
  name?: string
  enabled?: boolean
  reasoning?: boolean
  vision?: boolean
  tool_call?: boolean
  context_window?: number
  max_tokens?: number
  thinking_levels?: AgentThinkingLevel[]
  thinking_can_disable?: boolean
}

export interface AgentCustomEndpoint {
  id: string
  name: string
  api: AgentCustomApiType
  base_url: string
  api_key?: string
  api_key_set?: boolean
  api_key_masked?: string
  models: AgentCustomModel[]
}

export interface AgentToolsConfig {
  bash?: Record<string, boolean>
}

export interface AgentConfig {
  providers: Record<string, AgentProviderCredential>
  custom_endpoints: AgentCustomEndpoint[]
  default_provider: string
  default_model: string
  default_thinking?: AgentDefaultThinking
  default_mode?: AgentMode
  bash_confirm: boolean
  queue_mode: AgentQueueMode
  auto_compaction: boolean
  ui: AgentUiSettings
  tools?: AgentToolsConfig
}

export function createDefaultAgentConfig(): AgentConfig {
  return {
    providers: {},
    custom_endpoints: [],
    default_provider: AGENT_CONFIG_CONTRACT.defaults.default_provider,
    default_model: AGENT_CONFIG_CONTRACT.defaults.default_model,
    default_thinking: AGENT_CONFIG_CONTRACT.defaults.default_thinking,
    default_mode: AGENT_CONFIG_CONTRACT.defaults.default_mode as AgentMode,
    bash_confirm: AGENT_CONFIG_CONTRACT.defaults.bash_confirm,
    queue_mode: AGENT_CONFIG_CONTRACT.defaults.queue_mode as AgentQueueMode,
    auto_compaction: AGENT_CONFIG_CONTRACT.defaults.auto_compaction,
    ui: createDefaultAgentUiSettings(),
    tools: { bash: {} },
  }
}

export interface AgentCatalogModel {
  id: string
  name: string
  provider: string
  tool_call: boolean
  vision: boolean
  reasoning: boolean
  /** 模型实际支持的思考档位列表（不含 "off"），按从低到高排序 */
  thinking_levels?: AgentThinkingLevel[]
  /** 模型是否允许关闭思考（仅 true 时可选列表才包含 "off"） */
  thinking_can_disable?: boolean
  context_window?: number
  max_tokens?: number
}

export function getAvailableThinkingLevels(
  model?: Pick<AgentCatalogModel, 'reasoning' | 'thinking_levels'> | null,
): AgentThinkingLevel[] {
  if (!model?.reasoning) return []
  if (!Array.isArray(model.thinking_levels)) {
    return [...DEFAULT_REASONING_THINKING_LEVELS]
  }
  const seenLower = new Set<string>()
  const collected: Array<{ raw: string; rank: number }> = []
  for (let i = 0; i < model.thinking_levels.length; i++) {
    const raw = model.thinking_levels[i]
    if (typeof raw !== 'string') continue
    const lvl = raw.trim()
    const lowered = lvl.toLowerCase()
    if (
      !lvl
      || EXCLUDED_ACTIVE_THINKING_VALUES.has(lowered)
      || !AGENT_THINKING_PATTERN.test(lvl)
      || seenLower.has(lowered)
    ) {
      continue
    }
    seenLower.add(lowered)
    const knownRank = ORDERED_THINKING_RANK.get(lowered)
    collected.push({ raw: lvl, rank: knownRank !== undefined ? knownRank : 1000 + i })
  }
  collected.sort((a, b) => a.rank - b.rank)
  return collected.map(item => item.raw)
}

/**
 * 获取模型可供选择的全部思考档位（与 Node agent/src/thinking.ts 对齐）：
 * - 非推理模型 → []
 * - 有真实档位：除非 thinking_can_disable === false，在头部包含 'off'
 * - 纯开关模型（thinking_levels 为空且 thinking_can_disable === true）→ ['off', 'on']
 * - 固定推理不可调不可关 → []
 */
export function getSelectableThinkingLevels(
  model?: Pick<AgentCatalogModel, 'reasoning' | 'thinking_levels' | 'thinking_can_disable'> | null,
): AgentThinkingLevel[] {
  if (!model?.reasoning) return []
  const activeLevels = getAvailableThinkingLevels(model)
  if (activeLevels.length > 0) {
    const canDisable = model.thinking_can_disable !== false
    return canDisable ? ['off', ...activeLevels] : activeLevels
  }
  return model.thinking_can_disable === true ? ['off', 'on'] : []
}

/** 计算模型默认思考档位（与 Node agent/src/thinking.ts 对齐）：非推理→off；固定不可关→default；纯开关→on；1 档→该唯一档；>=2 档→倒数第二档 */
export function getDefaultThinkingLevel(
  model?: Pick<AgentCatalogModel, 'reasoning' | 'thinking_levels' | 'thinking_can_disable'> | null,
): AgentThinkingLevel {
  if (!model?.reasoning) return 'off'
  const levels = getAvailableThinkingLevels(model)
  if (levels.length === 0) {
    if (model.thinking_can_disable === false) return 'default'
    if (model.thinking_can_disable === true) return 'on'
    return 'off'
  }
  if (levels.length === 1) return levels[0]!
  return levels[levels.length - 2]!
}

export interface AgentCatalogProvider {
  id: string
  name: string
  is_custom: boolean
  configured: boolean
  base_url?: string
  doc?: string
  env?: string[]
  models: AgentCatalogModel[]
}

export interface AgentModelCatalog {
  providers: AgentCatalogProvider[]
  configured_models: AgentCatalogModel[]
  source: 'live' | 'cache' | 'snapshot'
  updated_at: number | string | null
}

export interface AgentUpstreamHealth {
  ok?: boolean
  running?: boolean
  started_at?: number | string | null
  uptime_ms?: number
  sessions_count?: number
  active_runs?: number
  pi_version?: string
  node_version?: string
}

export interface AgentHealthResponse {
  ok?: boolean
  running: boolean
  reason?: string
  port?: number
  pid?: number
  version?: string
  restarts?: number
  started_at?: number | string | null
  uptime_s?: number
  manual_stopped?: boolean
  configured?: boolean
  log_path?: string
  agent?: AgentUpstreamHealth
}

export interface AgentAgentsMdResponse {
  ok?: boolean
  exists: boolean
  path: string
  content: string
  bytes: number
  max_bytes: number
  workspace_agents_md?: {
    exists: boolean
    path: string
  }
}

export interface AgentTurnContext {
  route?: string
  tab?: string
  model_type?: string
}

export type AgentToolMetaCategory =
  | 'generate'
  | 'models'
  | 'downloads'
  | 'system'
  | 'ui'
  | 'bash'

export interface AgentToolMeta {
  name: string
  label: string
  description: string
  category: AgentToolMetaCategory
  default_native: boolean
  default_bash: boolean
  enabled_native: boolean
  enabled_bash: boolean
}

export interface AgentToolsResponse {
  ok?: boolean
  tools: AgentToolMeta[]
}

export interface AgentTestResponse {
  ok: boolean
  latency_ms?: number
  reply?: string
  error?: string
  error_key?: string
  error_params?: Record<string, unknown>
}

export interface AgentCustomModelsRequest {
  base_url: string
  api_key?: string
  api?: AgentCustomApiType
  custom_endpoint_id?: string
}

export interface AgentCustomModelsResponse {
  ok: boolean
  url?: string
  models?: AgentCustomModel[]
  error?: string
  error_key?: string
  error_params?: Record<string, unknown>
}

export interface AgentImageAttachment {
  /** 纯 base64、data URL 或接口预览 URL（如 /api/agent/attachments/...） */
  data: string
  mime_type: string
  name?: string
  /** 仅前端展示用的本地或接口预览 URL */
  preview_url?: string
  /** 待上传到容器附件目录的原始文件对象 */
  file?: File
  /** 已上传到容器附件目录的文件名 */
  uploaded_filename?: string
  width?: number
  height?: number
  size?: number
  path?: string
}

export interface AgentUploadedAttachment {
  filename: string
  name?: string
  width?: number
  height?: number
  mime_type?: string
  size?: number
  path?: string
}

export interface AgentQuestionOption {
  label: string
  description?: string
}

export interface AgentQuestionDraft {
  selected: string[]
  custom_text: string
  custom_selected: boolean
}

export interface AgentPendingQuestion {
  call_id: string
  session_id: string
  question: string
  options: AgentQuestionOption[]
  multi_select: boolean
  allow_custom: boolean
  created_at: number
  submitting?: boolean
}

export type AgentFileDiffStatus = 'added' | 'modified' | 'deleted'

export interface AgentFileDiff {
  path: string
  status: AgentFileDiffStatus
  patch: string
  additions: number
  deletions: number
  first_changed_line?: number
}

export interface AgentFileChangedEvent {
  sessionId: string
  callId: string
  tool: string
  path: string
  status: AgentFileDiffStatus
  fileDiff?: AgentFileDiff
  timestamp: number
}

export type AgentToolCategory = 'native' | 'ui' | 'bash'

export type AgentToolStatus = 'running' | 'pending_confirm' | 'done' | 'error' | 'denied'

export type AgentToolResultSummary =
  | { kind: 'count'; count: number; total?: number }
  | { kind: 'downloads_batch'; submitted: number; existed?: number; failed?: number; total: number }
  | { kind: 'download_single'; status: 'running' | 'already_exists' | 'done' }
  | { kind: 'download_check'; installed: number; total: number }
  | { kind: 'queue'; running: number; pending: number }

export interface AgentToolCall {
  call_id: string
  task_id?: string
  name: string
  label?: string
  category: AgentToolCategory
  args?: Record<string, unknown>
  status: AgentToolStatus
  started_at: number
  ended_at?: number
  duration_ms?: number
  partial_output?: string
  result?: unknown
  result_summary?: AgentToolResultSummary
  error?: string
  images?: AgentImageAttachment[]
  file_diff?: AgentFileDiff
  is_async_finish?: boolean
}

export type AgentMessageKind = 'chat' | 'task_finish' | 'compaction'

export interface AgentMessage {
  id: string
  role: 'user' | 'assistant' | 'system' | 'tool'
  kind?: AgentMessageKind
  text: string
  thinking?: string
  thinking_collapsed?: boolean
  thinking_started_at?: number
  thinking_completed_at?: number
  thinking_duration_ms?: number
  tokens_before?: number
  thinking_streaming?: boolean
  images?: AgentImageAttachment[]
  tool_calls?: AgentToolCall[]
  timestamp: number
  streaming?: boolean
  aborted?: boolean
  error?: string
  entry_id?: string
}

export type AgentTurnPhaseStatus =
  | 'idle'
  | 'working'
  | 'thinking'
  | 'streaming'
  | 'waiting'
  | 'background_waiting'
  | 'retrying'
  | 'failed'
  | 'interrupted'

export type AgentSessionStatus = 'idle' | 'running' | 'compacting'

export interface AgentSessionSummary {
  id: string
  title: string
  created_at: number | string
  updated_at: number | string
  mode: AgentMode
  provider: string
  model: string
  thinking: AgentThinkingLevel
  status?: AgentSessionStatus
  running?: boolean
  message_count?: number
}

export interface AgentTreeNode {
  id: string
  parent_id: string | null
  type: string
  timestamp: number | string
  role?: 'user' | 'assistant' | 'toolResult' | string
  preview: string
  label?: string
  is_on_active_branch: boolean
  children_count: number
}

export interface AgentTreeResponse {
  leaf_id: string | null
  nodes: AgentTreeNode[]
}

export interface AgentContextStats {
  input_tokens?: number
  output_tokens?: number
  cache_read_tokens?: number
  cache_write_tokens?: number
  total_cost?: number
  message_count?: number
  tool_call_count?: number
  ttft_ms?: number
  tokens_per_second?: number
  duration_ms?: number
}

export interface AgentContextUsage {
  tokens: number | null
  context_window: number
  percent: number | null
  stats?: AgentContextStats
}

export interface AgentQueuedItem {
  id: string
  kind: 'steer' | 'followUp'
  text: string
  image_count?: number
}

export interface AgentQueuedMessages {
  steering: string[]
  follow_up: string[]
  items?: AgentQueuedItem[]
}

export interface AgentStatusNotice {
  kind: 'compacting' | 'retrying'
  text?: string
  attempt?: number
  max_attempts?: number
}

export interface AgentSessionDetail {
  ok?: boolean
  session: AgentSessionSummary & {
    messages?: AgentMessage[]
    tree?: AgentTreeResponse
    leaf_id?: string | null
    status?: AgentSessionStatus
    running?: boolean
    in_use_by_other?: boolean
    last_seq?: number
    retry_info?: {
      attempt?: number
      max_attempts?: number
      delay_ms?: number
      next?: number
      error_message?: string
    } | null
    context_usage?: AgentContextUsage | null
    queued?: AgentQueuedMessages | null
    active_tasks?: AgentBackgroundTask[]
    pending_confirmations?: Array<
      Omit<AgentPendingConfirm, 'session_id' | 'created_at' | 'args'> & {
        arguments?: Record<string, unknown>
        args?: Record<string, unknown>
      }
    >
    pending_questions?: Array<Omit<AgentPendingQuestion, 'session_id' | 'created_at'>>
    takeover?: { active?: boolean; summary?: string; tool?: string; call_id?: string } | null
  }
}

export type AgentBackgroundTaskKind =
  | 'shell'
  | 'generation'
  | 'interrogate'
  | 'preprocess'
  | 'download'
  | 'plugin_queue'
  | 'comfyui_ready'

export type AgentBackgroundTaskStatus = 'running' | 'done' | 'error' | 'cancelled' | 'lost'

export interface AgentBackgroundTask {
  id: string
  session_id: string
  call_id: string
  tool_name: string
  label: string
  kind: AgentBackgroundTaskKind
  target_id?: string
  target_ids?: string[]
  command?: string
  status: AgentBackgroundTaskStatus
  started_at: number
  finished_at?: number
  duration_ms?: number
  summary: string
  exit_code?: number | null
  result?: unknown
}

export interface AgentLiveTaskStatus extends AgentBackgroundTask {
  elapsed_s?: number
  output_tail?: string
  live?: unknown
}

export interface AgentPendingConfirm {
  call_id: string
  session_id: string
  tool: string
  label?: string
  category: AgentToolCategory
  args?: Record<string, unknown>
  summary?: string
  created_at: number
  submitting?: boolean
}

export interface AgentTakeoverState {
  active: boolean
  session_id: string | null
  summary: string
  started_at: number | null
}

export type AgentSseEventType =
  | 'connected'
  | 'heartbeat'
  | 'session_status'
  | 'session_wakeup'
  | 'interaction_resolved'
  | 'run_start'
  | 'user_message'
  | 'user_entry'
  | 'thinking_delta'
  | 'text_delta'
  | 'tool_start'
  | 'tool_update'
  | 'tool_end'
  | 'task_start'
  | 'task_finish'
  | 'ui_tool_call'
  | 'view_refresh'
  | 'confirm_request'
  | 'question_request'
  | 'takeover_state'
  | 'message_complete'
  | 'context_usage'
  | 'compaction_start'
  | 'compaction_end'
  | 'auto_retry_start'
  | 'auto_retry_end'
  | 'queue_update'
  | 'session_title_updated'
  | 'run_error'
  | 'run_end'

export interface AgentSseEvent {
  seq?: number
  type: AgentSseEventType | string
  data: Record<string, unknown>
}
