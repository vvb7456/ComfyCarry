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

function scheduleTone(
  ctx: AudioContext,
  opts: {
    type: OscillatorType
    freq: number
    start: number
    duration: number
    gain: number
  },
) {
  const osc = ctx.createOscillator()
  const amp = ctx.createGain()
  osc.type = opts.type
  osc.frequency.setValueAtTime(opts.freq, opts.start)

  const attackEnd = opts.start + 0.015
  const stopAt = opts.start + opts.duration
  amp.gain.setValueAtTime(0.0001, opts.start)
  amp.gain.exponentialRampToValueAtTime(opts.gain, attackEnd)
  amp.gain.exponentialRampToValueAtTime(0.0001, stopAt)

  osc.connect(amp)
  amp.connect(ctx.destination)
  osc.onended = () => {
    try {
      osc.disconnect()
      amp.disconnect()
    } catch {
      // ignore disconnect errors
    }
  }
  osc.start(opts.start)
  osc.stop(stopAt + 0.02)
}

function renderSound(ctx: AudioContext, kind: 'done' | 'error') {
  const now = ctx.currentTime + 0.01
  if (kind === 'done') {
    scheduleTone(ctx, { type: 'sine', freq: 587.33, start: now, duration: 0.14, gain: 0.075 })
    scheduleTone(ctx, { type: 'sine', freq: 880, start: now + 0.11, duration: 0.22, gain: 0.075 })
  } else {
    scheduleTone(ctx, { type: 'triangle', freq: 220, start: now, duration: 0.11, gain: 0.085 })
    scheduleTone(ctx, { type: 'triangle', freq: 174.61, start: now + 0.1, duration: 0.16, gain: 0.085 })
  }
}

export function playAgentSound(kind: 'done' | 'error'): void {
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
