/// <reference lib="dom" />
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { EVENT_CHANNELS, INVOKE_CHANNELS, type EventChannel, type InvokeChannel, type ShojoApi } from '@shared/ipc'

/**
 * Minimal, allowlisted bridge. Renderers get no Node.js or Electron access beyond
 * these typed channels (contextIsolation + sandbox are on for every window).
 */
const invokeAllowed = new Set<string>(INVOKE_CHANNELS)
const eventAllowed = new Set<string>(EVENT_CHANNELS)

const api: ShojoApi = {
  role: location.pathname.endsWith('avatar.html') ? 'avatar' : 'panel',
  invoke: ((channel: InvokeChannel, ...args: unknown[]) => {
    if (!invokeAllowed.has(channel)) return Promise.reject(new Error(`Blocked channel ${channel}`))
    return ipcRenderer.invoke(channel, ...args)
  }) as ShojoApi['invoke'],
  on: ((channel: EventChannel, listener: (payload: unknown) => void) => {
    if (!eventAllowed.has(channel)) throw new Error(`Blocked channel ${channel}`)
    const wrapped = (_e: IpcRendererEvent, payload: unknown): void => listener(payload)
    ipcRenderer.on(channel, wrapped)
    return () => ipcRenderer.removeListener(channel, wrapped)
  }) as ShojoApi['on']
}

contextBridge.exposeInMainWorld('shojo', api)
