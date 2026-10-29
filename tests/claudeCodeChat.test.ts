import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { LineBuffer, parseClaudeStreamLine, toolDetail } from '@shared/claudeStream'
import { defaultSettings } from '@shared/settings'
import type { AvatarEvent } from '@shared/events'
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { buildClaudeArgs, chatTarget, ClaudeCodeChat, latestClaudeSession, type ClaudeSession, type Spawner } from '../src/main/claudeCodeChat'

const FIXTURE = readFileSync(join(import.meta.dirname, 'fixtures/claude-print-stream.jsonl'), 'utf8')

describe('Claude Code stream-json parsing (real output)', () => {
  const events = FIXTURE.split('\n').filter(Boolean).flatMap(parseClaudeStreamLine)
  it('finds the session, the streamed text and the result', () => {
    expect(events[0]).toEqual({ kind: 'init', sessionId: 'SESSION', model: 'claude-haiku-5-5' })
    const text = events.filter((e) => e.kind === 'text').map((e) => (e as { text: string }).text).join('')
    expect(text).toBe('Hi there, friendly fellow human!')
    expect(events.at(-1)).toMatchObject({ kind: 'result', ok: true, text: 'Hi there, friendly fellow human!', sessionId: 'SESSION', denied: [] })
  })

  it('reports tool calls, results and permission denials', () => {
    const tool = JSON.stringify({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/a/b/notes.md' } }] } })
    expect(parseClaudeStreamLine(tool)).toEqual([{ kind: 'toolStart', id: 't1', tool: 'Read', detail: 'notes.md' }])
    const done = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true }] } })
    expect(parseClaudeStreamLine(done)).toEqual([{ kind: 'toolEnd', id: 't1', ok: false }])
    const res = JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'ok', permission_denials: [{ tool_name: 'Bash' }] })
    expect(parseClaudeStreamLine(res)).toEqual([{ kind: 'result', ok: true, text: 'ok', sessionId: undefined, denied: ['Bash'] }])
    // subagent chatter stays out of the bubble
    expect(parseClaudeStreamLine(JSON.stringify({ type: 'stream_event', parent_tool_use_id: 'x', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'hi' } } }))).toEqual([])
    expect(parseClaudeStreamLine('not json')).toEqual([])
    expect(toolDetail({ command: 'npm test', description: 'Run the tests' })).toBe('Run the tests')
  })

  it('splits chunked output into lines', () => {
    const b = new LineBuffer()
    expect(b.push('{"a":1}\n{"b"')).toEqual(['{"a":1}'])
    expect(b.push(':2}\n')).toEqual(['{"b":2}'])
    expect(b.push('{"c":3}')).toEqual([])
    expect(b.flush()).toEqual(['{"c":3}'])
  })
})

function fakeClaude(output: string, opts: { exitCode?: number; stderr?: string } = {}): { spawner: Spawner; calls: Array<{ args: string[]; stdin: string; cwd: string }> } {
  const calls: Array<{ args: string[]; stdin: string; cwd: string }> = []
  const spawner: Spawner = (_cmd, args, o) => {
    const child = new EventEmitter() as unknown as ReturnType<Spawner>
    const stdin = new PassThrough()
    const stdout = new PassThrough()
    const stderr = new PassThrough()
    Object.assign(child, { stdin, stdout, stderr, kill: () => true })
    const call = { args, stdin: '', cwd: o.cwd }
    calls.push(call)
    stdin.on('data', (d) => (call.stdin += d))
    stdin.on('finish', () => {
      // deliver in awkward chunks, like a real pipe
      for (let i = 0; i < output.length; i += 37) stdout.write(output.slice(i, i + 37))
      if (opts.stderr) stderr.write(opts.stderr)
      stdout.end()
      stderr.end()
      setTimeout(() => (child as unknown as EventEmitter).emit('close', opts.exitCode ?? 0), 5)
    })
    return child
  }
  return { spawner, calls }
}

function setup(
  output: string,
  opts: { exitCode?: number; stderr?: string; cliPath?: string | null; sessionId?: string | null; latest?: ClaudeSession | null; target?: 'latest' | 'own' } = {}
) {
  const cfg = { ...defaultSettings().integrations.claudeCode, chatSessionId: opts.sessionId ?? null, chatTarget: opts.target ?? 'latest' }
  const saved: Array<string | null> = []
  const { spawner, calls } = fakeClaude(output, opts)
  const chat = new ClaudeCodeChat(
    () => cfg,
    (id) => {
      saved.push(id)
      cfg.chatSessionId = id
    },
    async () => ({ path: opts.cliPath === undefined ? '/usr/local/bin/claude' : opts.cliPath, env: {} }),
    spawner,
    () => opts.latest ?? null
  )
  const avatar: AvatarEvent[] = []
  chat.on('avatar', (e) => avatar.push(e))
  return { chat, cfg, saved, calls, avatar }
}

