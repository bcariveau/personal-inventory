import { decryptFile, decryptRecord, encryptFile, encryptRecord } from '../crypto'
import { db as defaultDb, localChanges, photoVersion, setChangeTracking, trackEverything, type Category, type HomeVaultDB, type Item, type OutboxEntry } from '../db'
import type { PushRow, RemoteRecord, SyncTransport } from './types'

export interface VaultLink {
  vaultId: string
  userId: string
  email: string
  role: 'owner' | 'member'
}

export type SyncState = 'off' | 'idle' | 'syncing' | 'offline' | 'error'

export interface SyncStatus {
  state: SyncState
  pending: number
  lastSync?: number
  error?: string
  link?: VaultLink
}

interface PhotoMeta {
  itemId: string
  createdAt: number
  type: string
  updatedAt?: number
  unitId?: string
  attr?: boolean
  fileVersion?: number
  tags?: string[]
}

function describeError(e: unknown): string {
  if (e instanceof DOMException && e.name === 'OperationError') {
    return 'Some data from the vault couldn’t be decrypted. It may be damaged, or was encrypted with a different key.'
  }
  if (e instanceof TypeError && /fetch|network/i.test(e.message)) return 'Couldn’t reach the sync server. Check your connection.'
  const msg = e instanceof Error ? e.message || e.name : String(e)
  return msg || 'Unknown sync error'
}

const PUSH_BATCH = 50
const PULL_BATCH = 500
const META = { link: 'sync.link', key: 'sync.key', seq: 'sync.seq', last: 'sync.lastSync' }

/**
 * Keeps this device's IndexedDB in step with an encrypted shared vault.
 *
 * Push: drains the outbox, encrypting each record (and photo file) with the vault key.
 * Pull: fetches rows with seq greater than the last one seen and applies them with
 * last-writer-wins on updatedAt. A pending local change newer than the incoming row wins.
 */
export class SyncEngine {
  private key?: CryptoKey
  private link?: VaultLink
  private running?: Promise<void>
  private again = false
  private timer?: number
  private listeners = new Set<(s: SyncStatus) => void>()
  status: SyncStatus = { state: 'off', pending: 0 }

  private transport: SyncTransport
  private database: HomeVaultDB

  constructor(transport: SyncTransport, database: HomeVaultDB = defaultDb) {
    this.transport = transport
    this.database = database
  }

  subscribe(fn: (s: SyncStatus) => void): () => void {
    this.listeners.add(fn)
    fn(this.status)
    return () => this.listeners.delete(fn)
  }

  private set(patch: Partial<SyncStatus>) {
    this.status = { ...this.status, ...patch }
    this.listeners.forEach((fn) => fn(this.status))
  }

  get linked() {
    return this.link
  }

  /** Restores a previously connected vault on app start. */
  async load(): Promise<boolean> {
    const [link, key, last] = await Promise.all([
      this.meta<VaultLink>(META.link),
      this.meta<CryptoKey>(META.key),
      this.meta<number>(META.last),
    ])
    if (!link || !key) return false
    this.link = link
    this.key = key
    setChangeTracking(true)
    this.set({ state: 'idle', link, lastSync: last, pending: await this.database.outbox.count() })
    return true
  }

  /** Connects this device to a vault. `keepLocal` uploads existing local data; otherwise it is erased first. */
  async connect(link: VaultLink, key: CryptoKey, keepLocal: boolean) {
    const d = this.database
    await d.transaction('rw', [d.meta, d.outbox, d.items, d.categories, d.photos], async () => {
      await d.outbox.clear()
      if (!keepLocal) await Promise.all([d.items.clear(), d.categories.clear(), d.photos.clear()])
      await d.meta.bulkPut([
        { key: META.link, value: link },
        { key: META.key, value: key },
        { key: META.seq, value: 0 },
      ])
    })
    this.link = link
    this.key = key
    setChangeTracking(true)
    if (keepLocal) await trackEverything(d)
    this.set({ state: 'idle', link, error: undefined, pending: await d.outbox.count() })
  }

