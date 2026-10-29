import { app, BrowserWindow, desktopCapturer, dialog, globalShortcut, ipcMain, Menu, net, protocol, safeStorage, session, shell, type IpcMainInvokeEvent, type Tray } from 'electron'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, rmSync, watch, writeFileSync, type FSWatcher } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { AvatarStateMachine } from '@shared/stateMachine'
import { parseAvatarEvent, type AvatarEvent } from '@shared/events'
import { SHORTCUT_ACTIONS, type Settings, type ShortcutAction } from '@shared/settings'
import { INVOKE_CHANNELS, type AppInfo, type ClaudeCodeStatus, type EventMap, type InvokeChannel, type InvokeMap } from '@shared/ipc'
import { AvatarWindow, NATIVE_OPACITY, preloadPath } from './avatarWindow'
import { BridgeServer } from './bridgeServer'
import { ChatService } from './chatService'
import { chatTarget, ClaudeCodeChat, findClaudeCli, latestClaudeSession } from './claudeCodeChat'
import { HookInstaller, findOnPath, type HookRuntime } from './hookInstaller'
import { buildAvatarMenu, createTray, refreshTray, type MenuActions } from './menus'
import { ModelLibrary } from './modelLibrary'
import { EmoteLibrary } from './emotes'
import { Voicevox } from './voicevox'
import { JA_VOICE_PROMPT } from '@shared/voice'
import { claudeUserSettingsPath, resolveInside, shojoHome } from './paths'
import { SecretStore } from './secrets'
import { SettingsStore } from './settingsStore'

// ---------------------------------------------------------------------------
// Process setup (must happen before `ready`)
// ---------------------------------------------------------------------------

const E2E = process.env.SHOJO_E2E === '1'
if (process.env.SHOJO_USER_DATA) app.setPath('userData', process.env.SHOJO_USER_DATA)

if (!app.requestSingleInstanceLock()) {
  app.quit()
  process.exit(0)
}

