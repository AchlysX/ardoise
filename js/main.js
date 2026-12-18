/* Ardoise: entry point. Shell rendering, global events, login and boot. */
import { $, esc, LS } from './util.js';
import { icon, wordmark } from './icons.js';
import { today, fmtRel } from './dates.js';
import { sb, LOCAL_MODE } from './supa.js';
import {
  state, load, unload, on, refresh, getTask, addTask, patchTask, patchTasks, completeTask, reopenTask,
  inboxTasks, todayTasks, pending, liveAreas, openProjects, areaTasks, projectTasks,
} from './store.js';
import { sync, resetSync, scheduleSync, runSync, setOffline } from './sync.js';
import { ui, NAV } from './ui/state.js';
import { renderView, viewExists } from './ui/views.js';
import { toast } from './ui/toast.js';
import { closeSheet, sheetOpen } from './ui/sheet.js';
import { openNew, openEdit, openSettings, openMore, openSchedule, openArea, openProject, openPasteList, refreshSheet, bindSheetEvents, newDefaults, fromLine, addLines } from './ui/forms.js';
import { bindRowGestures, bindDayDrag } from './ui/gestures.js';
import { calMove } from './ui/calendar.js';
import {
  isNotesView, mountNotes, notesMounted, updateNotes, notesAct, notesChange, notesSearchInput, bindNotesSheet, setFromLine,
  quickSwitcher, newNote, openDaily, newFromTemplate, exportAll, importPick, flushEditor, openFolderSheet,
} from './notes/view.js';
import { openPicker, pickerOpen, closePicker, score } from './ui/palette.js';
import { foldKey } from './notes/md.js';
import { setTheme } from './theme.js';
import { splitLines } from './parse.js';
import { pumpImages } from './images.js';
import { startTimer, stopTimer, ensureTick, tick } from './timer.js';
import { applyTheme } from './theme.js';

applyTheme();

/* Section accent: tasks = terracotta, notes = blue, calendar = green, reminders = ochre. Only tasks exist so far. */
const SECTION = { inbox: 'tasks', today: 'tasks', upcoming: 'tasks', someday: 'tasks', archive: 'tasks', timer: 'tasks', calendar: 'calendar', notes: 'notes' };
const sectionOf = (v) => SECTION[v] || (v.startsWith('note:') ? 'notes' : 'tasks'); // area, project and tag views are task views
const TABS = ['inbox', 'today', 'calendar', 'notes'];

/* ---------------------------------------------------------------- render */
let lastView = null;

function navButton(n, withCount) {
  let count = '';
  if (withCount) {
    const c = n.id === 'inbox' ? inboxTasks().length : n.id === 'today' ? todayTasks().length : 0;
    if (c) count = '<span class="count">' + c + '</span>';
  }
  const on = ui.view === n.id || (n.id === 'notes' && ui.view.startsWith('note:'));
  return '<button class="nav-b' + (on ? ' on' : '') + '" data-act="nav" data-view="' + n.id + '"' + (on ? ' aria-current="page"' : '') + '>' +
    icon(n.icon) + '<span class="nav-l">' + n.label + '</span>' + count + '</button>';
}

function sideAreas() {
  const areas = liveAreas();
  const item = (view, label, lead, count, sub) => '<button class="nav-b' + (sub ? ' sub' : '') + (ui.view === view ? ' on' : '') + '" data-act="nav" data-view="' + esc(view) + '"' + (ui.view === view ? ' aria-current="page"' : '') + '>' +
    lead + '<span class="nav-l">' + esc(label) + '</span>' + (count ? '<span class="count">' + count + '</span>' : '') + '</button>';
  return '<div class="side-h"><span>Areas</span><button class="icon-b sm" data-act="new-area" aria-label="New area" title="New area">' + icon('plus') + '</button></div>' +
    (areas.length ? '' : '<button class="side-empty" data-act="new-area">Group tasks by area: Work, Home, Health…</button>') +
    areas.map((a) => item('area:' + a.id, a.name, '<i class="sw c-' + esc(a.color) + '"></i>', areaTasks(a.id).length) +
      openProjects(a.id).map((p) => item('project:' + p.id, p.name, icon('project'), projectTasks(p.id).length, true)).join('')).join('') +
    openProjects(null).map((p) => item('project:' + p.id, p.name, icon('project'), projectTasks(p.id).length)).join('');
}