  /** Disconnects this device. Local data stays unless `erase` is set. */
  async disconnect(erase: boolean) {
    this.stop()
    const d = this.database
    await d.transaction('rw', [d.meta, d.outbox, d.items, d.categories, d.photos], async () => {
      await d.meta.bulkDelete(Object.values(META))
      await d.outbox.clear()
      if (erase) await Promise.all([d.items.clear(), d.categories.clear(), d.photos.clear()])
    })
    this.link = undefined
    this.key = undefined
    setChangeTracking(false)
    this.set({ state: 'off', link: undefined, pending: 0, lastSync: undefined, error: undefined })
  }

  /** The vault key, for invites and recovery-key display. */
  get vaultKey() {
    return this.key
  }

  /** Starts background sync: now, on reconnect, on return to the app, after local edits, and every minute. */
  start() {
    if (typeof window === 'undefined' || this.timer !== undefined) return
    const kick = () => void this.sync()
    let debounce: number | undefined
    const onLocal = () => {
      this.database.outbox.count().then((pending) => this.set({ pending }))
      clearTimeout(debounce)
      debounce = window.setTimeout(kick, 1500)
    }
    const onVisible = () => document.visibilityState === 'visible' && kick()
    window.addEventListener('online', kick)
    document.addEventListener('visibilitychange', onVisible)
    localChanges.addEventListener('change', onLocal)
    this.timer = window.setInterval(() => document.visibilityState === 'visible' && kick(), 60_000)
    this.stopFns = [
      () => window.removeEventListener('online', kick),
      () => document.removeEventListener('visibilitychange', onVisible),
      () => localChanges.removeEventListener('change', onLocal),
      () => clearTimeout(debounce),
    ]
    kick()
  }
  private stopFns: (() => void)[] = []

  stop() {
    clearInterval(this.timer)
    this.timer = undefined
    this.stopFns.forEach((f) => f())
    this.stopFns = []
  }

