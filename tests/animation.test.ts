import { describe, expect, it } from 'vitest'
import { AvatarAnimator, ANIMATED_PARAMS, Spring, expressionFor, mulberry32, poseFor, type AnimatorInput } from '@shared/animator'
import { AVATAR_STATES } from '@shared/stateMachine'
import { TextLipSync } from '@shared/textLipSync'
import { autoMapExpressions, cubismIdFor } from '@shared/live2dParams'

const input = (over: Partial<AnimatorInput> = {}): AnimatorInput => ({
  state: 'idle',
  sleepy: false,
  flash: null,
  stateAge: 0,
  gaze: null,
  mouth: null,
  intensity: 1,
  ...over
})

function run(a: AvatarAnimator, seconds: number, inp: AnimatorInput, fps = 60) {
  const frames = []
  for (let i = 0; i < seconds * fps; i++) frames.push(a.update(1 / fps, inp))
  return frames
}

describe('AvatarAnimator', () => {
  it('is deterministic for a given seed', () => {
    const a = run(new AvatarAnimator(42), 3, input())
    const b = run(new AvatarAnimator(42), 3, input())
    expect(a[179]).toEqual(b[179])
  })

  it('keeps every parameter within Cubism ranges in every state', () => {
    for (const state of AVATAR_STATES) {
      for (const sleepy of [false, true]) {
        const frames = run(new AvatarAnimator(7), 6, input({ state, sleepy, gaze: { x: 1, y: -1 }, intensity: 1.5 }))
        for (const f of frames) {
          for (const p of ANIMATED_PARAMS) {
            const v = f.params[p]!
            expect(Number.isFinite(v)).toBe(true)
            const [lo, hi] = p.startsWith('angle') ? [-30, 30] : p.startsWith('bodyAngle') ? [-10, 10] : p.includes('Open') && p.startsWith('eye') ? [0, 1.2] : [-1, 1]
            expect(v).toBeGreaterThanOrEqual(lo - 1e-9)
            expect(v).toBeLessThanOrEqual(hi + 1e-9)
          }
        }
      }
    }
  })

  it('blinks at natural intervals (not never, not constantly)', () => {
    const frames = run(new AvatarAnimator(3), 30, input())
    let blinks = 0
    let closed = false
    for (const f of frames) {
      const c = f.params.eyeLOpen! < 0.2
      if (c && !closed) blinks++
      closed = c
    }
    expect(blinks).toBeGreaterThanOrEqual(4)
    expect(blinks).toBeLessThanOrEqual(18)
  })

  it('idle motion does not repeat with a short period', () => {
    const frames = run(new AvatarAnimator(11), 40, input())
    const xs = frames.map((f) => f.params.angleX!)
    // Compare the first 5 s with every later 5 s window: they should not match closely.
    const win = 300
    let minDiff = Infinity
    for (let off = 60; off + win < xs.length; off += 30) {
      let d = 0
      for (let i = 0; i < win; i++) d += Math.abs(xs[i] - xs[off + i])
      minDiff = Math.min(minDiff, d / win)
    }
    expect(minDiff).toBeGreaterThan(0.2)
  })

  it('states produce visibly different poses', () => {
    const settle = (state: AnimatorInput['state'], sleepy = false) => run(new AvatarAnimator(1), 3, input({ state, sleepy, intensity: 0 })).at(-1)!.params
    expect(settle('thinking').armThink!).toBeGreaterThan(0.9)
    expect(settle('working').angleY!).toBeLessThan(-5)
    expect(settle('success').mouthForm!).toBeGreaterThan(0.9)
    expect(settle('error').mouthForm!).toBeLessThan(-0.6)
    expect(settle('waitingApproval').browLY!).toBeGreaterThan(0.5)
    expect(settle('idle', true).angleY!).toBeLessThan(-5)
  })

  it('follows the gaze target', () => {
    const f = run(new AvatarAnimator(5), 2, input({ gaze: { x: 1, y: 0 }, intensity: 0 })).at(-1)!.params
    expect(f.eyeBallX!).toBeGreaterThan(0.5)
    expect(f.angleX!).toBeGreaterThan(8)
  })

  it('uses the lip-sync mouth while speaking', () => {
    const f = run(new AvatarAnimator(5), 0.5, input({ state: 'speaking', mouth: { open: 0.9, form: 0, A: 1, I: 0, U: 0, E: 0, O: 0 } })).at(-1)!.params
    expect(f.mouthOpenY!).toBeGreaterThan(0.8)
    expect(f.mouthA!).toBeGreaterThan(0.8)
  })

  it('survives huge or zero dt', () => {
    const a = new AvatarAnimator(9)
    expect(() => a.update(0, input())).not.toThrow()
    const f = a.update(1000, input())
    expect(Number.isFinite(f.params.angleX!)).toBe(true)
  })

  it('maps states to expressions', () => {
    expect(expressionFor('thinking', false, null)).toBe('thinking')
    expect(expressionFor('idle', true, null)).toBe('sleepy')
    expect(expressionFor('working', false, 'poked')).toBe('surprised')
    expect(poseFor('idle', false)).not.toEqual(poseFor('idle', true))
  })
})

