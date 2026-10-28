import { Menu, Tray, nativeImage, type MenuItemConstructorOptions } from 'electron'
import type { Settings } from '@shared/settings'

export interface MenuActions {
  getSettings: () => Settings
  toggleAvatar: () => void
  setInteraction: (mode: Settings['avatar']['interaction']) => void
  setAlwaysOnTop: (on: boolean) => void
  setScale: (scale: number) => void
  openPanel: (tab?: string) => void
  resetPosition: () => void
  quit: () => void
}

const SIZES: Array<[string, number]> = [
  ['Small', 0.7],
  ['Medium', 1],
  ['Large', 1.4],
  ['Extra large', 1.9]
]

export function buildAvatarMenu(a: MenuActions): MenuItemConstructorOptions[] {
  const s = a.getSettings().avatar
  return [
    { label: s.visible ? 'Hide avatar' : 'Show avatar', click: a.toggleAvatar },
    { label: 'Settings…', click: () => a.openPanel('appearance') },
    { label: 'Chat with Claude…', click: () => a.openPanel('chat') },
    { type: 'separator' },
    {
      label: 'Mouse interaction',
      submenu: [
        { label: 'Smart (click the avatar, not around it)', type: 'radio', checked: s.interaction === 'smart', click: () => a.setInteraction('smart') },
        { label: 'Click-through (locked)', type: 'radio', checked: s.interaction === 'clickThrough', click: () => a.setInteraction('clickThrough') },
        { label: 'Solid window', type: 'radio', checked: s.interaction === 'solid', click: () => a.setInteraction('solid') }
      ]
    },
    { label: 'Always on top', type: 'checkbox', checked: s.alwaysOnTop, click: (i) => a.setAlwaysOnTop(i.checked) },
    {
      label: 'Size',
      submenu: SIZES.map(([label, scale]) => ({
        label,
        type: 'radio' as const,
        checked: Math.abs(s.scale - scale) < 0.01,
        click: () => a.setScale(scale)
      }))
    },
    { label: 'Reset position', click: a.resetPosition },
    { type: 'separator' },
    { label: 'Quit Claude Shojo', click: a.quit }
  ]
}

export function createTray(iconPath: string, a: MenuActions): Tray {
  const image = nativeImage.createFromPath(iconPath).resize({ width: 18, height: 18 })
  const tray = new Tray(image)
  tray.setToolTip('Claude Shojo')
  const refresh = (): void => tray.setContextMenu(Menu.buildFromTemplate(buildAvatarMenu(a)))
  refresh()
  tray.on('click', () => a.toggleAvatar())
  ;(tray as Tray & { refreshMenu?: () => void }).refreshMenu = refresh
  return tray
}

export function refreshTray(tray: Tray | null): void {
  ;(tray as (Tray & { refreshMenu?: () => void }) | null)?.refreshMenu?.()
}