protocol.registerSchemesAsPrivileged([
  { scheme: 'shojo', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
])

// "Dance to music" listens to system audio through screen capture loopback; on macOS
// these turn on Chromium's system-audio capture (ScreenCaptureKit / Core Audio taps).
if (process.platform === 'darwin') app.commandLine.appendSwitch('enable-features', 'MacLoopbackAudioForScreenShare,MacSckSystemAudioLoopbackOverride,MacCatapLoopbackAudioForScreenShare')

// Transparent windows need compositing; on Linux without a compositor this is a no-op.
if (process.platform === 'linux') app.commandLine.appendSwitch('enable-transparent-visuals')

const resourcesDir = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources')
const hookSourcePath = app.isPackaged ? join(process.resourcesPath, 'hook', 'claude-shojo-hook.cjs') : join(app.getAppPath(), 'hook', 'claude-shojo-hook.cjs')

// ---------------------------------------------------------------------------
// Services
// ---------------------------------------------------------------------------

const userData = app.getPath('userData')
const store = new SettingsStore(join(userData, 'settings.json'))
const machine = new AvatarStateMachine()
const library = new ModelLibrary({
  modelsDir: join(userData, 'models'),
  vendorDir: join(userData, 'vendor'),
  bundledCoreDir: join(resourcesDir, 'cubism')
})
const emotes = new EmoteLibrary({ app: join(resourcesDir, 'emotes'), user: join(userData, 'emotes') })
let emoteWatcher: FSWatcher | null = null
let secrets: SecretStore
let apiChat: ChatService
let ccChat: ClaudeCodeChat
/** The chat backend chosen in settings (Claude Code by default). */
const chat = (): ChatService | ClaudeCodeChat => (store.get().integrations.chatBackend === 'anthropicApi' ? apiChat : ccChat)
let bridge: BridgeServer | null = null
let tray: Tray | null = null
let panel: BrowserWindow | null = null
const audioFiles = new Map<string, string>()

function detectHookRuntime(): HookRuntime {
  const node = findOnPath('node')
  return node ? { kind: 'node', nodePath: node } : { kind: 'electron', execPath: process.execPath }
}
const hookInstaller = new HookInstaller({
  settingsPath: claudeUserSettingsPath(),
  homeDir: shojoHome(),
  hookSourcePath,
  runtime: detectHookRuntime()
})

const avatar = new AvatarWindow({
  preloadPath: preloadPath(),
  loadPage,
  getSettings: () => store.get(),
  savePosition: (position) => store.update({ avatar: { position } })
})

async function loadPage(win: BrowserWindow, page: 'avatar' | 'panel', query: Record<string, string> = {}): Promise<void> {
  const devUrl = process.env.ELECTRON_RENDERER_URL
  const qs = new URLSearchParams(query).toString()
  if (!app.isPackaged && devUrl) await win.loadURL(`${devUrl}/${page}.html${qs ? `?${qs}` : ''}`)
  else await win.loadFile(join(__dirname, `../renderer/${page}.html`), { query })
}

function broadcast<C extends keyof EventMap>(channel: C, payload: EventMap[C]): void {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(channel, payload)
}

function dispatch(event: AvatarEvent): void {
  machine.dispatch(event)
}

// ---------------------------------------------------------------------------
// Panel window (settings / chat), separate from the floating avatar
// ---------------------------------------------------------------------------

async function openPanel(tab?: string): Promise<void> {
  if (panel && !panel.isDestroyed()) {
    if (tab) panel.webContents.send('panel:navigate', tab)
    panel.show()
    panel.focus()
    return
  }
  panel = new BrowserWindow({
    width: 980,
    height: 720,
    minWidth: 760,
    minHeight: 540,
    show: false,
    title: 'Claude Shojo',
    backgroundColor: '#1b1424',
    autoHideMenuBar: true,
    icon: join(resourcesDir, 'icon.png'),
    webPreferences: {
      preload: preloadPath(),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  panel.on('closed', () => (panel = null))
  panel.once('ready-to-show', () => panel?.show())
  await loadPage(panel, 'panel', tab ? { tab } : {})
}

// ---------------------------------------------------------------------------
// Settings side effects
// ---------------------------------------------------------------------------

function applyLoginItem(s: Settings): void {
  if (process.platform !== 'win32' && process.platform !== 'darwin') return
  if (app.getLoginItemSettings().openAtLogin !== s.behavior.launchAtStartup) {
    app.setLoginItemSettings({ openAtLogin: s.behavior.launchAtStartup })
  }
}

const shortcutHandlers: Record<ShortcutAction, () => void> = {
  toggleAvatar: () => toggleAvatar(),
  toggleClickThrough: () => {
    const cur = store.get().avatar.interaction
    store.update({ avatar: { interaction: cur === 'clickThrough' ? 'smart' : 'clickThrough' } })
  },
  openPanel: () => void openPanel(),
  openChat: () => {
    store.update({ avatar: { visible: true } })
    avatar.focus()
    avatar.send('avatar:command', { type: 'compose' })
  }
}
let shortcutErrors: string[] = []

function registerShortcuts(s: Settings): void {
  globalShortcut.unregisterAll()
  shortcutErrors = []
  for (const action of SHORTCUT_ACTIONS) {
    const accel = s.shortcuts[action]
    if (!accel) continue
    try {
      if (!globalShortcut.register(accel, shortcutHandlers[action])) shortcutErrors.push(`${accel} is used by another application`)
    } catch {
      shortcutErrors.push(`${accel} is not a valid shortcut`)
    }
  }
  if (shortcutErrors.length) console.warn('[shortcuts]', shortcutErrors.join('; '))
}

async function applyBridge(s: Settings): Promise<void> {
  const want = s.integrations.claudeCode.enabled
  const port = s.integrations.claudeCode.port
  if (bridge && (!want || bridge.port !== port)) {
    await bridge.stop()
    bridge = null
  }
  if (want && !bridge) {
    const b = new BridgeServer({
      port,
      homeDir: shojoHome(),
      onEvents: (events) => events.forEach(dispatch),
      includeToolDetails: () => store.get().avatar.showToolDetails
    })
    bridge = b
    try {
      await b.start()
    } catch (e) {
      console.error('[bridge] failed to start:', b.lastError ?? e)
    }
  }
}

function applyStateMachineSettings(s: Settings): void {
  machine.configure({ sleepyAfterMs: s.avatar.sleepyAfterMinutes * 60_000 })
}

store.on('change', (next: Settings, prev: Settings) => {
  avatar.applySettings(next)
  broadcast('settings:changed', next)
  refreshTray(tray)
  applyStateMachineSettings(next)
  if (JSON.stringify(next.shortcuts) !== JSON.stringify(prev.shortcuts)) registerShortcuts(next)
  if (next.behavior.launchAtStartup !== prev.behavior.launchAtStartup) applyLoginItem(next)
  if (JSON.stringify(next.integrations.claudeCode) !== JSON.stringify(prev.integrations.claudeCode)) void applyBridge(next)
  if (next.behavior.showTrayIcon !== prev.behavior.showTrayIcon) applyTray(next)
  if (next.avatar.visible !== prev.avatar.visible) broadcast('avatar:visibility', next.avatar.visible)
})

/** Claude-chan ships inside the app (resources/models): install her and pick her the first time. */
function installBundledModel(): void {
  const dir = join(resourcesDir, 'models', 'claude-chan')
  const entry = existsSync(dir) ? readdirSync(dir).find((f) => f.endsWith('.model3.json')) : undefined
  if (!entry) return
  try {
    const { model, firstInstall } = library.syncBundledModel(join(dir, entry), 'claude-chan', 'Claude-chan')
    const active = store.get().avatar.activeModelId
    if (firstInstall || !active || !library.get(active)) store.update({ avatar: { activeModelId: model.id } })
  } catch (e) {
    console.error('[models] could not install the bundled model:', e)
  }
}

/** Ask Claude for a Japanese line to speak when her Japanese voice is on. */
function voicePrompt(): string {
  const v = store.get().voice
  return v.enabled && v.language === 'ja' ? JA_VOICE_PROMPT : ''
}

const voiceFiles: string[] = []
/** Speak `text` with VOICEVOX; returns a shojo://audio URL for the avatar to play. */
async function synthesize(text: string): Promise<{ url?: string; error?: string }> {
  const v = store.get().voice
  try {
    const wav = await new Voicevox(v.voicevoxUrl).synthesize(text.slice(0, 600), { speaker: v.speaker, speed: v.speed, pitch: v.pitch })
    const file = join(tmpdir(), `claude-shojo-voice-${randomBytes(6).toString('hex')}.wav`)
    writeFileSync(file, wav)
    voiceFiles.push(file)
    // keep the last few clips; older ones are removed
    while (voiceFiles.length > 5) rmSync(voiceFiles.shift()!, { force: true })
    const token = randomBytes(12).toString('hex')
    audioFiles.set(token, file)
    return { url: `shojo://audio/${token}` }
  } catch (e) {
    const msg = (e as Error).message
    return { error: /fetch failed|ECONNREFUSED|abort/i.test(msg) ? 'VOICEVOX is not running. Open the VOICEVOX app (or switch to the system voice in Settings → Chat).' : msg }
  }
}

function toggleAvatar(): void {
  store.update({ avatar: { visible: !store.get().avatar.visible } })
}

const menuActions: MenuActions = {
  getSettings: () => store.get(),
  toggleAvatar,
  setInteraction: (interaction) => store.update({ avatar: { interaction } }),
  setAlwaysOnTop: (alwaysOnTop) => store.update({ avatar: { alwaysOnTop } }),
  setScale: (scale) => store.update({ avatar: { scale } }),
  openPanel: (tab) => void openPanel(tab),
  resetPosition: () => avatar.resetPosition(),
  quit: () => app.quit()
}

function applyTray(s: Settings): void {
  if (s.behavior.showTrayIcon && !tray) {
    try {
      tray = createTray(join(resourcesDir, 'tray.png'), menuActions)
    } catch (e) {
      console.warn('[tray] unavailable:', e)
    }
  } else if (!s.behavior.showTrayIcon && tray) {
    tray.destroy()
    tray = null
  }
}

// ---------------------------------------------------------------------------
// Claude Code status / self test
// ---------------------------------------------------------------------------

function claudeCodeStatus(): ClaudeCodeStatus {
  const st = hookInstaller.status()
  return {
    bridgeRunning: !!bridge?.port,
    port: bridge?.port ?? null,
    bridgeError: bridge?.lastError ?? (store.get().integrations.claudeCode.enabled ? undefined : 'Integration disabled'),
    userHooksInstalled: st.installed,
    installedEvents: st.events,
    settingsPath: claudeUserSettingsPath(),
    hookCommand: hookInstaller.command,
    runtime: hookInstaller.runtimeKind,
    lastEventAt: bridge?.lastEventAt ?? null,
    eventsReceived: bridge?.eventsReceived ?? 0
  }
}

/** Runs the real hook relay script with synthetic payloads, end to end through the bridge. */
async function claudeCodeSelfTest(): Promise<{ ok: boolean; message: string }> {
  if (!bridge?.port) return { ok: false, message: 'The local bridge is not running. Enable the integration first.' }
  const script = existsSync(hookInstaller.installedScriptPath) ? hookInstaller.installedScriptPath : hookSourcePath
  const runtime = detectHookRuntime()
  const before = bridge.eventsReceived
  const run = (payload: object): Promise<number | null> =>
    new Promise((resolve) => {
      const child =
        runtime.kind === 'node'
          ? spawn(runtime.nodePath, [script], { stdio: ['pipe', 'ignore', 'ignore'], env: { ...process.env, SHOJO_HOME: shojoHome() } })
          : spawn(process.execPath, [script], {
              stdio: ['pipe', 'ignore', 'ignore'],
              env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SHOJO_HOME: shojoHome() }
            })
      child.on('error', () => resolve(null))
      child.on('exit', (code) => resolve(code))
      child.stdin.end(JSON.stringify({ session_id: 'shojo-self-test', ...payload }))
    })
  const steps = [
    { hook_event_name: 'UserPromptSubmit' },
    { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { description: 'Self-test from Claude Shojo' } },
    { hook_event_name: 'Stop' }
  ]
  for (const step of steps) {
    const code = await run(step)
    if (code !== 0) return { ok: false, message: `The hook script could not run with ${runtime.kind === 'node' ? 'Node.js' : 'Electron'} (exit ${code}).` }
    await new Promise((r) => setTimeout(r, 700))
  }
  const received = bridge.eventsReceived - before
  dispatch({ type: 'session.end', source: 'claude-code', sessionId: 'shojo-self-test' })
  return received === steps.length
    ? { ok: true, message: `Hook relay works: ${received}/${steps.length} events reached the avatar via ${runtime.kind === 'node' ? 'Node.js' : 'Electron-as-Node'}.` }
    : { ok: false, message: `Only ${received}/${steps.length} events arrived. Check that nothing else is using port ${bridge.port}.` }
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

type Handler<C extends InvokeChannel> = (e: IpcMainInvokeEvent, ...args: InvokeMap[C]['args']) => InvokeMap[C]['result'] | Promise<InvokeMap[C]['result']>
const handlers: { [C in InvokeChannel]: Handler<C> } = {
  'settings:get': () => store.get(),
  'settings:update': (_e, patch) => store.update(patch),
  'settings:reset': () => store.reset(),
  'state:get': () => machine.snapshot(),
  'state:dispatch': (_e, event) => {
    const ev = parseAvatarEvent(event)
    if (!ev) throw new Error('Invalid event')
    return machine.dispatch(ev)
  },
  'avatar:dragStart': (_e, x, y) => avatar.dragStart(Number(x) || 0, Number(y) || 0),
  'avatar:dragEnd': () => avatar.dragEnd(),
  'avatar:setHit': (_e, hit) => avatar.setHit(!!hit),
  'avatar:hide': () => void store.update({ avatar: { visible: false } }),
  'avatar:contextMenu': (e) => {
    const win = BrowserWindow.fromWebContents(e.sender) ?? undefined
    Menu.buildFromTemplate(buildAvatarMenu(menuActions)).popup({ window: win })
  },
  'avatar:openPanel': (_e, tab) => void openPanel(tab),
  'avatar:resetPosition': () => avatar.resetPosition(),
  'avatar:focus': () => avatar.focus(),
  'avatar:command': (_e, cmd) => avatar.send('avatar:command', cmd),
  'models:list': () => library.list(),
  'models:import': async (e, model3Path) => {
    let file = model3Path
    if (!file) {
      const win = BrowserWindow.fromWebContents(e.sender)
      const r = await dialog.showOpenDialog(win!, {
        title: 'Import a Live2D model',
        filters: [{ name: 'Live2D Cubism model', extensions: ['json'] }],
        properties: ['openFile']
      })
      if (r.canceled || !r.filePaths[0]) return { canceled: true }
      file = r.filePaths[0]
    }
    try {
      const model = library.importModel(file)
      broadcast('models:changed', library.list())
      return { model }
    } catch (err) {
      return { error: (err as Error).message }
    }
  },
  'models:remove': (_e, id) => {
    const list = library.remove(id)
    if (store.get().avatar.activeModelId === id) store.update({ avatar: { activeModelId: null } })
    broadcast('models:changed', list)
    return list
  },
  'models:setActive': (_e, id) => store.update({ avatar: { activeModelId: id } }),
  'core:status': () => library.coreStatus(),
  'core:import': async (e, filePath) => {
    let file = filePath
    if (!file) {
      const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender)!, {
        title: 'Locate live2dcubismcore.min.js',
        filters: [{ name: 'Cubism Core', extensions: ['js'] }],
        properties: ['openFile']
      })
      if (r.canceled || !r.filePaths[0]) return { canceled: true }
      file = r.filePaths[0]
    }
    try {
      const status = library.importCore(file)
      avatar.send('avatar:command', { type: 'reloadModel' })
      return { status }
    } catch (err) {
      return { error: (err as Error).message }
    }
  },
  'core:remove': () => {
    const s = library.removeImportedCore()
    avatar.send('avatar:command', { type: 'reloadModel' })
    return s
  },
  'claudeCode:status': () => claudeCodeStatus(),
  'claudeCode:install': () => {
    try {
      const { backupPath } = hookInstaller.install()
      return { status: claudeCodeStatus(), backupPath }
    } catch (err) {
      return { status: claudeCodeStatus(), error: (err as Error).message }
    }
  },
  'claudeCode:uninstall': () => {
    try {
      hookInstaller.uninstall()
      return { status: claudeCodeStatus() }
    } catch (err) {
      return { status: claudeCodeStatus(), error: (err as Error).message }
    }
  },
  'claudeCode:selfTest': () => claudeCodeSelfTest(),
  'chat:send': async (_e, text) => {
    // Errors are reported through chat:status; the call itself resolves immediately.
    chat().send(String(text)).catch((err) => {
      broadcast('chat:status', { phase: 'error', message: (err as Error).message })
    })
  },
  'chat:cancel': () => chat().cancel(),
  'chat:reset': () => chat().reset(),
  'chat:history': () => chat().snapshot(),
  'claudeCode:chatInfo': async () => {
    const cfg = store.get().integrations.claudeCode
    const { path } = await findClaudeCli(cfg.cliPath)
    const latest = cfg.chatTarget === 'latest' ? latestClaudeSession() : null
    const target = chatTarget(cfg, latest)
    return { cliPath: path, cwd: target.cwd, sessionId: target.resume, updatedAt: latest?.updatedAt ?? null }
  },
  'claudeCode:openInTerminal': async () => {
    const cfg = store.get().integrations.claudeCode
    const { path } = await findClaudeCli(cfg.cliPath)
    if (!path) return { error: 'Claude Code (the `claude` command) was not found.' }
    const target = chatTarget(cfg, cfg.chatTarget === 'latest' ? latestClaudeSession() : null)
    const cwd = target.cwd
    const q = (v: string): string => `'${v.replace(/'/g, `'\\''`)}'`
    const resume = target.resume ? ` --resume ${q(target.resume)}` : ''
    if (process.platform === 'win32') {
      spawn('cmd.exe', ['/c', 'start', 'cmd.exe', '/k', `cd /d "${cwd}" && "${path}"${target.resume ? ` --resume ${target.resume}` : ''}`], { detached: true, stdio: 'ignore' }).unref()
      return {}
    }
    // A .command file opens in Terminal on macOS (and in the default terminal on most Linux desktops).
    const script = join(tmpdir(), `claude-shojo-${Date.now()}.command`)
    writeFileSync(script, `#!/bin/sh\ncd ${q(cwd)} && exec ${q(path)}${resume}\n`, { mode: 0o755 })
    const err = await shell.openPath(script)
    return err ? { error: err } : {}
  },
  'voice:status': async () => {
    const version = await new Voicevox(store.get().voice.voicevoxUrl).version()
    return { voicevox: version }
  },
  'voice:styles': async () => {
    try {
      return { styles: await new Voicevox(store.get().voice.voicevoxUrl).styles() }
    } catch (e) {
      return { styles: [], error: (e as Error).message }
    }
  },
  'voice:synthesize': (_e, text) => synthesize(String(text)),
  'emotes:list': () => emotes.list(),
  'emotes:openFolder': () => void shell.openPath(emotes.ensureUserFolders()),
  'app:pickFolder': async (e) => {
    const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender)!, { title: 'Choose the folder Claude Code works in', properties: ['openDirectory', 'createDirectory'] })
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0]
  },
  'apiKey:status': () => secrets.status(),
  'apiKey:set': (_e, key, persist) => secrets.setApiKey(String(key), !!persist),
  'apiKey:clear': () => secrets.clear(),
  'app:info': (): AppInfo => ({
    version: app.getVersion(),
    platform: process.platform,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    userDataPath: userData,
    loginItemSupported: process.platform === 'win32' || process.platform === 'darwin',
    opacitySupported: NATIVE_OPACITY,
    e2e: E2E
  }),
  'app:openExternal': (_e, url) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url)
  },
  'app:openUserData': () => void shell.openPath(userData),
  'app:pickAudioFile': async (e) => {
    const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender)!, {
      title: 'Choose an audio file for the lip-sync test',
      filters: [{ name: 'Audio', extensions: ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'webm'] }],
      properties: ['openFile']
    })
    if (r.canceled || !r.filePaths[0]) return null
    const token = randomBytes(12).toString('hex')
    audioFiles.set(token, r.filePaths[0])
    return `shojo://audio/${token}`
  },
  'app:quit': () => app.quit()
}

