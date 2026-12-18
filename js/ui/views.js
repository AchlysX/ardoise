/* Screens. Each function returns an HTML string; main.js owns the DOM and the events. */
import { esc } from '../util.js';
import { icon } from '../icons.js';
import { today, fmtShort, fmtLong, fmtRel, fmtMin, fmtClock, fmtTimeOfDay, diffDays } from '../dates.js';
import {
  state, getTask, SORTS, inboxTasks, todayTasks, upcomingTasks, somedayTasks, archiveTasks, openTasks, allSessions,
  getArea, getProject, taskArea, liveAreas, openProjects, areaTasks, projectTasks, tagTasks,
} from '../store.js';
import { linkify } from '../util.js';
import { viewCalendar } from './calendar.js';
import { viewNotes } from '../notes/view.js';
import { describe } from '../recur.js';
import { ui } from './state.js';

export const PRIORITY = ['None', 'Low', 'Medium', 'High'];

/* ---------------------------------------------------------------- pieces */
function sortTool() {
  return '<label class="sorter">' + icon('chevron-down') + '<span class="sr">Sort</span><select data-change="sort" aria-label="Sort by">' +
    [['date', 'Date'], ['priority', 'Priority'], ['area', 'Area'], ['created', 'Newest'], ['manual', 'Manual']].map(([k, l]) => '<option value="' + k + '"' + (ui.sort === k ? ' selected' : '') + '>' + l + '</option>').join('') +
    '</select></label>';
}

function head(title, sub, tools) {
  return '<header class="view-head"><div><h1>' + esc(title) + '</h1>' + (sub ? '<p class="sub">' + esc(sub) + '</p>' : '') + '</div>' +
    '<div class="head-tools">' + (tools || '') + '</div></header>';
}

function addBox(placeholder) {
  return '<form class="inline-add" id="inlineAdd" autocomplete="off">' + icon('plus') +
    '<input id="inlineTitle" placeholder="' + esc(placeholder) + '" value="' + esc(ui.draft) + '" maxlength="300" enterkeyhint="done" aria-label="New task"></form><div class="inline-hint" id="inlineHint" aria-live="polite"></div>';
}

function empty(text) { return '<p class="empty">' + text + '</p>'; }

export function row(t, view) {
  const done = !!t.completed_at;
  const late = !done && t.due && t.due < today();
  const meta = [];
  if (done) meta.push('<span class="chip">' + esc(fmtShort(t.completed_at.slice(0, 10))) + ' · ' + esc(fmtTimeOfDay(t.completed_at)) + '</span>');
  else {
    if (t.due && (view !== 'today' || late)) meta.push('<span class="chip' + (late ? ' late' : '') + '">' + icon('calendar') + esc(view === 'upcoming' ? fmtShort(t.due) : fmtRel(t.due)) + '</span>');
    if (t.due_time) meta.push('<span class="chip">' + icon('clock') + esc(t.due_time) + '</span>');
  }
  const area = taskArea(t), proj = getProject(t.project_id);
  if (proj && view !== 'project:' + proj.id) meta.push('<span class="chip">' + icon('project') + esc(proj.name) + '</span>');
  else if (area && view !== 'area:' + area.id) meta.push('<span class="chip area"><i class="sw c-' + esc(area.color) + '"></i>' + esc(area.name) + '</span>');
  const cl = t.checklist || [];
  if (cl.length) meta.push('<span class="chip">' + icon('list') + cl.filter((c) => c.done).length + '/' + cl.length + '</span>');
  if ((t.images || []).length) meta.push('<span class="chip">' + icon('image') + t.images.length + '</span>');
  if (t.recurrence && t.recurrence.freq && !done) meta.push('<span class="chip" title="' + esc(describe(t.recurrence, t.due)) + '">' + icon('repeat') + '</span>');
  if (t.estimate_min) meta.push('<span class="chip">' + esc(fmtMin(t.estimate_min)) + '</span>');
  if (t.priority) meta.push('<span class="chip p' + t.priority + '" title="' + PRIORITY[t.priority] + ' priority">' + icon('flag') + '</span>');
  (t.tags || []).forEach((g) => meta.push('<span class="chip tag">#' + esc(g) + '</span>'));
  const snippet = t.description ? '<span class="t-note">' + esc(t.description.split('\n')[0].slice(0, 120)) + '</span>' : '';
  const id = esc(t.id);
  return (
    '<li class="task' + (done ? ' is-done' : '') + '" data-id="' + id + '">' +
    (done ? '' : '<div class="swipe-bg" aria-hidden="true"><span class="sb-r">' + icon('check') + 'Done</span><span class="sb-l">Schedule' + icon('calendar') + '</span></div>') +
    '<div class="task-in">' +
    '<button class="check' + (done ? ' on' : '') + '" data-act="toggle" data-id="' + id + '" aria-label="' + (done ? 'Mark as not done' : 'Complete task') + '">' + icon('check') + '</button>' +
    '<button class="t-main" data-act="open" data-id="' + id + '"><span class="t-title">' + esc(t.title) + '</span>' + snippet +
    (meta.length ? '<span class="t-meta">' + meta.join('') + '</span>' : '') + '</button></div></li>'
  );
}

