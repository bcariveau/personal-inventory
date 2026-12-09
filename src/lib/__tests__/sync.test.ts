import { beforeEach, describe, expect, it } from 'vitest'
import {
  decryptRecord,
  deriveKek,
  encryptRecord,
  exportRawKey,
  formatRecoveryKey,
  generateVaultKey,
  makeKeyCheck,
  parseRecoveryKey,
  unwrapVaultKey,
  verifyKeyCheck,
  wrapVaultKey,
  WrongKeyError,
} from '../crypto'
import { deleteItem, openDatabase, saveCategory, saveItem, type HomeVaultDB, type Item } from '../db'
import { SyncEngine } from '../sync/engine'
import type { Invite, Member, Membership, PushRow, RemoteRecord, VaultApi } from '../sync/types'
import type { KdfParams } from '../crypto'
import * as vault from '../sync/vault'

const fastKdf: KdfParams = { salt: 'c2FsdHNhbHRzYWx0c2FsdA', iterations: 1000 }

describe('crypto', () => {
  it('wraps the vault key with a passphrase and rejects the wrong one', async () => {
    const vk = await generateVaultKey()
    const wrapped = await wrapVaultKey(vk, await deriveKek('correct horse battery', fastKdf), 'member:v:u')
    const back = await unwrapVaultKey(wrapped, await deriveKek('correct horse battery', fastKdf), 'member:v:u', true)
    expect(await exportRawKey(back)).toEqual(await exportRawKey(vk))
    await expect(unwrapVaultKey(wrapped, await deriveKek('wrong passphrase!', fastKdf), 'member:v:u')).rejects.toBeInstanceOf(WrongKeyError)
    // Bound to its context: can't be replayed as another member's key
    await expect(unwrapVaultKey(wrapped, await deriveKek('correct horse battery', fastKdf), 'member:v:other')).rejects.toThrow()
  })

  it('binds record ciphertext to vault, kind and id', async () => {
    const vk = await generateVaultKey()
    const ct = await encryptRecord(vk, 'v1', 'item', 'a', { name: 'Rolex' })
    expect(ct).not.toContain('Rolex')
    expect(await decryptRecord(vk, 'v1', 'item', 'a', ct)).toEqual({ name: 'Rolex' })
    await expect(decryptRecord(vk, 'v1', 'item', 'b', ct)).rejects.toThrow()
    await expect(decryptRecord(vk, 'v2', 'item', 'a', ct)).rejects.toThrow()
  })

  it('round-trips the recovery key, tolerating case, spacing and O/0 I/1 mix-ups', async () => {
    const vk = await generateVaultKey()
    const raw = await exportRawKey(vk)
    const text = formatRecoveryKey(raw)
    expect(text).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{1,4})+$/)
    expect(parseRecoveryKey(text)).toEqual(raw)
    const sloppy = text.toLowerCase().replace(/-/g, ' ').replace(/0/g, 'o').replace(/1/g, 'l')
    expect(parseRecoveryKey(sloppy)).toEqual(raw)
    expect(() => parseRecoveryKey(text.slice(0, -4))).toThrow(WrongKeyError)
  })

  it('key check verifies the right key only', async () => {
    const vk = await generateVaultKey()
    const check = await makeKeyCheck(vk, 'v')
    expect(await verifyKeyCheck(vk, 'v', check)).toBe(true)
    expect(await verifyKeyCheck(await generateVaultKey(), 'v', check)).toBe(false)
  })
})

/** In-memory server with the same rules as supabase/schema.sql (LWW, seq, invites). */
class FakeServer {
  records = new Map<string, RemoteRecord & { vault: string }>()
  files = new Map<string, Blob>()
  vaults = new Map<string, { keyCheck: string }>()
  members: (Membership & { userId: string; email: string })[] = []
  invites = new Map<string, Invite & { used: boolean }>()
  seq = 0
  pushes: PushRow[][] = []
  downloads = 0

