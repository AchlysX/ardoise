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

------------------------------------------------------------------------ reminders, web push, Google Calendar (phase 5)
-- Minutes before a timed task to remind: null = the default (10), -1 = no reminder.
alter table public.tasks add column if not exists remind_min integer;

-- One row per device that allowed notifications. The app writes its own rows.
create table if not exists public.push_subs (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  tz          text not null default 'Europe/Paris',
  ua          text,
  created_at  timestamptz not null default now()
);
alter table public.push_subs enable row level security;
drop policy if exists "push_subs: own rows" on public.push_subs;
create policy "push_subs: own rows" on public.push_subs
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Below: tables only the Worker reaches, through the security-definer functions that check its key.
-- No policies, so the app (anon/authenticated) cannot read or write them directly.
create table if not exists public.ardoise_worker (
  id        int primary key default 1 check (id = 1),
  key_hash  bytea not null
);
alter table public.ardoise_worker enable row level security;

create table if not exists public.push_sent (
  task_id  uuid not null,
  fire_at  timestamptz not null,
  sent_at  timestamptz not null default now(),
  primary key (task_id, fire_at)
);
alter table public.push_sent enable row level security;

create table if not exists public.gcal_links (
  task_id          uuid primary key,
  user_id          uuid not null references auth.users(id) on delete cascade,
  event_id         text not null,
  etag             text,
  task_updated_at  timestamptz not null
);
alter table public.gcal_links enable row level security;

create table if not exists public.ardoise_locks (
  name   text primary key,
  until  timestamptz not null
);
alter table public.ardoise_locks enable row level security;

create or replace function public.w_check(p_key text)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if p_key is null or not exists (select 1 from public.ardoise_worker w where w.key_hash = extensions.digest(p_key, 'sha256')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end $$;

-- A lock that expires by itself: true if taken.
create or replace function public.w_lock(p_key text, p_name text, p_secs int)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare ok boolean;
begin
  perform public.w_check(p_key);
  insert into public.ardoise_locks as l (name, until) values (p_name, now() + make_interval(secs => p_secs))
    on conflict (name) do update set until = excluded.until where l.until < now()
    returning true into ok;
  return coalesce(ok, false);
end $$;

create or replace function public.w_unlock(p_key text, p_name text)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  perform public.w_check(p_key);
  delete from public.ardoise_locks where name = p_name;
end $$;

-- Reminders due now (fired within the last 15 minutes and not sent yet), with the devices to send them to.
create or replace function public.w_reminders(p_key text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare out jsonb;
begin
  perform public.w_check(p_key);
  with tzs as (
    select distinct on (user_id) user_id, tz from public.push_subs order by user_id, created_at desc
  ), due as (
    select t.id, t.user_id, t.title, t.due, t.due_time, coalesce(t.remind_min, 10) as m,
           ((t.due + t.due_time) at time zone z.tz) - make_interval(mins => coalesce(t.remind_min, 10)) as fire_at
    from public.tasks t join tzs z on z.user_id = t.user_id
    where t.due between current_date - 1 and current_date + 2 and t.due_time is not null
      and t.completed_at is null and not t.deleted and not t.someday
      and coalesce(t.remind_min, 10) >= 0
  ), fresh as (
    insert into public.push_sent (task_id, fire_at)
    select d.id, d.fire_at from due d
    where d.fire_at <= now() and d.fire_at > now() - interval '15 minutes'
    on conflict do nothing
    returning task_id, fire_at
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'task', d.id, 'title', d.title, 'time', to_char(d.due_time, 'HH24:MI'), 'min', d.m,
           'subs', (select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
                    from public.push_subs s where s.user_id = d.user_id))), '[]'::jsonb)
    into out
  from fresh f join due d on d.id = f.task_id and d.fire_at = f.fire_at;
  delete from public.push_sent where sent_at < now() - interval '3 days';
  return out;
end $$;

