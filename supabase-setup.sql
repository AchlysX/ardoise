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