function syncDot() {
  if (LOCAL_MODE) return '<span class="dot warn"></span>Local only';
  const p = pending();
  if (sync.state === 'error') return '<span class="dot bad"></span>Sync error';
  if (sync.state === 'offline') return '<span class="dot warn"></span>Offline' + (p ? ' · ' + p : '');
  if (sync.state === 'syncing') return '<span class="dot busy"></span>Syncing';
  return '<span class="dot ok"></span>' + (p ? p + ' pending' : 'Synced');
}

function render() {
  if (!state.user) return;
  const a = document.activeElement;
  const keep = a && (a.id === 'inlineTitle' || a.id === 'archiveSearch' || a.id === 'noteSearch') ? { id: a.id, s: a.selectionStart, e: a.selectionEnd } : null;

  $('#sideNav').innerHTML = NAV.map((n) => navButton(n, true)).join('') + '<div class="side-areas">' + sideAreas() + '</div>';
  $('#tabbar').innerHTML =
    NAV.filter((n) => TABS.includes(n.id)).map((n) => navButton(n, true)).join('') +
    '<button class="nav-b' + (!TABS.includes(ui.view) && !ui.view.startsWith('note:') ? ' on' : '') + '" data-act="more">' + icon('more') + '<span class="nav-l">More</span></button>';
  $('#sideFoot').innerHTML = '<button class="side-foot-b" data-act="settings">' + icon('settings') + '<span>Settings</span></button><div class="sync-line">' + syncDot() + '</div>';
  $('#topTitle').innerHTML = wordmark();
  $('#topSync').innerHTML = syncDot();

  document.body.dataset.section = sectionOf(ui.view);
  const v = $('#view');
  // The note editor owns its DOM while open: refresh around it instead of re-rendering it.
  if (isNotesView(ui.view) && notesMounted(ui.view)) { updateNotes(ui.view); refreshSheet(); if (state.timer) tick(); return; }
  v.innerHTML = renderView(ui.view);
  if (isNotesView(ui.view)) mountNotes(ui.view);
  if (lastView !== ui.view) { v.classList.remove('enter'); void v.offsetWidth; v.classList.add('enter'); lastView = ui.view; }
  $('#fab').hidden = ui.view === 'timer' || ui.view === 'archive' || ui.view.startsWith('note:');
  $('#fab').dataset.act = isNotesView(ui.view) ? 'n-new' : 'new';
  $('#fab').setAttribute('aria-label', isNotesView(ui.view) ? 'New note' : 'New task');

  if (keep && keep.id === 'inlineTitle') inlineHint(ui.draft);
  if (keep) {
    const i = $('#' + keep.id);
    if (i) { i.focus(); try { i.setSelectionRange(keep.s, keep.e); } catch (e) {} }
  }
  refreshSheet();
  if (state.timer) tick();
}

on('change', render);

function go(view) {
  if (!viewExists(view)) return;
  flushEditor();
  ui.view = view; LS.set('ardoise:view', view);
  ui.search = '';
  render();
  window.scrollTo(0, 0);
}
window.addEventListener('ardoise:nav', (e) => go(e.detail));

/* ---------------------------------------------------------------- events */
/** Complete a task from its row, with the strike-through and collapse, then an Undo. */
function completeRow(li, id) {
  if (!li || li.classList.contains('completing')) { completeTask(id); return; }
  li.classList.add('completing');
  setTimeout(() => { li.style.maxHeight = li.offsetHeight + 'px'; requestAnimationFrame(() => li.classList.add('leaving')); }, 220);
  setTimeout(() => { completeTask(id); toast('Done', { label: 'Undo', fn: () => reopenTask(id) }); }, 520);
}

/** Manual order: the dropped list gets consecutive sort_order values, keeping its place among other tasks. */
function reorder(ids) {
  const tasks = ids.map(getTask).filter(Boolean);
  const vals = tasks.map((t) => t.sort_order || 0).sort((a, b) => a - b);
  const distinct = new Set(vals).size === vals.length;
  const base = vals[0] || 0;
  patchTasks(tasks.map((t, i) => [t.id, { sort_order: distinct ? vals[i] : base + i }]).filter(([id, p]) => getTask(id).sort_order !== p.sort_order));
  if (ui.sort !== 'manual') { ui.sort = 'manual'; LS.set('ardoise:sort', 'manual'); render(); toast('Sorting by your own order'); }
}

