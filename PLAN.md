# Ardoise: plan (draft, nothing built yet)

Rebrand and rebuild of Quest Log. Decisions below were settled in the grilling rounds.

## Principles
- Serious productivity tool: no XP, levels, badges, bosses, streaks, confetti or sounds.
- Static PWA, vanilla JS split into modules (no framework, no build step), Supabase, Cloudflare Pages.
- Offline-first with sync, as today.
- Work on branch `ardoise`; commit per phase; nothing pushed or deployed without the owner's go-ahead.
- Domain moves to `ardoise.benlafqih.com`.
- Interface in English, dates in French (15/12/2026, "lun. 15 déc.", week starts Monday), natural-language date parsing ("demain 14h", "lundi prochain").

## Accounts
- Real accounts with row-level security; sign-up stays closed, the owner creates accounts.
- Guests get tasks and notes only. Google sync, MCP, `.ics` feed and push belong to the owner's account.
- Cap image storage per guest (Supabase free storage is shared).

## Design system
- Light by default, dark follows the system (true slate grey, not purple-navy).
- Warm paper and ink neutrals. No gradients, no glass cards, no emoji, no icon-in-rounded-square.
- Blur only on top bar, tab bar and sheet backdrops.
- Fonts (self-hosted): Instrument Sans (UI), Newsreader (note body), a monospace (code). Times New Roman for the wordmark and large titles.
- Four accents, one per section: Tasks terracotta, Notes ink blue, Calendar forest green, Reminders ochre (to confirm). Graphite stays as the neutral UI chrome. The same colours form the palette for area colours.
- Soft glow allowed only in the section accent, on active and focus states, one glowing element at a time.
- Motion: iOS-like interruptible springs, drag-to-dismiss bottom sheets, row-expands-into-detail transition, swipe right to complete, swipe left to schedule, smooth reordering. Respects "reduce motion". No animation library.
- Logo: lowercase "ardoise" wordmark with one chalk underline; app icon is a chalk "a" on dark slate. Three SVG variants to choose from.
- Layout: desktop three panes (sidebar / list / detail); phone one column with bottom bar (Today, Inbox, Calendar, Notes) and a "+" capture button.
- Icons: one consistent line set, always paired with text labels where space allows.

## Tasks
- Fields: title, description, checklist (subtasks), links (clickable), images, area, project, tags, priority (4 levels), time estimate (15 min / 1 h / half day), date and time, recurrence, source (for later integrations).
- Areas (coloured, one per task), optional projects, free tags.
- Views: Inbox, Today, Upcoming, Calendar, Someday, Archive.
- Sorting: date, priority, area, created, manual drag.
- Capture: one smart input (`+` on phone, Ctrl+K on desktop). "appeler le dentiste demain 14h #santé !" fills title, date, time, area, priority live with fixable chips. Multi-line paste creates several tasks.
- Date picker with quick buttons (today, tomorrow, next Monday).
- Auto-categorize: local learned keyword rules from past tasks, shown as a suggestion chip.
- Recurrence: daily, weekly (chosen weekdays), monthly, yearly, every N days; fixed schedule or "after completion". Each occurrence is completed and kept separately.
- Overdue is shown as "reschedule?", not as a red pile.
- Archive: every completed task, searchable by text, area and date, with restore. Never hard-deleted unless the owner empties it.
- Focus timer: plain timer per task, logs time spent, no rewards.
- Weekly review page: inbox, stale tasks, next week.
- "Now" suggestion: what to do given date, priority, estimate and free time.

## Notes
- Markdown underneath, live-preview editor, Notion-style `/` menu (headings, toggles, callouts, tables, quotes), drag handles.
- Nested folders, `[[wiki links]]` with autocomplete, backlinks, `#tags`, pinned notes, full-text search.
- Daily notes and templates, quick switcher (Ctrl+O), command palette (Ctrl+P), keyboard shortcuts.
- Embeds `![[note]]`, pasted images.
- `- [ ]` checkboxes can be promoted to real tasks; an inbox for pasting a pile of reminders and splitting each line into a task.
- Import and export of `.md` files as zip. Graph view late. No plugins, no canvas, no databases.