  /** Runs one push+pull cycle. Concurrent calls coalesce. */
  sync(): Promise<void> {
    if (!this.link || !this.key) return Promise.resolve()
    if (this.running) {
      this.again = true
      return this.running
    }
    this.running = (async () => {
      do {
        this.again = false
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          this.set({ state: 'offline' })
          break
        }
        this.set({ state: 'syncing' })
        try {
          await this.push()
          await this.pull()
          const now = Date.now()
          await this.database.meta.put({ key: META.last, value: now })
          this.set({ state: 'idle', lastSync: now, error: undefined, pending: await this.database.outbox.count() })
        } catch (e) {
          this.set({ state: 'error', error: describeError(e), pending: await this.database.outbox.count() })
          break
        }
      } while (this.again && this.link)
    })().finally(() => (this.running = undefined))
    return this.running
  }

  // ---------- push ----------

  private async push() {
    const { vaultId } = this.link!
    const key = this.key!
    const d = this.database
    for (;;) {
      const batch = await d.outbox.orderBy('updatedAt').limit(PUSH_BATCH).toArray()
      if (batch.length === 0) return
      const rows: PushRow[] = []
      for (const e of batch) rows.push(await this.toRow(e, vaultId, key))
      await this.transport.push(vaultId, rows)
      // Remove only entries that weren't changed again while we were uploading.
      await d.transaction('rw', d.outbox, async () => {
        for (const e of batch) {
          const cur = await d.outbox.get(e.key)
          if (cur && cur.updatedAt === e.updatedAt && cur.deleted === e.deleted) await d.outbox.delete(e.key)
        }
      })
      this.set({ pending: await d.outbox.count() })
    }
  }

  private async toRow(e: OutboxEntry, vaultId: string, key: CryptoKey): Promise<PushRow> {
    const d = this.database
    const tomb = (): PushRow => ({ id: e.id, kind: e.kind, deleted: true, updated_at: e.updatedAt })
    if (e.deleted) {
      if (e.kind === 'photo') await this.transport.deleteFile(vaultId, e.id).catch(() => {})
      return tomb()
    }
    if (e.kind === 'photo') {
      const p = await d.photos.get(e.id)
      if (!p) return { ...tomb(), updated_at: Date.now() }
      await this.transport.uploadFile(vaultId, p.id, await encryptFile(key, vaultId, p.id, p.blob))
      const meta: PhotoMeta = {
        itemId: p.itemId,
        createdAt: p.createdAt,
        type: p.blob.type || 'image/jpeg',
        ...(p.updatedAt !== undefined && { updatedAt: p.updatedAt }),
        ...(p.unitId && { unitId: p.unitId }),
        ...(p.attr && { attr: true }),
        ...(p.fileVersion && { fileVersion: p.fileVersion }),
        ...(p.tags?.length && { tags: p.tags }),
      }
      return { id: p.id, kind: 'photo', data: await encryptRecord(key, vaultId, 'photo', p.id, meta), updated_at: photoVersion(p) }
    }
    const rec = e.kind === 'item' ? await d.items.get(e.id) : await d.categories.get(e.id)
    if (!rec) return { ...tomb(), updated_at: Math.max(e.updatedAt, Date.now()) }
    return { id: rec.id, kind: e.kind, data: await encryptRecord(key, vaultId, e.kind, rec.id, rec), updated_at: rec.updatedAt }
  }

  // ---------- pull ----------

  private async pull() {
    const { vaultId } = this.link!
    const d = this.database
    let seq = (await this.meta<number>(META.seq)) ?? 0
    for (;;) {
      const rows = await this.transport.pull(vaultId, seq, PULL_BATCH)
      for (const row of rows) {
        await this.apply(row, vaultId)
        seq = Math.max(seq, row.seq)
        await d.meta.put({ key: META.seq, value: seq })
      }
      if (rows.length < PULL_BATCH) return
    }
  }

  private async apply(row: RemoteRecord, vaultId: string) {
    const d = this.database
    const key = this.key!
    const outboxKey = `${row.kind}:${row.id}`
    // Photo files are fetched before opening the transaction (network calls can't run inside one).
    // A photo already on this device only needs its details (unit, role) updated, not its file.
    let photo: { meta: PhotoMeta; blob?: Blob } | undefined
    if (row.kind === 'photo' && !row.deleted) {
      const meta = await decryptRecord<PhotoMeta>(key, vaultId, 'photo', row.id, row.data!)
      photo = { meta }
      const local = await d.photos.get(row.id)
      // Download when the photo is new here, or its picture was edited (cropped/rotated) elsewhere.
      if (!local || ((meta.fileVersion ?? 0) !== (local.fileVersion ?? 0) && row.updated_at > photoVersion(local))) {
        const sealed = await this.transport.downloadFile(vaultId, row.id)
        photo.blob = await decryptFile(key, vaultId, row.id, sealed, meta.type)
      }
    }
    const value =
      !row.deleted && row.kind !== 'photo' ? await decryptRecord<Item | Category>(key, vaultId, row.kind, row.id, row.data!) : undefined

    await d.transaction('rw', [d.items, d.categories, d.photos, d.outbox], async () => {
      const pending = await d.outbox.get(outboxKey)
      if (pending && pending.updatedAt >= row.updated_at) return // our unsent change is newer
      if (row.kind === 'photo') {
        if (row.deleted) await d.photos.delete(row.id)
        else if (photo) {
          const local = await d.photos.get(row.id)
          if (local && photoVersion(local) >= row.updated_at && !pending) return
          const blob = photo.blob ?? local?.blob
          if (blob) {
            const { itemId, createdAt, updatedAt, unitId, attr, fileVersion, tags } = photo.meta
            await d.photos.put({ id: row.id, itemId, createdAt, blob, updatedAt, unitId, attr, fileVersion, tags })
          }
        }
      } else {
        const table = row.kind === 'item' ? d.items : d.categories
        const local = await table.get(row.id)
        if (local && local.updatedAt >= row.updated_at && !pending) return
        if (row.deleted) await table.delete(row.id)
        else await (table as typeof d.items).put(value as Item)
      }
      if (pending) await d.outbox.delete(outboxKey)
    })
  }

  private async meta<T>(key: string): Promise<T | undefined> {
    return (await this.database.meta.get(key))?.value as T | undefined
  }
}
