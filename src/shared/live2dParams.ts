/**
 * Renderer-independent parameter vocabulary. The animator produces values for these
 * logical names; each renderer maps them to its own representation. For Live2D the
 * defaults are the Cubism standard parameter IDs, plus the custom IDs specified in
 * docs/RIGGING_WORKFLOW.md for this character (wings, tails, vowel shapes).
 */
export const LOGICAL_PARAMS = {
  angleX: 'ParamAngleX', // degrees, -30..30 (turn left/right)
  angleY: 'ParamAngleY', // degrees, -30..30 (look up/down)
  angleZ: 'ParamAngleZ', // degrees, -30..30 (tilt)
  bodyAngleX: 'ParamBodyAngleX', // -10..10
  bodyAngleY: 'ParamBodyAngleY', // -10..10
  bodyAngleZ: 'ParamBodyAngleZ', // -10..10
  breath: 'ParamBreath', // 0..1
  eyeLOpen: 'ParamEyeLOpen', // 0..1 (rigs may allow up to ~1.2 for "wide")
  eyeROpen: 'ParamEyeROpen',
  eyeLSmile: 'ParamEyeLSmile', // 0..1
  eyeRSmile: 'ParamEyeRSmile',
  eyeBallX: 'ParamEyeBallX', // -1..1
  eyeBallY: 'ParamEyeBallY', // -1..1
  browLY: 'ParamBrowLY', // -1..1 (raise)
  browRY: 'ParamBrowRY',
  browLAngle: 'ParamBrowLAngle', // -1..1
  browRAngle: 'ParamBrowRAngle',
  browLForm: 'ParamBrowLForm', // -1 (angry) .. 1 (soft)
  browRForm: 'ParamBrowRForm',
  mouthOpenY: 'ParamMouthOpenY', // 0..1
  mouthForm: 'ParamMouthForm', // -1 (frown) .. 1 (smile)
  mouthA: 'ParamA', // vowel blend shapes, 0..1 (VBridger-style naming)
  mouthI: 'ParamI',
  mouthU: 'ParamU',
  mouthE: 'ParamE',
  mouthO: 'ParamO',
  cheek: 'ParamCheek', // blush 0..1
  wingL: 'ParamWingL', // -1..1 flap
  wingR: 'ParamWingR',
  tailSway: 'ParamTailSway', // -1..1 (twin tails secondary sway, physics input)
  sweat: 'ParamSweat', // 0..1 (error/approval sweat drop)
  armThink: 'ParamArmThink' // 0..1 (hand-to-chin pose for thinking)
} as const

export type LogicalParam = keyof typeof LOGICAL_PARAMS
export type ParamFrame = Partial<Record<LogicalParam, number>>

export const EXPRESSION_NAMES = ['neutral', 'smile', 'surprised', 'thinking', 'sleepy', 'error', 'focused', 'worried'] as const
export type ExpressionName = (typeof EXPRESSION_NAMES)[number]

/** Name fragments used to auto-map a model's .exp3.json files onto app expressions. */
const EXPRESSION_HINTS: Record<ExpressionName, string[]> = {
  neutral: ['neutral', 'normal', 'default', 'idle'],
  smile: ['smile', 'happy', 'joy', 'laugh'],
  surprised: ['surprise', 'shock', 'wow'],
  thinking: ['think', 'ponder', 'hmm'],
  sleepy: ['sleep', 'tired', 'drowsy'],
  error: ['error', 'sad', 'cry', 'panic', 'angry'],
  focused: ['focus', 'serious', 'determined'],
  worried: ['worr', 'nervous', 'troubl', 'sweat', 'shy']
}

export function autoMapExpressions(available: string[]): Partial<Record<ExpressionName, string>> {
  const out: Partial<Record<ExpressionName, string>> = {}
  for (const name of EXPRESSION_NAMES) {
    const hit = available.find((a) => EXPRESSION_HINTS[name].some((h) => a.toLowerCase().includes(h)))
    if (hit) out[name] = hit
  }
  return out
}

/** Resolve the Cubism ID for a logical parameter, honouring per-model overrides. */
export function cubismIdFor(param: LogicalParam, overrides: Record<string, string> = {}): string {
  return overrides[param] || LOGICAL_PARAMS[param]
}
