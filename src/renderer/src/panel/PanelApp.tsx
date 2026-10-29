import { useEffect, useState, type ReactElement } from 'react'
import type { AppInfo } from '@shared/ipc'
import type { AvatarSnapshot } from '@shared/stateMachine'
import icon from '../assets/icon.png'
import { useSnapshot } from '../common/hooks'
import { AboutTab } from './tabs/AboutTab'
import { ClaudeCodeTab } from './tabs/ClaudeCodeTab'
import { HerTab } from './tabs/HerTab'

const api = window.shojo

const TABS = [
  { id: 'her', label: 'Her' },
  { id: 'claude-code', label: 'Claude Code' },
  { id: 'about', label: 'About' }
] as const
type TabId = (typeof TABS)[number]['id']

function initialTab(): TabId {
  const t = new URLSearchParams(location.search).get('tab')
  return (TABS.find((x) => x.id === t)?.id ?? 'her') as TabId
}

/** What she's up to, in a few words. */
function mood(s: AvatarSnapshot | null): string {
  if (!s) return '…'
  if (s.sleepy) return 'Napping'
  switch (s.state) {
    case 'thinking':
      return 'Thinking'
    case 'working':
      return 'Working'
    case 'waitingApproval':
      return 'Needs you'
    case 'success':
      return 'Done!'
    case 'error':
      return 'Something broke'
    case 'listening':
      return 'Listening'
    case 'speaking':
      return 'Talking'
    default:
      return 'Hanging out'
  }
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

  // Keyboard: Ctrl+1..3 switch tabs, Escape closes the window.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && /^[1-3]$/.test(e.key)) {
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
      <header className="masthead">
        <img className="masthead-icon" src={icon} alt="" draggable={false} />
        <div className="masthead-text">
          <h1>Claude Shojo</h1>
          <span className="mood" data-state={snap?.sleepy ? 'sleepy' : (snap?.state ?? 'idle')} title={snap?.label}>
            <span className="mood-dot" />
            {mood(snap)}
          </span>
        </div>
        <nav className="tabs" role="tablist">
          {TABS.map((t, i) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              className={tab === t.id ? 'is-active' : ''}
              data-tab={t.id}
              onClick={() => setTab(t.id)}
              title={`Ctrl+${i + 1}`}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </header>
      <main className="content" data-tab={tab}>
        {tab === 'her' && <HerTab appInfo={appInfo} />}
        {tab === 'claude-code' && <ClaudeCodeTab />}
        {tab === 'about' && <AboutTab appInfo={appInfo} />}
      </main>
    </div>
  )
}
