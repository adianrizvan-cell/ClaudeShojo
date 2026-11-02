import type { AvatarEvent } from './events'
import type { DeepPartial, Settings } from './settings'
import type { AvatarSnapshot } from './stateMachine'
import type { Model3Summary } from './model3'
import type { EmoteKey } from './emotes'
import type { CharacterId, CharacterInfo } from './characters'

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

export interface CodexStatus {
  /** ~/.codex exists (Codex has been run on this computer). */
  codexFound: boolean
  hooksInstalled: boolean
  installedEvents: string[]
  hooksPath: string
  hookCommand: string
  lastEventAt: number | null
  eventsReceived: number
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
  /** macOS is running the app from a temporary copy (not moved to Applications / still quarantined). */
  translocated: boolean
  lastEventAt: number | null
  eventsReceived: number
}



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
  | { type: 'reloadModel' }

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
  'core:status': { args: []; result: CubismCoreStatus }
  'claudeCode:status': { args: []; result: ClaudeCodeStatus }
  'claudeCode:install': { args: []; result: { status: ClaudeCodeStatus; backupPath?: string; error?: string } }
  'claudeCode:uninstall': { args: []; result: { status: ClaudeCodeStatus; error?: string } }
  'claudeCode:selfTest': { args: []; result: { ok: boolean; message: string } }
  'codex:status': { args: []; result: CodexStatus }
  'codex:install': { args: []; result: { status: CodexStatus; backupPath?: string; error?: string } }
  'codex:uninstall': { args: []; result: { status: CodexStatus; error?: string } }
  'codex:selfTest': { args: []; result: { ok: boolean; message: string } }
  /** Who she is right now (the chosen character, or the agent heard from last). */
  'character:get': { args: []; result: CharacterId }
  'characters:list': { args: []; result: CharacterInfo[] }
  /** Install a character pack: from `path`, or one you pick in a file dialog. */
  'characters:install': { args: [path?: string]; result: { ok: boolean; name?: string; error?: string } }
  'characters:remove': { args: [id: CharacterId]; result: void }
  'emotes:list': { args: [character?: CharacterId]; result: Record<EmoteKey, string[]> }
  'emotes:openFolder': { args: []; result: void }
  'app:info': { args: []; result: AppInfo }
  'app:openExternal': { args: [url: string]; result: void }
  'app:openUserData': { args: []; result: void }
  'app:quit': { args: []; result: void }
}

/** Push channels (main → renderer). */
export interface EventMap {
  'state:changed': AvatarSnapshot
  'settings:changed': Settings
  'cursor:update': CursorUpdate
  'avatar:command': AvatarCommand
  'models:changed': InstalledModel[]
  'avatar:visibility': boolean
  'panel:navigate': string
  /** A character's emote folder changed. */
  'emotes:changed': CharacterId
  'character:changed': CharacterId
  'characters:changed': CharacterInfo[]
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
  'core:status',
  'claudeCode:status',
  'claudeCode:install',
  'claudeCode:uninstall',
  'claudeCode:selfTest',
  'codex:status',
  'codex:install',
  'codex:uninstall',
  'codex:selfTest',
  'character:get',
  'characters:list',
  'characters:install',
  'characters:remove',
  'emotes:list',
  'emotes:openFolder',
  'app:info',
  'app:openExternal',
  'app:openUserData',
  'app:quit'
]

export const EVENT_CHANNELS: readonly EventChannel[] = [
  'state:changed',
  'settings:changed',
  'cursor:update',
  'avatar:command',
  'models:changed',
  'avatar:visibility',
  'panel:navigate',
  'emotes:changed',
  'character:changed',
  'characters:changed'
]

/** The API exposed on `window.shojo` by the preload script. */
export interface ShojoApi {
  invoke<C extends InvokeChannel>(channel: C, ...args: InvokeMap[C]['args']): Promise<InvokeMap[C]['result']>
  on<C extends EventChannel>(channel: C, listener: (payload: EventMap[C]) => void): () => void
  /** Which window this preload is running in. */
  readonly role: 'avatar' | 'panel'
}