describe('Spring & PRNG', () => {
  it('spring converges without overshoot', () => {
    const s = new Spring(0)
    let max = 0
    for (let i = 0; i < 200; i++) max = Math.max(max, s.step(1, 0.2, 1 / 60))
    expect(s.value).toBeCloseTo(1, 3)
    expect(max).toBeLessThanOrEqual(1.0001)
  })
  it('mulberry32 is in [0,1)', () => {
    const r = mulberry32(1)
    for (let i = 0; i < 1000; i++) {
      const v = r()
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(1)
    }
  })
})

describe('TextLipSync (text-driven, not audio)', () => {
  it('opens on vowels, closes on bilabials and pauses', () => {
    const l = new TextLipSync({ charsPerSecond: 10 })
    l.push('ma. a', 0)
    expect(l.sample(0.05).open).toBeLessThan(0.2) // m
    expect(l.sample(0.15).open).toBeGreaterThan(0.5) // a
    expect(l.sample(0.15).A).toBeGreaterThan(0.5)
    expect(l.sample(0.4).open).toBe(0) // pause after '.'
    expect(l.isDone(l.duration + 0.01)).toBe(true)
  })
  it('streams: text pushed later is scheduled from now', () => {
    const l = new TextLipSync({ charsPerSecond: 10 })
    l.push('a', 0)
    l.push('o', 5)
    expect(l.sample(5.05).O).toBeGreaterThan(0.5)
    expect(l.isDone(5.05)).toBe(false)
  })
})

describe('live2d parameter mapping', () => {
  it('uses Cubism standard IDs with overrides', () => {
    expect(cubismIdFor('angleX')).toBe('ParamAngleX')
    expect(cubismIdFor('mouthOpenY', { mouthOpenY: 'PARAM_MOUTH_OPEN_Y' })).toBe('PARAM_MOUTH_OPEN_Y')
    expect(cubismIdFor('mouthOpenY', { mouthOpenY: '' })).toBe('ParamMouthOpenY')
  })
  it('auto-maps expressions by name', () => {
    expect(autoMapExpressions(['F01_Smile', 'Think', 'Surprised', 'Sleepy', 'Sad'])).toMatchObject({
      smile: 'F01_Smile',
      thinking: 'Think',
      surprised: 'Surprised',
      sleepy: 'Sleepy',
      error: 'Sad'
    })
  })
})

describe('dancing to music', () => {
  it('nods on the beat and sways, only while music plays', async () => {
    const { AvatarAnimator } = await import('@shared/animator')
    const base = { state: 'idle' as const, sleepy: false, flash: null, stateAge: 5, gaze: null, mouth: null, intensity: 1 }
    const still = new AvatarAnimator(1)
    const dancer = new AvatarAnimator(1)
    const diffs: number[] = []
    const ys: Array<{ phase: number; dy: number }> = []
    for (let i = 0; i < 600; i++) {
      const phase = (i / 30) % 1 // 120 BPM at 60 fps
      const a = still.update(1 / 60, base).params
      const b = dancer.update(1 / 60, { ...base, music: { phase, strength: 1 } }).params
      diffs.push(Math.abs(b.angleZ! - a.angleZ!))
      if (i > 300) ys.push({ phase, dy: b.angleY! - a.angleY! })
    }
    expect(Math.max(...diffs)).toBeGreaterThan(5)
    // head lowest (most negative) on the beat, back up between beats
    const onBeat = ys.filter((y) => y.phase < 0.05).map((y) => y.dy)
    const offBeat = ys.filter((y) => Math.abs(y.phase - 0.5) < 0.05).map((y) => y.dy)
    expect(Math.max(...onBeat)).toBeLessThan(Math.min(...offBeat) - 3)
    // waiting for approval: she stays still
    const busy = new AvatarAnimator(2)
    const ref = new AvatarAnimator(2)
    let maxDiff = 0
    for (let i = 0; i < 120; i++) {
      const s = { ...base, state: 'waitingApproval' as const }
      const a = ref.update(1 / 60, s).params
      const b = busy.update(1 / 60, { ...s, music: { phase: (i / 30) % 1, strength: 1 } }).params
      maxDiff = Math.max(maxDiff, Math.abs(b.angleZ! - a.angleZ!))
    }
    expect(maxDiff).toBeLessThan(0.01)
  })
})
