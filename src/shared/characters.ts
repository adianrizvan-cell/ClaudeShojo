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
  /** Her bundled Live2D model (resources/models/<id>), installed into the model library. */
  modelId: string
  /** Drawn instead when her model isn't available: her standing sticker. */
  sticker?: string
}

export const CHARACTERS: readonly Character[] = [
  { id: 'claude', name: 'Claude-chan', agent: 'claude-code', agentName: 'Claude Code', modelId: 'claude-chan' },
  { id: 'codex', name: 'Codex-chan', agent: 'codex', agentName: 'Codex', modelId: 'codex-chan', sticker: 'shojo://characters/codex/body.png' }
]

export const CHARACTER_CHOICES = ['auto', 'claude', 'codex'] as const

export function characterById(id: CharacterId): Character {
  return CHARACTERS.find((c) => c.id === id) ?? CHARACTERS[0]
}

export function characterForAgent(agent: AgentId): CharacterId {
  return CHARACTERS.find((c) => c.agent === agent)?.id ?? 'claude'
}

/** Who to show: the chosen character, or with "auto" the agent heard from last (Claude-chan before any). */
export function resolveCharacter(choice: CharacterChoice, lastAgent: AgentId | null): CharacterId {
  if (choice !== 'auto') return choice
  return lastAgent ? characterForAgent(lastAgent) : 'claude'
}
