import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, existsSync, statSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { AvatarEvent } from '@shared/events'
import { BridgeServer } from '../src/main/bridgeServer'

const HOOK = join(__dirname, '..', 'hook', 'claude-shojo-hook.cjs')

function http(port: number, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)
    const req = request({ host: '127.0.0.1', port, method, path, headers: { 'content-type': 'application/json', ...headers } }, (res) => {
      let b = ''
      res.on('data', (c) => (b += c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: b }))
    })
    req.on('error', reject)
    req.end(data)
  })
}

function runHook(home: string, payload: string, args: string[] = []): Promise<{ code: number | null; stdout: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [HOOK, ...args], { env: { ...process.env, SHOJO_HOME: home } })
    let stdout = ''
    child.stdout.on('data', (c) => (stdout += c))
    child.on('exit', (code) => resolve({ code, stdout }))
    child.stdin.end(payload)
  })
}

let server: BridgeServer | null = null
afterEach(async () => {
  await server?.stop()
  server = null
})

async function start(includeDetails = true) {
  const home = mkdtempSync(join(tmpdir(), 'shojo-bridge-'))
  const events: AvatarEvent[] = []
  server = new BridgeServer({ port: 0, homeDir: home, onEvents: (e) => events.push(...e), includeToolDetails: () => includeDetails })
  await server.start()
  return { home, events, port: server.port! }
}

describe('BridgeServer', () => {
  it('writes a private bridge.json with the port and token', async () => {
    const { home, port } = await start()
    const info = JSON.parse(readFileSync(join(home, 'bridge.json'), 'utf8'))
    expect(info.port).toBe(port)
    expect(info.token).toHaveLength(64)
    if (process.platform !== 'win32') expect(statSync(join(home, 'bridge.json')).mode & 0o077).toBe(0)
  })

  it('health check needs no token', async () => {
    const { port } = await start()
    expect((await http(port, 'GET', '/v1/health')).status).toBe(200)
  })

  it('rejects missing/wrong tokens, browser origins and foreign Host headers', async () => {
    const { port, events } = await start()
    const payload = { hook_event_name: 'UserPromptSubmit', session_id: 'x' }
    expect((await http(port, 'POST', '/v1/hooks/claude-code', payload)).status).toBe(401)
    expect((await http(port, 'POST', '/v1/hooks/claude-code', payload, { 'x-shojo-token': 'f'.repeat(64) })).status).toBe(401)
    expect((await http(port, 'POST', '/v1/hooks/claude-code', payload, { 'x-shojo-token': server!.authToken, origin: 'https://evil.example' })).status).toBe(403)
    expect((await http(port, 'POST', '/v1/hooks/claude-code', payload, { 'x-shojo-token': server!.authToken, host: 'evil.example' })).status).toBe(403)
    expect(events).toHaveLength(0)
  })

  it('accepts hook payloads with the token and returns an empty 204', async () => {
    const { port, events } = await start()
    const r = await http(port, 'POST', '/v1/hooks/claude-code', { hook_event_name: 'PreToolUse', session_id: 's', tool_name: 'Bash', tool_input: { description: 'Run tests' } }, { 'x-shojo-token': server!.authToken })
    expect(r).toEqual({ status: 204, body: '' })
    expect(events).toEqual([{ type: 'tool.start', source: 'claude-code', sessionId: 's', tool: 'Bash', detail: 'Run tests' }])
  })

  it('honours the privacy setting', async () => {
    const { port, events } = await start(false)
    await http(port, 'POST', '/v1/hooks/claude-code', { hook_event_name: 'PreToolUse', session_id: 's', tool_name: 'Bash', tool_input: { description: 'secret' } }, { 'x-shojo-token': server!.authToken })
    expect(events[0]).not.toHaveProperty('detail', 'secret')
  })

  it('validates generic events', async () => {
    const { port, events } = await start()
    const h = { 'x-shojo-token': server!.authToken }
    expect((await http(port, 'POST', '/v1/events', { type: 'nope' }, h)).status).toBe(400)
    expect((await http(port, 'POST', '/v1/events', '{bad json', h)).status).toBe(400)
    expect((await http(port, 'POST', '/v1/events', [{ type: 'error', message: 'x' }, { type: 'turn.complete' }], h)).status).toBe(204)
    expect(events.map((e) => e.type)).toEqual(['error', 'turn.complete'])
  })

  it('removes bridge.json on stop', async () => {
    const { home } = await start()
    await server!.stop()
    server = null
    expect(existsSync(join(home, 'bridge.json'))).toBe(false)
  })
})

describe('hook relay script (end to end)', () => {
  it('forwards stdin to the bridge, prints nothing, exits 0', async () => {
    const { home, events } = await start()
    const r = await runHook(home, JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'abc' }))
    expect(r).toEqual({ code: 0, stdout: '' })
    expect(events).toEqual([{ type: 'prompt.submitted', source: 'claude-code', sessionId: 'abc' }])
  })

  it('marks events from Codex (relay run with "codex") as Codex', async () => {
    const { home, events } = await start()
    // A real Codex PreToolUse payload shape (codex-rs/hooks/schema/generated/pre-tool-use.command.input.schema.json).
    const payload = { hook_event_name: 'PreToolUse', session_id: 'cx', turn_id: 't1', cwd: '/w', model: 'gpt', permission_mode: 'default', tool_name: 'Bash', tool_use_id: 'u1', tool_input: { command: 'npm test' }, transcript_path: null }
    const r = await runHook(home, JSON.stringify(payload), ['codex'])
    expect(r).toEqual({ code: 0, stdout: '' })
    expect(events).toEqual([{ type: 'tool.start', source: 'codex', sessionId: 'cx', tool: 'Bash', detail: 'npm test' }])
  })

  it('exits 0 silently when the app is not running', async () => {
    const home = mkdtempSync(join(tmpdir(), 'shojo-nobridge-'))
    const t0 = Date.now()
    const r = await runHook(home, JSON.stringify({ hook_event_name: 'Stop' }))
    expect(r).toEqual({ code: 0, stdout: '' })
    expect(Date.now() - t0).toBeLessThan(1500)
  })

  it('exits 0 when the bridge file points at a dead port', async () => {
    const { home } = await start()
    await server!.stop() // removes bridge.json; recreate a stale one
    server = null
    const { writeFileSync } = await import('node:fs')
    writeFileSync(join(home, 'bridge.json'), JSON.stringify({ port: 1, token: 'x', pid: 1, version: 1 }))
    const r = await runHook(home, '{"hook_event_name":"Stop"}')
    expect(r.code).toBe(0)
  })
})
