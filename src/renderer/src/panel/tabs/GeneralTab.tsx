import type { ReactElement } from 'react'
import type { AppInfo } from '@shared/ipc'
import { DEFAULT_SHORTCUTS, SHORTCUT_ACTIONS, type ShortcutAction } from '@shared/settings'
import { useSettings } from '../../common/hooks'
import { Row, Section, Toggle } from '../ui'

const api = window.shojo

const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  toggleAvatar: 'Show / hide avatar',
  toggleClickThrough: 'Toggle click-through',
  openPanel: 'Open settings',
  openChat: 'Open chat'
}

export function GeneralTab({ appInfo }: { appInfo: AppInfo | null }): ReactElement {
  const [settings, update] = useSettings()
  if (!settings) return <p>Loading…</p>
  return (
    <>
      <Section title="Startup & tray">
        <Row label="Launch at startup" hint={appInfo && !appInfo.loginItemSupported ? 'Not supported on this platform by Electron — add Claude Shojo to your desktop’s autostart instead.' : undefined}>
          <Toggle
            checked={settings.behavior.launchAtStartup}
            disabled={!appInfo?.loginItemSupported}
            onChange={(launchAtStartup) => void update({ behavior: { launchAtStartup } })}
            label="Launch at startup"
          />
        </Row>
        <Row label="Tray icon" hint="If disabled, use the global shortcuts or relaunch the app to get back to settings.">
          <Toggle checked={settings.behavior.showTrayIcon} onChange={(showTrayIcon) => void update({ behavior: { showTrayIcon } })} label="Tray icon" />
        </Row>
      </Section>

      <Section title="Global shortcuts">
        <p className="muted">
          Electron accelerator syntax, e.g. <code>CommandOrControl+Alt+Shift+H</code>. Leave empty to disable.
        </p>
        {SHORTCUT_ACTIONS.map((a) => (
          <Row key={a} label={SHORTCUT_LABELS[a]}>
            <input
              className="input"
              defaultValue={settings.shortcuts[a]}
              placeholder={DEFAULT_SHORTCUTS[a]}
              onBlur={(e) => void update({ shortcuts: { [a]: e.target.value.trim() } })}
            />
          </Row>
        ))}
      </Section>

      <Section title="Data">
        <div className="inline-row">
          <button className="btn" onClick={() => void api.invoke('app:openUserData')}>
            Open data folder
          </button>
          <button
            className="btn btn-ghost"
            onClick={() => {
              if (confirm('Reset all settings to defaults? Imported models and your API key are kept.')) void api.invoke('settings:reset')
            }}
          >
            Reset settings
          </button>
        </div>
        {appInfo && <p className="muted">{appInfo.userDataPath}</p>}
      </Section>
    </>
  )
}
