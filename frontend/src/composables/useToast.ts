import { getCurrentInstance, hasInjectionContext, inject, provide, reactive } from 'vue'

export interface ToastAction {
  label: string
  onClick: () => void
}

export interface ToastItem {
  id: number
  message: string
  type: 'success' | 'error' | 'info' | 'warning'
  duration: number
  action?: ToastAction
}

export interface ToastOptions {
  critical?: boolean
  action?: ToastAction
}

export interface UseToastOptions {
  scope?: string
}

export interface ToastAPI {
  toast: (message: string, type?: ToastItem['type'], duration?: number, opts?: ToastOptions) => void
  items: ToastItem[]
  remove: (id: number) => void
}

const TOAST_KEY = Symbol('toast')
const TOAST_SCOPE_KEY = Symbol('toastScope')
const MAX_TOASTS = 4
const DEDUP_WINDOW_MS = 1500
let _nextId = 0

const _mutedScopes = new Set<string>()
const _instanceScopes = new WeakMap<object, string>()
let _suppressor: (() => boolean) | null = null

export function provideToastScope(name: string): void {
  provide(TOAST_SCOPE_KEY, name)
  const inst = getCurrentInstance()
  if (inst) _instanceScopes.set(inst, name)
}

export function muteToastScope(name: string): void { _mutedScopes.add(name) }
export function unmuteToastScope(name: string): void { _mutedScopes.delete(name) }
export function setToastSuppressor(fn: (() => boolean) | null): void { _suppressor = fn }

function createToastApi(): ToastAPI {
  const items = reactive<ToastItem[]>([])
  const timers = new Map<number, ReturnType<typeof setTimeout>>()
  const recentKeys = new Map<string, number>()

  function remove(id: number) {
    const timer = timers.get(id)
    if (timer) {
      clearTimeout(timer)
      timers.delete(id)
    }
    const idx = items.findIndex(t => t.id === id)
    if (idx !== -1) items.splice(idx, 1)
  }

  function toast(message: string, type: ToastItem['type'] = 'info', duration = 3000, opts?: ToastOptions) {
    const now = Date.now()
    const key = `${type}::${message}`
    for (const [k, ts] of recentKeys) {
      if (now - ts > DEDUP_WINDOW_MS) recentKeys.delete(k)
    }
    if (!opts?.action) {
      const prev = recentKeys.get(key)
      if (prev !== undefined && now - prev < DEDUP_WINDOW_MS) return
      recentKeys.set(key, now)
    }

    while (items.length >= MAX_TOASTS) {
      const oldest = items[0]
      if (!oldest) break
      remove(oldest.id)
    }

    const id = ++_nextId
    items.push({ id, message, type, duration, ...(opts?.action ? { action: opts.action } : {}) })
    if (duration > 0) {
      timers.set(id, setTimeout(() => remove(id), duration))
    }
  }

  return { toast, items, remove }
}

const _sharedApi: ToastAPI = createToastApi()

export function provideToast(): ToastAPI {
  provide(TOAST_KEY, _sharedApi)
  return _sharedApi
}

function dispatchScopedToast(
  api: ToastAPI,
  scope: string | null,
  message: string,
  type?: ToastItem['type'],
  duration?: number,
  opts?: ToastOptions,
) {
  const kind = type ?? 'info'
  if (opts?.critical) {
    api.toast(message, kind, duration, opts)
    return
  }
  if (scope === 'agent') {
    api.toast(message, kind, duration, opts)
    return
  }
  if (_suppressor?.()) return
  if (scope && kind !== 'error' && _mutedScopes.has(scope)) return
  api.toast(message, kind, duration, opts)
}

export function useToast(options?: UseToastOptions): ToastAPI {
  const explicitScope = options?.scope ?? null
  if (!hasInjectionContext()) {
    return {
      items: _sharedApi.items,
      remove: _sharedApi.remove,
      toast(message, type, duration, opts) {
        dispatchScopedToast(_sharedApi, explicitScope, message, type, duration, opts)
      },
    }
  }
  const api = inject<ToastAPI>(TOAST_KEY, _sharedApi)
  const inst = getCurrentInstance()
  const scope = explicitScope
    ?? inject<string | null>(TOAST_SCOPE_KEY, null)
    ?? (inst ? _instanceScopes.get(inst) ?? null : null)
  return {
    items: api.items,
    remove: api.remove,
    toast(message, type, duration, opts) {
      dispatchScopedToast(api, scope, message, type, duration, opts)
    },
  }
}
