/* Sheets: quick capture, task editor, settings, "more" menu. Editing saves as you type (no Save button). */
import { $, esc, debounce } from '../util.js';
import { icon } from '../icons.js';
import { today, addDays, nextMonday, fmtShort, fmtNumeric, fmtLong } from '../dates.js';
import { state, getTask, addTask, patchTask, deleteTask, restoreTask, completeTask, reopenTask, pending } from '../store.js';
import { sync, runSync } from '../sync.js';
import { LOCAL_MODE } from '../supa.js';
import { openSheet, setSheet, closeSheet } from './sheet.js';
import { toast } from './toast.js';
import { ui, NAV } from './state.js';
import { setTheme } from '../theme.js';
import { PRIORITY } from './views.js';

const ESTIMATES = [[null, '—'], [15, '15 min'], [60, '1 h'], [240, 'Half day']];

/* ---------------------------------------------------------------- helpers */
function newDefaults() {
  const d = { title: '', due: null, due_time: null, priority: 0, estimate_min: null, someday: false };
  if (ui.view === 'today') d.due = today();
  if (ui.view === 'upcoming') d.due = addDays(today(), 1);
  if (ui.view === 'someday') d.someday = true;
  return d;
}
const cur = () => (ui.sheet.mode === 'new' ? ui.sheet.draft : getTask(ui.sheet.id));
function set(patch) {
  if (patch.due) patch.someday = false;
  if (patch.someday) patch.due = null;
  if (ui.sheet.mode === 'new') Object.assign(ui.sheet.draft, patch);
  else patchTask(ui.sheet.id, patch);
  render();
}
const render = () => setSheet(content());

/* ---------------------------------------------------------------- field groups */
function dateChips(f) {
  const t0 = today(), tm = addDays(t0, 1), nm = nextMonday(t0);
  const preset = f.due === t0 || f.due === tm || f.due === nm;
  const c = (v, label, on) => '<button type="button" class="chip-b' + (on ? ' on' : '') + '" data-act="s-due" data-v="' + v + '">' + label + '</button>';
  return '<div class="field"><span class="label">Date</span><div class="chips">' +
    c('today', 'Today', f.due === t0) + c('tomorrow', 'Tomorrow', f.due === tm) + c('nextmon', 'Next Mon', f.due === nm) +
    '<label class="chip-b pick' + (f.due && !preset ? ' on' : '') + '">' + icon('calendar') + '<span>' + (f.due && !preset ? esc(fmtNumeric(f.due)) : 'Pick') + '</span>' +
    '<input type="date" data-in="due" value="' + esc(f.due || '') + '" aria-label="Pick a date"></label>' +
    (f.due ? c('none', 'Clear', false) : '') +
    '</div>' + (f.due ? '<p class="hint">' + esc(fmtLong(f.due)) + '</p>' : '') + '</div>';
}

function seg(label, act, items, value) {
  return '<div class="field"><span class="label">' + label + '</span><div class="seg" role="group" aria-label="' + label + '">' +
    items.map(([v, l]) => '<button type="button" class="seg-b' + (String(value) === String(v) ? ' on' : '') + '" data-act="' + act + '" data-v="' + (v == null ? '' : v) + '">' + l + '</button>').join('') + '</div></div>';
}

/* ---------------------------------------------------------------- sheet bodies */
function content() {
  const s = ui.sheet;
  if (s.mode === 'settings') return settingsHtml();
  if (s.mode === 'more') return moreHtml();
  const f = cur();
  if (!f) return '<p class="empty">This task no longer exists.</p>';
  const isNew = s.mode === 'new';
  return (
    '<div class="sheet-head"><h2>' + (isNew ? 'New task' : 'Task') + '</h2><button class="icon-b" data-sheet-close aria-label="Close">' + icon('x') + '</button></div>' +
    '<label class="field"><span class="label sr">Title</span><input id="sTitle" class="title-in" placeholder="What needs doing?" value="' + esc(f.title) + '" maxlength="200" autocomplete="off" enterkeyhint="' + (isNew ? 'done' : 'next') + '"></label>' +
    (isNew ? '' : '<label class="field"><span class="label">Notes</span><textarea id="sDesc" rows="4" placeholder="Details, links, anything to remember">' + esc(f.description || '') + '</textarea></label>') +
    dateChips(f) +
    '<div class="field"><span class="label">Time</span><input type="time" data-in="time" value="' + esc(f.due_time || '') + '" aria-label="Time of day"></div>' +
    seg('Priority', 's-prio', PRIORITY.map((l, i) => [i, l]), f.priority || 0) +
    seg('Estimate', 's-est', ESTIMATES, f.estimate_min == null ? '' : f.estimate_min) +
    '<button type="button" class="toggle' + (f.someday ? ' on' : '') + '" data-act="s-someday">' + icon('someday') + '<span>Someday / maybe</span><i></i></button>' +
    (isNew
      ? '<div class="sheet-foot"><button class="btn primary big" data-act="s-add">Add task</button></div>'
      : '<div class="sheet-foot split"><button class="btn danger" data-act="s-delete">' + icon('trash') + ' Delete</button>' +
        '<button class="btn' + (f.completed_at ? '' : ' primary') + '" data-act="s-done">' + (f.completed_at ? 'Reopen' : icon('check') + ' Done') + '</button></div>')
  );
}

