import type { ReactElement } from 'react'
import type { AvatarEvent } from '@shared/events'
import { useSnapshot, useSettings } from '../../common/hooks'
import { Notice, Section, StatusDot } from '../ui'

const api = window.shojo
const S = 'panel-tester'

/** Each button sends the same events a real integration would, through the real state machine. */
const SCENARIOS: Array<{ label: string; events: AvatarEvent[] }> = [
  { label: 'Idle', events: [{ type: 'reset', source: 'manual' }] },
  { label: 'Listening', events: [{ type: 'session.start', source: 'manual', sessionId: S }] },
  { label: 'Thinking', events: [{ type: 'prompt.submitted', source: 'manual', sessionId: S }] },
  { label: 'Working', events: [{ type: 'tool.start', source: 'manual', sessionId: S, tool: 'Bash', detail: 'npm test' }] },
  { label: 'Needs approval', events: [{ type: 'permission.request', source: 'manual', sessionId: S, tool: 'Bash' }] },
  { label: 'Speaking', events: [{ type: 'speech.start', source: 'manual', lipSync: 'none' }] },
  { label: 'Stop speaking', events: [{ type: 'speech.end', source: 'manual' }] },
  { label: 'Success', events: [{ type: 'turn.complete', source: 'manual', sessionId: S }] },
  { label: 'Error', events: [{ type: 'error', source: 'manual', sessionId: S, message: 'Example error from the tester' }] },
  { label: 'Poke', events: [{ type: 'poke', source: 'manual' }] }
]

export function StatusTab(): ReactElement {
  const snap = useSnapshot()
  const [settings, update] = useSettings()
  const run = async (events: AvatarEvent[]): Promise<void> => {
    for (const e of events) await api.invoke('state:dispatch', e)
  }
  return (
    <>
      <Section title="Right now">
        {snap ? (
          <div className="status-grid">
            <div className="status-card" data-testid="current-state">
              <small>State</small>
              <strong className={`state-pill state-${snap.state}`}>{snap.sleepy ? 'idle (sleepy)' : snap.state}</strong>
            </div>
            <div className="status-card">
              <small>Status text</small>
              <strong>{snap.label}</strong>
            </div>
            <div className="status-card">
              <small>Active sessions</small>
              <strong>{snap.activeSessions}</strong>
            </div>
            <div className="status-card">
              <small>Source</small>
              <strong>{snap.source ?? '—'}</strong>
            </div>
          </div>
        ) : (
          <p>Loading…</p>
        )}
        {settings && (
          <p className="inline-row">
            <StatusDot ok={settings.avatar.visible} /> Avatar is {settings.avatar.visible ? 'visible' : 'hidden'}
            <button className="btn btn-small" onClick={() => void update({ avatar: { visible: !settings.avatar.visible } })}>
              {settings.avatar.visible ? 'Hide' : 'Show'}
            </button>
          </p>
        )}
      </Section>

      <Section title="State tester">
        <p className="muted">
          Drive the avatar through every state without any AI integration configured. These go through the same state machine as Claude Code and chat events.
        </p>
        <div className="button-grid">
          {SCENARIOS.map((s) => (
            <button key={s.label} className="btn" onClick={() => void run(s.events)}>
              {s.label}
            </button>
          ))}
        </div>
        <Notice>Sleepy mode starts automatically after the idle time set in Appearance (set it to 0 to disable).</Notice>
      </Section>
    </>
  )
}
