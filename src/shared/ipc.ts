import type { AvatarEvent } from './events'
import type { DeepPartial, Settings } from './settings'
import type { AvatarSnapshot } from './stateMachine'
import type { Model3Summary } from './model3'
import type { EmoteKey } from './emotes'

export interface InstalledModel {
  id: string
  name: string
  /** Path of the .model3.json relative to the model directory. */
  entry: string
  importedAt: string
  summary: Pick<Model3Summary, 'expressions' | 'motionGroups' | 'hasPhysics' | 'hasPose' | 'warnings'>
}

export interface CubismCoreStatus {
  available: boolean
  /** Where the Core was found: imported into user data, or bundled in app resources. */
  location: 'userData' | 'resources' | null
  /** First comment line of the Core file, e.g. "Live2D Cubism Core". */
  banner?: string
  url?: string
}

export interface ClaudeCodeStatus {
  bridgeRunning: boolean
  port: number | null
  bridgeError?: string
  /** Hooks found in ~/.claude/settings.json pointing at this app's hook script. */
  userHooksInstalled: boolean
  installedEvents: string[]
  settingsPath: string
  hookCommand: string
  runtime: 'node' | 'electron'
  lastEventAt: number | null
  eventsReceived: number
}

export interface ApiKeyStatus {
  configured: boolean
  source: 'stored' | 'environment' | 'session' | null
  encryptionAvailable: boolean
}

export type ChatRole = 'user' | 'assistant'
export interface ChatMessage {
  id: string
  role: ChatRole
  text: string
  error?: boolean
}

export type ChatStatus =
  | { phase: 'idle' }
  | { phase: 'waiting' }
  | { phase: 'streaming'; messageId: string }
  | { phase: 'error'; message: string }

export interface CursorUpdate {
  /** Cursor position relative to the avatar window's top-left, in DIP. */
  x: number
  y: number
  inside: boolean
  /** Cursor position normalised to the screen (-1..1), used for eye tracking when far away. */
  screenNX: number
  screenNY: number
}

export interface AppInfo {
  version: string
  platform: string
  electron: string
  chrome: string
  userDataPath: string
  loginItemSupported: boolean
  opacitySupported: boolean
  e2e: boolean
}

export type AvatarCommand =
  | { type: 'playAudio'; url: string }
  | { type: 'speakText'; text: string }
  | { type: 'previewExpression'; name: string }
  | { type: 'reloadModel' }
  | { type: 'compose' }
  | { type: 'testVoice' }

/** Request/response channels (renderer → main, via ipcRenderer.invoke). */
export interface InvokeMap {
  'settings:get': { args: []; result: Settings }
  'settings:update': { args: [patch: DeepPartial<Settings>]; result: Settings }
  'settings:reset': { args: []; result: Settings }
  'state:get': { args: []; result: AvatarSnapshot }
  'state:dispatch': { args: [event: AvatarEvent]; result: AvatarSnapshot }
  'avatar:dragStart': { args: [offsetX: number, offsetY: number]; result: void }
  'avatar:dragEnd': { args: []; result: void }
  'avatar:setHit': { args: [hit: boolean]; result: void }
  'avatar:hide': { args: []; result: void }
  'avatar:contextMenu': { args: []; result: void }
  'avatar:openPanel': { args: [tab?: string]; result: void }
  'avatar:resetPosition': { args: []; result: void }
  'avatar:focus': { args: []; result: void }
  'avatar:command': { args: [cmd: AvatarCommand]; result: void }
  'models:list': { args: []; result: InstalledModel[] }
  'models:import': { args: [model3Path?: string]; result: { model?: InstalledModel; error?: string; canceled?: boolean } }
  'models:remove': { args: [id: string]; result: InstalledModel[] }
  'models:setActive': { args: [id: string | null]; result: Settings }
  'core:status': { args: []; result: CubismCoreStatus }
  'core:import': { args: [filePath?: string]; result: { status?: CubismCoreStatus; error?: string; canceled?: boolean } }
  'core:remove': { args: []; result: CubismCoreStatus }
  'claudeCode:status': { args: []; result: ClaudeCodeStatus }
  'claudeCode:install': { args: []; result: { status: ClaudeCodeStatus; backupPath?: string; error?: string } }
  'claudeCode:uninstall': { args: []; result: { status: ClaudeCodeStatus; error?: string } }
  'claudeCode:selfTest': { args: []; result: { ok: boolean; message: string } }
  'chat:send': { args: [text: string]; result: void }
  'chat:cancel': { args: []; result: void }
  'chat:reset': { args: []; result: void }
  'chat:history': { args: []; result: { messages: ChatMessage[]; status: ChatStatus } }
  'claudeCode:chatInfo': { args: []; result: { cliPath: string | null; cwd: string; sessionId: string | null; updatedAt: number | null } }
  'claudeCode:openInTerminal': { args: []; result: { error?: string } }
  'app:pickFolder': { args: []; result: string | null }
  'voice:status': { args: []; result: { voicevox: string | null } }
  'voice:styles': { args: []; result: { styles: Array<{ id: number; name: string }>; error?: string } }
  'voice:synthesize': { args: [text: string]; result: { url?: string; error?: string } }
  'emotes:list': { args: []; result: Record<EmoteKey, string[]> }
  'emotes:openFolder': { args: []; result: void }
  'apiKey:status': { args: []; result: ApiKeyStatus }
  'apiKey:set': { args: [key: string, persist: boolean]; result: ApiKeyStatus }
  'apiKey:clear': { args: []; result: ApiKeyStatus }
  'app:info': { args: []; result: AppInfo }
  'app:openExternal': { args: [url: string]; result: void }
  'app:openUserData': { args: []; result: void }
  'app:pickAudioFile': { args: []; result: string | null }
  'app:quit': { args: []; result: void }
}

