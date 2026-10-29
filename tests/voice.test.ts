import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { displayText, JA_VOICE_PROMPT, splitSpoken, textToSpeak } from '@shared/voice'
import { defaultSettings } from '@shared/settings'
import { buildClaudeArgs } from '../src/main/claudeCodeChat'
import { Voicevox } from '../src/main/voicevox'

describe('Japanese voice line', () => {
  const reply = 'Fixed it! All 12 tests pass now.\n[ja] 直したよ！テストは全部通ったよ〜！'
  it('keeps it out of the bubble and gives it to the voice', () => {
    expect(splitSpoken(reply)).toEqual({ display: 'Fixed it! All 12 tests pass now.', spoken: '直したよ！テストは全部通ったよ〜！' })
    expect(textToSpeak(reply, 'ja')).toBe('直したよ！テストは全部通ったよ〜！')
    expect(textToSpeak(reply, 'same')).toBe('Fixed it! All 12 tests pass now.')
  })
  it('never shows a half-arrived marker while streaming', () => {
    expect(displayText('Fixed it!\n[')).toBe('Fixed it!')
    expect(displayText('Fixed it!\n[j')).toBe('Fixed it!')
    expect(displayText('Fixed it!\n[ja] 直')).toBe('Fixed it!')
    expect(displayText('An array: a[0]')).toBe('An array: a[0]')
  })
  it('reads a reply without the Japanese line, minus code and links', () => {
    expect(textToSpeak('Run `npm test` then see https://example.com\n```js\nx()\n```\nDone', 'ja')).toBe('Run npm test then see \n \nDone')
  })
  it('asks Claude for the line only when told to', () => {
    const cfg = defaultSettings().integrations.claudeCode
    const sys = (args: string[]): string => args[args.indexOf('--append-system-prompt') + 1]
    expect(sys(buildClaudeArgs(cfg, null))).not.toContain('[ja]')
    expect(sys(buildClaudeArgs(cfg, null, JA_VOICE_PROMPT))).toContain('[ja]')
  })
})

describe('VOICEVOX client (against a stand-in engine)', () => {
  const seen: Array<{ method: string; path: string; body: string }> = []
  let base = ''
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (d) => (body += d))
    req.on('end', () => {
      const u = new URL(req.url!, 'http://x')
      seen.push({ method: req.method!, path: u.pathname + u.search, body })
      if (u.pathname === '/version') return res.end('"0.21.1"')
      if (u.pathname === '/speakers')
        return res.end(JSON.stringify([{ name: '春日部つむぎ', styles: [{ name: 'ノーマル', id: 8, type: 'talk' }, { name: '歌', id: 99, type: 'sing' }] }]))
      if (u.pathname === '/audio_query') return res.end(JSON.stringify({ accent_phrases: [], speedScale: 1, pitchScale: 0, kana: u.searchParams.get('text') }))
      if (u.pathname === '/synthesis') {
        res.setHeader('Content-Type', 'audio/wav')
        return res.end(Buffer.from('RIFF....WAVEfmt '))
      }
      res.statusCode = 404
      res.end()
    })
  })
  beforeAll(() => new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r())))
  beforeAll(() => {
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(() => new Promise<void>((r) => server.close(() => r())))

  it('reports the version, lists talking voices, and synthesizes with our speed and pitch', async () => {
    const vv = new Voicevox(base)
    expect(await vv.version()).toBe('0.21.1')
    expect(await vv.styles()).toEqual([{ id: 8, name: '春日部つむぎ (ノーマル)' }])
    const wav = await vv.synthesize('こんにちは', { speaker: 8, speed: 1.1, pitch: 0.04 })
    expect(wav.subarray(0, 4).toString()).toBe('RIFF')
    const q = seen.find((s) => s.path.startsWith('/audio_query'))!
    expect(q.method).toBe('POST')
    expect(decodeURIComponent(q.path)).toContain('text=こんにちは')
    const syn = seen.find((s) => s.path.startsWith('/synthesis'))!
    expect(syn.path).toContain('speaker=8')
    expect(JSON.parse(syn.body)).toMatchObject({ speedScale: 1.1, pitchScale: 0.04 })
  })

  it('says when VOICEVOX is not running', async () => {
    expect(await new Voicevox('http://127.0.0.1:9').version()).toBeNull()
  })
})