const list = (tasks, view, key) => '<ul class="list" data-list="' + esc(key || view) + '">' + tasks.map((t) => row(t, view)).join('') + '</ul>';
const sorted = (tasks) => tasks.slice().sort(SORTS[ui.sort] || SORTS.date);

/* ---------------------------------------------------------------- views */
export function viewInbox() {
  const tasks = sorted(inboxTasks());
  return head('Inbox', 'Undated and unsorted. Empty it into Today, Upcoming or Someday.', '<button class="btn small-b" data-act="paste-list">' + icon('list') + ' Paste a list</button>' + sortTool()) +
    addBox('Add to inbox…') +
    (tasks.length ? list(tasks, 'inbox') : empty('Inbox is empty. Capture anything here, sort it later.'));
}

export function viewToday() {
  const t0 = today();
  const all = todayTasks();
  const late = sorted(all.filter((t) => t.due < t0));
  const now = sorted(all.filter((t) => t.due === t0));
  const minutes = all.reduce((n, t) => n + (t.estimate_min || 0), 0);
  return head('Today', fmtLong(t0), sortTool()) +
    addBox('Add to today…') +
    (late.length
      ? '<div class="group"><div class="group-h"><span>Overdue</span><button class="link" data-act="reschedule-all">Move all to today</button></div>' + list(late, 'today') + '</div>'
      : '') +
    (now.length ? '<div class="group">' + (late.length ? '<div class="group-h"><span>Today</span></div>' : '') + list(now, 'today') + '</div>' : '') +
    (!all.length ? empty('Nothing planned for today. Pull something from Upcoming or the Inbox.') : '') +
    (minutes ? '<p class="foot">' + all.length + ' task' + (all.length > 1 ? 's' : '') + ' · about ' + esc(fmtMin(minutes)) + ' of work</p>' : '');
}

export function viewUpcoming() {
  const tasks = sorted(upcomingTasks()).sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
  const groups = new Map();
  tasks.forEach((t) => { if (!groups.has(t.due)) groups.set(t.due, []); groups.get(t.due).push(t); });
  let html = '';
  groups.forEach((items, day) => {
    const n = diffDays(today(), day);
    html += '<div class="group"><div class="group-h"><span>' + esc(n === 1 ? 'Tomorrow' : fmtShort(day)) + '</span>' + (n === 1 ? '<span class="muted">' + esc(fmtShort(day)) + '</span>' : '') + '</div>' + list(items, 'upcoming') + '</div>';
  });
  return head('Upcoming', null, sortTool()) + addBox('Add for tomorrow…') + (html || empty('Nothing scheduled ahead.'));
}

