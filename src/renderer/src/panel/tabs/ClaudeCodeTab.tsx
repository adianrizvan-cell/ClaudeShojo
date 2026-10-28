import { useCallback, useEffect, useState, type ReactElement } from 'react'
import type { ClaudeCodeStatus } from '@shared/ipc'
import { CLAUDE_CODE_HOOK_EVENTS, hookEntryFor } from '@shared/claudeCode'
import { useSettings, useTick } from '../../common/hooks'
import { Notice, Row, Section, StatusDot, Toggle } from '../ui'

const api = window.shojo

function ago(t: number | null): string {
  if (!t) return 'never'
  const s = Math.round((Date.now() - t) / 1000)
  return s < 60 ? `${s}s ago` : `${Math.round(s / 60)} min ago`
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

  if (!settings || !status) return <p>Loading…</p>
  const cc = settings.integrations.claudeCode

  const manualSnippet = JSON.stringify(
    {
      hooks: Object.fromEntries(
        CLAUDE_CODE_HOOK_EVENTS.map((e) => [e, [hookEntryFor(e, status.hookCommand)]])
      )
    },
    null,
    2
  )

  return (
    <>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <Section title="Connection">
        <Row label="Enable Claude Code integration" hint="Runs a local endpoint on 127.0.0.1 that only accepts events from the hook script.">
          <Toggle checked={cc.enabled} onChange={(enabled) => void update({ integrations: { claudeCode: { enabled } } })} label="Enable" />
        </Row>
        <div className="status-grid">
          <div className="status-card">
            <small>Local bridge</small>
            <strong className="inline-row">
              <StatusDot ok={status.bridgeRunning} /> {status.bridgeRunning ? `listening on ${status.port}` : 'stopped'}
            </strong>
            {status.bridgeError && <small className="warn-text">{status.bridgeError}</small>}
          </div>
          <div className="status-card">
            <small>Hooks in ~/.claude/settings.json</small>
            <strong className="inline-row">
              <StatusDot ok={status.userHooksInstalled} warn={!status.userHooksInstalled} /> {status.userHooksInstalled ? `${status.installedEvents.length} events` : 'not installed'}
            </strong>
          </div>
          <div className="status-card">
            <small>Events received</small>
            <strong>{status.eventsReceived}</strong>
            <small>last: {ago(status.lastEventAt)}</small>
          </div>
        </div>
        <Row label="Port" hint="Change only if 47615 is taken. The hook script finds the port automatically.">
          <input
            className="input input-narrow"
            type="number"
            min={1024}
            max={65535}
            defaultValue={cc.port}
            onBlur={(e) => void update({ integrations: { claudeCode: { port: Number(e.target.value) } } })}
          />
        </Row>
      </Section>

      <Section title="Hooks">
        <p className="muted">
          Installs <b>asynchronous</b> command hooks (Stop/StopFailure run synchronously but print nothing and exit 0 within 1.5 s), so Claude Code is never blocked or changed —
          they only report what Claude is doing. A timestamped backup of your settings file is made first and only Claude Shojo’s own entries are ever modified.
        </p>
        <div className="inline-row">
          <button
            className="btn btn-primary"
            onClick={async () => {
              const r = await api.invoke('claudeCode:install')
              setStatus(r.status)
              setMsg(r.error ? { kind: 'error', text: r.error } : { kind: 'ok', text: `Hooks installed.${r.backupPath ? ` Backup: ${r.backupPath}` : ''} Start a new Claude Code session to pick them up.` })
            }}
          >
            {status.userHooksInstalled ? 'Reinstall hooks' : 'Install hooks'}
          </button>
          {status.userHooksInstalled && (
            <button
              className="btn"
              onClick={async () => {
                const r = await api.invoke('claudeCode:uninstall')
                setStatus(r.status)
                setMsg(r.error ? { kind: 'error', text: r.error } : { kind: 'ok', text: 'Hooks removed.' })
              }}
            >
              Uninstall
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
            {testing ? 'Testing…' : 'Run self-test'}
          </button>
        </div>
        <Row label="Hook command" hint={status.runtime === 'node' ? 'Uses Node.js from your PATH.' : 'Node.js not found on PATH: uses this app’s Electron binary as Node.'}>
          <code className="code-line">{status.hookCommand}</code>
        </Row>
        <Row label="Settings file">
          <code className="code-line">{status.settingsPath}</code>
        </Row>
        <details>
          <summary>Manual setup / project-level hooks</summary>
          <p className="muted">
            Paste into <code>~/.claude/settings.json</code> or a project’s <code>.claude/settings.json</code> (merge with any existing <code>hooks</code>). The hook script must exist at the path above —
            “Install hooks” copies it there.
          </p>
          <pre className="code-block">{manualSnippet}</pre>
          <button className="btn btn-small" onClick={() => void navigator.clipboard.writeText(manualSnippet)}>
            Copy
          </button>
        </details>
      </Section>

      <Section title="What the avatar shows">
        <ul className="mapping-list">
          <li><b>UserPromptSubmit</b> → thinking</li>
          <li><b>PreToolUse</b> → working (tool name + short detail)</li>
          <li><b>PermissionRequest</b> / permission notification → waiting for approval</li>
          <li><b>PostToolUseFailure</b> → a brief “oops” face</li>
          <li><b>Stop</b> → success, then waiting for you</li>
          <li><b>StopFailure</b> → error</li>
          <li><b>SessionStart / SessionEnd</b> → session tracking (several terminals are combined; approvals take priority)</li>
        </ul>
        <Notice>Claude Shojo only sees what Claude Code’s documented hooks report. It has no access to the Claude desktop app’s internal state.</Notice>
      </Section>
    </>
  )
}
