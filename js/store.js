/* Local data store. Every change is saved on the device first, then pushed by sync.js.
   Tables: tasks, sessions (focus time log), areas, projects. */
import { LS, uid } from './util.js';
import { today } from './dates.js';
import { normalize, nextDue } from './recur.js';

export const TABLES = ['areas', 'projects', 'folders', 'tasks', 'sessions', 'notes']; // parents first

export const state = { user: null, db: null, timer: null };

/* ---- tiny event bus: 'change' re-renders the UI, 'commit' tells sync there is something to push */
const subs = { change: new Set(), commit: new Set() };
export const on = (ev, fn) => subs[ev].add(fn);
const emit = (ev) => subs[ev].forEach((f) => f());

/* ---- records */
const TASK_DEFAULTS = () => ({
  description: '', checklist: [], tags: [], priority: 0, estimate_min: null, due: null, due_time: null,
  area_id: null, project_id: null, recurrence: null, source: null, someday: false, sort_order: 0,
  completed_at: null, deleted: false, images: [], remind_min: null,
});
const LEGACY_SIZE_MIN = { S: 15, M: 60, L: 240 };

/** Fill in any field an older record (or an un-migrated server row) does not have. Never marks it dirty. */
export function ensureTask(t) {
  const d = TASK_DEFAULTS();
  for (const k in d) if (t[k] === undefined || t[k] === null && d[k] !== null) t[k] = d[k];
  if (t.due_time && t.due_time.length > 5) t.due_time = t.due_time.slice(0, 5); // Postgres returns HH:MM:SS
  if (t.estimate_min == null && t.size && LEGACY_SIZE_MIN[t.size]) t.estimate_min = LEGACY_SIZE_MIN[t.size];
  return t;
}

const emptyDb = () => ({ tasks: {}, sessions: {}, areas: {}, projects: {}, folders: {}, notes: {}, cursor: {} });

const NOTE_DEFAULTS = () => ({ title: '', body: '', folder_id: null, pinned: false, daily: null, template: false, images: [], deleted: false });
export function ensureNote(n) {
  const d = NOTE_DEFAULTS();
  for (const k in d) if (n[k] === undefined || n[k] === null && d[k] !== null) n[k] = d[k];
  return n;
}

const dataKey = () => 'ardoise:data:' + state.user.id;
const timerKey = () => 'ardoise:timer:' + state.user.id;

export function load(user) {
  state.user = user;
  let d = LS.get(dataKey());
  if (!d) {
    // Carry over data saved by the old "Quest Log" app on this device (unsynced changes keep their dirty flag).
    d = LS.get('quest:data:' + user.id);
  }
  state.db = Object.assign(emptyDb(), d && d.tasks ? d : {});
  TABLES.forEach((t) => { state.db[t] = state.db[t] || {}; });
  state.db.cursor = state.db.cursor || {};
  Object.values(state.db.tasks).forEach(ensureTask);
  Object.values(state.db.notes).forEach(ensureNote);
  state.timer = LS.get(timerKey(), null);
}
export function unload() { state.user = null; state.db = null; state.timer = null; }

export const save = () => { if (state.db) LS.set(dataKey(), state.db); };
export const saveTimer = () => (state.timer ? LS.set(timerKey(), state.timer) : LS.del(timerKey()));

export function touch(table, rec) {
  rec._v = (rec._v || 0) + 1;
  rec._dirty = 1;
  state.db[table][rec.id] = rec;
  return rec;
}
export function commit() { save(); emit('change'); emit('commit'); }
/** Save and sync without re-rendering the screen (the note editor owns its DOM while you type). */
export function commitQuiet() { save(); emit('commit'); }
export const refresh = () => emit('change');

export const pending = () => TABLES.reduce((n, t) => n + Object.values(state.db[t]).filter((r) => r._dirty).length, 0);

/* ---- tasks */
export const getTask = (id) => state.db.tasks[id];
export const liveTasks = () => Object.values(state.db.tasks).filter((t) => !t.deleted);
export const openTasks = () => liveTasks().filter((t) => !t.completed_at);

/** New tasks go to the top of a manually sorted list. */
const topOrder = () => openTasks().reduce((m, t) => Math.min(m, t.sort_order || 0), 0) - 1;

export function addTask(f, opts) {
  const title = (f.title || '').trim();
  if (!title) return null;
  const t = ensureTask(Object.assign({ id: uid(), created_at: new Date().toISOString(), sort_order: topOrder() }, f, { title }));
  touch('tasks', t);
  if (!(opts && opts.batch)) commit();
  return t;
}

/** Several patches, one save and one re-render. patches: [[id, patch], ...] */
export function patchTasks(patches) {
  patches.forEach(([id, patch]) => { const t = state.db.tasks[id]; if (t) touch('tasks', Object.assign(t, patch)); });
  commit();
}

