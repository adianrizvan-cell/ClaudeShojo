import { useEffect, useState, type ReactElement } from 'react'
import type { AppInfo } from '@shared/ipc'
import { SKINS } from '@shared/skins'
import type { CharacterChoice, CharacterInfo } from '@shared/characters'
import claudeIcon from '../../assets/icon.png'
import { useSettings } from '../../common/hooks'
import { Notice, Row, Section, Slider, Toggle } from '../ui'

const api = window.shojo

/** The characters she can be, with what's installed (Codex-chan is a pack you add). */
function useCharacters(): CharacterInfo[] {
  const [list, setList] = useState<CharacterInfo[]>([])
  useEffect(() => {
    void api.invoke('characters:list').then(setList)
    return api.on('characters:changed', setList)
  }, [])
  return list
}

export function HerTab({ appInfo }: { appInfo: AppInfo | null }): ReactElement {
  const [settings, update] = useSettings()
  const chars = useCharacters()
  const [packMsg, setPackMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  if (!settings) return <p className="muted">Loading…</p>
  const a = settings.avatar
  const codex = chars.find((c) => c.id === 'codex')
  const pic = (c: CharacterInfo | undefined): string | null => (c?.id === 'claude' ? claudeIcon : (c?.picture ?? null))
  const WHO: Array<{ id: CharacterChoice; name: string; hint: string; pics: string[]; disabled?: boolean }> = [
    { id: 'auto', name: 'Auto', hint: 'Matches the agent that’s working', pics: [claudeIcon, ...(codex?.installed && pic(codex) ? [pic(codex)!] : [])] },
    { id: 'claude', name: 'Claude-chan', hint: 'Always', pics: [claudeIcon] },
    ...(codex?.installed ? [{ id: 'codex' as const, name: codex.name, hint: 'Always', pics: pic(codex) ? [pic(codex)!] : [] }] : [])
  ]
  const addPack = async (): Promise<void> => {
    const r = await api.invoke('characters:install')
    if (r.ok) setPackMsg({ kind: 'ok', text: `${r.name} is here. She takes over while Codex works.` })
    else if (r.error) setPackMsg({ kind: 'error', text: r.error })
  }
  return (
    <>
      <Section title="Who she is">
        <div className="who" role="radiogroup" aria-label="Who she is">
          {WHO.map((w) => (
            <button
              key={w.id}
              role="radio"
              aria-checked={a.character === w.id}
              className={`skin who-card ${a.character === w.id ? 'is-active' : ''}`}
              data-character={w.id}
              onClick={() => void update({ avatar: { character: w.id } })}
            >
              <span className="who-pics" aria-hidden="true">
                {w.pics.map((p) => (
                  <img key={p} src={p} alt="" draggable={false} />
                ))}
              </span>
              <span>
                {w.name}
                <small>{w.hint}</small>
              </span>
            </button>
          ))}
          {codex && !codex.installed && (
            <button className="skin who-card who-add" data-character="add" onClick={() => void addPack()}>
              <span className="who-pics who-pics-empty" aria-hidden="true">+</span>
              <span>
                Add Codex-chan…
                <small>From her character pack (.shojopack)</small>
              </span>
            </button>
          )}
        </div>
        {packMsg && <Notice kind={packMsg.kind}>{packMsg.text}</Notice>}
        {codex?.installed && (
          <p className="muted pack-line">
            {codex.name} {codex.version} installed.{' '}
            <button className="btn btn-small btn-ghost" onClick={() => void addPack()}>
              Update
            </button>
            <button
              className="btn btn-small btn-ghost"
              onClick={() => {
                if (confirm(`Remove ${codex.name}? You can add her pack again later.`)) void api.invoke('characters:remove', 'codex')
              }}
            >
              Remove
            </button>
          </p>
        )}
      </Section>

      <Section title="Outfit" aside={<small className="muted">Claude-chan</small>}>
        <div className="skins" role="radiogroup" aria-label="Outfit">
          {SKINS.map((k) => (
            <button
              key={k.id}
              role="radio"
              aria-checked={a.skin === k.id}
              className={`skin ${a.skin === k.id ? 'is-active' : ''}`}
              data-skin={k.id}
              onClick={() => void update({ avatar: { skin: k.id } })}
            >
              <span className="skin-swatch" aria-hidden="true" />
              {k.name}
            </button>
          ))}
        </div>
      </Section>

      <Section title="On your screen">
        <Row label="Show her">
          <Toggle checked={a.visible} onChange={(visible) => void update({ avatar: { visible } })} label="Show her" />
        </Row>
        <Row label="Size">
          <Slider value={a.scale} min={0.4} max={2.5} step={0.05} onChange={(scale) => void update({ avatar: { scale } })} format={(v) => `${Math.round(v * 100)}%`} />
        </Row>
        <Row label="Stay on top" hint="Over other windows and full-screen apps.">
          <Toggle checked={a.alwaysOnTop} onChange={(alwaysOnTop) => void update({ avatar: { alwaysOnTop } })} label="Stay on top" />
        </Row>
        <Row label="Snap to corners" hint="Drop her near a corner and she slides into it.">
          <Toggle checked={a.snapToCorners} onChange={(snapToCorners) => void update({ avatar: { snapToCorners } })} label="Snap to corners" />
        </Row>
        <Row label="Click-through" hint="Clicks go to whatever is behind her. Ctrl+Alt+Shift+L turns it off.">
          <Toggle
            checked={a.interaction === 'clickThrough'}
            onChange={(on) => void update({ avatar: { interaction: on ? 'clickThrough' : 'smart' } })}
            label="Click-through"
          />
        </Row>
        <Row label="Lost her?">
          <button className="btn" onClick={() => void api.invoke('avatar:resetPosition')}>
            Move her to the corner
          </button>
        </Row>
      </Section>

      <Section title="Reactions">
        <Row label="Thought bubble" hint="Emotes for what Claude Code is doing.">
          <Toggle checked={a.showThoughtBubble} onChange={(showThoughtBubble) => void update({ avatar: { showThoughtBubble } })} label="Thought bubble" />
        </Row>
        <Row label="Your own emotes" hint="Drop images into a state's folder to use them.">
          <button className="btn" onClick={() => void api.invoke('emotes:openFolder')}>
            Open emotes folder
          </button>
        </Row>
        <Row label="Dance to music" hint="Listens to your computer's sound on-device; nothing is recorded.">
          <Toggle checked={a.danceToMusic} onChange={(danceToMusic) => void update({ avatar: { danceToMusic } })} label="Dance to music" />
        </Row>
        <Row label="Follow the cursor">
          <Toggle checked={a.eyeTracking} onChange={(eyeTracking) => void update({ avatar: { eyeTracking } })} label="Follow the cursor" />
        </Row>
        <Row label="Nap when idle">
          <Slider
            value={a.sleepyAfterMinutes}
            min={0}
            max={120}
            step={1}
            onChange={(sleepyAfterMinutes) => void update({ avatar: { sleepyAfterMinutes } })}
            format={(v) => (v === 0 ? 'never' : `after ${v} min`)}
          />
        </Row>
      </Section>

      <Section title="Startup">
        <Row label="Open at login" hint={appInfo && !appInfo.loginItemSupported ? 'Add Claude Shojo to your desktop’s autostart instead.' : undefined}>
          <Toggle
            checked={settings.behavior.launchAtStartup}
            disabled={!appInfo?.loginItemSupported}
            onChange={(launchAtStartup) => void update({ behavior: { launchAtStartup } })}
            label="Open at login"
          />
        </Row>
        <Row label="Menu bar icon">
          <Toggle checked={settings.behavior.showTrayIcon} onChange={(showTrayIcon) => void update({ behavior: { showTrayIcon } })} label="Menu bar icon" />
        </Row>
      </Section>
    </>
  )
}
