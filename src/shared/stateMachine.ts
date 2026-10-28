import type { AvatarEvent, EventSource, LipSyncMode } from './events'

export const AVATAR_STATES = [
  'idle',
  'listening',
  'thinking',
  'speaking',
  'waitingApproval',
  'working',
  'success',
  'error'
] as const
export type AvatarState = (typeof AVATAR_STATES)[number]

/** Short-lived reactions layered on top of the main state (do not change it). */
export type AvatarFlash = 'oops' | 'poked' | null

export interface AvatarSnapshot {
  state: AvatarState
  /** Long inactivity: idle animation becomes drowsy. */
  sleepy: boolean
  flash: AvatarFlash
  /** Human-readable status for the speech bubble / panel. */
  label: string
  /** Tool currently running in the most relevant session, if any. */
  tool?: string
  detail?: string
  lipSync: LipSyncMode
  activeSessions: number
  /** Epoch ms when `state` last changed. */
  since: number
  /** Which integration produced the current state. */
  source?: EventSource
  /** Monotonic counter, lets renderers detect re-entry into the same state (e.g. two successes). */
  revision: number
}

export interface StateMachineOptions {
  now?: () => number
  successHoldMs?: number
  errorHoldMs?: number
  /** After this long without activity, "listening" (waiting for user) relaxes to "idle". */
  listeningHoldMs?: number
  /** After this long idle, the avatar becomes sleepy. 0 disables. */
  sleepyAfterMs?: number
  /** Sessions with no events for this long are considered abandoned. */
  sessionStaleMs?: number
  flashMs?: number
}

type SessionPhase = 'listening' | 'thinking' | 'working' | 'waitingApproval'

interface SessionActivity {
  phase: SessionPhase
  tool?: string
  detail?: string
  message?: string
  source: EventSource
  updatedAt: number
}

/**
 * Priority used when several sessions disagree. Approval requests are the most
 * actionable for the user, so they win over everything else.
 */
const PHASE_PRIORITY: Record<SessionPhase, number> = {
  waitingApproval: 4,
  working: 3,
  thinking: 2,
  listening: 1
}

const DEFAULT_SESSION = '__default__'

/**
 * Deterministic, integration-agnostic avatar state machine.
 *
 * - Per-session activity is tracked so concurrent Claude Code sessions resolve sensibly.
 * - "success" and "error" are transient overlays with hold times.
 * - "speaking" is driven by speech.start / speech.end (chat replies, TTS).
 * - idle → sleepy after a configurable period of inactivity.
 *
 * Time is injected so the machine is fully unit-testable; call `tick()` periodically
 * (the main process does so every 250 ms) to expire timed states.
 */
export class AvatarStateMachine {
  private readonly now: () => number
  private readonly opts: Required<Omit<StateMachineOptions, 'now'>>
  private sessions = new Map<string, SessionActivity>()
  private successUntil = 0
  private errorUntil = 0
  private errorMessage = ''
  private errorSource: EventSource | undefined
  private flashUntil = 0
  private flash: AvatarFlash = null
  private speaking: { lipSync: LipSyncMode; source: EventSource } | null = null
  private lastActivityAt: number
  private lastSnapshot: AvatarSnapshot
  private listeners = new Set<(s: AvatarSnapshot) => void>()

  constructor(options: StateMachineOptions = {}) {
    this.now = options.now ?? Date.now
    this.opts = {
      successHoldMs: options.successHoldMs ?? 2600,
      errorHoldMs: options.errorHoldMs ?? 6000,
      listeningHoldMs: options.listeningHoldMs ?? 45_000,
      sleepyAfterMs: options.sleepyAfterMs ?? 10 * 60_000,
      sessionStaleMs: options.sessionStaleMs ?? 30 * 60_000,
      flashMs: options.flashMs ?? 1200
    }
    this.lastActivityAt = this.now()
    this.lastSnapshot = {
      state: 'idle',
      sleepy: false,
      flash: null,
      label: 'Idle',
      lipSync: 'none',
      activeSessions: 0,
      since: this.lastActivityAt,
      revision: 0
    }
  }

