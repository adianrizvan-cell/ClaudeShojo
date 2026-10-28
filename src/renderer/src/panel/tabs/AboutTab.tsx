import type { ReactElement } from 'react'
import type { AppInfo } from '@shared/ipc'
import { Notice, Section } from '../ui'

export function AboutTab({ appInfo }: { appInfo: AppInfo | null }): ReactElement {
  return (
    <>
      <Section title="Claude Shojo">
        <p>
          A desktop VTuber companion that shows what Claude is doing. Version {appInfo?.version} · Electron {appInfo?.electron} · Chromium {appInfo?.chrome} · {appInfo?.platform}
        </p>
        <Notice kind="warn">
          <b>About the avatar art.</b> The character that ships with the app is a temporary SVG <b>placeholder</b> driven by the same parameters as a Live2D rig — it is not a Live2D
          model and has no mesh deformation. The production model must be drawn as a layered PSD and rigged in Live2D Cubism Editor following <code>docs/CHARACTER_DESIGN.md</code> and{' '}
          <code>docs/RIGGING_WORKFLOW.md</code>, then imported in the Model tab.
        </Notice>
      </Section>
      <Section title="Third-party software & licenses">
        <ul className="mapping-list">
          <li>
            <b>Live2D Cubism Core</b> — proprietary, not included. Supplied by you under the Live2D Proprietary Software License Agreement. Publishing an app that uses Cubism may
            also require a Cubism SDK Release License depending on your organisation’s revenue; see Live2D’s licensing pages.
          </li>
          <li>
            <b>pixi-live2d-display</b> (MIT), which embeds the <b>Live2D Cubism Framework</b> (Live2D Open Software License).
          </li>
          <li>
            <b>PixiJS</b>, <b>React</b>, <b>Electron</b> (MIT); <b>@anthropic-ai/sdk</b> (MIT); <b>zod</b> (MIT).
          </li>
          <li>Live2D models you import remain under their own licenses.</li>
        </ul>
        <p className="muted">“Claude” is a trademark of Anthropic. This is an unofficial fan project; the character is an original design inspired by Claude.</p>
      </Section>
    </>
  )
}
