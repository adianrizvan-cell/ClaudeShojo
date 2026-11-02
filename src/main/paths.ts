import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

/**
 * Resolve `rel` inside `base`, refusing anything that escapes it (`..`, absolute
 * paths, drive letters, encoded traversal). Returns null when unsafe.
 */
export function resolveInside(base: string, rel: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(rel)
  } catch {
    return null
  }
  if (decoded.includes('\0')) return null
  if (isAbsolute(decoded) || /^[a-zA-Z]:/.test(decoded)) return null
  const root = resolve(base)
  const target = resolve(root, decoded)
  const r = relative(root, target)
  if (r === '' || r.startsWith('..') || isAbsolute(r)) return null
  return target.startsWith(root + sep) ? target : null
}

/**
 * Per-user directory shared between the app and the Claude Code hook script.
 * Holds bridge.json (port + per-launch token) and the installed hook script.
 * Overridable for tests via SHOJO_HOME.
 */
export function shojoHome(): string {
  return process.env.SHOJO_HOME || join(homedir(), '.claude-shojo')
}

/** Claude Code's config folder (~/.claude, or CLAUDE_CONFIG_DIR). */
export function claudeConfigDir(): string {
  return process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
}

/** Codex's user hooks file (~/.codex/hooks.json, or $CODEX_HOME/hooks.json). */
export function codexHooksPath(): string {
  return join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'hooks.json')
}

export function claudeUserSettingsPath(): string {
  const configDir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
  return join(configDir, 'settings.json')
}
