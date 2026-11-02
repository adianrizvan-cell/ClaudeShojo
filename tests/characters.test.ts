import { describe, expect, it } from 'vitest'
import { characterById, resolveCharacter } from '@shared/characters'
import { emoteForTool } from '@shared/emotes'
import { defaultSettings, parseSettings } from '@shared/settings'

describe('characters', () => {
  it('follows the agent heard from last, unless one is chosen', () => {
    const both = new Set(['claude', 'codex'] as const)
    expect(resolveCharacter('auto', null, both)).toBe('claude')
    expect(resolveCharacter('auto', 'codex', both)).toBe('codex')
    expect(resolveCharacter('auto', 'claude-code', both)).toBe('claude')
    expect(resolveCharacter('claude', 'codex', both)).toBe('claude')
    expect(resolveCharacter('codex', 'claude-code', both)).toBe('codex')
    expect(characterById('codex')).toMatchObject({ name: 'Codex-chan', agent: 'codex', modelId: 'codex-chan' })
  })

  it('has a character setting that defaults to following the agent', () => {
    expect(defaultSettings().avatar.character).toBe('auto')
    expect(parseSettings({ avatar: { character: 'codex' } }).avatar.character).toBe('codex')
    expect(parseSettings({ avatar: { character: 'gemini' } }).avatar.character).toBe('auto')
  })

  it('knows Codex\'s tool names', () => {
    expect(emoteForTool('apply_patch')).toBe('editing')
    expect(emoteForTool('Bash')).toBe('running')
    expect(emoteForTool('web_search')).toBe('web')
    expect(emoteForTool('read_file')).toBe('reading')
  })
})
