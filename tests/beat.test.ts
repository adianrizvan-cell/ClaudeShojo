import { describe, expect, it } from 'vitest'
import { BeatTracker, type BeatState } from '@shared/beat'

/** Low-band loudness of a kick drum at `bpm`: a sharp attack that decays. */
function kick(bpm: number, t: number, noise = 0): number {
  const beat = 60 / bpm
  const since = t % beat
  return 0.15 + 0.7 * Math.exp(-since * 18) + noise
}

function run(fn: (t: number) => number, seconds: number, fps = 60): BeatState[] {
  const b = new BeatTracker()
  const out: BeatState[] = []
  for (let i = 0; i < seconds * fps; i++) out.push(b.update(fn(i / fps), 1 / fps))
  return out
}

describe('BeatTracker', () => {
  for (const bpm of [90, 120, 140]) {
    it(`locks onto a ${bpm} BPM beat`, () => {
      const s = run((t) => kick(bpm, t), 12).at(-1)!
      expect(s.active).toBe(true)
      expect(Math.abs(s.bpm - bpm) / bpm).toBeLessThan(0.06)
    })
  }

  it('stays in phase with the beat', () => {
    const bpm = 120
    const fps = 60
    const states = run((t) => kick(bpm, t), 12, fps)
    // sample the phase right on the last few beats (t = whole multiples of 0.5 s)
    const onBeat = [10, 10.5, 11, 11.5].map((t) => states[Math.round(t * fps) - 1].phase)
    for (const p of onBeat) expect(Math.min(p, 1 - p)).toBeLessThan(0.2)
  })

  it('stays still for silence and for steady noise', () => {
    expect(run(() => 0, 8).at(-1)!.active).toBe(false)
    let seed = 7
    const rand = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    expect(run(() => 0.3 + rand() * 0.05, 10).at(-1)!.active).toBe(false)
  })

  it('stops dancing shortly after the music stops', () => {
    const states = run((t) => (t < 10 ? kick(120, t) : 0), 14)
    expect(states[Math.round(9.9 * 60)].active).toBe(true)
    expect(states.at(-1)!.active).toBe(false)
  })
})
