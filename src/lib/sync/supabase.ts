import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { KdfParams } from '../crypto'
import type { Invite, Member, Membership, PushRow, RemoteRecord, VaultApi } from './types'

const BUCKET = 'vault-files'

function check<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message)
  return res.data
}

export class SupabaseVaultApi implements VaultApi {
  private sb: SupabaseClient

  constructor(url: string, anonKey: string) {
    this.sb = createClient(url, anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'homevault-auth' },
    })
  }

  async currentUser() {
    const { data } = await this.sb.auth.getSession()
    const u = data.session?.user
    return u ? { id: u.id, email: u.email ?? '' } : null
  }

  onAuthChange(cb: () => void) {
    const { data } = this.sb.auth.onAuthStateChange(() => cb())
    return () => data.subscription.unsubscribe()
  }

  async sendCode(email: string) {
    check(await this.sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true } }))
  }

  async verifyCode(email: string, code: string) {
    check(await this.sb.auth.verifyOtp({ email, token: code, type: 'email' }))
  }

  async signOut() {
    await this.sb.auth.signOut({ scope: 'local' })
  }

  async myVaults(): Promise<Membership[]> {
    const user = await this.currentUser()
    if (!user) return []
    const rows = check(
      await this.sb
        .from('vault_members')
        .select('vault_id, role, wrapped_key, kdf, joined_at, vaults(key_check)')
        .eq('user_id', user.id)
        .order('joined_at'),
    ) as unknown as {
      vault_id: string
      role: 'owner' | 'member'
      wrapped_key: string
      kdf: KdfParams
      joined_at: string
      vaults: { key_check: string } | null
    }[]
    return rows.map((r) => ({
      vaultId: r.vault_id,
      role: r.role,
      wrappedKey: r.wrapped_key,
      kdf: r.kdf,
      keyCheck: r.vaults?.key_check ?? '',
      joinedAt: r.joined_at,
    }))
  }

  async createVault(id: string, keyCheck: string, wrappedKey: string, kdf: KdfParams) {
    check(await this.sb.rpc('create_vault', { p_id: id, p_key_check: keyCheck, p_wrapped_key: wrappedKey, p_kdf: kdf }))
  }

  async createInvite(vaultId: string, id: string, wrappedKey: string) {
    const user = await this.currentUser()
    check(await this.sb.from('vault_invites').insert({ id, vault_id: vaultId, wrapped_key: wrappedKey, created_by: user?.id }))
  }

  async getInvite(id: string): Promise<Invite | null> {
    const rows = check(await this.sb.rpc('get_invite', { p_invite: id })) as { vault_id: string; wrapped_key: string; key_check: string }[]
    const r = rows?.[0]
    return r ? { vaultId: r.vault_id, wrappedKey: r.wrapped_key, keyCheck: r.key_check } : null
  }

  async acceptInvite(id: string, wrappedKey: string, kdf: KdfParams) {
    return check(await this.sb.rpc('accept_invite', { p_invite: id, p_wrapped_key: wrappedKey, p_kdf: kdf })) as string
  }

  async members(vaultId: string): Promise<Member[]> {
    const rows = check(
      await this.sb.from('vault_members').select('user_id, email, role, joined_at').eq('vault_id', vaultId).order('joined_at'),
    ) as { user_id: string; email: string; role: 'owner' | 'member'; joined_at: string }[]
    return rows.map((r) => ({ userId: r.user_id, email: r.email, role: r.role, joinedAt: r.joined_at }))
  }

  async removeMember(vaultId: string, userId: string) {
    check(await this.sb.from('vault_members').delete().eq('vault_id', vaultId).eq('user_id', userId))
  }

  async updateMyKey(vaultId: string, wrappedKey: string, kdf: KdfParams) {
    const user = await this.currentUser()
    check(await this.sb.from('vault_members').update({ wrapped_key: wrappedKey, kdf }).eq('vault_id', vaultId).eq('user_id', user!.id))
  }

  async pull(vaultId: string, afterSeq: number, limit: number): Promise<RemoteRecord[]> {
    return check(
      await this.sb
        .from('records')
        .select('id, kind, data, deleted, updated_at, seq')
        .eq('vault_id', vaultId)
        .gt('seq', afterSeq)
        .order('seq')
        .limit(limit),
    ) as RemoteRecord[]
  }

  async push(vaultId: string, rows: PushRow[]) {
    check(await this.sb.rpc('push_records', { p_vault: vaultId, p_rows: rows }))
  }

  async uploadFile(vaultId: string, id: string, data: Blob) {
    // Send raw bytes (not a Blob, which storage-js wraps in multipart form data).
    const bytes = await data.arrayBuffer()
    check(await this.sb.storage.from(BUCKET).upload(`${vaultId}/${id}`, bytes, { upsert: true, contentType: 'application/octet-stream' }))
  }

  async downloadFile(vaultId: string, id: string) {
    return check(await this.sb.storage.from(BUCKET).download(`${vaultId}/${id}`)) as Blob
  }

  async deleteFile(vaultId: string, id: string) {
    check(await this.sb.storage.from(BUCKET).remove([`${vaultId}/${id}`]))
  }
}
