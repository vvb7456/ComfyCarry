export const SETTLE_MS = 300

// Distance from the bottom that counts as "at the end": tight so a 1px upward nudge detaches.
export const END_EPSILON = 0.5

// Under non-100% browser zoom, scrollHeight/clientHeight round to whole pixels while scrollTop
// lands up to 4px short of scrollHeight - clientHeight.
export const ZOOM_SLACK = 4

export const MIN_OVERFLOW = 1

export const JUMP_THRESHOLD_MIN = 400

export type OverflowAnchorMode = 'none' | 'auto' | 'dynamic'

export type ScrollGesture = 'pointer' | 'touch' | 'nested-touch' | 'momentum'

export type AutoScrollState =
  | {
      readonly status: 'idle' | 'following'
      readonly detached: boolean
      readonly flight: number | undefined
      readonly gesture?: ScrollGesture
    }
  | {
      readonly status: 'settling'
      readonly attempt: number
      readonly detached: boolean
      readonly flight: number | undefined
      readonly gesture?: ScrollGesture
    }
  | {
      readonly status: 'paused'
      readonly working: boolean
      readonly detached: boolean
      readonly gesture?: ScrollGesture
      readonly endPending: boolean
    }
  | { readonly status: 'disposed' }

export type AutoScrollEvent =
  | { readonly type: 'working.changed'; readonly working: boolean; readonly attempt: number }
  | { readonly type: 'settle.elapsed'; readonly attempt: number }
  | { readonly type: 'scroller.changed'; readonly overflow: boolean }
  | { readonly type: 'scroller.detached' }
  | { readonly type: 'scroller.reattached'; readonly overflow: boolean }
  | { readonly type: 'resize'; readonly overflow: boolean }
  | {
      readonly type: 'scroll'
      readonly overflow: boolean
      readonly scrollTop: number
      readonly previousTop: number
      readonly maxScroll: number
      readonly previousMaxScroll: number
      readonly threshold: number
    }
  | { readonly type: 'scroll.settled'; readonly atReachableEnd: boolean }
  | { readonly type: 'scroll.intent'; readonly upward: boolean; readonly overflow: boolean }
  | { readonly type: 'pointer.down' }
  | { readonly type: 'pointer.up' }
  | { readonly type: 'touch.start'; readonly nested: boolean }
  | { readonly type: 'touch.drag'; readonly overflow: boolean }
  | { readonly type: 'touch.end'; readonly scrolling: boolean }
  | { readonly type: 'contact.lost' }
  | { readonly type: 'pause'; readonly overflow: boolean }
  | { readonly type: 'scroll.bottom'; readonly force: boolean }
  | { readonly type: 'flight.started'; readonly top: number }
  | { readonly type: 'disposed' }

export type AutoScrollEffect =
  | { readonly type: 'pin.bottom' }
  | { readonly type: 'notify.interacted' }
  | { readonly type: 'settle.start'; readonly attempt: number }
  | { readonly type: 'settle.stop' }

export interface AutoScrollTransition {
  readonly state: AutoScrollState
  readonly effects: readonly AutoScrollEffect[]
}

type Unpaused = Extract<AutoScrollState, { readonly detached: boolean; readonly flight: number | undefined }>
type Paused = Extract<AutoScrollState, { readonly status: 'paused' }>

export const IDLE: AutoScrollState = Object.freeze({
  status: 'idle',
  detached: false,
  flight: undefined,
})

export const FOLLOWING: AutoScrollState = Object.freeze({
  status: 'following',
  detached: false,
  flight: undefined,
})

export const PAUSED_IDLE: AutoScrollState = Object.freeze({
  status: 'paused',
  working: false,
  detached: false,
  endPending: false,
})

export const PAUSED_WORKING: AutoScrollState = Object.freeze({
  status: 'paused',
  working: true,
  detached: false,
  endPending: false,
})

export const DISPOSED: AutoScrollState = Object.freeze({ status: 'disposed' })

