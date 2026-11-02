import { describe, expect, it } from 'vitest'
import { BITE, bitePose, CHARACTER_ANCHORS, centroid, headFrame, pickMesh, place, skinById, SKINS, spinRate } from '@shared/skins'
import { defaultSettings, parseSettings } from '@shared/settings'

describe('skins', () => {
  it('measures the head from the horns, whichever way round they come', () => {
    const f = headFrame({ x: 300, y: 100 }, { x: 100, y: 100 })
    expect(f).toMatchObject({ x: 200, y: 100, unit: 200, angle: 0 })
    const tilted = headFrame({ x: 100, y: 100 }, { x: 200, y: 200 })
    expect(tilted.angle).toBeCloseTo(Math.PI / 4)
    expect(centroid(new Float32Array([0, 0, 10, 0, 10, 10, 0, 10]))).toEqual({ x: 5, y: 5 })
  })

  it('places the cap above the horns and turns it with her head', () => {
    const cap = skinById('propeller').accessories[0]
    const upright = place(cap, { x: 200, y: 100, unit: 200, angle: 0 })
    expect(upright).toMatchObject({ x: 200, rotation: 0, width: cap.width * 200 })
    expect(upright.y).toBeCloseTo(100 + cap.at[1] * 200)
    // head tilted 90°: the offset rotates with it
    const sideways = place(cap, { x: 200, y: 100, unit: 200, angle: Math.PI / 2 })
    expect(sideways.x).toBeCloseTo(200 - cap.at[1] * 200)
    expect(sideways.y).toBeCloseTo(100)
    expect(sideways.rotation).toBeCloseTo(Math.PI / 2)
  })

  it('has a working skin setting and spins faster while Claude works', () => {
    expect(defaultSettings().avatar.skin).toBe('default')
    expect(parseSettings({ avatar: { skin: 'propeller' } }).avatar.skin).toBe('propeller')
    expect(parseSettings({ avatar: { skin: 'nope' } }).avatar.skin).toBe('default')
    expect(skinById('nope').id).toBe('default')
    expect(SKINS.find((s) => s.id === 'propeller')!.accessories.map((a) => a.file)).toEqual(['cap.png', 'propeller.png', 'lollipop.png'])
    expect(spinRate('working')).toBeGreaterThan(spinRate('idle'))
  })

  it('bites the lollipop: to her mouth, chomp, back, and the bite fades away about a second later', () => {
    expect(skinById('propeller').accessories.some((a) => a.bite)).toBe(true)
    expect(bitePose(0)).toEqual({ reach: 0, whole: 1 })
    expect(bitePose(BITE.reach - 0.01)!.reach).toBeGreaterThan(0.9)
    expect(bitePose((BITE.reach + BITE.chomp) / 2)).toEqual({ reach: 1, whole: 0 })
    expect(bitePose(BITE.back + 0.1)).toEqual({ reach: 0, whole: 0 })
    expect(BITE.fadeFrom - BITE.chomp).toBeGreaterThanOrEqual(0.9)
    expect(bitePose((BITE.fadeFrom + BITE.done) / 2)!.whole).toBeCloseTo(0.5)
    expect(bitePose(BITE.done)).toBeNull()
  })
})

describe('outfits on other characters', () => {
  it('finds each character’s horn, neck and mouth meshes', () => {
    const claudeIds = ['ArtMeshHeadwearL', 'ArtMeshHeadwearR', 'ArtMeshNeck', 'ArtMeshMouthClose']
    const c = CHARACTER_ANCHORS.claude
    expect(pickMesh(claudeIds, c.hornLeft)).toBe('ArtMeshHeadwearL')
    expect(pickMesh(claudeIds, c.mouth)).toBe('ArtMeshMouthClose')
    const x = CHARACTER_ANCHORS.codex
    // Whatever PSD2Live calls her "headwear horn-l" layer, the horn is found (not its see-through copy).
    for (const ids of [
      ['ArtMeshHeadwearHornL', 'ArtMeshHeadwearHornR', 'ArtMeshNeck'],
      ['ArtMeshHeadwearL', 'ArtMeshHeadwearR', 'ArtMeshHeadwear', 'ArtMeshNeck'],
      ['ArtMeshHorn_SeeThroughL', 'ArtMeshHeadwearHorn2L', 'ArtMeshHeadwearHorn2R', 'ArtMeshNeck']
    ]) {
      expect(pickMesh(ids, x.hornLeft, x.match?.hornLeft)).toMatch(/L$/)
      expect(pickMesh(ids, x.hornRight, x.match?.hornRight)).toMatch(/R$/)
    }
    expect(pickMesh(['ArtMeshFace'], x.hornLeft, x.match?.hornLeft)).toBeNull()
    // Her neck mesh sits lower, so her body frame moves up to hold the lollipop where Claude-chan does.
    expect(x.bodyShift?.[1]).toBeLessThan(0)
  })
})
