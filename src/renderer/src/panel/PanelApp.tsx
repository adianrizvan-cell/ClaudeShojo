import { useEffect, useState, type ReactElement } from 'react'
import type { AppInfo } from '@shared/ipc'
import { useSnapshot } from '../common/hooks'
import { AboutTab } from './tabs/AboutTab'
import { AppearanceTab } from './tabs/AppearanceTab'
import { ChatTab } from './tabs/ChatTab'
import { ClaudeCodeTab } from './tabs/ClaudeCodeTab'
import { GeneralTab } from './tabs/GeneralTab'
import { ModelTab } from './tabs/ModelTab'
import { StatusTab } from './tabs/StatusTab'

const api = window.shojo

const TABS = [
  { id: 'status', label: 'Status' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'model', label: 'Model' },
  { id: 'claude-code', label: 'Claude Code' },
  { id: 'chat', label: 'Chat' },
  { id: 'general', label: 'General' },
  { id: 'about', label: 'About' }
] as const
type TabId = (typeof TABS)[number]['id']

function initialTab(): TabId {
  const t = new URLSearchParams(location.search).get('tab')
  return (TABS.find((x) => x.id === t)?.id ?? 'status') as TabId
}

export function PanelApp(): ReactElement {
  const [tab, setTab] = useState<TabId>(initialTab)
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)
  const snap = useSnapshot()

  useEffect(() => {
    void api.invoke('app:info').then(setAppInfo)
    return api.on('panel:navigate', (t) => {
      if (TABS.some((x) => x.id === t)) setTab(t as TabId)
    })
  }, [])

  // Keyboard: Ctrl+1..7 switch tabs, Escape closes the window.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && /^[1-7]$/.test(e.key)) {
        setTab(TABS[Number(e.key) - 1].id)
        e.preventDefault()
      }
      if (e.key === 'Escape' && !(e.target as HTMLElement).closest('input, textarea, select')) window.close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="panel">
      <aside className="sidebar">
        <div className="brand">
          <svg viewBox="-10 -10 20 20" width="28" height="28" aria-hidden="true">
            {Array.from({ length: 8 }, (_, i) => (
              <path key={i} transform={`rotate(${i * 45})`} d="M0 -9.5 L1.6 -2 L0 0 L-1.6 -2 Z" fill="#e8734a" />
            ))}
            <circle r="2.4" fill="#ffd6a8" />
          </svg>
          <div>
            <strong>Claude Shojo</strong>
            <small className={`state-pill state-${snap?.state ?? 'idle'}`}>{snap ? (snap.sleepy ? 'sleepy' : snap.state) : '…'}</small>
          </div>
        </div>
        <nav>
          {TABS.map((t, i) => (
            <button key={t.id} className={tab === t.id ? 'is-active' : ''} onClick={() => setTab(t.id)} title={`Ctrl+${i + 1}`}>
              {t.label}
            </button>
          ))}
        </nav>
      </aside>
      <main className="content" data-tab={tab}>
        <h1>{TABS.find((t) => t.id === tab)?.label}</h1>
        {tab === 'status' && <StatusTab />}
        {tab === 'appearance' && <AppearanceTab appInfo={appInfo} />}
        {tab === 'model' && <ModelTab />}
        {tab === 'claude-code' && <ClaudeCodeTab />}
        {tab === 'chat' && <ChatTab />}
        {tab === 'general' && <GeneralTab appInfo={appInfo} />}
        {tab === 'about' && <AboutTab appInfo={appInfo} />}
      </main>
    </div>
  )
}
