import type { AnimatorOutput } from '@shared/animator'
import { autoMapExpressions, cubismIdFor, LOGICAL_PARAMS, type ExpressionName, type LogicalParam } from '@shared/live2dParams'
import { patchRenderOrders } from '@shared/renderOrders'
import { BITE_MOUTH_OFFSET, bitePose, CHARACTER_ANCHORS, centroid, headFrame, pickMesh, place, spinRate, type Accessory, type Skin, type SkinAnchors } from '@shared/skins'
import type { ModelConfig } from '@shared/settings'
import type { AvatarState } from '@shared/stateMachine'
import type { AvatarRenderer, RendererInfo } from './types'

/* Minimal structural types for the parts of pixi / pixi-live2d-display we use. */
interface CoreModel {
  getParameterCount(): number
  getParameterIndex(id: string): number
  getParameterValueByIndex(i: number): number
  setParameterValueByIndex(i: number, v: number, weight?: number): void
  _parameterIds: string[]
}
interface InternalModel {
  coreModel: CoreModel
  /** Drawable vertices in the model's pixel space. */
  getDrawableVertices(idOrIndex: string | number): Float32Array
  getDrawableIndex(id: string): number
  localTransform: { apply(p: { x: number; y: number }, out?: { x: number; y: number }): { x: number; y: number } }
  eyeBlink?: unknown
  breath?: unknown
  motionManager: {
    on(ev: string, fn: (...a: unknown[]) => void): void
    expressionManager?: { definitions: Array<{ Name?: string; name?: string }>; resetExpression(): void }
    definitions: Record<string, unknown[] | undefined>
    groups: { idle: string }
  }
  on(ev: string, fn: () => void): void
}
interface Live2DModelLike {
  internalModel: InternalModel
  width: number
  height: number
  x: number
  y: number
  scale: { set(x: number, y?: number): void }
  anchor: { set(x: number, y?: number): void }
  expression(id: string | number): Promise<boolean>
  motion(group: string, index?: number, priority?: number): Promise<boolean>
  destroy(opts?: unknown): void
  toGlobal(p: { x: number; y: number }): { x: number; y: number }
}

/* The few PIXI pieces the skin layer uses. */
interface SpriteLike {
  anchor: { set(x: number, y?: number): void }
  position: { set(x: number, y: number): void }
  scale: { set(x: number, y?: number): void }
  rotation: number
  visible: boolean
  alpha: number
  texture: { width: number; height: number; baseTexture: { valid: boolean } }
  destroy(): void
}
interface ContainerLike {
  addChild(c: unknown): void
  removeChildren(): unknown[]
  destroy(o?: unknown): void
}
interface PixiLike {
  Container: new () => ContainerLike
  Sprite: { from(url: string): SpriteLike }
}

declare global {
  interface Window {
    Live2DCubismCore?: unknown
    PIXI?: unknown
  }
}

function loadScript(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script')
    s.src = url
    s.onload = () => resolve()
    s.onerror = () => reject(new Error(`Could not load ${url}`))
    document.head.appendChild(s)
  })
}

let coreLoading: Promise<void> | null = null
async function ensureCore(coreUrl: string): Promise<void> {
  if (window.Live2DCubismCore) return
  coreLoading ??= loadScript(coreUrl).then(() => {
    if (!window.Live2DCubismCore) throw new Error('The Cubism Core script loaded but did not define Live2DCubismCore.')
  })
  try {
    await coreLoading
  } catch (e) {
    coreLoading = null
    throw e
  }
}

const HEAD_PARAMS = new Set<LogicalParam>(['angleX', 'angleY', 'angleZ', 'bodyAngleX', 'bodyAngleY', 'bodyAngleZ'])

/**
 * Renders a real Live2D Cubism 3/4/5 model (.model3.json + .moc3) via the
 * official Cubism Core (supplied by the user) and pixi-live2d-display, which
 * embeds the official Cubism Framework.
 *
 * Parameter flow per frame (inside the model's update):
 *   motions → [afterMotionUpdate: our procedural params] → expressions → physics → pose → draw
 * so expressions and physics (hair, twin tails, wings) layer on top of our values.
 */
