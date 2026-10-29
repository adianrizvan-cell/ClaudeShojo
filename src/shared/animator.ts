import type { ExpressionName, LogicalParam, ParamFrame } from './live2dParams'
import type { AvatarFlash, AvatarState } from './stateMachine'
import type { MouthShape } from './textLipSync'

/** Deterministic PRNG (mulberry32) so animation is reproducible in tests. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Smooth, non-repeating 1D noise built from incommensurate sines with random phases.
 * Output roughly in [-1, 1]. Cheap and avoids the obvious looping of a single sine.
 */
export class SmoothNoise {
  private readonly parts: Array<{ f: number; p: number; a: number }>
  constructor(rand: () => number, baseHz: number) {
    const ratios = [1, 1.618, 2.718, 0.577]
    const amps = [0.5, 0.25, 0.15, 0.3]
    this.parts = ratios.map((r, i) => ({ f: baseHz * r * (0.85 + rand() * 0.3), p: rand() * Math.PI * 2, a: amps[i] }))
  }
  at(t: number): number {
    let v = 0
    for (const { f, p, a } of this.parts) v += a * Math.sin(2 * Math.PI * f * t + p)
    return v / 1.2
  }
}

/** Critically damped spring (Unity-style SmoothDamp). Frame-rate independent. */
export class Spring {
  value: number
  private velocity = 0
  constructor(initial = 0) {
    this.value = initial
  }
  step(target: number, smoothTime: number, dt: number): number {
    const st = Math.max(0.0001, smoothTime)
    const omega = 2 / st
    const x = omega * dt
    const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x)
    const change = this.value - target
    const temp = (this.velocity + omega * change) * dt
    this.velocity = (this.velocity - omega * temp) * exp
    this.value = target + (change + temp) * exp
    return this.value
  }
}

export interface AnimatorInput {
  state: AvatarState
  sleepy: boolean
  flash: AvatarFlash
  /** Seconds since the current state began. */
  stateAge: number
  /** Normalised look target (-1..1, +y = up), or null when eye tracking is off / unavailable. */
  gaze: { x: number; y: number } | null
  /** Live mouth shape from lip sync while speaking; null otherwise. */
  mouth: MouthShape | null
  /** 0..1.5 scales idle motion amplitude. */
  intensity: number
  /** Music playing on the computer: beat position (0 = on the beat) and confidence 0..1. */
  music?: { phase: number; strength: number } | null
}

/** How much she dances in each state (busy states keep their focus). */
const DANCE_BY_STATE: Record<AvatarState, number> = {
  idle: 1,
  listening: 1,
  speaking: 0.6,
  success: 1,
  thinking: 0.35,
  working: 0.35,
  waitingApproval: 0,
  error: 0
}

export interface AnimatorOutput {
  params: ParamFrame
  expression: ExpressionName
}

interface PoseTarget {
  angleX: number
  angleY: number
  angleZ: number
  body: number
  eyeOpen: number
  eyeSmile: number
  browY: number
  browForm: number
  browAngle: number
  mouthForm: number
  mouthOpen: number
  cheek: number
  gazeX: number | null
  gazeY: number | null
  wingEnergy: number
  sweat: number
  armThink: number
  /** Multiplier on idle noise amplitude. */
  sway: number
  /** Multiplier on how much the head follows the cursor. */
  follow: number
}

const NEUTRAL: PoseTarget = {
  angleX: 0,
  angleY: 0,
  angleZ: 0,
  body: 0,
  eyeOpen: 1,
  eyeSmile: 0,
  browY: 0,
  browForm: 0.3,
  browAngle: 0,
  mouthForm: 0.35,
  mouthOpen: 0,
  cheek: 0.25,
  gazeX: null,
  gazeY: null,
  wingEnergy: 0.15,
  sweat: 0,
  armThink: 0,
  sway: 1,
  follow: 1
}

