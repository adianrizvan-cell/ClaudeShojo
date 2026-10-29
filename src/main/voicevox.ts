/**
 * VOICEVOX (https://voicevox.hiroshiba.jp/): a free Japanese text-to-speech app with
 * anime-style voices. Its engine runs on the user's computer and serves an HTTP API on
 * 127.0.0.1:50021 while the app is open. Each character has its own terms: public
 * use needs a credit such as "VOICEVOX:春日部つむぎ".
 */

export interface VoicevoxStyle {
  id: number
  /** "Character (style)", e.g. "春日部つむぎ (ノーマル)". */
  name: string
}

export interface VoicevoxOptions {
  speaker: number
  /** 0.5–2, 1 = normal. */
  speed: number
  /** -0.15–0.15, 0 = normal. */
  pitch: number
}

type Fetch = typeof fetch

export class Voicevox {
  constructor(
    private readonly baseUrl: string,
    private readonly fetchFn: Fetch = fetch
  ) {}

  private url(path: string, params: Record<string, string | number> = {}): string {
    const u = new URL(path, this.baseUrl.endsWith('/') ? this.baseUrl : `${this.baseUrl}/`)
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v))
    return u.toString()
  }

  /** The engine's version, or null if VOICEVOX isn't running. */
  async version(): Promise<string | null> {
    try {
      const r = await this.fetchFn(this.url('version'), { signal: AbortSignal.timeout(1500) })
      return r.ok ? String(await r.json()) : null
    } catch {
      return null
    }
  }

  async styles(): Promise<VoicevoxStyle[]> {
    const r = await this.fetchFn(this.url('speakers'), { signal: AbortSignal.timeout(5000) })
    if (!r.ok) throw new Error(`VOICEVOX /speakers: HTTP ${r.status}`)
    const speakers = (await r.json()) as Array<{ name: string; styles: Array<{ name: string; id: number; type?: string }> }>
    return speakers.flatMap((s) => s.styles.filter((st) => !st.type || st.type === 'talk').map((st) => ({ id: st.id, name: `${s.name} (${st.name})` })))
  }

  /** WAV audio of `text` spoken by the chosen voice. */
  async synthesize(text: string, opts: VoicevoxOptions): Promise<Buffer> {
    const q = await this.fetchFn(this.url('audio_query', { text, speaker: opts.speaker }), { method: 'POST', signal: AbortSignal.timeout(20_000) })
    if (!q.ok) throw new Error(`VOICEVOX audio_query: HTTP ${q.status}`)
    const query = (await q.json()) as Record<string, unknown>
    query.speedScale = opts.speed
    query.pitchScale = opts.pitch
    const s = await this.fetchFn(this.url('synthesis', { speaker: opts.speaker }), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'audio/wav' },
      body: JSON.stringify(query),
      signal: AbortSignal.timeout(60_000)
    })
    if (!s.ok) throw new Error(`VOICEVOX synthesis: HTTP ${s.status}`)
    return Buffer.from(await s.arrayBuffer())
  }
}
