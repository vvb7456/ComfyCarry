import { useApiFetch } from '@/composables/useApiFetch'
import { apiErrorText, httpStatusFallback } from '@/utils/apiError'
import { cloneCustomModel } from '@/utils/agentConfig'
import type {
  AgentCustomApiType,
  AgentCustomModel,
  AgentCustomModelsRequest,
  AgentCustomModelsResponse,
  AgentTestResponse,
} from '@/types/agent'

export function isValidHttpUrl(url: string): boolean {
  return /^https?:\/\/[^/\s]+/i.test(url.trim())
}

export function getCustomProtocolOptions(
  t: (key: string) => string,
): Array<{ value: AgentCustomApiType; label: string }> {
  return [
    { value: 'openai-completions', label: t('agent.config.custom.api_openai_completions') },
    { value: 'openai-responses', label: t('agent.config.custom.api_openai_responses') },
    { value: 'anthropic-messages', label: t('agent.config.custom.api_anthropic') },
    { value: 'google-generative-ai', label: t('agent.config.custom.api_google') },
  ]
}

export function formatContextTokens(tokens?: number): string {
  if (!tokens || !Number.isFinite(tokens) || tokens <= 0) return ''
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  }
  if (tokens >= 1000) {
    return `${Math.round(tokens / 1000)}k`
  }
  return String(Math.round(tokens))
}

export interface FetchCustomModelsInput {
  base_url: string
  api?: AgentCustomApiType
  api_key?: string
  custom_endpoint_id?: string
}

export type FetchCustomModelsResult =
  | { ok: true; models: AgentCustomModel[] }
  | { ok: false; reason: 'base_url_required' }
  | { ok: false; reason: 'invalid_base_url' }
  | { ok: false; reason: 'empty' }
  | { ok: false; reason: 'request_failed'; error: string }

export async function fetchAgentCustomModels(
  input: FetchCustomModelsInput,
): Promise<FetchCustomModelsResult> {
  const baseUrl = input.base_url.trim()
  if (!baseUrl) {
    return { ok: false, reason: 'base_url_required' }
  }
  if (!isValidHttpUrl(baseUrl)) {
    return { ok: false, reason: 'invalid_base_url' }
  }

  const body: AgentCustomModelsRequest = {
    base_url: baseUrl,
    api: input.api || 'openai-completions',
  }
  const keyTrimmed = (input.api_key ?? '').trim()
  const endpointIdTrimmed = (input.custom_endpoint_id ?? '').trim()
  if (keyTrimmed) {
    body.api_key = keyTrimmed
  } else if (endpointIdTrimmed) {
    body.custom_endpoint_id = endpointIdTrimmed
  }

  const { postResult } = useApiFetch()
  const res = await postResult<AgentCustomModelsResponse, AgentCustomModelsResponse>(
    '/api/agent/custom-models/fetch',
    body as unknown as Record<string, unknown>,
    { silent: true },
  )
  if (res.ok && res.data?.ok) {
    const seen = new Set<string>()
    const normalized: AgentCustomModel[] = []
    for (const raw of res.data.models ?? []) {
      const id = (raw?.id || '').trim()
      if (!id || seen.has(id)) continue
      seen.add(id)
      normalized.push(cloneCustomModel({ ...raw, id, enabled: true }, { trim: true }))
    }
    if (!normalized.length) {
      return { ok: false, reason: 'empty' }
    }
    return { ok: true, models: normalized }
  }

  return {
    ok: false,
    reason: 'request_failed',
    error: apiErrorText(res.errorData ?? res.data, res.error || httpStatusFallback(res.status)),
  }
}

export type TestAgentConnectionResult =
  | { ok: true; latencyMs: number; reply: string }
  | { ok: false; error: string }

export async function testAgentConnection(
  body: Record<string, unknown>,
): Promise<TestAgentConnectionResult> {
  const { postResult } = useApiFetch()
  const res = await postResult<AgentTestResponse, AgentTestResponse>(
    '/api/agent/test',
    body,
    { silent: true },
  )
  if (res.ok && res.data?.ok) {
    return {
      ok: true,
      latencyMs: res.data.latency_ms ?? 0,
      reply: res.data.reply ?? '',
    }
  }
  return {
    ok: false,
    error: apiErrorText(res.errorData ?? res.data, res.error || httpStatusFallback(res.status)),
  }
}