function isTrustedSender(e: IpcMainInvokeEvent): boolean {
  const url = e.senderFrame?.url ?? ''
  return url.startsWith('file://') || (!!process.env.ELECTRON_RENDERER_URL && url.startsWith(process.env.ELECTRON_RENDERER_URL))
}

function registerIpc(): void {
  for (const channel of INVOKE_CHANNELS) {
    ipcMain.handle(channel, (e, ...args) => {
      if (!isTrustedSender(e)) throw new Error('Untrusted sender')
      return (handlers[channel] as (e: IpcMainInvokeEvent, ...a: unknown[]) => unknown)(e, ...args)
    })
  }
}

// ---------------------------------------------------------------------------
// Protocol: shojo://core/…, shojo://models/<id>/…, shojo://audio/<token>
// ---------------------------------------------------------------------------

function registerProtocol(): void {
  protocol.handle('shojo', async (req) => {
    const u = new URL(req.url)
    const file =
      u.host === 'audio'
        ? audioFiles.get(u.pathname.replace(/^\//, '')) ?? null
        : u.host === 'emotes'
          ? emotes.resolve(u.pathname)
          : u.host === 'skins'
            ? resolveInside(join(resourcesDir, 'skins'), u.pathname.replace(/^\/+/, ''))
            : library.resolveProtocolPath(u.host, u.pathname)
    if (!file) return new Response('Not found', { status: 404 })
    const res = await net.fetch(pathToFileURL(file).toString())
    const headers = new Headers(res.headers)
    headers.set('Access-Control-Allow-Origin', '*')
    headers.set('Cache-Control', 'no-cache')
    return new Response(res.body, { status: res.status, headers })
  })
}

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------

app.on('second-instance', () => {
  store.update({ avatar: { visible: true } })
  void openPanel()
})

app.on('web-contents-created', (_e, contents) => {
  // No remote content: block navigation and new windows; open https links externally.
  contents.on('will-navigate', (ev, url) => {
    const dev = process.env.ELECTRON_RENDERER_URL
    if (!(dev && url.startsWith(dev)) && !url.startsWith('file://')) ev.preventDefault()
  })
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
})

app.whenReady().then(async () => {
  secrets = new SecretStore(join(userData, 'secrets.json'), safeStorage)
  apiChat = new ChatService(
    () => secrets.getApiKey(),
    () => store.get().integrations.anthropic,
    undefined,
    voicePrompt
  )
  ccChat = new ClaudeCodeChat(
    () => store.get().integrations.claudeCode,
    (chatSessionId) => store.update({ integrations: { claudeCode: { chatSessionId } } }),
    undefined,
    undefined,
    undefined,
    voicePrompt
  )
  for (const c of [apiChat, ccChat] as Array<ChatService | ClaudeCodeChat>) {
    c.on('message', (m) => broadcast('chat:message', m))
    c.on('delta', (d) => broadcast('chat:delta', d))
    c.on('status', (s) => broadcast('chat:status', s))
    c.on('avatar', dispatch)
  }

  // Microphone (optional mic lip sync) and, with "dance to music" on, system audio are
  // the only things the app ever asks for.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb, details) => {
    const mediaTypes = (details as { mediaTypes?: string[] }).mediaTypes ?? []
    if (permission === 'display-capture') return cb(store.get().avatar.danceToMusic)
    cb(permission === 'media' && mediaTypes.every((t) => t === 'audio'))
  })
  // getDisplayMedia from the avatar: the whole screen as the source, but the renderer
  // drops the video at once and only analyses the audio loopback.
  session.defaultSession.setDisplayMediaRequestHandler(
    (request, callback) => {
      const fromAvatar = !!avatar.win && request.frame?.url === avatar.win.webContents.getURL()
      if (!fromAvatar || !store.get().avatar.danceToMusic) return callback({})
      desktopCapturer
        .getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
        .then((sources) => callback(sources[0] ? { video: sources[0], audio: 'loopback' } : {}))
        .catch(() => callback({}))
    },
    { useSystemPicker: false }
  )

  registerProtocol()
  registerIpc()
  machine.subscribe((snap) => broadcast('state:changed', snap))
  setInterval(() => machine.tick(), 250)

  const s = store.get()
  applyStateMachineSettings(s)
  applyLoginItem(s)
  registerShortcuts(s)
  applyTray(s)
  await applyBridge(s)
  installBundledModel()
  await avatar.create()

  // New emote images show up without a restart.
  try {
    mkdirSync(join(userData, 'emotes'), { recursive: true })
    let t: NodeJS.Timeout | null = null
    emoteWatcher = watch(join(userData, 'emotes'), { recursive: process.platform !== 'linux' }, () => {
      if (t) clearTimeout(t)
      t = setTimeout(() => broadcast('emotes:changed', emotes.list()), 400)
    })
  } catch (e) {
    console.warn('[emotes] cannot watch the emotes folder:', e)
  }

  if (E2E) {
    ;(globalThis as Record<string, unknown>).__shojo = { store, machine, library, avatar, bridge: () => bridge, hookInstaller, claudeCodeSelfTest, openPanel }
  }
})

// The app lives in the tray; closing the panel must not quit it.
app.on('window-all-closed', () => {
  if (!avatar.win) app.quit()
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  emoteWatcher?.close()
  store.flush()
  void bridge?.stop()
})
