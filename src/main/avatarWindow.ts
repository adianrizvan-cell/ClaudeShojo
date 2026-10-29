import { BrowserWindow, screen, type Rectangle } from 'electron'
import { join } from 'node:path'
import type { CursorUpdate, EventMap } from '@shared/ipc'
import type { Settings } from '@shared/settings'
import { snapToCorner } from '@shared/snap'

export const BASE_WIDTH = 340
export const BASE_HEIGHT = 520

/** Opacity is applied natively on Windows and macOS; elsewhere the renderer applies it with CSS. */
export const NATIVE_OPACITY = process.platform === 'win32' || process.platform === 'darwin'

export function avatarSize(scale: number): { width: number; height: number } {
  return { width: Math.round(BASE_WIDTH * scale), height: Math.round(BASE_HEIGHT * scale) }
}

/** Keep at least `margin` px of the window visible on the display it overlaps most. */
export function clampToWorkArea(b: Rectangle, work: Rectangle, margin = 60): Rectangle {
  const x = Math.min(Math.max(b.x, work.x - b.width + margin), work.x + work.width - margin)
  const y = Math.min(Math.max(b.y, work.y), work.y + work.height - margin)
  return { ...b, x: Math.round(x), y: Math.round(y) }
}

/** macOS: float above full-screen apps too (needs the screen-saver level plus all Spaces). */
const TOP_LEVEL = process.platform === 'darwin' ? 'screen-saver' : 'floating'

export interface AvatarWindowDeps {
  preloadPath: string
  loadPage: (win: BrowserWindow, page: 'avatar' | 'panel', query?: Record<string, string>) => Promise<void>
  getSettings: () => Settings
  savePosition: (pos: { x: number; y: number }) => void
}

/**
 * The floating avatar: transparent, frameless, optionally always-on-top.
 *
 * Interaction modes:
 *  - smart:        the window ignores the mouse except where the avatar is drawn.
 *                  The main process polls the cursor; the renderer hit-tests the
 *                  avatar's pixels and reports back via `setHit`.
 *  - clickThrough: the whole window ignores the mouse (toggle with the shortcut/tray).
 *  - solid:        the whole window captures the mouse (fallback).
 */
export class AvatarWindow {
  win: BrowserWindow | null = null
  private cursorTimer: NodeJS.Timeout | null = null
  private dragTimer: NodeJS.Timeout | null = null
  private dragOffset = { x: 0, y: 0 }
  private snapTimer: NodeJS.Timeout | null = null
  private hit = false
  private ignoring: boolean | null = null
  private lastCursor = ''

  constructor(private readonly deps: AvatarWindowDeps) {}

  async create(): Promise<void> {
    const s = this.deps.getSettings().avatar
    const { width, height } = avatarSize(s.scale)
    const pos = this.initialPosition(width, height)
    const win = new BrowserWindow({
      width,
      height,
      x: pos.x,
      y: pos.y,
      transparent: true,
      frame: false,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      show: false,
      alwaysOnTop: s.alwaysOnTop,
      backgroundColor: '#00000000',
      title: 'Claude Shojo',
      webPreferences: {
        preload: this.deps.preloadPath,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false
      }
    })
    this.win = win
    win.setAlwaysOnTop(s.alwaysOnTop, TOP_LEVEL)
    // Stay on every desktop/Space, including over full-screen apps. skipTransformProcessType
    // keeps the app's normal Dock/menu behaviour on macOS.
    win.setVisibleOnAllWorkspaces?.(s.alwaysOnTop, { visibleOnFullScreen: true, skipTransformProcessType: true })
    win.on('closed', () => {
      this.stopTimers()
      this.win = null
    })
    win.on('moved', () => this.persistPosition())
    win.once('ready-to-show', () => {
      if (this.deps.getSettings().avatar.visible) win.showInactive()
    })
    await this.deps.loadPage(win, 'avatar')
    this.applySettings(this.deps.getSettings())
    this.startCursorPolling()
  }

  send<C extends keyof EventMap>(channel: C, payload: EventMap[C]): void {
    if (this.win && !this.win.isDestroyed()) this.win.webContents.send(channel, payload)
  }

  private initialPosition(width: number, height: number): { x: number; y: number } {
    const saved = this.deps.getSettings().avatar.position
    if (saved) {
      const display = screen.getDisplayMatching({ x: saved.x, y: saved.y, width, height })
      return clampToWorkArea({ x: saved.x, y: saved.y, width, height }, display.workArea)
    }
    const work = screen.getPrimaryDisplay().workArea
    return { x: work.x + work.width - width - 24, y: work.y + work.height - height }
  }

  private persistPosition(): void {
    if (!this.win || this.dragTimer) return
    const [x, y] = this.win.getPosition()
    this.deps.savePosition({ x, y })
  }

  /** Apply settings that affect the native window. Safe to call repeatedly. */
  applySettings(settings: Settings): void {
    const win = this.win
    if (!win || win.isDestroyed()) return
    const s = settings.avatar
    // Resize around the bottom-centre so the avatar "stands" where it was.
    const { width, height } = avatarSize(s.scale)
    const b = win.getBounds()
    if (b.width !== width || b.height !== height) {
      const nb = { x: Math.round(b.x + (b.width - width) / 2), y: b.y + b.height - height, width, height }
      win.setBounds(clampToWorkArea(nb, screen.getDisplayMatching(nb).workArea))
    }
    if (win.isAlwaysOnTop() !== s.alwaysOnTop) {
      win.setAlwaysOnTop(s.alwaysOnTop, TOP_LEVEL)
      win.setVisibleOnAllWorkspaces?.(s.alwaysOnTop, { visibleOnFullScreen: true, skipTransformProcessType: true })
    }
    if (NATIVE_OPACITY) win.setOpacity(s.opacity)
    this.updateMouseIgnore(s.interaction)
    if (s.visible && !win.isVisible()) win.showInactive()
    if (!s.visible && win.isVisible()) win.hide()
  }

