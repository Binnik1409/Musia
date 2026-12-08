-- Musia's accounts and everything they keep. Run once in Supabase (SQL Editor > New query > paste > Run).
-- It can be run again without harm. The first account made after running it becomes the admin. The rules about who may see and change what are enforced here, not in the app.
--
--   profiles  one row per account: the name others see, and whether it is an admin
--   songs     music people uploaded. Private to the uploader, unless shared with the Community
--   library   one row per account and song: liked, in Practice, last played, progress and choices
--   sittings  one row per practice sitting, for the statistics
--   settings  the app's settings and the tuned pianos, per account
--   reports   problems reported with Community songs, read by admins

create table if not exists public.profiles (
  user_id uuid primary key references auth.users on delete cascade,
  name text not null default '' check (char_length(name) <= 40),
  admin boolean not null default false,
  created timestamptz not null default now()
);
create table if not exists public.songs (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references public.profiles on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  composer text not null default '' check (char_length(composer) <= 200),
  score jsonb check (pg_column_size(score) < 3000000),
  paper text,
  community boolean not null default false,
  why_free text check (why_free in ('old', 'own', 'open')),
  added timestamptz not null default now(),
  shared_at timestamptz,
  check (score is not null or paper is not null)
);
-- Sharers no longer say why music is free to share; others report it instead
alter table public.songs drop constraint if exists songs_check1;
create index if not exists songs_community on public.songs (shared_at desc) where community;
create index if not exists songs_owner on public.songs (owner);
create table if not exists public.library (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  song text not null check (char_length(song) <= 300),
  title text not null default '' check (char_length(title) <= 200),
  composer text not null default '' check (char_length(composer) <= 200),
  liked boolean not null default false,
  practice boolean not null default false,
  mine boolean not null default false,
  added timestamptz,
  played timestamptz,
  seconds real not null default 0,
  progress jsonb not null default '{}' check (pg_column_size(progress) < 200000),
  primary key (user_id, song)
);
create table if not exists public.sittings (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  song text not null check (char_length(song) <= 300),
  at timestamptz not null,
  seconds real not null default 0 check (seconds >= 0 and seconds < 86400),
  hands text check (hands in ('L', 'R', 'RL')),
  part text check (part in ('all', 'chords', 'single')),
  acc smallint check (acc between 0 and 100),
  acc_l smallint check (acc_l between 0 and 100),
  acc_r smallint check (acc_r between 0 and 100),
  done boolean not null default false
);
create index if not exists sittings_by_song on public.sittings (user_id, song, at);
create table if not exists public.settings (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  data jsonb not null default '{}' check (pg_column_size(data) < 1000000),
  updated timestamptz not null default now()
);
create table if not exists public.reports (
  id bigint generated always as identity primary key,
  song uuid not null references public.songs on delete cascade,
  by_user uuid not null default auth.uid() references public.profiles on delete cascade,
  reason text not null check (char_length(reason) between 1 and 500),
  at timestamptz not null default now(),
  unique (song, by_user)
);

alter table public.profiles enable row level security;
alter table public.songs enable row level security;
alter table public.library enable row level security;
alter table public.sittings enable row level security;
alter table public.settings enable row level security;
alter table public.reports enable row level security;

create schema if not exists private;
create or replace function private.is_admin() returns boolean language sql stable security definer set search_path = '' as
  $$ select exists (select 1 from public.profiles where user_id = (select auth.uid()) and admin) $$;

-- Every new account gets a profile, named as given when signing up. The very first account is the admin.
create or replace function private.new_profile() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.is_anonymous then return new; end if;
  insert into public.profiles (user_id, name, admin)
    values (new.id, left(trim(coalesce(new.raw_user_meta_data ->> 'name', '')), 40), not exists (select 1 from public.profiles where admin))
    on conflict (user_id) do nothing;
  return new;
