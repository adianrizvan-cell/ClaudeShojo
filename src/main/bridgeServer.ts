import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { mapClaudeCodeHook } from '@shared/claudeCode'
import { parseAvatarEvent, type AvatarEvent } from '@shared/events'

export interface BridgeInfo {
  port: number
  token: string
  pid: number
  version: 1
}

export interface BridgeServerOptions {
  port: number
  /** Directory where bridge.json is written for the hook script to find. */
  homeDir: string
  onEvents: (events: AvatarEvent[]) => void
  includeToolDetails: () => boolean
}

const MAX_BODY = 256 * 1024

/**
 * Local HTTP endpoint that receives events from Claude Code hooks and other local
 * integrations. Security model:
 *  - binds to 127.0.0.1 only;
 *  - every mutating request needs the per-launch random token from bridge.json
 *    (written with 0600 permissions in the user's home directory);
 *  - requests carrying an Origin header are refused, and the Host header must be
 *    loopback, which blocks browser-based CSRF and DNS-rebinding attempts.
 * It only ever changes the avatar's animation; it never executes anything.
 */
export class BridgeServer {
  private server: Server | null = null
  private readonly token = randomBytes(32).toString('hex')
  private boundPort: number | null = null
  lastEventAt: number | null = null
  eventsReceived = 0
  lastError: string | undefined

  constructor(private readonly opts: BridgeServerOptions) {}

  get port(): number | null {
    return this.boundPort
  }

  get bridgeFile(): string {
    return join(this.opts.homeDir, 'bridge.json')
  }

  /** Token for in-process self tests. */
  get authToken(): string {
    return this.token
  }

  async start(): Promise<void> {
    if (this.server) return
    const server = createServer((req, res) => void this.handle(req, res))
    server.keepAliveTimeout = 1000
    await new Promise<void>((resolve, reject) => {
      const onError = (e: NodeJS.ErrnoException): void => {
        this.lastError =
          e.code === 'EADDRINUSE'
            ? `Port ${this.opts.port} is already in use. Choose another port in Settings → Claude Code.`
            : e.message
        reject(e)
      }
      server.once('error', onError)
      server.listen(this.opts.port, '127.0.0.1', () => {
        server.off('error', onError)
        resolve()
      })
    })
    this.server = server
    const addr = server.address()
    this.boundPort = typeof addr === 'object' && addr ? addr.port : this.opts.port
    this.lastError = undefined
    this.writeBridgeFile()
  }

  async stop(): Promise<void> {
    const s = this.server
    this.server = null
    this.boundPort = null
    try {
      rmSync(this.bridgeFile, { force: true })
    } catch {
      // ignore
    }
    if (s) await new Promise<void>((r) => s.close(() => r()))
  }

  private writeBridgeFile(): void {
    mkdirSync(this.opts.homeDir, { recursive: true })
    const info: BridgeInfo = { port: this.boundPort!, token: this.token, pid: process.pid, version: 1 }
    writeFileSync(this.bridgeFile, JSON.stringify(info), { encoding: 'utf8', mode: 0o600 })
    try {
      chmodSync(this.bridgeFile, 0o600)
    } catch {
      // Windows: ACLs of the user profile already restrict access.
    }
  }

  private authorized(req: IncomingMessage): boolean {
    const given = req.headers['x-shojo-token']
    if (typeof given !== 'string' || given.length !== this.token.length) return false
    return timingSafeEqual(Buffer.from(given), Buffer.from(this.token))
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const send = (status: number, body?: unknown): void => {
      res.writeHead(status, body === undefined ? {} : { 'content-type': 'application/json' })
      res.end(body === undefined ? undefined : JSON.stringify(body))
    }
    const host = (req.headers.host ?? '').replace(/:\d+$/, '')
    if (req.headers.origin || !['127.0.0.1', 'localhost', '[::1]'].includes(host)) return send(403, { error: 'forbidden' })

    const url = req.url ?? '/'
    if (req.method === 'GET' && url === '/v1/health') return send(200, { app: 'claude-shojo', ok: true })
    if (req.method !== 'POST') return send(405, { error: 'method not allowed' })
    if (!this.authorized(req)) return send(401, { error: 'unauthorized' })

    let body: unknown
    try {
      body = await readJson(req)
    } catch (e) {
      return send(400, { error: (e as Error).message })
    }

    let events: AvatarEvent[] = []
    if (url === '/v1/hooks/claude-code') {
      events = mapClaudeCodeHook(body, { includeDetails: this.opts.includeToolDetails() })
    } else if (url === '/v1/hooks/codex') {
      // Codex hooks share Claude Code's payload shape; only the source differs.
      events = mapClaudeCodeHook(body, { includeDetails: this.opts.includeToolDetails() }).map((e) => ({ ...e, source: 'codex' as const }))
    } else if (url === '/v1/events') {
      const list = Array.isArray(body) ? body : [body]
      events = list.map(parseAvatarEvent).filter((e): e is AvatarEvent => e !== null)
      if (events.length === 0) return send(400, { error: 'no valid events' })
    } else {
      return send(404, { error: 'not found' })
    }
    this.eventsReceived++
    this.lastEventAt = Date.now()
    if (events.length) this.opts.onEvents(events)
    // Empty 204: hooks are installed async, but never return a body that could be read as a decision.
    send(204)
  }
}

function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) {
        reject(new Error('payload too large'))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null'))
      } catch {
        reject(new Error('invalid JSON'))
      }
    })
    req.on('error', reject)
  })
}