create or replace function public.w_push_subs(p_key text, p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.w_check(p_key);
  return coalesce((select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
                   from public.push_subs s where s.user_id = p_user), '[]'::jsonb);
end $$;

create or replace function public.w_push_gone(p_key text, p_endpoint text)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  perform public.w_check(p_key);
  delete from public.push_subs where endpoint = p_endpoint;
end $$;

create or replace function public.w_is_owner(p_key text, p_user uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.w_check(p_key);
  return exists (select 1 from public.ardoise_owners o where o.user_id = p_user);
end $$;

-- Tasks to send to Google: changed since they were last sent, or dated and never sent.
create or replace function public.w_gcal_changed(p_key text, p_user uuid, p_limit int default 15)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.w_check(p_key);
  return coalesce((select jsonb_agg(x) from (
    select jsonb_build_object('id', t.id, 'title', t.title, 'description', t.description, 'due', t.due,
             'due_time', to_char(t.due_time, 'HH24:MI'), 'estimate_min', t.estimate_min, 'remind_min', t.remind_min,
             'done', t.completed_at is not null, 'deleted', t.deleted, 'someday', t.someday,
             'updated_at', t.updated_at, 'event_id', l.event_id, 'etag', l.etag) as x
    from public.tasks t left join public.gcal_links l on l.task_id = t.id
    where t.user_id = p_user and (
      (l.task_id is not null and t.updated_at > l.task_updated_at)
      or (l.task_id is null and t.due is not null and t.due >= current_date - 7
          and t.completed_at is null and not t.deleted and not t.someday))
    order by t.updated_at
    limit p_limit) q), '[]'::jsonb);
end $$;

create or replace function public.w_gcal_link(p_key text, p_user uuid, p_task uuid, p_event text, p_etag text, p_task_updated timestamptz)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  perform public.w_check(p_key);
  if p_event is null then
    delete from public.gcal_links where task_id = p_task and user_id = p_user;
  else
    insert into public.gcal_links (task_id, user_id, event_id, etag, task_updated_at)
    values (p_task, p_user, p_event, p_etag, p_task_updated)
    on conflict (task_id) do update set event_id = excluded.event_id, etag = excluded.etag, task_updated_at = excluded.task_updated_at
    where public.gcal_links.user_id = p_user;
  end if;
end $$;

-- Links for a batch of Google event ids: { event_id: { task, etag } }.
create or replace function public.w_gcal_by_events(p_key text, p_user uuid, p_events text[])
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.w_check(p_key);
  return coalesce((select jsonb_object_agg(l.event_id, jsonb_build_object('task', l.task_id, 'etag', l.etag))
                   from public.gcal_links l where l.user_id = p_user and l.event_id = any(p_events)), '{}'::jsonb);
end $$;

-- A change made in Google. p_task null = a new event: create the task. p_fields holds only what changed
-- (title, due, due_time, estimate_min). Skipped if the task was edited in Ardoise more recently.
create or replace function public.w_gcal_apply(p_key text, p_user uuid, p_task uuid, p_event text, p_etag text,
                                               p_event_updated timestamptz, p_fields jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare t public.tasks; l public.gcal_links; id uuid := p_task;
begin
  perform public.w_check(p_key);
  if id is null then
    insert into public.tasks (id, user_id, title, due, due_time, estimate_min, source, sort_order)
    values (gen_random_uuid(), p_user, coalesce(nullif(p_fields->>'title', ''), 'Untitled'), (p_fields->>'due')::date,
            (p_fields->>'due_time')::time, (p_fields->>'estimate_min')::int, 'gcal',
            coalesce((select min(sort_order) from public.tasks where user_id = p_user), 0) - 1)
    returning * into t;
  else
    select * into t from public.tasks where tasks.id = p_task and user_id = p_user;
    if not found then return null; end if;
    select * into l from public.gcal_links where task_id = p_task;
    if l.task_id is not null and t.updated_at > l.task_updated_at and t.updated_at > p_event_updated then
      return jsonb_build_object('task', t.id, 'skipped', true);
    end if;
    update public.tasks set
      title = case when p_fields ? 'title' then coalesce(nullif(p_fields->>'title', ''), title) else title end,
      due = case when p_fields ? 'due' then (p_fields->>'due')::date else due end,
      due_time = case when p_fields ? 'due_time' then (p_fields->>'due_time')::time else due_time end,
      estimate_min = case when p_fields ? 'estimate_min' then (p_fields->>'estimate_min')::int else estimate_min end,
      someday = case when p_fields ? 'due' and p_fields->>'due' is not null then false else someday end
    where tasks.id = p_task
    returning * into t;
  end if;
  if p_event is null then
    delete from public.gcal_links where task_id = t.id;
  else
    insert into public.gcal_links (task_id, user_id, event_id, etag, task_updated_at)
    values (t.id, p_user, p_event, p_etag, t.updated_at)
    on conflict (task_id) do update set event_id = excluded.event_id, etag = excluded.etag, task_updated_at = excluded.task_updated_at;
  end if;
  return jsonb_build_object('task', t.id, 'updated_at', t.updated_at);
end $$;

create or replace function public.w_gcal_reset(p_key text, p_user uuid)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  perform public.w_check(p_key);
  delete from public.gcal_links where user_id = p_user;
end $$;

do $$
declare f text;
begin
  foreach f in array array['w_check(text)', 'w_lock(text,text,int)', 'w_unlock(text,text)', 'w_reminders(text)',
    'w_push_subs(text,uuid)', 'w_push_gone(text,text)', 'w_is_owner(text,uuid)', 'w_gcal_changed(text,uuid,int)',
    'w_gcal_link(text,uuid,uuid,text,text,timestamptz)', 'w_gcal_by_events(text,uuid,text[])',
    'w_gcal_apply(text,uuid,uuid,text,text,timestamptz,jsonb)', 'w_gcal_reset(text,uuid)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;
-- The Worker's key: generated at deploy time; only its SHA-256 is stored here:
--   insert into public.ardoise_worker (id, key_hash) values (1, extensions.digest('<key>', 'sha256'))
--   on conflict (id) do update set key_hash = excluded.key_hash;