export class Live2DRenderer implements AvatarRenderer {
  info: RendererInfo = { kind: 'live2d', name: '', supportedParams: [], expressions: [], motionGroups: {} }
  private app: { renderer: { gl: WebGLRenderingContext; resize(w: number, h: number): void }; stage: { addChild(c: unknown): void }; destroy(a?: boolean, b?: unknown): void } | null = null
  private model: Live2DModelLike | null = null
  private canvas: HTMLCanvasElement
  private paramIndex = new Map<LogicalParam, number>()
  private pending: AnimatorOutput | null = null
  private currentExpression: string | null = null
  private expressionMap: Partial<Record<ExpressionName, string | null>> = {}
  private motionPlaying = false
  private config: ModelConfig
  private readonly pixel = new Uint8Array(4)
  private pixi: PixiLike | null = null
  private skinLayer: ContainerLike | null = null
  private skinSprites: Array<{ acc: Accessory; sprite: SpriteLike; bitten: SpriteLike | null }> = []
  /** Make room for accessories held beside her (the lollipop): shift left and shrink a little. */
  private room = { shift: 0, scale: 1 }
  /** When (skin time) her last success bite started. */
  private biteStart: number | null = null
  private skinTime = 0
  private spinPhase = 0
  private state: AvatarState = 'idle'
  /** The meshes this model's accessory frames come from (resolved in setSkin). */
  private anchors: { hornLeft: string; hornRight: string; neck: string; mouth: string | null; bodyShift: [number, number] } | null = null

  private constructor(container: HTMLElement, config: ModelConfig) {
    this.config = config
    this.canvas = document.createElement('canvas')
    this.canvas.className = 'live2d-canvas'
    container.appendChild(this.canvas)
  }

  static async create(container: HTMLElement, opts: { coreUrl: string; modelUrl: string; name: string; config: ModelConfig }): Promise<Live2DRenderer> {
    const r = new Live2DRenderer(container, opts.config)
    try {
      await r.init(opts.coreUrl, opts.modelUrl, opts.name)
      return r
    } catch (e) {
      r.destroy()
      throw e
    }
  }

  private async init(coreUrl: string, modelUrl: string, name: string): Promise<void> {
    await ensureCore(coreUrl)
    const PIXI = await import('pixi.js')
    // Pixi 6 compiles shader sync code with new Function(); the app's CSP forbids eval,
    // so use Pixi's official no-eval polyfill instead of weakening the policy.
    const { install } = await import('@pixi/unsafe-eval')
    install(PIXI)
    window.PIXI = PIXI
    // Accept software-rendered WebGL (VMs, remote desktops, some laptops on battery):
    // a slower avatar is better than none.
    PIXI.settings.FAIL_IF_MAJOR_PERFORMANCE_CAVEAT = false
    const { Live2DModel } = await import('pixi-live2d-display/cubism4')
    Live2DModel.registerTicker(PIXI.Ticker)

    const parent = this.canvas.parentElement!
    this.app = new PIXI.Application({
      view: this.canvas,
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      resolution: window.devicePixelRatio || 1,
      width: parent.clientWidth,
      height: parent.clientHeight,
      // Needed to read back pixels for click-through hit testing.
      preserveDrawingBuffer: true
    }) as unknown as typeof this.app

    const model = (await Live2DModel.from(modelUrl, { autoInteract: false })) as unknown as Live2DModelLike
    this.model = model
    this.app!.stage.addChild(model)
    // Skin accessories draw above the model.
    this.pixi = PIXI as unknown as PixiLike
    this.skinLayer = new this.pixi.Container()
    this.app!.stage.addChild(this.skinLayer)

    const internal = model.internalModel
    // Newer Cubism Cores may not expose drawables.renderOrders, which the bundled framework
    // needs to draw anything.
    if (patchRenderOrders(internal.coreModel as unknown as Parameters<typeof patchRenderOrders>[0])) {
      console.info('[live2d] this Cubism Core has no drawables.renderOrders; using a compatible draw order')
    }
    // The app's animator owns blinking, breathing and gaze.
    internal.eyeBlink = undefined
    internal.breath = undefined
    // pixi-live2d-display loops the model's "Idle" motion group by default; the procedural
    // animator is the idle animation, so disable that (mapped accent motions still play).
    internal.motionManager.groups.idle = '__shojo_no_idle__'

    const core = internal.coreModel
    const ids = new Set(core._parameterIds)
    this.indexParams(ids)

    const expressions = (internal.motionManager.expressionManager?.definitions ?? []).map((d) => d.Name ?? d.name ?? '').filter(Boolean)
    const motionGroups: Record<string, number> = {}
    for (const [g, list] of Object.entries(internal.motionManager.definitions)) motionGroups[g] = list?.length ?? 0
    this.info = { kind: 'live2d', name, supportedParams: [...this.paramIndex.keys()], expressions, motionGroups }
    this.expressionMap = this.buildExpressionMap()

    internal.motionManager.on('motionStart', () => (this.motionPlaying = true))
    internal.motionManager.on('motionFinish', () => (this.motionPlaying = false))
    internal.on('afterMotionUpdate', () => this.writeParams())

    this.layout()
  }

