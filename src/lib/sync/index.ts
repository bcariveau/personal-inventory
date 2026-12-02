import { SyncEngine } from './engine'
import { SupabaseVaultApi } from './supabase'
import type { VaultApi } from './types'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

/** Null when the app was built without Supabase settings: sharing is then unavailable. */
export const api: VaultApi | null = url && anonKey ? new SupabaseVaultApi(url, anonKey) : null
export const engine: SyncEngine | null = api ? new SyncEngine(api) : null

export async function startSync() {
  if (engine && (await engine.load())) engine.start()
}
