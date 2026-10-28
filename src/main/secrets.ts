import { existsSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { ApiKeyStatus } from '@shared/ipc'

/** Subset of Electron's safeStorage, injectable for tests. */
export interface Encryptor {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(enc: Buffer): string
}

/**
 * Stores the Anthropic API key in the main process only. Persisted keys are
 * encrypted with the OS keychain (Electron safeStorage: DPAPI on Windows, Keychain
 * on macOS, libsecret on Linux). If encryption is unavailable the key is kept for
 * the current session only — it is never written to disk in plain text.
 * ANTHROPIC_API_KEY from the environment is honoured as a fallback.
 */
export class SecretStore {
  private sessionKey: string | null = null

  constructor(
    private readonly filePath: string,
    private readonly enc: Encryptor,
    private readonly env: NodeJS.ProcessEnv = process.env
  ) {}

  private readStored(): string | null {
    if (!existsSync(this.filePath) || !this.enc.isEncryptionAvailable()) return null
    try {
      const data = JSON.parse(readFileSync(this.filePath, 'utf8'))
      if (typeof data.anthropicApiKey !== 'string') return null
      return this.enc.decryptString(Buffer.from(data.anthropicApiKey, 'base64'))
    } catch {
      return null
    }
  }

  getApiKey(): string | null {
    return this.sessionKey ?? this.readStored() ?? (this.env.ANTHROPIC_API_KEY || null)
  }

  status(): ApiKeyStatus {
    const encryptionAvailable = this.enc.isEncryptionAvailable()
    if (this.sessionKey) return { configured: true, source: 'session', encryptionAvailable }
    if (this.readStored()) return { configured: true, source: 'stored', encryptionAvailable }
    if (this.env.ANTHROPIC_API_KEY) return { configured: true, source: 'environment', encryptionAvailable }
    return { configured: false, source: null, encryptionAvailable }
  }

  setApiKey(key: string, persist: boolean): ApiKeyStatus {
    const trimmed = key.trim()
    if (!trimmed) throw new Error('API key is empty.')
    if (/\s/.test(trimmed)) throw new Error('API key must not contain whitespace.')
    if (persist && this.enc.isEncryptionAvailable()) {
      mkdirSync(dirname(this.filePath), { recursive: true })
      const blob = this.enc.encryptString(trimmed).toString('base64')
      writeFileSync(this.filePath, JSON.stringify({ anthropicApiKey: blob }), { mode: 0o600 })
      this.sessionKey = null
    } else {
      this.sessionKey = trimmed
    }
    return this.status()
  }

  clear(): ApiKeyStatus {
    this.sessionKey = null
    rmSync(this.filePath, { force: true })
    return this.status()
  }
}
