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
import { openNew, openEdit, openSettings, openMore, openSchedule, openArea, openProject, refreshSheet, bindSheetEvents, newDefaults, fromLine, addLines } from './ui/forms.js';
import { bindRowGestures, bindDayDrag } from './ui/gestures.js';
import { calMove } from './ui/calendar.js';
import { splitLines } from './parse.js';
import { pumpImages } from './images.js';
import { startTimer, stopTimer, ensureTick, tick } from './timer.js';
import { applyTheme } from './theme.js';

applyTheme();

/* Section accent: tasks = terracotta, notes = blue, calendar = green, reminders = ochre. Only tasks exist so far. */
const SECTION = { inbox: 'tasks', today: 'tasks', upcoming: 'tasks', someday: 'tasks', archive: 'tasks', timer: 'tasks', calendar: 'calendar' };
const sectionOf = (v) => SECTION[v] || 'tasks'; // area, project and tag views are task views
const TABS = ['inbox', 'today', 'upcoming', 'calendar'];

/* ---------------------------------------------------------------- render */
let lastView = null;

function navButton(n, withCount) {
  let count = '';
  if (withCount) {
    const c = n.id === 'inbox' ? inboxTasks().length : n.id === 'today' ? todayTasks().length : 0;
    if (c) count = '<span class="count">' + c + '</span>';
  }
  return '<button class="nav-b' + (ui.view === n.id ? ' on' : '') + '" data-act="nav" data-view="' + n.id + '"' + (ui.view === n.id ? ' aria-current="page"' : '') + '>' +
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
  const keep = a && (a.id === 'inlineTitle' || a.id === 'archiveSearch') ? { id: a.id, s: a.selectionStart, e: a.selectionEnd } : null;

  $('#sideNav').innerHTML = NAV.map((n) => navButton(n, true)).join('') + '<div class="side-areas">' + sideAreas() + '</div>';
  $('#tabbar').innerHTML =
    NAV.filter((n) => TABS.includes(n.id)).map((n) => navButton(n, true)).join('') +
    '<button class="nav-b' + (!TABS.includes(ui.view) ? ' on' : '') + '" data-act="more">' + icon('more') + '<span class="nav-l">More</span></button>';
  $('#sideFoot').innerHTML = '<button class="side-foot-b" data-act="settings">' + icon('settings') + '<span>Settings</span></button><div class="sync-line">' + syncDot() + '</div>';
  $('#topTitle').innerHTML = wordmark();
  $('#topSync').innerHTML = syncDot();

  document.body.dataset.section = sectionOf(ui.view);
  const v = $('#view');
  v.innerHTML = renderView(ui.view);
  if (lastView !== ui.view) { v.classList.remove('enter'); void v.offsetWidth; v.classList.add('enter'); lastView = ui.view; }
  $('#fab').hidden = ui.view === 'timer' || ui.view === 'archive';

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
  switch (el.dataset.act) {
    case 'nav': go(el.dataset.view); break;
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
});
document.addEventListener('change', (e) => {
  const k = e.target.dataset && e.target.dataset.change;
  if (k === 'sort') { ui.sort = e.target.value; LS.set('ardoise:sort', ui.sort); render(); }
  if (k === 'focusTask') ui.focusTask = e.target.value;
  if (k === 'archiveArea') { ui.archiveArea = e.target.value; render(); }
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
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && state.user) { e.preventDefault(); if (!sheetOpen()) openNew(); }
  else if (e.key === 'Escape' && sheetOpen()) closeSheet();
});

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
}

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
