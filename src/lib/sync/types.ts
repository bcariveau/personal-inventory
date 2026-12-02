import type { KdfParams } from '../crypto'
import type { RecordKind } from '../db'

/** A row as stored on the server: everything but id/kind/timestamps is ciphertext. */
export interface RemoteRecord {
  id: string
  kind: RecordKind
  data: string | null
  deleted: boolean
  updated_at: number
  seq: number
}

export interface PushRow {
  id: string
  kind: RecordKind
  data?: string
  deleted?: boolean
  updated_at: number
}

/** Data transport used by the sync engine. Implemented by Supabase, and by an in-memory fake in tests. */
export interface SyncTransport {
  pull(vaultId: string, afterSeq: number, limit: number): Promise<RemoteRecord[]>
  push(vaultId: string, rows: PushRow[]): Promise<void>
  uploadFile(vaultId: string, id: string, data: Blob): Promise<void>
  downloadFile(vaultId: string, id: string): Promise<Blob>
  deleteFile(vaultId: string, id: string): Promise<void>
}

export interface Membership {
  vaultId: string
  role: 'owner' | 'member'
  wrappedKey: string
  kdf: KdfParams
  keyCheck: string
  joinedAt: string
}

export interface Member {
  userId: string
  email: string
  role: 'owner' | 'member'
  joinedAt: string
}

export interface Invite {
  vaultId: string
  wrappedKey: string
  keyCheck: string
}

/** Account and vault-management calls. */
export interface VaultApi extends SyncTransport {
  currentUser(): Promise<{ id: string; email: string } | null>
  onAuthChange(cb: () => void): () => void
  sendCode(email: string): Promise<void>
  verifyCode(email: string, code: string): Promise<void>
  signOut(): Promise<void>
  myVaults(): Promise<Membership[]>
  createVault(id: string, keyCheck: string, wrappedKey: string, kdf: KdfParams): Promise<void>
  createInvite(vaultId: string, id: string, wrappedKey: string): Promise<void>
  getInvite(id: string): Promise<Invite | null>
  acceptInvite(id: string, wrappedKey: string, kdf: KdfParams): Promise<string>
  members(vaultId: string): Promise<Member[]>
  removeMember(vaultId: string, userId: string): Promise<void>
  updateMyKey(vaultId: string, wrappedKey: string, kdf: KdfParams): Promise<void>
}
