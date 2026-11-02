import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(__dirname, '..')

describe('packaging', () => {
  it('ships every resource folder the app reads at runtime', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    const shipped = new Set((pkg.build.extraResources as Array<{ from: string }>).map((r) => r.from))
    for (const dir of readdirSync(join(root, 'resources'), { withFileTypes: true })) {
      if (dir.isDirectory()) expect(shipped, `resources/${dir.name} is not in build.extraResources`).toContain(`resources/${dir.name}`)
    }
  })

  it('has Codex-chan’s body and emotes', () => {
    expect(existsSync(join(root, 'resources/characters/codex/body.png'))).toBe(true)
    const keys = readdirSync(join(root, 'resources/characters/codex/emotes'))
    expect(keys).toEqual(expect.arrayContaining(['thinking', 'working', 'reading', 'editing', 'running', 'searching', 'web', 'waiting', 'success', 'error', 'music']))
  })
})
