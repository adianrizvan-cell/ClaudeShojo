import { useCallback, useEffect, useState } from 'react'
import type { DeepPartial, Settings } from '@shared/settings'
import type { AvatarSnapshot } from '@shared/stateMachine'

const api = window.shojo

export function useSettings(): [Settings | null, (patch: DeepPartial<Settings>) => Promise<Settings>] {
  const [settings, setSettings] = useState<Settings | null>(null)
  useEffect(() => {
    void api.invoke('settings:get').then(setSettings)
    return api.on('settings:changed', setSettings)
  }, [])
  const update = useCallback(async (patch: DeepPartial<Settings>) => {
    const next = await api.invoke('settings:update', patch)
    setSettings(next)
    return next
  }, [])
  return [settings, update]
}

export function useSnapshot(): AvatarSnapshot | null {
  const [snap, setSnap] = useState<AvatarSnapshot | null>(null)
  useEffect(() => {
    void api.invoke('state:get').then(setSnap)
    return api.on('state:changed', setSnap)
  }, [])
  return snap
}

/** Re-render periodically (for "x seconds ago" labels). */
export function useTick(ms: number): number {
  const [n, setN] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setN((v) => v + 1), ms)
    return () => clearInterval(t)
  }, [ms])
  return n
}