/** Base pose per state; procedural layers are added on top. */
export function poseFor(state: AvatarState, sleepy: boolean): PoseTarget {
  switch (state) {
    case 'listening':
      return { ...NEUTRAL, angleY: 3, angleZ: 4, eyeSmile: 0.25, mouthForm: 0.6, browY: 0.2, cheek: 0.35, sway: 0.8 }
    case 'thinking':
      return {
        ...NEUTRAL,
        angleX: 9,
        angleY: 8,
        angleZ: 7,
        eyeOpen: 0.85,
        browY: 0.25,
        browAngle: 0.35,
        browForm: 0,
        mouthForm: -0.15,
        gazeX: 0.6,
        gazeY: 0.65,
        armThink: 1,
        sway: 0.5,
        follow: 0.2
      }
    case 'speaking':
      return { ...NEUTRAL, eyeSmile: 0.15, mouthForm: 0.5, browY: 0.15, cheek: 0.3, sway: 1.2 }
    case 'waitingApproval':
      return {
        ...NEUTRAL,
        angleY: -2,
        angleZ: -5,
        eyeOpen: 1.1,
        browY: 0.65,
        browForm: 0.6,
        mouthForm: 0.1,
        mouthOpen: 0.12,
        gazeX: 0,
        gazeY: 0,
        wingEnergy: 0.55,
        sweat: 0.6,
        sway: 0.7,
        follow: 0.5
      }
    case 'working':
      return {
        ...NEUTRAL,
        angleX: -4,
        angleY: -9,
        eyeOpen: 0.88,
        browY: -0.1,
        browForm: -0.2,
        mouthForm: 0.05,
        gazeX: -0.15,
        gazeY: -0.6,
        sway: 0.4,
        follow: 0.15
      }
    case 'success':
      return {
        ...NEUTRAL,
        angleY: 6,
        angleZ: -6,
        eyeSmile: 1,
        browY: 0.4,
        browForm: 0.8,
        mouthForm: 1,
        mouthOpen: 0.45,
        cheek: 0.8,
        wingEnergy: 1,
        sway: 1.3
      }
    case 'error':
      return {
        ...NEUTRAL,
        angleY: -5,
        angleZ: -8,
        eyeOpen: 0.8,
        browY: -0.2,
        browAngle: -0.5,
        browForm: -0.6,
        mouthForm: -0.8,
        mouthOpen: 0.15,
        cheek: 0.1,
        wingEnergy: 0.05,
        sweat: 1,
        sway: 0.5
      }
    case 'idle':
    default:
      return sleepy
        ? { ...NEUTRAL, angleY: -10, angleZ: 9, eyeOpen: 0.32, mouthForm: 0.1, browY: -0.25, cheek: 0.2, wingEnergy: 0.03, sway: 0.35, follow: 0.1 }
        : NEUTRAL
  }
}

export function expressionFor(state: AvatarState, sleepy: boolean, flash: AvatarFlash): ExpressionName {
  if (flash === 'poked') return 'surprised'
  if (flash === 'oops') return 'worried'
  switch (state) {
    case 'thinking':
      return 'thinking'
    case 'working':
      return 'focused'
    case 'waitingApproval':
      return 'worried'
    case 'success':
    case 'listening':
    case 'speaking':
      return 'smile'
    case 'error':
      return 'error'
    case 'idle':
    default:
      return sleepy ? 'sleepy' : 'neutral'
  }
}

class BlinkController {
  private nextAt: number
  private phase: 'open' | 'closing' | 'closed' | 'opening' = 'open'
  private phaseT = 0
  private pendingDouble = false
  constructor(private readonly rand: () => number) {
    this.nextAt = 1 + rand() * 3
  }
  /** Returns eyelid multiplier 0 (closed) .. 1 (open). */
  update(t: number, dt: number, mode: { slow: boolean; rare: boolean }): number {
    const closeT = mode.slow ? 0.22 : 0.07
    const holdT = mode.slow ? 0.25 : 0.035
    const openT = mode.slow ? 0.4 : 0.13
    this.phaseT += dt
    switch (this.phase) {
      case 'open':
        if (t >= this.nextAt) {
          this.phase = 'closing'
          this.phaseT = 0
        }
        return 1
      case 'closing':
        if (this.phaseT >= closeT) {
          this.phase = 'closed'
          this.phaseT = 0
          return 0
        }
        return 1 - this.phaseT / closeT
      case 'closed':
        if (this.phaseT >= holdT) {
          this.phase = 'opening'
          this.phaseT = 0
        }
        return 0
      case 'opening':
        if (this.phaseT >= openT) {
          this.phase = 'open'
          this.phaseT = 0
          if (!this.pendingDouble && this.rand() < 0.15) {
            this.pendingDouble = true
            this.nextAt = t + 0.12
          } else {
            this.pendingDouble = false
            const base = mode.rare ? 4.5 : 2.2
            this.nextAt = t + base + this.rand() * (mode.rare ? 5 : 4)
          }
          return 1
        }
        // ease-out on opening
        return 1 - Math.pow(1 - this.phaseT / openT, 2)
    }
  }
}

