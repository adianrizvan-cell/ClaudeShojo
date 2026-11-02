// Records the README media: transparent stills of her states and a demo video, from
// the real app with a real Live2D model, driven by the same events Claude Code's hooks
// send (a prompt, thinking, Read, Edit, Bash, a permission request, done, an error).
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
// Optional: Codex-chan's rigged model (without it she's drawn from her sticker).
const codexModel = process.env.SHOJO_TEST_CODEX_MODEL || null
if (!core || !model) throw new Error('Set SHOJO_TEST_CORE and SHOJO_TEST_MODEL')
const states = join(out, 'states')
const frames = join(out, 'frames')
rmSync(frames, { recursive: true, force: true })
mkdirSync(states, { recursive: true })
mkdirSync(frames, { recursive: true })
const tmp = mkdtempSync(join(tmpdir(), 'shojo-demo-'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---- launch ----------------------------------------------------------------------------
const env = {
  ...process.env,
  SHOJO_E2E: '1',
  SHOJO_USER_DATA: join(tmp, 'userData'),
  SHOJO_HOME: join(tmp, 'shojo-home'),
  CLAUDE_CONFIG_DIR: join(tmp, 'claude-config'),
  CODEX_HOME: join(tmp, 'codex-home')
}
delete env.ELECTRON_RUN_AS_NODE
const args = [root, '--no-sandbox', ...(process.env.SHOJO_E2E_SOFTWARE_GL === '1' ? ['--enable-unsafe-swiftshader'] : [])]
const app = await electron.launch({ args, env, cwd: root, timeout: 60_000 })
const avatar = await app.firstWindow()
await avatar.waitForSelector('.avatar-root[data-load="ready"]', { timeout: 30_000 })
await app.evaluate(
  (_e, { core, model, codexModel }) => {
    const s = globalThis.__shojo
    s.library.importCore(core)
    if (codexModel) s.library.syncBundledModel(codexModel, 'codex-chan', 'Codex-chan')
    const m = s.library.importModel(model)
    s.store.update({ avatar: { activeModelId: m.id, renderer: 'live2d', scale: 1.5, eyeTracking: false, showThoughtBubble: true, snapToCorners: false } })
  },
  { core, model, codexModel }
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
// Stills come from the window itself, like the video frames: a Playwright screenshot of this
// transparent window can lag behind what's on screen (it missed the lollipop bite).
const still = async (name) => {
  await app.evaluate(async (_e, file) => {
    const img = await globalThis.__shojo.avatar.win.webContents.capturePage()
    process.mainModule.require('node:fs').writeFileSync(file, img.toPNG())
  }, join(states, `${name}.png`))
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

const cc = (ev) => machine({ source: 'claude-code', sessionId: 'demo', ...ev })
await cc({ type: 'prompt.submitted' })
await waitFor('.thought[data-emote="thinking"]')
await sleep(1800)
await still('thinking')
await cc({ type: 'tool.start', tool: 'Read', detail: 'math.test.ts' })
await waitFor('.thought[data-emote="reading"]')
await sleep(1200)
await still('reading')
await cc({ type: 'tool.end', tool: 'Read', ok: true })
await cc({ type: 'tool.start', tool: 'Edit', detail: 'math.ts' })
await waitFor('.thought[data-emote="editing"]')
await sleep(1200)
await still('editing')
await cc({ type: 'tool.end', tool: 'Edit', ok: true })
// Claude Code asks before running the tests: she waits for you.
await cc({ type: 'permission.request', tool: 'Bash' })
await waitFor('.thought[data-emote="waiting"]')
await sleep(1200)
await still('waiting')
await cc({ type: 'permission.resolved', granted: true })
await cc({ type: 'tool.start', tool: 'Bash', detail: 'npm test' })
await waitFor('.thought[data-emote="running"]')
await sleep(2000)
await still('running')
await cc({ type: 'tool.end', tool: 'Bash', ok: true })
await cc({ type: 'turn.complete' })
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
await sleep(2000)
// A task done: she bites her lollipop, and the bite fades away a second later.
await machine({ type: 'turn.complete', source: 'claude-code', sessionId: 'skin' })
// Screenshots take a moment, so wait for the pose itself rather than a fixed time.
await avatar.waitForFunction(() => { const b = window.__shojoDebug.bite(); return b && b.whole === 0 && b.reach > 0.9 }, null, { polling: 'raf', timeout: 5000 })
await still('skin-bite')
await avatar.waitForFunction(() => { const b = window.__shojoDebug.bite(); return b && b.whole === 0 && b.reach === 0 }, null, { polling: 'raf', timeout: 5000 })
await still('skin-bitten')
await sleep(2500)
await machine({ type: 'reset', source: 'manual' })
await sleep(1000)

// Codex: Codex-chan takes over while Codex works (events through the app, as Codex's hooks send them).
const codex = (ev) => app.evaluate((_e, ev) => globalThis.__shojo.dispatch({ source: 'codex', sessionId: 'codex-demo', ...ev }), ev)
await app.evaluate(() => globalThis.__shojo.store.update({ avatar: { skin: 'default' } }))
await codex({ type: 'prompt.submitted' })
await avatar.waitForSelector('.avatar-root[data-character="codex"][data-load="ready"]', { timeout: 15_000 })
await waitFor('.thought[data-emote="thinking"]')
await sleep(1200)
await still('codex-thinking')
await codex({ type: 'tool.start', tool: 'apply_patch' })
await waitFor('.thought[data-emote="editing"]')
await sleep(1500)
await still('codex-editing')
await codex({ type: 'tool.end', tool: 'apply_patch', ok: true })
await codex({ type: 'turn.complete' })
await waitFor('.thought[data-emote="success"]')
await sleep(300)
await still('codex-success')
await sleep(2500)
// Back to Claude-chan when Claude Code speaks again.
await app.evaluate(() => globalThis.__shojo.dispatch({ type: 'reset', source: 'claude-code', sessionId: 'demo' }))
await avatar.waitForSelector('.avatar-root[data-character="claude"][data-load="ready"]', { timeout: 30_000 })
await sleep(1500)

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
