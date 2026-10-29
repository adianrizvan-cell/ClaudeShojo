// Records the README media: transparent stills of her states and a demo video, from
// the real app with a real Live2D model, driven through her chat bubble by a stand-in
// `claude` that replays a scripted Claude Code session (thinking, Read, Edit, Bash, reply).
//
//   npm run build
//   SHOJO_TEST_CORE=…/live2dcubismcore.min.js SHOJO_TEST_MODEL=…/model.model3.json \
//     SHOJO_E2E_SOFTWARE_GL=1 xvfb-run -a node scripts/capture-demo.mjs [out-dir]
//
// Output: <out>/states/*.png (transparent), <out>/demo.webp (animated, transparent),
// <out>/demo.mp4 (on a light background). Needs ffmpeg with libwebp and libx264.
import { _electron as electron } from 'playwright'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const out = resolve(process.argv[2] || join(root, 'demo-out'))
const core = process.env.SHOJO_TEST_CORE
const model = process.env.SHOJO_TEST_MODEL
if (!core || !model) throw new Error('Set SHOJO_TEST_CORE and SHOJO_TEST_MODEL')
const states = join(out, 'states')
const frames = join(out, 'frames')
rmSync(frames, { recursive: true, force: true })
mkdirSync(states, { recursive: true })
mkdirSync(frames, { recursive: true })
const tmp = mkdtempSync(join(tmpdir(), 'shojo-demo-'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---- a scripted Claude Code session (stream-json, as `claude -p` prints it) ----------
const j = (o) => `printf '%s\\n' '${JSON.stringify(o).replace(/'/g, "'\\''")}'`
const tool = (id, name, input) => j({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } })
const done = (id) => j({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id }] } })
const reply = 'Found it: the rounding was off by one. Fixed, and all 12 tests pass now!'
const words = reply.split(/(?<= )/)
const script = [
  '#!/bin/sh',
  'cat > /dev/null',
  j({ type: 'system', subtype: 'init', session_id: 'demo-session' }),
  j({ type: 'stream_event', event: { type: 'message_start' } }),
  j({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'thinking' } } }),
  'sleep 3',
  tool('t1', 'Read', { file_path: '/home/me/app/src/math.test.ts' }),
  'sleep 2.6',
  done('t1'),
  tool('t2', 'Edit', { file_path: '/home/me/app/src/math.ts' }),
  'sleep 2.6',
  done('t2'),
  tool('t3', 'Bash', { command: 'npm test', description: 'Run the tests' }),
  'sleep 6',
  done('t3'),
  j({ type: 'stream_event', event: { type: 'message_start' } }),
  ...words.flatMap((w) => [j({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: w } } }), 'sleep 0.12']),
  j({ type: 'result', subtype: 'success', is_error: false, result: reply, session_id: 'demo-session', permission_denials: [] })
].join('\n')
const fakeClaude = join(tmp, 'claude')
writeFileSync(fakeClaude, script + '\n', { mode: 0o755 })

// ---- launch ----------------------------------------------------------------------------
const env = {
  ...process.env,
  SHOJO_E2E: '1',
  SHOJO_USER_DATA: join(tmp, 'userData'),
  SHOJO_HOME: join(tmp, 'shojo-home'),
  CLAUDE_CONFIG_DIR: join(tmp, 'claude-config')
}
delete env.ELECTRON_RUN_AS_NODE
const args = [root, '--no-sandbox', ...(process.env.SHOJO_E2E_SOFTWARE_GL === '1' ? ['--enable-unsafe-swiftshader'] : [])]
const app = await electron.launch({ args, env, cwd: root, timeout: 60_000 })
const avatar = await app.firstWindow()
await avatar.waitForSelector('.avatar-root[data-load="ready"]', { timeout: 30_000 })
await app.evaluate(
  (_e, { core, model, cliPath }) => {
    const s = globalThis.__shojo
    s.library.importCore(core)
    const m = s.library.importModel(model)
    s.store.update({
      avatar: { activeModelId: m.id, renderer: 'live2d', scale: 1.5, eyeTracking: false, showThoughtBubble: true, snapToCorners: false },
      integrations: { chatBackend: 'claudeCode', claudeCode: { cliPath, chatSessionId: null } }
    })
  },
  { core, model, cliPath: fakeClaude }
)
await avatar.waitForSelector('.avatar-root[data-renderer="live2d"][data-load="ready"]', { timeout: 60_000 })
await sleep(2500)

// ---- recording (inside the app: capturePage is ~6x faster than a Playwright screenshot) ----
await app.evaluate((_e, dir) => {
  const fs = process.mainModule.require('node:fs')
  const path = process.mainModule.require('node:path')
  const rec = (globalThis.__rec = { stop: false, frames: [] })
  rec.done = (async () => {
    let i = 0
    while (!rec.stop) {
      const img = await globalThis.__shojo.avatar.win.webContents.capturePage()
      const file = path.join(dir, `f${String(i++).padStart(5, '0')}.png`)
      fs.writeFileSync(file, img.toPNG())
      rec.frames.push({ file, t: Date.now() })
    }
  })()
}, frames)
const still = async (name) => {
  await avatar.screenshot({ path: join(states, `${name}.png`), omitBackground: true })
  console.log('still', name)
}
const machine = (ev) => app.evaluate((_e, ev) => globalThis.__shojo.machine.dispatch(ev), ev)
const snapshot = () => app.evaluate(() => globalThis.__shojo.machine.snapshot())
const waitFor = async (sel, ms = 15_000) => {
  await avatar.waitForSelector(sel, { timeout: ms })
  await sleep(700)
}

