# Ardoise

Tasks and notes in one place (PWA). Formerly "Quest Log". See `PLAN.md` for the full roadmap.

- Works on phone and desktop, installable to the iPhone Home Screen
- Offline-first: everything saves on the device first and syncs when you're online
- Real accounts (Supabase), each with fully separate data (row-level security)
- English interface, French dates (lun. 15 déc., 15/12/2026), weeks start on Monday

## What exists so far (phase 1)
Inbox, Today, Upcoming, Someday, Archive, a time-logging Timer, quick capture (`+` or Ctrl/Cmd+K), a task editor (notes, date, time, priority, estimate), undo instead of confirmations, light/dark theme.
Coming next: areas/projects/tags, checklists, links, images, smart date entry, recurrence, calendar, notes, Google Calendar sync, MCP access. Order is in `PLAN.md`.

## Code layout
No build step. Native ES modules.

```
index.html          shell
css/app.css         design system (tokens at the top)
js/main.js          entry: shell, events, login, boot
js/store.js         local data + selectors (tasks, sessions, areas, projects)
js/sync.js          offline-first sync with Supabase
js/dates.js         French date formatting
js/icons.js         line icons + wordmark
js/theme.js         light/dark
js/timer.js         time log
js/ui/              views, sheets (editor, settings), toasts, UI state
vendor/fonts/       Instrument Sans, Newsreader, JetBrains Mono (self-hosted, OFL)
supabase-setup.sql  database schema (idempotent)
design/             logo options
```

## Database: run this before using the new version
Supabase dashboard → **SQL Editor → New query**, paste all of `supabase-setup.sql`, **Run**.
It is safe on your existing Quest Log database: it only adds tables and columns, keeps the old game columns untouched, and turns each old quest's size into a time estimate (Quick 15 min, Solid 1 h, Heavy 4 h). Until it has run, the app shows a "database is not migrated yet" sync error.

## Setup from scratch
1. Create a Supabase project, run `supabase-setup.sql`.
2. Authentication → Users → create accounts (tick Auto Confirm). Turn **off** "Allow new users to sign up" so only accounts you create can log in. Guests are just more accounts.
3. Put the Project URL and the anon/publishable key in `config.js`. Never use a `service_role` key.
4. Deploy on Cloudflare Pages (no build command, output directory `/`).

## Updating
Edit, **bump `VERSION` in `sw.js`** (and add new files to its `CORE` list), push. Installed apps pick up the new version on the second open.

## Try it locally
Leave `config.js` empty for local-only mode (no login, no sync), then serve the folder over http (ES modules do not load from `file://`):
```
py -m http.server 8000
```

## Free-tier notes
Supabase pauses free projects after about a week of no activity (click Restore). Free file storage is shared by all accounts, which matters once images arrive.
