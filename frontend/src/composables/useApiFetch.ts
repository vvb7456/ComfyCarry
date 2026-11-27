import { ref } from 'vue'
import { useToast } from './useToast'
import { apiErrorText, type ApiErrorBody } from '@/utils/apiError'
import { errorMessage } from '@/utils/errorMessage'

let _redirecting = false
export function redirectToLogin() {
  if (_redirecting) return
  _redirecting = true
  window.location.href = '/login'
}

export type ApiRequestBody = Record<string, unknown> | unknown[] | FormData

export interface FetchCallOptions {
  /**
   * 失败时不弹全局错误 toast (仍写入 error 状态并返回 null)。
   *
   * 供轮询 / 自动刷新使用: 后端持续报错时, 非静默请求会每 3–15s 弹一条同样的
   * 错误, 把 toast 刷屏。用户主动发起的动作一律保持非静默。
   */
  silent?: boolean
  /** 取消或超时控制; AbortError 时结果 aborted 为 true 且不弹 toast。 */
  signal?: AbortSignal
  /** 追加或覆盖请求头。 */
  headers?: Record<string, string>
  /** 收到 401 时是否自动跳转登录页 (默认 true)。 */
  redirectOn401?: boolean
}

export interface ApiResult<T = unknown, E = Record<string, unknown>> {
  ok: boolean
  status: number
  data: T | null
  errorData: E | null
  error: string | null
  aborted: boolean
}

function serializeBody(body?: ApiRequestBody): BodyInit | undefined {
  if (body === undefined) return undefined
  if (typeof FormData !== 'undefined' && body instanceof FormData) return body
  return JSON.stringify(body)
}

function mergeHeaders(...sources: Array<HeadersInit | undefined>): Record<string, string> {
  const merged: Record<string, string> = {}
  for (const src of sources) {
    if (!src) continue
    if (src instanceof Headers) {
      src.forEach((value, key) => { merged[key] = value })
    } else if (Array.isArray(src)) {
      for (const [key, value] of src) merged[key] = value
    } else {
      Object.assign(merged, src)
    }
  }
  return merged
}

function isAbortError(e: unknown, signal?: AbortSignal | null): boolean {
  if (signal?.aborted) return true
  return (
    typeof e === 'object' &&
    e !== null &&
    'name' in e &&
    (e as { name?: unknown }).name === 'AbortError'
  )
}

