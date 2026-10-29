import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { LineBuffer, parseClaudeStreamLine } from '@shared/claudeStream'
import type { ChatMessage, ChatStatus } from '@shared/ipc'
import type { Settings } from '@shared/settings'
import { COMPANION_SYSTEM_PROMPT, type ChatServiceEvents } from './chatService'
import { findOnPath } from './hookInstaller'
import { claudeConfigDir } from './paths'

type ClaudeCodeSettings = Settings['integrations']['claudeCode']

const MAX_MESSAGES = 80

/** Where the official installers and package managers put `claude` (apps launched from Finder get a bare PATH). */
export function claudeCliCandidates(home = homedir(), platform = process.platform): string[] {
  if (platform === 'win32') {
    const appData = process.env.APPDATA ?? join(home, 'AppData', 'Roaming')
    return [join(home, '.local', 'bin', 'claude.exe'), join(appData, 'npm', 'claude.cmd')]
  }
  return [
    join(home, '.local', 'bin', 'claude'),
    join(home, '.claude', 'local', 'claude'),
    '/opt/homebrew/bin/claude',
    '/usr/local/bin/claude',
    join(home, '.npm-global', 'bin', 'claude'),
    join(home, '.bun', 'bin', 'claude'),
    join(home, '.volta', 'bin', 'claude')
  ]
}

const isFile = (p: string): boolean => {
  try {
    return statSync(p).isFile()
  } catch {
    return false
  }
}

let shellPathCache: Promise<string | null> | null = null
/** PATH as the user's login shell sets it (macOS/Linux), so npm-installed `claude` finds node. */
export function loginShellPath(): Promise<string | null> {
  if (process.platform === 'win32') return Promise.resolve(null)
  shellPathCache ??= new Promise((resolve) => {
    const shell = process.env.SHELL || '/bin/zsh'
    execFile(shell, ['-ilc', 'printf "__P__%s__P__" "$PATH"'], { timeout: 5000, env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined } }, (err, out) => {
      const m = /__P__(.*)__P__/.exec(String(out ?? ''))
      resolve(err && !m ? null : (m?.[1] ?? null))
    })
  })
  return shellPathCache
}

export async function findClaudeCli(override: string): Promise<{ path: string | null; env: NodeJS.ProcessEnv }> {
  const shellPath = await loginShellPath()
  const extra = claudeCliCandidates().map((p) => p.replace(/[/\\][^/\\]+$/, ''))
  const PATH = [shellPath, process.env.PATH, ...extra].filter(Boolean).join(delimiter)
  const env: NodeJS.ProcessEnv = { ...process.env, PATH }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.CLAUDECODE
  if (override) return { path: existsSync(override) ? override : null, env }
  return { path: findOnPath('claude', env) ?? claudeCliCandidates().find(isFile) ?? null, env }
}

export interface ClaudeSession {
  sessionId: string
  /** Folder the session runs in (from its transcript). */
  cwd: string | null
  /** Last activity, epoch ms (transcript modification time). */
  updatedAt: number
}