  api(userId: string, email: string): VaultApi {
    const s = this
    const isMember = (v: string) => s.members.some((m) => m.vaultId === v && m.userId === userId)
    const guard = (v: string) => {
      if (!isMember(v)) throw new Error('not a member of this vault')
    }
    return {
      async pull(v, after, limit) {
        guard(v)
        return [...s.records.values()].filter((r) => r.vault === v && r.seq > after).sort((a, b) => a.seq - b.seq).slice(0, limit)
      },
      async push(v, rows) {
        guard(v)
        s.pushes.push(rows)
        for (const r of rows) {
          const k = `${v}:${r.id}`
          const cur = s.records.get(k)
          if (cur && cur.updated_at >= r.updated_at) continue
          s.records.set(k, { vault: v, id: r.id, kind: r.kind, data: r.deleted ? null : r.data!, deleted: !!r.deleted, updated_at: r.updated_at, seq: ++s.seq })
        }
      },
      async uploadFile(v, id, b) {
        guard(v)
        s.files.set(`${v}/${id}`, b)
      },
      async downloadFile(v, id) {
        guard(v)
        s.downloads++
        const f = s.files.get(`${v}/${id}`)
        if (!f) throw new Error('not found')
        return f
      },
      async deleteFile(v, id) {
        guard(v)
        s.files.delete(`${v}/${id}`)
      },
      async currentUser() {
        return { id: userId, email }
      },
      onAuthChange: () => () => {},
      async sendCode() {},
      async verifyCode() {},
      async signOut() {},
      async myVaults() {
        return s.members.filter((m) => m.userId === userId).map((m) => ({ ...m, keyCheck: s.vaults.get(m.vaultId)!.keyCheck }))
      },
      async createVault(id, keyCheck, wrappedKey, kdf) {
        s.vaults.set(id, { keyCheck })
        s.members.push({ vaultId: id, userId, email, role: 'owner', wrappedKey, kdf, keyCheck, joinedAt: '' })
      },
      async createInvite(v, id, wrappedKey) {
        guard(v)
        s.invites.set(id, { vaultId: v, wrappedKey, keyCheck: s.vaults.get(v)!.keyCheck, used: false })
      },
      async getInvite(id) {
        const i = s.invites.get(id)
        return i && !i.used ? i : null
      },
      async acceptInvite(id, wrappedKey, kdf) {
        const i = s.invites.get(id)
        if (!i || i.used) throw new Error('invalid invite')
        i.used = true
        s.members.push({ vaultId: i.vaultId, userId, email, role: 'member', wrappedKey, kdf, keyCheck: i.keyCheck, joinedAt: '' })
        return i.vaultId
      },
      async members(v): Promise<Member[]> {
        return s.members.filter((m) => m.vaultId === v).map((m) => ({ userId: m.userId, email: m.email, role: m.role, joinedAt: '' }))
      },
      async removeMember(v, uid) {
        s.members = s.members.filter((m) => !(m.vaultId === v && m.userId === uid))
      },
      async updateMyKey(v, wrappedKey, kdf) {
        const m = s.members.find((x) => x.vaultId === v && x.userId === userId)!
        m.wrappedKey = wrappedKey
        m.kdf = kdf
      },
    }
  }
}

const item = (p: Partial<Item>): Item => ({
  id: crypto.randomUUID(),
  name: 'Thing',
  quantity: 1,
  attributes: {},
  customAttributes: [],
  createdAt: 1,
  updatedAt: Date.now(),
  ...p,
})

