import {
  computed,
  getCurrentInstance,
  getCurrentScope,
  inject,
  onScopeDispose,
  provide,
  toValue,
  watch,
  type ComputedRef,
  type InjectionKey,
  type MaybeRefOrGetter,
} from 'vue'

export interface PopoverDismissEntryOptions {
  /** Whitelisted container element(s) treated as inside this popover (e.g. trigger + teleported panel). */
  elements: () => Array<Element | null | undefined>
  /** Called when a pointerdown lands outside this popover and all of its open descendants. */
  onDismiss: (event: PointerEvent) => void
  /** Explicit parent popover id; omit in `usePopoverDismiss` to inherit from enclosing popover automatically. */
  parentId?: number | null
  /** Optional extra check to treat a pointerdown target as inside this popover. */
  isInside?: (target: Node, event: PointerEvent) => boolean
}

export interface UsePopoverDismissOptions extends Omit<PopoverDismissEntryOptions, 'parentId'> {
  enabled: MaybeRefOrGetter<boolean>
  parentId?: MaybeRefOrGetter<number | null | undefined>
  /** Provide this popover's id to child components so nested popovers keep it open (default: true). */
  provideParent?: boolean
}

export interface PopoverDismissHandle {
  readonly id: number
  readonly depth: ComputedRef<number>
  dispose: () => void
}

interface ActivePopoverEntry {
  id: number
  parentId: number | null
  elements: () => Array<Element | null | undefined>
  onDismiss: (event: PointerEvent) => void
  isInside?: (target: Node, event: PointerEvent) => boolean
}

const POPOVER_PARENT_KEY: InjectionKey<number> = Symbol('comfycarry-popover-parent')

const activeEntries: ActivePopoverEntry[] = []
const knownParents = new Map<number, number | null>()
let nextPopoverId = 0
let listening = false

function computeDepth(id: number): number {
  let depth = 0
  const seen = new Set<number>([id])
  let parent = knownParents.get(id) ?? null
  while (parent !== null && !seen.has(parent)) {
    seen.add(parent)
    depth += 1
    parent = knownParents.get(parent) ?? null
  }
  return depth
}

function isTargetInsideEntry(
  entry: ActivePopoverEntry,
  target: Node,
  path: EventTarget[] | null,
  event: PointerEvent,
): boolean {
  const els = entry.elements()
  for (const el of els) {
    if (!el) continue
    if (el.contains(target)) return true
    if (path && path.includes(el)) return true
  }
  return entry.isInside ? entry.isInside(target, event) : false
}

function onWindowPointerDown(event: PointerEvent): void {
  if (activeEntries.length === 0) return
  const target = event.target
  if (!(target instanceof Node)) return

  const path = typeof event.composedPath === 'function' ? event.composedPath() : null
  const byId = new Map<number, ActivePopoverEntry>()
  const insideIds = new Set<number>()

  for (const entry of activeEntries) {
    byId.set(entry.id, entry)
    if (isTargetInsideEntry(entry, target, path, event)) {
      insideIds.add(entry.id)
    }
  }

  // A press inside a child popover keeps all ancestor popovers open, even when teleported to <body>.
  const kept = new Set<number>()
  for (const id of insideIds) {
    let current: number | null = id
    while (current !== null && !kept.has(current)) {
      kept.add(current)
      current = byId.get(current)?.parentId ?? null
    }
  }

  const toDismiss = activeEntries.filter((entry) => !kept.has(entry.id)).reverse()
  for (const entry of toDismiss) {
    try {
      entry.onDismiss(event)
    } catch (cause) {
      console.error('[usePopoverDismiss]', cause)
    }
  }
}

function syncListener(): void {
  if (typeof window === 'undefined') return
  if (activeEntries.length > 0 && !listening) {
    window.addEventListener('pointerdown', onWindowPointerDown, true)
    listening = true
  } else if (activeEntries.length === 0 && listening) {
    window.removeEventListener('pointerdown', onWindowPointerDown, true)
    listening = false
  }
}

function activateEntry(entry: ActivePopoverEntry): void {
  if (activeEntries.some((item) => item.id === entry.id)) return
  activeEntries.push(entry)
  syncListener()
}

function deactivateEntry(id: number): void {
  const idx = activeEntries.findIndex((item) => item.id === id)
  if (idx >= 0) activeEntries.splice(idx, 1)
  syncListener()
}

export function registerPopoverDismiss(options: PopoverDismissEntryOptions): PopoverDismissHandle {
  const id = ++nextPopoverId
  const parentId = options.parentId ?? null
  knownParents.set(id, parentId)
  activateEntry({
    id,
    parentId,
    elements: options.elements,
    onDismiss: options.onDismiss,
    isInside: options.isInside,
  })

  const depth = computed(() => computeDepth(id))

  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    deactivateEntry(id)
    knownParents.delete(id)
  }

  return { id, depth, dispose }
}

export function usePopoverDismiss(options: UsePopoverDismissOptions): PopoverDismissHandle {
  const id = ++nextPopoverId
  const instance = getCurrentInstance()
  const injectedParentId = instance ? inject(POPOVER_PARENT_KEY, null) : null

  if (options.provideParent !== false && instance) {
    provide(POPOVER_PARENT_KEY, id)
  }

  const resolveParentId = (): number | null => {
    if (options.parentId === undefined) return injectedParentId
    return toValue(options.parentId) ?? null
  }

  knownParents.set(id, resolveParentId())

  const depth = computed(() => {
    const parent = resolveParentId()
    if (parent === null) return 0
    return computeDepth(parent) + 1
  })

  const stopWatch = watch(
    [() => toValue(options.enabled), resolveParentId],
    ([active, parentId]) => {
      knownParents.set(id, parentId)
      if (active) {
        const existing = activeEntries.find((item) => item.id === id)
        if (existing) {
          existing.parentId = parentId
        } else {
          activateEntry({
            id,
            parentId,
            elements: options.elements,
            onDismiss: options.onDismiss,
            isInside: options.isInside,
          })
        }
      } else {
        deactivateEntry(id)
      }
    },
    { immediate: true, flush: 'sync' },
  )

  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    stopWatch()
    deactivateEntry(id)
    knownParents.delete(id)
  }

  if (getCurrentScope()) {
    onScopeDispose(dispose)
  }

  return { id, depth, dispose }
}
