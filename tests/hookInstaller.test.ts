import { mkdtempSync, readFileSync, readdirSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CLAUDE_CODE_HOOK_EVENTS, CODEX_HOOK_EVENTS } from '@shared/claudeCode'
import { HookInstaller, addShojoHooks, buildHookCommand, findNode, findOnPath, isTranslocated, listShojoHookEvents, removeShojoHooks, shojoHookCommands, stableExecPath } from '../src/main/hookInstaller'

const CMD = 'node "/home/u/.claude-shojo/claude-shojo-hook.cjs"'

describe('hook settings merge', () => {
  const userSettings = {
    model: 'opus',
    permissions: { allow: ['Bash(npm test)'] },
    hooks: {
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: './my-guard.sh' }] }],
      Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }]
    }
  }

  it('adds one entry per event and preserves the user’s config', () => {
    const out = addShojoHooks(userSettings, CMD) as any
    expect(out.model).toBe('opus')
    expect(out.permissions).toEqual(userSettings.permissions)
    expect(listShojoHookEvents(out).sort()).toEqual([...CLAUDE_CODE_HOOK_EVENTS].sort())
    expect(out.hooks.PreToolUse).toHaveLength(2)
    expect(out.hooks.PreToolUse[0].hooks[0].command).toBe('./my-guard.sh')
    expect(out.hooks.PreToolUse[1]).toEqual({ matcher: '*', hooks: [{ type: 'command', command: CMD, async: true, timeout: 5 }] })
    // Stop is synchronous (see CLAUDE_CODE_SYNC_EVENTS)
    expect(out.hooks.Stop[1].hooks[0].async).toBe(false)
    expect(out.hooks.SessionStart[0]).not.toHaveProperty('matcher')
    // input not mutated
    expect(userSettings.hooks.PreToolUse).toHaveLength(1)
  })

  it('is idempotent', () => {
    const once = addShojoHooks(userSettings, CMD)
    const twice = addShojoHooks(once, CMD.replace('/u/', '/someone/'))
    expect((twice as any).hooks.PreToolUse).toHaveLength(2)
    expect(JSON.stringify(twice)).not.toContain('/home/u/')
  })

  it('removal restores the original exactly', () => {
    expect(removeShojoHooks(addShojoHooks(userSettings, CMD))).toEqual(userSettings)
    expect(removeShojoHooks(addShojoHooks({}, CMD))).toEqual({})
  })

  it('builds commands for both runtimes', () => {
    expect(buildHookCommand({ kind: 'node', nodePath: 'C:\\Program Files\\nodejs\\node.exe' }, 'C:\\Users\\me\\.claude-shojo\\claude-shojo-hook.cjs')).toBe(
      '"C:/Program Files/nodejs/node.exe" "C:/Users/me/.claude-shojo/claude-shojo-hook.cjs"'
    )
    expect(buildHookCommand({ kind: 'electron', execPath: '/opt/Claude Shojo/claude-shojo' }, '/h/.claude-shojo/claude-shojo-hook.cjs')).toBe(
      'ELECTRON_RUN_AS_NODE=1 "/opt/Claude Shojo/claude-shojo" "/h/.claude-shojo/claude-shojo-hook.cjs"'
    )
  })
})

describe('HookInstaller (filesystem)', () => {
  const setup = () => {
    const root = mkdtempSync(join(tmpdir(), 'shojo-hooks-'))
    const settingsPath = join(root, '.claude', 'settings.json')
    const homeDir = join(root, '.claude-shojo')
    const hookSourcePath = join(__dirname, '..', 'hook', 'claude-shojo-hook.cjs')
    const inst = new HookInstaller({ settingsPath, homeDir, hookSourcePath, runtime: { kind: 'node', nodePath: 'node' } })
    return { root, settingsPath, homeDir, inst }
  }

  it('installs into a missing settings file and uninstalls cleanly', () => {
    const { settingsPath, inst, homeDir } = setup()
    expect(inst.status().installed).toBe(false)
    inst.install()
    expect(inst.status().installed).toBe(true)
    expect(readdirSync(homeDir)).toContain('claude-shojo-hook.cjs')
    inst.uninstall()
    expect(JSON.parse(readFileSync(settingsPath, 'utf8'))).toEqual({})
  })

  it('backs up an existing settings file', () => {
    const { settingsPath, inst, root } = setup()
    mkdirSync(join(root, '.claude'))
    writeFileSync(settingsPath, JSON.stringify({ theme: 'dark' }))
    const { backupPath } = inst.install()
    expect(backupPath).toBeDefined()
    expect(JSON.parse(readFileSync(backupPath!, 'utf8'))).toEqual({ theme: 'dark' })
    expect(JSON.parse(readFileSync(settingsPath, 'utf8')).theme).toBe('dark')
  })

  it('refuses to touch an unparseable settings file', () => {
    const { settingsPath, inst, root } = setup()
    mkdirSync(join(root, '.claude'))
    writeFileSync(settingsPath, '{ "theme": "dark", // comment\n }')
    expect(() => inst.install()).toThrow(/not valid JSON/)
    expect(readFileSync(settingsPath, 'utf8')).toContain('// comment')
  })
})

describe('findOnPath', () => {
  it('finds executables honouring PATHEXT on Windows', () => {
    const dir = mkdtempSync(join(tmpdir(), 'shojo-path-'))
    writeFileSync(join(dir, 'node.EXE'), '')
    // case-insensitive filesystems (Windows, macOS) report either spelling of the extension
    expect(findOnPath('node', { PATH: dir, PATHEXT: '.EXE;.CMD' }, 'win32')?.toLowerCase()).toBe(join(dir, 'node.EXE').toLowerCase())
    writeFileSync(join(dir, 'tool'), '')
    chmodSync(join(dir, 'tool'), 0o755)
    expect(findOnPath('tool', { PATH: dir }, 'linux')).toBe(join(dir, 'tool'))
    expect(findOnPath('missing', { PATH: dir }, 'linux')).toBeNull()
  })
})

