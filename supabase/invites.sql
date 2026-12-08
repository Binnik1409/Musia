-- Musia is for invited people only. Run once in Supabase (SQL Editor > New query > paste > Run); it can be run again.
-- A new account needs an invitation code. The admin makes codes in the app, under the account button.
-- The check is made by the database itself when the account is created, so it can't be skipped.

create table if not exists public.invites (
  code text primary key,
  uses_left int not null default 1 check (uses_left >= 0),
  expires timestamptz not null default now() + interval '30 days',
  made_by uuid references auth.users on delete set null,
  made timestamptz not null default now()
);
alter table public.invites enable row level security;
revoke all on public.invites from anon, authenticated;

-- Replaces the one in app.sql: a new account must bring a valid invitation, except anonymous ones (used by Musia Lab)
create or replace function private.new_profile() returns trigger language plpgsql security definer set search_path = '' as $$
declare inv public.invites;
begin
  if new.is_anonymous then return new; end if;
  update public.invites set uses_left = uses_left - 1
    where code = upper(regexp_replace(coalesce(new.raw_user_meta_data ->> 'invite', ''), '[^A-Za-z0-9]', '', 'g'))
      and uses_left > 0 and expires > now()
    returning * into inv;
  if inv.code is null and exists (select 1 from public.profiles) then
    raise exception 'invitation not valid' using errcode = 'P0001';
  end if;
  insert into public.profiles (user_id, name, admin)
    values (new.id, left(trim(coalesce(new.raw_user_meta_data ->> 'name', '')), 40), not exists (select 1 from public.profiles where admin))
    on conflict (user_id) do nothing;
  return new;
end $$;
drop trigger if exists musia_new_profile on auth.users;
create trigger musia_new_profile after insert on auth.users for each row execute function private.new_profile();

-- Admins make codes. uses: how many people may join with it.
create or replace function public.make_invite(uses int default 1) returns text
language plpgsql security definer set search_path = '' as $$
declare made text := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
begin
  if not private.is_admin() then raise exception 'admins only'; end if;
  insert into public.invites (code, uses_left, made_by) values (made, greatest(1, least(uses, 50)), auth.uid());
  return made;
end $$;
revoke execute on function public.make_invite(int) from public, anon;
grant execute on function public.make_invite(int) to authenticated;
