/**
 * Characters: one per coding agent. Claude-chan reacts to Claude Code, Codex-chan to
 * Codex. With "auto" she becomes whichever agent sent the latest event.
 */

export type AgentId = 'claude-code' | 'codex'
export type CharacterId = 'claude' | 'codex'
export type CharacterChoice = 'auto' | CharacterId

export interface Character {
  id: CharacterId
  name: string
  agent: AgentId
  agentName: string
  /** Her Live2D model's id in the model library. */
  modelId: string
  /**
   * Not built into the app: she comes as a character pack (.shojopack) and exists only
   * once it's installed (see src/main/characterPacks.ts).
   */
  pack?: boolean
}

export const CHARACTERS: readonly Character[] = [
  { id: 'claude', name: 'Claude-chan', agent: 'claude-code', agentName: 'Claude Code', modelId: 'claude-chan' },
  { id: 'codex', name: 'Codex-chan', agent: 'codex', agentName: 'Codex', modelId: 'codex-chan', pack: true }
]

export const CHARACTER_CHOICES = ['auto', 'claude', 'codex'] as const

export function characterById(id: CharacterId): Character {
  return CHARACTERS.find((c) => c.id === id) ?? CHARACTERS[0]
}

export function characterForAgent(agent: AgentId): CharacterId {
  return CHARACTERS.find((c) => c.agent === agent)?.id ?? 'claude'
}

/**
 * Who to show: the chosen character, or with "auto" the agent heard from last (Claude-chan
 * before any). A character that isn't installed (a pack you don't have) falls back to Claude-chan.
 */
export function resolveCharacter(choice: CharacterChoice, lastAgent: AgentId | null, installed: ReadonlySet<CharacterId> = new Set(['claude'])): CharacterId {
  const want = choice !== 'auto' ? choice : lastAgent ? characterForAgent(lastAgent) : 'claude'
  return installed.has(want) ? want : 'claude'
}

/** What the app knows about each character right now. */
export interface CharacterInfo {
  id: CharacterId
  name: string
  installed: boolean
  /** For a pack: its version, and a picture of her (shojo:// URL) for settings. */
  version?: string
  picture?: string
  /** Her standing sticker, drawn when her Live2D model can't be. */
  sticker?: string
}