bindRowGestures($('#view'), {
  canReorder: (ul) => ul && ul.classList.contains('list') && ui.view !== 'archive',
  onReorder: (ids) => reorder(ids),
  onSwipe: (id, dir, li) => {
    const t = getTask(id);
    if (!t || t.completed_at) return;
    if (dir === 'right') completeRow(li, id); else openSchedule(id);
  },
});

// Calendar: drag a task onto another day.
bindDayDrag($('#view'), (id, day) => {
  const t = getTask(id);
  if (!t || t.due === day) return;
  const before = { due: t.due, someday: t.someday };
  patchTask(id, { due: day, someday: false });
  toast('Moved to ' + fmtRel(day), { label: 'Undo', fn: () => patchTask(id, before) });
});

/** Live preview of what the inline box understood ("demain 14h" -> a date chip). */
function inlineHint(text) {
  const el = $('#inlineHint');
  if (!el) return;
  const { tokens } = text.trim() ? fromLine(text, newDefaults()) : { tokens: [] };
  el.innerHTML = tokens.map((t) => '<span class="det k-' + t.kind + '">' + esc(t.kind === 'date' ? fmtRel(t.due) : t.kind === 'time' ? t.time : t.label) + '</span>').join('');
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.closest('#sheetRoot')) return;
  const id = el.dataset.id;
  if (el.dataset.act.startsWith('n-') && notesAct(el.dataset.act, el)) return;
  switch (el.dataset.act) {
    case 'nav': go(el.dataset.view); break;
    case 'paste-list': openPasteList(); break;
    case 'more': openMore(); break;
    case 'settings': openSettings(); break;
    case 'new': openNew(); break;
    case 'new-area': openArea(); break;
    case 'cal-pick': ui.calDay = el.dataset.v; if (el.dataset.v.slice(0, 7) !== (ui.calMonth || today()).slice(0, 7) && ui.calMode === 'month') ui.calMonth = el.dataset.v.slice(0, 7) + '-01'; render(); break;
    case 'cal-move': calMove(Number(el.dataset.v)); render(); break;
    case 'cal-today': ui.calDay = null; ui.calMonth = null; render(); break;
    case 'cal-mode': ui.calMode = el.dataset.v; LS.set('ardoise:calMode', ui.calMode); render(); break;
    case 'edit-area': openArea(id); break;
    case 'new-project': openProject(null, id); break;
    case 'edit-project': openProject(id); break;
    case 'open': openEdit(id); break;
    case 'toggle': {
      const t = getTask(id);
      if (!t) break;
      if (t.completed_at) { reopenTask(id); toast('Moved back to your tasks', { label: 'Undo', fn: () => completeTask(id) }); break; }
      completeRow(el.closest('.task'), id);
      break;
    }
    case 'reschedule-all': todayTasks().filter((t) => t.due < today()).forEach((t) => patchTask(t.id, { due: today() })); break;
    case 'timer-min': ui.focusMin = Number(el.dataset.m); refresh(); break;
    case 'timer-start': startTimer(); break;
    case 'timer-stop': stopTimer(); break;
    case 'logged-dismiss': ui.logged = null; refresh(); break;
    case 'logged-done': ui.logged = null; completeTask(id); toast('Done', { label: 'Undo', fn: () => reopenTask(id) }); break;
  }
});