/** Push channels (main → renderer). */
export interface EventMap {
  'state:changed': AvatarSnapshot
  'settings:changed': Settings
  'cursor:update': CursorUpdate
  'chat:message': ChatMessage
  'chat:delta': { messageId: string; text: string }
  'chat:status': ChatStatus
  'avatar:command': AvatarCommand
  'models:changed': InstalledModel[]
  'avatar:visibility': boolean
  'panel:navigate': string
  'emotes:changed': Record<EmoteKey, string[]>
}

export type InvokeChannel = keyof InvokeMap
export type EventChannel = keyof EventMap

export const INVOKE_CHANNELS: readonly InvokeChannel[] = [
  'settings:get',
  'settings:update',
  'settings:reset',
  'state:get',
  'state:dispatch',
  'avatar:dragStart',
  'avatar:dragEnd',
  'avatar:setHit',
  'avatar:hide',
  'avatar:contextMenu',
  'avatar:openPanel',
  'avatar:resetPosition',
  'avatar:focus',
  'avatar:command',
  'models:list',
  'models:import',
  'models:remove',
  'models:setActive',
  'core:status',
  'core:import',
  'core:remove',
  'claudeCode:status',
  'claudeCode:install',
  'claudeCode:uninstall',
  'claudeCode:selfTest',
  'chat:send',
  'chat:cancel',
  'chat:reset',
  'chat:history',
  'claudeCode:chatInfo',
  'claudeCode:openInTerminal',
  'app:pickFolder',
  'voice:status',
  'voice:styles',
  'voice:synthesize',
  'emotes:list',
  'emotes:openFolder',
  'apiKey:status',
  'apiKey:set',
  'apiKey:clear',
  'app:info',
  'app:openExternal',
  'app:openUserData',
  'app:pickAudioFile',
  'app:quit'
]

export const EVENT_CHANNELS: readonly EventChannel[] = [
  'state:changed',
  'settings:changed',
  'cursor:update',
  'chat:message',
  'chat:delta',
  'chat:status',
  'avatar:command',
  'models:changed',
  'avatar:visibility',
  'panel:navigate',
  'emotes:changed'
]

/** The API exposed on `window.shojo` by the preload script. */
export interface ShojoApi {
  invoke<C extends InvokeChannel>(channel: C, ...args: InvokeMap[C]['args']): Promise<InvokeMap[C]['result']>
  on<C extends EventChannel>(channel: C, listener: (payload: EventMap[C]) => void): () => void
  /** Which window this preload is running in. */
  readonly role: 'avatar' | 'panel'
}
