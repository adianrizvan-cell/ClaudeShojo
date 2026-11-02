#!/usr/bin/env node
/*
 * Claude Shojo — Claude Code / Codex hook relay.
 *
 * Claude Code (or Codex, with the argument `codex`) runs this as an `async: true`
 * command hook and writes the hook event JSON to stdin. This script forwards it to the Claude Shojo desktop app on
 * 127.0.0.1 so the avatar can react. It:
 *   - never writes to stdout (so it can never be read as a hook decision),
 *   - always exits 0, even if the app is not running,
 *   - gives up after ~1.5 s.
 * No dependencies; works with Node >= 14 or Electron in ELECTRON_RUN_AS_NODE mode.
 */
'use strict'
const fs = require('fs')
const os = require('os')
const path = require('path')
const http = require('http')

const HARD_TIMEOUT_MS = 1500
const AGENT = process.argv[2] === 'codex' ? 'codex' : 'claude-code'
const MAX_STDIN = 512 * 1024

const done = () => process.exit(0)
setTimeout(done, HARD_TIMEOUT_MS).unref()

function readBridge() {
  const home = process.env.SHOJO_HOME || path.join(os.homedir(), '.claude-shojo')
  try {
    const info = JSON.parse(fs.readFileSync(path.join(home, 'bridge.json'), 'utf8'))
    if (typeof info.port === 'number' && typeof info.token === 'string') return info
  } catch (_) {
    // App not running (no bridge file) — nothing to do.
  }
  return null
}

function readStdin(cb) {
  const chunks = []
  let size = 0
  process.stdin.on('data', (c) => {
    size += c.length
    if (size <= MAX_STDIN) chunks.push(c)
  })
  process.stdin.on('end', () => cb(Buffer.concat(chunks).toString('utf8')))
  process.stdin.on('error', done)
}

const bridge = readBridge()
if (!bridge) done()
else
  readStdin((body) => {
    if (!body.trim()) return done()
    const req = http.request(
      {
        host: '127.0.0.1',
        port: bridge.port,
        path: '/v1/hooks/' + AGENT,
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
          'x-shojo-token': bridge.token
        },
        timeout: HARD_TIMEOUT_MS - 200
      },
      (res) => {
        res.resume()
        res.on('end', done)
      }
    )
    req.on('error', done)
    req.on('timeout', () => {
      req.destroy()
      done()
    })
    req.end(body)
  })