end $$;
drop trigger if exists musia_new_profile on auth.users;
create trigger musia_new_profile after insert on auth.users for each row execute function private.new_profile();
insert into public.profiles (user_id, name)
  select id, left(trim(coalesce(raw_user_meta_data ->> 'name', '')), 40) from auth.users where not is_anonymous on conflict do nothing;

revoke all on public.profiles, public.songs, public.library, public.sittings, public.settings, public.reports from anon, authenticated;
grant usage on schema public, private to authenticated;
grant execute on function private.is_admin() to authenticated;
grant select on public.profiles to authenticated;
grant update (name) on public.profiles to authenticated;
grant select, delete on public.songs to authenticated;
grant insert (id, title, composer, score, paper, community, why_free, shared_at) on public.songs to authenticated;
grant update (title, composer, community, why_free, shared_at) on public.songs to authenticated;
grant select, insert, update, delete on public.library, public.sittings, public.settings to authenticated;
grant select, delete on public.reports to authenticated;
grant insert (song, reason) on public.reports to authenticated;

drop policy if exists "see profiles" on public.profiles;
create policy "see profiles" on public.profiles for select to authenticated using (true);
drop policy if exists "rename yourself" on public.profiles;
create policy "rename yourself" on public.profiles for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "see own and community songs" on public.songs;
create policy "see own and community songs" on public.songs for select to authenticated using (community or owner = (select auth.uid()));
drop policy if exists "add own songs" on public.songs;
create policy "add own songs" on public.songs for insert to authenticated
  with check (owner = (select auth.uid()) and (paper is null or paper like (select auth.uid())::text || '/%'));
drop policy if exists "change own songs" on public.songs;
create policy "change own songs" on public.songs for update to authenticated using (owner = (select auth.uid())) with check (owner = (select auth.uid()));
drop policy if exists "own songs, or admins" on public.songs;
create policy "own songs, or admins" on public.songs for delete to authenticated using (owner = (select auth.uid()) or (select private.is_admin()));

drop policy if exists "own library" on public.library;
create policy "own library" on public.library for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "own sittings" on public.sittings;
create policy "own sittings" on public.sittings for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "own settings" on public.settings;
create policy "own settings" on public.settings for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "report community songs" on public.reports;
create policy "report community songs" on public.reports for insert to authenticated
  with check (by_user = (select auth.uid()) and exists (select 1 from public.songs s where s.id = reports.song and s.community));
drop policy if exists "admins see reports" on public.reports;
create policy "admins see reports" on public.reports for select to authenticated using ((select private.is_admin()));
drop policy if exists "admins clear reports" on public.reports;
create policy "admins clear reports" on public.reports for delete to authenticated using ((select private.is_admin()));

-- PDF files: private, PDF only, at most 10 MB, each account in a folder of its own.
-- A PDF can be read by its owner, and by everyone once its song is in the Community.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('papers', 'papers', false, 10485760, array['application/pdf'])
  on conflict (id) do update set public = false, file_size_limit = 10485760, allowed_mime_types = array['application/pdf'];
create or replace function private.shared_paper(path text) returns boolean language sql stable security definer set search_path = '' as
  $$ select exists (select 1 from public.songs where paper = path and community) $$;
grant execute on function private.shared_paper(text) to authenticated;
drop policy if exists "read own or shared papers" on storage.objects;
create policy "read own or shared papers" on storage.objects for select to authenticated
  using (bucket_id = 'papers' and ((storage.foldername(name))[1] = (select auth.uid())::text or private.shared_paper(name)));
drop policy if exists "add own papers" on storage.objects;
create policy "add own papers" on storage.objects for insert to authenticated
  with check (bucket_id = 'papers' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "own papers, or admins" on storage.objects;
create policy "own papers, or admins" on storage.objects for delete to authenticated
  using (bucket_id = 'papers' and ((storage.foldername(name))[1] = (select auth.uid())::text or (select private.is_admin())));
