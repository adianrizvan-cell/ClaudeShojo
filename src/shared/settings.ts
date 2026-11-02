import { z } from 'zod'
import { AVATAR_STATES } from './stateMachine'
import { EXPRESSION_NAMES } from './live2dParams'
import { SKIN_IDS } from './skins'
import { CHARACTER_CHOICES } from './characters'

export const DEFAULT_BRIDGE_PORT = 47615

export const SHORTCUT_ACTIONS = ['toggleAvatar', 'toggleClickThrough', 'openPanel'] as const
export type ShortcutAction = (typeof SHORTCUT_ACTIONS)[number]

export const DEFAULT_SHORTCUTS: Record<ShortcutAction, string> = {
  toggleAvatar: 'CommandOrControl+Alt+Shift+H',
  toggleClickThrough: 'CommandOrControl+Alt+Shift+L',
  openPanel: 'CommandOrControl+Alt+Shift+S'
}

const num = (min: number, max: number, def: number) => z.number().min(min).max(max).catch(def).default(def)
const bool = (def: boolean) => z.boolean().catch(def).default(def)

const MotionRef = z.object({ group: z.string().max(100), index: z.number().int().min(0).optional() })

/** Per-model mapping between app concepts and a specific Live2D model's files/IDs. */
export const ModelConfigSchema = z.object({
  /** Logical parameter name → Cubism parameter ID override. */
  parameterOverrides: z.record(z.string(), z.string().max(100)).catch({}).default({}),
  /** App expression → .exp3.json name in the model (or null to disable). */
  expressionMap: z.partialRecord(z.enum(EXPRESSION_NAMES), z.string().max(100).nullable()).catch({}).default({}),
  /** Avatar state → accent motion to play on entering that state. */
  motionMap: z.partialRecord(z.enum(AVATAR_STATES), MotionRef.nullable()).catch({}).default({}),
  scale: num(0.2, 5, 1),
  offsetX: num(-1, 1, 0),
  offsetY: num(-1, 1, 0)
})
export type ModelConfig = z.infer<typeof ModelConfigSchema>

export const SettingsSchema = z.object({
  version: z.literal(1).catch(1).default(1),
  avatar: z
    .object({
      visible: bool(true),
      scale: num(0.4, 2.5, 1),
      opacity: num(0.2, 1, 1),
      alwaysOnTop: bool(true),
      /** smart: transparent pixels pass clicks through; clickThrough: whole window ignores the mouse; solid: whole window captures. */
      interaction: z.enum(['smart', 'clickThrough', 'solid']).catch('smart').default('smart'),
      position: z.object({ x: z.number(), y: z.number() }).nullable().catch(null).default(null),
      renderer: z.enum(['auto', 'live2d', 'placeholder']).catch('auto').default('auto'),
      activeModelId: z.string().max(200).nullable().catch(null).default(null),
      eyeTracking: bool(true),
      motionIntensity: num(0, 1.5, 1),
      showToolDetails: bool(true),
      sleepyAfterMinutes: num(0, 240, 10),
      /** Drag her near a screen corner and she snaps into it. */
      snapToCorners: bool(true),
      /** Show a thought bubble with emotes while Claude Code works. */
      showThoughtBubble: bool(true),
      /** Bob and sway to music playing on the computer (captures system audio locally). */
      danceToMusic: bool(false),
      /** Accessories drawn on her model (see shared/skins.ts). */
      skin: z.enum(SKIN_IDS).catch('default').default('default'),
      /** Who she is: follow the agent that's working ('auto'), or always one character. */
      character: z.enum(CHARACTER_CHOICES).catch('auto').default('auto')
    })
    .prefault({}),
  behavior: z
    .object({
      launchAtStartup: bool(false),
      showTrayIcon: bool(true)
    })
    .prefault({}),
  integrations: z
    .object({
      claudeCode: z
        .object({
          enabled: bool(true),
          port: z.number().int().min(1024).max(65535).catch(DEFAULT_BRIDGE_PORT).default(DEFAULT_BRIDGE_PORT)
        })
        .prefault({})
    })
    .prefault({}),
  modelConfigs: z.record(z.string(), ModelConfigSchema).catch({}).default({}),
  shortcuts: z
    .object(
      Object.fromEntries(
        SHORTCUT_ACTIONS.map((a) => [a, z.string().max(80).catch(DEFAULT_SHORTCUTS[a]).default(DEFAULT_SHORTCUTS[a])])
      ) as Record<ShortcutAction, z.ZodDefault<z.ZodCatch<z.ZodString>>>
    )
    .prefault({})
})

export type Settings = z.infer<typeof SettingsSchema>

export type DeepPartial<T> = T extends Array<unknown>
  ? T
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T

export function defaultSettings(): Settings {
  return SettingsSchema.parse({})
}

/** Parse untrusted settings JSON. Never throws: invalid fields fall back to defaults. */
export function parseSettings(raw: unknown): Settings {
  const r = SettingsSchema.safeParse(raw && typeof raw === 'object' ? raw : {})
  return r.success ? r.data : defaultSettings()
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

/** Deep-merge a partial update. Records like `modelConfigs` merge per key; arrays and nulls replace. */
export function mergeSettings(current: Settings, patch: DeepPartial<Settings>): Settings {
  const merge = (a: unknown, b: unknown): unknown => {
    if (b === undefined) return a
    if (!isPlainObject(a) || !isPlainObject(b)) return b
    const out: Record<string, unknown> = { ...a }
    for (const [k, v] of Object.entries(b)) out[k] = merge(a[k], v)
    return out
  }
  return parseSettings(merge(current, patch))
}

export function modelConfigFor(settings: Settings, modelId: string | null): ModelConfig {
  return ModelConfigSchema.parse((modelId && settings.modelConfigs[modelId]) || {})
}