export function patchTask(id, patch) {
  const t = state.db.tasks[id];
  if (!t) return null;
  Object.assign(t, patch);
  touch('tasks', t);
  commit();
  return t;
}

/** Completing a recurring task files it in the archive and creates the next occurrence. */
export function completeTask(id) {
  const t = state.db.tasks[id];
  if (!t || t.completed_at) return t || null;
  const now = new Date().toISOString();
  const r = normalize(t.recurrence);
  if (r) {
    const series = r.series || t.id;
    const due = nextDue(r, t.due, today());
    let next = null;
    if (due) {
      next = ensureTask({
        id: uid(), created_at: now, title: t.title, description: t.description, tags: (t.tags || []).slice(),
        checklist: (t.checklist || []).map((c) => Object.assign({}, c, { done: false })), images: (t.images || []).slice(),
        priority: t.priority, estimate_min: t.estimate_min, remind_min: t.remind_min, due, due_time: t.due_time, area_id: t.area_id, project_id: t.project_id,
        source: t.source, sort_order: t.sort_order, someday: false, recurrence: Object.assign({}, r, { series }),
      });
      touch('tasks', next);
    }
    t.recurrence = Object.assign({}, r, { series }, next ? { next: next.id } : {});
  }
  t.completed_at = now;
  touch('tasks', t);
  commit();
  return t;
}
/** Reopening (or undoing) a completion removes the occurrence it created, if that one is still open. */
export function reopenTask(id) {
  const t = state.db.tasks[id];
  if (!t) return null;
  const nid = t.recurrence && t.recurrence.next;
  if (nid) {
    const n = state.db.tasks[nid];
    if (n && !n.completed_at && !n.deleted) touch('tasks', Object.assign(n, { deleted: true }));
    const r = Object.assign({}, t.recurrence); delete r.next; t.recurrence = r;
  }
  t.completed_at = null;
  touch('tasks', t);
  commit();
  return t;
}
/** Completed occurrences of a recurring series, newest first. */
export const seriesHistory = (series) => liveTasks().filter((t) => t.completed_at && t.recurrence && t.recurrence.series === series)
  .sort((a, b) => cmp(b.completed_at, a.completed_at));
/** Tasks on a given day (open ones, plus those completed that were due then). */
export const dayTasks = (k) => liveTasks().filter((t) => t.due === k);
export const deleteTask = (id) => patchTask(id, { deleted: true });
export const restoreTask = (id) => patchTask(id, { deleted: false });

/* ---- focus sessions (a plain time log: minutes spent, optionally on a task) */
export function addSession(minutes, taskId) {
  const rec = { id: uid(), minutes, task_id: taskId || null, created_at: new Date().toISOString() };
  touch('sessions', rec);
  commit();
  return rec;
}
export const allSessions = () => Object.values(state.db.sessions);

/** Patch any record (used by images for tasks and notes). */
export function patchRecord(table, id, patch) {
  const r = state.db[table][id];
  if (!r) return null;
  touch(table, Object.assign(r, patch));
  commit();
  return r;
}

