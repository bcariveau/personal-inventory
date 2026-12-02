/**
 * End-to-end encryption for shared vaults, built only on the Web Crypto API.
 *
 * - Every vault has one random 256-bit AES-GCM "vault key" (VK). All records and photos are
 *   encrypted with it on the device before upload; the server only ever sees ciphertext.
 * - Each member stores the VK on the server wrapped (encrypted) with a key derived from their own
 *   vault passphrase (PBKDF2-SHA256). The passphrase never leaves the device.
 * - Invites carry the VK encrypted with a random one-time secret that travels only in the URL
 *   fragment of the invite link, which browsers never send to servers.
 * - The recovery key is the raw VK, printed as Crockford base32.
 */

const enc = new TextEncoder()
const dec = new TextDecoder()

export const PBKDF2_ITERATIONS = 600_000
const KEY_CHECK_PLAINTEXT = 'homevault-key-check-v1'

// ---------- encoding ----------

export function toB64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromB64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export const randomBytes = (n: number) => crypto.getRandomValues(new Uint8Array(n))

// ---------- keys ----------

export async function generateVaultKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])
}

export async function exportRawKey(key: CryptoKey): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.exportKey('raw', key))
}

/** Imports raw VK bytes. Keep `extractable` false for the copy stored on the device. */
export function importVaultKey(raw: Uint8Array<ArrayBuffer>, extractable = false): Promise<CryptoKey> {
  if (raw.length !== 32) throw new Error('Invalid key length')
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, extractable, ['encrypt', 'decrypt'])
}

export interface KdfParams {
  salt: string
  iterations: number
}

export async function deriveKek(passphrase: string, kdf: KdfParams): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', enc.encode(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: fromB64(kdf.salt), iterations: kdf.iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

export const newKdfParams = (): KdfParams => ({ salt: toB64(randomBytes(16)), iterations: PBKDF2_ITERATIONS })

// ---------- AES-GCM primitives (payload = iv || ciphertext) ----------

async function seal(key: CryptoKey, plain: Uint8Array<ArrayBuffer>, aad: string): Promise<Uint8Array<ArrayBuffer>> {
  const iv = randomBytes(12)
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, plain))
  const out = new Uint8Array(12 + ct.length)
  out.set(iv)
  out.set(ct, 12)
  return out
}

async function open(key: CryptoKey, payload: Uint8Array<ArrayBuffer>, aad: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: payload.subarray(0, 12), additionalData: enc.encode(aad) }, key, payload.subarray(12)),
  )
}

/** Encrypts the VK under a wrapping key (passphrase KEK or invite secret). */
export async function wrapVaultKey(vk: CryptoKey, wrappingKey: CryptoKey, context: string): Promise<string> {
  return toB64(await seal(wrappingKey, await exportRawKey(vk), `wrap:${context}`))
}

export async function unwrapVaultKey(wrapped: string, wrappingKey: CryptoKey, context: string, extractable = false): Promise<CryptoKey> {
  let raw: Uint8Array<ArrayBuffer>
  try {
    raw = await open(wrappingKey, fromB64(wrapped), `wrap:${context}`)
  } catch {
    throw new WrongKeyError()
  }
  return importVaultKey(raw, extractable)
}

export class WrongKeyError extends Error {
  constructor() {
    super('That passphrase or key is not correct.')
    this.name = 'WrongKeyError'
  }
}

/** A one-time invite secret (32 random bytes) usable directly as an AES key. */
export async function newInviteSecret(): Promise<{ secret: string; key: CryptoKey }> {
  const raw = randomBytes(32)
  return { secret: toB64(raw), key: await importVaultKey(raw) }
}

export const inviteKeyFromSecret = (secret: string) => importVaultKey(fromB64(secret))

/** Encrypted known value stored with the vault, used to verify a key before trusting it. */
export async function makeKeyCheck(vk: CryptoKey, vaultId: string): Promise<string> {
  return toB64(await seal(vk, enc.encode(KEY_CHECK_PLAINTEXT), `check:${vaultId}`))
}

export async function verifyKeyCheck(vk: CryptoKey, vaultId: string, check: string): Promise<boolean> {
  try {
    return dec.decode(await open(vk, fromB64(check), `check:${vaultId}`)) === KEY_CHECK_PLAINTEXT
  } catch {
    return false
  }
}

// ---------- records & files ----------
// Associated data binds each ciphertext to its vault, kind and id, so the server cannot swap or
// replay one record's ciphertext into another slot.

const recordAad = (vaultId: string, kind: string, id: string) => `rec:${vaultId}:${kind}:${id}`

export async function encryptRecord(vk: CryptoKey, vaultId: string, kind: string, id: string, value: unknown): Promise<string> {
  return toB64(await seal(vk, enc.encode(JSON.stringify(value)), recordAad(vaultId, kind, id)))
}

export async function decryptRecord<T>(vk: CryptoKey, vaultId: string, kind: string, id: string, data: string): Promise<T> {
  return JSON.parse(dec.decode(await open(vk, fromB64(data), recordAad(vaultId, kind, id))))
}

export async function encryptFile(vk: CryptoKey, vaultId: string, id: string, blob: Blob): Promise<Blob> {
  const sealed = await seal(vk, new Uint8Array(await blob.arrayBuffer()), `file:${vaultId}:${id}`)
  return new Blob([sealed], { type: 'application/octet-stream' })
}

export async function decryptFile(vk: CryptoKey, vaultId: string, id: string, blob: Blob, type: string): Promise<Blob> {
  return new Blob([await open(vk, new Uint8Array(await blob.arrayBuffer()), `file:${vaultId}:${id}`)], { type })
}

// ---------- recovery key (Crockford base32, groups of 4) ----------

const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

export function formatRecoveryKey(raw: Uint8Array): string {
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of raw) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31]
  return out.match(/.{1,4}/g)!.join('-')
}

export function parseRecoveryKey(text: string): Uint8Array<ArrayBuffer> {
  const clean = text
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const ch of clean) {
    const v = B32.indexOf(ch)
    if (v < 0) throw new WrongKeyError()
    value = ((value << 5) | v) & 0xffff
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  if (out.length !== 32) throw new WrongKeyError()
  return new Uint8Array(out)
}
