import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Anthropic from '@anthropic-ai/sdk'
import { describe, expect, it } from 'vitest'
import { defaultSettings } from '@shared/settings'
import type { AvatarEvent } from '@shared/events'
import { ChatService, describeApiError, type ClientFactory } from '../src/main/chatService'
import { SecretStore, type Encryptor } from '../src/main/secrets'

/** Fake streaming client implementing the subset of the SDK the service uses. */
function fakeClient(chunks: string[], opts: { stopReason?: string; fail?: unknown } = {}) {
  const calls: Array<Record<string, unknown>> = []
  const factory: ClientFactory = () =>
    ({
      beta: {
        messages: {
          stream(params: Record<string, unknown>) {
            calls.push(params)
            if (opts.fail) throw opts.fail
            return {
              async *[Symbol.asyncIterator]() {
                for (const t of chunks) yield { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } }
              },
              async finalMessage() {
                return { content: [{ type: 'text', text: chunks.join('') }], stop_reason: opts.stopReason ?? 'end_turn' }
              }
            }
          }
        }
      }
    }) as unknown as Pick<Anthropic, 'beta'>
  return { factory, calls }
}

function makeService(factory: ClientFactory, enabled = true, key: string | null = 'sk-test') {
  const cfg = { ...defaultSettings().integrations.anthropic, enabled }
  const svc = new ChatService(() => key, () => cfg, factory)
  const avatar: AvatarEvent['type'][] = []
  svc.on('avatar', (e) => avatar.push(e.type))
  return { svc, avatar }
}

describe('ChatService', () => {
  it('streams a reply and drives the avatar', async () => {
    const { factory, calls } = fakeClient(['Hel', 'lo!'])
    const { svc, avatar } = makeService(factory)
    const deltas: string[] = []
    svc.on('delta', (d) => deltas.push(d.text))
    await svc.send('Hi')
    expect(deltas).toEqual(['Hel', 'lo!'])
    expect(svc.snapshot().messages.map((m) => [m.role, m.text])).toEqual([
      ['user', 'Hi'],
      ['assistant', 'Hello!']
    ])
    expect(avatar).toEqual(['prompt.submitted', 'speech.start', 'turn.complete'])
    // Request shape: default model, effort, server-side refusal fallback, system prompt
    expect(calls[0]).toMatchObject({ model: 'claude-opus-5-5', output_config: { effort: 'low' }, fallbacks: 'default', betas: ['server-side-fallback-2026-07-01'] })
    expect(calls[0]).not.toHaveProperty('temperature')
    expect(calls[0]).not.toHaveProperty('thinking')
  })

  it('keeps multi-turn history with full assistant content', async () => {
    const { factory, calls } = fakeClient(['ok'])
    const { svc } = makeService(factory)
    await svc.send('one')
    await svc.send('two')
    const msgs = calls[1].messages as Array<{ role: string }>
    expect(msgs.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
  })

  it('refuses when disabled or no key', async () => {
    await expect(makeService(fakeClient([]).factory, false).svc.send('x')).rejects.toThrow(/disabled/)
    await expect(makeService(fakeClient([]).factory, true, null).svc.send('x')).rejects.toThrow(/API key/)
  })

  it('reports API errors as friendly messages and keeps history valid', async () => {
    const err = new Anthropic.AuthenticationError(401, { type: 'error', error: { type: 'authentication_error', message: 'bad key' } }, 'bad key', new Headers())
    const { factory } = fakeClient([], { fail: err })
    const { svc, avatar } = makeService(factory)
    await svc.send('Hi')
    const snap = svc.snapshot()
    expect(snap.status).toMatchObject({ phase: 'error' })
    expect(snap.messages.at(-1)).toMatchObject({ error: true })
    expect(snap.messages.at(-1)!.text).toMatch(/401/)
    expect(avatar).toContain('error')
    // a following successful turn must not include the failed user message
    const ok = fakeClient(['fine'])
    const svc2 = new ChatService(() => 'k', () => ({ ...defaultSettings().integrations.anthropic, enabled: true }), ok.factory)
    await svc2.send('a')
    expect((ok.calls[0].messages as unknown[]).length).toBe(1)
  })

  it('handles refusals', async () => {
    const { factory } = fakeClient([], { stopReason: 'refusal' })
    const { svc } = makeService(factory)
    await svc.send('x')
    expect(svc.snapshot().messages.at(-1)!.text).toMatch(/can’t help/)
  })

  it('describeApiError covers the common classes', () => {
    expect(describeApiError(new Anthropic.RateLimitError(429, undefined, 'slow down', new Headers()))).toMatch(/429/)
    expect(describeApiError(new Anthropic.APIConnectionError({ message: 'offline' }))).toMatch(/reach/)
    expect(describeApiError(new Error('x'))).toBe('x')
  })
})

describe('SecretStore', () => {
  const fakeEnc = (available: boolean): Encryptor => ({
    isEncryptionAvailable: () => available,
    encryptString: (s) => Buffer.from(Buffer.from(`enc:${s}`).map((b) => b ^ 0x5a)),
    decryptString: (b) => Buffer.from(b.map((x) => x ^ 0x5a)).toString().replace(/^enc:/, '')
  })

  it('persists encrypted keys, never plain text', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'shojo-sec-')), 'secrets.json')
    const s = new SecretStore(file, fakeEnc(true), {})
    expect(s.status().configured).toBe(false)
    s.setApiKey('  sk-ant-123  ', true)
    expect(readFileSync(file, 'utf8')).not.toContain('sk-ant-123')
    expect(new SecretStore(file, fakeEnc(true), {}).getApiKey()).toBe('sk-ant-123')
    expect(s.status()).toMatchObject({ configured: true, source: 'stored' })
    s.clear()
    expect(s.getApiKey()).toBeNull()
  })

  it('falls back to session-only without OS encryption', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'shojo-sec-')), 'secrets.json')
    const s = new SecretStore(file, fakeEnc(false), {})
    expect(s.setApiKey('sk-x', true).source).toBe('session')
    expect(() => readFileSync(file)).toThrow()
  })

  it('uses ANTHROPIC_API_KEY from the environment', () => {
    const s = new SecretStore('/nonexistent/secrets.json', fakeEnc(true), { ANTHROPIC_API_KEY: 'sk-env' })
    expect(s.getApiKey()).toBe('sk-env')
    expect(s.status().source).toBe('environment')
  })

  it('rejects malformed keys', () => {
    const s = new SecretStore('/nonexistent/x.json', fakeEnc(true), {})
    expect(() => s.setApiKey('   ', false)).toThrow()
    expect(() => s.setApiKey('a b', false)).toThrow()
  })
})