function settingsHtml() {
  const p = pending();
  const st = LOCAL_MODE ? 'Local only. No account, no sync.'
    : sync.state === 'synced' && !p ? 'Synced' + (sync.at ? ' at ' + new Date(sync.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '')
    : sync.state === 'syncing' ? 'Syncing…'
    : sync.state === 'offline' ? 'Offline' + (p ? ' · ' + p + ' change(s) waiting' : '')
    : sync.state === 'error' ? 'Sync error' : p ? p + ' change(s) waiting' : 'Not synced yet';
  return (
    '<div class="sheet-head"><h2>Settings</h2><button class="icon-b" data-sheet-close aria-label="Close">' + icon('x') + '</button></div>' +
    '<div class="field"><span class="label">Account</span><p>' + (LOCAL_MODE ? 'Local-only mode' : esc(state.user.email || '')) + '</p>' +
    '<p class="hint">' + esc(st) + '</p>' + (sync.err ? '<p class="err small">' + esc(sync.err) + '</p>' : '') + '</div>' +
    seg('Appearance', 's-theme', [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']], ui.theme) +
    '<div class="sheet-foot split">' + (LOCAL_MODE ? '' : '<button class="btn" data-act="s-sync">' + icon('refresh') + ' Sync now</button><button class="btn danger" data-act="s-logout">' + icon('logout') + ' Log out</button>') + '</div>'
  );
}

function moreHtml() {
  return '<div class="sheet-head"><h2>More</h2><button class="icon-b" data-sheet-close aria-label="Close">' + icon('x') + '</button></div><div class="menu">' +
    NAV.filter((n) => ['someday', 'timer'].includes(n.id)).map((n) => '<button class="menu-i" data-act="s-nav" data-v="' + n.id + '">' + icon(n.icon) + '<span>' + n.label + '</span>' + icon('chevron-right') + '</button>').join('') +
    '<button class="menu-i" data-act="s-settings">' + icon('settings') + '<span>Settings</span>' + icon('chevron-right') + '</button></div>';
}

/* ---------------------------------------------------------------- openers */
export function openNew() {
  ui.sheet = { mode: 'new', draft: newDefaults() };
  openSheet(content(), () => { ui.sheet = null; });
  focusTitle();
}
export function openEdit(id) {
  if (!getTask(id)) return;
  ui.sheet = { mode: 'edit', id };
  openSheet(content(), () => { ui.sheet = null; });
}
export function openSettings() { ui.sheet = { mode: 'settings' }; openSheet(content(), () => { ui.sheet = null; }); }
export function openMore() { ui.sheet = { mode: 'more' }; openSheet(content(), () => { ui.sheet = null; }); }
export const refreshSheet = () => { if (ui.sheet && ui.sheet.mode === 'settings') render(); };

function focusTitle() { setTimeout(() => { const i = $('#sTitle'); if (i) i.focus(); }, 60); }

function submitNew(keepOpen) {
  const d = ui.sheet.draft;
  if (!d.title.trim()) { focusTitle(); return; }
  addTask(d);
  if (keepOpen) { toast('Added'); ui.sheet.draft = newDefaults(); render(); focusTitle(); } else closeSheet();
}

/* ---------------------------------------------------------------- events */
const saveText = debounce((id, patch) => patchTask(id, patch), 250);

export function bindSheetEvents() {
  const root = $('#sheetRoot');

  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-sheet-close]')) { closeSheet(); return; }
    const el = e.target.closest('[data-act]');
    if (!el || !ui.sheet) return;
    const v = el.dataset.v;
    switch (el.dataset.act) {
      case 's-due': {
        const t0 = today();
        set({ due: v === 'today' ? t0 : v === 'tomorrow' ? addDays(t0, 1) : v === 'nextmon' ? nextMonday(t0) : null });
        break;
      }
      case 's-prio': set({ priority: Number(v) }); break;
      case 's-est': set({ estimate_min: v === '' ? null : Number(v) }); break;
      case 's-someday': set({ someday: !cur().someday }); break;
      case 's-add': submitNew(false); break;
      case 's-done': {
        const id = ui.sheet.id, t = getTask(id);
        if (t.completed_at) { reopenTask(id); render(); } else { completeTask(id); closeSheet(); toast('Done', { label: 'Undo', fn: () => reopenTask(id) }); }
        break;
      }
      case 's-delete': {
        const id = ui.sheet.id;
        deleteTask(id); closeSheet();
        toast('Task deleted', { label: 'Undo', fn: () => restoreTask(id) });
        break;
      }
      case 's-theme': setTheme(v); render(); break;
      case 's-sync': runSync(true); break;
      case 's-logout': closeSheet(); window.dispatchEvent(new CustomEvent('ardoise:logout')); break;
      case 's-nav': closeSheet(); window.dispatchEvent(new CustomEvent('ardoise:nav', { detail: v })); break;
      case 's-settings': openSettings(); break;
    }
  });

  root.addEventListener('input', (e) => {
    if (!ui.sheet) return;
    const id = e.target.id;
    if (id === 'sTitle') {
      if (ui.sheet.mode === 'new') ui.sheet.draft.title = e.target.value;
      else if (e.target.value.trim()) saveText(ui.sheet.id, { title: e.target.value });
    } else if (id === 'sDesc') saveText(ui.sheet.id, { description: e.target.value });
  });

  root.addEventListener('change', (e) => {
    if (!ui.sheet) return;
    const k = e.target.dataset.in;
    if (k === 'due') set({ due: e.target.value || null });
    if (k === 'time') set({ due_time: e.target.value || null });
  });

  root.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.id === 'sTitle' && ui.sheet && ui.sheet.mode === 'new') { e.preventDefault(); submitNew(true); }
  });
}
