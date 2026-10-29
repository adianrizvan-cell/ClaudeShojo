/**
 * Render-order compatibility for newer Cubism Cores.
 *
 * pixi-live2d-display's bundled Cubism 4 framework reads `model.drawables.renderOrders`
 * every frame. If a Core doesn't provide it, the draw loop throws on every frame and the
 * model loads ("active") but never appears. This supplies the order from whatever the
 * Core does offer.
 */

export interface CoreModelLike {
  getRenderOrders?: () => ArrayLike<number>
  renderOrders?: ArrayLike<number>
  drawables: { count: number; renderOrders?: ArrayLike<number>; drawOrders?: ArrayLike<number> }
}

/** renderOrders[drawable] = its position in the draw sequence. */
export function computeRenderOrders(m: CoreModelLike): ArrayLike<number> {
  if (m.drawables.renderOrders) return m.drawables.renderOrders
  if (typeof m.getRenderOrders === 'function') return m.getRenderOrders()
  if (m.renderOrders) return m.renderOrders
  const n = m.drawables.count
  const idx = Array.from({ length: n }, (_, i) => i)
  // Draw order alone ignores part-level draw order, which is fine for flat rigs.
  const draw = m.drawables.drawOrders
  if (draw) idx.sort((a, b) => draw[a] - draw[b] || a - b)
  const out = new Int32Array(n)
  idx.forEach((drawable, rank) => (out[drawable] = rank))
  return out
}

/**
 * If the Core lacks `drawables.renderOrders`, route the framework's
 * getDrawableRenderOrders() through computeRenderOrders. Returns whether it patched.
 */
export function patchRenderOrders(frameworkModel: { _model?: CoreModelLike; getDrawableRenderOrders?: () => ArrayLike<number> }): boolean {
  const m = frameworkModel._model
  if (!m?.drawables || m.drawables.renderOrders) return false
  frameworkModel.getDrawableRenderOrders = () => computeRenderOrders(m)
  return true
}
