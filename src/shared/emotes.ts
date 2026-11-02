import type { AvatarSnapshot } from './stateMachine'

/**
 * Emotes shown in her thought bubble. Each key is a folder of images
 * (resources/emotes/<key>/ in the app, plus <userData>/emotes/<key>/ for your own);
 * without images the emoji fallback is shown.
 */
export const EMOTE_KEYS = ['thinking', 'working', 'reading', 'editing', 'running', 'searching', 'web', 'waiting', 'success', 'error', 'sleepy', 'music'] as const
export type EmoteKey = (typeof EMOTE_KEYS)[number]

export const EMOTE_FALLBACK: Record<EmoteKey, string[]> = {
  thinking: ['🤔', '💭', '❓'],
  working: ['⚙️', '✨', '💪'],
  reading: ['📖', '👀'],
  editing: ['✏️', '📝'],
  running: ['💻', '⚡'],
  searching: ['🔍', '🔎'],
  web: ['🌐', '🛰️'],
  waiting: ['🙋', '❗'],
  success: ['🎉', '✨', '💖'],
  error: ['💦', '😵'],
  sleepy: ['💤'],
  music: ['🎵', '🎶']
}

export const EMOTE_DESCRIPTIONS: Record<EmoteKey, string> = {
  thinking: 'Claude is thinking',
  working: 'Working (any other tool)',
  reading: 'Reading files',
  editing: 'Editing or writing files',
  running: 'Running commands',
  searching: 'Searching files',
  web: 'Searching or reading the web',
  waiting: 'Waiting for your approval',
  success: 'Finished',
  error: 'Something went wrong',
  sleepy: 'Idle for a long time',
  music: 'Dancing to music'
}

export const EMOTE_EXTENSIONS = ['.png', '.gif', '.webp', '.apng', '.jpg', '.jpeg', '.svg']

/** Which emote folder fits the tool Claude Code is running. */
export function emoteForTool(tool: string | undefined): EmoteKey {
  const t = (tool ?? '').toLowerCase()
  if (/^(read|notebookread|view|read_file|view_image)$/.test(t)) return 'reading'
  // Codex edits through apply_patch.
  if (/^(edit|multiedit|write|notebookedit|str_replace|create|apply_patch)/.test(t)) return 'editing'
  if (/^(bash|powershell|shell|bashoutput|killshell|monitor)/.test(t)) return 'running'
  if (/^(grep|glob|ls|lsp|search)/.test(t)) return 'searching'
  if (/^web/.test(t)) return 'web'
  return 'working'
}

/** The emote to think about right now, or null for no thought bubble. */
export function emoteFor(snap: Pick<AvatarSnapshot, 'state' | 'sleepy' | 'tool'>, dancing = false): EmoteKey | null {
  switch (snap.state) {
    case 'thinking':
      return 'thinking'
    case 'working':
      return emoteForTool(snap.tool)
    case 'waitingApproval':
      return 'waiting'
    case 'success':
      return 'success'
    case 'error':
      return 'error'
    case 'idle':
      return dancing ? 'music' : snap.sleepy ? 'sleepy' : null
    case 'listening':
      return dancing ? 'music' : null
    default:
      return null
  }
}
