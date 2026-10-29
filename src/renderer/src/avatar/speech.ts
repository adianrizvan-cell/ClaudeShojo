import { TextLipSync, type MouthShape } from '@shared/textLipSync'
import { AudioLipSync } from './audioLipSync'

export type MouthSource = 'audio-file' | 'microphone' | 'text' | 'tts-text' | null

/**
 * Chooses where the mouth shape comes from each frame and reports it honestly:
 *  - audio-file / microphone: real audio analysis (AudioLipSync)
 *  - text: streamed reply text at reading speed (TextLipSync) — not audio
 *  - tts-text: text visemes paced by speech-synthesis word boundaries — still
 *    text-driven, because the Web Speech API does not expose its audio.
 */
export class SpeechController {
  private text: TextLipSync | null = null
  private textStreaming = false
  private audio: AudioLipSync | null = null
  private audioEl: HTMLAudioElement | null = null
  private mic: { sync: AudioLipSync; stream: MediaStream } | null = null
  private ttsActive = false
  private clock = 0
  source: MouthSource = null
  onSpeechEnd: (() => void) | null = null
  onSpeechStart: ((mode: 'audio' | 'text') => void) | null = null

  // ---- streamed reply text ------------------------------------------------

  beginText(): void {
    this.stopAudio()
    this.text = new TextLipSync()
    this.textStreaming = true
    this.source = 'text'
  }

  pushText(chunk: string): void {
    if (this.source === 'tts-text') return
    if (!this.text) this.beginText()
    this.text!.push(chunk, this.clock)
  }

  /** The reply finished streaming; the mouth keeps going until the plan is spoken. */
  endText(): void {
    this.textStreaming = false
  }

  // ---- text-to-speech -------------------------------------------------------

  speak(text: string, voiceName: string | null, opts: { lang?: string; pitch?: number; rate?: number } = {}): boolean {
    if (!('speechSynthesis' in window) || !text.trim()) return false
    const u = new SpeechSynthesisUtterance(text)
    const voices = speechSynthesis.getVoices()
    // A named voice, else (for Japanese) the first voice for that language.
    const voice =
      (voiceName ? voices.find((v) => v.name === voiceName) : undefined) ??
      (opts.lang ? voices.find((v) => v.lang.replace('_', '-').toLowerCase().startsWith(opts.lang!.slice(0, 2).toLowerCase())) : undefined)
    if (voice) u.voice = voice
    if (opts.lang) u.lang = opts.lang
    u.rate = opts.rate ?? 1.05
    u.pitch = opts.pitch ?? 1.25
    this.stopAudio()
    this.text = new TextLipSync({ charsPerSecond: 15 })
    this.source = 'tts-text'
    this.ttsActive = true
    let boundaries = false
    u.onboundary = (e) => {
      if (e.name !== 'word') return
      boundaries = true
      const word = text.slice(e.charIndex, e.charIndex + (e.charLength || 8))
      this.text?.push(word + ' ', this.clock)
    }
    u.onstart = () => {
      // Engines without boundary events: pace the whole text from the start.
      setTimeout(() => {
        if (!boundaries && this.ttsActive) this.text?.push(text, this.clock)
      }, 400)
    }
    u.onend = u.onerror = () => {
      this.ttsActive = false
      this.text = null
      this.source = null
      this.onSpeechEnd?.()
    }
    speechSynthesis.cancel()
    speechSynthesis.speak(u)
    return true
  }

  // ---- audio file -------------------------------------------------------------

  async playAudio(url: string): Promise<void> {
    this.stopAudio()
    const el = new Audio()
    el.src = url
    this.audioEl = el
    this.audio = AudioLipSync.fromMediaElement(el)
    await this.audio.resume()
    this.source = 'audio-file'
    el.onended = () => {
      this.stopAudio()
      this.onSpeechEnd?.()
    }
    this.onSpeechStart?.('audio')
    await el.play()
  }

  private stopAudio(): void {
    if (this.audioEl) {
      this.audioEl.onended = null
      this.audioEl.pause()
      this.audioEl = null
    }
    this.audio?.dispose()
    this.audio = null
    if (this.source === 'audio-file') this.source = null
  }

  // ---- microphone (VTuber mode) ---------------------------------------------

  async setMicrophone(on: boolean): Promise<string | null> {
    if (!on) {
      this.mic?.sync.dispose()
      this.mic?.stream.getTracks().forEach((t) => t.stop())
      this.mic = null
      return null
    }
    if (this.mic) return null
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false })
      const sync = AudioLipSync.fromStream(stream)
      await sync.resume()
      this.mic = { sync, stream }
      return null
    } catch (e) {
      return `Microphone unavailable: ${(e as Error).message}`
    }
  }

  get micActive(): boolean {
    return !!this.mic
  }

  // ---- per frame --------------------------------------------------------------

  /** Mouth shape for this frame, or null when nothing is driving the mouth. */
  sample(dt: number): MouthShape | null {
    this.clock += dt
    if (this.audio && this.source === 'audio-file') return this.audio.sample(dt)
    if (this.text) {
      const shape = this.text.sample(this.clock)
      if (this.source === 'text' && !this.textStreaming && this.text.isDone(this.clock)) {
        this.text = null
        this.source = null
        this.onSpeechEnd?.()
      }
      return shape
    }
    if (this.mic) {
      const shape = this.mic.sync.sample(dt)
      if (shape.open > 0.04) {
        this.source = 'microphone'
        return shape
      }
      if (this.source === 'microphone') this.source = null
      return null
    }
    return null
  }

  cancel(): void {
    this.stopAudio()
    if (this.ttsActive) speechSynthesis.cancel()
    this.ttsActive = false
    this.text = null
    if (this.source !== 'microphone') this.source = null
  }

  dispose(): void {
    this.cancel()
    void this.setMicrophone(false)
  }
}