/* ---- notes and folders */
export const getNote = (id) => (id && state.db.notes[id] && !state.db.notes[id].deleted ? state.db.notes[id] : null);
export const liveNotes = () => Object.values(state.db.notes).filter((n) => !n.deleted);
export const liveFolders = () => Object.values(state.db.folders).filter((f) => !f.deleted).sort((a, b) => cmp(a.name.toLowerCase(), b.name.toLowerCase()));
export const getFolder = (id) => (id && state.db.folders[id] && !state.db.folders[id].deleted ? state.db.folders[id] : null);
const fkey = (s) => String(s || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
/** Note by title, ignoring case and accents (how [[wiki links]] resolve). */
export function noteByTitle(title) {
  const k = fkey(title);
  if (!k) return null;
  return liveNotes().find((n) => fkey(n.title) === k) || null;
}
/** A title nobody uses yet: "Untitled", "Untitled 2", ... */
export function freeTitle(base) {
  let t = base, i = 2;
  while (noteByTitle(t)) t = base + ' ' + i++;
  return t;
}
export function addNote(f) {
  const now = new Date().toISOString();
  const n = ensureNote(Object.assign({ id: uid(), created_at: now, edited_at: now }, f));
  if (!n.title.trim()) n.title = freeTitle('Untitled');
  touch('notes', n);
  commit();
  return n;
}
export function patchNote(id, patch, opts) {
  const n = state.db.notes[id];
  if (!n) return null;
  Object.assign(n, patch, { edited_at: new Date().toISOString() });
  touch('notes', n);
  if (opts && opts.quiet) commitQuiet(); else commit();
  return n;
}
export function addFolder(f) {
  const name = (f.name || '').trim();
  if (!name) return null;
  const r = Object.assign({ id: uid(), name, parent_id: null, deleted: false, created_at: new Date().toISOString() }, f, { name });
  touch('folders', r); commit();
  return r;
}
export function patchFolder(id, patch) { const r = state.db.folders[id]; if (!r) return null; touch('folders', Object.assign(r, patch)); commit(); return r; }

/* ---- areas and projects */
export const AREA_COLORS = ['terracotta', 'blue', 'green', 'ochre', 'graphite'];
const byOrder = (a, b) => (a.sort_order || 0) - (b.sort_order || 0) || cmp(a.created_at, b.created_at);

export const getArea = (id) => (id && state.db.areas[id] && !state.db.areas[id].deleted ? state.db.areas[id] : null);
export const getProject = (id) => (id && state.db.projects[id] && !state.db.projects[id].deleted ? state.db.projects[id] : null);
export const liveAreas = () => Object.values(state.db.areas).filter((a) => !a.deleted).sort(byOrder);
export const liveProjects = (areaId) =>
  Object.values(state.db.projects).filter((p) => !p.deleted && (areaId === undefined || (p.area_id || null) === areaId)).sort((a, b) => cmp(a.created_at, b.created_at));
export const openProjects = (areaId) => liveProjects(areaId).filter((p) => !p.completed_at);

export function addArea(f) {
  const name = (f.name || '').trim();
  if (!name) return null;
  const order = liveAreas().reduce((m, a) => Math.max(m, a.sort_order || 0), 0) + 1;
  const a = Object.assign({ id: uid(), name, color: 'terracotta', sort_order: order, deleted: false, created_at: new Date().toISOString() }, f, { name });
  touch('areas', a); commit();
  return a;
}
export function patchArea(id, patch) { const a = state.db.areas[id]; if (!a) return null; touch('areas', Object.assign(a, patch)); commit(); return a; }

export function addProject(f) {
  const name = (f.name || '').trim();
  if (!name) return null;
  const p = Object.assign({ id: uid(), name, area_id: null, notes: '', completed_at: null, deleted: false, created_at: new Date().toISOString() }, f, { name });
  touch('projects', p); commit();
  return p;
}
export function patchProject(id, patch) { const p = state.db.projects[id]; if (!p) return null; touch('projects', Object.assign(p, patch)); commit(); return p; }

/** The area a task belongs to: its own, or its project's. */
export const taskArea = (t) => getArea(t.area_id) || (getProject(t.project_id) && getArea(getProject(t.project_id).area_id)) || null;

/** Every tag in use, most used first. */
export function allTags() {
  const n = new Map();
  liveTasks().forEach((t) => (t.tags || []).forEach((g) => n.set(g, (n.get(g) || 0) + 1)));
  return [...n.entries()].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0])).map(([g]) => g);
}

/* ---- views (selectors) */
const isInbox = (t) => !t.due && !t.someday && !t.area_id && !t.project_id;
export const areaTasks = (id) => openTasks().filter((t) => t.area_id === id || (t.project_id && getProject(t.project_id) && getProject(t.project_id).area_id === id));
export const projectTasks = (id) => openTasks().filter((t) => t.project_id === id);
export const tagTasks = (tag) => openTasks().filter((t) => (t.tags || []).includes(tag));

export const inboxTasks = () => openTasks().filter(isInbox);
export const todayTasks = () => openTasks().filter((t) => t.due && t.due <= today());
export const upcomingTasks = () => openTasks().filter((t) => t.due && t.due > today());
export const somedayTasks = () => openTasks().filter((t) => t.someday && !t.due);
export const archiveTasks = () =>
  liveTasks().filter((t) => t.completed_at).sort((a, b) => (a.completed_at < b.completed_at ? 1 : -1));

export const SORTS = {
  date: (a, b) => cmp(a.due || '9999', b.due || '9999') || cmp(a.due_time || '99', b.due_time || '99') || b.priority - a.priority || cmp(a.created_at, b.created_at),
  priority: (a, b) => b.priority - a.priority || cmp(a.due || '9999', b.due || '9999') || cmp(a.created_at, b.created_at),
  created: (a, b) => cmp(b.created_at, a.created_at),
  area: (a, b) => cmp(areaKey(a), areaKey(b)) || SORTS.date(a, b),
  manual: (a, b) => (a.sort_order || 0) - (b.sort_order || 0) || cmp(b.created_at, a.created_at),
};
function areaKey(t) { const a = taskArea(t); return a ? String(1e6 + (a.sort_order || 0)).padStart(12, '0') + a.name : '~'; }
function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
