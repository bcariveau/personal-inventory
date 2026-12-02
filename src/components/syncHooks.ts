import { useEffect, useState } from 'react'
import { api, engine } from '../lib/sync'
import type { SyncStatus } from '../lib/sync/engine'

export function useSyncStatus(): SyncStatus {
  const [s, setS] = useState<SyncStatus>(engine?.status ?? { state: 'off', pending: 0 })
  useEffect(() => engine?.subscribe(setS), [])
  return s
}

/** undefined while loading, null when signed out. */
export function useUser() {
  const [user, setUser] = useState<{ id: string; email: string } | null | undefined>(api ? undefined : null)
  useEffect(() => {
    if (!api) return
    const load = () => api!.currentUser().then(setUser)
    load()
    return api.onAuthChange(load)
  }, [])
  return user
}

export function timeAgo(t?: number) {
  if (!t) return 'never'
  const s = Math.round((Date.now() - t) / 1000)
  if (s < 10) return 'just now'
  if (s < 60) return `${s} seconds ago`
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return new Date(t).toLocaleString()
}
