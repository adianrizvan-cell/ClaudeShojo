// End-to-end smoke test: launches the built app with Playwright's Electron driver.
//
//   npm run build && node scripts/e2e-smoke.mjs
//
// Linux CI/containers: run under a virtual display, e.g. `xvfb-run -a node scripts/e2e-smoke.mjs`.
// Optional real Live2D check (files are NOT part of this repo):
//   SHOJO_TEST_CORE=/path/live2dcubismcore.min.js SHOJO_TEST_MODEL=/path/Model.model3.json node scripts/e2e-smoke.mjs
// Machines without a GPU (CI, containers) have WebGL disabled; set SHOJO_E2E_SOFTWARE_GL=1 to
// enable SwiftShader software WebGL for the test run only (never used by the app itself).
// Screenshots go to $SHOJO_SCREENSHOTS (default: ./test-results).
import { _electron as electron } from 'playwright'
import { spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const shots = resolve(process.env.SHOJO_SCREENSHOTS || join(root, 'test-results'))
mkdirSync(shots, { recursive: true })
const tmp = mkdtempSync(join(tmpdir(), 'shojo-e2e-'))
const env = {
  ...process.env,
  SHOJO_E2E: '1',
  SHOJO_USER_DATA: join(tmp, 'userData'),
  SHOJO_HOME: join(tmp, 'shojo-home'),
  CLAUDE_CONFIG_DIR: join(tmp, 'claude-config'),
  CODEX_HOME: join(tmp, 'codex-home'),
  ELECTRON_ENABLE_LOGGING: '1'
}
delete env.ELECTRON_RUN_AS_NODE

const results = []
const check = (name, ok, extra = '') => {
  results.push({ name, ok })
  console.log(`${ok ? '✔' : '✘'} ${name}${extra ? ` — ${extra}` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const extraArgs = process.env.SHOJO_E2E_SOFTWARE_GL === '1' ? ['--enable-unsafe-swiftshader'] : []
const app = await electron.launch({ args: [root, '--no-sandbox', ...extraArgs], env, cwd: root, timeout: 60_000 })
app.process().stderr?.on('data', (d) => {
  const s = String(d)
  if (/error/i.test(s) && !/dbus|gpu|GL Driver|swiftshader|Fontconfig|viz_main|cert_verify|bus\.cc/i.test(s)) process.stderr.write(`[app] ${s}`)
})

try {
  const avatar = await app.firstWindow()
  avatar.on('console', (m) => {
    if (m.type() === 'error') console.log('[avatar console]', m.text())
  })
  await avatar.waitForSelector('.avatar-root[data-load="ready"]', { timeout: 30_000 })

  // ---- window properties ------------------------------------------------------
  const props = await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('avatar.html'))
    return { onTop: w.isAlwaysOnTop(), bounds: w.getBounds(), visible: w.isVisible(), resizable: w.isResizable() }
  })
  // Transparency: the captured page must have fully transparent pixels in an empty corner.
  const cornerAlpha = await app.evaluate(async ({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('avatar.html'))
    const img = await w.webContents.capturePage({ x: 0, y: 0, width: 4, height: 4 })
    return img.toBitmap()[3] // BGRA
  })
  check('avatar window is always-on-top', props.onTop)
  check('avatar window background is transparent', cornerAlpha === 0, `corner alpha ${cornerAlpha}`)
  check('avatar window is visible and non-resizable', props.visible && !props.resizable, JSON.stringify(props.bounds))
  const ignoring = await app.evaluate(() => globalThis.__shojo.avatar.ignoring)
  check('smart click-through ignores the mouse over empty areas', ignoring === true)

  // ---- placeholder renderer ----------------------------------------------------
  const renderer = await avatar.getAttribute('.avatar-root', 'data-renderer')
  check('falls back to the placeholder without Core/model', renderer === 'placeholder')
  await sleep(800)
  await avatar.screenshot({ path: join(shots, 'placeholder-idle.png'), omitBackground: true })
  const hit = await avatar.evaluate(() => {
    const d = window.__shojoDebug
    return { center: d.hitTest(innerWidth / 2, innerHeight * 0.6), corner: d.hitTest(3, 3) }
  })
  check('hit test: avatar body is clickable, empty corner is not', hit.center && !hit.corner, JSON.stringify(hit))

  // ---- every state through the real state machine --------------------------------
  const states = [
    ['listening', { type: 'session.start', source: 'manual', sessionId: 'e2e' }],
    ['thinking', { type: 'prompt.submitted', source: 'manual', sessionId: 'e2e' }],
    ['working', { type: 'tool.start', source: 'manual', sessionId: 'e2e', tool: 'Bash', detail: 'npm test' }],
    ['waitingApproval', { type: 'permission.request', source: 'manual', sessionId: 'e2e', tool: 'Bash' }],
    // An open approval outranks speaking (by design), so resolve it first.
    ['speaking', [{ type: 'permission.resolved', source: 'manual', sessionId: 'e2e' }, { type: 'speech.start', source: 'manual', lipSync: 'none' }]],
    ['success', { type: 'turn.complete', source: 'manual', sessionId: 'e2e' }],
    ['error', { type: 'error', source: 'manual', sessionId: 'e2e', message: 'Example error' }]
  ]
  for (const [state, event] of states) {
    if (state === 'success') await app.evaluate(() => globalThis.__shojo.machine.dispatch({ type: 'speech.end', source: 'manual' }))
    for (const ev of Array.isArray(event) ? event : [event]) await app.evaluate((_e, e) => globalThis.__shojo.machine.dispatch(e), ev)
    try {
      await avatar.waitForSelector(`.avatar-root[data-state="${state}"]`, { timeout: 5000 })
      await sleep(900)
      await avatar.screenshot({ path: join(shots, `placeholder-${state}.png`), omitBackground: true })
      check(`state ${state} renders`, true)
    } catch {
      check(`state ${state} renders`, false, await avatar.getAttribute('.avatar-root', 'data-state'))
    }
  }
  await app.evaluate(() => globalThis.__shojo.machine.dispatch({ type: 'reset', source: 'manual' }))

  // ---- Claude Code: install hooks into a temp ~/.claude, run the real hook script ----
  const install = await app.evaluate(() => {
    const r = globalThis.__shojo.hookInstaller.install()
    return { ...r, status: globalThis.__shojo.hookInstaller.status(), command: globalThis.__shojo.hookInstaller.command }
  })
  const claudeSettings = JSON.parse(readFileSync(join(env.CLAUDE_CONFIG_DIR, 'settings.json'), 'utf8'))
  check('hooks installed into Claude Code settings', install.status.installed && Object.keys(claudeSettings.hooks).length === 14, install.command)
  const selfTest = await app.evaluate(() => globalThis.__shojo.claudeCodeSelfTest())
  check('hook self-test (real script → bridge → state machine)', selfTest.ok, selfTest.message)

  const runHook = (payload) =>
    new Promise((res) => {
      const c = spawn(process.execPath, [join(env.SHOJO_HOME, 'claude-shojo-hook.cjs')], { env })
      c.on('exit', res)
      c.stdin.end(JSON.stringify(payload))
    })
  await runHook({ hook_event_name: 'PermissionRequest', session_id: 'hook-e2e', tool_name: 'Bash', tool_input: { command: 'rm -rf build' } })
  try {
    await avatar.waitForSelector('.avatar-root[data-state="waitingApproval"]', { timeout: 5000 })
    check('PermissionRequest hook → waiting for approval', true)
  } catch {
    check('PermissionRequest hook → waiting for approval', false)
  }
  await runHook({ hook_event_name: 'SessionEnd', session_id: 'hook-e2e' })
  await app.evaluate(() => globalThis.__shojo.machine.dispatch({ type: 'reset', source: 'manual' }))

  // ---- settings affect the native window ---------------------------------------------
  await app.evaluate(() => globalThis.__shojo.store.update({ avatar: { scale: 1.5, alwaysOnTop: false } }))
  await sleep(300)
  const after = await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('avatar.html'))
    return { onTop: w.isAlwaysOnTop(), bounds: w.getBounds() }
  })
  check('size and always-on-top settings apply', !after.onTop && after.bounds.width === Math.round(340 * 1.5), JSON.stringify(after))
  await app.evaluate(() => globalThis.__shojo.store.update({ avatar: { interaction: 'clickThrough' } }))
  await sleep(200)
  check('click-through lock ignores the mouse', (await app.evaluate(() => globalThis.__shojo.avatar.ignoring)) === true)
  await app.evaluate(() => globalThis.__shojo.store.update({ avatar: { scale: 1, alwaysOnTop: true, interaction: 'smart' } }))

  // ---- panel -----------------------------------------------------------------------------
  const panelPromise = app.waitForEvent('window', (p) => p.url().includes('panel.html'))
  await app.evaluate(() => globalThis.__shojo.openPanel('her'))
  const panel = await panelPromise
  await panel.waitForSelector('.masthead .mood')
  await panel.screenshot({ path: join(shots, 'panel-her.png') })
  for (const tab of ['Connections', 'About']) {
    await panel.click(`.tabs button:has-text("${tab}")`)
    await sleep(500)
    await panel.screenshot({ path: join(shots, `panel-${tab.toLowerCase().replace(' ', '-')}.png`) })
  }
  await panel.click('.tabs button:has-text("Her")')
  await panel.click('.skin[data-skin="propeller"]')
  await sleep(200)
  check('panel: picking an outfit changes her skin', (await app.evaluate(() => globalThis.__shojo.store.get().avatar.skin)) === 'propeller')
  await app.evaluate(() => globalThis.__shojo.machine.dispatch({ type: 'thinking.start', source: 'manual', sessionId: 'p' }))
  try {
    await panel.waitForSelector('.mood[data-state="thinking"]', { timeout: 5000 })
    check('panel shows what she is doing', true)
  } catch {
    check('panel shows what she is doing', false)
  }
  await app.evaluate(() => globalThis.__shojo.machine.dispatch({ type: 'reset', source: 'manual' }))
  await app.evaluate(() => globalThis.__shojo.store.update({ avatar: { skin: 'default' } }))

  // ---- nothing above her head takes clicks --------------------------------------------------
  {
    const above = await avatar.evaluate(() => {
      const top = parseFloat(getComputedStyle(document.querySelector('.avatar-root')).getPropertyValue('--head-top')) || innerHeight * 0.18
      const pts = [0.25, 0.5, 0.75].flatMap((fx) => [0.3, 0.7].map((fy) => [innerWidth * fx, top * fy]))
      return pts.filter(([x, y]) => document.elementFromPoint(x, y)?.closest('[data-interactive]') || window.__shojoDebug.hitTest(x, y)).length
    })
    check('clicks above her head pass through', above === 0, `${above} points caught`)
  }

  // ---- thought bubble with emotes -----------------------------------------------------------
  await app.evaluate(() => globalThis.__shojo.machine.dispatch({ type: 'tool.start', source: 'manual', sessionId: 'tb', tool: 'Edit', detail: 'App.tsx' }))
  try {
    await avatar.waitForSelector('.thought[data-emote="editing"]', { timeout: 5000 })
    await sleep(500)
    await avatar.screenshot({ path: join(shots, 'thought-editing.png'), omitBackground: true })
    check('thought bubble shows the editing emote while Claude edits', true)
  } catch {
    check('thought bubble shows the editing emote while Claude edits', false)
  }
  await app.evaluate(() => globalThis.__shojo.machine.dispatch({ type: 'error', source: 'manual', sessionId: 'tb', message: 'Tests failed' }))
  try {
    await avatar.waitForSelector('.thought[data-emote="error"]', { timeout: 5000 })
    check('thought bubble shows the error emote on a Claude Code error', true)
  } catch {
    check('thought bubble shows the error emote on a Claude Code error', false)
  }
  await app.evaluate(() => globalThis.__shojo.machine.dispatch({ type: 'reset', source: 'manual' }))

  // ---- dancing: the music bubble says hello, then gets out of the way ------------------------
  await avatar.evaluate(() => window.__shojoDebug.fakeMusic(120))
  try {
    await avatar.waitForSelector('.thought[data-emote="music"]', { timeout: 5000 })
    await avatar.waitForSelector('.thought', { state: 'detached', timeout: 7000 })
    await sleep(1500)
    const back = await avatar.$('.thought')
    check('music bubble shows when she starts dancing and is gone after 5 s', !back)
  } catch {
    check('music bubble shows when she starts dancing and is gone after 5 s', false)
  }
  await avatar.evaluate(() => window.__shojoDebug.fakeMusic(null))

  // ---- Codex: connection, and Codex-chan as an installable character pack ----------------
  {
    const inst = await app.evaluate(() => {
      const s = globalThis.__shojo
      s.codexInstaller.install()
      return { status: s.codexInstaller.status(), command: s.codexInstaller.command }
    })
    check('Codex hooks installed into ~/.codex/hooks.json', inst.status.installed && inst.command.endsWith(' codex'), inst.command)
    const t = await app.evaluate(() => globalThis.__shojo.agentSelfTest('codex'))
    check('Codex hook self-test (real script → bridge, marked as Codex)', t.ok, t.message)
    await sleep(300)
    check('without her pack, Codex events show Claude-chan', (await avatar.getAttribute('.avatar-root', 'data-character')) === 'claude')

    // A stand-in pack made from Claude-chan's emotes (Codex-chan's art isn't in this repo).
    const { zipSync } = await import('fflate')
    const emote = readFileSync(join(root, 'resources/emotes/editing/01.png'))
    const pack = zipSync({
      'manifest.json': new TextEncoder().encode(JSON.stringify({ format: 1, id: 'codex', name: 'Codex-chan', version: '0.0.1-test', sticker: 'sticker.png' })),
      'sticker.png': readFileSync(join(root, 'resources/emotes/thinking/01.png')),
      'emotes/editing/01.png': emote
    })
    const packPath = join(tmp, 'test.shojopack')
    writeFileSync(packPath, pack)
    const evil = zipSync({ 'manifest.json': new TextEncoder().encode('{"format":1,"id":"codex","name":"x","version":"1","sticker":"s.png"}'), '../escape.png': emote, 's.png': emote })
    writeFileSync(join(tmp, 'evil.shojopack'), evil)
    const bad = await avatar.evaluate((p) => window.shojo.invoke('characters:install', p), join(tmp, 'evil.shojopack'))
    check('a pack with a path outside its folder is refused', !bad.ok && /shouldn/.test(bad.error ?? ''), bad.error)
    const ok = await avatar.evaluate((p) => window.shojo.invoke('characters:install', p), packPath)
    check('installing her pack works', ok.ok && ok.name === 'Codex-chan', JSON.stringify(ok))
    try {
      await app.evaluate(() => globalThis.__shojo.dispatch({ type: 'tool.start', source: 'codex', sessionId: 'cx', tool: 'apply_patch' }))
      await avatar.waitForSelector('.avatar-root[data-character="codex"][data-renderer="sticker"][data-load="ready"]', { timeout: 10_000 })
      await avatar.waitForSelector('.thought[data-emote="editing"] img[src*="emotes/codex/"]', { timeout: 5000 })
      const hit = await avatar.evaluate(() => ({ body: window.__shojoDebug.hitTest(innerWidth / 2, innerHeight * 0.7), corner: window.__shojoDebug.hitTest(3, innerHeight - 3) }))
      check('with her pack, Codex-chan takes over for Codex: her body, her emotes, clicks only on her', hit.body && !hit.corner, JSON.stringify(hit))
    } catch (e) {
      check('with her pack, Codex-chan takes over for Codex: her body, her emotes, clicks only on her', false, String(e).split('\n')[0])
    }
    await app.evaluate(() => globalThis.__shojo.dispatch({ type: 'reset', source: 'manual' }))
    await app.evaluate(() => globalThis.__shojo.store.update({ avatar: { character: 'claude' } }))
    try {
      await avatar.waitForSelector('.avatar-root[data-character="claude"][data-load="ready"]:not([data-renderer="sticker"])', { timeout: 10_000 })
      check('choosing Claude-chan switches back even after Codex spoke last', true)
    } catch {
      check('choosing Claude-chan switches back even after Codex spoke last', false)
    }
    await app.evaluate(() => globalThis.__shojo.store.update({ avatar: { character: 'codex' } }))
    await avatar.waitForSelector('.avatar-root[data-character="codex"]', { timeout: 10_000 })
    await avatar.evaluate(() => window.shojo.invoke('characters:remove', 'codex'))
    try {
      await avatar.waitForSelector('.avatar-root[data-character="claude"]', { timeout: 10_000 })
      check('removing her pack brings Claude-chan back', true)
    } catch {
      check('removing her pack brings Claude-chan back', false)
    }
    await app.evaluate(() => globalThis.__shojo.store.update({ avatar: { character: 'auto' } }))
  }

  // ---- drop her near a corner: she snaps into it ---------------------------------------------
  const snap = await app.evaluate(async ({ screen }) => {
    const a = globalThis.__shojo.avatar
    const work = screen.getDisplayMatching(a.win.getBounds()).workArea
    const [w, h] = a.win.getSize()
    a.win.setBounds({ x: work.x + work.width - w - 60, y: work.y + work.height - h - 50, width: w, height: h })
    a.dragEnd()
    await new Promise((r) => setTimeout(r, 400))
    const b = a.win.getBounds()
    return { b, want: { x: work.x + work.width - w, y: work.y + work.height - h } }
  })
  check('dropped near the bottom-right corner, she snaps into it', snap.b.x === snap.want.x && snap.b.y === snap.want.y, JSON.stringify(snap))

  // ---- optional: real Live2D model ------------------------------------------------------------
  if (process.env.SHOJO_TEST_CORE && process.env.SHOJO_TEST_MODEL) {
    const imported = await app.evaluate((_e, { core, model }) => {
      const s = globalThis.__shojo
      s.library.importCore(core)
      const m = s.library.importModel(model)
      s.store.update({ avatar: { activeModelId: m.id, renderer: 'live2d' } })
      return m
    }, { core: process.env.SHOJO_TEST_CORE, model: process.env.SHOJO_TEST_MODEL })
    check('Live2D model imported', !!imported.id, `${imported.name}: ${imported.summary.expressions.length} expressions, motion groups ${Object.keys(imported.summary.motionGroups).join(', ')}`)
    try {
      await avatar.waitForSelector('.avatar-root[data-renderer="live2d"][data-load="ready"]', { timeout: 30_000 })
      check('Live2D renderer loaded the .moc3 via Cubism Core', true)
      const info = await avatar.evaluate(() => window.__shojoDebug.info())
      check('animator drives the model’s standard parameters', info.supportedParams.length >= 15, info.supportedParams.join(','))
      // Sample parameters over time: head should move and eyes should blink.
      const samples = await avatar.evaluate(async () => {
        const d = window.__shojoDebug
        const out = []
        for (let i = 0; i < 80; i++) {
          out.push({ ax: d.readParam('ParamAngleX'), eye: d.readParam('ParamEyeLOpen'), breath: d.readParam('ParamBreath') })
          await new Promise((r) => setTimeout(r, 75))
        }
        return out
      })
      const ax = samples.map((s) => s.ax)
      const eyes = samples.map((s) => s.eye)
      check('head moves (ParamAngleX varies)', Math.max(...ax) - Math.min(...ax) > 0.5, `${Math.min(...ax).toFixed(2)}..${Math.max(...ax).toFixed(2)}`)
      check('eyes blink (ParamEyeLOpen dips)', Math.min(...eyes) < 0.5 && Math.max(...eyes) > 0.8, `${Math.min(...eyes).toFixed(2)}..${Math.max(...eyes).toFixed(2)}`)
      await avatar.screenshot({ path: join(shots, 'live2d-idle.png'), omitBackground: true })
      await app.evaluate(() => globalThis.__shojo.machine.dispatch({ type: 'prompt.submitted', source: 'manual', sessionId: 'l2d' }))
      await sleep(1500)
      const thinkingZ = await avatar.evaluate(() => window.__shojoDebug.readParam('ParamAngleZ'))
      check('thinking pose tilts the head (ParamAngleZ)', thinkingZ > 2, thinkingZ.toFixed(2))
      await avatar.screenshot({ path: join(shots, 'live2d-thinking.png'), omitBackground: true })
      const lh = await avatar.evaluate(() => window.__shojoDebug.hitTest(innerWidth / 2, innerHeight * 0.55))
      check('Live2D pixel hit test finds the model', lh)
    } catch (e) {
      check('Live2D renderer loaded the .moc3 via Cubism Core', false, String(e).slice(0, 300))
      console.log(await avatar.locator('.overlay').textContent().catch(() => ''))
    }
  } else {
    console.log('ℹ Skipping real Live2D check (set SHOJO_TEST_CORE and SHOJO_TEST_MODEL to enable).')
  }
} catch (e) {
  check('unexpected failure', false, String(e?.stack ?? e))
} finally {
  await app.close().catch(() => {})
}

const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots: ${shots}`)
process.exit(failed.length ? 1 : 0)