const NONE: readonly AutoScrollEffect[] = Object.freeze([])
const PIN: readonly AutoScrollEffect[] = Object.freeze([Object.freeze({ type: 'pin.bottom' })])
const NOTIFY = Object.freeze({ type: 'notify.interacted' } as const)
const SETTLE_STOP = Object.freeze({ type: 'settle.stop' } as const)
const PAUSE: readonly AutoScrollEffect[] = Object.freeze([NOTIFY])
const STOP: readonly AutoScrollEffect[] = Object.freeze([SETTLE_STOP])
const STOP_AND_PIN: readonly AutoScrollEffect[] = Object.freeze([SETTLE_STOP, ...PIN])
const STOP_AND_PAUSE: readonly AutoScrollEffect[] = Object.freeze([SETTLE_STOP, NOTIFY])

export function createAutoScrollState(working: boolean): AutoScrollState {
  return working ? FOLLOWING : IDLE
}

export function computeJumpThreshold(clientHeight: number): number {
  return Math.max(JUMP_THRESHOLD_MIN, clientHeight)
}

export function selectUserScrolled(state: AutoScrollState): boolean {
  return state.status === 'paused'
}

export function selectOverflowAnchor(
  state: AutoScrollState,
  mode: OverflowAnchorMode = 'dynamic',
): 'none' | 'auto' {
  if (mode !== 'dynamic') return mode
  return state.status === 'paused' ? 'auto' : 'none'
}

export function selectPausesOnSelection(state: AutoScrollState): boolean {
  return state.status === 'following' || state.status === 'settling'
}

export function needsEndProbe(state: AutoScrollState): boolean {
  return state.status === 'paused' && state.endPending && !touchHeld(state.gesture)
}

export function isTouchHeld(state: AutoScrollState): boolean {
  return state.status !== 'disposed' && touchHeld(state.gesture)
}

export function transitionAutoScroll(
  state: AutoScrollState,
  event: AutoScrollEvent,
): AutoScrollTransition {
  if (state.status === 'disposed') return { state, effects: NONE }
  if (event.type === 'disposed') {
    return { state: DISPOSED, effects: state.status === 'settling' ? STOP : NONE }
  }
  if (state.status === 'paused') {
    return transitionPaused(state, event)
  }
  return transitionUnpaused(state, event)
}

function transitionPaused(
  state: Paused,
  event: Exclude<AutoScrollEvent, { type: 'disposed' }>,
): AutoScrollTransition {
  switch (event.type) {
    case 'working.changed':
      return {
        state: event.working === state.working
          ? state
          : paused(event.working, state.detached, state.gesture, state.endPending),
        effects: NONE,
      }
    case 'scroller.changed':
      return { state: paused(state.working, false, undefined, false), effects: NONE }
    case 'scroller.detached':
      return {
        state: state.detached ? state : paused(state.working, true, undefined, false),
        effects: NONE,
      }
    case 'scroller.reattached':
      if (!state.detached) return { state, effects: NONE }
      return {
        state: event.overflow
          ? paused(state.working, false, undefined, false)
          : resumed(state, false, undefined),
        effects: NONE,
      }
    case 'resize':
    case 'pause':
      if (state.detached || event.overflow) return { state, effects: NONE }
      return { state: resumed(state, false, state.gesture), effects: NONE }
    case 'scroll.intent':
      return {
        state: event.upward && state.endPending
          ? paused(state.working, state.detached, state.gesture, false)
          : state,
        effects: NONE,
      }
    case 'pointer.down':
      return { state: paused(state.working, state.detached, 'pointer', state.endPending), effects: NONE }
    case 'pointer.up':
      return {
        state: state.gesture === 'pointer'
          ? paused(state.working, state.detached, undefined, state.endPending)
          : state,
        effects: NONE,
      }
    case 'touch.start':
      return {
        state: paused(
          state.working,
          state.detached,
          event.nested ? 'nested-touch' : 'touch',
          state.endPending,
        ),
        effects: NONE,
      }
    case 'touch.drag':
      return {
        state: state.endPending
          ? paused(state.working, state.detached, state.gesture, false)
          : state,
        effects: NONE,
      }
    case 'touch.end':
      return {
        state: touchHeld(state.gesture)
          ? paused(state.working, state.detached, event.scrolling ? 'momentum' : undefined, state.endPending)
          : state,
        effects: NONE,
      }
    case 'contact.lost':
      return {
        state: state.gesture
          ? paused(state.working, state.detached, undefined, state.endPending)
          : state,
        effects: NONE,
      }
    case 'scroll': {
      if (state.detached) return { state, effects: NONE }
      const arrived =
        event.scrollTop > event.previousTop + END_EPSILON
        || event.maxScroll < event.previousMaxScroll
      const movedUp = event.scrollTop < event.previousTop - END_EPSILON
      const distance = event.maxScroll - event.scrollTop
      const atEnd =
        !event.overflow
        || (event.maxScroll <= MIN_OVERFLOW && event.previousMaxScroll > MIN_OVERFLOW)
        || (arrived && distance <= Math.max(END_EPSILON, event.threshold))

      if (atEnd) {
        return { state: resumed(state, false, state.gesture), effects: NONE }
      }

      // Within zoom slack on downward arrival: defer exact end probe until scroll settles.
      const endPending =
        arrived && distance <= ZOOM_SLACK && !(movedUp && state.gesture)
          ? true
          : event.scrollTop < event.previousTop
            ? false
            : state.endPending

      return {
        state: endPending === state.endPending
          ? state
          : paused(state.working, state.detached, state.gesture, endPending),
        effects: NONE,
      }
    }
    case 'scroll.settled': {
      if (touchHeld(state.gesture)) return { state, effects: NONE }
      const gesture = contact(state.gesture)
      if (!state.endPending) {
        return {
          state: gesture === state.gesture
            ? state
            : paused(state.working, state.detached, gesture, false),
          effects: NONE,
        }
      }
      return {
        state: event.atReachableEnd
          ? resumed(state, state.detached, gesture)
          : paused(state.working, state.detached, gesture, false),
        effects: NONE,
      }
    }
    case 'scroll.bottom':
      if (!event.force) return { state, effects: NONE }
      return {
        state: resumed(state, state.detached, contact(state.gesture)),
        effects: state.detached ? NONE : PIN,
      }
    case 'settle.elapsed':
    case 'flight.started':
      return { state, effects: NONE }
  }
}

