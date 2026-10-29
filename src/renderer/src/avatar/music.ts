import { BeatTracker, type BeatState } from '@shared/beat'

/**
 * Listens to what the computer is playing (system audio loopback, via the screen
 * capture API with the video track dropped) and tracks the beat. Audio is only
 * analysed locally: nothing is recorded or sent anywhere.
 */
export class MusicListener {
  private ctx: AudioContext | null = null
  private stream: MediaStream | null = null
  private analyser: AnalyserNode | null = null
  private buf: Float32Array<ArrayBuffer> | null = null
  private readonly tracker = new BeatTracker()
  private peak = 0.02
  private state: BeatState = { active: false, bpm: 120, phase: 0, strength: 0 }

  get running(): boolean {
    return !!this.stream
  }

  /** Returns an error message, or null when listening. */
  async start(): Promise<string | null> {
    if (this.stream) return null
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: { width: 16, height: 16, frameRate: 1 } })
      stream.getVideoTracks().forEach((t) => t.stop())
      if (!stream.getAudioTracks().length) {
        stream.getTracks().forEach((t) => t.stop())
        return 'This system did not provide its audio output. On macOS, allow Claude Shojo under System Settings → Privacy & Security → Screen & System Audio Recording, then restart the app.'
      }
      const ctx = new AudioContext()
      const src = ctx.createMediaStreamSource(stream)
      // The beat lives in the low end: kick and bass.
      const low = ctx.createBiquadFilter()
      low.type = 'lowpass'
      low.frequency.value = 160
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 1024
      src.connect(low).connect(analyser)
      this.ctx = ctx
      this.stream = stream
      this.analyser = analyser
      this.buf = new Float32Array(analyser.fftSize)
      return null
    } catch (e) {
      return `Can't listen to music: ${(e as Error).message}`
    }
  }

  stop(): void {
    this.stream?.getTracks().forEach((t) => t.stop())
    void this.ctx?.close()
    this.stream = null
    this.ctx = null
    this.analyser = null
    this.state = { active: false, bpm: 120, phase: 0, strength: 0 }
  }

  /** Call once per animation frame. */
  sample(dt: number): BeatState {
    if (!this.analyser || !this.buf) return this.state
    this.analyser.getFloatTimeDomainData(this.buf)
    let sum = 0
    for (const v of this.buf) sum += v * v
    const rms = Math.sqrt(sum / this.buf.length)
    // Automatic gain: loudness relative to the recent peak, so volume doesn't matter.
    this.peak = Math.max(rms, this.peak * Math.exp(-dt / 8), 0.002)
    const energy = rms < 0.001 ? 0 : rms / this.peak
    this.state = this.tracker.update(energy, dt)
    return this.state
  }
}
