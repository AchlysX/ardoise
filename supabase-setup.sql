-- Ardoise database schema.
-- Run this in Supabase: Dashboard -> SQL Editor -> New query -> paste -> Run.
-- Safe on a fresh project AND on the existing Quest Log database: it only adds things, it never drops data.
-- Re-running it is harmless.

------------------------------------------------------------------------ tables

create table if not exists public.tasks (
  id            uuid primary key,
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title         text not null,
  due           date,
  created_at    timestamptz not null default now(),
  completed_at  timestamptz,
  deleted       boolean not null default false,
  updated_at    timestamptz not null default now()
);

create table if not exists public.sessions (
  id          uuid primary key,
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  minutes     integer not null,
  task_id     uuid,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.areas (
  id          uuid primary key,
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name        text not null,
  color       text not null default 'terracotta',
  sort_order  double precision not null default 0,
  deleted     boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.projects (
  id            uuid primary key,
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  area_id       uuid,
  name          text not null,
  notes         text not null default '',
  completed_at  timestamptz,
  deleted       boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

------------------------------------------------------------------------ new task columns

alter table public.tasks add column if not exists description   text             not null default '';
alter table public.tasks add column if not exists checklist     jsonb            not null default '[]'::jsonb;
alter table public.tasks add column if not exists tags          text[]           not null default '{}';
alter table public.tasks add column if not exists priority      smallint         not null default 0;
alter table public.tasks add column if not exists estimate_min  integer;
alter table public.tasks add column if not exists due_time      time;
alter table public.tasks add column if not exists area_id       uuid;
alter table public.tasks add column if not exists project_id    uuid;
alter table public.tasks add column if not exists recurrence    jsonb;
alter table public.tasks add column if not exists source        text;
alter table public.tasks add column if not exists someday       boolean          not null default false;
alter table public.tasks add column if not exists sort_order    double precision not null default 0;
alter table public.tasks add column if not exists images        jsonb            not null default '[]'::jsonb;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'tasks_priority_range') then
    alter table public.tasks add constraint tasks_priority_range check (priority between 0 and 3);
  end if;
end $$;

------------------------------------------------------------------------ carry over from Quest Log
-- The old game columns (size, xp, boss_date, boss_win) and sessions.xp are kept so nothing is lost,
-- but Ardoise no longer uses them. Old rows get a time estimate from their old size.

do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'tasks' and column_name = 'size') then
    alter table public.tasks alter column size drop not null;
    alter table public.tasks alter column size drop default;
    update public.tasks
       set estimate_min = case size when 'S' then 15 when 'M' then 60 when 'L' then 240 end
     where estimate_min is null and size is not null;
  end if;
end $$;

------------------------------------------------------------------------ indexes + updated_at

create index if not exists tasks_user_updated_idx    on public.tasks    (user_id, updated_at);
create index if not exists sessions_user_updated_idx on public.sessions (user_id, updated_at);
create index if not exists areas_user_updated_idx    on public.areas    (user_id, updated_at);
create index if not exists projects_user_updated_idx on public.projects (user_id, updated_at);

-- The server stamps updated_at on every write; the app uses it as its sync cursor.
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists tasks_set_updated_at on public.tasks;
create trigger tasks_set_updated_at before insert or update on public.tasks
  for each row execute function public.set_updated_at();

drop trigger if exists sessions_set_updated_at on public.sessions;
create trigger sessions_set_updated_at before insert or update on public.sessions
  for each row execute function public.set_updated_at();

drop trigger if exists areas_set_updated_at on public.areas;
create trigger areas_set_updated_at before insert or update on public.areas
  for each row execute function public.set_updated_at();

drop trigger if exists projects_set_updated_at on public.projects;
create trigger projects_set_updated_at before insert or update on public.projects
  for each row execute function public.set_updated_at();

------------------------------------------------------------------------ row-level security
-- Every account can only ever see and change its own rows (this is what keeps guests separate).

alter table public.tasks    enable row level security;
alter table public.sessions enable row level security;
alter table public.areas    enable row level security;
alter table public.projects enable row level security;

drop policy if exists "tasks: own rows" on public.tasks;
create policy "tasks: own rows" on public.tasks
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "sessions: own rows" on public.sessions;
create policy "sessions: own rows" on public.sessions
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "areas: own rows" on public.areas;
create policy "areas: own rows" on public.areas
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "projects: own rows" on public.projects;
create policy "projects: own rows" on public.projects
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

------------------------------------------------------------------------ task images (phase 2)
-- Private bucket. Each account can only read, add and remove files in its own folder (<user id>/...).
-- Every account is capped at 50 MB of images, except accounts listed in storage_quota with max_bytes = null.
-- To lift the cap on your own (owner) account, run once, with your login email:
--   insert into public.storage_quota (user_id, max_bytes)
--   select id, null from auth.users where email = 'you@example.com'
--   on conflict (user_id) do update set max_bytes = excluded.max_bytes;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('task-images', 'task-images', false, 5242880, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

create table if not exists public.storage_quota (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  max_bytes  bigint            -- null = no cap
);
alter table public.storage_quota enable row level security;
drop policy if exists "storage_quota: read own" on public.storage_quota;
create policy "storage_quota: read own" on public.storage_quota
  for select to authenticated using (user_id = auth.uid());
-- No insert/update policy on purpose: only the owner changes quotas, from the SQL editor.

-- Bytes used and the cap for the signed-in account. The app shows it in Settings.
create or replace function public.image_storage()
returns table (used_bytes bigint, max_bytes bigint)
language sql stable security definer set search_path = '' as $$
  select
    coalesce((select sum((o.metadata->>'size')::bigint) from storage.objects o
              where o.bucket_id = 'task-images' and (storage.foldername(o.name))[1] = auth.uid()::text), 0)::bigint,
    case when q.user_id is null then 52428800::bigint else q.max_bytes end
  from (select 1) one
  left join public.storage_quota q on q.user_id = auth.uid();
$$;
revoke all on function public.image_storage() from public, anon;
grant execute on function public.image_storage() to authenticated;

create or replace function public.image_storage_ok()
returns boolean
language sql stable security definer set search_path = '' as $$
  select s.max_bytes is null or s.used_bytes < s.max_bytes from public.image_storage() s;
$$;
revoke all on function public.image_storage_ok() from public, anon;
grant execute on function public.image_storage_ok() to authenticated;

drop policy if exists "task-images: read own" on storage.objects;
create policy "task-images: read own" on storage.objects
  for select to authenticated
  using (bucket_id = 'task-images' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "task-images: add own" on storage.objects;
create policy "task-images: add own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'task-images' and (storage.foldername(name))[1] = auth.uid()::text and public.image_storage_ok());

drop policy if exists "task-images: remove own" on storage.objects;
create policy "task-images: remove own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'task-images' and (storage.foldername(name))[1] = auth.uid()::text);

------------------------------------------------------------------------ owner + calendar feed (phase 3)
-- Owner-only features (calendar feed now; Google sync and MCP later) check this table.
-- Add the owner once:  insert into public.ardoise_owners (user_id) select id from auth.users where email = 'you@example.com' on conflict do nothing;
create table if not exists public.ardoise_owners (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.ardoise_owners enable row level security;
drop policy if exists "ardoise_owners: read own" on public.ardoise_owners;
create policy "ardoise_owners: read own" on public.ardoise_owners
  for select to authenticated using (user_id = auth.uid());

-- One secret feed link per owner. Not readable through the API: only the functions below touch it.
create table if not exists public.ics_feeds (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  token       text not null unique,
  tz          text not null default 'Europe/Paris',
  created_at  timestamptz not null default now()
);
alter table public.ics_feeds enable row level security;

create or replace function public.ics_feed_status()
returns json language sql stable security definer set search_path = '' as $$
  select json_build_object(
    'owner', exists (select 1 from public.ardoise_owners o where o.user_id = auth.uid()),
    'token', (select f.token from public.ics_feeds f where f.user_id = auth.uid()));
$$;

-- Creates the link, or replaces it (the old link stops working).
create or replace function public.ics_feed_create(p_tz text default 'Europe/Paris')
returns text language plpgsql volatile security definer set search_path = '' as $$
declare t text;
begin
  if not exists (select 1 from public.ardoise_owners o where o.user_id = auth.uid()) then
    raise exception 'The calendar feed is only available on the owner account';
  end if;
  t := translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/=', '-_');
  insert into public.ics_feeds (user_id, token, tz) values (auth.uid(), t, coalesce(nullif(p_tz, ''), 'Europe/Paris'))
  on conflict (user_id) do update set token = excluded.token, tz = excluded.tz, created_at = now();
  return t;
end;
$$;

create or replace function public.ics_feed_delete()
returns void language sql volatile security definer set search_path = '' as $$
  delete from public.ics_feeds where user_id = auth.uid();
$$;

-- Called by the Cloudflare function with the anon key. Returns null for an unknown token.
create or replace function public.ics_feed(p_token text)
returns json language sql stable security definer set search_path = '' as $$
  select json_build_object('tz', f.tz, 'tasks', coalesce((
    select json_agg(json_build_object(
      'id', t.id, 'title', t.title, 'description', t.description, 'due', t.due, 'due_time', t.due_time,
      'estimate_min', t.estimate_min, 'recurrence', t.recurrence, 'checklist', t.checklist, 'priority', t.priority,
      'updated_at', t.updated_at, 'area', a.name) order by t.due, t.due_time)
    from public.tasks t left join public.areas a on a.id = t.area_id and not a.deleted
    where t.user_id = f.user_id and not t.deleted and t.completed_at is null and t.due is not null
      and t.due >= current_date - 60), '[]'::json))
  from public.ics_feeds f where f.token = p_token and length(p_token) >= 24;
$$;

revoke all on function public.ics_feed_status() from public, anon;
revoke all on function public.ics_feed_create(text) from public, anon;
revoke all on function public.ics_feed_delete() from public, anon;
revoke all on function public.ics_feed(text) from public;
grant execute on function public.ics_feed_status() to authenticated;
grant execute on function public.ics_feed_create(text) to authenticated;
grant execute on function public.ics_feed_delete() to authenticated;
grant execute on function public.ics_feed(text) to anon, authenticated;

------------------------------------------------------------------------ notes (phase 4)
create table if not exists public.folders (
  id          uuid primary key,
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name        text not null,
  parent_id   uuid,
  deleted     boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.notes (
  id          uuid primary key,
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title       text not null default '',
  body        text not null default '',
  folder_id   uuid,
  pinned      boolean not null default false,
  daily       date,
  template    boolean not null default false,
  images      jsonb not null default '[]'::jsonb,
  edited_at   timestamptz,
  deleted     boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists folders_user_updated_idx on public.folders (user_id, updated_at);
create index if not exists notes_user_updated_idx   on public.notes   (user_id, updated_at);

drop trigger if exists folders_set_updated_at on public.folders;
create trigger folders_set_updated_at before insert or update on public.folders
  for each row execute function public.set_updated_at();
drop trigger if exists notes_set_updated_at on public.notes;
create trigger notes_set_updated_at before insert or update on public.notes
  for each row execute function public.set_updated_at();

alter table public.folders enable row level security;
alter table public.notes   enable row level security;
drop policy if exists "folders: own rows" on public.folders;
create policy "folders: own rows" on public.folders
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "notes: own rows" on public.notes;
create policy "notes: own rows" on public.notes
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
