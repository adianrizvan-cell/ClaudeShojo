import { describe, expect, it } from 'vitest'
import { emoteFor, emoteForTool, EMOTE_FALLBACK, EMOTE_KEYS } from '@shared/emotes'
import { autoMapExpressions } from '@shared/live2dParams'

describe('thought-bubble emotes', () => {
  it('picks an emote for what Claude Code is doing', () => {
    expect(emoteFor({ state: 'thinking', sleepy: false })).toBe('thinking')
    expect(emoteFor({ state: 'working', sleepy: false, tool: 'Edit' })).toBe('editing')
    expect(emoteFor({ state: 'working', sleepy: false, tool: 'Bash' })).toBe('running')
    expect(emoteFor({ state: 'waitingApproval', sleepy: false, tool: 'Bash' })).toBe('waiting')
    expect(emoteFor({ state: 'idle', sleepy: true })).toBe('sleepy')
    expect(emoteFor({ state: 'idle', sleepy: false })).toBeNull()
    expect(emoteFor({ state: 'idle', sleepy: false }, true)).toBe('music')
    expect(emoteFor({ state: 'speaking', sleepy: false })).toBeNull()
  })

  it('maps Claude Code tools to emote folders', () => {
    expect(['Read', 'Write', 'MultiEdit', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'Task', 'mcp__github__get_me'].map(emoteForTool)).toEqual([
      'reading', 'editing', 'editing', 'searching', 'searching', 'web', 'web', 'working', 'working'
    ])
    for (const k of EMOTE_KEYS) expect(EMOTE_FALLBACK[k].length).toBeGreaterThan(0)
  })

  it("maps her model's expressions onto the app's", () => {
    const hers = ['Smile', 'Sad', 'Angry', 'Surprised', 'Shy', 'Sleepy', 'Gloomy']
    expect(autoMapExpressions(hers)).toEqual({ smile: 'Smile', surprised: 'Surprised', sleepy: 'Sleepy', error: 'Sad', worried: 'Shy' })
  })
})
