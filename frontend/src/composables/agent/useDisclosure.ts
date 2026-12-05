import {
  computed,
  onScopeDispose,
  shallowRef,
  toValue,
  watch,
  type MaybeRefOrGetter,
} from 'vue'

export type DisclosureMount =
  | { readonly phase: 'immediate' }
  | { readonly phase: 'scheduled'; readonly attempt: number }
  | { readonly phase: 'mounted' }

/** `deferred` shares one LIFO frame-spaced queue across the timeline; `frame` waits a single frame. */
export type DisclosureQueue = 'deferred' | 'frame'

export interface DisclosureProps {
  readonly open: boolean | undefined
  readonly defaultOpen: boolean
  readonly forceOpen: boolean
  readonly defer: boolean
}

export interface DisclosureCapabilities {
  readonly locked: boolean
  readonly pending: boolean
  readonly allowOpenWhilePending: boolean
}

interface SharedDisclosureState {
  readonly control: 'controlled' | 'uncontrolled'
  /** Once the user toggles an uncontrolled disclosure, it stops following defaultOpen changes. */
  readonly touched: boolean
  /** Rising-edge latch for forceOpen. */
  readonly forced: boolean
  readonly attempts: number
}

export type DisclosureState =
  | (SharedDisclosureState & { readonly status: 'closed' })
  | (SharedDisclosureState & { readonly status: 'open'; readonly mount: DisclosureMount })

export type DisclosureEvent =
  | { readonly type: 'props.sync'; readonly props: DisclosureProps }
  | {
      readonly type: 'toggle.requested'
      readonly open: boolean
      readonly defer: boolean
      readonly capabilities: DisclosureCapabilities
    }
  | { readonly type: 'mount.ready'; readonly attempt: number }
  | { readonly type: 'disposed' }

export type DisclosureEffect =
  | { readonly type: 'notify'; readonly open: boolean }
  | { readonly type: 'schedule-mount'; readonly attempt: number; readonly queue: DisclosureQueue }
  | { readonly type: 'cancel-mount'; readonly attempt: number }

export interface DisclosureTransition {
  readonly state: DisclosureState
  readonly effects: readonly DisclosureEffect[]
}

const NO_EFFECTS: readonly DisclosureEffect[] = Object.freeze([])

export function createDisclosureState(
  props: DisclosureProps,
  queue: DisclosureQueue,
): DisclosureTransition {
  const control = props.open === undefined ? 'uncontrolled' : 'controlled'
  const open = props.open ?? (props.forceOpen || props.defaultOpen)
  const shared: SharedDisclosureState = {
    control,
    touched: props.forceOpen && control === 'uncontrolled',
    forced: props.forceOpen,
    attempts: 0,
  }
  const notify: DisclosureEffect[] =
    props.forceOpen && props.open === false ? [{ type: 'notify', open: true }] : []

  if (!open) {
    return { state: { ...shared, status: 'closed' }, effects: notify }
  }
  if (!props.defer) {
    return {
      state: { ...shared, status: 'open', mount: { phase: 'immediate' } },
      effects: notify,
    }
  }
  return {
    state: { ...shared, status: 'open', attempts: 1, mount: { phase: 'scheduled', attempt: 1 } },
    effects: [...notify, { type: 'schedule-mount', attempt: 1, queue }],
  }
}

export function transitionDisclosure(
  state: DisclosureState,
  event: DisclosureEvent,
): DisclosureTransition {
  if (event.type === 'props.sync') return syncDisclosure(state, event.props)

  if (event.type === 'mount.ready') {
    if (
      state.status !== 'open'
      || state.mount.phase !== 'scheduled'
      || state.mount.attempt !== event.attempt
    ) {
      return { state, effects: NO_EFFECTS }
    }
    return { state: { ...state, mount: { phase: 'mounted' } }, effects: NO_EFFECTS }
  }

  if (event.type === 'disposed') {
    return {
      state: {
        status: 'closed',
        control: state.control,
        touched: false,
        forced: false,
        attempts: state.attempts,
      },
      effects: cancelMount(state),
    }
  }

  const isOpen = state.status === 'open'
  if (
    event.capabilities.locked
    || (event.capabilities.pending && !event.capabilities.allowOpenWhilePending)
  ) {
    return { state, effects: NO_EFFECTS }
  }

  if (event.open === isOpen) {
    if (state.control === 'controlled' || state.touched) return { state, effects: NO_EFFECTS }
    return { state: { ...state, touched: true }, effects: NO_EFFECTS }
  }

  if (state.control === 'controlled') {
    return { state, effects: [{ type: 'notify', open: event.open }] }
  }

  const next = moveDisclosure(state, event.open, event.defer)
  return {
    state: { ...next.state, touched: true },
    effects: [...next.effects, { type: 'notify', open: event.open }],
  }
}