// ---- storyboard ------------------------------------------------------------------------
await sleep(2500)
await still('idle')

await avatar.click('.chat-bubble-button')
await avatar.waitForSelector('.bubble-compose textarea')
for (const ch of 'Can you fix the failing test?') {
  await avatar.type('.bubble-compose textarea', ch)
  await sleep(45)
}
await sleep(600)
await still('chat')
await avatar.press('.bubble-compose textarea', 'Enter')

await waitFor('.thought[data-emote="thinking"]')
await still('thinking')
await waitFor('.thought[data-emote="reading"]')
await still('reading')
await waitFor('.thought[data-emote="editing"]')
await still('editing')
await waitFor('.thought[data-emote="running"]')
await still('running')
// Claude Code asks before running the command: she waits for you.
await machine({ type: 'permission.request', source: 'claude-code', sessionId: 'shojo-chat', tool: 'Bash' })
await waitFor('.thought[data-emote="waiting"]')
await still('waiting')
await sleep(1200)
await machine({ type: 'permission.resolved', source: 'claude-code', sessionId: 'shojo-chat', granted: true })
await waitFor('.bubble-reply:has-text("pass now")', 20_000)
await sleep(600)
await still('speaking')
await machine({ type: 'speech.end', source: 'claude-code', sessionId: 'shojo-chat' })
// The reply stays up a few seconds; then another Claude Code session (a terminal, via
// the hooks) finishes its turn: done.
await avatar.waitForSelector('.bubble-reply', { state: 'detached', timeout: 20_000 })
await machine({ type: 'prompt.submitted', source: 'claude-code', sessionId: 'terminal' })
await sleep(1200)
await machine({ type: 'turn.complete', source: 'claude-code', sessionId: 'terminal' })
await waitFor('.thought[data-emote="success"]')
await still('success')
await sleep(1500)

await machine({ type: 'error', source: 'claude-code', sessionId: 'demo-err', message: 'Tests failed' })
await waitFor('.thought[data-emote="error"]')
await still('error')
await sleep(2200)
await machine({ type: 'reset', source: 'manual' })
await sleep(800)

await avatar.evaluate(() => window.__shojoDebug.fakeMusic(118))
await waitFor('.thought[data-emote="music"]')
await sleep(1500)
await still('dancing')
await sleep(3000)
await avatar.evaluate(() => window.__shojoDebug.fakeMusic(null))
await sleep(800)

await app.evaluate(() => globalThis.__shojo.machine.configure({ sleepyAfterMs: 1 }))
await waitFor('.thought[data-emote="sleepy"]')
await sleep(1200)
await still('sleepy')
await sleep(1500)

// The "Propeller cap & lollipop" skin.
await app.evaluate(() => {
  const s = globalThis.__shojo
  s.machine.configure({ sleepyAfterMs: 10 * 60_000 })
  s.machine.dispatch({ type: 'reset', source: 'manual' })
  s.store.update({ avatar: { skin: 'propeller' } })
})
await sleep(2500)
await still('skin-idle')
await machine({ type: 'tool.start', source: 'claude-code', sessionId: 'skin', tool: 'Edit', detail: 'App.tsx' })
await waitFor('.thought[data-emote="editing"]')
await sleep(800)
await still('skin-working')
await sleep(2500)
await machine({ type: 'reset', source: 'manual' })
await sleep(1000)

const recorded = await app.evaluate(async () => {
  globalThis.__rec.stop = true
  await globalThis.__rec.done
  return globalThis.__rec.frames
})
await app.close()

// ---- encode ----------------------------------------------------------------------------
const list = recorded
  .map((f, i) => `file '${f.file}'\nduration ${(((recorded[i + 1]?.t ?? f.t + 100) - f.t) / 1000).toFixed(3)}`)
  .join('\n')
writeFileSync(join(frames, 'list.txt'), `${list}\nfile '${recorded.at(-1).file}'\n`)
const ff = (...a) => execFileSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...a], { stdio: 'inherit' })
ff('-f', 'concat', '-safe', '0', '-i', join(frames, 'list.txt'), '-vf', 'fps=12,scale=300:-1:flags=lanczos', '-c:v', 'libwebp_anim', '-quality', '60', '-compression_level', '4', '-loop', '0', '-pix_fmt', 'yuva420p', join(out, 'demo.webp'))
ff(
  '-f', 'concat', '-safe', '0', '-i', join(frames, 'list.txt'),
  '-filter_complex', 'color=c=0xf6f2ec:s=510x780:r=24[bg];[0:v]fps=24,scale=510:780[fg];[bg][fg]overlay=shortest=1,format=yuv420p',
  '-c:v', 'libx264', '-crf', '24', '-movflags', '+faststart', join(out, 'demo.mp4')
)
rmSync(frames, { recursive: true, force: true })
console.log(`${recorded.length} frames over ${((recorded.at(-1).t - recorded[0].t) / 1000).toFixed(1)} s → ${out}`)
