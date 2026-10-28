import { CLOSED_MOUTH, type MouthShape } from '@shared/textLipSync'

/**
 * AUDIO-DRIVEN lip sync using the Web Audio API.
 *
 * Mouth opening follows the signal's RMS loudness (with a noise gate, attack/release
 * smoothing and automatic gain). Vowel shapes are a rough estimate from the energy
 * balance between low (F1-ish), mid and high (F2-ish) frequency bands — good enough
 * to vary the mouth shape believably, but not phoneme recognition.
 */
export class AudioLipSync {
  private readonly ctx: AudioContext
  private readonly analyser: AnalyserNode
  private readonly time: Float32Array<ArrayBuffer>
  private readonly freq: Uint8Array<ArrayBuffer>
  private readonly source: AudioNode
  private level = 0
  private peak = 0.05
  private shape: MouthShape = { ...CLOSED_MOUTH }

  private constructor(ctx: AudioContext, source: AudioNode, monitor: boolean) {
    this.ctx = ctx
    this.source = source
    this.analyser = ctx.createAnalyser()
    this.analyser.fftSize = 1024
    this.analyser.smoothingTimeConstant = 0.5
    this.time = new Float32Array(this.analyser.fftSize)
    this.freq = new Uint8Array(this.analyser.frequencyBinCount)
    source.connect(this.analyser)
    // Media files are played to the speakers; microphone input is not (no echo).
    if (monitor) this.analyser.connect(ctx.destination)
  }

  static fromMediaElement(el: HTMLMediaElement): AudioLipSync {
    const ctx = new AudioContext()
    return new AudioLipSync(ctx, ctx.createMediaElementSource(el), true)
  }

  static fromStream(stream: MediaStream): AudioLipSync {
    const ctx = new AudioContext()
    return new AudioLipSync(ctx, ctx.createMediaStreamSource(stream), false)
  }

  async resume(): Promise<void> {
    if (this.ctx.state === 'suspended') await this.ctx.resume()
  }

  /** Current mouth shape; call once per frame. */
  sample(dt: number): MouthShape {
    this.analyser.getFloatTimeDomainData(this.time)
    let sum = 0
    for (let i = 0; i < this.time.length; i++) sum += this.time[i] * this.time[i]
    const rms = Math.sqrt(sum / this.time.length)

    // Automatic gain: track a slowly decaying peak so quiet and loud sources both work.
    this.peak = Math.max(rms, this.peak * Math.exp(-dt / 3), 0.02)
    const gate = 0.008
    const target = rms < gate ? 0 : Math.min(1, ((rms - gate) / (this.peak - gate + 1e-6)) * 1.1)
    const k = target > this.level ? 1 - Math.exp(-dt / 0.03) : 1 - Math.exp(-dt / 0.09) // fast attack, slower release
    this.level += (target - this.level) * k

    this.analyser.getByteFrequencyData(this.freq)
    const hzPerBin = this.ctx.sampleRate / this.analyser.fftSize
    const band = (lo: number, hi: number): number => {
      let s = 0
      const a = Math.floor(lo / hzPerBin)
      const b = Math.min(this.freq.length - 1, Math.ceil(hi / hzPerBin))
      for (let i = a; i <= b; i++) s += this.freq[i]
      return s / Math.max(1, b - a + 1)
    }
    const low = band(250, 800)
    const mid = band(800, 1600)
    const high = band(1600, 3500)
    const total = low + mid + high + 1e-6
    const lowR = low / total
    const highR = high / total

    const open = this.level
    const shape: MouthShape = { ...CLOSED_MOUTH, open }
    if (open > 0.05) {
      if (highR > 0.38) {
        shape.I = 0.7
        shape.E = 0.4
        shape.form = 0.6
      } else if (lowR > 0.55) {
        shape.O = 0.6
        shape.U = 0.4
        shape.form = -0.4
      } else {
        shape.A = 0.8
        shape.form = 0.2
      }
    }
    // Light smoothing of the vowel weights.
    const s = 1 - Math.exp(-dt / 0.06)
    for (const key of ['form', 'A', 'I', 'U', 'E', 'O'] as const) this.shape[key] += (shape[key] - this.shape[key]) * s
    this.shape.open = open
    return { ...this.shape }
  }

  dispose(): void {
    try {
      this.source.disconnect()
      this.analyser.disconnect()
    } catch {
      // already disconnected
    }
    void this.ctx.close()
  }
}
