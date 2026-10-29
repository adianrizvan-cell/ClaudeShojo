import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isSafeRelativePath, validateModel3Json } from '@shared/model3'
import { ModelLibrary } from '../src/main/modelLibrary'
import { resolveInside } from '../src/main/paths'

const MODEL3 = {
  Version: 3,
  FileReferences: {
    Moc: 'Claude.moc3',
    Textures: ['Claude.4096/texture_00.png'],
    Physics: 'Claude.physics3.json',
    Expressions: [
      { Name: 'Smile', File: 'exp/smile.exp3.json' },
      { Name: 'Thinking', File: 'exp/think.exp3.json' }
    ],
    Motions: { Idle: [{ File: 'motion/idle.motion3.json' }], TapBody: [{ File: 'motion/tap.motion3.json', Sound: 'sound/tap.wav' }] }
  },
  Groups: [
    { Target: 'Parameter', Name: 'EyeBlink', Ids: ['ParamEyeLOpen', 'ParamEyeROpen'] },
    { Target: 'Parameter', Name: 'LipSync', Ids: ['ParamMouthOpenY'] }
  ]
}

function writeModel(dir: string, json: object = MODEL3, skip: string[] = []): string {
  const s = validateModel3Json(json)
  for (const f of s.files) {
    if (skip.includes(f)) continue
    const p = join(dir, f)
    mkdirSync(join(p, '..'), { recursive: true })
    writeFileSync(p, 'data')
  }
  const entry = join(dir, 'Claude.model3.json')
  writeFileSync(entry, JSON.stringify(json))
  return entry
}

describe('validateModel3Json', () => {
  it('summarises a complete model', () => {
    const s = validateModel3Json(MODEL3)
    expect(s.ok).toBe(true)
    expect(s.expressions).toEqual(['Smile', 'Thinking'])
    expect(s.motionGroups).toEqual({ Idle: 1, TapBody: 1 })
    expect(s.hasPhysics).toBe(true)
    expect(s.files).toContain('sound/tap.wav')
    expect(s.eyeBlinkIds).toEqual(['ParamEyeLOpen', 'ParamEyeROpen'])
    expect(s.lipSyncIds).toEqual(['ParamMouthOpenY'])
  })
  it('rejects Cubism 2 and incomplete models', () => {
    expect(validateModel3Json({ model: 'x.moc', textures: [] }).errors[0]).toMatch(/Cubism 2/)
    expect(validateModel3Json({ FileReferences: { Textures: ['a.png'] } }).ok).toBe(false)
    expect(validateModel3Json({ FileReferences: { Moc: 'a.moc3' } }).ok).toBe(false)
    expect(validateModel3Json(42).ok).toBe(false)
  })
  it('rejects path traversal and absolute paths', () => {
    const bad = { FileReferences: { Moc: '../../evil.moc3', Textures: ['/etc/passwd', 'C:\\x.png', 'https://x/y.png'] } }
    const s = validateModel3Json(bad)
    expect(s.ok).toBe(false)
    expect(s.errors).toHaveLength(4)
  })
  it('warns (but allows) models without physics or expressions', () => {
    const s = validateModel3Json({ FileReferences: { Moc: 'a.moc3', Textures: ['t.png'] } })
    expect(s.ok).toBe(true)
    expect(s.warnings.join(' ')).toMatch(/physics/)
  })
  it('isSafeRelativePath', () => {
    expect(isSafeRelativePath('a/b/c.png')).toBe(true)
    expect(isSafeRelativePath('a\\..\\..\\x')).toBe(false)
    expect(isSafeRelativePath('')).toBe(false)
  })
})

describe('resolveInside', () => {
  it('blocks traversal including encoded forms', () => {
    const base = '/srv/models/m1'
    expect(resolveInside(base, 'tex/a.png')).toBe('/srv/models/m1/tex/a.png')
    expect(resolveInside(base, '../m2/x')).toBeNull()
    expect(resolveInside(base, '%2e%2e/%2e%2e/etc/passwd')).toBeNull()
    expect(resolveInside(base, '/etc/passwd')).toBeNull()
    expect(resolveInside(base, '')).toBeNull()
    expect(resolveInside(base, 'a\0b')).toBeNull()
    expect(resolveInside(base, '%E0%A4%A')).toBeNull()
  })
})

