import type { ReactElement } from 'react'
import type { AppInfo } from '@shared/ipc'
import { DEFAULT_SHORTCUTS, SHORTCUT_ACTIONS, type ShortcutAction } from '@shared/settings'
import { useSettings } from '../../common/hooks'
import { Section } from '../ui'

const api = window.shojo
const REPO = 'https://github.com/adianrizvan-cell/ClaudeShojo'

const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  toggleAvatar: 'Show or hide her',
  toggleClickThrough: 'Click-through on/off',
  openPanel: 'Open settings'
}

/** "CommandOrControl+Alt+Shift+H" → keys for this platform. */
function keys(accel: string, mac: boolean): string[] {
  return accel.split('+').map((k) => (k === 'CommandOrControl' ? (mac ? '⌘' : 'Ctrl') : k === 'Alt' && mac ? '⌥' : k === 'Shift' && mac ? '⇧' : k))
}

export function AboutTab({ appInfo }: { appInfo: AppInfo | null }): ReactElement {
  const [settings] = useSettings()
  const mac = appInfo?.platform === 'darwin'
  return (
    <>
      <Section title="Claude Shojo">
        <p>A desktop companion who shows what Claude Code is doing: she thinks, works, waits for you and celebrates when a task is done.</p>
        <p className="muted">
          Version {appInfo?.version ?? '…'} · Electron {appInfo?.electron ?? '…'}
        </p>
        <div className="inline-row">
          <button className="btn btn-primary" onClick={() => void api.invoke('app:openExternal', REPO)}>
            Open on GitHub
          </button>
          <button className="btn" onClick={() => void api.invoke('app:openExternal', `${REPO}/releases`)}>
            Check for updates
          </button>
        </div>
      </Section>

      <Section title="Shortcuts">
        <ul className="shortcuts">
          {SHORTCUT_ACTIONS.map((a) => (
            <li key={a}>
              <span>{SHORTCUT_LABELS[a]}</span>
              <span className="kbd-row">
                {keys(settings?.shortcuts[a] || DEFAULT_SHORTCUTS[a], mac).map((k) => (
                  <kbd key={k}>{k}</kbd>
                ))}
              </span>
            </li>
          ))}
          <li>
            <span>Move her</span>
            <span className="muted">Drag</span>
          </li>
          <li>
            <span>Quick menu</span>
            <span className="muted">Right-click her</span>
          </li>
        </ul>
      </Section>

      <Section title="Your data">
        <p className="muted">Settings and your emotes live on this computer only. Nothing is sent anywhere.</p>
        <div className="inline-row">
          <button className="btn" onClick={() => void api.invoke('app:openUserData')}>
            Open data folder
          </button>
          <button
            className="btn btn-ghost"
            onClick={() => {
              if (confirm('Reset all settings to their defaults?')) void api.invoke('settings:reset')
            }}
          >
            Reset settings
          </button>
        </div>
      </Section>

      <Section title="Credits & licenses">
        <ul className="credits">
          <li>
            <b>Live2D Cubism Core</b>, included under the Live2D Proprietary Software License; <b>Live2D Cubism Framework</b> via pixi-live2d-display (MIT).
          </li>
          <li>PixiJS, React, Electron and zod (MIT).</li>
          <li>Character art © the Claude Shojo author. Not for reuse without permission.</li>
        </ul>
        <p className="muted">“Claude” is a trademark of Anthropic. This is an unofficial fan project.</p>
      </Section>
    </>
  )
}
