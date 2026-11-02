import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { CLAUDE_CODE_HOOK_EVENTS, hookEntryFor } from '@shared/claudeCode'
import type { AgentId } from '@shared/characters'

/** Every command we install contains this marker, so we only ever touch our own entries. */
export const HOOK_MARKER = 'claude-shojo-hook'


export type HookRuntime = { kind: 'node'; nodePath: string } | { kind: 'electron'; execPath: string }

type Json = Record<string, unknown>
interface HookCommand {
  type: string
  command?: string
  async?: boolean
  timeout?: number
}
interface MatcherGroup {
  matcher?: string
  hooks?: HookCommand[]
}

const fwd = (p: string): string => p.replace(/\\/g, '/')
const q = (p: string): string => `"${fwd(p).replace(/"/g, '\\"')}"`

export function buildHookCommand(runtime: HookRuntime, scriptPath: string, agent: AgentId = 'claude-code'): string {
  // The relay script tells the app which agent called it (Claude Code is the default).
  const arg = agent === 'codex' ? ' codex' : ''
  if (runtime.kind === 'node') {
    const node = runtime.nodePath === 'node' ? 'node' : q(runtime.nodePath)
    return `${node} ${q(scriptPath)}${arg}`
  }
  // Electron's own binary can act as Node. POSIX-shell env prefix: Claude Code runs hook
  // commands through bash (Git Bash on Windows).
  return `ELECTRON_RUN_AS_NODE=1 ${q(runtime.execPath)} ${q(scriptPath)}${arg}`
}

function isOurs(h: HookCommand): boolean {
  return typeof h?.command === 'string' && h.command.includes(HOOK_MARKER)
}

/** Return a copy of Claude Code settings with all Claude Shojo hooks removed. */
export function removeShojoHooks(settings: Json): Json {
  const out: Json = structuredClone(settings)
  const hooks = out.hooks as Record<string, MatcherGroup[]> | undefined
  if (!hooks || typeof hooks !== 'object') return out
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) continue
    const kept = groups
      .map((g) => (Array.isArray(g?.hooks) ? { ...g, hooks: g.hooks.filter((h) => !isOurs(h)) } : g))
      .filter((g) => !Array.isArray(g?.hooks) || g.hooks.length > 0)
    if (kept.length) hooks[event] = kept
    else delete hooks[event]
  }
  if (Object.keys(hooks).length === 0) delete out.hooks
  return out
}

/** Return a copy of Claude Code settings with Claude Shojo hooks (re)installed. Idempotent. */
export function addShojoHooks(settings: Json, command: string, events: readonly string[] = CLAUDE_CODE_HOOK_EVENTS): Json {
  const out = removeShojoHooks(settings)
  const hooks = ((out.hooks as Record<string, MatcherGroup[]>) ??= {})
  for (const event of events) {
    hooks[event] = [...(Array.isArray(hooks[event]) ? hooks[event] : []), hookEntryFor(event, command)]
  }
  return out
}

/** The distinct commands of the installed Claude Shojo hooks. */
export function shojoHookCommands(settings: Json): string[] {
  const hooks = settings.hooks as Record<string, MatcherGroup[]> | undefined
  if (!hooks || typeof hooks !== 'object') return []
  const out = new Set<string>()
  for (const groups of Object.values(hooks)) {
    if (!Array.isArray(groups)) continue
    for (const g of groups) for (const h of g?.hooks ?? []) if (isOurs(h)) out.add(h.command!)
  }
  return [...out]
}

export function listShojoHookEvents(settings: Json): string[] {
  const hooks = settings.hooks as Record<string, MatcherGroup[]> | undefined
  if (!hooks || typeof hooks !== 'object') return []
  return Object.entries(hooks)
    .filter(([, groups]) => Array.isArray(groups) && groups.some((g) => g?.hooks?.some(isOurs)))
    .map(([e]) => e)
}

/** Find an executable on PATH (honours PATHEXT on Windows). */
export function findOnPath(name: string, env: NodeJS.ProcessEnv = process.env, platform = process.platform): string | null {
  const dirs = (env.PATH ?? env.Path ?? '').split(platform === 'win32' ? ';' : delimiter).filter(Boolean)
  const exts = platform === 'win32' ? (env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';') : ['']
  for (const d of dirs) {
    for (const ext of exts) {
      const candidate = join(d, name + ext.toLowerCase())
      const candidateUpper = join(d, name + ext)
      for (const c of [candidate, candidateUpper]) {
        try {
          if (statSync(c).isFile()) return c
        } catch {
          // not here
        }
      }
    }
  }
  return null
}

/** macOS runs a quarantined app from a temporary, randomised copy ("App Translocation"). */
export function isTranslocated(execPath: string): boolean {
  return execPath.includes('/AppTranslocation/')
}

/**
 * A path to this app's binary that will still exist after a restart. A translocated copy
 * disappears when the app quits, so hooks pointing at it fail silently; use the same app
 * in /Applications (or ~/Applications) instead, or null if it isn't there.
 */
export function stableExecPath(execPath: string, exists: (p: string) => boolean = existsSync, home = homedir()): string | null {
  if (!isTranslocated(execPath)) return execPath
  const m = /\/([^/]+\.app)\/(Contents\/.+)$/.exec(execPath)
  if (!m) return null
  for (const dir of ['/Applications', join(home, 'Applications')]) {
    const candidate = `${dir}/${m[1]}/${m[2]}`
    if (exists(candidate)) return candidate
  }
  return null
}