  /** Auto-detected mapping, overridden by explicit choices ('' means "automatic"). */
  private buildExpressionMap(): Partial<Record<ExpressionName, string | null>> {
    const map: Partial<Record<ExpressionName, string | null>> = autoMapExpressions(this.info.expressions)
    for (const [k, v] of Object.entries(this.config.expressionMap) as Array<[ExpressionName, string | null]>) {
      if (v !== '') map[k] = v
    }
    return map
  }

  private indexParams(ids: Set<string>): void {
    this.paramIndex.clear()
    const core = this.model!.internalModel.coreModel
    for (const p of Object.keys(LOGICAL_PARAMS) as LogicalParam[]) {
      const id = cubismIdFor(p, this.config.parameterOverrides)
      if (ids.has(id)) this.paramIndex.set(p, core.getParameterIndex(id))
    }
  }

  private layout(): void {
    const model = this.model
    const parent = this.canvas.parentElement
    if (!model || !parent) return
    const w = parent.clientWidth
    const h = parent.clientHeight
    model.scale.set(1)
    const fit = Math.min(w / model.width, h / model.height) * this.config.scale * this.room.scale
    model.scale.set(fit)
    model.anchor.set(0.5, 1)
    model.x = w / 2 + (this.config.offsetX + this.room.shift) * w
    model.y = h + this.config.offsetY * h
  }

  updateConfig(config: ModelConfig): void {
    this.config = config
    if (!this.model) return
    this.indexParams(new Set(this.model.internalModel.coreModel._parameterIds))
    this.expressionMap = this.buildExpressionMap()
    this.currentExpression = null
    this.layout()
  }

  apply(frame: AnimatorOutput, dt = 1 / 60): void {
    this.updateSkin(dt)
    this.pending = frame
    if (!this.model) return
    // Unmapped app expressions fall back to the model's neutral expression, else its default face.
    const target = this.expressionMap[frame.expression] ?? this.expressionMap.neutral ?? null
    if (target !== this.currentExpression) {
      this.currentExpression = target
      if (target) void this.model.expression(target)
      else this.model.internalModel.motionManager.expressionManager?.resetExpression()
    }
  }

  /** Runs inside the model update, after motions and before expressions/physics. */
  private writeParams(): void {
    const frame = this.pending
    const core = this.model?.internalModel.coreModel
    if (!frame || !core) return
    for (const [p, idx] of this.paramIndex) {
      const v = frame.params[p]
      if (v === undefined) continue
      // Let accent motions show through on head/body while they play.
      const weight = this.motionPlaying && HEAD_PARAMS.has(p) ? 0.3 : 1
      core.setParameterValueByIndex(idx, v, weight)
    }
  }