export function viewSomeday() {
  const tasks = sorted(somedayTasks());
  return head('Someday', 'Ideas and maybes. They stay out of your way until you pull them in.', sortTool()) +
    addBox('Add a maybe…') + (tasks.length ? list(tasks, 'someday') : empty('No someday items.'));
}

export function viewArchive() {
  const q = ui.search.trim().toLowerCase();
  const all = archiveTasks();
  const fa = ui.archiveArea;
  const tasks = all.filter((t) => (!q || (t.title + ' ' + (t.description || '') + ' ' + (t.tags || []).map((g) => '#' + g).join(' ')).toLowerCase().includes(q)) &&
    (!fa || (taskArea(t) && taskArea(t).id === fa)));
  const groups = new Map();
  tasks.slice(0, 300).forEach((t) => { const d = t.completed_at.slice(0, 10); if (!groups.has(d)) groups.set(d, []); groups.get(d).push(t); });
  let html = '';
  groups.forEach((items, day) => { html += '<div class="group"><div class="group-h"><span>' + esc(fmtLong(day)) + '</span></div>' + list(items, 'archive') + '</div>'; });
  return head('Archive', all.length + ' completed task' + (all.length === 1 ? '' : 's')) +
    '<div class="filters"><label class="search">' + icon('search') + '<input id="archiveSearch" type="search" placeholder="Search completed tasks" value="' + esc(ui.search) + '" aria-label="Search the archive"></label>' +
    (liveAreas().length ? '<label class="sorter">' + icon('chevron-down') + '<select data-change="archiveArea" aria-label="Filter by area"><option value="">All areas</option>' +
      liveAreas().map((a) => '<option value="' + esc(a.id) + '"' + (fa === a.id ? ' selected' : '') + '>' + esc(a.name) + '</option>').join('') + '</select></label>' : '') + '</div>' +
    (html || empty(q || fa ? 'No completed task matches.' : 'Nothing completed yet.')) +
    (tasks.length > 300 ? '<p class="foot">Showing the latest 300. Refine your search to see older ones.</p>' : '');
}

export function viewTimer() {
  const tm = state.timer;
  if (tm) {
    const t = tm.taskId && getTask(tm.taskId);
    const left = tm.end - Date.now();
    return head('Timer', null) +
      '<div class="timer-card"><div class="ring" id="timerRing" style="--p:' + (1 - left / (tm.minutes * 60000)) + '"><div class="ring-in"><div class="clock" id="timerText">' + fmtClock(left) + '</div></div></div>' +
      '<p class="timer-task">' + (t ? esc(t.title) : 'Focused work') + '</p>' +
      '<button class="btn" data-act="timer-stop">Stop and discard</button></div>';
  }
  const open = sorted(openTasks());
  const t0 = today();
  const mins = allSessions().filter((s) => s.created_at.slice(0, 10) === t0).reduce((n, s) => n + (s.minutes || 0), 0);
  const lg = ui.logged;
  const lgTask = lg && lg.taskId && getTask(lg.taskId);
  return head('Timer', 'Logs the time you actually spend on a task.') +
    (lg
      ? '<div class="note-card"><b>' + esc(fmtMin(lg.minutes)) + ' logged</b>' + (lgTask ? ' on “' + esc(lgTask.title) + '”' : '') +
        '<div class="row">' + (lgTask && !lgTask.completed_at ? '<button class="btn primary" data-act="logged-done" data-id="' + esc(lgTask.id) + '">Mark it done</button>' : '') +
        '<button class="btn" data-act="logged-dismiss">Dismiss</button></div></div>'
      : '') +
    '<div class="timer-card"><div class="ring idle"><div class="ring-in"><div class="clock">' + String(ui.focusMin).padStart(2, '0') + ':00</div></div></div>' +
    '<div class="seg" role="group" aria-label="Duration">' + [15, 25, 45, 60].map((m) => '<button class="seg-b' + (ui.focusMin === m ? ' on' : '') + '" data-act="timer-min" data-m="' + m + '">' + m + ' min</button>').join('') + '</div>' +
    '<label class="field">Working on<select data-change="focusTask"><option value="">Nothing specific</option>' +
    open.map((t) => '<option value="' + esc(t.id) + '"' + (ui.focusTask === t.id ? ' selected' : '') + '>' + esc(t.title) + '</option>').join('') + '</select></label>' +
    '<button class="btn primary big" data-act="timer-start">' + icon('play') + ' Start</button></div>' +
    '<p class="foot">' + (mins ? esc(fmtMin(mins)) + ' logged today' : 'Nothing logged today yet.') + '</p>';
}