/** Occasional glances away from the gaze target, like a real person's saccades. */
class SaccadeController {
  private offsetX = 0
  private offsetY = 0
  private nextAt: number
  private holdUntil = 0
  constructor(private readonly rand: () => number) {
    this.nextAt = 2 + rand() * 3
  }
  update(t: number, enabled: boolean): { x: number; y: number } {
    if (!enabled) return { x: 0, y: 0 }
    if (t >= this.nextAt) {
      this.offsetX = (this.rand() - 0.5) * 0.9
      this.offsetY = (this.rand() - 0.5) * 0.5
      this.holdUntil = t + 0.4 + this.rand() * 0.9
      this.nextAt = t + 2.5 + this.rand() * 4.5
    }
    if (t >= this.holdUntil) {
      this.offsetX = 0
      this.offsetY = 0
    }
    return { x: this.offsetX, y: this.offsetY }
  }
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

/**
 * Procedural animation layer: converts the current avatar state + inputs into
 * parameter values every frame. Shared by the Live2D renderer and the placeholder,
 * so behaviour is identical regardless of which renderer is active.
 */
export class AvatarAnimator {
  private t = 0
  private readonly rand: () => number
  private readonly noise: Record<'x' | 'y' | 'z' | 'body' | 'gazeX' | 'gazeY' | 'tail', SmoothNoise>
  private readonly springs = new Map<string, Spring>()
  private readonly blink: BlinkController
  private readonly saccade: SaccadeController
  private breathPhase = 0
  private wingPhase = 0
  private yawnUntil = 0
  private nextYawnAt = 30
  private prevState: AvatarState | null = null
  private bounceT = 99
  private beatCount = 0
  private lastBeatPhase = 0

  constructor(seed = Date.now()) {
    this.rand = mulberry32(seed)
    this.noise = {
      x: new SmoothNoise(this.rand, 0.07),
      y: new SmoothNoise(this.rand, 0.05),
      z: new SmoothNoise(this.rand, 0.06),
      body: new SmoothNoise(this.rand, 0.04),
      gazeX: new SmoothNoise(this.rand, 0.11),
      gazeY: new SmoothNoise(this.rand, 0.09),
      tail: new SmoothNoise(this.rand, 0.15)
    }
    this.blink = new BlinkController(this.rand)
    this.saccade = new SaccadeController(this.rand)
  }

  private spring(key: string, target: number, smooth: number, dt: number): number {
    let s = this.springs.get(key)
    if (!s) {
      s = new Spring(target)
      this.springs.set(key, s)
    }
    return s.step(target, smooth, dt)
  }

