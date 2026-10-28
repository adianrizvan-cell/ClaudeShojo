/**
 * TEXT-DRIVEN mouth animation. This is an approximation generated from the
 * characters of a reply. It is not audio lip sync and the UI labels it as such.
 * Audio-driven lip sync lives in the renderer (audioLipSync.ts).
 */

export type Vowel = 'A' | 'I' | 'U' | 'E' | 'O'

export interface MouthShape {
  open: number // 0..1
  form: number // -1..1
  A: number
  I: number
  U: number
  E: number
  O: number
}

export const CLOSED_MOUTH: MouthShape = { open: 0, form: 0, A: 0, I: 0, U: 0, E: 0, O: 0 }

interface Viseme {
  start: number // seconds
  duration: number
  vowel: Vowel | null // null = closed/consonant
  open: number
}

const VOWEL_OPEN: Record<Vowel, number> = { A: 0.95, I: 0.45, U: 0.4, E: 0.65, O: 0.8 }
const VOWEL_FORM: Record<Vowel, number> = { A: 0.2, I: 0.7, U: -0.5, E: 0.5, O: -0.3 }

function vowelFor(ch: string): Vowel | null | 'pause' | 'skip' {
  const c = ch.toLowerCase()
  if ('aáàâä'.includes(c)) return 'A'
  if ('eéèêë'.includes(c)) return 'E'
  if ('iíìîïy'.includes(c)) return 'I'
  if ('oóòôö'.includes(c)) return 'O'
  if ('uúùûüw'.includes(c)) return 'U'
  if ('.!?;:\n…'.includes(c)) return 'pause'
  if (',—–'.includes(c)) return 'pause'
  if (/\s/.test(c)) return 'skip'
  if ('mbp'.includes(c)) return null // bilabials close the lips
  if (/[a-z]/.test(c)) return null
  if (/\p{L}/u.test(c)) return 'A' // other scripts: generic open shape per character
  return 'skip'
}

export interface TextLipSyncOptions {
  /** Speaking rate in characters per second (≈ 14 for natural English). */
  charsPerSecond?: number
}

/**
 * Incremental planner: push streamed text as it arrives, sample by elapsed time.
 * Timing restarts automatically if sampling falls far behind the plan.
 */
export class TextLipSync {
  private visemes: Viseme[] = []
  private cursor = 0 // seconds: end of the plan
  private readonly charDur: number

  constructor(opts: TextLipSyncOptions = {}) {
    this.charDur = 1 / Math.max(4, opts.charsPerSecond ?? 14)
  }

  /** Total planned duration in seconds. */
  get duration(): number {
    return this.cursor
  }

  push(text: string, now: number): void {
    // Never schedule in the past: if the stream stalled, resume from now.
    if (this.cursor < now) this.cursor = now
    for (const ch of text) {
      const v = vowelFor(ch)
      if (v === 'skip') {
        this.cursor += this.charDur * 0.6
        continue
      }
      if (v === 'pause') {
        this.visemes.push({ start: this.cursor, duration: this.charDur * 4, vowel: null, open: 0 })
        this.cursor += this.charDur * 4
        continue
      }
      this.visemes.push({
        start: this.cursor,
        duration: this.charDur,
        vowel: v,
        open: v ? VOWEL_OPEN[v] : 0.12
      })
      this.cursor += this.charDur
    }
  }

  /** True once `t` is past the end of everything pushed so far. */
  isDone(t: number): boolean {
    return t >= this.cursor
  }

  sample(t: number): MouthShape {
    // Drop visemes that are fully in the past (keep one for interpolation).
    while (this.visemes.length > 1 && this.visemes[1].start + this.visemes[1].duration < t) this.visemes.shift()
    const cur = this.visemes.find((v) => t >= v.start && t < v.start + v.duration)
    if (!cur) return { ...CLOSED_MOUTH }
    // Ease in/out within each viseme so the mouth doesn't snap.
    const p = (t - cur.start) / cur.duration
    const env = Math.sin(Math.PI * Math.min(1, Math.max(0, p)))
    const open = cur.open * (0.55 + 0.45 * env)
    const shape: MouthShape = { ...CLOSED_MOUTH, open }
    if (cur.vowel) {
      shape.form = VOWEL_FORM[cur.vowel]
      shape[cur.vowel] = 0.6 + 0.4 * env
    }
    return shape
  }

  reset(): void {
    this.visemes = []
    this.cursor = 0
  }
}
