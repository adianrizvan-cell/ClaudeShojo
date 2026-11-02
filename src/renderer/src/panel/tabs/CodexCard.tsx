import { useCallback, useEffect, useState, type ReactElement } from 'react'
import type { CodexStatus } from '@shared/ipc'
import { Notice, StatusDot } from '../ui'

const api = window.shojo

function ago(t: number | null): string {
  if (!t) return 'nothing yet'
  const s = Math.round((Date.now() - t) / 1000)
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`
}

/** Codex's connection: hooks in ~/.codex/hooks.json, which Codex asks you to approve once. */
export function CodexCard(): ReactElement | null {
  const [status, setStatus] = useState<CodexStatus | null>(null)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(null)
  const [testing, setTesting] = useState(false)
  const refresh = useCallback(() => void api.invoke('codex:status').then(setStatus), [])
  useEffect(() => {
    refresh()
    const t = setInterval(refresh, 2000)
    return () => clearInterval(t)
  }, [refresh])
  if (!status) return null
  const connected = status.hooksInstalled

  return (
    <>
      <section className={`hero hero-codex ${connected ? 'is-on' : ''}`} data-agent="codex">
        <div>
          <h2>{connected ? 'Codex-chan is watching Codex' : 'Connect Codex'}</h2>
          <p>
            {connected
              ? status.eventsReceived
                ? `Last heard from Codex ${ago(status.lastEventAt)}.`
                : 'Hooks are in place. Start Codex and approve them when it asks (or in /hooks).'
              : status.codexFound
                ? 'Adds hooks to Codex so Codex-chan takes over while Codex works. They never block or change Codex.'
                : 'Codex isn’t set up on this computer yet. Install and run Codex once, then come back here.'}
          </p>
        </div>
        <div className="inline-row">
          {!connected && (
            <button
              className="btn btn-primary"
              onClick={async () => {
                const r = await api.invoke('codex:install')
                setStatus(r.status)
                setMsg(
                  r.error
                    ? { kind: 'error', text: r.error }
                    : { kind: 'ok', text: 'Connected. Start a new Codex session: Codex asks you to review new hooks once; approve Claude Shojo’s.' }
                )
              }}
            >
              Connect Codex
            </button>
          )}
          <button
            className="btn"
            disabled={testing}
            onClick={async () => {
              setTesting(true)
              const r = await api.invoke('codex:selfTest')
              setTesting(false)
              setMsg({ kind: r.ok ? 'ok' : 'error', text: r.message })
            }}
          >
            {testing ? 'Testing…' : 'Test it'}
          </button>
          {connected && (
            <button
              className="btn btn-ghost"
              onClick={async () => {
                const r = await api.invoke('codex:uninstall')
                setStatus(r.status)
                setMsg(r.error ? { kind: 'error', text: r.error } : { kind: 'ok', text: 'Codex hooks removed.' })
              }}
            >
              Disconnect
            </button>
          )}
        </div>
      </section>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <ul className="checks checks-compact">
        <li>
          <StatusDot ok={status.hooksInstalled} warn={!status.hooksInstalled} />
          Hooks {status.hooksInstalled ? 'installed' : 'not installed'} <code className="muted">{status.hooksPath}</code>
        </li>
        <li>
          <StatusDot ok={status.eventsReceived > 0} />
          {status.eventsReceived} {status.eventsReceived === 1 ? 'event' : 'events'} from Codex this session
        </li>
      </ul>
    </>
  )
}
