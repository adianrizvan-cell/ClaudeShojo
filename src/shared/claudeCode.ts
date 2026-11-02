import type { AvatarEvent } from './events'

/**
 * Claude Code hook events this app subscribes to. Names verified against the
 * Claude Code CLI (2.1.x) hook schema. Hooks are installed as `async: true`
 * command hooks so they never block or alter Claude Code's behaviour.
 */
export const CLAUDE_CODE_HOOK_EVENTS = [
  'SessionStart',
  'SessionEnd',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'PermissionRequest',
  'PermissionDenied',
  'Notification',
  'Stop',
  'StopFailure',
  'SubagentStart',
  'SubagentStop',
  'PreCompact'
] as const
export type ClaudeCodeHookEvent = (typeof CLAUDE_CODE_HOOK_EVENTS)[number]

/**
 * Codex hook events this app subscribes to (~/.codex/hooks.json). Codex's hooks use the
 * same JSON shape and payload fields as Claude Code's (verified against openai/codex:
 * codex-rs/protocol/src/hooks.rs and codex-rs/hooks/schema), so the same mapping applies.
 */
export const CODEX_HOOK_EVENTS = [
  'SessionStart',
  'SessionEnd',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PermissionRequest',
  'Stop',
  'SubagentStart',
  'SubagentStop',
  'PreCompact'
] as const

/** Events whose matcher applies to tool names (installed with matcher "*"). */
export const CLAUDE_CODE_TOOL_EVENTS: ReadonlySet<string> = new Set([
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'PermissionRequest',
  'PermissionDenied'
])

/**
 * Events installed as synchronous hooks. Verified with Claude Code 2.1.x: in print
 * mode the CLI can exit before an async Stop hook finishes, so the end-of-turn signal
 * was lost. The relay script prints nothing and exits 0 within 1.5 s (immediately when
 * the app is not running), so running these synchronously cannot affect Claude Code.
 */
export const CLAUDE_CODE_SYNC_EVENTS: ReadonlySet<string> = new Set(['Stop', 'StopFailure'])

/** The hook entry (matcher group) installed for one event. */
export function hookEntryFor(event: string, command: string): { matcher?: string; hooks: Array<{ type: 'command'; command: string; async: boolean; timeout: number }> } {
  return {
    ...(CLAUDE_CODE_TOOL_EVENTS.has(event) ? { matcher: '*' } : {}),
    hooks: [{ type: 'command', command, async: !CLAUDE_CODE_SYNC_EVENTS.has(event), timeout: 5 }]
  }
}

export interface MapOptions {
  /** When false, tool details (commands, file names, patterns) are not forwarded. */
  includeDetails: boolean
}

const s = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined)

function clip(text: string, max = 60): string {
  const oneLine = text.replace(/\s+/g, ' ').trim()
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine
}

function basename(p: string): string {
  const parts = p.split(/[\\/]/)
  return parts[parts.length - 1] || p
}

/** A short, privacy-conscious description of what a tool call is doing. */
export function describeToolInput(tool: string, input: unknown): string | undefined {
  if (!input || typeof input !== 'object') return undefined
  const i = input as Record<string, unknown>
  switch (tool) {
    case 'Bash':
    case 'PowerShell':
      return s(i.description) ? clip(s(i.description)!) : s(i.command) ? clip(s(i.command)!, 48) : undefined
    case 'Read':
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit': {
      const p = s(i.file_path) ?? s(i.notebook_path) ?? s(i.path)
      return p ? basename(p) : undefined
    }
    case 'Grep':
    case 'Glob':
      return s(i.pattern) ? clip(s(i.pattern)!, 40) : undefined
    case 'WebFetch': {
      const url = s(i.url)
      if (!url) return undefined
      try {
        return new URL(url).host
      } catch {
        return undefined
      }
    }
    case 'WebSearch':
      return s(i.query) ? clip(s(i.query)!, 48) : undefined
    case 'Task':
    case 'Agent':
      return s(i.description) ? clip(s(i.description)!) : undefined
    default:
      return undefined
  }
}

/** Tools that represent Claude waiting on the user rather than working. */
const ASKS_USER = new Set(['AskUserQuestion'])

/**
 * Translate one Claude Code hook payload (the JSON Claude Code writes to the hook's
 * stdin) into avatar events. Unknown or malformed payloads produce no events.
 */
export function mapClaudeCodeHook(payload: unknown, opts: MapOptions = { includeDetails: true }): AvatarEvent[] {
  if (!payload || typeof payload !== 'object') return []
  const p = payload as Record<string, unknown>
  const name = s(p.hook_event_name)
  if (!name) return []
  const base = { source: 'claude-code' as const, sessionId: s(p.session_id) }
  const tool = s(p.tool_name)
  const detail = opts.includeDetails && tool ? describeToolInput(tool, p.tool_input) : undefined

  switch (name) {
    case 'SessionStart':
      return [{ ...base, type: 'session.start', label: s(p.source) }]
    case 'SessionEnd':
      return [{ ...base, type: 'session.end' }]
    case 'UserPromptSubmit':
      return [{ ...base, type: 'prompt.submitted' }]
    case 'PreToolUse':
      if (tool && ASKS_USER.has(tool)) {
        return [{ ...base, type: 'permission.request', tool: undefined, message: 'Claude has a question for you' }]
      }
      return [{ ...base, type: 'tool.start', tool: tool ?? 'tool', detail }]
    case 'PostToolUse':
      return [{ ...base, type: 'tool.end', tool: tool ?? 'tool', ok: true }]
    case 'PostToolUseFailure':
      return [{ ...base, type: 'tool.end', tool: tool ?? 'tool', ok: false }]
    case 'PermissionRequest':
      return [{ ...base, type: 'permission.request', tool }]
    case 'PermissionDenied':
      return [{ ...base, type: 'permission.resolved', granted: false }]
    case 'Notification': {
      const kind = s(p.notification_type)
      const message = opts.includeDetails ? s(p.message) && clip(s(p.message)!, 80) : undefined
      if (kind === 'permission_prompt' || kind === 'elicitation_dialog') {
        return [{ ...base, type: 'permission.request', tool, message: message ?? 'Claude needs your input' }]
      }
      if (kind === 'idle_prompt') return [{ ...base, type: 'waiting.user', message: 'Waiting for your next message' }]
      return []
    }
    case 'Stop':
      return [{ ...base, type: 'turn.complete' }]
    case 'StopFailure': {
      const err = s(p.error_type) ?? s(p.error) ?? s(p.reason)
      return [{ ...base, type: 'error', message: err ? `Claude Code error: ${clip(err, 60)}` : 'Claude Code hit an error' }]
    }
    case 'SubagentStart':
      return [{ ...base, type: 'tool.start', tool: 'Subagent', detail: opts.includeDetails ? s(p.agent_type) : undefined }]
    case 'SubagentStop':
      return [{ ...base, type: 'thinking.start' }]
    case 'PreCompact':
      return [{ ...base, type: 'thinking.start', label: 'Compacting context…' }]
    default:
      return []
  }
}