## Integrations
- Google Calendar, two-way, via OAuth on ahmed.benlafqih.pro@gmail.com. A Cloudflare Worker holds the tokens. Google drops refresh tokens after 7 days in "Testing" mode, so the OAuth app must be set to "In production" (unverified, personal use).
- Read-only `.ics` feed for other calendar apps.
- Reminders: Google Calendar notifications for timed tasks; web push (installed iPhone PWA, iOS 16.4+) via a Worker cron for the rest. Telegram bot is the fallback if push is flaky.
- MCP server on a Cloudflare Worker, behind a login, revocable token, read and write: `get_today`, `list_tasks`, `add_task`, `search_notes`, and so on, so Claude can answer "what do I do now?" from the owner's data.
- Generic API hook and `source` field for the owner's other apps; specific integrations later, once those apps are final.

## Phases
1. Rebrand, split code into modules, new schema, migrate existing tasks (size becomes estimate; XP columns dropped).
2. Tasks: details, checklists, links, images, areas, projects, tags, French dates, sorting, archive, smart capture.
3. Recurrence, calendar views, `.ics` feed.
4. Notes.
5. Google Calendar sync, web push.
6. MCP server and the "now" logic.
7. Graph view and polish.

## Open items
- Confirm the Reminders accent (ochre).
- Cloudflare free plan (checked 2026-12-18): 100 Workers per account (4 used before Ardoise), 5 cron triggers per account, 10 ms CPU per request, 50 subrequests per invocation, 100k requests a day; KV 1,000 writes a day.
- Supabase free plan has 2 active projects; Ardoise may need a slot the owner's other apps already use.
- Research on productivity methods was mostly vendor content; the review and "plan my day" features are design judgement, not proven.