/** Where Node.js usually lives besides PATH: apps opened from Finder get a bare PATH. */
export function nodeSearchDirs(home = homedir(), platform = process.platform): string[] {
  if (platform === 'win32') return []
  return ['/opt/homebrew/bin', '/usr/local/bin', join(home, '.volta/bin'), join(home, '.local/bin'), join(home, '.nix-profile/bin'), '/run/current-system/sw/bin']
}

/**
 * Find Node.js for the hooks: PATH, the usual install folders, then the login shell's PATH
 * (nvm, asdf and friends). Returns null if there's none.
 */
export function findNode(env: NodeJS.ProcessEnv = process.env, platform = process.platform, askShell = loginShellNode): string | null {
  const extra = nodeSearchDirs(undefined, platform).join(delimiter)
  const found = findOnPath('node', { ...env, PATH: [env.PATH ?? env.Path ?? '', extra].filter(Boolean).join(platform === 'win32' ? ';' : delimiter) }, platform)
  return found ?? (platform === 'win32' ? null : askShell(env))
}

function loginShellNode(env: NodeJS.ProcessEnv): string | null {
  try {
    const shell = env.SHELL || '/bin/zsh'
    const out = execFileSync(shell, ['-lic', 'command -v node'], { encoding: 'utf8', timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] })
    const path = out.trim().split('\n').pop()?.trim()
    return path && path.startsWith('/') && existsSync(path) ? path : null
  } catch {
    return null
  }
}

export interface HookInstallerOptions {
  /** Claude Code's settings.json, or Codex's hooks.json (same "hooks" shape). */
  settingsPath: string
  /** Which agent's hooks these are (default Claude Code). */
  agent?: AgentId
  /** Events to subscribe to (default: Claude Code's). */
  events?: readonly string[]
  /** ~/.claude-shojo — the hook script is copied here so app updates/moves don't break it. */
  homeDir: string
  hookSourcePath: string
  runtime: HookRuntime
}

export class HookInstaller {
  constructor(private readonly opts: HookInstallerOptions) {}

  get installedScriptPath(): string {
    return join(this.opts.homeDir, `${HOOK_MARKER}.cjs`)
  }

  get command(): string {
    return buildHookCommand(this.opts.runtime, this.installedScriptPath, this.opts.agent)
  }

  get events(): readonly string[] {
    return this.opts.events ?? CLAUDE_CODE_HOOK_EVENTS
  }

  get settingsPath(): string {
    return this.opts.settingsPath
  }

  get runtimeKind(): HookRuntime['kind'] {
    return this.opts.runtime.kind
  }

  private readSettings(): Json {
    if (!existsSync(this.opts.settingsPath)) return {}
    const text = readFileSync(this.opts.settingsPath, 'utf8')
    if (!text.trim()) return {}
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      throw new Error(
        `${this.opts.settingsPath} is not valid JSON, so it was left untouched. Fix it or add the hooks manually (see docs/CLAUDE_CODE_INTEGRATION.md).`
      )
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`${this.opts.settingsPath} does not contain a JSON object.`)
    }
    return parsed as Json
  }

  private writeSettings(next: Json): string | undefined {
    mkdirSync(dirname(this.opts.settingsPath), { recursive: true })
    let backupPath: string | undefined
    if (existsSync(this.opts.settingsPath)) {
      backupPath = `${this.opts.settingsPath}.shojo-backup-${new Date().toISOString().replace(/[:.]/g, '-')}`
      copyFileSync(this.opts.settingsPath, backupPath)
    }
    const tmp = `${this.opts.settingsPath}.shojo-tmp`
    writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8')
    renameSync(tmp, this.opts.settingsPath)
    return backupPath
  }

  status(): { installed: boolean; events: string[] } {
    try {
      const events = listShojoHookEvents(this.readSettings())
      return { installed: events.length > 0, events }
    } catch {
      return { installed: false, events: [] }
    }
  }

  install(): { backupPath?: string } {
    mkdirSync(this.opts.homeDir, { recursive: true })
    copyFileSync(this.opts.hookSourcePath, this.installedScriptPath)
    const current = this.readSettings()
    return { backupPath: this.writeSettings(addShojoHooks(current, this.command, this.events)) }
  }

  /**
   * Keep installed hooks working: if the app moved, was updated or Node.js changed, the
   * installed command no longer matches; rewrite it (and refresh the script). Does nothing
   * when the hooks aren't installed. Returns true if it changed anything.
   */
  repair(): boolean {
    const current = this.readSettings()
    const commands = shojoHookCommands(current)
    if (!commands.length) return false
    const scriptStale =
      !existsSync(this.installedScriptPath) || readFileSync(this.installedScriptPath, 'utf8') !== readFileSync(this.opts.hookSourcePath, 'utf8')
    const allEvents = listShojoHookEvents(current).length === this.events.length
    if (!scriptStale && allEvents && commands.length === 1 && commands[0] === this.command) return false
    this.install()
    return true
  }

  uninstall(): void {
    const current = this.readSettings()
    if (listShojoHookEvents(current).length === 0) return
    this.writeSettings(removeShojoHooks(current))
  }
}
