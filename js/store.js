/* Local data store. Every change is saved on the device first, then pushed by sync.js.
   Tables: tasks, sessions (focus time log), areas, projects. */
import { LS, uid } from './util.js';
import { today } from './dates.js';

export const TABLES = ['areas', 'projects', 'tasks', 'sessions']; // parents first

export const state = { user: null, db: null, timer: null };

/* ---- tiny event bus: 'change' re-renders the UI, 'commit' tells sync there is something to push */
const subs = { change: new Set(), commit: new Set() };
export const on = (ev, fn) => subs[ev].add(fn);
const emit = (ev) => subs[ev].forEach((f) => f());

/* ---- records */
const TASK_DEFAULTS = () => ({
  description: '', checklist: [], tags: [], priority: 0, estimate_min: null, due: null, due_time: null,
  area_id: null, project_id: null, recurrence: null, source: null, someday: false, sort_order: 0,
  completed_at: null, deleted: false,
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

const emptyDb = () => ({ tasks: {}, sessions: {}, areas: {}, projects: {}, cursor: {} });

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
export const refresh = () => emit('change');

export const pending = () => TABLES.reduce((n, t) => n + Object.values(state.db[t]).filter((r) => r._dirty).length, 0);

/* ---- tasks */
export const getTask = (id) => state.db.tasks[id];
export const liveTasks = () => Object.values(state.db.tasks).filter((t) => !t.deleted);
export const openTasks = () => liveTasks().filter((t) => !t.completed_at);

export function addTask(f) {
  const title = (f.title || '').trim();
  if (!title) return null;
  const t = ensureTask(Object.assign({ id: uid(), created_at: new Date().toISOString() }, f, { title }));
  touch('tasks', t);
  commit();
  return t;
}

export function patchTask(id, patch) {
  const t = state.db.tasks[id];
  if (!t) return null;
  Object.assign(t, patch);
  touch('tasks', t);
  commit();
  return t;
}

export const completeTask = (id) => patchTask(id, { completed_at: new Date().toISOString() });
export const reopenTask = (id) => patchTask(id, { completed_at: null });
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

/* ---- views (selectors) */
const isInbox = (t) => !t.due && !t.someday && !t.area_id && !t.project_id;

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
};
function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
