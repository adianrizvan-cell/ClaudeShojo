import { app, BrowserWindow, desktopCapturer, dialog, globalShortcut, ipcMain, Menu, nativeTheme, net, protocol, session, shell, type IpcMainInvokeEvent, type Tray } from 'electron'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, watch, type FSWatcher } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { AvatarStateMachine } from '@shared/stateMachine'
import { parseAvatarEvent, type AvatarEvent } from '@shared/events'
import { SHORTCUT_ACTIONS, type Settings, type ShortcutAction } from '@shared/settings'
import { INVOKE_CHANNELS, type AppInfo, type ClaudeCodeStatus, type CodexStatus, type EventMap, type InvokeChannel, type InvokeMap } from '@shared/ipc'
import { AvatarWindow, NATIVE_OPACITY, preloadPath } from './avatarWindow'
import { BridgeServer } from './bridgeServer'
import { HookInstaller, findNode, isTranslocated, stableExecPath, type HookRuntime } from './hookInstaller'
import { buildAvatarMenu, createTray, refreshTray, type MenuActions } from './menus'
import { ModelLibrary } from './modelLibrary'
import { EmoteLibrary } from './emotes'
import { claudeUserSettingsPath, codexHooksPath, resolveInside, shojoHome } from './paths'
import { CODEX_HOOK_EVENTS } from '@shared/claudeCode'
import { CHARACTERS, resolveCharacter, type AgentId, type CharacterId, type CharacterInfo } from '@shared/characters'
import { CharacterPacks } from './characterPacks'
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
const emoteLibraries: Record<CharacterId, EmoteLibrary> = {
  claude: new EmoteLibrary({ app: join(resourcesDir, 'emotes'), user: join(userData, 'emotes') }),
  codex: new EmoteLibrary({ app: join(userData, 'packs', 'codex', 'emotes'), user: join(userData, 'characters', 'codex', 'emotes'), prefix: 'codex/' })
}
// Characters that aren't built in (Codex-chan) come as installable packs.
const packs = new CharacterPacks(join(userData, 'packs'))
const emoteWatchers: FSWatcher[] = []
let bridge: BridgeServer | null = null
let tray: Tray | null = null
let panel: BrowserWindow | null = null

/** Node.js if it's installed; otherwise this app's own binary (from a path that survives restarts). */
function detectHookRuntime(): HookRuntime {
  const node = findNode()
  return node ? { kind: 'node', nodePath: node } : { kind: 'electron', execPath: stableExecPath(process.execPath) ?? process.execPath }
}
const hookRuntime = detectHookRuntime()
const hookInstaller = new HookInstaller({
  settingsPath: claudeUserSettingsPath(),
  homeDir: shojoHome(),
  hookSourcePath,
  runtime: hookRuntime
})
const codexInstaller = new HookInstaller({
  settingsPath: codexHooksPath(),
  homeDir: shojoHome(),
  hookSourcePath,
  runtime: hookRuntime,
  agent: 'codex',
  events: CODEX_HOOK_EVENTS
})

// Which agent she's following: the one heard from last (for character "auto").
let lastAgent: AgentId | null = null
const agentActivity: Record<AgentId, { count: number; lastAt: number | null }> = {
  'claude-code': { count: 0, lastAt: null },
  codex: { count: 0, lastAt: null }
}
let shownCharacter: CharacterId = 'claude'
function installedCharacters(): Set<CharacterId> {
  return new Set<CharacterId>(['claude', ...packs.installed().map((m) => m.id)])
}
function currentCharacter(): CharacterId {
  return resolveCharacter(store.get().avatar.character, lastAgent, installedCharacters())
}
function characterInfos(): CharacterInfo[] {
  return CHARACTERS.map((c) => {
    if (!c.pack) return { id: c.id, name: c.name, installed: true }
    const m = packs.get(c.id)
    if (!m) return { id: c.id, name: c.name, installed: false }
    const sticker = m.sticker ? `shojo://packs/${c.id}/${m.sticker.split('/').map(encodeURIComponent).join('/')}` : undefined
    return { id: c.id, name: m.name, installed: true, version: m.version, picture: sticker ?? emoteLibraries[c.id].list().thinking[0], sticker }
  })
}
/** Put a pack character's Live2D model into the model library (or take it out). */
function syncPackModel(id: CharacterId): void {
  const c = CHARACTERS.find((x) => x.id === id)!
  const m = packs.get(id)
  if (!m?.model) {
    if (library.get(c.modelId)) library.remove(c.modelId)
    return
  }
  try {
    library.syncBundledModel(join(packs.packDir(id), m.model), c.modelId, m.name)
  } catch (e) {
    console.error(`[packs] could not install ${m.name}'s model:`, e)
  }
}
function packsChanged(id: CharacterId): void {
  syncPackModel(id)
  broadcast('characters:changed', characterInfos())
  broadcast('emotes:changed', id)
  broadcast('models:changed', library.list())
  refreshCharacter()
}
function refreshCharacter(): void {
  const c = currentCharacter()
  if (c === shownCharacter) return
  shownCharacter = c
  broadcast('character:changed', c)
}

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
  if (event.source === 'claude-code' || event.source === 'codex') {
    const a = agentActivity[event.source]
    a.count++
    a.lastAt = Date.now()
    lastAgent = event.source
    refreshCharacter()
  }
  machine.dispatch(event)
}