  /** Show a skin's accessories (none for the default skin, or if the model lacks the anchor meshes). */
  setSkin(skin: Skin, baseUrl: string, anchors: SkinAnchors = CHARACTER_ANCHORS.claude): void {
    this.anchors = null
    this.destroySkinSprites()
    this.skinLayer?.removeChildren()
    const holdsSomething = skin.accessories.some((a) => a.anchor === 'body' && a.at[0] > 0.5)
    this.room = holdsSomething ? { shift: -0.05, scale: 0.92 } : { shift: 0, scale: 1 }
    this.layout()
    const internal = this.model?.internalModel
    if (!this.pixi || !this.skinLayer || !internal || !skin.accessories.length) return
    const ids = (internal.coreModel as unknown as { _model: { drawables: { ids: string[] } } })._model.drawables.ids
    const hornLeft = pickMesh(ids, anchors.hornLeft, anchors.match?.hornLeft)
    const hornRight = pickMesh(ids, anchors.hornRight, anchors.match?.hornRight)
    const neck = pickMesh(ids, anchors.neck)
    if (!hornLeft || !hornRight || !neck) {
      console.info(`[skin] ${skin.name} needs horn and neck meshes (${[...anchors.hornLeft, ...anchors.neck].join(', ')}), which this model doesn't have`)
      return
    }
    this.anchors = { hornLeft, hornRight, neck, mouth: pickMesh(ids, anchors.mouth), bodyShift: anchors.bodyShift ?? [0, 0] }
    const make = (acc: Accessory, file: string): SpriteLike => {
      const sprite = this.pixi!.Sprite.from(`${baseUrl}/${file}`)
      sprite.anchor.set(acc.pivot[0], acc.pivot[1])
      sprite.visible = false
      return sprite
    }
    for (const acc of skin.accessories) {
      // The bitten copy sits under the whole one, which fades out and back in over it.
      const bitten = acc.bite ? make(acc, acc.bite.file) : null
      if (bitten) this.skinLayer.addChild(bitten)
      const sprite = make(acc, acc.file)
      this.skinLayer.addChild(sprite)
      this.skinSprites.push({ acc, sprite, bitten })
    }
  }

  private destroySkinSprites(): void {
    for (const { sprite, bitten } of this.skinSprites) {
      sprite.destroy()
      bitten?.destroy()
    }
    this.skinSprites = []
  }

  /** Move the accessories with the model: horns give the head frame, the neck the body. */
  private updateSkin(dt: number): void {
    const internal = this.model?.internalModel
    const model = this.model
    const anchors = this.anchors
    if (!internal || !model || !anchors || !this.skinSprites.length) return
    this.skinTime += dt
    this.spinPhase = (this.spinPhase + dt * spinRate(this.state)) % 1
    const toScreen = (id: string): { x: number; y: number } => {
      const p = centroid(internal.getDrawableVertices(id))
      return model.toGlobal(internal.localTransform.apply(p, { x: 0, y: 0 }))
    }
    const head = headFrame(toScreen(anchors.hornLeft), toScreen(anchors.hornRight))
    const neck = toScreen(anchors.neck)
    const body = { x: neck.x + anchors.bodyShift[0] * head.unit, y: neck.y + anchors.bodyShift[1] * head.unit, unit: head.unit, angle: 0 }
    const bite = this.biteStart === null ? null : bitePose(this.skinTime - this.biteStart)
    if (!bite) this.biteStart = null
    const m = bite && anchors.mouth ? toScreen(anchors.mouth) : null
    const mouth = m && { x: m.x + BITE_MOUTH_OFFSET * head.unit * Math.cos(head.angle), y: m.y + BITE_MOUTH_OFFSET * head.unit * Math.sin(head.angle) }
    for (const { acc, sprite, bitten } of this.skinSprites) {
      if (!sprite.texture.baseTexture.valid || !sprite.texture.width) continue
      const p = place(acc, acc.anchor === 'head' ? head : body)
      const k = p.width / sprite.texture.width
      const sway = acc.sway ? ((acc.sway * Math.PI) / 180) * Math.sin(this.skinTime * 1.7) : 0
      let { x, y } = p
      let rotation = p.rotation + sway
      const biting = !!(bite && acc.bite && bitten)
      if (biting && bite!.reach > 0) {
        rotation -= 0.25 * bite!.reach
        if (mouth) {
          // Bring the bitten spot of the image to her mouth.
          const w = sprite.texture.width * k
          const h = sprite.texture.height * k
          const ox = (acc.bite!.at[0] - acc.pivot[0]) * w
          const oy = (acc.bite!.at[1] - acc.pivot[1]) * h
          const c = Math.cos(rotation)
          const s = Math.sin(rotation)
          x += (mouth.x - (p.x + ox * c - oy * s)) * bite!.reach
          y += (mouth.y - (p.y + ox * s + oy * c)) * bite!.reach
        }
      }
      // A spinning propeller seen from the front: its width follows the cosine of the turn.
      const sx = acc.spin ? k * Math.cos(this.spinPhase * 2 * Math.PI) : k
      for (const sp of bitten ? [sprite, bitten] : [sprite]) {
        sp.position.set(x, y)
        sp.rotation = rotation
        sp.scale.set(sx, k)
      }
      sprite.visible = true
      sprite.alpha = biting ? bite!.whole : 1
      if (bitten) bitten.visible = biting
    }
  }

