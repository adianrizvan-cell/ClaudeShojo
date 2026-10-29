import type { ReactElement } from 'react'
import type { AppInfo } from '@shared/ipc'
import { SKINS } from '@shared/skins'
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
        <Row label="Always on top" hint="Also keeps her on every desktop and over full-screen apps.">
          <Toggle checked={a.alwaysOnTop} onChange={(alwaysOnTop) => void update({ avatar: { alwaysOnTop } })} label="Always on top" />
        </Row>
        <Row label="Skin" hint="Accessories on her Live2D model. They follow her head and body as she moves; the propeller spins faster while Claude works.">
          <Select value={a.skin} onChange={(skin) => void update({ avatar: { skin } })} options={SKINS.map((k) => ({ value: k.id, label: k.name }))} />
        </Row>
        <Row label="Snap to corners" hint="Drop her near a corner of the screen and she slides into it.">
          <Toggle checked={a.snapToCorners} onChange={(snapToCorners) => void update({ avatar: { snapToCorners } })} label="Snap to corners" />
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
        <Row label="Thought bubble" hint="While Claude Code thinks or works, she thinks about it: an emote for thinking, reading, editing, running commands, searching, the web, waiting for you, done and errors.">
          <Toggle checked={a.showThoughtBubble} onChange={(showThoughtBubble) => void update({ avatar: { showThoughtBubble } })} label="Thought bubble" />
          <button className="btn btn-small" onClick={() => void api.invoke('emotes:openFolder')}>
            Open emotes folder
          </button>
        </Row>
        <Row
          label="Dance to music"
          hint="She bobs her head and sways to music playing on your computer. The sound is analysed on your computer and never recorded or sent anywhere. macOS asks once for Screen & System Audio Recording permission (the app only uses the audio)."
        >
          <Toggle checked={a.danceToMusic} onChange={(danceToMusic) => void update({ avatar: { danceToMusic } })} label="Dance to music" />
        </Row>
      </Section>
      <Notice>Tip: drag her to move her, right-click for a quick menu, click the bubble above her head (or double-click her) to talk.</Notice>
    </>
  )
}
