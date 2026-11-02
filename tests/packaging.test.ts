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

  it('ships no pack-only character art (Codex-chan is sold separately)', () => {
    expect(existsSync(join(root, 'resources/characters'))).toBe(false)
    expect(existsSync(join(root, 'art/characters/codex'))).toBe(false)
  })
})
