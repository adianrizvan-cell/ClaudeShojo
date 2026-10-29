/**
 * Skins: accessories drawn on top of her Live2D model that follow it as it moves.
 *
 * Each accessory is placed in a frame measured from the model's own meshes every frame:
 * - "head": from the two horn meshes (centre between them, their distance as the unit,
 *   the line between them as the angle), so a hat turns and tilts with her head;
 * - "body": from the neck mesh (position) with the horns' unit (size).
 * Offsets and widths are in those units, worked out on her layered art
 * (tools/art-pipeline/scripts/make_skin.py makes the images).
 */

export interface Point {
  x: number
  y: number
}

export interface Frame {
  /** Origin in screen pixels. */
  x: number
  y: number
  /** Size unit in pixels (distance between the horns). */
  unit: number
  /** Rotation in radians. */
  angle: number
}

export interface Accessory {
  /** Image file inside the skin's folder. */
  file: string
  anchor: 'head' | 'body'
  /** Point of the image (fractions of its size) placed at the frame position. */
  pivot: [number, number]
  /** Where that point goes, in frame units (x right, y down). */
  at: [number, number]
  /** Image width in frame units. */
  width: number
  /** Extra rotation, degrees. */
  rotate?: number
  /** Spinning propeller: flips around its pivot like a turning blade. */
  spin?: boolean
  /** Gentle pendulum sway, degrees. */
  sway?: number
}

export interface Skin {
  id: string
  name: string
  accessories: Accessory[]
}

export const SKINS: Skin[] = [
  { id: 'default', name: 'Classic', accessories: [] },
  {
    id: 'propeller',
    name: 'Propeller cap & lollipop',
    accessories: [
      { file: 'cap.png', anchor: 'head', pivot: [0.5, 0.97], at: [0, 0.44], width: 0.96 },
      // Same canvas as the cap, pivoting on the stem (x = 0.5206 of the image).
      { file: 'propeller.png', anchor: 'head', pivot: [0.5206, 0.97], at: [0.0198, 0.44], width: 0.96, spin: true },
      { file: 'lollipop.png', anchor: 'body', pivot: [0.5, 0.25], at: [1.18, 0.32], width: 0.62, rotate: 10, sway: 3 }
    ]
  }
]

export const SKIN_IDS = SKINS.map((s) => s.id) as [string, ...string[]]

export function skinById(id: string | null | undefined): Skin {
  return SKINS.find((s) => s.id === id) ?? SKINS[0]
}

/** The model meshes the frames are measured from (her PSD2Live rig's drawable IDs). */
export const ANCHOR_MESHES = { hornLeft: 'ArtMeshHeadwearL', hornRight: 'ArtMeshHeadwearR', neck: 'ArtMeshNeck' }

export function centroid(xy: ArrayLike<number>): Point {
  let x = 0
  let y = 0
  const n = xy.length / 2
  for (let i = 0; i < xy.length; i += 2) {
    x += xy[i]
    y += xy[i + 1]
  }
  return { x: x / n, y: y / n }
}

/** Head frame from the two horn centres (whichever is further left on screen is "left"). */
export function headFrame(a: Point, b: Point): Frame {
  const [l, r] = a.x <= b.x ? [a, b] : [b, a]
  return { x: (l.x + r.x) / 2, y: (l.y + r.y) / 2, unit: Math.hypot(r.x - l.x, r.y - l.y), angle: Math.atan2(r.y - l.y, r.x - l.x) }
}

/** Screen position, width and rotation of an accessory in a frame. */
export function place(acc: Accessory, f: Frame): { x: number; y: number; width: number; rotation: number } {
  const dx = acc.at[0] * f.unit
  const dy = acc.at[1] * f.unit
  const c = Math.cos(f.angle)
  const s = Math.sin(f.angle)
  return {
    x: f.x + dx * c - dy * s,
    y: f.y + dx * s + dy * c,
    width: acc.width * f.unit,
    rotation: f.angle + ((acc.rotate ?? 0) * Math.PI) / 180
  }
}

/** Propeller spin speed (turns per second) for what she's doing. */
export function spinRate(state: string): number {
  switch (state) {
    case 'working':
      return 3.2
    case 'thinking':
      return 2.2
    case 'success':
      return 4
    case 'speaking':
    case 'listening':
      return 1.2
    case 'waitingApproval':
    case 'error':
      return 0.4
    default:
      return 0.7
  }
}