describe('end-to-end encrypted sync', () => {
  let server: FakeServer
  let dbA: HomeVaultDB
  let dbB: HomeVaultDB
  let n = 0

  beforeEach(() => {
    server = new FakeServer()
    dbA = openDatabase(`a${++n}`)
    dbB = openDatabase(`b${n}`)
  })

  /** Alice creates a vault from her existing data; Bob joins via invite link. */
  async function setup() {
    const apiA = server.api('alice', 'alice@example.com')
    const apiB = server.api('bob', 'bob@example.com')
    const a = new SyncEngine(apiA, dbA)
    const b = new SyncEngine(apiB, dbB)
    const tv = item({ name: 'Living room TV', serialNumber: 'SN-SECRET-123', price: 899 })
    await saveCategory({ id: crypto.randomUUID(), name: 'Electronics', attributes: [], createdAt: 1, updatedAt: 1 }, dbA)
    await saveItem(tv, { put: [{ id: crypto.randomUUID(), itemId: tv.id, blob: new Blob([new Uint8Array([9, 8, 7])], { type: 'image/jpeg' }), createdAt: 5 }] }, dbA)
    const recovery = await vault.createVault(apiA, a, 'alice passphrase 1')
    await a.sync()
    const link = await vault.createInviteLink(apiA, a, 'https://example.com/app/#/settings')
    const params = new URLSearchParams(link.split('#/join?')[1])
    await vault.acceptInvite(apiB, b, params.get('i')!, params.get('s')!, 'bob passphrase 22', false)
    await b.sync()
    return { a, b, apiA, apiB, tv, recovery, link }
  }

  it('shares data between members while the server only holds ciphertext', async () => {
    const { tv, link } = await setup()
    expect(link).toMatch(/^https:\/\/example\.com\/app\/#\/join\?i=[0-9a-f-]+&s=[\w-]+$/)
    const got = await dbB.items.get(tv.id)
    expect(got).toMatchObject({ name: 'Living room TV', serialNumber: 'SN-SECRET-123', price: 899 })
    expect(await dbB.categories.count()).toBe(1)
    const photo = (await dbB.photos.toArray())[0]
    expect(new Uint8Array(await photo.blob.arrayBuffer())).toEqual(new Uint8Array([9, 8, 7]))
    expect(photo.blob.type).toBe('image/jpeg')
    // Nothing readable on the server
    const everything = JSON.stringify([...server.records.values()]) + JSON.stringify(server.members) + JSON.stringify([...server.invites.values()])
    for (const secret of ['Living room TV', 'SN-SECRET-123', 'Electronics', 'alice passphrase', 'bob passphrase']) {
      expect(everything).not.toContain(secret)
    }
    const fileBytes = new Uint8Array(await [...server.files.values()][0].arrayBuffer())
    expect(fileBytes.length).toBeGreaterThan(3 + 16) // iv + tag added
  })

  it('syncs edits and deletes both ways', async () => {
    const { a, b, tv } = await setup()
    await saveItem({ ...tv, name: 'Bedroom TV', updatedAt: Date.now() + 10 }, {}, dbB)
    await b.sync()
    await a.sync()
    expect((await dbA.items.get(tv.id))?.name).toBe('Bedroom TV')

    await deleteItem(tv.id, dbA)
    await a.sync()
    await b.sync()
    expect(await dbB.items.get(tv.id)).toBeUndefined()
    expect(await dbB.photos.count()).toBe(0)
    expect(server.files.size).toBe(0)
  })

  it('moving a photo to a unit syncs without re-downloading it', async () => {
    const { a, b, tv } = await setup()
    const [photo] = await dbB.photos.toArray()
    const unit = { id: crypto.randomUUID(), values: {} }
    const split = { ...tv, perUnit: ['photos'], units: [unit, { id: crypto.randomUUID(), values: {} }], quantity: 2, updatedAt: Date.now() + 10 }
    await saveItem(split, { put: [{ ...photo, unitId: unit.id }] }, dbB)
    const moved = await dbB.photos.get(photo.id)
    expect(moved?.updatedAt).toBeGreaterThan(photo.createdAt)
    await b.sync()
    const downloads = server.downloads
    await a.sync()
    expect(server.downloads).toBe(downloads)
    const onA = await dbA.photos.get(photo.id)
    expect(onA?.unitId).toBe(unit.id)
    expect(new Uint8Array(await onA!.blob.arrayBuffer())).toEqual(new Uint8Array([9, 8, 7]))
    // An older version of the details doesn't win.
    await saveItem({ ...split, updatedAt: Date.now() + 20 }, { put: [{ ...onA!, unitId: undefined }] }, dbA)
    await a.sync()
    await b.sync()
    expect((await dbB.photos.get(photo.id))?.unitId).toBeUndefined()
  })

  it('photo tags sync, encrypted', async () => {
    const { a, b, tv } = await setup()
    const [photo] = await dbB.photos.toArray()
    await saveItem({ ...tv, updatedAt: Date.now() + 10 }, { put: [{ ...photo, tags: ['serial label', 'back'] }] }, dbB)
    await b.sync()
    await a.sync()
    expect((await dbA.photos.get(photo.id))?.tags).toEqual(['serial label', 'back'])
    expect(JSON.stringify([...server.records.values()])).not.toContain('serial label')
  })

  it('a cropped or rotated photo replaces the picture on other devices', async () => {
    const { a, b, tv } = await setup()
    const [photo] = await dbA.photos.toArray()
    const edited = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/jpeg' })
    await saveItem({ ...tv, updatedAt: Date.now() + 10 }, { put: [{ ...photo, blob: edited, fileVersion: Date.now() }] }, dbA)
    await a.sync()
    await b.sync()
    const onB = await dbB.photos.get(photo.id)
    expect(new Uint8Array(await onB!.blob.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]))
    // Syncing again doesn't download it a second time.
    const downloads = server.downloads
    await b.sync()
    expect(server.downloads).toBe(downloads)
  })

  it('latest change wins when both edit offline, on both devices', async () => {
    const { a, b, tv } = await setup()
    const t = Date.now()
    await saveItem({ ...tv, name: 'Alice edit', updatedAt: t + 100 }, {}, dbA)
    await saveItem({ ...tv, name: 'Bob edit (later)', updatedAt: t + 200 }, {}, dbB)
    await a.sync() // Alice pushes first
    await b.sync() // Bob's newer edit overrides on server; Alice's older one is ignored locally
    await a.sync()
    expect((await dbA.items.get(tv.id))?.name).toBe('Bob edit (later)')
    expect((await dbB.items.get(tv.id))?.name).toBe('Bob edit (later)')
  })

  it('a pending local change is not overwritten by an older remote one', async () => {
    const { a, b, tv } = await setup()
    const t = Date.now()
    await saveItem({ ...tv, name: 'Old remote', updatedAt: t + 50 }, {}, dbA)
    await a.sync()
    await saveItem({ ...tv, name: 'Newer local', updatedAt: t + 500 }, {}, dbB)
    await b.sync()
    expect((await dbB.items.get(tv.id))?.name).toBe('Newer local')
    await a.sync()
    expect((await dbA.items.get(tv.id))?.name).toBe('Newer local')
  })

  it('a new device unlocks with the passphrase, or with the recovery key', async () => {
    const { apiA, tv, recovery } = await setup()
    const dbC = openDatabase(`c${n}`)
    const c = new SyncEngine(apiA, dbC)
    const [m] = await apiA.myVaults()
    await expect(vault.unlockVault(apiA, c, m, 'wrong passphrase!!', false)).rejects.toBeInstanceOf(WrongKeyError)
    await vault.unlockVault(apiA, c, m, 'alice passphrase 1', false)
    await c.sync()
    expect((await dbC.items.get(tv.id))?.name).toBe('Living room TV')

    const dbD = openDatabase(`d${n}`)
    const d = new SyncEngine(apiA, dbD)
    await vault.recoverVault(apiA, d, m, recovery, 'brand new passphrase', false)
    const [m2] = await apiA.myVaults()
    await expect(vault.unlockVault(apiA, new SyncEngine(apiA, openDatabase(`e${n}`)), m2, 'alice passphrase 1', false)).rejects.toThrow()
    await vault.unlockVault(apiA, new SyncEngine(apiA, openDatabase(`f${n}`)), m2, 'brand new passphrase', false)
  })

  it('invites are single use and removed members lose access', async () => {
    const { a, apiA, link } = await setup()
    const params = new URLSearchParams(link.split('#/join?')[1])
    const eve = server.api('eve', 'eve@example.com')
    await expect(vault.acceptInvite(eve, new SyncEngine(eve, openDatabase(`g${n}`)), params.get('i')!, params.get('s')!, 'eve passphrase 1', false)).rejects.toThrow(/invalid/)
    await apiA.removeMember(a.linked!.vaultId, 'bob')
    await expect(server.api('bob', 'bob@example.com').pull(a.linked!.vaultId, 0, 10)).rejects.toThrow(/not a member/)
  })

  it('a tampered invite secret is rejected', async () => {
    const apiA = server.api('alice', 'alice@example.com')
    const a = new SyncEngine(apiA, dbA)
    await vault.createVault(apiA, a, 'alice passphrase 1')
    const link = await vault.createInviteLink(apiA, a, 'https://x/#/')
    const params = new URLSearchParams(link.split('#/join?')[1])
    const bob = server.api('bob', 'bob@example.com')
    const badSecret = params.get('s')!.slice(0, -2) + (params.get('s')!.endsWith('AA') ? 'BB' : 'AA')
    await expect(vault.acceptInvite(bob, new SyncEngine(bob, dbB), params.get('i')!, badSecret, 'bob passphrase 22', false)).rejects.toThrow(/damaged/)
  })

  it('rejects short passphrases', async () => {
    const apiA = server.api('alice', 'alice@example.com')
    await expect(vault.createVault(apiA, new SyncEngine(apiA, dbA), 'short')).rejects.toThrow(/at least/)
  })
})
