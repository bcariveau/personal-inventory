-- Exercises schema.sql's security rules as different users. Every check raises on failure.
\set ON_ERROR_STOP on
insert into auth.users values
  ('00000000-0000-0000-0000-00000000000a', 'alice@example.com'),
  ('00000000-0000-0000-0000-00000000000b', 'bob@example.com'),
  ('00000000-0000-0000-0000-00000000000c', 'mallory@example.com');

create or replace function pg_temp.as_user(u text, email text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'email', email)::text, false);
end $$;
create or replace function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if not ok then raise exception 'FAILED: %', what; end if;
  raise notice 'ok: %', what;
end $$;

set role authenticated;

-- Alice creates a vault and pushes a record
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a', 'alice@example.com');
select public.create_vault(gen_random_uuid(), 'check', 'alice-wrapped', '{"salt":"s","iterations":1}') as v \gset
select pg_temp.check((select role from vault_members where vault_id = :'v') = 'owner', 'creator is owner');
select public.push_records(:'v', '[{"id":"11111111-1111-1111-1111-111111111111","kind":"item","data":"ct1","updated_at":100}]');
select pg_temp.check((select count(*) from records where vault_id = :'v') = 1, 'owner can push and read');
insert into vault_invites (vault_id, wrapped_key, created_by) values (:'v', 'invite-wrapped', auth.uid()) returning id as inv \gset
create temp table known (v uuid, inv uuid);
insert into known values (:'v', :'inv');

-- Mallory (not a member) sees nothing and cannot write
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c', 'mallory@example.com');
select pg_temp.check((select count(*) from records) = 0, 'non-member cannot read records');
select pg_temp.check((select count(*) from vaults) = 0, 'non-member cannot see vaults');
select pg_temp.check((select count(*) from vault_members) = 0, 'non-member cannot see members');
select pg_temp.check((select count(*) from vault_invites) = 0, 'non-member cannot list invites');
do $$ begin
  perform public.push_records((select vault_id from public.vault_members limit 1), '[]');
  raise exception 'FAILED: non-member push should fail';
exception when others then
  if sqlerrm like 'FAILED%' then raise; end if;
  raise notice 'ok: non-member push rejected (%)', sqlerrm;
end $$;
do $$ begin
  insert into public.vault_members (vault_id, user_id, email, role, wrapped_key, kdf)
  values ((select v from known), auth.uid(), 'm', 'owner', 'x', '{}');
  raise exception 'FAILED: direct member insert should fail';
exception when others then
  if sqlerrm like 'FAILED%' then raise; end if;
  raise notice 'ok: direct member insert rejected (%)', sqlerrm;
end $$;
do $$ begin
  perform public.push_records((select v from known), '[]');
  raise exception 'FAILED: non-member push to known vault should fail';
exception when others then
  if sqlerrm like 'FAILED%' then raise; end if;
  raise notice 'ok: non-member push to known vault rejected (%)', sqlerrm;
end $$;
do $$ begin
  insert into public.records (vault_id, id, kind, data, updated_at)
  values ((select v from known), gen_random_uuid(), 'item', 'x', 1);
  raise exception 'FAILED: direct record insert should fail';
exception when others then
  if sqlerrm like 'FAILED%' then raise; end if;
  raise notice 'ok: direct record insert rejected (%)', sqlerrm;
end $$;

-- Bob accepts the invite with the id he got from the link
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b', 'bob@example.com');
select pg_temp.check((select wrapped_key from public.get_invite(:'inv')) = 'invite-wrapped', 'invitee can fetch invite by id');
select public.accept_invite(:'inv', 'bob-wrapped', '{"salt":"t","iterations":1}');
select pg_temp.check((select count(*) from records where vault_id = :'v') = 1, 'member can read records');
select pg_temp.check((select role from vault_members where user_id = auth.uid()) = 'member', 'invitee joins as member');
select pg_temp.check((select count(*) from public.get_invite(:'inv')) = 0, 'invite is single-use');

