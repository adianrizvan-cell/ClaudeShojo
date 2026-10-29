import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, copyFileSync, openSync, readSync, closeSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { basename, dirname, join, relative } from 'node:path'
import { validateModel3Json } from '@shared/model3'
import type { CubismCoreStatus, InstalledModel } from '@shared/ipc'
import { resolveInside } from './paths'

const CORE_FILE = 'live2dcubismcore.min.js'
const MAX_MODEL_BYTES = 512 * 1024 * 1024

export interface ModelLibraryOptions {
  /** <userData>/models */
  modelsDir: string
  /** <userData>/vendor — where an imported Cubism Core is stored. */
  vendorDir: string
  /** Optional Core shipped with a build (resources/cubism). */
  bundledCoreDir?: string
}

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/\.model3\.json$/i, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'model'
  )
}

function dirSize(path: string): number {
  // Only counts the files the model references, see importModel.
  return statSync(path).size
}

/** Reads the first bytes of a file to check it is the Live2D Cubism Core. */
export function readCoreBanner(file: string): string | null {
  let fd: number | undefined
  try {
    fd = openSync(file, 'r')
    const buf = Buffer.alloc(600)
    const n = readSync(fd, buf, 0, buf.length, 0)
    const head = buf.subarray(0, n).toString('utf8')
    if (!/Live2D Cubism Core/i.test(head) && !/Live2DCubismCore/.test(head)) return null
    const m = head.match(/Live2D Cubism Core[^\n*]*/i)
    return (m?.[0] ?? 'Live2D Cubism Core').trim()
  } catch {
    return null
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

/**
 * Stores imported Live2D models under the user-data directory and tracks the
 * Cubism Core runtime. The Core is proprietary (Live2D Proprietary Software
 * License), so it is never bundled in this repository: the user imports the copy
 * they downloaded from Live2D, or places it in resources/cubism before building.
 */
export class ModelLibrary {
  constructor(private readonly opts: ModelLibraryOptions) {
    mkdirSync(opts.modelsDir, { recursive: true })
  }

  private get registryPath(): string {
    return join(this.opts.modelsDir, 'registry.json')
  }

  list(): InstalledModel[] {
    try {
      const data = JSON.parse(readFileSync(this.registryPath, 'utf8'))
      if (!Array.isArray(data)) return []
      return data.filter((m) => m && typeof m.id === 'string' && existsSync(join(this.opts.modelsDir, m.id, m.entry)))
    } catch {
      return []
    }
  }

  get(id: string): InstalledModel | undefined {
    return this.list().find((m) => m.id === id)
  }

  modelDir(id: string): string | null {
    return resolveInside(this.opts.modelsDir, id)
  }

  private save(list: InstalledModel[]): void {
    writeFileSync(this.registryPath, JSON.stringify(list, null, 2))
  }

  /**
   * Validate a .model3.json and copy every file it references into the library.
   * Only referenced files are copied (not the whole folder), which keeps the
   * library small and avoids copying unrelated content next to the model.
   */
  importModel(model3Path: string, opts: { id?: string; name?: string } = {}): InstalledModel {
    if (!/\.model3\.json$/i.test(model3Path)) {
      throw new Error('Choose a Cubism ".model3.json" file (exported from Live2D Cubism Editor via "Export For Runtime").')
    }
    let json: unknown
    try {
      json = JSON.parse(readFileSync(model3Path, 'utf8'))
    } catch (e) {
      throw new Error(`Could not read ${basename(model3Path)}: ${(e as Error).message}`)
    }
    const summary = validateModel3Json(json)
    if (!summary.ok) throw new Error(`Invalid model:\n• ${summary.errors.join('\n• ')}`)

    const srcDir = dirname(model3Path)
    const missing: string[] = []
    let total = 0
    for (const f of summary.files) {
      const p = resolveInside(srcDir, f)
      if (!p || !existsSync(p)) missing.push(f)
      else total += dirSize(p)
    }
    if (missing.length) throw new Error(`Model files are missing next to the .model3.json:\n• ${missing.join('\n• ')}`)
    if (total > MAX_MODEL_BYTES) throw new Error('Model is larger than 512 MB.')

    const existing = this.list()
    const base = opts.id ? slugify(opts.id) : slugify(basename(model3Path))
    let id = base
    if (opts.id) this.remove(id)
    else for (let i = 2; existing.some((m) => m.id === id) || existsSync(join(this.opts.modelsDir, id)); i++) id = `${base}-${i}`
    const destDir = join(this.opts.modelsDir, id)
    mkdirSync(destDir, { recursive: true })
    try {
      const entry = basename(model3Path)
      copyFileSync(model3Path, join(destDir, entry))
      for (const f of summary.files) {
        const from = resolveInside(srcDir, f)!
        const to = resolveInside(destDir, f)
        if (!to) throw new Error(`Unsafe path ${f}`)
        mkdirSync(dirname(to), { recursive: true })
        cpSync(from, to)
      }
      const model: InstalledModel = {
        id,
        name: opts.name ?? entry.replace(/\.model3\.json$/i, ''),
        entry,
        importedAt: new Date().toISOString(),
        summary: {
          expressions: summary.expressions,
          motionGroups: summary.motionGroups,
          hasPhysics: summary.hasPhysics,
          hasPose: summary.hasPose,
          warnings: summary.warnings
        }
      }
      this.save([...this.list().filter((m) => m.id !== id), model])
      return model
    } catch (e) {
      rmSync(destDir, { recursive: true, force: true })
      throw e
    }
  }

  /**
   * Install (or update) a model shipped inside the app. Returns it and whether this is
   * the first time it was installed. Re-copies only when the shipped files changed.
   */
  syncBundledModel(model3Path: string, id: string, name: string): { model: InstalledModel; firstInstall: boolean } {
    const version = createHash('sha256')
    version.update(readFileSync(model3Path))
    const summary = validateModel3Json(JSON.parse(readFileSync(model3Path, 'utf8')))
    for (const f of summary.files) {
      const p = resolveInside(dirname(model3Path), f)
      if (p && existsSync(p)) version.update(`${f}:${statSync(p).size}`)
    }
    const v = version.digest('hex')
    const marker = (dir: string): string => join(dir, '.bundled-version')
    const current = this.get(id)
    const dir = this.modelDir(id)
    if (current && dir && existsSync(marker(dir)) && readFileSync(marker(dir), 'utf8') === v) return { model: current, firstInstall: false }
    const model = this.importModel(model3Path, { id, name })
    writeFileSync(marker(this.modelDir(id)!), v)
    return { model, firstInstall: !current }
  }

  remove(id: string): InstalledModel[] {
    const dir = this.modelDir(id)
    if (dir && existsSync(dir)) rmSync(dir, { recursive: true, force: true })
    const next = this.list().filter((m) => m.id !== id)
    this.save(next)
    return next
  }

  // ---- Cubism Core -------------------------------------------------------

  /** Absolute path of the Core to load, preferring a user-imported copy. */
  corePath(): { path: string; location: 'userData' | 'resources' } | null {
    const user = join(this.opts.vendorDir, CORE_FILE)
    if (existsSync(user) && readCoreBanner(user)) return { path: user, location: 'userData' }
    if (this.opts.bundledCoreDir) {
      const bundled = join(this.opts.bundledCoreDir, CORE_FILE)
      if (existsSync(bundled) && readCoreBanner(bundled)) return { path: bundled, location: 'resources' }
    }
    return null
  }

  coreStatus(): CubismCoreStatus {
    const c = this.corePath()
    if (!c) return { available: false, location: null }
    return { available: true, location: c.location, banner: readCoreBanner(c.path) ?? undefined, url: `shojo://core/${CORE_FILE}` }
  }

  importCore(file: string): CubismCoreStatus {
    if (!existsSync(file)) throw new Error('File not found.')
    if (!readCoreBanner(file)) {
      throw new Error(
        'This does not look like the Live2D Cubism Core (live2dcubismcore.min.js from the "Cubism SDK for Web" download, Core folder).'
      )
    }
    mkdirSync(this.opts.vendorDir, { recursive: true })
    copyFileSync(file, join(this.opts.vendorDir, CORE_FILE))
    return this.coreStatus()
  }

  removeImportedCore(): CubismCoreStatus {
    rmSync(join(this.opts.vendorDir, CORE_FILE), { force: true })
    return this.coreStatus()
  }

  /** Map a shojo:// URL path to a file on disk, or null if not allowed. */
  resolveProtocolPath(host: string, pathname: string): string | null {
    const rel = pathname.replace(/^\/+/, '')
    if (host === 'core') {
      if (rel !== CORE_FILE) return null
      return this.corePath()?.path ?? null
    }
    if (host === 'models') {
      const [id, ...rest] = rel.split('/')
      if (!id || rest.length === 0) return null
      const dir = this.modelDir(decodeURIComponent(id))
      if (!dir) return null
      const p = resolveInside(dir, rest.join('/'))
      if (!p || !existsSync(p)) return null
      return relative(dir, p).startsWith('..') ? null : p
    }
    return null
  }
}
