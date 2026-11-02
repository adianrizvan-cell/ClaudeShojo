import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { CharacterPacks, parseManifest, safeName } from '../src/main/characterPacks'
import { resolveCharacter } from '@shared/characters'

const enc = (s: string): Uint8Array => new TextEncoder().encode(s)
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
const manifest = { format: 1, id: 'codex', name: 'Codex-chan', version: '1.0.0', sticker: 'sticker.png', model: 'model/codex.model3.json' }
const goodPack = (): Uint8Array =>
  zipSync({
    'manifest.json': enc(JSON.stringify(manifest)),
    'sticker.png': png,
    'emotes/thinking/01.png': png,
    'model/codex.model3.json': enc('{}'),
    'model/codex.moc3': png,
    '__MACOSX/._sticker.png': png
  })

describe('character packs', () => {
  it('installs a pack into its own folder and lists it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'shojo-packs-'))
    const packs = new CharacterPacks(dir)
    expect(packs.installed()).toEqual([])
    const m = packs.install(goodPack())
    expect(m).toMatchObject({ id: 'codex', name: 'Codex-chan', version: '1.0.0' })
    expect(packs.installed().map((p) => p.id)).toEqual(['codex'])
    expect(readFileSync(join(dir, 'codex', 'emotes/thinking/01.png'))).toEqual(Buffer.from(png))
    expect(existsSync(join(dir, 'codex', '__MACOSX'))).toBe(false)
    expect(packs.resolve('/codex/sticker.png')).toBe(join(dir, 'codex', 'sticker.png'))
    expect(packs.resolve('/codex/../../etc/passwd')).toBeNull()
    packs.remove('codex')
    expect(packs.installed()).toEqual([])
  })

  it('refuses anything that could write outside its folder or isn’t a pack', () => {
    const packs = new CharacterPacks(mkdtempSync(join(tmpdir(), 'shojo-packs-')))
    const withFile = (name: string, bytes = png) => zipSync({ 'manifest.json': enc(JSON.stringify(manifest)), 'sticker.png': png, 'model/codex.model3.json': enc('{}'), [name]: bytes })
    expect(() => packs.install(withFile('../evil.png'))).toThrow(/shouldn/)
    expect(() => packs.install(withFile('/abs.png'))).toThrow(/shouldn/)
    expect(() => packs.install(withFile('a\\..\\b.png'))).toThrow(/shouldn/)
    expect(() => packs.install(withFile('run.sh'))).toThrow(/shouldn/)
    expect(() => packs.install(withFile('lib.dylib'))).toThrow(/shouldn/)
    expect(() => packs.install(enc('not a zip'))).toThrow()
    expect(() => packs.install(zipSync({ 'readme.txt': enc('hi') }))).toThrow(/manifest/)
    expect(() => packs.install(zipSync({ 'manifest.json': enc(JSON.stringify({ ...manifest, id: 'gemini' })) }))).toThrow(/doesn't know/)
    expect(() => packs.install(zipSync({ 'manifest.json': enc(JSON.stringify(manifest)) }))).toThrow(/missing/)
    expect(packs.installed()).toEqual([])
  })

  it('checks the manifest and entry names', () => {
    expect(() => parseManifest({ ...manifest, format: 2 })).toThrow(/newer/)
    expect(() => parseManifest({ ...manifest, model: '../x' })).toThrow(/model/)
    expect(() => parseManifest({ ...manifest, model: undefined, sticker: undefined })).toThrow(/neither/)
    expect(safeName('emotes/thinking/01.png')).toBe(true)
    for (const n of ['../a', 'a/../b', '/a', 'C:/a', 'a%2e', 'a\\b', './a', '']) expect(safeName(n), n).toBe(false)
  })

  it('without her pack, Codex events and the Codex choice show Claude-chan', () => {
    expect(resolveCharacter('auto', 'codex')).toBe('claude')
    expect(resolveCharacter('codex', null)).toBe('claude')
    expect(resolveCharacter('auto', 'codex', new Set(['claude', 'codex']))).toBe('codex')
  })
})
