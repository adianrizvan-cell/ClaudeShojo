import { describe, expect, it } from 'vitest'
import { snapToCorner } from '@shared/snap'

const work = { x: 0, y: 25, width: 1440, height: 875 } // macOS menu bar at the top
const size = { width: 340, height: 520 }

describe('snapToCorner', () => {
  it('snaps into the corner she was dropped near', () => {
    expect(snapToCorner({ x: 1050, y: 340, ...size }, work)).toMatchObject({ x: 1100, y: 380 }) // bottom right
    expect(snapToCorner({ x: 30, y: 60, ...size }, work)).toMatchObject({ x: 0, y: 25 }) // top left
    expect(snapToCorner({ x: -40, y: 400, ...size }, work)).toMatchObject({ x: 0, y: 380 }) // partly off-screen, bottom left
  })

  it('leaves her where she is away from the corners', () => {
    expect(snapToCorner({ x: 500, y: 380, ...size }, work)).toBeNull() // bottom edge, middle
    expect(snapToCorner({ x: 600, y: 200, ...size }, work)).toBeNull()
  })

  it('works on a second display', () => {
    const right = { x: 1440, y: 0, width: 1920, height: 1080 }
    expect(snapToCorner({ x: 3000, y: 500, ...size }, right)).toMatchObject({ x: 3020, y: 560 })
  })
})
