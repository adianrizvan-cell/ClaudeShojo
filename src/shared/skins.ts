import type { CharacterId } from './characters'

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
  /**
   * She takes a bite when a task succeeds: the accessory swings to her mouth, swaps to
   * `file` (the bitten image, same canvas), swings back, and the whole one fades back in.
   * `at` is the bitten spot as fractions of the image.
   */
  bite?: { file: string; at: [number, number] }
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
      {
        file: 'lollipop.png',
        anchor: 'body',
        pivot: [0.5, 0.29],
        at: [0.95, 0.14],
        width: 0.78,
        rotate: 10,
        sway: 3,
        bite: { file: 'lollipop_bitten.png', at: [0.113, 0.21] }
      }
    ]
  }
]

export const SKIN_IDS = SKINS.map((s) => s.id) as [string, ...string[]]

export function skinById(id: string | null | undefined): Skin {
  return SKINS.find((s) => s.id === id) ?? SKINS[0]
}

/**
 * The model meshes a character's frames are measured from (PSD2Live drawable IDs): the
 * first candidate the model has wins, then the first ID matching `match`. Placements are
 * worked out on Claude-chan; `bodyShift` (head units) moves the body frame for a
 * character whose neck mesh sits differently, so held things land in the same spot.
 */
export interface SkinAnchors {
  hornLeft: string[]
  hornRight: string[]
  neck: string[]
  /** Where a bite goes (optional: without it she bites in place). */
  mouth: string[]
  match?: { hornLeft?: RegExp; hornRight?: RegExp }
  bodyShift?: [number, number]
}

export const CHARACTER_ANCHORS: Record<CharacterId, SkinAnchors> = {
  claude: { hornLeft: ['ArtMeshHeadwearL'], hornRight: ['ArtMeshHeadwearR'], neck: ['ArtMeshNeck'], mouth: ['ArtMeshMouthClose'] },
  // Her horns are "headwear horn-l/-r" in her PSD; her horn spacing and mouth height match
  // Claude-chan's (705 vs 708 px, mouth 1.03 vs 1.02 horn widths below them), but her neck
  // layer reaches further down, so its centre is 0.12 horn widths lower.
  codex: {
    hornLeft: ['ArtMeshHeadwearHornL', 'ArtMeshHeadwearL', 'ArtMeshHornL'],
    hornRight: ['ArtMeshHeadwearHornR', 'ArtMeshHeadwearR', 'ArtMeshHornR'],
    neck: ['ArtMeshNeck'],
    mouth: ['ArtMeshMouthClose'],
    match: { hornLeft: /^ArtMesh\w*Horn\w*L$/, hornRight: /^ArtMesh\w*Horn\w*R$/ },
    bodyShift: [0, -0.12]
  }
}

/** The mesh to use: the first candidate the model has, else the first matching ID. */
export function pickMesh(ids: readonly string[], candidates: readonly string[], match?: RegExp): string | null {
  const have = new Set(ids)
  return candidates.find((c) => have.has(c)) ?? (match ? (ids.find((id) => match.test(id) && !/SeeThrough/.test(id)) ?? null) : null)
}
/** The bite lands this far (head units) to the right of her mouth's centre: at its corner, so her face stays visible. */
export const BITE_MOUTH_OFFSET = 0.12

/** Seconds: swing to her mouth, chomp, swing back, then the bite fades away ~1 s later. */
export const BITE = { reach: 0.4, chomp: 0.65, back: 1.05, fadeFrom: 1.65, done: 2.25 }

export interface BitePose {
  /** 0 = resting, 1 = the bitten spot at her mouth. */
  reach: number
  /** Opacity of the whole (unbitten) image over the bitten one. */
  whole: number
}

/** Pose of a bite `t` seconds after it starts; null once it's over. */
export function bitePose(t: number): BitePose | null {
  const ease = (x: number): number => 1 - (1 - Math.min(1, Math.max(0, x))) ** 3
  if (t < 0 || t >= BITE.done) return null
  if (t < BITE.reach) return { reach: ease(t / BITE.reach), whole: 1 }
  if (t < BITE.chomp) return { reach: 1, whole: 0 }
  if (t < BITE.back) return { reach: 1 - ease((t - BITE.chomp) / (BITE.back - BITE.chomp)), whole: 0 }
  if (t < BITE.fadeFrom) return { reach: 0, whole: 0 }
  return { reach: 0, whole: (t - BITE.fadeFrom) / (BITE.done - BITE.fadeFrom) }
}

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
