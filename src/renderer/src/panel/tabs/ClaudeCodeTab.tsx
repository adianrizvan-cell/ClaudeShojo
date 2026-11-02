import { useCallback, useEffect, useState, type ReactElement } from 'react'
import type { ClaudeCodeStatus } from '@shared/ipc'
import { CLAUDE_CODE_HOOK_EVENTS, hookEntryFor } from '@shared/claudeCode'
import { useSettings, useTick } from '../../common/hooks'
import { Notice, Row, Section, StatusDot, Toggle } from '../ui'
import { CodexCard } from './CodexCard'

const api = window.shojo

function ago(t: number | null): string {
  if (!t) return 'nothing yet'
  const s = Math.round((Date.now() - t) / 1000)
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`
}

export function ClaudeCodeTab(): ReactElement {
  const [settings, update] = useSettings()
  const [status, setStatus] = useState<ClaudeCodeStatus | null>(null)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(null)
  const [testing, setTesting] = useState(false)
  useTick(2000)

  const refresh = useCallback(() => void api.invoke('claudeCode:status').then(setStatus), [])
  useEffect(() => {
    refresh()
    const t = setInterval(refresh, 2000)
    return () => clearInterval(t)
  }, [refresh])

  if (!settings || !status) return <p className="muted">Loading…</p>
  const cc = settings.integrations.claudeCode
  const connected = cc.enabled && status.bridgeRunning && status.userHooksInstalled

  const manualSnippet = JSON.stringify(
    { hooks: Object.fromEntries(CLAUDE_CODE_HOOK_EVENTS.map((e) => [e, [hookEntryFor(e, status.hookCommand)]])) },
    null,
    2
  )

  const install = async (): Promise<void> => {
    if (!cc.enabled) await update({ integrations: { claudeCode: { enabled: true } } })
    const r = await api.invoke('claudeCode:install')
    setStatus(r.status)
    setMsg(r.error ? { kind: 'error', text: r.error } : { kind: 'ok', text: 'Connected. Start a new Claude Code session and she’ll follow along.' })
  }

  return (
    <>
      <section className={`hero ${connected ? 'is-on' : ''}`}>
        <div>
          <h2>{connected ? 'Claude-chan is watching Claude Code' : 'Connect Claude Code'}</h2>
          <p>
            {connected
              ? `Last heard from Claude Code ${ago(status.lastEventAt)}.`
              : 'Adds small hooks to Claude Code so she can see when it thinks, uses tools, waits for you and finishes. They never block or change Claude Code.'}
          </p>
        </div>
        <div className="inline-row">
          {!connected && (
            <button className="btn btn-primary" onClick={() => void install()}>
              Connect
            </button>
          )}
          <button
            className="btn"
            disabled={testing}
            onClick={async () => {
              setTesting(true)
              const r = await api.invoke('claudeCode:selfTest')
              setTesting(false)
              setMsg({ kind: r.ok ? 'ok' : 'error', text: r.message })
            }}
          >
            {testing ? 'Testing…' : 'Test it'}
          </button>
        </div>
      </section>
      {status.translocated && (
        <Notice kind="warn">
          macOS is running Claude Shojo from a temporary copy, so Claude Code can lose track of her after a restart. Quit her, drag Claude Shojo into Applications, run{' '}
          <code>xattr -cr "/Applications/Claude Shojo.app"</code> in Terminal, and open her from Applications.
        </Notice>
      )}
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}

      <Section title="Claude Code status">
        <ul className="checks">
          <li>
            <StatusDot ok={status.userHooksInstalled} warn={!status.userHooksInstalled} />
            Hooks {status.userHooksInstalled ? 'installed' : 'not installed'}
          </li>
          <li>
            <StatusDot ok={status.bridgeRunning} warn={!status.bridgeRunning} />
            {status.bridgeRunning ? 'Listening' : 'Not listening'}
            {status.bridgeError && <small className="warn-text"> · {status.bridgeError}</small>}
          </li>
          <li>
            <StatusDot ok={status.eventsReceived > 0} />
            {status.eventsReceived} {status.eventsReceived === 1 ? 'event' : 'events'} this session
          </li>
        </ul>
      </Section>

      <CodexCard />

      <details className="advanced">
        <summary>Advanced</summary>
        <Row label="Listen for Claude Code and Codex" hint="A local endpoint on 127.0.0.1 that only the hook script talks to.">
          <Toggle checked={cc.enabled} onChange={(enabled) => void update({ integrations: { claudeCode: { enabled } } })} label="Listen for Claude Code and Codex" />
        </Row>
        <Row label="Port" hint="Change only if 47615 is taken.">
          <input
            className="input input-narrow"
            type="number"
            min={1024}
            max={65535}
            defaultValue={cc.port}
            aria-label="Port"
            onBlur={(e) => void update({ integrations: { claudeCode: { port: Number(e.target.value) } } })}
          />
        </Row>
        <Row label="Settings file">
          <code className="code-line">{status.settingsPath}</code>
        </Row>
        <Row label="Hook command">
          <code className="code-line">{status.hookCommand}</code>
        </Row>
        <p className="muted">
          For a single project, paste this into its <code>.claude/settings.json</code>:
        </p>
        <pre className="code-block">{manualSnippet}</pre>
        <div className="inline-row">
          <button className="btn btn-small" onClick={() => void navigator.clipboard.writeText(manualSnippet)}>
            Copy
          </button>
          {status.userHooksInstalled && (
            <button
              className="btn btn-small btn-ghost"
              onClick={async () => {
                const r = await api.invoke('claudeCode:uninstall')
                setStatus(r.status)
                setMsg(r.error ? { kind: 'error', text: r.error } : { kind: 'ok', text: 'Hooks removed.' })
              }}
            >
              Remove hooks
            </button>
          )}
        </div>
      </details>
    </>
  )
}