## Status (updated 2026-12-18)
- Phase 1 is DONE and committed on branch `ardoise`: rebrand, ES-module split, design system, Inbox/Today/Upcoming/Someday/Archive, quick capture, task editor (notes, date, time, priority, estimate), timer as time log, schema migration SQL.
- 2026-12-18: Ardoise replaced Quest Log in production. `main` was fast-forwarded to `ardoise` (7956953) and serves the site. The old app is kept on branch `quest-log-legacy` (b6738aa; preview at quest-log-legacy.quest-task-manager.pages.dev). Work continues on `ardoise`; `main` moves only with the owner's go-ahead. Old game columns (size, xp, boss_date, boss_win, sessions.xp) are still in the database; drop them later, after the owner confirms nothing is missing.
- The owner has not yet chosen a logo (options in `design/logo-options.html`; the app uses option A).
- Resolved: Reminders accent is ochre. Reuse the existing Supabase project. Guests keep tasks and notes only.
- Phase 2 is DONE on branch `ardoise` (local only, verified in desktop Chrome and a 390px frame): areas, projects, tags, checklists, clickable links, images (Supabase Storage bucket `task-images`, 50 MB cap per account unless listed in `storage_quota`), smart capture, learned area suggestions, month date picker, sort by area/manual, drag-to-reorder, swipe gestures.
- Defaults chosen in phase 2 (change if wanted): `#word` sets the area when it matches one, otherwise a tag; `!` low, `!!` medium, `!!!` high; the owner's image cap is lifted by the commented SQL at the end of `supabase-setup.sql`.
- 2026-12-18: `supabase-setup.sql` (phases 1+2) has been run on the live project `aonhmzowzbpzpnxpbgfg`; the 49 existing tasks got estimates. The owner account (ahmed@benlafqih.com) has no image cap. RLS, quota functions and the new columns were checked as the test user in a rolled-back transaction. The app's login → sync → image upload path has not been exercised in a browser (needs the owner's password).
- That database is shared with other apps (`profiles`, `progress`, `cyberpath_*`, ...): never drop or rename anything not Ardoise's.
- Phase 3 is DONE on branch `ardoise` (verified in desktop Chrome and a 390px frame; SQL applied to the live project): recurrence (fixed or after completion, history per series, undo removes the spawned occurrence), repeat phrases in capture, Calendar month/week views with projected repeats and drag-to-day, `.ics` feed via a Cloudflare Pages Function (`functions/ics/[token].js`) and owner-only SQL functions. The owner is listed in `public.ardoise_owners` (used later for Google sync and MCP too).
- Feed caveats: it only works once deployed to Cloudflare Pages (the function is not run by a static server); calendar apps refresh subscribed feeds on their own schedule (Google: up to ~12-24 h).
- Known limit: completing the same recurring task on two offline devices creates two next occurrences.
- Phase 4 is DONE on branch `ardoise` (verified in desktop Chrome and a 390px frame, local-only mode; `notes` and `folders` tables applied to the live project and checked with RLS as the test user, rolled back): block live-preview Markdown editor (`/` menu, `[[` autocomplete, drag handles, callouts and toggles, tables, code), nested folders, backlinks, `#tags` search, pinned notes, daily note (Journal folder; a template named "Daily" is used if present), templates with `{{date}}` `{{time}}` `{{title}}`, renaming a note updates `[[links]]`, quick switcher (Ctrl+O), command palette (Ctrl+P), Alt+N new note, checkbox → task (linked: ticking either side completes the task), "turn unticked checkboxes into tasks", Inbox → "Paste a list", `.md`/`.zip` import and export with images in `attachments/` (Obsidian-readable).
- Decisions taken in phase 4 (change if wanted): tab bar is Inbox, Today, Calendar, Notes, More (Upcoming moved into More; still in the desktop sidebar). A sync change arriving while you type is merged block by block (your block wins); if blocks were added or removed on both sides, last write wins for the whole note. Deleting a folder keeps its notes (they move up a level).
- Phase 5 is built on branch `ardoise`: Worker `ardoise-sync` (in `worker/`, deployed with `cf deploy` at https://ardoise-sync.ahmedbenlafqih97.workers.dev, cron every minute), KV namespace for Google tokens, SQL applied to the live project (tasks.remind_min, push_subs, gcal_links, push_sent, ardoise_locks, ardoise_worker and the `w_*` functions).
- Decisions (owner, 2026-12-18): sync with a dedicated "Ardoise" Google calendar (scope `calendar.app.created`, so Ardoise never sees other calendars); timed tasks remind 10 min before by default (per task: none, at time, 10/30 min, 1 h).
- Design: the Worker has no Supabase master key. It holds a random key whose SHA-256 is in `ardoise_worker`; the `w_*` security-definer functions refuse anything else. Google event ids are derived from task ids, so retries cannot duplicate events.
- Sync rules: dated open tasks (from 7 days ago on) become events; completed, deleted, undated or someday tasks leave Google. Moving or renaming an event in Google updates the task; a new event becomes a task; deleting an event unschedules its task (back to Inbox). Repeating events made in Google are not imported, and a repeating task appears in Google one occurrence at a time. A conflicting edit goes to whichever side changed last. Editing a task in Ardoise rewrites its Google event (fields added in Google, such as a location, are dropped).
- Verified: push encryption checked against the `http_ece` reference library; reminder pipeline (cron → SQL → encrypt → send → expired device removed) on the live Worker with the test account; sync logic in 10 scenarios against the live SQL with a simulated Google API; Worker auth and CORS. Not verified yet: the real Google OAuth flow and a real notification on the iPhone (need the owner's Google OAuth client and an installed preview).
- To finish phase 5: owner creates the Google OAuth client (see README), then test on the preview deploy.
- 2026-12-18: GitHub repo renamed to `AchlysX/ardoise`; the owner renamed the Pages project to `ardoise` with custom domain https://ardoise.benlafqih.com (quests.benlafqih.com removed). Preview URLs keep the old `quest-task-manager.pages.dev` subdomain (Cloudflare cannot change it). The Worker allows the new domain.
- Next: phase 6 (MCP server on a Worker).
- Known gaps in phase 1: no swipe gestures, no drag reorder, date entry is chips plus a native picker (no typed parsing), no areas/projects UI yet (tables exist), `linear()` spring easing and iPhone Safari not tested on a real device.
