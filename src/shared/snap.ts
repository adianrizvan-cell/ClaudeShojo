export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * If the window was dropped near a corner of the work area, the bounds that put it
 * exactly in that corner; otherwise null. `reach` is how close (px) counts as near.
 */
export function snapToCorner<R extends Rect>(b: R, work: Rect, reach = 140): R | null {
  const left = b.x - work.x
  const right = work.x + work.width - (b.x + b.width)
  const top = b.y - work.y
  const bottom = work.y + work.height - (b.y + b.height)
  const nearX = Math.abs(left) <= reach ? 'left' : Math.abs(right) <= reach ? 'right' : null
  const nearY = Math.abs(top) <= reach ? 'top' : Math.abs(bottom) <= reach ? 'bottom' : null
  if (!nearX || !nearY) return null
  return {
    ...b,
    x: nearX === 'left' ? work.x : work.x + work.width - b.width,
    y: nearY === 'top' ? work.y : work.y + work.height - b.height
  }
}
