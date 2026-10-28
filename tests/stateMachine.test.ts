import { describe, expect, it } from 'vitest'
import { AvatarStateMachine } from '@shared/stateMachine'
import type { AvatarEvent } from '@shared/events'

/** Distributive Omit so each event variant keeps its own fields. */
type EventInput = AvatarEvent extends infer E ? (E extends AvatarEvent ? Omit<E, 'source'> & { source?: AvatarEvent['source'] } : never) : never

function setup(opts: ConstructorParameters<typeof AvatarStateMachine>[0] = {}) {
  let now = 1_000_000
  const m = new AvatarStateMachine({ now: () => now, ...opts })
  const d = (e: EventInput) => m.dispatch({ source: 'claude-code', ...e } as AvatarEvent)
  const advance = (ms: number) => {
    now += ms
    return m.tick()
  }
  return { m, d, advance }
}

describe('AvatarStateMachine', () => {
  it('starts idle', () => {
    const { m } = setup()
    expect(m.snapshot().state).toBe('idle')
  })

  it('follows a full Claude Code turn: thinking → working → thinking → success → listening → idle', () => {
    const { d, advance } = setup({ successHoldMs: 2000, listeningHoldMs: 10_000 })
    expect(d({ type: 'session.start', sessionId: 'a' }).state).toBe('listening')
    expect(d({ type: 'prompt.submitted', sessionId: 'a' }).state).toBe('thinking')
    const working = d({ type: 'tool.start', sessionId: 'a', tool: 'Bash', detail: 'npm test' })
    expect(working.state).toBe('working')
    expect(working.label).toBe('Working: Bash · npm test')
    expect(d({ type: 'tool.end', sessionId: 'a', tool: 'Bash', ok: true }).state).toBe('thinking')
    expect(d({ type: 'turn.complete', sessionId: 'a' }).state).toBe('success')
    expect(advance(2100).state).toBe('listening')
    expect(advance(10_000).state).toBe('idle')
  })

  it('shows waiting-for-approval and resumes working when resolved', () => {
    const { d } = setup()
    d({ type: 'tool.start', sessionId: 'a', tool: 'Bash' })
    const s = d({ type: 'permission.request', sessionId: 'a', tool: 'Bash' })
    expect(s.state).toBe('waitingApproval')
    expect(s.label).toContain('Bash')
    expect(d({ type: 'permission.resolved', sessionId: 'a' }).state).toBe('working')
  })

  it('approval in one session outranks work in another', () => {
    const { d } = setup()
    d({ type: 'tool.start', sessionId: 'a', tool: 'Edit' })
    d({ type: 'permission.request', sessionId: 'b', tool: 'Bash' })
    d({ type: 'tool.start', sessionId: 'a', tool: 'Read' })
    const s = d({ type: 'tool.start', sessionId: 'a', tool: 'Grep' })
    expect(s.state).toBe('waitingApproval')
    expect(s.activeSessions).toBe(2)
    expect(d({ type: 'session.end', sessionId: 'b' }).state).toBe('working')
  })

  it('error is transient and expires', () => {
    const { d, advance } = setup({ errorHoldMs: 3000 })
    d({ type: 'session.start', sessionId: 'a' })
    const s = d({ type: 'error', sessionId: 'a', message: 'Boom' })
    expect(s.state).toBe('error')
    expect(s.label).toBe('Boom')
    expect(advance(3100).state).toBe('listening')
  })

  it('a new prompt clears a lingering error', () => {
    const { d } = setup()
    d({ type: 'error', sessionId: 'a', message: 'x' })
    expect(d({ type: 'prompt.submitted', sessionId: 'a' }).state).toBe('thinking')
  })

  it('failed tools flash "oops" without leaving the turn', () => {
    const { d, advance } = setup({ flashMs: 1000 })
    d({ type: 'tool.start', sessionId: 'a', tool: 'Read' })
    const s = d({ type: 'tool.end', sessionId: 'a', tool: 'Read', ok: false })
    expect(s.state).toBe('thinking')
    expect(s.flash).toBe('oops')
    expect(advance(1100).flash).toBeNull()
  })

  it('speaking overrides working but not approval', () => {
    const { d } = setup()
    d({ type: 'tool.start', sessionId: 'a', tool: 'Bash' })
    expect(d({ type: 'speech.start', source: 'anthropic-api', lipSync: 'text' }).state).toBe('speaking')
    expect(d({ type: 'permission.request', sessionId: 'a' }).state).toBe('waitingApproval')
    d({ type: 'permission.resolved', sessionId: 'a' })
    expect(d({ type: 'speech.end', source: 'anthropic-api' }).state).toBe('working')
  })

  it('becomes sleepy after long inactivity and wakes on activity', () => {
    const { d, advance, m } = setup({ sleepyAfterMs: 60_000 })
    expect(advance(59_000).sleepy).toBe(false)
    const s = advance(2_000)
    expect(s.sleepy).toBe(true)
    expect(s.state).toBe('idle')
    d({ type: 'user.activity', source: 'manual' })
    expect(m.snapshot().sleepy).toBe(false)
  })

  it('sleepy can be disabled', () => {
    const { advance, m } = setup({ sleepyAfterMs: 1000 })
    m.configure({ sleepyAfterMs: 0 })
    expect(advance(10_000_000).sleepy).toBe(false)
  })

  it('drops stale sessions', () => {
    const { d, advance } = setup({ sessionStaleMs: 5000 })
    d({ type: 'tool.start', sessionId: 'a', tool: 'Bash' })
    const s = advance(6000)
    expect(s.state).toBe('idle')
    expect(s.activeSessions).toBe(0)
  })

  it('notifies subscribers only on change and increments revision', () => {
    const { m, d, advance } = setup()
    const seen: string[] = []
    m.subscribe((s) => seen.push(s.state))
    d({ type: 'prompt.submitted', sessionId: 'a' })
    d({ type: 'prompt.submitted', sessionId: 'a' })
    advance(10)
    expect(seen).toEqual(['thinking'])
    const rev = m.snapshot().revision
    d({ type: 'tool.start', sessionId: 'a', tool: 'Bash' })
    expect(m.snapshot().revision).toBe(rev + 1)
  })

  it('reset clears everything', () => {
    const { d } = setup()
    d({ type: 'tool.start', sessionId: 'a', tool: 'Bash' })
    d({ type: 'speech.start', lipSync: 'text' })
    const s = d({ type: 'reset', source: 'manual' })
    expect(s.state).toBe('idle')
    expect(s.activeSessions).toBe(0)
  })
})