/** The folder a transcript's session runs in: the first `cwd` in its first ~256 KB. */
function transcriptCwd(file: string): string | null {
  let fd: number | undefined
  try {
    fd = openSync(file, 'r')
    const buf = Buffer.alloc(256 * 1024)
    const n = readSync(fd, buf, 0, buf.length, 0)
    for (const line of buf.subarray(0, n).toString('utf8').split('\n')) {
      if (!line.includes('"cwd"')) continue
      try {
        const cwd = JSON.parse(line).cwd
        if (typeof cwd === 'string' && cwd) return cwd
      } catch {
        // a line cut off at the buffer end
      }
    }
    return null
  } catch {
    return null
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

/**
 * Your most recently used Claude Code session, from the transcripts Claude Code keeps in
 * <config>/projects/<project>/<session-id>.jsonl (terminal sessions and hers alike).
 */
export function latestClaudeSession(configDir = claudeConfigDir()): ClaudeSession | null {
  const root = join(configDir, 'projects')
  let best: { file: string; sessionId: string; mtime: number } | null = null
  let projects: string[]
  try {
    projects = readdirSync(root)
  } catch {
    return null
  }
  for (const p of projects) {
    let files: string[]
    try {
      files = readdirSync(join(root, p))
    } catch {
      continue
    }
    for (const f of files) {
      if (!f.endsWith('.jsonl')) continue
      const file = join(root, p, f)
      try {
        const st = statSync(file)
        if (st.isFile() && (!best || st.mtimeMs > best.mtime)) best = { file, sessionId: f.slice(0, -6), mtime: st.mtimeMs }
      } catch {
        // vanished
      }
    }
  }
  return best ? { sessionId: best.sessionId, cwd: transcriptCwd(best.file), updatedAt: best.mtime } : null
}

/** Which session a message continues, and in which folder. null resume = a new session. */
export function chatTarget(cfg: ClaudeCodeSettings, latest: ClaudeSession | null, fresh = false): { resume: string | null; cwd: string } {
  const ownCwd = cfg.chatCwd && existsSync(cfg.chatCwd) ? cfg.chatCwd : homedir()
  if (fresh) return { resume: null, cwd: ownCwd }
  if (cfg.chatTarget === 'latest' && latest) return { resume: latest.sessionId, cwd: latest.cwd && existsSync(latest.cwd) ? latest.cwd : ownCwd }
  return { resume: cfg.chatSessionId, cwd: ownCwd }
}

export type Spawner = (cmd: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv }) => ChildProcessWithoutNullStreams

export function buildClaudeArgs(cfg: ClaudeCodeSettings, resume: string | null = cfg.chatSessionId, extraPrompt = ''): string[] {
  const system = extraPrompt ? `${COMPANION_SYSTEM_PROMPT}\n\n${extraPrompt}` : COMPANION_SYSTEM_PROMPT
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--append-system-prompt', system]
  if (cfg.chatPermissionMode !== 'default') args.push('--permission-mode', cfg.chatPermissionMode)
  if (cfg.chatModel) args.push('--model', cfg.chatModel)
  if (resume) args.push('--resume', resume)
  else args.push('--name', 'Claude Shojo')
  return args
}

/**
 * Chat through the user's own Claude Code (`claude -p`): no API key, the user's
 * subscription and settings, and the conversation is a normal Claude Code session
 * that `claude --resume` can open in a terminal. Same events as ChatService.
 */
export class ClaudeCodeChat extends EventEmitter<ChatServiceEvents> {
  private messages: ChatMessage[] = []
  private status: ChatStatus = { phase: 'idle' }
  private child: ChildProcessWithoutNullStreams | null = null
  private canceled = false
  private speechSeq = 0
  /** "New chat" was pressed: the next message starts a new session. */
  private fresh = false

  constructor(
    private readonly getSettings: () => ClaudeCodeSettings,
    private readonly saveSessionId: (id: string | null) => void,
    private readonly locate: (override: string) => Promise<{ path: string | null; env: NodeJS.ProcessEnv }> = findClaudeCli,
    private readonly spawner: Spawner = (cmd, args, opts) => spawn(cmd, args, { ...opts, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }),
    private readonly findLatest: () => ClaudeSession | null = () => latestClaudeSession(),
    /** Extra system-prompt text (the Japanese voice line instruction). */
    private readonly getExtraPrompt: () => string = () => ''
  ) {
    super()
  }

  snapshot(): { messages: ChatMessage[]; status: ChatStatus } {
    return { messages: [...this.messages], status: this.status }
  }

  private setStatus(s: ChatStatus): void {
    this.status = s
    this.emit('status', s)
  }

  private push(m: ChatMessage): void {
    this.messages.push(m)
    if (this.messages.length > MAX_MESSAGES) this.messages.splice(0, this.messages.length - MAX_MESSAGES)
    this.emit('message', m)
  }

  reset(): void {
    this.cancel()
    this.messages = []
    this.fresh = true
    this.saveSessionId(null)
    this.setStatus({ phase: 'idle' })
  }

  cancel(): void {
    if (!this.child) return
    this.canceled = true
    this.child.kill('SIGINT')
  }

  private fail(message: string, sessionId: string): void {
    this.push({ id: randomUUID(), role: 'assistant', text: message, error: true })
    this.setStatus({ phase: 'error', message })
    this.emit('avatar', { type: 'error', source: 'claude-code', sessionId, message })
  }

  async send(text: string): Promise<void> {
    const prompt = text.trim()
    if (!prompt) return
    if (this.child) throw new Error('Claude is still replying. Wait for the reply or press Stop.')
    const cfg = this.getSettings()
    const sessionId = 'shojo-chat'
    this.push({ id: randomUUID(), role: 'user', text: prompt })
    this.setStatus({ phase: 'waiting' })
    this.emit('avatar', { type: 'prompt.submitted', source: 'claude-code', sessionId })

    const { path, env } = await this.locate(cfg.cliPath)
    if (!path) {
      return this.fail(
        cfg.cliPath
          ? `Claude Code was not found at ${cfg.cliPath}. Fix the path in Settings → Chat.`
          : 'Claude Code (the `claude` command) was not found. Install it from claude.com/claude-code, or set its path in Settings → Chat.',
        sessionId
      )
    }
    const { resume, cwd } = chatTarget(cfg, cfg.chatTarget === 'latest' ? this.findLatest() : null, this.fresh)
    this.fresh = false

    const reply: ChatMessage = { id: randomUUID(), role: 'assistant', text: '' }
    let speaking = false
    let stderr = ''
    let result: { ok: boolean; text: string; denied: string[] } | null = null
    const tools = new Map<string, string>()
    const lines = new LineBuffer()
    this.canceled = false

    let child: ChildProcessWithoutNullStreams
    try {
      child = this.spawner(path, buildClaudeArgs(cfg, resume, this.getExtraPrompt()), { cwd, env })
    } catch (e) {
      return this.fail(`Could not start Claude Code: ${(e as Error).message}`, sessionId)
    }
    this.child = child

    const say = (t: string): void => {
      if (!speaking) {
        speaking = true
        this.push(reply)
        this.setStatus({ phase: 'streaming', messageId: reply.id })
        this.speechSeq++
        this.emit('avatar', { type: 'speech.start', source: 'claude-code', sessionId, lipSync: 'text' })
      }
      reply.text += t
      this.emit('delta', { messageId: reply.id, text: t })
    }

    const handle = (line: string): void => {
      for (const ev of parseClaudeStreamLine(line)) {
        switch (ev.kind) {
          case 'init':
            if (ev.sessionId !== cfg.chatSessionId) this.saveSessionId(ev.sessionId)
            break
          case 'messageStart':
            // A later turn of the same reply (after tool use): start a new paragraph.
            if (reply.text && !reply.text.endsWith('\n')) say('\n\n')
            break
          case 'thinking':
            this.emit('avatar', { type: 'thinking.start', source: 'claude-code', sessionId })
            break
          case 'text':
            say(ev.text)
            break
          case 'toolStart':
            tools.set(ev.id, ev.tool)
            this.emit('avatar', { type: 'tool.start', source: 'claude-code', sessionId, tool: ev.tool, detail: ev.detail })
            break
          case 'toolEnd':
            this.emit('avatar', { type: 'tool.end', source: 'claude-code', sessionId, tool: tools.get(ev.id) ?? 'tool', ok: ev.ok })
            break
          case 'result':
            result = ev
            if (ev.sessionId) this.saveSessionId(ev.sessionId)
            break
        }
      }
    }

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (d: string) => lines.push(d).forEach(handle))
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (d: string) => (stderr = (stderr + d).slice(-2000)))
    child.stdin.on('error', () => {})
    child.stdin.end(prompt)

    await new Promise<void>((resolve) => {
      child.on('error', (e) => {
        stderr += e.message
        resolve()
      })
      child.on('close', () => resolve())
    })
    lines.flush().forEach(handle)
    this.child = null

    const r = result as { ok: boolean; text: string; denied: string[] } | null
    if (this.canceled) {
      this.setStatus({ phase: 'idle' })
      this.emit('avatar', { type: 'waiting.user', source: 'claude-code', sessionId })
    } else if (r && r.ok) {
      if (!speaking && r.text) say(r.text)
      if (r.denied.length) say(`\n\n(I needed permission for ${[...new Set(r.denied)].join(', ')}. Change the permission mode in Settings → Chat, or continue in a terminal.)`)
      this.setStatus({ phase: 'idle' })
      this.emit('avatar', { type: 'turn.complete', source: 'claude-code', sessionId })
    } else {
      const why = r?.text || stderr.trim().split('\n').slice(-3).join(' ') || 'Claude Code exited without a reply.'
      // A session that can't be resumed (deleted, other machine) is replaced by a new one next time.
      if (/no conversation found|session.*not found/i.test(why)) {
        this.saveSessionId(null)
        this.fresh = true
      }
      this.fail(`Claude Code: ${why}`, sessionId)
    }

    if (speaking) {
      const seq = this.speechSeq
      const estimateMs = (reply.text.length / 12) * 1000 + 5000
      setTimeout(() => {
        if (this.speechSeq === seq) this.emit('avatar', { type: 'speech.end', source: 'claude-code', sessionId })
      }, estimateMs).unref?.()
    }
  }
}