export function useApiFetch() {
  const loading = ref(false)
  const error = ref<string | null>(null)
  const { toast } = useToast()

  async function requestResult<T = unknown, E = Record<string, unknown>>(
    url: string,
    opts: RequestInit = {},
    call: FetchCallOptions = {},
  ): Promise<ApiResult<T, E>> {
    loading.value = true
    error.value = null
    const signal = call.signal ?? opts.signal ?? undefined
    const isFormData = typeof FormData !== 'undefined' && opts.body instanceof FormData
    const headers = mergeHeaders(opts.headers, call.headers)
    if (
      !isFormData &&
      !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')
    ) {
      headers['Content-Type'] = 'application/json'
    }
    const fetchInit: RequestInit = {
      ...opts,
      ...(Object.keys(headers).length ? { headers } : {}),
      ...(signal !== undefined ? { signal } : {}),
    }

    try {
      const res = await fetch(url, fetchInit)
      if (!res.ok) {
        if (res.status === 401 && call.redirectOn401 !== false) {
          redirectToLogin()
          return {
            ok: false,
            status: res.status,
            data: null,
            errorData: null,
            error: null,
            aborted: false,
          }
        }
        let msg = `HTTP ${res.status}`
        let errorData: E | null = null
        try {
          const parsed: unknown = await res.json()
          if (parsed !== null && parsed !== undefined) {
            errorData = parsed as E
          }
          // error_key 优先 —— 已接 i18n 的端点回传 key+params, 其余回传原文
          msg = apiErrorText(parsed as ApiErrorBody | null | undefined, msg)
        } catch (parseErr: unknown) {
          if (isAbortError(parseErr, signal)) throw parseErr
          /* ignore parse error */
        }
        error.value = msg
        if (!call.silent) toast(msg, 'error')
        return {
          ok: false,
          status: res.status,
          data: null,
          errorData,
          error: msg,
          aborted: false,
        }
      }
      if (res.status === 204) {
        return {
          ok: true,
          status: res.status,
          data: null,
          errorData: null,
          error: null,
          aborted: false,
        }
      }
      const data = await res.json() as T
      return {
        ok: true,
        status: res.status,
        data,
        errorData: null,
        error: null,
        aborted: false,
      }
    } catch (e: unknown) {
      if (isAbortError(e, signal)) {
        return {
          ok: false,
          status: 0,
          data: null,
          errorData: null,
          error: null,
          aborted: true,
        }
      }
      const msg = errorMessage(e) || 'Network error'
      error.value = msg
      if (!call.silent) toast(msg, 'error')
      return {
        ok: false,
        status: 0,
        data: null,
        errorData: null,
        error: msg,
        aborted: false,
      }
    } finally {
      loading.value = false
    }
  }

  async function getResult<T = unknown, E = Record<string, unknown>>(
    url: string,
    call: FetchCallOptions = {},
  ): Promise<ApiResult<T, E>> {
    return requestResult<T, E>(url, { method: 'GET' }, call)
  }

  async function postResult<T = unknown, E = Record<string, unknown>>(
    url: string,
    body?: ApiRequestBody,
    call: FetchCallOptions = {},
  ): Promise<ApiResult<T, E>> {
    return requestResult<T, E>(url, {
      method: 'POST',
      body: serializeBody(body),
    }, call)
  }

  async function putResult<T = unknown, E = Record<string, unknown>>(
    url: string,
    body?: ApiRequestBody,
    call: FetchCallOptions = {},
  ): Promise<ApiResult<T, E>> {
    return requestResult<T, E>(url, {
      method: 'PUT',
      body: serializeBody(body),
    }, call)
  }

  async function patchResult<T = unknown, E = Record<string, unknown>>(
    url: string,
    body?: ApiRequestBody,
    call: FetchCallOptions = {},
  ): Promise<ApiResult<T, E>> {
    return requestResult<T, E>(url, {
      method: 'PATCH',
      body: serializeBody(body),
    }, call)
  }

  async function delResult<T = unknown, E = Record<string, unknown>>(
    url: string,
    body?: ApiRequestBody,
    call: FetchCallOptions = {},
  ): Promise<ApiResult<T, E>> {
    return requestResult<T, E>(url, {
      method: 'DELETE',
      body: serializeBody(body),
    }, call)
  }

  async function get<T = unknown>(url: string, call: FetchCallOptions = {}): Promise<T | null> {
    const res = await getResult<T>(url, call)
    return res.ok ? res.data : null
  }

  async function post<T = unknown>(
    url: string,
    body?: ApiRequestBody,
    call: FetchCallOptions = {},
  ): Promise<T | null> {
    const res = await postResult<T>(url, body, call)
    return res.ok ? res.data : null
  }

  async function put<T = unknown>(
    url: string,
    body?: ApiRequestBody,
    call: FetchCallOptions = {},
  ): Promise<T | null> {
    const res = await putResult<T>(url, body, call)
    return res.ok ? res.data : null
  }

  async function patch<T = unknown>(
    url: string,
    body?: ApiRequestBody,
    call: FetchCallOptions = {},
  ): Promise<T | null> {
    const res = await patchResult<T>(url, body, call)
    return res.ok ? res.data : null
  }

  async function del<T = unknown>(
    url: string,
    body?: ApiRequestBody,
    call: FetchCallOptions = {},
  ): Promise<T | null> {
    const res = await delResult<T>(url, body, call)
    return res.ok ? res.data : null
  }

  async function raw(url: string, opts: RequestInit = {}, call: FetchCallOptions = {}): Promise<Response | null> {
    loading.value = true
    error.value = null
    try {
      const res = await fetch(url, opts)
      if (!res.ok) {
        if (res.status === 401) {
          redirectToLogin()
          return null
        }
        let msg = `HTTP ${res.status}`
        try {
          msg = apiErrorText(await res.json(), msg)
        } catch { /* ignore */ }
        error.value = msg
        if (!call.silent) toast(msg, 'error')
        return null
      }
      return res
    } catch (e: unknown) {
      const msg = errorMessage(e) || 'Network error'
      error.value = msg
      if (!call.silent) toast(msg, 'error')
      return null
    } finally {
      loading.value = false
    }
  }

  return {
    loading,
    error,
    requestResult,
    get,
    post,
    put,
    patch,
    del,
    getResult,
    postResult,
    putResult,
    patchResult,
    delResult,
    raw,
  }
}
