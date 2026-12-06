-- The community library. Run this once in Supabase: SQL Editor > New query > paste > Run.
-- It can be run again without harm. The last line shows the first invitation, for the owner.
--
-- Who can do what:
--   * Everyone gets a nameless account from the app, which can do nothing until it joins with an invitation.
--   * Members see shared songs, share their own, take them back, and report problems.
--   * Admins can also remove any song, read the reports and invite people.
-- The rules are enforced here in the database, not in the app.

create table if not exists public.members (
  user_id uuid primary key references auth.users on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  admin boolean not null default false,
  joined timestamptz not null default now()
);
create table if not exists public.invites (
  code text primary key,
  uses_left int not null default 1 check (uses_left >= 0),
  admin boolean not null default false,
  expires timestamptz not null default now() + interval '30 days'
);
create table if not exists public.songs (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 200),
  composer text not null default '' check (char_length(composer) <= 200),
  why_free text not null check (why_free in ('old', 'own', 'open')),
  score jsonb check (pg_column_size(score) < 3000000),
  paper text,
  shared_by uuid not null default auth.uid() references public.members on delete cascade,
  shared_at timestamptz not null default now(),
  check (score is not null or paper is not null)
);
create table if not exists public.reports (
  id bigint generated always as identity primary key,
  song uuid not null references public.songs on delete cascade,
  by_user uuid not null default auth.uid() references public.members on delete cascade,
  reason text not null check (char_length(reason) between 1 and 500),
  at timestamptz not null default now(),
  unique (song, by_user)
);
create index if not exists songs_by_date on public.songs (shared_at desc);

alter table public.members enable row level security;
alter table public.invites enable row level security;
alter table public.songs enable row level security;
alter table public.reports enable row level security;

create schema if not exists private;
create or replace function private.is_member() returns boolean language sql stable security definer set search_path = '' as
  $$ select exists (select 1 from public.members where user_id = (select auth.uid())) $$;
create or replace function private.is_admin() returns boolean language sql stable security definer set search_path = '' as
  $$ select exists (select 1 from public.members where user_id = (select auth.uid()) and admin) $$;

-- Nobody can write to members or invites directly, only through the two functions below
revoke all on public.members, public.invites, public.songs, public.reports from anon, authenticated;
grant usage on schema public, private to authenticated;
grant execute on function private.is_member(), private.is_admin() to authenticated;
grant select on public.members to authenticated;
grant select, delete on public.songs to authenticated;
grant insert (title, composer, why_free, score, paper) on public.songs to authenticated;
grant select, delete on public.reports to authenticated;
grant insert (song, reason) on public.reports to authenticated;

drop policy if exists "members see each other" on public.members;
create policy "members see each other" on public.members for select to authenticated using (private.is_member());
drop policy if exists "members see songs" on public.songs;
create policy "members see songs" on public.songs for select to authenticated using (private.is_member());
drop policy if exists "members share songs" on public.songs;
create policy "members share songs" on public.songs for insert to authenticated
  with check (private.is_member() and shared_by = (select auth.uid()) and (paper is null or paper like (select auth.uid())::text || '/%'));
drop policy if exists "own songs, or admins" on public.songs;
create policy "own songs, or admins" on public.songs for delete to authenticated using (shared_by = (select auth.uid()) or private.is_admin());
drop policy if exists "members report" on public.reports;
create policy "members report" on public.reports for insert to authenticated with check (private.is_member() and by_user = (select auth.uid()));
drop policy if exists "admins see reports" on public.reports;
create policy "admins see reports" on public.reports for select to authenticated using (private.is_admin());
drop policy if exists "admins clear reports" on public.reports;
create policy "admins clear reports" on public.reports for delete to authenticated using (private.is_admin());

create or replace function public.join_community(invite text, member_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare inv public.invites;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if exists (select 1 from public.members where user_id = auth.uid()) then return; end if;
  update public.invites set uses_left = uses_left - 1
    where code = upper(regexp_replace(invite, '[^A-Za-z0-9]', '', 'g')) and uses_left > 0 and expires > now()
    returning * into inv;
  if inv.code is null then raise exception 'invitation not valid'; end if;
  insert into public.members (user_id, name, admin) values (auth.uid(), trim(member_name), inv.admin);
end $$;

create or replace function private.new_code() returns text language sql volatile set search_path = '' as
  $$ select upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)) $$;
create or replace function public.make_invite() returns text
language plpgsql security definer set search_path = '' as $$
declare made text := private.new_code();
begin
  if not private.is_admin() then raise exception 'admins only'; end if;
  insert into public.invites (code) values (made);
  return made;
end $$;
revoke execute on function public.join_community(text, text), public.make_invite(), private.new_code() from public, anon;
grant execute on function public.join_community(text, text), public.make_invite() to authenticated;

-- The PDF files: private, PDF only, at most 10 MB, each member in a folder of their own
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('papers', 'papers', false, 10485760, array['application/pdf'])
  on conflict (id) do update set public = false, file_size_limit = 10485760, allowed_mime_types = array['application/pdf'];
drop policy if exists "members read papers" on storage.objects;
create policy "members read papers" on storage.objects for select to authenticated using (bucket_id = 'papers' and private.is_member());
drop policy if exists "members add papers" on storage.objects;
create policy "members add papers" on storage.objects for insert to authenticated
  with check (bucket_id = 'papers' and private.is_member() and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "own papers, or admins" on storage.objects;
create policy "own papers, or admins" on storage.objects for delete to authenticated
  using (bucket_id = 'papers' and ((storage.foldername(name))[1] = (select auth.uid())::text or private.is_admin()));

-- An invitation for the owner, as long as there is no admin yet
insert into public.invites (code, admin)
  select private.new_code(), true where not exists (select 1 from public.members where admin) and not exists (select 1 from public.invites where admin and uses_left > 0 and expires > now());
select code as "Your own invitation. Keep it to yourself." from public.invites where admin and uses_left > 0 and expires > now();