document.addEventListener('input', (e) => {
  if (e.target.id === 'inlineTitle') { ui.draft = e.target.value; inlineHint(ui.draft); }
  if (e.target.id === 'archiveSearch') { ui.search = e.target.value; render(); }
  if (e.target.id === 'noteSearch') notesSearchInput(e.target.value);
});
document.addEventListener('change', (e) => {
  const k = e.target.dataset && e.target.dataset.change;
  if (k === 'sort') { ui.sort = e.target.value; LS.set('ardoise:sort', ui.sort); render(); }
  if (k === 'focusTask') ui.focusTask = e.target.value;
  if (k === 'archiveArea') { ui.archiveArea = e.target.value; render(); }
  if (k) notesChange(k, e.target);
});
document.addEventListener('submit', (e) => {
  if (e.target.id !== 'inlineAdd') return;
  e.preventDefault();
  const title = ui.draft;
  if (!title.trim()) return;
  ui.draft = '';
  addTask(fromLine(title, newDefaults()).task);
  const i = $('#inlineTitle'); if (i) i.focus();
});
document.addEventListener('paste', (e) => {
  if (e.target.id !== 'inlineTitle' || !e.clipboardData) return;
  const lines = splitLines(e.clipboardData.getData('text'));
  if (lines.length < 2) return;
  e.preventDefault();
  addLines(lines, newDefaults());
});
/* ---------------------------------------------------------------- keyboard + command palette */
const COMMANDS = () => [
  { label: 'New task', kbd: 'Ctrl K', icon: 'plus', run: () => openNew() },
  { label: 'New note', kbd: 'Alt N', icon: 'pencil', run: () => newNote() },
  { label: 'Today’s note', icon: 'today', run: () => openDaily() },
  { label: 'New note from template', icon: 'copy', run: () => newFromTemplate() },
  { label: 'Jump to a note', kbd: 'Ctrl O', icon: 'search', run: () => setTimeout(quickSwitcher, 10) },
  { label: 'Paste a list of tasks', icon: 'list', run: () => openPasteList() },
  { label: 'New area', icon: 'area', run: () => openArea() },
  { label: 'New project', icon: 'project', run: () => openProject(null, ui.view.startsWith('area:') ? ui.view.slice(5) : null) },
  { label: 'New note folder', icon: 'area', run: () => { go('notes'); openFolderSheet(null, null); } },
  ...NAV.map((n) => ({ label: 'Go to ' + n.label, icon: n.icon, run: () => go(n.id) })),
  ...areasForPalette(),
  { label: 'Import notes (.md or .zip)', icon: 'inbox', run: () => importPick() },
  { label: 'Export all notes (.zip)', icon: 'archive', run: () => exportAll() },
  { label: 'Theme: light', icon: 'today', run: () => setTheme('light') },
  { label: 'Theme: dark', icon: 'someday', run: () => setTheme('dark') },
  { label: 'Theme: follow the system', icon: 'settings', run: () => setTheme('auto') },
  { label: 'Sync now', icon: 'refresh', run: () => runSync(true) },
  { label: 'Settings', icon: 'settings', run: () => openSettings() },
  { label: 'Keyboard shortcuts', icon: 'command', run: () => setTimeout(shortcutsHelp, 10) },
];
function areasForPalette() { return liveAreas().map((a) => ({ label: 'Go to ' + a.name, hint: 'Area', icon: 'area', run: () => go('area:' + a.id) })); }
function commandPalette() {
  openPicker({
    placeholder: 'Type a command…', icon: 'command',
    items: (q) => { const all = COMMANDS(); return q.trim() ? all.map((c) => ({ c, s: score(c.label, q, foldKey) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).map((x) => x.c) : all; },
  });
}
function shortcutsHelp() {
  const rows = [['Ctrl K', 'New task'], ['Alt N', 'New note'], ['Ctrl O', 'Jump to a note'], ['Ctrl P', 'All commands'], ['Esc', 'Close'],
    ['In a note', ''], ['/', 'Block menu (at the start of a line)'], ['[[', 'Link to a note'], ['Ctrl B · Ctrl I', 'Bold · italic'], ['Ctrl Enter', 'Tick / untick a checkbox'],
    ['Tab · Shift Tab', 'Indent · outdent a list item'], ['↑ ↓', 'Move between blocks'], ['Shift Enter', 'New line in the same block']];
  openPicker({ placeholder: 'Keyboard shortcuts', icon: 'command', items: (q) => rows.filter(([k, l]) => !q || score(k + ' ' + l, q, foldKey)).map(([k, l]) => ({ label: l || k, kbd: l ? k : '', run: () => {} })) });
}

document.addEventListener('keydown', (e) => {
  if (!state.user) return;
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (mod && k === 'k') { e.preventDefault(); closePicker(); if (!sheetOpen()) openNew(); }
  else if (mod && k === 'o') { e.preventDefault(); if (sheetOpen()) closeSheet(); quickSwitcher(); }
  else if (mod && k === 'p') { e.preventDefault(); if (sheetOpen()) closeSheet(); commandPalette(); }
  else if (e.altKey && !mod && (k === 'n' || e.code === 'KeyN')) { e.preventDefault(); if (sheetOpen()) closeSheet(); newNote(); }
  else if (e.key === 'Escape' && sheetOpen() && !pickerOpen()) closeSheet();
});
window.addEventListener('ardoise:openTask', (e) => openEdit(e.detail));
setFromLine((text) => fromLine(text, { due: null, due_time: null, priority: 0, estimate_min: null, someday: false, area_id: null, project_id: null, tags: [], recurrence: null }).task);
bindNotesSheet();

bindSheetEvents();

/* ---------------------------------------------------------------- auth + boot */
function showLogin(msg) {
  $('#boot').hidden = true; $('#app').hidden = true; $('#login').hidden = false;
  $('#loginErr').textContent = msg || '';
}

function openUser(u) {
  if (!LOCAL_MODE) LS.set('ardoise:lastUser', u);
  load(u);
  resetSync();
  $('#boot').hidden = true; $('#login').hidden = true; $('#app').hidden = false;
  render();
  if (state.timer) ensureTick();
  runSync();
}

async function logout() {
  try { if (sb) await sb.auth.signOut({ scope: 'local' }); } catch (e) {}
  LS.del('ardoise:lastUser');
  unload();
  document.title = 'Ardoise';
  $('#password').value = '';
  showLogin();
}
window.addEventListener('ardoise:logout', logout);

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#loginBtn');
  $('#loginErr').textContent = '';
  if (!sb) { $('#loginErr').textContent = 'The login library failed to load. Reload the page.'; return; }
  btn.disabled = true; btn.textContent = '…';
  try {
    const { data, error } = await sb.auth.signInWithPassword({ email: $('#email').value.trim(), password: $('#password').value });
    if (error) throw error;
    openUser({ id: data.user.id, email: data.user.email });
  } catch (err) {
    $('#loginErr').textContent = !navigator.onLine ? 'You are offline. Connect once to log in.' : (err && err.message) || 'Login failed';
  } finally {
    btn.disabled = false; btn.textContent = 'Log in';
  }
});