function transitionUnpaused(
  state: Unpaused,
  event: Exclude<AutoScrollEvent, { type: 'disposed' }>,
): AutoScrollTransition {
  switch (event.type) {
    case 'working.changed':
      if (event.working && state.status === 'following') return { state, effects: NONE }
      if (event.working) {
        return {
          state: unpaused('following', 0, state.detached, state.flight, state.gesture),
          effects: followEffects(state),
        }
      }
      if (state.status !== 'following') return { state, effects: NONE }
      return {
        state: unpaused('settling', event.attempt, state.detached, state.flight, state.gesture),
        effects: [{ type: 'settle.start', attempt: event.attempt }],
      }
    case 'settle.elapsed':
      if (state.status !== 'settling' || state.attempt !== event.attempt) {
        return { state, effects: NONE }
      }
      return {
        state: unpaused('idle', 0, state.detached, state.flight, state.gesture),
        effects: NONE,
      }
    case 'scroller.changed':
      return {
        state: patchUnpaused(state, false, undefined, undefined),
        effects: event.overflow ? PIN : NONE,
      }
    case 'scroller.detached':
      return { state: patchUnpaused(state, true, undefined, undefined), effects: NONE }
    case 'scroller.reattached':
      if (!state.detached) return { state, effects: NONE }
      return {
        state: patchUnpaused(state, false, state.flight, undefined),
        effects: event.overflow ? PIN : NONE,
      }
    case 'resize':
      if (state.detached || !event.overflow) return { state, effects: NONE }
      return { state, effects: PIN }
    case 'scroll.intent':
      if (state.detached || !event.upward || !event.overflow) return { state, effects: NONE }
      return pauseFrom(state, state.gesture)
    case 'pointer.down':
      return { state: patchUnpaused(state, state.detached, state.flight, 'pointer'), effects: NONE }
    case 'pointer.up':
      return {
        state: state.gesture === 'pointer'
          ? patchUnpaused(state, state.detached, state.flight, undefined)
          : state,
        effects: NONE,
      }
    case 'touch.start':
      return {
        state: patchUnpaused(
          state,
          state.detached,
          state.flight,
          event.nested ? 'nested-touch' : 'touch',
        ),
        effects: NONE,
      }
    case 'touch.drag':
      if (state.detached || !event.overflow) return { state, effects: NONE }
      return pauseFrom(state, state.gesture)
    case 'touch.end':
      return {
        state: touchHeld(state.gesture)
          ? patchUnpaused(state, state.detached, state.flight, event.scrolling ? 'momentum' : undefined)
          : state,
        effects: NONE,
      }
    case 'contact.lost':
      return {
        state: state.gesture
          ? patchUnpaused(state, state.detached, state.flight, undefined)
          : state,
        effects: NONE,
      }
    case 'scroll': {
      if (state.detached) return { state, effects: NONE }
      const distance = event.maxScroll - event.scrollTop
      const atEnd = !event.overflow || distance < event.threshold
      if (atEnd) {
        return { state: patchUnpaused(state, false, undefined, state.gesture), effects: NONE }
      }

      // Flight tracking: content grew between our programmatic scrollTop write and its scroll event.
      // Catch up instead of misclassifying as user scroll-up.
      if (state.flight !== undefined && Math.abs(event.scrollTop - state.flight) <= END_EPSILON) {
        return { state: patchUnpaused(state, false, undefined, state.gesture), effects: PIN }
      }

      // Upward scroll with active user gesture or deliberate scroll away from bottom pauses follow.
      return pauseFrom(state, state.gesture)
    }
    case 'scroll.settled': {
      if (touchHeld(state.gesture)) return { state, effects: NONE }
      const gesture = contact(state.gesture)
      return {
        state: gesture === state.gesture
          ? state
          : patchUnpaused(state, state.detached, state.flight, gesture),
        effects: NONE,
      }
    }
    case 'pause':
      if (state.detached || !event.overflow) return { state, effects: NONE }
      return pauseFrom(state, state.gesture)
    case 'scroll.bottom':
      return {
        state: patchUnpaused(state, state.detached, state.flight, contact(state.gesture)),
        effects: state.detached ? NONE : PIN,
      }
    case 'flight.started':
      if (state.detached) return { state, effects: NONE }
      return { state: patchUnpaused(state, false, event.top, state.gesture), effects: NONE }
  }
}

