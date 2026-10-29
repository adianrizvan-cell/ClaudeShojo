/**
 * Real-time beat tracker for "dance to music": feed it the loudness of the low
 * frequencies (0..1) every animation frame and it reports whether music is
 * playing, its tempo and where we are in the current beat.
 *
 * Method: onset strength (half-wave rectified energy rise) sampled at a fixed
 * rate, tempo from the autocorrelation of the last few seconds of onsets within
 * 70-180 BPM, beat phase locked to the strongest recent onsets.
 */

export interface BeatState {
  /** Music is playing and has a steady beat. */
  active: boolean
  bpm: number
  /** 0..1 position within the current beat (0 = on the beat). */
  phase: number
  /** 0..1, how confident the tracker is (smoothed). */
  strength: number
}

const RATE = 50 // onset samples per second
const WINDOW_S = 6
const MIN_BPM = 70
const MAX_BPM = 180

export class BeatTracker {
  private readonly onsets = new Float32Array(RATE * WINDOW_S)
  private pos = 0
  private filled = 0
  private acc = 0
  private lastEnergy = 0
  private energyAvg = 0
  private period = RATE * 0.5 // samples per beat
  private phase = 0
  private confidence = 0
  private strength = 0
  private sinceEstimate = 0
  private quietFor = 99

  /** energy: low-band loudness 0..1; dt: seconds since the last call. */
  update(energy: number, dt: number): BeatState {
    this.acc += dt
    while (this.acc >= 1 / RATE) {
      this.acc -= 1 / RATE
      this.sample(energy)
    }
    // Phase advances continuously so the motion stays smooth between samples.
    this.phase = (this.phase + (dt * RATE) / this.period) % 1
    const target = this.quietFor < 1 ? this.confidence : 0
    this.strength += (target - this.strength) * Math.min(1, dt * 2)
    return { active: this.strength > 0.25, bpm: (60 * RATE) / this.period, phase: this.phase, strength: this.strength }
  }

  private sample(energy: number): void {
    const e = Math.max(0, Math.min(1, energy))
    this.energyAvg += (e - this.energyAvg) * 0.06
    this.quietFor = this.energyAvg < 0.02 ? this.quietFor + 1 / RATE : 0
    const onset = Math.max(0, e - this.lastEnergy)
    this.lastEnergy = e
    this.onsets[this.pos] = onset
    this.pos = (this.pos + 1) % this.onsets.length
    this.filled = Math.min(this.filled + 1, this.onsets.length)

    // Nudge the phase toward strong onsets (beat-synchronous correction).
    const mean = this.mean()
    if (onset > mean * 3 && onset > 0.02) {
      const err = this.phase > 0.5 ? this.phase - 1 : this.phase
      this.phase -= err * 0.25
      if (this.phase < 0) this.phase += 1
    }

    this.sinceEstimate++
    if (this.sinceEstimate >= RATE / 2 && this.filled >= RATE * 3) {
      this.sinceEstimate = 0
      this.estimateTempo()
    }
  }

  private mean(): number {
    let s = 0
    for (let i = 0; i < this.filled; i++) s += this.onsets[i]
    return this.filled ? s / this.filled : 0
  }

  private at(i: number): number {
    // i = 0 is the newest sample
    const n = this.onsets.length
    return this.onsets[(this.pos - 1 - i + n * 2) % n]
  }

  private estimateTempo(): void {
    const n = this.filled
    const mean = this.mean()
    let energy = 0
    for (let i = 0; i < n; i++) energy += (this.at(i) - mean) ** 2
    if (energy < 1e-6) {
      this.confidence = 0
      return
    }
    const minLag = Math.round((60 * RATE) / MAX_BPM)
    const maxLag = Math.round((60 * RATE) / MIN_BPM)
    let bestLag = 0
    let best = -Infinity
    for (let lag = minLag; lag <= maxLag; lag++) {
      let s = 0
      for (let i = 0; i + lag < n; i++) s += (this.at(i) - mean) * (this.at(i + lag) - mean)
      s /= n - lag
      // Mild preference for moderate tempos (around 120 BPM) to avoid half/double picks.
      const bpm = (60 * RATE) / lag
      const w = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.9) ** 2)
      if (s * w > best) {
        best = s * w
        bestLag = lag
      }
    }
    const norm = best / (energy / n)
    this.confidence = Math.max(0, Math.min(1, norm * 1.6))
    if (bestLag) this.period += (bestLag - this.period) * 0.5
  }
}
