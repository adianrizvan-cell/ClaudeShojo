import { z } from 'zod'
import { AVATAR_STATES } from './stateMachine'
import { EXPRESSION_NAMES } from './live2dParams'
import { SKIN_IDS } from './skins'

export const DEFAULT_BRIDGE_PORT = 47615

export const SHORTCUT_ACTIONS = ['toggleAvatar', 'toggleClickThrough', 'openPanel', 'openChat'] as const
export type ShortcutAction = (typeof SHORTCUT_ACTIONS)[number]

export const DEFAULT_SHORTCUTS: Record<ShortcutAction, string> = {
  toggleAvatar: 'CommandOrControl+Alt+Shift+H',
  toggleClickThrough: 'CommandOrControl+Alt+Shift+L',
  openPanel: 'CommandOrControl+Alt+Shift+S',
  openChat: 'CommandOrControl+Alt+Shift+K'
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
      showSpeechBubble: bool(true),
      showToolDetails: bool(true),
      sleepyAfterMinutes: num(0, 240, 10),
      micLipSync: bool(false),
      /** Drag her near a screen corner and she snaps into it. */
      snapToCorners: bool(true),
      /** Show a thought bubble with emotes while Claude Code works. */
      showThoughtBubble: bool(true),
      /** Bob and sway to music playing on the computer (captures system audio locally). */
      danceToMusic: bool(false),
      /** Accessories drawn on her model (see shared/skins.ts). */
      skin: z.enum(SKIN_IDS).catch('default').default('default')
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
          port: z.number().int().min(1024).max(65535).catch(DEFAULT_BRIDGE_PORT).default(DEFAULT_BRIDGE_PORT),
          /** Folder Claude Code works in when you chat through her ('' = your home folder). */
          chatCwd: z.string().max(1000).catch('').default(''),
          /** Permission mode for chat sessions (headless: anything that would ask is declined). */
          chatPermissionMode: z.enum(['default', 'acceptEdits', 'auto', 'plan']).catch('default').default('default'),
          /** Model alias or name passed to `claude --model` ('' = your Claude Code default). */
          chatModel: z.string().max(100).catch('').default(''),
          /** Session the chat continues (`claude --resume`); null starts a new one. */
          chatSessionId: z.string().max(200).nullable().catch(null).default(null),
          /** latest: continue your most recently used Claude Code session (any project); own: her own session. */
          chatTarget: z.enum(['latest', 'own']).catch('latest').default('latest'),
          /** Path to the `claude` executable ('' = find it automatically). */
          cliPath: z.string().max(1000).catch('').default('')
        })
        .prefault({}),
      /** Where chat messages go: your Claude Code login, or the Anthropic API with a key. */
      chatBackend: z.enum(['claudeCode', 'anthropicApi']).catch('claudeCode').default('claudeCode'),
      anthropic: z
        .object({
          enabled: bool(false),
          model: z.string().min(1).max(100).catch('claude-opus-5-5').default('claude-opus-5-5'),
          effort: z.enum(['low', 'medium', 'high']).catch('low').default('low'),
          maxTokens: z.number().int().min(256).max(64000).catch(4096).default(4096),
          speakReplies: bool(false),
          voiceName: z.string().max(200).nullable().catch(null).default(null)
        })
        .prefault({})
    })
    .prefault({}),
  /** Her voice: replies read aloud (VOICEVOX anime voices, or the system's Japanese voice). */
  voice: z
    .object({
      enabled: bool(false),
      engine: z.enum(['voicevox', 'system']).catch('voicevox').default('voicevox'),
      /** ja: Claude adds a Japanese line and she says that; same: she reads the reply itself. */
      language: z.enum(['ja', 'same']).catch('ja').default('ja'),
      voicevoxUrl: z.string().max(200).catch('http://127.0.0.1:50021').default('http://127.0.0.1:50021'),
      /** VOICEVOX style id (8 = 春日部つむぎ ノーマル in current VOICEVOX). */
      speaker: z.number().int().min(0).max(10000).catch(8).default(8),
      speed: num(0.5, 2, 1.1),
      pitch: num(-0.15, 0.15, 0.04),
      /** System voice name ('' = the first Japanese voice). */
      systemVoice: z.string().max(200).catch('').default(''),
      systemPitch: num(0.5, 2, 1.6)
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
