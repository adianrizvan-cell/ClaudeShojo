import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { defaultSettings, mergeSettings, modelConfigFor, parseSettings } from '@shared/settings'
import { SettingsStore } from '../src/main/settingsStore'

describe('settings schema', () => {
  it('has sensible defaults', () => {
    const s = defaultSettings()
    expect(s.avatar).toMatchObject({ visible: true, scale: 1, opacity: 1, alwaysOnTop: true, interaction: 'smart', renderer: 'auto' })
    expect(s.integrations.claudeCode).toMatchObject({ enabled: true, port: 47615, chatPermissionMode: 'default', chatSessionId: null })
    expect(s.integrations.chatBackend).toBe('claudeCode')
    expect(s.avatar).toMatchObject({ snapToCorners: true, showThoughtBubble: true, danceToMusic: false })
    expect(s.integrations.anthropic.enabled).toBe(false)
    expect(s.integrations.anthropic.model).toBe('claude-opus-5-5')
    expect(s.behavior.launchAtStartup).toBe(false)
  })

  it('repairs invalid fields individually instead of discarding the file', () => {
    const s = parseSettings({ avatar: { scale: 99, opacity: 'x', alwaysOnTop: false, interaction: 'nope' }, integrations: { claudeCode: { port: 80 } } })
    expect(s.avatar.scale).toBe(1)
    expect(s.avatar.opacity).toBe(1)
    expect(s.avatar.alwaysOnTop).toBe(false) // valid value kept
    expect(s.avatar.interaction).toBe('smart')
    expect(s.integrations.claudeCode.port).toBe(47615)
  })

  it('handles garbage input', () => {
    expect(parseSettings(null)).toEqual(defaultSettings())
    expect(parseSettings('nope')).toEqual(defaultSettings())
    expect(parseSettings([1, 2])).toEqual(defaultSettings())
  })

  it('deep-merges partial updates', () => {
    const s = mergeSettings(defaultSettings(), { avatar: { scale: 1.5 } })
    expect(s.avatar.scale).toBe(1.5)
    expect(s.avatar.opacity).toBe(1)
    const t = mergeSettings(s, { modelConfigs: { hiyori: { scale: 1.2 } } })
    const u = mergeSettings(t, { modelConfigs: { other: { offsetY: 0.1 } } })
    expect(u.modelConfigs.hiyori.scale).toBe(1.2)
    expect(modelConfigFor(u, 'other').offsetY).toBe(0.1)
    expect(modelConfigFor(u, 'missing').scale).toBe(1)
  })

  it('null replaces values (e.g. clearing the active model)', () => {
    const s = mergeSettings(defaultSettings(), { avatar: { activeModelId: 'abc' } })
    expect(mergeSettings(s, { avatar: { activeModelId: null } }).avatar.activeModelId).toBeNull()
  })
})

describe('SettingsStore', () => {
  it('persists atomically and reloads', () => {
    const dir = mkdtempSync(join(tmpdir(), 'shojo-settings-'))
    const file = join(dir, 'settings.json')
    const a = new SettingsStore(file)
    let changes = 0
    a.on('change', () => changes++)
    a.update({ avatar: { scale: 1.3 } })
    a.update({ avatar: { scale: 1.3 } }) // no-op
    a.flush()
    expect(changes).toBe(1)
    expect(JSON.parse(readFileSync(file, 'utf8')).avatar.scale).toBe(1.3)
    expect(new SettingsStore(file).get().avatar.scale).toBe(1.3)
  })

  it('keeps a copy of a corrupt file and starts from defaults', () => {
    const dir = mkdtempSync(join(tmpdir(), 'shojo-settings-'))
    const file = join(dir, 'settings.json')
    writeFileSync(file, '{ not json')
    const s = new SettingsStore(file)
    expect(s.get()).toEqual(defaultSettings())
    expect(existsSync(`${file}.corrupt`)).toBe(true)
  })
})