describe('ClaudeCodeChat', () => {
  it('sends the prompt on stdin, streams the reply and remembers the session', async () => {
    const t = setup(FIXTURE)
    await t.chat.send('Say hi')
    expect(t.calls[0].stdin).toBe('Say hi')
    expect(t.calls[0].args).toContain('--include-partial-messages')
    expect(t.calls[0].args).not.toContain('--resume')
    const { messages, status } = t.chat.snapshot()
    expect(messages.map((m) => [m.role, m.text])).toEqual([
      ['user', 'Say hi'],
      ['assistant', 'Hi there, friendly fellow human!']
    ])
    expect(status).toEqual({ phase: 'idle' })
    expect(t.saved).toContain('SESSION')
    expect(t.avatar.map((e) => e.type)).toEqual(['prompt.submitted', 'speech.start', 'turn.complete'])

    // the next message continues the same Claude Code session
    await t.chat.send('And again')
    expect(t.calls[1].args.slice(-2)).toEqual(['--resume', 'SESSION'])
  })

  it('explains a missing claude command', async () => {
    const t = setup('', { cliPath: null })
    await t.chat.send('hello')
    expect(t.chat.snapshot().status).toMatchObject({ phase: 'error' })
    expect(t.chat.snapshot().messages.at(-1)?.text).toMatch(/not found/)
    expect(t.avatar.at(-1)?.type).toBe('error')
  })

  it('reports Claude Code errors and forgets a session that no longer exists', async () => {
    const t = setup('', { exitCode: 1, stderr: 'Error: No conversation found with session ID: old\n', sessionId: 'old' })
    await t.chat.send('hello')
    expect(t.chat.snapshot().messages.at(-1)).toMatchObject({ error: true, text: expect.stringMatching(/No conversation found/) })
    expect(t.cfg.chatSessionId).toBeNull()
  })

  it('says when a tool was blocked by the permission mode', async () => {
    const out = [
      JSON.stringify({ type: 'system', subtype: 'init', session_id: 'S2' }),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'a', name: 'Bash', input: { command: 'ls' } }] } }),
      JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a', is_error: true }] } }),
      JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'I could not list the files.', session_id: 'S2', permission_denials: [{ tool_name: 'Bash' }] })
    ].join('\n')
    const t = setup(out + '\n')
    await t.chat.send('list files')
    expect(t.avatar.map((e) => e.type)).toEqual(['prompt.submitted', 'tool.start', 'tool.end', 'speech.start', 'turn.complete'])
    expect(t.chat.snapshot().messages.at(-1)?.text).toMatch(/permission for Bash/)
  })

  it('passes the chosen permission mode and model', () => {
    const cfg = { ...defaultSettings().integrations.claudeCode, chatPermissionMode: 'acceptEdits' as const, chatModel: 'sonnet' }
    const args = buildClaudeArgs(cfg)
    expect(args).toEqual(expect.arrayContaining(['--permission-mode', 'acceptEdits', '--model', 'sonnet', '--name', 'Claude Shojo']))
  })
})

describe('sending to your most recent Claude Code session', () => {
  function fakeConfig(): string {
    const dir = mkdtempSync(join(tmpdir(), 'shojo-claude-config-'))
    const write = (project: string, id: string, cwd: string, age: number): void => {
      mkdirSync(join(dir, 'projects', project), { recursive: true })
      const f = join(dir, 'projects', project, `${id}.jsonl`)
      writeFileSync(f, [JSON.stringify({ type: 'queue-operation', sessionId: id }), JSON.stringify({ type: 'user', cwd, sessionId: id })].join('\n') + '\n')
      const t = Date.now() / 1000 - age
      utimesSync(f, t, t)
    }
    write('-Users-me-blog', 'old-session', '/Users/me/blog', 3600)
    write('-Users-me-app', 'new-session', tmpdir(), 60)
    mkdirSync(join(dir, 'projects', '-Users-me-app', 'new-session', 'subagents'), { recursive: true })
    return dir
  }

  it('finds the newest session and the folder it runs in', () => {
    expect(latestClaudeSession(fakeConfig())).toMatchObject({ sessionId: 'new-session', cwd: tmpdir() })
    expect(latestClaudeSession(join(tmpdir(), 'no-such-claude'))).toBeNull()
  })

  it('continues it in its own folder; her own session or a new one when asked', () => {
    const cfg = { ...defaultSettings().integrations.claudeCode, chatSessionId: 'hers' }
    const latest = { sessionId: 'new-session', cwd: tmpdir(), updatedAt: 0 }
    expect(chatTarget(cfg, latest)).toEqual({ resume: 'new-session', cwd: tmpdir() })
    expect(chatTarget({ ...cfg, chatTarget: 'own' }, latest).resume).toBe('hers')
    expect(chatTarget(cfg, latest, true).resume).toBeNull()
    expect(chatTarget(cfg, null).resume).toBe('hers')
  })

  it('sends the message there, and "New chat" starts a fresh session', async () => {
    const t = setup(FIXTURE, { latest: { sessionId: 'terminal-session', cwd: tmpdir(), updatedAt: 0 } })
    await t.chat.send('hi')
    expect(t.calls[0].args.slice(-2)).toEqual(['--resume', 'terminal-session'])
    expect(t.calls[0].cwd).toBe(tmpdir())
    t.chat.reset()
    await t.chat.send('start over')
    expect(t.calls[1].args).not.toContain('--resume')
    expect(t.calls[1].args).toContain('--name')
  })
})
