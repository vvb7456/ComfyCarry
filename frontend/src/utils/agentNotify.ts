let audioCtx: AudioContext | null = null

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  if (audioCtx && audioCtx.state !== 'closed') return audioCtx
  const Ctor = window.AudioContext
    || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  try {
    audioCtx = new Ctor()
    return audioCtx
  } catch {
    return null
  }
}

export type AgentSoundKind = 'done' | 'attention' | 'error'

function scheduleChimeNote(
  ctx: AudioContext,
  dest: AudioNode,
  opts: {
    freq: number
    start: number
    duration: number
    gain: number
    overtoneRatio?: number
    overtoneGain?: number
    overtoneDecay?: number
    type?: OscillatorType
  },
) {
  const osc = ctx.createOscillator()
  const amp = ctx.createGain()
  const attack = 0.004
  const stopAt = opts.start + opts.duration

  osc.type = opts.type ?? 'sine'
  osc.frequency.setValueAtTime(opts.freq, opts.start)

  amp.gain.setValueAtTime(0.0001, opts.start)
  amp.gain.linearRampToValueAtTime(opts.gain, opts.start + attack)
  amp.gain.exponentialRampToValueAtTime(0.0001, stopAt)

  osc.connect(amp)
  amp.connect(dest)
  osc.onended = () => {
    try {
      osc.disconnect()
      amp.disconnect()
    } catch {
      // ignore disconnect errors
    }
  }
  osc.start(opts.start)
  osc.stop(stopAt + 0.025)

  if (opts.overtoneRatio && opts.overtoneGain) {
    const subOsc = ctx.createOscillator()
    const subAmp = ctx.createGain()
    const subStop = opts.start + opts.duration * (opts.overtoneDecay ?? 0.28)

    subOsc.type = 'sine'
    subOsc.frequency.setValueAtTime(opts.freq * opts.overtoneRatio, opts.start)

    subAmp.gain.setValueAtTime(0.0001, opts.start)
    subAmp.gain.linearRampToValueAtTime(opts.overtoneGain, opts.start + attack)
    subAmp.gain.exponentialRampToValueAtTime(0.0001, subStop)

    subOsc.connect(subAmp)
    subAmp.connect(dest)
    subOsc.onended = () => {
      try {
        subOsc.disconnect()
        subAmp.disconnect()
      } catch {
        // ignore disconnect errors
      }
    }
    subOsc.start(opts.start)
    subOsc.stop(subStop + 0.02)
  }
}

function renderSound(ctx: AudioContext, kind: AgentSoundKind) {
  const now = ctx.currentTime + 0.01
  const highpass = ctx.createBiquadFilter()
  const lowpass = ctx.createBiquadFilter()
  highpass.type = 'highpass'
  highpass.frequency.setValueAtTime(110, now)
  lowpass.type = 'lowpass'
  lowpass.Q.setValueAtTime(0.65, now)
  lowpass.frequency.setValueAtTime(kind === 'error' ? 1200 : 2100, now)
  highpass.connect(lowpass)
  lowpass.connect(ctx.destination)

  if (kind === 'done') {
    // Warm mid-range marimba triad (A4 -> C#5 -> E5)
    scheduleChimeNote(ctx, highpass, { freq: 440.0, start: now, duration: 0.16, gain: 0.24, overtoneRatio: 2, overtoneGain: 0.04, overtoneDecay: 0.28 })
    scheduleChimeNote(ctx, highpass, { freq: 554.37, start: now + 0.068, duration: 0.18, gain: 0.25, overtoneRatio: 2, overtoneGain: 0.042, overtoneDecay: 0.28 })
    scheduleChimeNote(ctx, highpass, { freq: 659.25, start: now + 0.136, duration: 0.26, gain: 0.26, overtoneRatio: 2, overtoneGain: 0.04, overtoneDecay: 0.3 })
  } else if (kind === 'attention') {
    // Gentle mid-range double tap (B4 -> D5) for confirmation / question
    scheduleChimeNote(ctx, highpass, { freq: 493.88, start: now, duration: 0.14, gain: 0.23, overtoneRatio: 2, overtoneGain: 0.035, overtoneDecay: 0.25 })
    scheduleChimeNote(ctx, highpass, { freq: 587.33, start: now + 0.088, duration: 0.2, gain: 0.25, overtoneRatio: 2, overtoneGain: 0.038, overtoneDecay: 0.28 })
  } else {
    // Rounded descending double-tone (E4 -> C4)
    scheduleChimeNote(ctx, highpass, { type: 'triangle', freq: 329.63, start: now, duration: 0.14, gain: 0.23 })
    scheduleChimeNote(ctx, highpass, { type: 'triangle', freq: 261.63, start: now + 0.092, duration: 0.21, gain: 0.25 })
  }

  setTimeout(() => {
    try {
      highpass.disconnect()
      lowpass.disconnect()
    } catch {
      // ignore disconnect errors
    }
  }, 650)
}

export function playAgentSound(kind: AgentSoundKind): void {
  const ctx = getAudioContext()
  if (!ctx) return
  try {
    if (ctx.state !== 'running') {
      void ctx.resume().then(() => {
        if (ctx.state === 'running') renderSound(ctx, kind)
      }).catch(() => {})
      return
    }
    renderSound(ctx, kind)
  } catch {
    // 浏览器音频策略受限时静默忽略
  }
}

export function isBrowserNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isBrowserNotificationSupported()) return 'unsupported'
  return window.Notification.permission
}

export async function requestBrowserNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!isBrowserNotificationSupported()) return 'unsupported'
  if (window.Notification.permission !== 'default') {
    return window.Notification.permission
  }
  try {
    return await window.Notification.requestPermission()
  } catch {
    return window.Notification.permission
  }
}

export interface AgentNotificationOptions {
  title: string
  body: string
  tag?: string
  onClick?: () => void
}

export function sendAgentNotification(opts: AgentNotificationOptions): Notification | null {
  if (!isBrowserNotificationSupported()) return null
  if (window.Notification.permission !== 'granted') return null
  try {
    const notification = new window.Notification(opts.title, {
      body: opts.body,
      ...(opts.tag ? { tag: opts.tag } : {}),
    })
    notification.onclick = () => {
      try {
        window.focus()
      } catch {
        // ignore focus restriction
      }
      opts.onClick?.()
      notification.close()
    }
    return notification
  } catch {
    return null
  }
}
