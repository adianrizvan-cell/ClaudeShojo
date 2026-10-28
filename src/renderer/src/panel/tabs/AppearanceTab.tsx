import type { ReactElement } from 'react'
import type { AppInfo } from '@shared/ipc'
import { useSettings } from '../../common/hooks'
import { Notice, Row, Section, Select, Slider, Toggle } from '../ui'

const api = window.shojo

export function AppearanceTab({ appInfo }: { appInfo: AppInfo | null }): ReactElement {
  const [settings, update] = useSettings()
  if (!settings) return <p>Loading…</p>
  const a = settings.avatar
  return (
    <>
      <Section title="Window">
        <Row label="Show avatar">
          <Toggle checked={a.visible} onChange={(visible) => void update({ avatar: { visible } })} label="Show avatar" />
        </Row>
        <Row label="Size">
          <Slider value={a.scale} min={0.4} max={2.5} step={0.05} onChange={(scale) => void update({ avatar: { scale } })} format={(v) => `${Math.round(v * 100)}%`} />
        </Row>
        <Row label="Opacity" hint={appInfo && !appInfo.opacitySupported ? 'Applied in the page on this platform' : undefined}>
          <Slider value={a.opacity} min={0.2} max={1} step={0.05} onChange={(opacity) => void update({ avatar: { opacity } })} format={(v) => `${Math.round(v * 100)}%`} />
        </Row>
        <Row label="Always on top">
          <Toggle checked={a.alwaysOnTop} onChange={(alwaysOnTop) => void update({ avatar: { alwaysOnTop } })} label="Always on top" />
        </Row>
        <Row
          label="Mouse interaction"
          hint="Smart: clicks pass through everything except the avatar itself. Click-through: the avatar never takes clicks (toggle with Ctrl+Alt+Shift+L)."
        >
          <Select
            value={a.interaction}
            onChange={(interaction) => void update({ avatar: { interaction } })}
            options={[
              { value: 'smart', label: 'Smart' },
              { value: 'clickThrough', label: 'Click-through (locked)' },
              { value: 'solid', label: 'Solid window' }
            ]}
          />
        </Row>
        <Row label="Position">
          <button className="btn" onClick={() => void api.invoke('avatar:resetPosition')}>
            Reset to bottom-right
          </button>
        </Row>
      </Section>

      <Section title="Behaviour">
        <Row label="Eye tracking" hint="Eyes and head follow your mouse cursor.">
          <Toggle checked={a.eyeTracking} onChange={(eyeTracking) => void update({ avatar: { eyeTracking } })} label="Eye tracking" />
        </Row>
        <Row label="Motion amount" hint="How much she sways while idle.">
          <Slider value={a.motionIntensity} min={0} max={1.5} step={0.05} onChange={(motionIntensity) => void update({ avatar: { motionIntensity } })} format={(v) => `${Math.round(v * 100)}%`} />
        </Row>
        <Row label="Sleepy after" hint="Minutes of inactivity. 0 disables.">
          <Slider value={a.sleepyAfterMinutes} min={0} max={120} step={1} onChange={(sleepyAfterMinutes) => void update({ avatar: { sleepyAfterMinutes } })} format={(v) => (v === 0 ? 'never' : `${v} min`)} />
        </Row>
        <Row label="Speech bubble">
          <Toggle checked={a.showSpeechBubble} onChange={(showSpeechBubble) => void update({ avatar: { showSpeechBubble } })} label="Speech bubble" />
        </Row>
        <Row label="Show tool details" hint="Show command descriptions / file names from Claude Code in the bubble.">
          <Toggle checked={a.showToolDetails} onChange={(showToolDetails) => void update({ avatar: { showToolDetails } })} label="Tool details" />
        </Row>
      </Section>
      <Notice>Tip: drag the avatar to move it, right-click for a quick menu, double-click to open chat.</Notice>
    </>
  )
}