  setHit(hit: boolean): void {
    this.hit = hit
    this.updateMouseIgnore(this.deps.getSettings().avatar.interaction)
  }

  private updateMouseIgnore(mode: Settings['avatar']['interaction']): void {
    const win = this.win
    if (!win || win.isDestroyed()) return
    const ignore = mode === 'clickThrough' ? true : mode === 'solid' ? false : !(this.hit || this.dragTimer)
    if (ignore === this.ignoring) return
    this.ignoring = ignore
    // forward: keep receiving mouse-move events on Windows/macOS while ignoring clicks.
    win.setIgnoreMouseEvents(ignore, { forward: true })
  }

  private startCursorPolling(): void {
    if (this.cursorTimer) return
    this.cursorTimer = setInterval(() => this.pollCursor(), 33)
  }

  private pollCursor(): void {
    const win = this.win
    if (!win || win.isDestroyed() || !win.isVisible()) return
    const p = screen.getCursorScreenPoint()
    const b = win.getBounds()
    const display = screen.getDisplayNearestPoint(p).bounds
    const update: CursorUpdate = {
      x: p.x - b.x,
      y: p.y - b.y,
      inside: p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height,
      screenNX: ((p.x - (b.x + b.width / 2)) / (display.width / 2)),
      screenNY: -((p.y - (b.y + b.height * 0.3)) / (display.height / 2))
    }
    const key = `${update.x},${update.y}`
    if (key === this.lastCursor) return
    this.lastCursor = key
    this.send('cursor:update', update)
    // Leaving the window always clears the hit flag (renderer may not get a final event).
    if (!update.inside && this.hit && !this.dragTimer) this.setHit(false)
  }

  dragStart(offsetX: number, offsetY: number): void {
    if (!this.win) return
    this.dragOffset = { x: offsetX, y: offsetY }
    if (this.dragTimer) clearInterval(this.dragTimer)
    this.dragTimer = setInterval(() => {
      const win = this.win
      if (!win || win.isDestroyed()) return this.dragEnd()
      const p = screen.getCursorScreenPoint()
      const [w, h] = win.getSize()
      win.setBounds({ x: Math.round(p.x - this.dragOffset.x), y: Math.round(p.y - this.dragOffset.y), width: w, height: h })
    }, 16)
    this.updateMouseIgnore(this.deps.getSettings().avatar.interaction)
  }

  dragEnd(): void {
    if (this.dragTimer) clearInterval(this.dragTimer)
    this.dragTimer = null
    const win = this.win
    if (win && !win.isDestroyed()) {
      const b = win.getBounds()
      const work = screen.getDisplayMatching(b).workArea
      const corner = this.deps.getSettings().avatar.snapToCorners ? snapToCorner(b, work) : null
      if (corner) this.glideTo(corner)
      else {
        const clamped = clampToWorkArea(b, work)
        if (clamped.x !== b.x || clamped.y !== b.y) win.setBounds(clamped)
        this.persistPosition()
      }
    }
    this.updateMouseIgnore(this.deps.getSettings().avatar.interaction)
  }

  /** Slide into place over ~180 ms (ease-out), then save the position. */
  private glideTo(target: Rectangle): void {
    const win = this.win
    if (!win) return
    if (this.snapTimer) clearInterval(this.snapTimer)
    const from = win.getBounds()
    const started = Date.now()
    this.snapTimer = setInterval(() => {
      if (!this.win || this.win.isDestroyed() || this.dragTimer) {
        if (this.snapTimer) clearInterval(this.snapTimer)
        this.snapTimer = null
        return
      }
      const p = Math.min(1, (Date.now() - started) / 180)
      const e = 1 - (1 - p) ** 3
      this.win.setBounds({ ...target, x: Math.round(from.x + (target.x - from.x) * e), y: Math.round(from.y + (target.y - from.y) * e) })
      if (p >= 1) {
        if (this.snapTimer) clearInterval(this.snapTimer)
        this.snapTimer = null
        this.persistPosition()
      }
    }, 16)
  }

  /** Take keyboard focus (for typing a message into her bubble). */
  focus(): void {
    const win = this.win
    if (!win || win.isDestroyed()) return
    if (!win.isVisible()) win.showInactive()
    win.focus()
  }

  resetPosition(): void {
    if (!this.win) return
    const work = screen.getPrimaryDisplay().workArea
    const [w, h] = this.win.getSize()
    this.win.setBounds({ x: work.x + work.width - w - 24, y: work.y + work.height - h, width: w, height: h })
    this.persistPosition()
  }

  private stopTimers(): void {
    if (this.cursorTimer) clearInterval(this.cursorTimer)
    if (this.dragTimer) clearInterval(this.dragTimer)
    if (this.snapTimer) clearInterval(this.snapTimer)
    this.cursorTimer = null
    this.dragTimer = null
    this.snapTimer = null
  }

  destroy(): void {
    this.stopTimers()
    this.win?.destroy()
    this.win = null
  }
}

export function preloadPath(): string {
  return join(__dirname, '../preload/index.cjs')
}
