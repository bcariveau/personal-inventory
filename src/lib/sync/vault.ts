import {
  deriveKek,
  exportRawKey,
  formatRecoveryKey,
  generateVaultKey,
  importVaultKey,
  inviteKeyFromSecret,
  makeKeyCheck,
  newInviteSecret,
  newKdfParams,
  parseRecoveryKey,
  unwrapVaultKey,
  verifyKeyCheck,
  wrapVaultKey,
  WrongKeyError,
} from '../crypto'
import { SyncEngine } from './engine'
import type { Membership, VaultApi } from './types'

export const MIN_PASSPHRASE = 10

const memberContext = (vaultId: string, userId: string) => `member:${vaultId}:${userId}`
const inviteContext = (inviteId: string) => `invite:${inviteId}`

async function requireUser(api: VaultApi) {
  const u = await api.currentUser()
  if (!u) throw new Error('Please sign in first.')
  return u
}

function checkPassphrase(p: string) {
  if (p.length < MIN_PASSPHRASE) throw new Error(`Use at least ${MIN_PASSPHRASE} characters for your vault passphrase.`)
}

async function wrapForMe(vk: CryptoKey, vaultId: string, userId: string, passphrase: string) {
  const kdf = newKdfParams()
  const wrapped = await wrapVaultKey(vk, await deriveKek(passphrase, kdf), memberContext(vaultId, userId))
  return { wrapped, kdf }
}

/** Creates a vault, uploads this device's data, and returns the recovery key to show once. */
export async function createVault(api: VaultApi, engine: SyncEngine, passphrase: string): Promise<string> {
  checkPassphrase(passphrase)
  const user = await requireUser(api)
  const vaultId = crypto.randomUUID()
  const vk = await generateVaultKey()
  const { wrapped, kdf } = await wrapForMe(vk, vaultId, user.id, passphrase)
  await api.createVault(vaultId, await makeKeyCheck(vk, vaultId), wrapped, kdf)
  await engine.connect({ vaultId, userId: user.id, email: user.email, role: 'owner' }, vk, true)
  return formatRecoveryKey(await exportRawKey(vk))
}

/** Unlocks a vault this account already belongs to, on a new device. */
export async function unlockVault(api: VaultApi, engine: SyncEngine, m: Membership, passphrase: string, keepLocal: boolean) {
  const user = await requireUser(api)
  const vk = await unwrapVaultKey(m.wrappedKey, await deriveKek(passphrase, m.kdf), memberContext(m.vaultId, user.id), true)
  if (!(await verifyKeyCheck(vk, m.vaultId, m.keyCheck))) throw new WrongKeyError()
  await engine.connect({ vaultId: m.vaultId, userId: user.id, email: user.email, role: m.role }, vk, keepLocal)
}

/** Unlocks with the recovery key and sets a new passphrase. */
export async function recoverVault(
  api: VaultApi,
  engine: SyncEngine,
  m: Membership,
  recoveryKey: string,
  newPassphrase: string,
  keepLocal: boolean,
) {
  checkPassphrase(newPassphrase)
  const user = await requireUser(api)
  const vk = await importVaultKey(parseRecoveryKey(recoveryKey), true)
  if (!(await verifyKeyCheck(vk, m.vaultId, m.keyCheck))) throw new WrongKeyError()
  const { wrapped, kdf } = await wrapForMe(vk, m.vaultId, user.id, newPassphrase)
  await api.updateMyKey(m.vaultId, wrapped, kdf)
  await engine.connect({ vaultId: m.vaultId, userId: user.id, email: user.email, role: m.role }, vk, keepLocal)
}

export async function changePassphrase(api: VaultApi, engine: SyncEngine, newPassphrase: string) {
  checkPassphrase(newPassphrase)
  const link = engine.linked
  const vk = engine.vaultKey
  if (!link || !vk) throw new Error('Not connected to a vault.')
  const { wrapped, kdf } = await wrapForMe(vk, link.vaultId, link.userId, newPassphrase)
  await api.updateMyKey(link.vaultId, wrapped, kdf)
}

export async function getRecoveryKey(engine: SyncEngine): Promise<string> {
  if (!engine.vaultKey) throw new Error('Not connected to a vault.')
  return formatRecoveryKey(await exportRawKey(engine.vaultKey))
}

/** Creates a single-use invite. The secret lives only in the link's #fragment, never on the server. */
export async function createInviteLink(api: VaultApi, engine: SyncEngine, appUrl: string): Promise<string> {
  const link = engine.linked
  const vk = engine.vaultKey
  if (!link || !vk) throw new Error('Not connected to a vault.')
  const id = crypto.randomUUID()
  const { secret, key } = await newInviteSecret()
  await api.createInvite(link.vaultId, id, await wrapVaultKey(vk, key, inviteContext(id)))
  return `${appUrl.split('#')[0]}#/join?i=${id}&s=${secret}`
}

/** Accepts an invite: decrypts the vault key with the link secret and re-wraps it with my passphrase. */
export async function acceptInvite(
  api: VaultApi,
  engine: SyncEngine,
  inviteId: string,
  secret: string,
  passphrase: string,
  keepLocal: boolean,
) {
  checkPassphrase(passphrase)
  const user = await requireUser(api)
  const inv = await api.getInvite(inviteId)
  if (!inv) throw new Error('This invite is invalid, expired or already used. Ask for a new one.')
  const vk = await unwrapVaultKey(inv.wrappedKey, await inviteKeyFromSecret(secret), inviteContext(inviteId), true).catch(() => {
    throw new Error('This invite link is damaged. Ask for a new one.')
  })
  if (!(await verifyKeyCheck(vk, inv.vaultId, inv.keyCheck))) throw new Error('This invite link is damaged. Ask for a new one.')
  const { wrapped, kdf } = await wrapForMe(vk, inv.vaultId, user.id, passphrase)
  await api.acceptInvite(inviteId, wrapped, kdf)
  await engine.connect({ vaultId: inv.vaultId, userId: user.id, email: user.email, role: 'member' }, vk, keepLocal)
}
