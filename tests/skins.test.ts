import { describe, expect, it } from 'vitest'
import { centroid, headFrame, place, skinById, SKINS, spinRate } from '@shared/skins'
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
})
