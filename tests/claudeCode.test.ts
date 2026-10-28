import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { describeToolInput, mapClaudeCodeHook } from '@shared/claudeCode'
import { AvatarStateMachine } from '@shared/stateMachine'

/** Real payloads captured from Claude Code 2.1.312 via the hook relay (sanitized). */
const fixture = JSON.parse(readFileSync(join(__dirname, 'fixtures/claude-code-hooks.json'), 'utf8')) as { events: Array<Record<string, unknown>> }

describe('mapClaudeCodeHook — real captured payloads', () => {
  it('fixture covers a full session', () => {
    expect(fixture.events.map((e) => e.hook_event_name)).toEqual([
      'SessionStart',
      'UserPromptSubmit',
      'PreToolUse',
      'PostToolUse',
      'PreToolUse',
      'PostToolUseFailure',
      'PreToolUse',
      'PostToolUseFailure',
      'Stop',
      'SessionEnd'
    ])
  })

  it('maps every captured event', () => {
    const types = fixture.events.flatMap((e) => mapClaudeCodeHook(e)).map((e) => e.type)
    expect(types).toEqual([
      'session.start',
      'prompt.submitted',
      'tool.start',
      'tool.end',
      'tool.start',
      'tool.end',
      'tool.start',
      'tool.end',
      'turn.complete',
      'session.end'
    ])
  })

  it('drives the state machine through a realistic turn', () => {
    let now = 0
    const m = new AvatarStateMachine({ now: () => now })
    const seen: string[] = []
    for (const payload of fixture.events) {
      for (const ev of mapClaudeCodeHook(payload)) {
        now += 100
        seen.push(m.dispatch(ev).state)
      }
    }
    expect(seen).toEqual(['listening', 'thinking', 'working', 'thinking', 'working', 'thinking', 'working', 'thinking', 'success', 'success'])
  })

  it('extracts a short Bash description and file basenames', () => {
    const pre = fixture.events.find((e) => e.hook_event_name === 'PreToolUse' && e.tool_name === 'Bash')!
    const [ev] = mapClaudeCodeHook(pre)
    expect(ev).toMatchObject({ type: 'tool.start', tool: 'Bash', sessionId: '11111111-2222-3333-4444-555555555555' })
    const read = fixture.events.find((e) => e.hook_event_name === 'PreToolUse' && e.tool_name === 'Read')!
    expect(mapClaudeCodeHook(read)[0]).toMatchObject({ tool: 'Read', detail: 'notes.txt' })
  })

  it('omits details when privacy mode is on', () => {
    const read = fixture.events.find((e) => e.hook_event_name === 'PreToolUse' && e.tool_name === 'Read')!
    expect(mapClaudeCodeHook(read, { includeDetails: false })[0]).not.toHaveProperty('detail', 'notes.txt')
  })
})

describe('mapClaudeCodeHook — events not in the fixture', () => {
  const base = { session_id: 's1' }
  it('PermissionRequest → permission.request', () => {
    expect(mapClaudeCodeHook({ ...base, hook_event_name: 'PermissionRequest', tool_name: 'Bash' })).toEqual([
      { source: 'claude-code', sessionId: 's1', type: 'permission.request', tool: 'Bash' }
    ])
  })
  it('Notification types', () => {
    expect(mapClaudeCodeHook({ ...base, hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' })[0].type).toBe(
      'permission.request'
    )
    expect(mapClaudeCodeHook({ ...base, hook_event_name: 'Notification', notification_type: 'idle_prompt' })[0].type).toBe('waiting.user')
    expect(mapClaudeCodeHook({ ...base, hook_event_name: 'Notification', notification_type: 'auth_success' })).toEqual([])
  })
  it('StopFailure → error', () => {
    const [ev] = mapClaudeCodeHook({ ...base, hook_event_name: 'StopFailure', error_type: 'rate_limit' })
    expect(ev).toMatchObject({ type: 'error' })
    expect((ev as { message: string }).message).toContain('rate_limit')
  })
  it('AskUserQuestion is treated as waiting on the user', () => {
    expect(mapClaudeCodeHook({ ...base, hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion' })[0].type).toBe('permission.request')
  })
  it('ignores junk', () => {
    expect(mapClaudeCodeHook(null)).toEqual([])
    expect(mapClaudeCodeHook('x')).toEqual([])
    expect(mapClaudeCodeHook({ hook_event_name: 'SomethingNew' })).toEqual([])
  })
})

describe('describeToolInput', () => {
  it('summarises tools without leaking long content', () => {
    expect(describeToolInput('Bash', { command: 'x'.repeat(500) })!.length).toBeLessThanOrEqual(48)
    expect(describeToolInput('Edit', { file_path: 'C:\\repo\\src\\index.ts' })).toBe('index.ts')
    expect(describeToolInput('WebFetch', { url: 'https://example.com/a/b?q=secret' })).toBe('example.com')
    expect(describeToolInput('Grep', { pattern: 'TODO' })).toBe('TODO')
    expect(describeToolInput('Unknown', { anything: 1 })).toBeUndefined()
  })
})
