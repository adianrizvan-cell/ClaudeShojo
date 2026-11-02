/**
 * Integration-neutral events that drive the avatar. Every adapter (Claude Code hooks,
 * the Anthropic API chat, manual testing, future integrations) translates its own
 * signals into these, and only these reach the state machine.
 */

export type EventSource = 'claude-code' | 'codex' | 'anthropic-api' | 'manual' | 'system' | 'external'

export type LipSyncMode = 'audio' | 'text' | 'none'

interface BaseEvent {
  source: EventSource
  /** Distinguishes concurrent sessions (e.g. two Claude Code terminals). */
  sessionId?: string
  /** Epoch ms; filled in by the state machine when omitted. */
  at?: number
}

export type AvatarEvent = BaseEvent &
  (
    | { type: 'session.start'; label?: string }
    | { type: 'session.end' }
    | { type: 'prompt.submitted' }
    | { type: 'thinking.start'; label?: string }
    | { type: 'tool.start'; tool: string; detail?: string }
    | { type: 'tool.end'; tool: string; ok: boolean }
    | { type: 'permission.request'; tool?: string; message?: string }
    | { type: 'permission.resolved'; granted?: boolean }
    | { type: 'waiting.user'; message?: string }
    | { type: 'turn.complete' }
    | { type: 'error'; message: string }
    | { type: 'speech.start'; lipSync: LipSyncMode }
    | { type: 'speech.end' }
    | { type: 'user.activity' }
    | { type: 'poke' }
    | { type: 'reset' }
  )

export type AvatarEventType = AvatarEvent['type']

export const AVATAR_EVENT_TYPES: readonly AvatarEventType[] = [
  'session.start',
  'session.end',
  'prompt.submitted',
  'thinking.start',
  'tool.start',
  'tool.end',
  'permission.request',
  'permission.resolved',
  'waiting.user',
  'turn.complete',
  'error',
  'speech.start',
  'speech.end',
  'user.activity',
  'poke',
  'reset'
]

/** Runtime validation for events arriving from outside the process (bridge server, IPC). */
export function parseAvatarEvent(input: unknown): AvatarEvent | null {
  if (!input || typeof input !== 'object') return null
  const o = input as Record<string, unknown>
  if (typeof o.type !== 'string' || !(AVATAR_EVENT_TYPES as readonly string[]).includes(o.type)) return null
  const str = (v: unknown, max = 200): string | undefined =>
    typeof v === 'string' ? v.slice(0, max) : undefined
  const source: EventSource = (['claude-code', 'codex', 'anthropic-api', 'manual', 'system', 'external'] as const).includes(
    o.source as EventSource
  )
    ? (o.source as EventSource)
    : 'external'
  const base = { source, sessionId: str(o.sessionId, 128) }
  switch (o.type) {
    case 'tool.start':
      return { ...base, type: 'tool.start', tool: str(o.tool, 80) ?? 'tool', detail: str(o.detail, 120) }
    case 'tool.end':
      return { ...base, type: 'tool.end', tool: str(o.tool, 80) ?? 'tool', ok: o.ok !== false }
    case 'permission.request':
      return { ...base, type: 'permission.request', tool: str(o.tool, 80), message: str(o.message) }
    case 'permission.resolved':
      return { ...base, type: 'permission.resolved', granted: typeof o.granted === 'boolean' ? o.granted : undefined }
    case 'waiting.user':
      return { ...base, type: 'waiting.user', message: str(o.message) }
    case 'error':
      return { ...base, type: 'error', message: str(o.message) ?? 'Unknown error' }
    case 'speech.start':
      return {
        ...base,
        type: 'speech.start',
        lipSync: o.lipSync === 'audio' || o.lipSync === 'text' ? o.lipSync : 'none'
      }
    case 'session.start':
      return { ...base, type: 'session.start', label: str(o.label, 80) }
    case 'thinking.start':
      return { ...base, type: 'thinking.start', label: str(o.label, 80) }
    default:
      return { ...base, type: o.type as Exclude<AvatarEventType, 'tool.start' | 'tool.end' | 'permission.request' | 'permission.resolved' | 'waiting.user' | 'error' | 'speech.start' | 'session.start' | 'thinking.start'> } as AvatarEvent
  }
}