  /** Debug (tests, demo recording): the current bite pose, or null when she isn't biting. */
  debugBite(): ReturnType<typeof bitePose> {
    return this.biteStart === null ? null : bitePose(this.skinTime - this.biteStart)
  }

  /** Debug (tests): every drawable's centre in window coordinates, computed like the skin frames. */
  debugMeshPoints(): Array<{ id: string; x: number; y: number }> {
    const internal = this.model?.internalModel
    const model = this.model
    if (!internal || !model) return []
    const rect = this.canvas.getBoundingClientRect()
    const ids = (internal.coreModel as unknown as { _model: { drawables: { ids: string[] } } })._model.drawables.ids
    return ids.map((id) => {
      const p = model.toGlobal(internal.localTransform.apply(centroid(internal.getDrawableVertices(id)), { x: 0, y: 0 }))
      return { id, x: rect.left + p.x, y: rect.top + p.y }
    })
  }

  onStateChange(state: AvatarState, flash: string | null): void {
    // A task went well: she takes a bite of her lollipop (if she's holding one).
    if (state === 'success' && this.state !== 'success' && this.skinSprites.some((s) => s.bitten)) this.biteStart = this.skinTime
    this.state = state
    if (!this.model) return
    const ref = this.config.motionMap[state]
    if (ref) {
      void this.model.motion(ref.group, ref.index, 2)
      return
    }
    if (flash === 'poked') {
      const tap = Object.keys(this.info.motionGroups).find((g) => /tap/i.test(g))
      if (tap) void this.model.motion(tap, undefined, 2)
    }
  }

  hitTest(x: number, y: number): boolean {
    const gl = this.app?.renderer.gl
    if (!gl) return false
    // (x, y) are window coordinates; the canvas sits inside the offset stage.
    const rect = this.canvas.getBoundingClientRect()
    const dpr = this.canvas.width / Math.max(1, rect.width)
    const px = Math.floor((x - rect.left) * dpr)
    const py = Math.floor(this.canvas.height - (y - rect.top) * dpr)
    if (px < 0 || py < 0 || px >= this.canvas.width || py >= this.canvas.height) return false
    gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.pixel)
    return this.pixel[3] > 24
  }

  headAnchor(): { x: number; y: number } {
    const m = this.model
    if (!m) return { x: window.innerWidth / 2, y: window.innerHeight * 0.15 }
    const rect = this.canvas.getBoundingClientRect()
    return { x: rect.left + m.x, y: rect.top + Math.max(40, m.y - m.height * 0.96) }
  }

  resize(width: number, height: number): void {
    this.app?.renderer.resize(width, height)
    this.layout()
  }

  readParam(id: string): number | undefined {
    const core = this.model?.internalModel.coreModel
    if (!core || !core._parameterIds.includes(id)) return undefined
    return core.getParameterValueByIndex(core.getParameterIndex(id))
  }

  destroy(): void {
    this.destroySkinSprites()
    try {
      this.model?.destroy({ children: true })
      this.app?.destroy(false, { children: true })
    } catch {
      // ignore teardown errors
    }
    this.model = null
    this.app = null
    this.canvas.remove()
  }
}
