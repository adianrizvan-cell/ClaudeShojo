import { describe, expect, it } from 'vitest'
import { computeRenderOrders, patchRenderOrders } from '@shared/renderOrders'

describe('render orders for newer Cubism Cores', () => {
  it('derives render orders from draw orders when the Core has no renderOrders', () => {
    // drawable 0 drawn last, 1 first, 2 and 3 tied (index order)
    const m = { drawables: { count: 4, drawOrders: new Int32Array([900, 100, 500, 500]) } }
    expect(Array.from(computeRenderOrders(m))).toEqual([3, 0, 1, 2])
  })

  it('prefers what the Core provides', () => {
    const own = new Int32Array([1, 0])
    expect(computeRenderOrders({ getRenderOrders: () => own, drawables: { count: 2 } })).toBe(own)
    expect(computeRenderOrders({ renderOrders: own, drawables: { count: 2 } })).toBe(own)
  })

  it('patches the framework model only when renderOrders is missing', () => {
    const old = { _model: { drawables: { count: 2, renderOrders: new Int32Array([0, 1]) } } }
    expect(patchRenderOrders(old)).toBe(false)
    const fresh: { _model: { drawables: { count: number; drawOrders: Int32Array } }; getDrawableRenderOrders?: () => ArrayLike<number> } = {
      _model: { drawables: { count: 2, drawOrders: new Int32Array([5, 1]) } }
    }
    expect(patchRenderOrders(fresh)).toBe(true)
    expect(Array.from(fresh.getDrawableRenderOrders!())).toEqual([1, 0])
  })
})