// ---------------------------------------------------------------------------
// Panel window (settings), separate from the floating avatar
// ---------------------------------------------------------------------------

async function openPanel(tab?: string): Promise<void> {
  if (panel && !panel.isDestroyed()) {
    if (tab) panel.webContents.send('panel:navigate', tab)
    panel.show()
    panel.focus()
    return
  }
  panel = new BrowserWindow({
    width: 760,
    height: 680,
    minWidth: 600,
    minHeight: 480,
    show: false,
    title: 'Claude Shojo',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1d1622' : '#fbf8ff',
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
  refreshCharacter()
  if (JSON.stringify(next.shortcuts) !== JSON.stringify(prev.shortcuts)) registerShortcuts(next)
  if (next.behavior.launchAtStartup !== prev.behavior.launchAtStartup) applyLoginItem(next)
  if (JSON.stringify(next.integrations.claudeCode) !== JSON.stringify(prev.integrations.claudeCode)) void applyBridge(next)
  if (next.behavior.showTrayIcon !== prev.behavior.showTrayIcon) applyTray(next)
  if (next.avatar.visible !== prev.avatar.visible) broadcast('avatar:visibility', next.avatar.visible)
})

/** Claude-chan ships inside the app (resources/models): install her and pick her the first time. */
/** Install the characters' bundled models; Claude-chan's becomes the active model. */
function installBundledModel(): void {
  for (const c of CHARACTERS) {
    if (c.pack) {
      syncPackModel(c.id)
      continue
    }
    const dir = join(resourcesDir, 'models', c.modelId)
    const entry = existsSync(dir) ? readdirSync(dir).find((f) => f.endsWith('.model3.json')) : undefined
    if (!entry) continue
    try {
      const { model, firstInstall } = library.syncBundledModel(join(dir, entry), c.modelId, c.name)
      if (c.id !== 'claude') continue
      const active = store.get().avatar.activeModelId
      if (firstInstall || !active || !library.get(active)) store.update({ avatar: { activeModelId: model.id } })
    } catch (e) {
      console.error(`[models] could not install ${c.name}'s bundled model:`, e)
    }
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
    translocated: isTranslocated(process.execPath),
    lastEventAt: agentActivity['claude-code'].lastAt,
    eventsReceived: agentActivity['claude-code'].count
  }
}

function codexStatus(): CodexStatus {
  const st = codexInstaller.status()
  return {
    codexFound: existsSync(dirname(codexHooksPath())),
    hooksInstalled: st.installed,
    installedEvents: st.events,
    hooksPath: codexHooksPath(),
    hookCommand: codexInstaller.command,
    lastEventAt: agentActivity.codex.lastAt,
    eventsReceived: agentActivity.codex.count
  }
}

/** Runs the real hook relay script with synthetic payloads, end to end through the bridge. */
async function agentSelfTest(agent: AgentId = 'claude-code'): Promise<{ ok: boolean; message: string }> {
  if (!bridge?.port) return { ok: false, message: 'The local bridge is not running. Enable the integration first.' }
  const script = existsSync(hookInstaller.installedScriptPath) ? hookInstaller.installedScriptPath : hookSourcePath
  const args = agent === 'codex' ? [script, 'codex'] : [script]
  const runtime = hookRuntime
  const before = bridge.eventsReceived
  const run = (payload: object): Promise<number | null> =>
    new Promise((resolve) => {
      const child =
        runtime.kind === 'node'
          ? spawn(runtime.nodePath, args, { stdio: ['pipe', 'ignore', 'ignore'], env: { ...process.env, SHOJO_HOME: shojoHome() } })
          : spawn(runtime.execPath, args, {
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
  dispatch({ type: 'session.end', source: agent, sessionId: 'shojo-self-test' })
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
  'core:status': () => library.coreStatus(),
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
  'claudeCode:selfTest': () => agentSelfTest('claude-code'),
  'codex:status': () => codexStatus(),
  'codex:install': () => {
    try {
      const { backupPath } = codexInstaller.install()
      return { status: codexStatus(), backupPath }
    } catch (err) {
      return { status: codexStatus(), error: (err as Error).message }
    }
  },
  'codex:uninstall': () => {
    try {
      codexInstaller.uninstall()
      return { status: codexStatus() }
    } catch (err) {
      return { status: codexStatus(), error: (err as Error).message }
    }
  },
  'codex:selfTest': () => agentSelfTest('codex'),
  'character:get': () => currentCharacter(),
  'characters:list': () => characterInfos(),
  'characters:install': async (e, path) => {
    let file = path
    if (!file) {
      const win = BrowserWindow.fromWebContents(e.sender) ?? undefined
      const r = await dialog.showOpenDialog(win!, {
        title: 'Add a character',
        filters: [{ name: 'Claude Shojo character', extensions: ['shojopack', 'zip'] }],
        properties: ['openFile']
      })
      if (r.canceled || !r.filePaths[0]) return { ok: false }
      file = r.filePaths[0]
    }
    try {
      const m = packs.install(readFileSync(file))
      packsChanged(m.id)
      return { ok: true, name: m.name }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  },
  'characters:remove': (_e, id) => {
    packs.remove(id)
    packsChanged(id)
  },
  'emotes:list': (_e, character) => emoteLibraries[character ?? currentCharacter()].list(),
  'emotes:openFolder': () => void shell.openPath(emoteLibraries[currentCharacter()].ensureUserFolders()),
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
      u.host === 'emotes'
          ? u.pathname.startsWith('/codex/')
            ? emoteLibraries.codex.resolve(u.pathname.slice('/codex'.length))
            : emoteLibraries.claude.resolve(u.pathname)
          : u.host === 'packs'
            ? packs.resolve(u.pathname)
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

  // System audio (with "dance to music" on) is the only thing the app ever asks for.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(permission === 'display-capture' && store.get().avatar.danceToMusic)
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

  // Installed hooks follow the app: fix them if it moved, was updated or Node.js changed.
  try {
    if (hookInstaller.repair()) console.info(`[hooks] updated the Claude Code hooks to: ${hookInstaller.command}`)
    // Codex asks you to re-approve a changed hook, so this only rewrites it when it's really out of date.
    if (codexInstaller.repair()) console.info(`[hooks] updated the Codex hooks to: ${codexInstaller.command}`)
  } catch (e) {
    console.warn('[hooks] could not check the Claude Code hooks:', (e as Error).message)
  }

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
  for (const [character, lib] of Object.entries(emoteLibraries) as Array<[CharacterId, EmoteLibrary]>) {
    try {
      mkdirSync(lib.userDir, { recursive: true })
      let t: NodeJS.Timeout | null = null
      emoteWatchers.push(
        watch(lib.userDir, { recursive: process.platform !== 'linux' }, () => {
          if (t) clearTimeout(t)
          t = setTimeout(() => broadcast('emotes:changed', character), 400)
        })
      )
    } catch (e) {
      console.warn('[emotes] cannot watch the emotes folder:', e)
    }
  }

  if (E2E) {
    ;(globalThis as Record<string, unknown>).__shojo = { store, machine, library, avatar, bridge: () => bridge, hookInstaller, codexInstaller, claudeCodeSelfTest: () => agentSelfTest('claude-code'), agentSelfTest, currentCharacter, dispatch, packs, packsChanged, openPanel }
  }
})

// The app lives in the tray; closing the panel must not quit it.
app.on('window-all-closed', () => {
  if (!avatar.win) app.quit()
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  emoteWatchers.forEach((w) => w.close())
  store.flush()
  void bridge?.stop()
})