  configure(partial: Partial<Omit<StateMachineOptions, 'now'>>): void {
    for (const [k, v] of Object.entries(partial)) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        ;(this.opts as Record<string, number>)[k] = v
      }
    }
    this.recompute()
  }

  subscribe(listener: (s: AvatarSnapshot) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  snapshot(): AvatarSnapshot {
    return this.lastSnapshot
  }

  dispatch(event: AvatarEvent): AvatarSnapshot {
    const t = event.at ?? this.now()
    const key = event.sessionId ?? DEFAULT_SESSION
    const setPhase = (phase: SessionPhase, extra: Partial<SessionActivity> = {}): void => {
      this.sessions.set(key, { phase, source: event.source, updatedAt: t, ...extra })
    }

    // Anything except pure presentation events counts as activity (wakes the avatar up).
    if (event.type !== 'speech.end') this.lastActivityAt = t

    switch (event.type) {
      case 'session.start':
        setPhase('listening')
        break
      case 'session.end':
        this.sessions.delete(key)
        break
      case 'prompt.submitted':
      case 'thinking.start':
        setPhase('thinking', { detail: event.type === 'thinking.start' ? event.label : undefined })
        // A new prompt supersedes a lingering error/success from the previous turn.
        this.successUntil = 0
        this.errorUntil = 0
        break
      case 'tool.start':
        setPhase('working', { tool: event.tool, detail: event.detail })
        break
      case 'tool.end':
        setPhase('thinking')
        if (!event.ok) this.setFlash('oops', t)
        break
      case 'permission.request':
        setPhase('waitingApproval', { tool: event.tool, message: event.message })
        break
      case 'permission.resolved': {
        const prev = this.sessions.get(key)
        setPhase(event.granted === false ? 'thinking' : 'working', { tool: prev?.tool, detail: prev?.detail })
        break
      }
      case 'waiting.user':
        setPhase('listening', { message: event.message })
        break
      case 'turn.complete':
        setPhase('listening')
        this.successUntil = t + this.opts.successHoldMs
        break
      case 'error':
        if (this.sessions.has(key)) setPhase('listening')
        this.errorUntil = t + this.opts.errorHoldMs
        this.errorMessage = event.message
        this.errorSource = event.source
        break
      case 'speech.start':
        this.speaking = { lipSync: event.lipSync, source: event.source }
        break
      case 'speech.end':
        this.speaking = null
        break
      case 'user.activity':
        break
      case 'poke':
        this.setFlash('poked', t)
        break
      case 'reset':
        this.sessions.clear()
        this.speaking = null
        this.successUntil = 0
        this.errorUntil = 0
        this.flash = null
        this.flashUntil = 0
        break
    }
    return this.recompute(t)
  }

  /** Expire timed overlays and stale sessions. */
  tick(): AvatarSnapshot {
    return this.recompute()
  }

  private setFlash(flash: AvatarFlash, t: number): void {
    this.flash = flash
    this.flashUntil = t + this.opts.flashMs
  }

  private recompute(t = this.now()): AvatarSnapshot {
    for (const [id, s] of this.sessions) {
      if (t - s.updatedAt > this.opts.sessionStaleMs) this.sessions.delete(id)
    }
    if (this.flash && t >= this.flashUntil) this.flash = null

    // Most relevant session by priority, then recency.
    let top: SessionActivity | undefined
    for (const s of this.sessions.values()) {
      if (
        !top ||
        PHASE_PRIORITY[s.phase] > PHASE_PRIORITY[top.phase] ||
        (PHASE_PRIORITY[s.phase] === PHASE_PRIORITY[top.phase] && s.updatedAt > top.updatedAt)
      ) {
        top = s
      }
    }

    let state: AvatarState
    let label: string
    let source: EventSource | undefined = top?.source
    let tool: string | undefined
    let detail: string | undefined

    if (top?.phase === 'waitingApproval') {
      state = 'waitingApproval'
      tool = top.tool
      label = top.tool ? `Needs your approval: ${top.tool}` : top.message ?? 'Waiting for your approval'
    } else if (t < this.errorUntil) {
      state = 'error'
      label = this.errorMessage || 'Something went wrong'
      source = this.errorSource
    } else if (this.speaking) {
      state = 'speaking'
      label = 'Speaking'
      source = this.speaking.source
    } else if (top?.phase === 'working') {
      state = 'working'
      tool = top.tool
      detail = top.detail
      label = top.tool ? `Working: ${top.tool}${top.detail ? ` · ${top.detail}` : ''}` : 'Working'
    } else if (top?.phase === 'thinking') {
      state = 'thinking'
      detail = top.detail
      label = top.detail ?? 'Thinking…'
    } else if (t < this.successUntil) {
      state = 'success'
      label = 'Done!'
    } else if (top?.phase === 'listening' && t - this.lastActivityAt < this.opts.listeningHoldMs) {
      state = 'listening'
      label = top.message ?? 'Waiting for you'
    } else {
      state = 'idle'
      label = 'Idle'
    }

    const sleepy =
      state === 'idle' && this.opts.sleepyAfterMs > 0 && t - this.lastActivityAt >= this.opts.sleepyAfterMs
    if (sleepy) label = 'Sleepy…'

    const prev = this.lastSnapshot
    const changed =
      prev.state !== state ||
      prev.sleepy !== sleepy ||
      prev.flash !== this.flash ||
      prev.label !== label ||
      prev.tool !== tool ||
      prev.activeSessions !== this.sessions.size ||
      prev.lipSync !== (this.speaking?.lipSync ?? 'none')

    if (!changed) return prev

    this.lastSnapshot = {
      state,
      sleepy,
      flash: this.flash,
      label,
      tool,
      detail,
      lipSync: this.speaking?.lipSync ?? 'none',
      activeSessions: this.sessions.size,
      since: prev.state === state ? prev.since : t,
      source,
      revision: prev.revision + 1
    }
    for (const l of this.listeners) l(this.lastSnapshot)
    return this.lastSnapshot
  }
}
