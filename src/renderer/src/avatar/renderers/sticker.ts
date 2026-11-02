import type { AnimatorOutput } from '@shared/animator'
import type { AvatarState } from '@shared/stateMachine'
import type { AvatarRenderer, RendererInfo } from './types'

/**
 * A character drawn as her standing sticker instead of a Live2D rig (Codex-chan, until
 * she has one). The picture itself never changes; the animator's head and body angles,
 * breathing and dance bob move it as a whole: it tilts, sways, breathes and hops on
 * success. Clicks hit only her drawn pixels.
 */
export class StickerRenderer implements AvatarRenderer {
  readonly info: RendererInfo
  private readonly root: HTMLDivElement
  private readonly img: HTMLImageElement
  private alpha: { data: Uint8ClampedArray; w: number; h: number } | null = null
  private hop = 0

  private constructor(
    private readonly stage: HTMLElement,
    img: HTMLImageElement,
    name: string
  ) {
    this.info = { kind: 'sticker', name, supportedParams: ['angleZ', 'bodyAngleX', 'bodyAngleZ', 'breath'], expressions: [], motionGroups: {} }
    this.root = document.createElement('div')
    this.root.className = 'sticker-root'
    this.img = img
    img.className = 'sticker-body'
    img.draggable = false
    img.alt = ''
    this.root.appendChild(img)
    stage.appendChild(this.root)
    // Alpha mask for the pixel hit test.
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round(img.naturalWidth / 4))
    c.height = Math.max(1, Math.round(img.naturalHeight / 4))
    const ctx = c.getContext('2d', { willReadFrequently: true })
    try {
      if (ctx) {
        ctx.drawImage(img, 0, 0, c.width, c.height)
        this.alpha = { data: ctx.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height }
      }
    } catch (e) {
      console.warn('[sticker] no pixel hit test, using her outline box:', e)
    }
  }

  static async create(stage: HTMLElement, url: string, name: string): Promise<StickerRenderer> {
    const img = new Image()
    // CORS mode so her pixels can be read for the hit test (the shojo: protocol allows it).
    img.crossOrigin = 'anonymous'
    img.src = url
    await img.decode()
    return new StickerRenderer(stage, img, name)
  }

  apply(frame: AnimatorOutput, dt: number): void {
    const p = frame.params
    this.hop = Math.max(0, this.hop - dt * 2.2)
    // A quick double hop on success, like a bounce of joy.
    const lift = Math.abs(Math.sin(this.hop * Math.PI * 2)) * 14 * this.hop
    const tilt = (p.angleZ ?? 0) * 0.35 + (p.bodyAngleZ ?? 0) * 0.6
    const shift = (p.bodyAngleX ?? 0) * 0.8 + (p.angleX ?? 0) * 0.15
    const breath = 1 + (p.breath ?? 0) * 0.012
    this.img.style.transform = `translate(${shift.toFixed(2)}px, ${(-lift).toFixed(2)}px) rotate(${tilt.toFixed(2)}deg) scale(${(2 - breath).toFixed(4)}, ${breath.toFixed(4)})`
  }

  onStateChange(state: AvatarState): void {
    if (state === 'success') this.hop = 1
  }

  hitTest(x: number, y: number): boolean {
    const r = this.img.getBoundingClientRect()
    if (x < r.left || y < r.top || x >= r.right || y >= r.bottom) return false
    if (!this.alpha) return true
    const ax = Math.floor(((x - r.left) / r.width) * this.alpha.w)
    const ay = Math.floor(((y - r.top) / r.height) * this.alpha.h)
    return this.alpha.data[(ay * this.alpha.w + ax) * 4 + 3] > 24
  }

  headAnchor(): { x: number; y: number } {
    const r = this.img.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height * 0.04 }
  }

  resize(): void {
    // Sized by CSS (.sticker-body).
  }

  destroy(): void {
    this.root.remove()
  }
}