describe('ModelLibrary', () => {
  const setup = () => {
    const root = mkdtempSync(join(tmpdir(), 'shojo-lib-'))
    const lib = new ModelLibrary({ modelsDir: join(root, 'models'), vendorDir: join(root, 'vendor') })
    const src = join(root, 'export')
    mkdirSync(src)
    return { root, lib, src }
  }

  it('imports only referenced files and serves them via the protocol resolver', () => {
    const { lib, src } = setup()
    writeFileSync(join(src, 'unrelated-secret.txt'), 'x')
    const m = lib.importModel(writeModel(src))
    expect(m.id).toBe('claude')
    expect(m.summary.expressions).toEqual(['Smile', 'Thinking'])
    expect(lib.list()).toHaveLength(1)
    const dir = lib.modelDir('claude')!
    expect(existsSync(join(dir, 'Claude.moc3'))).toBe(true)
    expect(existsSync(join(dir, 'unrelated-secret.txt'))).toBe(false)
    expect(lib.resolveProtocolPath('models', '/claude/Claude.model3.json')).toBe(join(dir, 'Claude.model3.json'))
    expect(lib.resolveProtocolPath('models', '/claude/../../registry.json')).toBeNull()
    expect(lib.resolveProtocolPath('models', '/claude/%2e%2e/registry.json')).toBeNull()
    expect(lib.resolveProtocolPath('other', '/x')).toBeNull()
  })

  it('gives duplicate imports unique ids and removes cleanly', () => {
    const { lib, src } = setup()
    const entry = writeModel(src)
    lib.importModel(entry)
    const second = lib.importModel(entry)
    expect(second.id).toBe('claude-2')
    expect(lib.remove('claude').map((m) => m.id)).toEqual(['claude-2'])
  })

  it('reports missing files clearly and leaves no partial import', () => {
    const { lib, src } = setup()
    const entry = writeModel(src, MODEL3, ['Claude.physics3.json'])
    expect(() => lib.importModel(entry)).toThrow(/missing[\s\S]*Claude.physics3.json/)
    expect(lib.list()).toEqual([])
  })

  it('only accepts a real Cubism Core file', () => {
    const { lib, root } = setup()
    expect(lib.coreStatus().available).toBe(false)
    const fake = join(root, 'fake.js')
    writeFileSync(fake, 'console.log("not core")')
    expect(() => lib.importCore(fake)).toThrow(/Cubism Core/)
    const core = join(root, 'live2dcubismcore.min.js')
    writeFileSync(core, '/**\n * Live2D Cubism Core\n * (C) 2019 Live2D Inc.\n */\nvar Live2DCubismCore;')
    const st = lib.importCore(core)
    expect(st).toMatchObject({ available: true, location: 'userData', url: 'shojo://core/live2dcubismcore.min.js' })
    expect(lib.resolveProtocolPath('core', '/live2dcubismcore.min.js')).toContain('vendor')
    expect(lib.resolveProtocolPath('core', '/other.js')).toBeNull()
    expect(lib.removeImportedCore().available).toBe(false)
  })
})

describe('bundled model', () => {
  it('installs once, updates when the shipped files change, keeps a fixed id', () => {
    const root = mkdtempSync(join(tmpdir(), 'shojo-bundled-'))
    const src = join(root, 'resources')
    mkdirSync(src)
    const entry = writeModel(src)
    const lib = new ModelLibrary({ modelsDir: join(root, 'models'), vendorDir: join(root, 'vendor') })
    const first = lib.syncBundledModel(entry, 'claude-chan', 'Claude-chan')
    expect(first).toMatchObject({ firstInstall: true, model: { id: 'claude-chan', name: 'Claude-chan' } })
    expect(lib.syncBundledModel(entry, 'claude-chan', 'Claude-chan').firstInstall).toBe(false)
    // a new release ships a bigger texture: re-copied in place, same id, not "first install"
    writeFileSync(join(src, 'Claude.4096/texture_00.png'), 'new texture data')
    const again = lib.syncBundledModel(entry, 'claude-chan', 'Claude-chan')
    expect(again.firstInstall).toBe(false)
    expect(lib.list().map((m) => m.id)).toEqual(['claude-chan'])
    expect(readFileSync(join(root, 'models/claude-chan/Claude.4096/texture_00.png'), 'utf8')).toBe('new texture data')
  })
})