async function boot() {
  $('#bootMark').innerHTML = wordmark();
  $('#loginMark').innerHTML = wordmark('big');
  $('#sideBrand').innerHTML = wordmark();
  $('#fab').innerHTML = icon('plus');

  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}

  if (LOCAL_MODE) { openUser({ id: 'local', email: 'local' }); return; }
  if (!sb) { showLogin('The login library failed to load. Reload the page.'); return; }

  let session = null;
  try { const r = await sb.auth.getSession(); session = r && r.data && r.data.session; } catch (e) {}
  if (session) openUser({ id: session.user.id, email: session.user.email });
  else {
    // Offline and no session: reopen the last profile from this device. Also covers the old Quest Log key.
    const last = LS.get('ardoise:lastUser') || LS.get('quest:lastUser');
    if (last && last.id && !navigator.onLine) openUser(last); else showLogin();
  }

  sb.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT' && state.user) { unload(); showLogin('Session expired. Log in again.'); }
  });
  linkParams();
}

/* Links into the app: ?task=<id> from a reminder, ?gcal=ok|error|cancelled back from Google. */
function openTaskSoon(id, tries) {
  if (!state.user) return;
  if (getTask(id)) { openEdit(id); return; }
  if ((tries || 0) < 8) setTimeout(() => openTaskSoon(id, (tries || 0) + 1), 700); // not synced to this device yet
}
function linkParams() {
  const q = new URLSearchParams(location.search);
  if (!q.has('task') && !q.has('gcal')) return;
  const task = q.get('task'), g = q.get('gcal');
  history.replaceState(null, '', location.pathname);
  if (task) openTaskSoon(task);
  if (g) {
    toast(g === 'ok' ? 'Google Calendar connected. Your dated tasks are on their way to the “Ardoise” calendar.' : g === 'cancelled' ? 'Google Calendar was not connected.' : 'Google Calendar could not be connected. Try again from Settings.');
    if (g === 'ok') LS.set('ardoise:gcal', true);
    setTimeout(openSettings, 300);
  }
}
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.type === 'open-task') openTaskSoon(e.data.id); });

/* ---------------------------------------------------------------- lifecycle */
let lastDay = today();
window.addEventListener('online', () => { setOffline(false); pumpImages(); });
window.addEventListener('offline', () => setOffline(true));
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !state.user) return;
  tick();
  if (today() !== lastDay) { lastDay = today(); render(); }
  scheduleSync(300);
});
setInterval(() => {
  if (!state.user || document.hidden) return;
  if (today() !== lastDay) { lastDay = today(); render(); }
  scheduleSync(0);
}, 60000);

boot();
