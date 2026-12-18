# Ardoise

Tasks and notes in one place (PWA). Formerly "Quest Log". See `PLAN.md` for the full roadmap.

- Works on phone and desktop, installable to the iPhone Home Screen
- Offline-first: everything saves on the device first and syncs when you're online
- Real accounts (Supabase), each with fully separate data (row-level security)
- English interface, French dates (lun. 15 déc., 15/12/2026), weeks start on Monday

## What exists so far (phases 1 to 5)
Inbox, Today, Upcoming, Someday, Archive (search + area filter), a time-logging Timer, light/dark theme, undo instead of confirmations.
Areas (coloured) and projects with their own views, free tags, checklists, clickable links in notes, images (shrunk on the device, uploaded when online).
Smart capture (`+` or Ctrl/Cmd+K): `demain 14h`, `lundi prochain`, `le 15`, `25 déc.`, `dans 3 jours`, `#area` or `#tag`, `!` / `!!` / `!!!` priority, `~1h` estimate. Paste several lines to add several tasks. Learned area suggestions. Month date picker.
Lists: sort by date, priority, area, newest or your own order (drag a row; long-press first on touch). Swipe right to complete, left to schedule.
Repeats: daily, weekly on chosen days, monthly, yearly, every N; on a fixed schedule or after completion. Each completion stays in the archive and creates the next one (Undo removes it). Type `tous les lundis`, `chaque mois`, `tous les 3 jours` while capturing.
Calendar: month and week views, coming repeats shown pale, drag a task onto another day.
Calendar feed (owner only): Settings → Calendar feed gives a private `.ics` link for Google/Apple/Outlook (served by `functions/ics/[token].js` on Cloudflare Pages).
Notes: Markdown with a live preview (type `/` for blocks, `[[` to link a note), folders, backlinks, `#tags`, pinned notes, Today's note, templates. Ctrl+O jumps to a note, Ctrl+P lists every command, Alt+N starts a note. A `- [ ]` line becomes a real task with its "Task" button. Import and export plain `.md` files (or a `.zip` with images).
Inbox → Paste a list: one task per line, each line read like quick capture.
Reminders: timed tasks send a notification 10 minutes before (change it per task). Turn notifications on per device in Settings; on iPhone, add Ardoise to the Home Screen first.
Google Calendar (owner account): two-way sync with an "Ardoise" calendar in Settings.
Coming next: MCP access. Order is in `PLAN.md`.

## Code layout
No build step. Native ES modules.

```
index.html          shell
css/app.css         design system (tokens at the top)
js/main.js          entry: shell, events, login, boot
js/store.js         local data + selectors (tasks, sessions, areas, projects, notes, folders)
js/parse.js         smart capture parser (French dates, #area/#tag, !priority, ~estimate)
js/learn.js         on-device area suggestions
js/recur.js         repeat rules (next date, description, RRULE)
js/ics.js           iCalendar text for the feed
functions/ics/      Cloudflare Pages Function serving /ics/<token>.ics
js/remote.js        calls to the ardoise-sync Worker; push subscription
worker/             ardoise-sync Worker: Google Calendar sync + push reminders (cf CLI)
js/images.js        image shrink, IndexedDB cache, upload queue (js/idb.js)
js/sync.js          offline-first sync with Supabase
js/dates.js         French date formatting
js/icons.js         line icons + wordmark
js/theme.js         light/dark
js/timer.js         time log
js/notes/           notes: markdown (md.js), block editor, notes screen, zip import/export
js/ui/palette.js    quick switcher + command palette
js/ui/              views, calendar, sheets (editor, settings), date picker, swipe/drag gestures, toasts, UI state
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

## The ardoise-sync Worker (Google Calendar + reminders)
Lives in `worker/` and deploys with the `cf` CLI (`cloudflare.config.ts`). Secrets are in `worker/.secrets.json` (git-ignored): `WORKER_KEY`, `VAPID_PRIVATE_JWK`, `STATE_SIGNING_KEY`, `GOOGLE_CLIENT_SECRET`.
```
cd worker && npm install
npx cf deploy --secrets-file .secrets.json
```
This machine's Node has no TypeScript support, so run it with the official Node build: `PATH=$(dirname $(npx -y -p node@22 -- node -e "console.log(process.execPath)")):$PATH npx cf deploy --secrets-file .secrets.json`.
After changing `WORKER_KEY`, store its hash: `insert into public.ardoise_worker (id, key_hash) values (1, extensions.digest('<key>', 'sha256')) on conflict (id) do update set key_hash = excluded.key_hash;`

Google OAuth client (once, in Google Cloud with the calendar account): enable the Google Calendar API; OAuth consent screen External, scopes `openid`, `email`, `https://www.googleapis.com/auth/calendar.app.created`, published "In production"; a Web client with redirect URI `https://ardoise-sync.ahmedbenlafqih97.workers.dev/google/callback`. Put the client ID in `cloudflare.config.ts` and the secret in `.secrets.json`, then deploy.

## Try it locally
Leave `config.js` empty for local-only mode (no login, no sync), then serve the folder over http (ES modules do not load from `file://`):
```
py -m http.server 8000
```

## Free-tier notes
Supabase pauses free projects after about a week of no activity (click Restore). Free file storage is shared by all accounts, which matters once images arrive.
