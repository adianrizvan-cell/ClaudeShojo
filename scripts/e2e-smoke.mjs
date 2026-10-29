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
import { createServer } from 'node:http'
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
  await app.evaluate(() => globalThis.__shojo.openPanel('status'))
  const panel = await panelPromise
  await panel.waitForSelector('[data-testid="current-state"]')
  await panel.setViewportSize({ width: 980, height: 720 }).catch(() => {})
  await panel.screenshot({ path: join(shots, 'panel-status.png') })
  for (const tab of ['Model', 'Claude Code', 'Chat', 'Appearance']) {
    await panel.click(`nav button:has-text("${tab}")`)
    await sleep(500)
    await panel.screenshot({ path: join(shots, `panel-${tab.toLowerCase().replace(' ', '-')}.png`) })
  }
  await panel.click('nav button:has-text("Status")')
  await panel.click('button:has-text("Thinking")')
  await avatar.waitForSelector('.avatar-root[data-state="thinking"]', { timeout: 5000 })
  check('panel state tester drives the avatar', true)
  await panel.click('button:has-text("Idle")')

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

  // ---- chat bubble → Claude Code (a stand-in `claude` that replays real stream-json output) ----
  if (process.platform !== 'win32') {
    const fake = join(tmp, 'fake-claude.sh')
    const fixture = join(root, 'tests/fixtures/claude-print-stream.jsonl')
    writeFileSync(fake, `#!/bin/sh\nprintf '%s\\n' "$*" > "${join(tmp, 'fake-claude-args.txt')}"\ncat > "${join(tmp, 'fake-claude-stdin.txt')}"\ncat "${fixture}"\n`, { mode: 0o755 })
    await app.evaluate((_e, cliPath) => globalThis.__shojo.store.update({ integrations: { chatBackend: 'claudeCode', claudeCode: { cliPath, chatSessionId: null } } }), fake)
    try {
      await avatar.click('.chat-bubble-button')
      await avatar.waitForSelector('.bubble-compose textarea', { timeout: 3000 })
      await sleep(500)
      await avatar.screenshot({ path: join(shots, 'chat-compose.png'), omitBackground: true })
      await avatar.fill('.bubble-compose textarea', 'Say hi in five words.')
      await avatar.press('.bubble-compose textarea', 'Enter')
      await avatar.waitForSelector('.bubble-reply:has-text("friendly fellow human")', { timeout: 10_000 })
      await sleep(500)
      await avatar.screenshot({ path: join(shots, 'chat-reply.png'), omitBackground: true })
      const sent = readFileSync(join(tmp, 'fake-claude-stdin.txt'), 'utf8')
      const sid = await app.evaluate(() => globalThis.__shojo.store.get().integrations.claudeCode.chatSessionId)
      check('chat bubble → Claude Code → reply in her bubble', sent === 'Say hi in five words.' && sid === 'SESSION', `stdin ${JSON.stringify(sent)}, session ${sid}`)
    } catch (e) {
      check('chat bubble → Claude Code → reply in her bubble', false, String(e).split('\n')[0])
    }

    // A long reply: shown whole (no cutting), the bubble grows over her and scrolls to the end.
    const long = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of a long answer from Claude.`).join('\n') + '\nTHE END'
    const ev = (o) => `printf '%s\\n' '${JSON.stringify(o).replace(/'/g, "'\\''")}'`
    const longScript = [
      '#!/bin/sh',
      'cat > /dev/null',
      ev({ type: 'system', subtype: 'init', session_id: 'SESSION' }),
      ...long.split(/(?<=\n)/).map((t) => ev({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: t } } })),
      ev({ type: 'result', subtype: 'success', is_error: false, result: long, session_id: 'SESSION' })
    ].join('\n')
    const fakeLong = join(tmp, 'fake-claude-long.sh')
    writeFileSync(fakeLong, longScript + '\n', { mode: 0o755 })
    await app.evaluate((_e, cliPath) => globalThis.__shojo.store.update({ integrations: { claudeCode: { cliPath } } }), fakeLong)
    try {
      await avatar.click('.bubble-actions button:has-text("Reply")')
      await avatar.fill('.bubble-compose textarea', 'Tell me everything')
      await avatar.press('.bubble-compose textarea', 'Enter')
      await avatar.waitForSelector('.bubble-reply.bubble-long:has-text("THE END")', { timeout: 10_000 })
      await sleep(600)
      const st = await avatar.evaluate(() => {
        const t = document.querySelector('.bubble-reply .bubble-text')
        return { len: t.textContent.length, scrollable: t.scrollHeight > t.clientHeight, atEnd: t.scrollTop + t.clientHeight >= t.scrollHeight - 8 }
      })
      await avatar.screenshot({ path: join(shots, 'chat-long-reply.png'), omitBackground: true })
      check('a long reply is shown whole, scrolls, and follows the end', st.len === long.length && st.scrollable && st.atEnd, JSON.stringify(st))
      await avatar.click('.bubble-actions button[aria-label="Close"]')
    } catch (e) {
      check('a long reply is shown whole, scrolls, and follows the end', false, String(e).split('\n')[0])
    }

    // Japanese voice: Claude's extra "[ja]" line stays out of the bubble and goes to
    // VOICEVOX (a stand-in engine here), whose audio drives her mouth.
    const queries = []
    const wav = (() => {
      const rate = 16000, n = rate * 1.5, b = Buffer.alloc(44 + n * 2)
      b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
      b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40)
      for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 8) * 12000 * (0.5 + 0.5 * Math.sin(i / 1600))), 44 + i * 2)
      return b
    })()
    const vv = createServer((req, res) => {
      const u = new URL(req.url, 'http://x')
      if (u.pathname === '/audio_query') queries.push(u.searchParams.get('text'))
      if (u.pathname === '/version') return res.end('"0.21.1"')
      if (u.pathname === '/audio_query') return res.end('{"speedScale":1,"pitchScale":0}')
      if (u.pathname === '/synthesis') { res.setHeader('Content-Type', 'audio/wav'); return res.end(wav) }
      res.statusCode = 404; res.end()
    })
    await new Promise((r) => vv.listen(0, '127.0.0.1', r))
    const jaReply = 'Done!\n[ja] できたよ！'
    const fakeJa = join(tmp, 'fake-claude-ja.sh')
    writeFileSync(fakeJa, ['#!/bin/sh', 'cat > /dev/null', ev({ type: 'system', subtype: 'init', session_id: 'SESSION' }), ev({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: jaReply } } }), ev({ type: 'result', subtype: 'success', is_error: false, result: jaReply, session_id: 'SESSION' })].join('\n') + '\n', { mode: 0o755 })
    await app.evaluate((_e, { cliPath, url }) => globalThis.__shojo.store.update({ integrations: { claudeCode: { cliPath } }, voice: { enabled: true, engine: 'voicevox', language: 'ja', voicevoxUrl: url } }), { cliPath: fakeJa, url: `http://127.0.0.1:${vv.address().port}` })
    try {
      await avatar.click('.chat-bubble-button')
      await avatar.fill('.bubble-compose textarea', 'Are you done?')
      await avatar.press('.bubble-compose textarea', 'Enter')
      await avatar.waitForSelector('.bubble-reply:has-text("Done!")', { timeout: 10_000 })
      let src = null
      for (let i = 0; i < 40 && src !== 'audio-file'; i++) { await sleep(100); src = await avatar.evaluate(() => window.__shojoDebug.mouthSource()) }
      const shown = await avatar.evaluate(() => document.querySelector('.bubble-reply .bubble-text').textContent)
      check('Japanese voice: [ja] line hidden, spoken by VOICEVOX, mouth follows the audio', shown === 'Done!' && queries[0] === 'できたよ！' && src === 'audio-file', JSON.stringify({ shown, queries, src }))
    } catch (e) {
      check('Japanese voice: [ja] line hidden, spoken by VOICEVOX, mouth follows the audio', false, String(e).split('\n')[0])
    }
    vv.close()
    await app.evaluate(() => globalThis.__shojo.store.update({ voice: { enabled: false } }))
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
      await app.evaluate(() => globalThis.__shojo.machine.dispatch({ type: 'speech.start', source: 'manual', lipSync: 'text' }))
      await avatar.evaluate(() => window.shojo.invoke('avatar:command', { type: 'speakText', text: '' }))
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
