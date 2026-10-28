import { EventEmitter } from 'node:events'
import { mkdirSync, readFileSync, renameSync, writeFileSync, copyFileSync, existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { defaultSettings, mergeSettings, parseSettings, type DeepPartial, type Settings } from '@shared/settings'

/**
 * JSON-file settings store. Writes are atomic (temp file + rename) and debounced.
 * A corrupt file is preserved as `settings.json.corrupt` and replaced with defaults.
 */
export class SettingsStore extends EventEmitter {
  private current: Settings
  private saveTimer: NodeJS.Timeout | null = null

  constructor(private readonly filePath: string) {
    super()
    this.current = this.load()
  }

  get(): Settings {
    return this.current
  }

  update(patch: DeepPartial<Settings>): Settings {
    const next = mergeSettings(this.current, patch)
    if (JSON.stringify(next) === JSON.stringify(this.current)) return this.current
    const prev = this.current
    this.current = next
    this.scheduleSave()
    this.emit('change', next, prev)
    return next
  }

  reset(): Settings {
    const prev = this.current
    this.current = defaultSettings()
    this.scheduleSave()
    this.emit('change', this.current, prev)
    return this.current
  }

  flush(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    this.writeNow()
  }

  private load(): Settings {
    if (!existsSync(this.filePath)) return defaultSettings()
    try {
      return parseSettings(JSON.parse(readFileSync(this.filePath, 'utf8')))
    } catch (e) {
      try {
        copyFileSync(this.filePath, `${this.filePath}.corrupt`)
      } catch {
        // best effort
      }
      console.warn(`[settings] could not read ${this.filePath}, using defaults:`, e)
      return defaultSettings()
    }
  }

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      this.writeNow()
    }, 300)
  }

  private writeNow(): void {
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      const tmp = `${this.filePath}.tmp`
      writeFileSync(tmp, JSON.stringify(this.current, null, 2), 'utf8')
      renameSync(tmp, this.filePath)
    } catch (e) {
      console.error('[settings] failed to save:', e)
    }
  }
}
