-- Musia Lab: lets several devices record a test together. Run once in Supabase (SQL Editor > New query > Run).
-- It can be run again without harm.
--
-- A session is known only by its code, which the laptop makes up (8 random letters and digits). Devices join with
-- that code. Nobody can list sessions or devices: everything goes through the functions below, which need the
-- code. Recordings wait in the private "lab" storage bucket only until the laptop has fetched them, then the
-- laptop deletes them. Sessions older than a day are cleared away, and their recordings can no longer be read.

create table if not exists public.lab_sessions (
  code text primary key check (char_length(code) between 8 and 40),
  created timestamptz not null default now(),
  state text not null default 'waiting' check (state in ('waiting', 'recording', 'stop', 'done')),
  step int not null default -1,
  piece text,
  updated timestamptz not null default now()
);
create table if not exists public.lab_devices (
  id uuid primary key default gen_random_uuid(),
  code text not null references public.lab_sessions on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  info jsonb check (pg_column_size(info) < 20000),
  state text not null default 'ready' check (char_length(state) <= 40),
  level real,
  files jsonb not null default '[]' check (pg_column_size(files) < 20000),
  seen timestamptz not null default now()
);
alter table public.lab_sessions enable row level security;
alter table public.lab_devices enable row level security;
-- No policies: the tables can only be reached through the functions

create or replace function public.lab_code_ok(p_code text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from lab_sessions where code = p_code and created > now() - interval '1 day');
$$;

create or replace function public.lab_create(p_code text) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from lab_sessions where created < now() - interval '1 day';
  insert into lab_sessions (code) values (p_code);
end $$;

create or replace function public.lab_join(p_code text, p_name text, p_info jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if not lab_code_ok(p_code) then raise exception 'No test with that code'; end if;
  if (select count(*) from lab_devices where code = p_code) >= 20 then raise exception 'Too many devices'; end if;
  insert into lab_devices (code, name, info) values (p_code, p_name, p_info) returning id into v;
  return v;
end $$;

-- A device says how it is doing and gets the session and everyone in it back
create or replace function public.lab_poll(p_code text, p_device uuid default null, p_state text default null, p_level real default null, p_files jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not lab_code_ok(p_code) then raise exception 'No test with that code'; end if;
  if p_device is not null then
    update lab_devices set seen = now(), state = coalesce(p_state, state), level = coalesce(p_level, level), files = coalesce(p_files, files)
      where id = p_device and code = p_code;
  end if;
  return (select jsonb_build_object(
    'session', (select to_jsonb(s) - 'code' from lab_sessions s where s.code = p_code),
    'devices', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'state', d.state, 'level', d.level, 'files', d.files, 'ago', extract(epoch from now() - d.seen)) order by d.name)
      from lab_devices d where d.code = p_code), '[]'::jsonb),
    'now', extract(epoch from now())));
end $$;

create or replace function public.lab_set(p_code text, p_state text, p_step int, p_piece text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update lab_sessions set state = p_state, step = p_step, piece = p_piece, updated = now() where code = p_code;
  if not found then raise exception 'No test with that code'; end if;
end $$;

create or replace function public.lab_leave(p_code text, p_device uuid) returns void
language sql security definer set search_path = public as $$
  delete from lab_devices where id = p_device and code = p_code;
$$;

create or replace function public.lab_end(p_code text) returns void
language sql security definer set search_path = public as $$
  delete from lab_sessions where code = p_code;
$$;

revoke all on function public.lab_create(text), public.lab_join(text, text, jsonb), public.lab_poll(text, uuid, text, real, jsonb),
  public.lab_set(text, text, int, text), public.lab_leave(text, uuid), public.lab_end(text), public.lab_code_ok(text) from public;
grant execute on function public.lab_create(text), public.lab_join(text, text, jsonb), public.lab_poll(text, uuid, text, real, jsonb),
  public.lab_set(text, text, int, text), public.lab_leave(text, uuid), public.lab_end(text), public.lab_code_ok(text) to anon, authenticated;

-- The bucket for recordings on their way to the laptop: private, files up to 50 MB
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lab', 'lab', false, 52428800, array['audio/wav'])
on conflict (id) do update set public = false, file_size_limit = 52428800, allowed_mime_types = array['audio/wav'];

drop policy if exists "lab upload" on storage.objects;
drop policy if exists "lab read" on storage.objects;
drop policy if exists "lab delete" on storage.objects;
create policy "lab upload" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'lab' and public.lab_code_ok((storage.foldername(name))[1]));
create policy "lab read" on storage.objects for select to anon, authenticated
  using (bucket_id = 'lab' and public.lab_code_ok((storage.foldername(name))[1]));
create policy "lab delete" on storage.objects for delete to anon, authenticated
  using (bucket_id = 'lab' and public.lab_code_ok((storage.foldername(name))[1]));
