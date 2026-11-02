import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { EMOTE_DESCRIPTIONS, EMOTE_EXTENSIONS, EMOTE_KEYS, type EmoteKey } from '@shared/emotes'
import { resolveInside } from './paths'

/**
 * One character's emote images for the thought bubble: the app's own plus the user's
 * folder. Served as shojo://emotes/<prefix><app|user>/<key>/<file> (Claude-chan has no
 * prefix; Codex-chan's is "codex/").
 */
export class EmoteLibrary {
  constructor(private readonly dirs: { app: string; user: string; prefix?: string }) {}

  get userDir(): string {
    return this.dirs.user
  }

  list(): Record<EmoteKey, string[]> {
    const out = Object.fromEntries(EMOTE_KEYS.map((k) => [k, [] as string[]])) as Record<EmoteKey, string[]>
    for (const source of ['app', 'user'] as const) {
      for (const key of EMOTE_KEYS) {
        const dir = join(this.dirs[source], key)
        if (!existsSync(dir)) continue
        for (const f of readdirSync(dir).sort()) {
          if (EMOTE_EXTENSIONS.includes(extname(f).toLowerCase())) out[key].push(`shojo://emotes/${this.dirs.prefix ?? ''}${source}/${key}/${encodeURIComponent(f)}`)
        }
      }
    }
    return out
  }

  /** Create the user's emote folders (one per state, with a note) and return the root. */
  ensureUserFolders(): string {
    for (const key of EMOTE_KEYS) mkdirSync(join(this.dirs.user, key), { recursive: true })
    const readme = join(this.dirs.user, 'README.txt')
    if (!existsSync(readme)) {
      writeFileSync(
        readme,
        [
          'Claude Shojo emotes',
          '',
          'Put images (PNG, GIF, WebP, SVG; square, transparent background, about 256 px) into these folders.',
          'She shows them in her thought bubble, one at a time, while that is happening:',
          '',
          ...EMOTE_KEYS.map((k) => `  ${k.padEnd(10)} ${EMOTE_DESCRIPTIONS[k]}`),
          '',
          'Changes apply immediately.'
        ].join('\n')
      )
    }
    return this.dirs.user
  }

  resolve(pathname: string): string | null {
    const [source, ...rest] = pathname.replace(/^\/+/, '').split('/')
    if (source !== 'app' && source !== 'user') return null
    const p = resolveInside(this.dirs[source], rest.join('/'))
    return p && EMOTE_EXTENSIONS.includes(extname(p).toLowerCase()) && existsSync(p) ? p : null
  }
}
