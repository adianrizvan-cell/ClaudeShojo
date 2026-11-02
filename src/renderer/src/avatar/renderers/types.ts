import type { AnimatorOutput } from '@shared/animator'
import type { ModelConfig } from '@shared/settings'
import type { AvatarState } from '@shared/stateMachine'
import type { Skin } from '@shared/skins'

export interface RendererInfo {
  kind: 'live2d' | 'placeholder' | 'sticker'
  /** Display name of the loaded model. */
  name: string
  /** Logical parameters this model actually exposes (others are ignored). */
  supportedParams: string[]
  expressions: string[]
  motionGroups: Record<string, number>
}

export interface AvatarRenderer {
  readonly info: RendererInfo
  /** Called every animation frame with the animator's output. */
  apply(frame: AnimatorOutput, dt: number): void
  /** Called when the avatar state changes (for accent motions). */
  onStateChange?(state: AvatarState, flash: string | null): void
  /** True when (x, y) in CSS pixels lies on a visible part of the avatar. */
  hitTest(x: number, y: number): boolean
  /** Head position in CSS pixels, used to anchor the speech bubble and eye tracking. */
  headAnchor(): { x: number; y: number }
  resize(width: number, height: number): void
  updateConfig?(config: ModelConfig): void
  /** Accessories drawn with the model (Live2D only). */
  setSkin?(skin: Skin, baseUrl: string, anchors?: { hornLeft: string; hornRight: string; neck: string }): void
  /** Debug hook used by tests: current value of a Cubism parameter, if any. */
  readParam?(id: string): number | undefined
  destroy(): void
}
