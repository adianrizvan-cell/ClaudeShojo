import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { unzipSync } from 'fflate'
import { CHARACTERS, type CharacterId } from '@shared/characters'
import { resolveInside } from './paths'

/**
 * Character packs: a character that isn't built into the app (Codex-chan) comes as a
 * .shojopack file, a zip with:
 *
 *   manifest.json   { "format": 1, "id": "codex", "name": "Codex-chan", "version": "1.0.0",
 *                     "model": "model/<name>.model3.json", "sticker": "sticker.png" }
 *   emotes/<state>/*.png   her thought-bubble emotes
 *   sticker.png            drawn when her Live2D model can't be (optional)
 *   model/…                her Live2D export (optional)
 *
 * Installing checks every entry first (no absolute or ".." paths, only expected file
 * types, size limits), unpacks into a temporary folder and then swaps it into
 * <userData>/packs/<id>.
 */

export interface PackManifest {
  format: 1
  id: CharacterId
  name: string
  version: string
  /** Path of her .model3.json inside the pack. */
  model?: string
  /** Path of her sticker inside the pack. */
  sticker?: string
}

const MAX_FILES = 2000
const MAX_BYTES = 400 * 1024 * 1024
const ALLOWED = /\.(png|webp|jpe?g|gif|json|moc3|txt|md)$/i

/** Characters that come as packs (the rest are built in). */
const PACK_IDS: ReadonlySet<string> = new Set(CHARACTERS.filter((c) => c.pack).map((c) => c.id))

export function parseManifest(json: unknown): PackManifest {
  const m = json as Partial<PackManifest> | null
  if (!m || typeof m !== 'object') throw new Error('manifest.json is not an object')
  if (m.format !== 1) throw new Error('This pack needs a newer version of Claude Shojo.')
  if (typeof m.id !== 'string' || !PACK_IDS.has(m.id)) throw new Error(`This pack is for a character this app doesn't know (${String(m.id)}).`)
  if (typeof m.name !== 'string' || !m.name.trim() || m.name.length > 60) throw new Error('manifest.json: bad name')
  if (typeof m.version !== 'string' || m.version.length > 40) throw new Error('manifest.json: bad version')
  for (const k of ['model', 'sticker'] as const) {
    if (m[k] !== undefined && (typeof m[k] !== 'string' || !safeName(m[k]!))) throw new Error(`manifest.json: bad ${k} path`)
  }
  if (!m.model && !m.sticker) throw new Error('The pack has neither a model nor a sticker.')
  return { format: 1, id: m.id as CharacterId, name: m.name.trim(), version: m.version, model: m.model, sticker: m.sticker }
}

/** A zip entry name that is a plain relative path (no absolute, drive, "..", "%" or "\\"). */
export function safeName(name: string): boolean {
  if (!name || name.length > 300 || /[\\%\0:]/.test(name) || name.startsWith('/')) return false
  return name.split('/').every((part) => part !== '..' && part !== '.')
}

export class CharacterPacks {
  constructor(private readonly dir: string) {}

  packDir(id: CharacterId): string {
    return join(this.dir, id)
  }

  installed(): PackManifest[] {
    const out: PackManifest[] = []
    for (const id of PACK_IDS) {
      const f = join(this.dir, id, 'manifest.json')
      if (!existsSync(f)) continue
      try {
        out.push(parseManifest(JSON.parse(readFileSync(f, 'utf8'))))
      } catch {
        // A broken pack folder counts as not installed.
      }
    }
    return out
  }

  get(id: CharacterId): PackManifest | null {
    return this.installed().find((m) => m.id === id) ?? null
  }

  /** A file inside an installed pack (for the shojo://packs/… protocol). */
  resolve(pathname: string): string | null {
    const p = resolveInside(this.dir, pathname.replace(/^\/+/, ''))
    return p && existsSync(p) ? p : null
  }

  install(data: Uint8Array): PackManifest {
    let files: Record<string, Uint8Array>
    let count = 0
    let total = 0
    try {
      files = unzipSync(data, {
        filter: (f) => {
          if (f.name.endsWith('/') || f.name.startsWith('__MACOSX/') || /(^|\/)\.DS_Store$/.test(f.name)) return false
          count++
          total += f.originalSize
          if (count > MAX_FILES || total > MAX_BYTES) throw new Error('The pack is too large.')
          if (!safeName(f.name) || !ALLOWED.test(f.name)) throw new Error(`The pack contains a file it shouldn't: ${f.name}`)
          return true
        }
      })
    } catch (e) {
      throw new Error(/zip|invalid/i.test((e as Error).message) ? 'That file isn’t a Claude Shojo character pack.' : (e as Error).message)
    }
    const manifestBytes = files['manifest.json']
    if (!manifestBytes) throw new Error('That file isn’t a Claude Shojo character pack (no manifest.json).')
    const manifest = parseManifest(JSON.parse(new TextDecoder().decode(manifestBytes)))
    for (const k of ['model', 'sticker'] as const) {
      if (manifest[k] && !files[manifest[k]!]) throw new Error(`The pack's ${k} (${manifest[k]}) is missing.`)
    }

    mkdirSync(this.dir, { recursive: true })
    const tmp = join(this.dir, `.${manifest.id}-installing`)
    rmSync(tmp, { recursive: true, force: true })
    for (const [name, bytes] of Object.entries(files)) {
      const target = resolveInside(tmp, name)
      if (!target) throw new Error(`The pack contains a file it shouldn't: ${name}`)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, bytes)
    }
    const dest = this.packDir(manifest.id)
    rmSync(dest, { recursive: true, force: true })
    renameSync(tmp, dest)
    return manifest
  }

  remove(id: CharacterId): void {
    rmSync(this.packDir(id), { recursive: true, force: true })
  }
}