export function viewDisclosure(
  state: DisclosureState,
  capabilities: DisclosureCapabilities,
) {
  const open = state.status === 'open'
  return {
    open,
    mounted: open && state.mount.phase !== 'scheduled',
    canToggle:
      !capabilities.locked
      && (!capabilities.pending || capabilities.allowOpenWhilePending),
    touched: state.touched,
  }
}

function syncDisclosure(
  state: DisclosureState,
  props: DisclosureProps,
): DisclosureTransition {
  const control = props.open === undefined ? 'uncontrolled' : 'controlled'
  const rising = props.forceOpen && !state.forced
  const touched =
    control === 'uncontrolled'
    && state.control === 'uncontrolled'
    && (state.touched || rising)
  const open = props.open ?? (touched ? rising || state.status === 'open' : props.defaultOpen)
  const notify: DisclosureEffect[] =
    rising && state.status === 'closed' ? [{ type: 'notify', open: true }] : []
  const next = moveDisclosure(state, open, props.defer)

  if (
    next.state === state
    && state.control === control
    && state.touched === touched
    && state.forced === props.forceOpen
    && notify.length === 0
  ) {
    return { state, effects: NO_EFFECTS }
  }

  return {
    state: { ...next.state, control, touched, forced: props.forceOpen },
    effects: [...next.effects, ...notify],
  }
}

function moveDisclosure(
  state: DisclosureState,
  open: boolean,
  defer: boolean,
): DisclosureTransition {
  if (!open) {
    if (state.status === 'closed') return { state, effects: NO_EFFECTS }
    return {
      state: {
        status: 'closed',
        control: state.control,
        touched: state.touched,
        forced: state.forced,
        attempts: state.attempts,
      },
      effects: cancelMount(state),
    }
  }

  if (state.status === 'open') {
    if (defer || state.mount.phase !== 'scheduled') return { state, effects: NO_EFFECTS }
    return {
      state: { ...state, mount: { phase: 'immediate' } },
      effects: cancelMount(state),
    }
  }

  if (!defer) {
    return {
      state: { ...state, status: 'open', mount: { phase: 'immediate' } },
      effects: NO_EFFECTS,
    }
  }

  const attempt = state.attempts + 1
  return {
    state: { ...state, status: 'open', attempts: attempt, mount: { phase: 'scheduled', attempt } },
    effects: [{ type: 'schedule-mount', attempt, queue: 'frame' }],
  }
}

function cancelMount(state: DisclosureState): readonly DisclosureEffect[] {
  if (state.status !== 'open' || state.mount.phase !== 'scheduled') return NO_EFFECTS
  return [{ type: 'cancel-mount', attempt: state.mount.attempt }]
}

// Shared LIFO deferred mount queue: timeline rows mount top-to-bottom while the viewport
// rests at the bottom, so popping from the tail mounts visible bottom tools first.
const deferredMounts: Array<() => void> = []
let deferredFrame: number | undefined

function flushDeferredMounts() {
  const mount = deferredMounts.pop()
  deferredFrame =
    deferredMounts.length > 0 ? requestAnimationFrame(flushDeferredMounts) : undefined
  mount?.()
}

function scheduleDeferredMount(mount: () => void): () => void {
  if (typeof requestAnimationFrame === 'undefined') {
    const timer = setTimeout(mount, 0)
    return () => clearTimeout(timer)
  }

  deferredMounts.push(mount)
  if (deferredFrame === undefined) {
    deferredFrame = requestAnimationFrame(() => {
      deferredFrame = requestAnimationFrame(flushDeferredMounts)
    })
  }

  return () => {
    const index = deferredMounts.indexOf(mount)
    if (index >= 0) deferredMounts.splice(index, 1)
    if (deferredMounts.length > 0 || deferredFrame === undefined) return
    cancelAnimationFrame(deferredFrame)
    deferredFrame = undefined
  }
}

