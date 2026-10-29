/**
 * Parser for `claude -p --output-format stream-json --verbose --include-partial-messages`.
 * One JSON object per line; we only use the parts that drive the chat and the avatar.
 * Fixture: tests/fixtures/claude-print-stream.jsonl (real Claude Code 2.1.312 output).
 */

export type ClaudeStreamEvent =
  | { kind: 'init'; sessionId: string; model?: string }
  | { kind: 'messageStart' }
  | { kind: 'text'; text: string }
  | { kind: 'thinking' }
  | { kind: 'toolStart'; id: string; tool: string; detail?: string }
  | { kind: 'toolEnd'; id: string; ok: boolean }
  | { kind: 'result'; ok: boolean; text: string; sessionId?: string; denied: string[] }

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

/** Short, human-readable summary of what a tool call is doing, for the bubble. */
export function toolDetail(input: unknown): string | undefined {
  if (!isObj(input)) return undefined
  const pick = str(input.description) ?? str(input.file_path) ?? str(input.path) ?? str(input.pattern) ?? str(input.url) ?? str(input.query) ?? str(input.command)
  if (!pick) return undefined
  const name = pick.includes('/') && !pick.includes(' ') ? pick.split('/').pop()! : pick
  return name.length > 80 ? `${name.slice(0, 77)}…` : name
}

export function parseClaudeStreamLine(line: string): ClaudeStreamEvent[] {
  let o: unknown
  try {
    o = JSON.parse(line)
  } catch {
    return []
  }
  if (!isObj(o)) return []
  switch (o.type) {
    case 'system':
      return o.subtype === 'init' && str(o.session_id) ? [{ kind: 'init', sessionId: o.session_id as string, model: str(o.model) }] : []
    case 'stream_event': {
      // Subagent output (parent_tool_use_id set) is not shown in the bubble.
      if (o.parent_tool_use_id) return []
      const ev = isObj(o.event) ? o.event : {}
      if (ev.type === 'message_start') return [{ kind: 'messageStart' }]
      if (ev.type === 'content_block_start' && isObj(ev.content_block) && ev.content_block.type === 'thinking') return [{ kind: 'thinking' }]
      if (ev.type === 'content_block_delta' && isObj(ev.delta) && ev.delta.type === 'text_delta' && str(ev.delta.text)) {
        return [{ kind: 'text', text: ev.delta.text as string }]
      }
      return []
    }
    case 'assistant': {
      if (o.parent_tool_use_id) return []
      const content = isObj(o.message) && Array.isArray(o.message.content) ? o.message.content : []
      return content
        .filter((b): b is Obj => isObj(b) && b.type === 'tool_use')
        .map((b) => ({ kind: 'toolStart' as const, id: str(b.id) ?? '', tool: str(b.name) ?? 'tool', detail: toolDetail(b.input) }))
    }
    case 'user': {
      const content = isObj(o.message) && Array.isArray(o.message.content) ? o.message.content : []
      return content
        .filter((b): b is Obj => isObj(b) && b.type === 'tool_result')
        .map((b) => ({ kind: 'toolEnd' as const, id: str(b.tool_use_id) ?? '', ok: b.is_error !== true }))
    }
    case 'result': {
      const denied = Array.isArray(o.permission_denials)
        ? o.permission_denials.map((d) => (isObj(d) ? (str(d.tool_name) ?? 'tool') : 'tool'))
        : []
      return [{ kind: 'result', ok: o.subtype === 'success' && o.is_error !== true, text: str(o.result) ?? '', sessionId: str(o.session_id), denied }]
    }
    default:
      return []
  }
}

/** Line splitter for a byte stream: feed chunks, get complete lines. */
export class LineBuffer {
  private rest = ''
  push(chunk: string): string[] {
    this.rest += chunk
    const lines = this.rest.split('\n')
    this.rest = lines.pop() ?? ''
    return lines.filter((l) => l.trim())
  }
  flush(): string[] {
    const l = this.rest.trim()
    this.rest = ''
    return l ? [l] : []
  }
}