function pauseFrom(state: Unpaused, gesture: ScrollGesture | undefined): AutoScrollTransition {
  return {
    state: paused(state.status === 'following', false, gesture, false),
    effects: state.status === 'settling' ? STOP_AND_PAUSE : PAUSE,
  }
}

function followEffects(state: Unpaused): readonly AutoScrollEffect[] {
  if (state.status === 'settling') return state.detached ? STOP : STOP_AND_PIN
  return state.detached ? NONE : PIN
}

function patchUnpaused(
  state: Unpaused,
  detached: boolean,
  flight: number | undefined,
  gesture: ScrollGesture | undefined,
): AutoScrollState {
  if (state.detached === detached && state.flight === flight && state.gesture === gesture) {
    return state
  }
  return unpaused(
    state.status,
    state.status === 'settling' ? state.attempt : 0,
    detached,
    flight,
    gesture,
  )
}

function unpaused(
  status: Unpaused['status'],
  attempt: number,
  detached: boolean,
  flight: number | undefined,
  gesture: ScrollGesture | undefined,
): AutoScrollState {
  if (status === 'settling') {
    return { status, attempt, detached, flight, ...(gesture ? { gesture } : {}) }
  }
  if (!detached && flight === undefined && !gesture) {
    return status === 'idle' ? IDLE : FOLLOWING
  }
  return { status, detached, flight, ...(gesture ? { gesture } : {}) }
}

function paused(
  working: boolean,
  detached: boolean,
  gesture: ScrollGesture | undefined,
  endPending: boolean,
): AutoScrollState {
  if (!detached && !gesture && !endPending) {
    return working ? PAUSED_WORKING : PAUSED_IDLE
  }
  return { status: 'paused', working, detached, ...(gesture ? { gesture } : {}), endPending }
}

function resumed(
  state: Paused,
  detached: boolean,
  gesture: ScrollGesture | undefined,
): AutoScrollState {
  return unpaused(state.working ? 'following' : 'idle', 0, detached, undefined, gesture)
}

function contact(gesture: ScrollGesture | undefined): ScrollGesture | undefined {
  return gesture === 'momentum' ? undefined : gesture
}

function touchHeld(gesture: ScrollGesture | undefined): boolean {
  return gesture === 'touch' || gesture === 'nested-touch'
}