function scheduleFrameMount(mount: () => void): () => void {
  if (typeof requestAnimationFrame === 'undefined') {
    const timer = setTimeout(mount, 0)
    return () => clearTimeout(timer)
  }
  const frame = requestAnimationFrame(mount)
  return () => cancelAnimationFrame(frame)
}

export interface UseDisclosureOptions {
  open?: MaybeRefOrGetter<boolean | undefined>
  defaultOpen?: MaybeRefOrGetter<boolean>
  forceOpen?: MaybeRefOrGetter<boolean>
  defer?: MaybeRefOrGetter<boolean>
  queue?: DisclosureQueue
  locked?: MaybeRefOrGetter<boolean>
  pending?: MaybeRefOrGetter<boolean>
  allowOpenWhilePending?: MaybeRefOrGetter<boolean>
  onOpenChange?: (open: boolean) => void
}

export function useDisclosure(options: UseDisclosureOptions = {}) {
  const readProps = (): DisclosureProps => ({
    open: options.open !== undefined ? toValue(options.open) : undefined,
    defaultOpen: Boolean(options.defaultOpen !== undefined ? toValue(options.defaultOpen) : false),
    forceOpen: Boolean(options.forceOpen !== undefined ? toValue(options.forceOpen) : false),
    defer: Boolean(options.defer !== undefined ? toValue(options.defer) : false),
  })

  const readCapabilities = (): DisclosureCapabilities => ({
    locked: Boolean(options.locked !== undefined ? toValue(options.locked) : false),
    pending: Boolean(options.pending !== undefined ? toValue(options.pending) : false),
    allowOpenWhilePending: Boolean(
      options.allowOpenWhilePending !== undefined ? toValue(options.allowOpenWhilePending) : false,
    ),
  })

  const initial = createDisclosureState(readProps(), options.queue ?? 'frame')
  const state = shallowRef<DisclosureState>(initial.state)
  const cancels = new Map<number, () => void>()

  function runEffect(effect: DisclosureEffect) {
    if (effect.type === 'notify') {
      options.onOpenChange?.(effect.open)
      return
    }
    if (effect.type === 'cancel-mount') {
      cancels.get(effect.attempt)?.()
      cancels.delete(effect.attempt)
      return
    }
    const ready = () => {
      cancels.delete(effect.attempt)
      dispatch({ type: 'mount.ready', attempt: effect.attempt })
    }
    const scheduler = effect.queue === 'deferred' ? scheduleDeferredMount : scheduleFrameMount
    cancels.set(effect.attempt, scheduler(ready))
  }

  function dispatch(event: DisclosureEvent) {
    const next = transitionDisclosure(state.value, event)
    if (next.state !== state.value) {
      state.value = next.state
    }
    for (const effect of next.effects) {
      runEffect(effect)
    }
  }

  for (const effect of initial.effects) {
    runEffect(effect)
  }

  // Sync flush ensures a closed body never briefly renders mounted during prop updates.
  watch(
    readProps,
    (props) => {
      dispatch({ type: 'props.sync', props })
    },
    { flush: 'sync' },
  )

  onScopeDispose(() => {
    dispatch({ type: 'disposed' })
    for (const cancel of cancels.values()) {
      cancel()
    }
    cancels.clear()
  })

  const view = computed(() => viewDisclosure(state.value, readCapabilities()))
  const open = computed(() => view.value.open)
  const mounted = computed(() => view.value.mounted)
  const canToggle = computed(() => view.value.canToggle)
  const touched = computed(() => view.value.touched)

  function setOpen(value: boolean) {
    dispatch({
      type: 'toggle.requested',
      open: value,
      defer: readProps().defer,
      capabilities: readCapabilities(),
    })
  }

  function toggle() {
    setOpen(!open.value)
  }

  return {
    state,
    open,
    mounted,
    canToggle,
    touched,
    setOpen,
    toggle,
  }
}
