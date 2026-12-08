-- Swaralipi database. Run once in Supabase → SQL Editor → New query → Run.
-- One row per teacher. The full timetable (with private notes) is readable only by its owner.
-- A separate, already-cleaned public copy is exposed only through a revocable share token.

create table if not exists public.timetables (
  owner_id      uuid primary key references auth.users(id) on delete cascade,
  data          jsonb not null default '{}'::jsonb,   -- full timetable: classes, students, notes, attendance
  public_data   jsonb,                                -- cleaned copy: no remarks, phone numbers, locations, attendance
  share_token   text unique,
  share_enabled boolean not null default false,
  updated_at    timestamptz not null default now()
);

alter table public.timetables enable row level security;

-- Owner-only access. No policy grants anything to anonymous visitors.
drop policy if exists "owner reads"   on public.timetables;
drop policy if exists "owner inserts" on public.timetables;
drop policy if exists "owner updates" on public.timetables;
create policy "owner reads"   on public.timetables for select using (auth.uid() = owner_id);
create policy "owner inserts" on public.timetables for insert with check (auth.uid() = owner_id);
create policy "owner updates" on public.timetables for update using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

-- Public, read-only view by token. Returns ONLY the cleaned copy, and only while sharing is on.
create or replace function public.get_public_timetable(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select public_data
  from public.timetables
  where share_enabled
    and share_token is not null
    and length(p_token) >= 16
    and share_token = p_token
  limit 1;
$$;

revoke all on function public.get_public_timetable(text) from public;
grant execute on function public.get_public_timetable(text) to anon, authenticated;