  update(dtRaw: number, input: AnimatorInput): AnimatorOutput {
    // Clamp dt so a stalled frame (window hidden, debugger) doesn't cause a jump.
    const dt = clamp(dtRaw, 0, 0.1)
    this.t += dt
    const t = this.t
    const { state, sleepy } = input
    const pose = poseFor(state, sleepy)
    const k = clamp(input.intensity, 0, 1.5)

    if (state !== this.prevState) {
      if (state === 'success') this.bounceT = 0
      this.prevState = state
    }
    this.bounceT += dt

    // --- Head & body: base pose + layered noise + cursor follow ---
    const amp = pose.sway * k
    const gaze = input.gaze
    const followX = gaze ? gaze.x * 14 * pose.follow : 0
    const followY = gaze ? gaze.y * 10 * pose.follow : 0
    let speakBob = 0
    if (input.mouth) speakBob = input.mouth.open * 3.5
    // Success: a little hop that decays.
    const bounce = this.bounceT < 1.2 ? Math.sin(this.bounceT * Math.PI * 3) * Math.exp(-this.bounceT * 2.5) * 6 : 0
    // Working: tiny quick nods, like reading/typing.
    const workNod = state === 'working' ? Math.sin(t * 7.3) * 0.8 * k : 0

    const angleX = pose.angleX + followX + this.noise.x.at(t) * 7 * amp
    const angleY = pose.angleY + followY + this.noise.y.at(t) * 4 * amp + speakBob + bounce + workNod
    const angleZ = pose.angleZ + this.noise.z.at(t) * 4 * amp - (gaze ? gaze.x * 3 * pose.follow : 0)

    // --- Breathing ---
    const breathRate = sleepy ? 0.16 : state === 'waitingApproval' ? 0.32 : 0.25
    this.breathPhase += dt * breathRate * 2 * Math.PI
    const breath = 0.5 + 0.5 * Math.sin(this.breathPhase)

    // --- Eyes ---
    const blinkMul = this.blink.update(t, dt, { slow: sleepy, rare: state === 'thinking' || state === 'working' })
    const eyeOpenBase = pose.eyeOpen * (input.flash === 'poked' ? 1.2 : 1)
    const smileEyes = input.flash === 'poked' ? 0 : pose.eyeSmile
    const sac = this.saccade.update(t, pose.gazeX === null)
    let gx: number
    let gy: number
    if (pose.gazeX !== null && pose.gazeY !== null) {
      gx = pose.gazeX + this.noise.gazeX.at(t) * 0.12
      gy = pose.gazeY + this.noise.gazeY.at(t) * 0.1
    } else if (gaze) {
      gx = gaze.x + sac.x
      gy = gaze.y + sac.y
    } else {
      gx = this.noise.gazeX.at(t) * 0.35 + sac.x
      gy = this.noise.gazeY.at(t) * 0.2 + sac.y
    }

    // --- Mouth ---
    let mouthOpen: number
    let mouthForm: number
    let vowels = { A: 0, I: 0, U: 0, E: 0, O: 0 }
    if (input.mouth) {
      mouthOpen = input.mouth.open
      mouthForm = clamp(pose.mouthForm * 0.5 + input.mouth.form * 0.5, -1, 1)
      vowels = { A: input.mouth.A, I: input.mouth.I, U: input.mouth.U, E: input.mouth.E, O: input.mouth.O }
    } else {
      mouthOpen = pose.mouthOpen
      mouthForm = pose.mouthForm
      if (input.flash === 'poked') {
        mouthOpen = 0.55
        mouthForm = -0.2
        vowels.O = 0.8
      }
      // Sleepy: an occasional slow yawn.
      if (sleepy) {
        if (t >= this.nextYawnAt) {
          this.yawnUntil = t + 2.2
          this.nextYawnAt = t + 35 + this.rand() * 40
        }
        if (t < this.yawnUntil) {
          const p = 1 - (this.yawnUntil - t) / 2.2
          mouthOpen = Math.sin(p * Math.PI) * 0.9
          vowels.O = mouthOpen
        }
      }
    }

    // --- Wings: flap speed and amplitude follow energy ---
    const wingEnergy = pose.wingEnergy * (0.6 + 0.4 * k)
    this.wingPhase += dt * (0.6 + wingEnergy * 5) * 2 * Math.PI
    const wingBase = Math.sin(this.wingPhase) * (0.15 + wingEnergy * 0.85)
    const wingL = wingBase
    const wingR = Math.sin(this.wingPhase - 0.35) * (0.15 + wingEnergy * 0.85)

    // --- Smooth everything toward targets ---
    const sm = (key: string, target: number, time: number): number => this.spring(key, target, time, dt)
    const headTime = state === 'success' ? 0.12 : 0.35
    const eyeOpenSmoothed = sm('eyeOpen', eyeOpenBase, 0.15)
    const eyeOpen = clamp(eyeOpenSmoothed * blinkMul, 0, 1.2)
    const eyeSmile = sm('eyeSmile', smileEyes, 0.2)

    // --- Dancing: nod on every beat, sway side to side every two beats. Added after the
    // head springs so the beat stays crisp; only the strength is smoothed.
    const m = input.music
    if (m && m.phase < this.lastBeatPhase - 0.5) this.beatCount++
    this.lastBeatPhase = m?.phase ?? 0
    const dance = sm('dance', m ? clamp(m.strength, 0, 1) * DANCE_BY_STATE[state] * Math.min(1, k + 0.2) : 0, 0.6)
    const beatPhase = m?.phase ?? 0
    const nod = dance * (0.5 + 0.5 * Math.cos(2 * Math.PI * beatPhase)) ** 2
    const swing = dance * Math.sin(Math.PI * ((this.beatCount % 2) + beatPhase))

    const params: ParamFrame = {
      angleX: clamp(sm('angleX', angleX, headTime) + swing * 4, -30, 30),
      angleY: clamp(sm('angleY', angleY, headTime) - nod * 7, -30, 30),
      angleZ: clamp(sm('angleZ', angleZ, headTime) + swing * 8, -30, 30),
      bodyAngleX: clamp(sm('bodyX', angleX * 0.3 + this.noise.body.at(t) * 2 * amp, 0.6) + swing * 2, -10, 10),
      bodyAngleY: clamp(sm('bodyY', pose.body + angleY * 0.2, 0.6) - nod * 2.5, -10, 10),
      bodyAngleZ: clamp(sm('bodyZ', angleZ * 0.35, 0.6) + swing * 5, -10, 10),
      breath,
      eyeLOpen: eyeOpen,
      eyeROpen: eyeOpen,
      eyeLSmile: eyeSmile,
      eyeRSmile: eyeSmile,
      eyeBallX: clamp(sm('gazeX', gx, 0.06), -1, 1),
      eyeBallY: clamp(sm('gazeY', gy, 0.06), -1, 1),
      browLY: sm('browY', pose.browY, 0.25),
      browRY: sm('browY2', pose.browY + (state === 'thinking' ? 0.25 : 0), 0.25),
      browLAngle: sm('browAngle', pose.browAngle, 0.3),
      browRAngle: sm('browAngle2', state === 'thinking' ? -pose.browAngle : pose.browAngle, 0.3),
      browLForm: sm('browForm', pose.browForm, 0.3),
      browRForm: sm('browForm2', pose.browForm, 0.3),
      mouthOpenY: clamp(sm('mouthOpen', mouthOpen, input.mouth ? 0.04 : 0.12), 0, 1),
      mouthForm: clamp(sm('mouthForm', mouthForm, 0.15), -1, 1),
      mouthA: sm('vA', vowels.A, 0.05),
      mouthI: sm('vI', vowels.I, 0.05),
      mouthU: sm('vU', vowels.U, 0.05),
      mouthE: sm('vE', vowels.E, 0.05),
      mouthO: sm('vO', vowels.O, 0.05),
      cheek: sm('cheek', pose.cheek, 0.5),
      wingL: clamp(wingL, -1, 1),
      wingR: clamp(wingR, -1, 1),
      tailSway: clamp(this.noise.tail.at(t) * 0.6 * amp + (angleX / 30) * 0.4, -1, 1),
      sweat: sm('sweat', pose.sweat, 0.4),
      armThink: sm('armThink', pose.armThink, 0.35)
    }
    return { params, expression: expressionFor(state, sleepy, input.flash) }
  }
}

export const ANIMATED_PARAMS: LogicalParam[] = [
  'angleX',
  'angleY',
  'angleZ',
  'bodyAngleX',
  'bodyAngleY',
  'bodyAngleZ',
  'breath',
  'eyeLOpen',
  'eyeROpen',
  'eyeLSmile',
  'eyeRSmile',
  'eyeBallX',
  'eyeBallY',
  'browLY',
  'browRY',
  'browLAngle',
  'browRAngle',
  'browLForm',
  'browRForm',
  'mouthOpenY',
  'mouthForm',
  'mouthA',
  'mouthI',
  'mouthU',
  'mouthE',
  'mouthO',
  'cheek',
  'wingL',
  'wingR',
  'tailSway',
  'sweat',
  'armThink'
]