export function viewArea(id) {
  const a = getArea(id);
  if (!a) return head('Area', null) + empty('This area no longer exists.');
  const all = areaTasks(id);
  const projects = openProjects(id);
  const loose = sorted(all.filter((t) => !t.project_id || !getProject(t.project_id)));
  let html = loose.length ? list(loose, 'area:' + id) : '';
  projects.forEach((p) => {
    const items = sorted(all.filter((t) => t.project_id === p.id));
    html += '<div class="group"><div class="group-h"><button class="group-link" data-act="nav" data-view="project:' + esc(p.id) + '">' + icon('project') + '<span>' + esc(p.name) + '</span></button>' +
      '<span class="muted">' + items.length + '</span></div>' + (items.length ? list(items, 'project:' + p.id) : '<p class="hint pad">No open tasks.</p>') + '</div>';
  });
  return head(a.name, all.length + ' open task' + (all.length === 1 ? '' : 's'),
    '<button class="btn small-b" data-act="new-project" data-id="' + esc(id) + '">' + icon('plus') + ' Project</button>' +
    '<button class="icon-b" data-act="edit-area" data-id="' + esc(id) + '" aria-label="Edit area">' + icon('pencil') + '</button>' + sortTool()) +
    addBox('Add to ' + a.name + '…') + (html || empty('Nothing in this area yet.'));
}

export function viewProject(id) {
  const p = getProject(id);
  if (!p) return head('Project', null) + empty('This project no longer exists.');
  const a = getArea(p.area_id);
  const tasks = sorted(projectTasks(id));
  return head(p.name, (a ? a.name + ' · ' : '') + tasks.length + ' open task' + (tasks.length === 1 ? '' : 's'),
    '<button class="icon-b" data-act="edit-project" data-id="' + esc(id) + '" aria-label="Edit project">' + icon('pencil') + '</button>' + sortTool()) +
    (p.notes ? '<div class="proj-notes">' + linkify(p.notes) + '</div>' : '') +
    addBox('Add to ' + p.name + '…') + (tasks.length ? list(tasks, 'project:' + id) : empty('No open tasks in this project.'));
}

export function viewTag(tag) {
  const tasks = sorted(tagTasks(tag));
  return head('#' + tag, tasks.length + ' open task' + (tasks.length === 1 ? '' : 's'), sortTool()) +
    addBox('Add with #' + tag + '…') + (tasks.length ? list(tasks, 'tag:' + tag) : empty('No open task has this tag.'));
}

export const VIEWS = {
  inbox: viewInbox, today: viewToday, upcoming: viewUpcoming, someday: viewSomeday, archive: viewArchive, timer: viewTimer,
  calendar: () => viewCalendar(),
  notes: () => viewNotes('notes'),
};

/** Render any view id, including "area:<id>", "project:<id>" and "tag:<name>". */
export function renderView(v) {
  const i = v.indexOf(':');
  if (i > 0) {
    const kind = v.slice(0, i), arg = v.slice(i + 1);
    if (kind === 'area') return viewArea(arg);
    if (kind === 'project') return viewProject(arg);
    if (kind === 'tag') return viewTag(arg);
    if (kind === 'note') return viewNotes(v);
  }
  return (VIEWS[v] || VIEWS.today)();
}
export const viewExists = (v) => !!VIEWS[v] || /^(area|project|tag|note):./.test(v);
