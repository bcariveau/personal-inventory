-- HomeVault shared-vault schema for Supabase.
--
-- Run once in the Supabase dashboard: SQL Editor → New query → paste this file → Run.
--
-- The server never sees inventory contents or encryption keys. It stores:
--   * which users belong to which vault (and their email, for the member list)
--   * each member's copy of the vault key, encrypted with that member's own passphrase
--   * encrypted records (items, categories, photo metadata) with plaintext id/kind/timestamps
--   * encrypted photo files in the private "vault-files" storage bucket
-- Row-level security limits every row and file to members of its vault.

create table if not exists public.vaults (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references auth.users (id) on delete cascade,
  key_check text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.vault_members (
  vault_id uuid not null references public.vaults (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  email text not null,
  role text not null check (role in ('owner', 'member')),
  wrapped_key text not null,
  kdf jsonb not null,
  joined_at timestamptz not null default now(),
  primary key (vault_id, user_id)
);
create index if not exists vault_members_user_idx on public.vault_members (user_id);

create table if not exists public.vault_invites (
  id uuid primary key default gen_random_uuid(),
  vault_id uuid not null references public.vaults (id) on delete cascade,
  wrapped_key text not null,
  created_by uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz not null default now() + interval '7 days',
  used_by uuid references auth.users (id) on delete set null,
  used_at timestamptz
);

create sequence if not exists public.records_seq;

create table if not exists public.records (
  vault_id uuid not null references public.vaults (id) on delete cascade,
  id uuid not null,
  kind text not null check (kind in ('item', 'category', 'photo')),
  data text,
  deleted boolean not null default false,
  updated_at bigint not null,
  seq bigint not null default nextval('public.records_seq'),
  updated_by uuid references auth.users (id) on delete set null,
  primary key (vault_id, id),
  check (deleted or data is not null)
);
create index if not exists records_vault_seq_idx on public.records (vault_id, seq);

-- ---------- helpers ----------

create or replace function public.is_vault_member(v uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from vault_members where vault_id = v and user_id = auth.uid());
$$;

create or replace function public.is_vault_owner(v uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from vault_members where vault_id = v and user_id = auth.uid() and role = 'owner');
$$;

-- ---------- table privileges ----------
-- Newer Supabase projects don't grant API roles access to new tables automatically, so grant
-- exactly what the app needs. Row-level security below then limits which rows each user sees.

revoke all on public.vaults, public.vault_members, public.vault_invites, public.records from anon, authenticated;
grant usage on schema public to authenticated;
grant select, delete on public.vaults to authenticated;
grant select, delete on public.vault_members to authenticated;
grant update (wrapped_key, kdf) on public.vault_members to authenticated;
grant select, insert, delete on public.vault_invites to authenticated;
grant select on public.records to authenticated;

-- ---------- row-level security ----------

alter table public.vaults enable row level security;
alter table public.vault_members enable row level security;
alter table public.vault_invites enable row level security;
alter table public.records enable row level security;

drop policy if exists "members read vault" on public.vaults;
create policy "members read vault" on public.vaults for select to authenticated using (public.is_vault_member(id));
drop policy if exists "owner deletes vault" on public.vaults;
create policy "owner deletes vault" on public.vaults for delete to authenticated using (public.is_vault_owner(id));

drop policy if exists "members read members" on public.vault_members;
create policy "members read members" on public.vault_members for select to authenticated using (public.is_vault_member(vault_id));
drop policy if exists "update own key" on public.vault_members;
create policy "update own key" on public.vault_members for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "owner removes members, members leave" on public.vault_members;
create policy "owner removes members, members leave" on public.vault_members for delete to authenticated using (
  (public.is_vault_owner(vault_id) and user_id <> auth.uid()) or (user_id = auth.uid() and role <> 'owner')
);
-- Members may only change their own wrapped key and KDF parameters (e.g. a new passphrase), never their
-- role: only those two columns are granted for update above.

drop policy if exists "owner manages invites" on public.vault_invites;
create policy "owner manages invites" on public.vault_invites for all to authenticated
  using (public.is_vault_owner(vault_id)) with check (public.is_vault_owner(vault_id) and created_by = auth.uid());

drop policy if exists "members read records" on public.records;
create policy "members read records" on public.records for select to authenticated using (public.is_vault_member(vault_id));
-- Records are written only through push_records() below.

-- ---------- functions ----------

-- The client picks the vault id so the key check and wrapped key can be bound to it before upload.
create or replace function public.create_vault(p_id uuid, p_key_check text, p_wrapped_key text, p_kdf jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  insert into vaults (id, created_by, key_check) values (p_id, auth.uid(), p_key_check) returning id into v;
  insert into vault_members (vault_id, user_id, email, role, wrapped_key, kdf)
  values (v, auth.uid(), coalesce(auth.jwt() ->> 'email', ''), 'owner', p_wrapped_key, p_kdf);
  return v;
end $$;

-- Returns an unused, unexpired invite so the invitee can decrypt the vault key on their device.
create or replace function public.get_invite(p_invite uuid)
returns table (vault_id uuid, wrapped_key text, key_check text)
language sql stable security definer set search_path = public as $$
  select i.vault_id, i.wrapped_key, v.key_check
  from vault_invites i join vaults v on v.id = i.vault_id
  where i.id = p_invite and i.used_by is null and i.expires_at > now() and auth.uid() is not null;
$$;

create or replace function public.accept_invite(p_invite uuid, p_wrapped_key text, p_kdf jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  update vault_invites set used_by = auth.uid(), used_at = now()
  where id = p_invite and used_by is null and expires_at > now()
  returning vault_id into v;
  if v is null then raise exception 'This invite is invalid, expired or already used.'; end if;
  insert into vault_members (vault_id, user_id, email, role, wrapped_key, kdf)
  values (v, auth.uid(), coalesce(auth.jwt() ->> 'email', ''), 'member', p_wrapped_key, p_kdf)
  on conflict (vault_id, user_id) do update set wrapped_key = excluded.wrapped_key, kdf = excluded.kdf;
  return v;
end $$;

-- Upserts encrypted records with last-writer-wins on updated_at (deletes are tombstones). Pushes to one vault are
-- serialized so `seq` increases in commit order, which lets clients pull with "seq > last seen".
create or replace function public.push_records(p_vault uuid, p_rows jsonb)
returns bigint language plpgsql security definer set search_path = public as $$
declare n bigint;
begin
  if not is_vault_member(p_vault) then raise exception 'not a member of this vault'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_vault::text, 0));
  insert into records as r (vault_id, id, kind, data, deleted, updated_at, updated_by)
  select p_vault, (x ->> 'id')::uuid, x ->> 'kind',
         case when coalesce((x ->> 'deleted')::boolean, false) then null else x ->> 'data' end,
         coalesce((x ->> 'deleted')::boolean, false), (x ->> 'updated_at')::bigint, auth.uid()
  from jsonb_array_elements(p_rows) x
  on conflict (vault_id, id) do update
    set kind = excluded.kind, data = excluded.data, deleted = excluded.deleted,
        updated_at = excluded.updated_at, updated_by = excluded.updated_by,
        seq = nextval('public.records_seq')
    where r.updated_at < excluded.updated_at;
  get diagnostics n = row_count;
  return n;
end $$;

-- Postgres lets PUBLIC execute new functions by default; restrict them to signed-in users.
revoke execute on function public.create_vault(uuid, text, text, jsonb) from public, anon;
revoke execute on function public.get_invite(uuid) from public, anon;
revoke execute on function public.accept_invite(uuid, text, jsonb) from public, anon;
revoke execute on function public.push_records(uuid, jsonb) from public, anon;
revoke execute on function public.is_vault_member(uuid) from public, anon;
revoke execute on function public.is_vault_owner(uuid) from public, anon;
grant execute on function public.create_vault(uuid, text, text, jsonb) to authenticated;
grant execute on function public.get_invite(uuid) to authenticated;
grant execute on function public.accept_invite(uuid, text, jsonb) to authenticated;
grant execute on function public.push_records(uuid, jsonb) to authenticated;
grant execute on function public.is_vault_member(uuid) to authenticated;
grant execute on function public.is_vault_owner(uuid) to authenticated;

-- ---------- encrypted photo storage ----------

insert into storage.buckets (id, name, public) values ('vault-files', 'vault-files', false)
on conflict (id) do nothing;

drop policy if exists "vault members read files" on storage.objects;
create policy "vault members read files" on storage.objects for select to authenticated
  using (bucket_id = 'vault-files' and public.is_vault_member(((storage.foldername(name))[1])::uuid));
drop policy if exists "vault members add files" on storage.objects;
create policy "vault members add files" on storage.objects for insert to authenticated
  with check (bucket_id = 'vault-files' and public.is_vault_member(((storage.foldername(name))[1])::uuid));
drop policy if exists "vault members replace files" on storage.objects;
create policy "vault members replace files" on storage.objects for update to authenticated
  using (bucket_id = 'vault-files' and public.is_vault_member(((storage.foldername(name))[1])::uuid));
drop policy if exists "vault members delete files" on storage.objects;
create policy "vault members delete files" on storage.objects for delete to authenticated
  using (bucket_id = 'vault-files' and public.is_vault_member(((storage.foldername(name))[1])::uuid));