describe('hooks survive app moves and updates', () => {
  const translocated = '/private/var/folders/ab/xyz/T/AppTranslocation/1234-ABCD/d/Claude Shojo.app/Contents/MacOS/Claude Shojo'

  it('never points the hooks at a translocated copy', () => {
    expect(isTranslocated(translocated)).toBe(true)
    expect(isTranslocated('/Applications/Claude Shojo.app/Contents/MacOS/Claude Shojo')).toBe(false)
    const inApps = (p: string) => p === '/Applications/Claude Shojo.app/Contents/MacOS/Claude Shojo'
    expect(stableExecPath(translocated, inApps)).toBe('/Applications/Claude Shojo.app/Contents/MacOS/Claude Shojo')
    const inHome = (p: string) => p === '/Users/me/Applications/Claude Shojo.app/Contents/MacOS/Claude Shojo'
    expect(stableExecPath(translocated, inHome, '/Users/me')).toBe('/Users/me/Applications/Claude Shojo.app/Contents/MacOS/Claude Shojo')
    expect(stableExecPath(translocated, () => false)).toBeNull()
    expect(stableExecPath('/Applications/Claude Shojo.app/Contents/MacOS/Claude Shojo', () => false)).toBe('/Applications/Claude Shojo.app/Contents/MacOS/Claude Shojo')
  })

  it('finds Node.js outside the bare PATH apps get from Finder, then asks the login shell', () => {
    const root = mkdtempSync(join(tmpdir(), 'shojo-node-'))
    const node = join(root, 'node')
    writeFileSync(node, '')
    chmodSync(node, 0o755)
    expect(findNode({ PATH: root }, 'darwin', () => null)).toBe(node)
    expect(findNode({ PATH: '/nonexistent' }, 'darwin', () => '/Users/me/.nvm/versions/node/v22/bin/node')).toMatch(/node$/)
    expect(findNode({ PATH: '/nonexistent' }, 'win32', () => '/x/node')).toBeNull()
  })

  it('repairs installed hooks whose command or script is out of date, and leaves others alone', () => {
    const root = mkdtempSync(join(tmpdir(), 'shojo-repair-'))
    const settingsPath = join(root, '.claude', 'settings.json')
    const homeDir = join(root, '.claude-shojo')
    const hookSourcePath = join(__dirname, '..', 'hook', 'claude-shojo-hook.cjs')
    const make = (runtime: ConstructorParameters<typeof HookInstaller>[0]['runtime']) => new HookInstaller({ settingsPath, homeDir, hookSourcePath, runtime })
    // Not installed: nothing to repair, nothing written.
    expect(make({ kind: 'node', nodePath: 'node' }).repair()).toBe(false)
    // Installed from a translocated copy (dead after a restart)…
    make({ kind: 'electron', execPath: translocated }).install()
    const settings = () => JSON.parse(readFileSync(settingsPath, 'utf8'))
    expect(shojoHookCommands(settings())[0]).toContain('AppTranslocation')
    // …the next launch rewrites every hook to the working command.
    const now = make({ kind: 'node', nodePath: '/opt/homebrew/bin/node' })
    expect(now.repair()).toBe(true)
    expect(shojoHookCommands(settings())).toEqual([now.command])
    expect(listShojoHookEvents(settings())).toHaveLength(CLAUDE_CODE_HOOK_EVENTS.length)
    // Up to date: no rewrite (and no new backup file).
    const files = readdirSync(join(root, '.claude')).length
    expect(now.repair()).toBe(false)
    expect(readdirSync(join(root, '.claude')).length).toBe(files)
    // A stale copy of the hook script is refreshed too.
    writeFileSync(now.installedScriptPath, '// old')
    expect(now.repair()).toBe(true)
    expect(readFileSync(now.installedScriptPath, 'utf8')).toBe(readFileSync(hookSourcePath, 'utf8'))
  })
})

describe('Codex hooks (~/.codex/hooks.json)', () => {
  it('installs Codex\'s own events with a command that tells the relay it is Codex', () => {
    const root = mkdtempSync(join(tmpdir(), 'shojo-codex-'))
    const settingsPath = join(root, '.codex', 'hooks.json')
    mkdirSync(join(root, '.codex'))
    writeFileSync(settingsPath, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] } }))
    const inst = new HookInstaller({
      settingsPath,
      homeDir: join(root, '.claude-shojo'),
      hookSourcePath: join(__dirname, '..', 'hook', 'claude-shojo-hook.cjs'),
      runtime: { kind: 'node', nodePath: '/opt/homebrew/bin/node' },
      agent: 'codex',
      events: CODEX_HOOK_EVENTS
    })
    expect(inst.command).toMatch(/claude-shojo-hook\.cjs" codex$/)
    inst.install()
    const json = JSON.parse(readFileSync(settingsPath, 'utf8'))
    expect(Object.keys(json.hooks).sort()).toEqual([...CODEX_HOOK_EVENTS].sort())
    // The user's own hook is kept, ours is added next to it.
    expect(json.hooks.Stop).toHaveLength(2)
    expect(json.hooks.PreToolUse[0]).toEqual({ matcher: '*', hooks: [{ type: 'command', command: inst.command, async: true, timeout: 5 }] })
    // Up to date: no rewrite (Codex would ask to approve a changed hook again).
    expect(inst.repair()).toBe(false)
    inst.uninstall()
    expect(JSON.parse(readFileSync(settingsPath, 'utf8'))).toEqual({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] } })
  })
})

