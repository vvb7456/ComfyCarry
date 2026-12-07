export type AgentMode = "default" | "bash";
export type AgentQueueMode = "steer" | "followUp";
export type PiThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
export type AgentThinkingLevel = string;
export type AgentDefaultThinking = AgentThinkingLevel | "" | "auto";
export type CustomEndpointApi =
  | "openai-completions"
  | "openai-responses"
  | "anthropic-messages"
  | "google-generative-ai";

export interface AgentProviderCredential {
  api_key?: string;
  base_url?: string;
  disabled_models?: string[];
  service_account_json?: string;
  extra?: Record<string, string>;
}

export interface AgentCustomModel {
  id: string;
  name?: string;
  enabled?: boolean;
  reasoning?: boolean;
  vision?: boolean;
  tool_call?: boolean;
  context_window?: number;
  max_tokens?: number;
  thinking_levels?: AgentThinkingLevel[];
}

export interface FetchedCustomModel {
  id: string;
  name: string;
  reasoning: boolean;
  vision: boolean;
  tool_call: boolean;
  context_window?: number;
  max_tokens?: number;
  thinking_levels?: AgentThinkingLevel[];
}

export interface FetchCustomModelsRequest {
  base_url?: string;
  api_key?: string;
  api?: CustomEndpointApi;
}

export type FetchCustomModelsResult =
  | {
      ok: true;
      url: string;
      models: FetchedCustomModel[];
    }
  | {
      ok: false;
      status: number;
      error: string;
      error_key?: string;
    };

export interface AgentCustomEndpoint {
  id: string;
  name: string;
  api: CustomEndpointApi;
  base_url: string;
  api_key?: string;
  models: AgentCustomModel[];
}

export interface AgentPromptsConfig {
  native?: string;
  bash?: string;
}

export interface AgentToolsConfig {
  native?: Record<string, boolean>;
  bash?: Record<string, boolean>;
}

export interface AgentUiConfig {
  send_key?: "enter" | "ctrl_enter";
  sound_enabled?: boolean;
  notify_enabled?: boolean;
  window_size?: "compact" | "standard" | "wide";
  font_size?: "sm" | "md" | "lg";
}

export interface AgentConfig {
  providers: Record<string, AgentProviderCredential>;
  custom_endpoints: AgentCustomEndpoint[];
  default_provider: string;
  default_model: string;
  default_thinking: AgentDefaultThinking;
  default_mode: AgentMode;
  bash_confirm: boolean;
  queue_mode: AgentQueueMode;
  auto_compaction: boolean;
  prompts?: AgentPromptsConfig;
  tools?: AgentToolsConfig;
  ui?: AgentUiConfig;
}

export type ToolMetadataCategory =
  | "generate"
  | "models"
  | "downloads"
  | "system"
  | "ui"
  | "bash";

export interface ToolMetadataItem {
  name: string;
  label: string;
  description: string;
  category: ToolMetadataCategory;
  default_native: boolean;
  default_bash: boolean;
  enabled_native: boolean;
  enabled_bash: boolean;
}

export interface CatalogModel {
  id: string;
  name: string;
  provider: string;
  tool_call: boolean;
  vision: boolean;
  reasoning: boolean;
  thinking_levels: AgentThinkingLevel[];
  thinking_can_disable?: boolean;
  context_window: number;
  max_tokens: number;
}

export interface CatalogProvider {
  id: string;
  name: string;
  is_custom: boolean;
  configured: boolean;
  base_url?: string;
  doc?: string;
  env?: string[];
  models: CatalogModel[];
}

export interface ModelCatalogResponse {
  providers: CatalogProvider[];
  configured_models: CatalogModel[];
  source: "live" | "cache" | "snapshot";
  updated_at: string;
}

export interface SessionMeta {
  id: string;
  title: string;
  title_customized?: boolean;
  file: string;
  created_at: string;
  updated_at: string;
  mode: AgentMode;
  provider: string;
  model: string;
  thinking: AgentThinkingLevel;
  leaf_id?: string | null;
  message_count?: number;
}

export interface SessionUsageStats {
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  total_cost: number;
  message_count: number;
  tool_call_count: number;
  ttft_ms?: number;
  tokens_per_second?: number;
  duration_ms?: number;
}

export interface SessionContextUsage {
  tokens: number;
  context_window: number;
  percent: number;
  stats: SessionUsageStats;
}

export interface SessionQueuedItem {
  id: string;
  kind: "steer" | "followUp";
  text: string;
  image_count?: number;
}

export interface SessionQueuedMessages {
  steering: string[];
  follow_up: string[];
  items?: SessionQueuedItem[];
}

export interface SessionSummary extends SessionMeta {
  running: boolean;
  message_count: number;
}

export interface SerializedImage {
  data: string;
  mime_type: string;
  name?: string;
  uploaded_filename?: string;
  size?: number;
  path?: string;
}

export interface SerializedToolCall {
  id: string;
  name: string;
  label?: string;
  arguments: Record<string, unknown>;
  category: "native" | "ui" | "bash";
  status: "running" | "done" | "error" | "denied" | "waiting_confirm";
  result?: string;
  images?: SerializedImage[];
  is_error?: boolean;
  duration_ms?: number;
}

export interface SerializedMessage {
  id: string;
  parent_id: string | null;
  role: "user" | "assistant" | "tool" | "system";
  timestamp: number;
  text: string;
  thinking?: string;
  images?: SerializedImage[];
  tool_calls?: SerializedToolCall[];
  tool_call_id?: string;
  tool_name?: string;
  is_error?: boolean;
  aborted?: boolean;
}

export interface TreeNodeSummary {
  id: string;
  parent_id: string | null;
  type: string;
  timestamp: string;
  role: string;
  preview: string;
  label?: string;
  is_on_active_branch: boolean;
  children_count: number;
}

export interface RunInputImage {
  data: string;
  mime_type?: string;
  mimeType?: string;
  name?: string;
}

export interface RunInputAttachment {
  filename: string;
  name?: string;
  width?: number;
  height?: number;
  mime_type?: string;
  size?: number;
  path?: string;
}

export interface RunTurnContext {
  route?: string;
  tab?: string;
  model_type?: string;
}

export interface RunRequestBody {
  text?: string;
  retry?: boolean;
  images?: RunInputImage[];
  attachments?: RunInputAttachment[];
  turn_context?: RunTurnContext;
  mode?: AgentMode;
  provider?: string;
  model?: string;
  thinking?: AgentDefaultThinking;
}

export interface AgentSseEnvelope {
  seq: number;
  event: string;
  data: Record<string, unknown>;
}