-- Mallory cannot reuse the invite
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c', 'mallory@example.com');
do $$ begin
  perform public.accept_invite((select inv from known), 'x', '{}');
  raise exception 'FAILED: reusing invite should fail';
exception when others then
  if sqlerrm like 'FAILED%' then raise; end if;
  raise notice 'ok: reused invite rejected (%)', sqlerrm;
end $$;
select pg_temp.check((select count(*) from vault_members) = 0, 'mallory still not a member');

-- Bob cannot promote himself, but can change his own key
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b', 'bob@example.com');
do $$ begin
  update public.vault_members set role = 'owner' where user_id = auth.uid();
  raise exception 'FAILED: role change should be denied';
exception when insufficient_privilege then raise notice 'ok: member cannot change role';
end $$;
update vault_members set wrapped_key = 'bob-new' where user_id = auth.uid() and vault_id = :'v';
select pg_temp.check((select wrapped_key from vault_members where user_id = auth.uid()) = 'bob-new', 'member can update own key');
update vault_members set wrapped_key = 'evil' where user_id = '00000000-0000-0000-0000-00000000000a';
select pg_temp.check((select wrapped_key from vault_members where user_id = '00000000-0000-0000-0000-00000000000a') = 'alice-wrapped', 'member cannot overwrite owner key');
delete from vault_members where user_id = '00000000-0000-0000-0000-00000000000a';
select pg_temp.check((select count(*) from vault_members where vault_id = :'v') = 2, 'member cannot remove owner');

-- Last-writer-wins
select public.push_records(:'v', '[{"id":"11111111-1111-1111-1111-111111111111","kind":"item","data":"older","updated_at":50}]');
select pg_temp.check((select data from records where vault_id = :'v') = 'ct1', 'older write ignored');
select public.push_records(:'v', '[{"id":"11111111-1111-1111-1111-111111111111","kind":"item","data":"newer","updated_at":200}]');
select pg_temp.check((select data from records where vault_id = :'v') = 'newer', 'newer write wins');
select public.push_records(:'v', '[{"id":"11111111-1111-1111-1111-111111111111","kind":"item","deleted":true,"updated_at":150}]');
select pg_temp.check((select not deleted from records where vault_id = :'v'), 'stale delete ignored');
select public.push_records(:'v', '[{"id":"11111111-1111-1111-1111-111111111111","kind":"item","deleted":true,"updated_at":300}]');
select pg_temp.check((select deleted and data is null from records where vault_id = :'v'), 'newer delete applies and clears data');

-- Storage: only members can reach a vault's folder
insert into storage.objects (bucket_id, name) values ('vault-files', :'v' || '/photo1');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c', 'mallory@example.com');
select pg_temp.check((select count(*) from storage.objects) = 0, 'non-member cannot see files');
do $$ begin
  insert into storage.objects (bucket_id, name) values ('vault-files', (select v::text from known) || '/x');
  raise exception 'FAILED: non-member upload should fail';
exception when others then
  if sqlerrm like 'FAILED%' then raise; end if;
  raise notice 'ok: non-member file upload rejected (%)', sqlerrm;
end $$;

-- Owner removes Bob; Bob loses access
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a', 'alice@example.com');
delete from vault_members where user_id = '00000000-0000-0000-0000-00000000000b';
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b', 'bob@example.com');
select pg_temp.check((select count(*) from records) = 0, 'removed member loses access');

-- Anonymous users can call nothing
reset role; set role anon;
do $$ begin
  perform public.create_vault(gen_random_uuid(), 'a','b','{}');
  raise exception 'FAILED: anon create_vault';
exception when insufficient_privilege then raise notice 'ok: anon cannot create vaults';
end $$;
do $$ begin
  perform * from public.get_invite(gen_random_uuid());
  raise exception 'FAILED: anon get_invite';
exception when insufficient_privilege then raise notice 'ok: anon cannot read invites';
end $$;
do $$ begin
  perform public.push_records(gen_random_uuid(), '[]');
  raise exception 'FAILED: anon push';
exception when insufficient_privilege then raise notice 'ok: anon cannot push';
end $$;
reset role;
\echo ALL RLS CHECKS PASSED
