/* Sheets: smart capture, task editor, schedule, area, project, settings, "more" menu.
   Editing saves as you type (no Save button). Parts of a sheet re-render on their own so typing never loses focus. */
import { $, esc, debounce, uid, linkify } from '../util.js';
import { icon } from '../icons.js';
import { today, addDays, nextMonday, fmtShort, fmtNumeric, fmtLong } from '../dates.js';
import {
  state, getTask, addTask, patchTask, patchTasks, deleteTask, restoreTask, completeTask, reopenTask, pending,
  liveAreas, liveProjects, getArea, getProject, addArea, patchArea, addProject, patchProject, allTags, liveTasks, AREA_COLORS,
} from '../store.js';
import { sync, runSync } from '../sync.js';
import { LOCAL_MODE } from '../supa.js';
import { parse, splitLines } from '../parse.js';
import { suggestArea } from '../learn.js';
import { addImages, removeImage, cachedUrl, hydrateImages, storageUse, fmtBytes, imgSync } from '../images.js';
import { openSheet, setSheet, closeSheet } from './sheet.js';
import { toast } from './toast.js';
import { ui, NAV } from './state.js';
import { setTheme } from '../theme.js';
import { PRIORITY } from './views.js';
import { datePicker, monthOf, shiftMonth } from './datepicker.js';
import { startDrag } from './gestures.js';

const ESTIMATES = [[null, '—'], [15, '15 min'], [60, '1 h'], [240, 'Half day']];
const COLOR_NAMES = { terracotta: 'Terracotta', blue: 'Ink blue', green: 'Forest green', ochre: 'Ochre', graphite: 'Graphite' };
const nav = (v) => window.dispatchEvent(new CustomEvent('ardoise:nav', { detail: v }));

/* ---------------------------------------------------------------- capture defaults and parsing */
/** What a new task starts with, from the view you are in. */
export function newDefaults() {
  const d = { due: null, due_time: null, priority: 0, estimate_min: null, someday: false, area_id: null, project_id: null, tags: [] };
  const v = ui.view;
  if (v === 'today') d.due = today();
  if (v === 'upcoming') d.due = addDays(today(), 1);
  if (v === 'someday') d.someday = true;
  if (v.startsWith('area:')) d.area_id = v.slice(5);
  if (v.startsWith('project:')) { const p = getProject(v.slice(8)); d.project_id = v.slice(8); d.area_id = p ? p.area_id || null : null; }
  if (v.startsWith('tag:')) d.tags = [v.slice(4)];
  return d;
}

/** A task built from one typed line plus the view's defaults. */
export function fromLine(line, base, ignore) {
  base = base || newDefaults();
  const b = Object.assign({}, base);
  const p = parse(line, { areas: liveAreas(), ignore });
  const f = Object.assign(b, { title: p.title || line.trim() });
  ['due', 'due_time', 'priority', 'estimate_min', 'area_id'].forEach((k) => { if (p[k] !== undefined) f[k] = p[k]; });
  if (p.area_id && p.area_id !== base.area_id) f.project_id = null;
  if (p.tags) f.tags = Array.from(new Set((b.tags || []).concat(p.tags)));
  if (f.due) f.someday = false;
  return { task: f, tokens: p.tokens };
}

/** Add several pasted lines at once. Returns the tasks. */
export function addLines(lines, base) {
  const made = lines.map((l) => addTask(fromLine(l, base).task, { batch: true })).filter(Boolean);
  patchTasks([]); // one save + render for the whole batch
  if (made.length) toast('Added ' + made.length + ' tasks', { label: 'Undo', fn: () => patchTasks(made.map((t) => [t.id, { deleted: true }])) });
  return made;
}

/* ---------------------------------------------------------------- sheet state */
const cur = () => (ui.sheet.mode === 'new' ? ui.sheet.draft : getTask(ui.sheet.id));
const isNew = () => ui.sheet && ui.sheet.mode === 'new';

/** Change fields of the task being edited (or the new-task draft) and re-render the sheet. */
function set(patch, opts) {
  if (patch.due) patch.someday = false;
  if (patch.someday) patch.due = null;
  if (patch.area_id !== undefined) {
    const p = getProject(cur().project_id);
    if (p && (p.area_id || null) !== (patch.area_id || null) && patch.project_id === undefined) patch.project_id = null;
  }
  if (isNew()) {
    Object.keys(patch).forEach((k) => ui.sheet.manual.add(k));
    Object.assign(ui.sheet.draft, patch);
  } else patchTask(ui.sheet.id, patch);
  if (!(opts && opts.quiet)) render();
}
const render = () => { setSheet(content()); afterRender(); };
function part(id, html) { const el = $('#' + id); if (el) el.outerHTML = html; afterRender(); }
function afterRender() { hydrateImages($('#sheetRoot')); }

/** Re-read the title of the new task and refresh what was detected in it. */
function reparse() {
  const s = ui.sheet;
  const { task, tokens } = fromLine(s.raw, s.base, s.ignore);
  // Fields the user set by hand win over what the parser found.
  Object.keys(task).forEach((k) => { if (!s.manual.has(k) && k !== 'title') s.draft[k] = task[k]; });
  s.draft.title = task.title;
  s.tokens = tokens;
}

/* ---------------------------------------------------------------- field groups */
function dateField(f) {
  const t0 = today(), tm = addDays(t0, 1), nm = nextMonday(t0);
  const preset = f.due === t0 || f.due === tm || f.due === nm;
  const c = (v, label, on) => '<button type="button" class="chip-b' + (on ? ' on' : '') + '" data-act="s-due" data-v="' + v + '">' + label + '</button>';
  const cal = ui.sheet.cal;
  return '<div class="field" id="fDate"><span class="label">Date</span><div class="chips">' +
    c('today', 'Today', f.due === t0) + c('tomorrow', 'Tomorrow', f.due === tm) + c('nextmon', 'Next Mon', f.due === nm) +
    '<button type="button" class="chip-b' + (f.due && !preset ? ' on' : '') + (cal ? ' open' : '') + '" data-act="s-cal" aria-expanded="' + !!cal + '">' + icon('calendar') +
    '<span>' + (f.due && !preset ? esc(fmtNumeric(f.due)) : 'Pick') + '</span></button>' +
    (f.due ? c('none', 'Clear', false) : '') +
    '</div>' + (cal ? datePicker(cal, f.due) : '') + (f.due ? '<p class="hint">' + esc(fmtLong(f.due)) + '</p>' : '') + '</div>';
}

function seg(label, act, items, value) {
  return '<div class="field"><span class="label">' + label + '</span><div class="seg" role="group" aria-label="' + label + '">' +
    items.map(([v, l]) => '<button type="button" class="seg-b' + (String(value) === String(v) ? ' on' : '') + '" data-act="' + act + '" data-v="' + (v == null ? '' : v) + '">' + l + '</button>').join('') + '</div></div>';
}

function areaField(f) {
  const areas = liveAreas();
  const sug = !f.area_id && !f.project_id && areas.length ? suggestArea(isNew() ? ui.sheet.draft.title : f.title) : null;
  const projects = liveProjects().filter((p) => !p.completed_at && (!f.area_id || (p.area_id || null) === f.area_id || p.id === f.project_id));
  const chip = (a) => '<button type="button" class="chip-b' + (f.area_id === a.id ? ' on' : '') + '" data-act="s-area" data-v="' + esc(a.id) + '"><i class="sw c-' + esc(a.color) + '"></i>' + esc(a.name) + '</button>';
  return '<div class="field" id="fArea"><span class="label">Area</span>' +
    (areas.length
      ? '<div class="chips">' + areas.map(chip).join('') + (f.area_id ? '<button type="button" class="chip-b" data-act="s-area" data-v="">None</button>' : '') + '</div>'
      : '<p class="hint">No areas yet. <button type="button" class="link" data-act="s-new-area">Create one</button> to group tasks (Work, Home, Health…).</p>') +
    (sug ? '<button type="button" class="suggest" data-act="s-area" data-v="' + esc(sug.id) + '">' + icon('area') + 'Looks like <b>' + esc(sug.name) + '</b>. Use it?</button>' : '') +
    (projects.length || f.project_id
      ? '<label class="sub-field"><span class="label sr">Project</span><span class="sel">' + icon('project') + '<select data-in="project" aria-label="Project"><option value="">No project</option>' +
        projects.map((p) => '<option value="' + esc(p.id) + '"' + (f.project_id === p.id ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('') + '</select>' + icon('chevron-down') + '</span></label>'
      : '') +
    '</div>';
}

function tagsField(f) {
  const tags = f.tags || [];
  const known = allTags().filter((g) => !tags.includes(g)).slice(0, 40);
  return '<div class="field" id="fTags"><span class="label">Tags</span><div class="tags-in">' +
    tags.map((g) => '<span class="tag-c"><button type="button" class="tag-l" data-act="s-tag-go" data-v="' + esc(g) + '">#' + esc(g) + '</button>' +
      '<button type="button" class="tag-x" data-act="s-tag-x" data-v="' + esc(g) + '" aria-label="Remove tag ' + esc(g) + '">' + icon('x') + '</button></span>').join('') +
    '<input id="sTagIn" list="tagList" placeholder="' + (tags.length ? 'Add…' : 'Add a tag') + '" autocomplete="off" autocapitalize="off" enterkeyhint="done" aria-label="Add a tag">' +
    '<datalist id="tagList">' + known.map((g) => '<option value="' + esc(g) + '">').join('') + '</datalist></div></div>';
}

function checklistField(f) {
  const items = f.checklist || [];
  const done = items.filter((c) => c.done).length;
  return '<div class="field" id="fCheck"><span class="label">Checklist' + (items.length ? ' <span class="muted">' + done + '/' + items.length + '</span>' : '') + '</span>' +
    '<ul class="cl">' + items.map((c) =>
      '<li class="cl-i' + (c.done ? ' done' : '') + '" data-id="' + esc(c.id) + '">' +
      '<span class="cl-grip" data-grip aria-hidden="true">' + icon('grip') + '</span>' +
      '<button type="button" class="check sm' + (c.done ? ' on' : '') + '" data-act="s-cl-toggle" data-v="' + esc(c.id) + '" aria-label="' + (c.done ? 'Untick' : 'Tick') + '">' + icon('check') + '</button>' +
      '<input class="cl-t" data-cl="' + esc(c.id) + '" value="' + esc(c.text) + '" aria-label="Checklist item" enterkeyhint="next">' +
      '<button type="button" class="icon-b cl-x" data-act="s-cl-x" data-v="' + esc(c.id) + '" aria-label="Remove item">' + icon('x') + '</button></li>').join('') +
    '</ul><div class="cl-add">' + icon('plus') + '<input id="sClAdd" placeholder="Add an item" autocomplete="off" enterkeyhint="done" aria-label="Add a checklist item"></div></div>';
}

function notesField(f) {
  const editing = ui.sheet.editNotes || !f.description;
  return '<div class="field" id="fNotes"><span class="label">Notes</span>' +
    (editing
      ? '<textarea id="sDesc" rows="4" placeholder="Details, links, anything to remember">' + esc(f.description || '') + '</textarea>'
      : '<div class="notes-view" data-act="s-notes-edit" tabindex="0" role="button" aria-label="Edit notes">' + linkify(f.description) + '</div>') + '</div>';
}

function imagesField(f) {
  const imgs = f.images || [];
  return '<div class="field" id="fImages"><span class="label">Images</span><div class="thumbs">' +
    imgs.map((im) => {
      const u = cachedUrl(im.id);
      return '<button type="button" class="thumb" data-act="s-img" data-v="' + esc(im.id) + '" aria-label="Open image"><img alt="" data-img="' + esc(im.id) + '" data-path="' + esc(im.path) + '"' + (u ? ' src="' + esc(u) + '"' : '') + '></button>';
    }).join('') +
    '<label class="thumb add" aria-label="Add images">' + icon('image') + '<span>Add</span><input type="file" accept="image/*" multiple data-in="images"></label></div>' +
    (ui.sheet.imgBusy ? '<p class="hint">Preparing image…</p>' : '') + '</div>';
}

/* ---------------------------------------------------------------- sheet bodies */
const closeB = '<button class="icon-b" data-sheet-close aria-label="Close">' + icon('x') + '</button>';

function content() {
  const s = ui.sheet;
  if (s.mode === 'settings') return settingsHtml();
  if (s.mode === 'more') return moreHtml();
  if (s.mode === 'area') return areaHtml();
  if (s.mode === 'project') return projectHtml();
  if (s.mode === 'schedule') return scheduleHtml();
  const f = cur();
  if (!f) return '<p class="empty">This task no longer exists.</p>';
  if (s.mode === 'new') {
    return '<div class="sheet-head"><h2>New task</h2>' + closeB + '</div>' +
      '<label class="field"><span class="label sr">Title</span><input id="sTitle" class="title-in" placeholder="Call the dentist demain 14h #health" value="' + esc(s.raw) + '" maxlength="300" autocomplete="off" enterkeyhint="done"></label>' +
      liveHtml(f);
  }
  return (
    '<div class="sheet-head"><h2>Task</h2>' + closeB + '</div>' +
    '<label class="field"><span class="label sr">Title</span><input id="sTitle" class="title-in" placeholder="What needs doing?" value="' + esc(f.title) + '" maxlength="300" autocomplete="off" enterkeyhint="done"></label>' +
    notesField(f) + checklistField(f) + dateField(f) +
    '<div class="field"><span class="label">Time</span><input type="time" data-in="time" value="' + esc(f.due_time || '') + '" aria-label="Time of day"></div>' +
    seg('Priority', 's-prio', PRIORITY.map((l, i) => [i, l]), f.priority || 0) +
    seg('Estimate', 's-est', ESTIMATES, f.estimate_min == null ? '' : f.estimate_min) +
    areaField(f) + tagsField(f) + imagesField(f) +
    '<button type="button" class="toggle' + (f.someday ? ' on' : '') + '" data-act="s-someday">' + icon('someday') + '<span>Someday / maybe</span><i></i></button>' +
    '<div class="sheet-foot split"><button class="btn danger" data-act="s-delete">' + icon('trash') + ' Delete</button>' +
    '<button class="btn' + (f.completed_at ? '' : ' primary') + '" data-act="s-done">' + (f.completed_at ? 'Reopen' : icon('check') + ' Done') + '</button></div>'
  );
}

/** Everything under the title of the new-task sheet (re-rendered as you type). */
function liveHtml(f) {
  const s = ui.sheet;
  const tok = (s.tokens || []).map((t) => {
    const label = t.kind === 'date' ? fmtShort(t.due) : t.kind === 'time' ? t.time : t.label;
    return '<span class="det k-' + t.kind + '">' + icon(t.kind === 'date' ? 'calendar' : t.kind === 'time' ? 'clock' : t.kind === 'priority' ? 'flag' : t.kind === 'area' ? 'area' : t.kind === 'tag' ? 'tag' : 'timer') +
      esc(label) + (t.text ? '<button type="button" data-act="s-ignore" data-v="' + t.kind + '" aria-label="Keep “' + esc(t.text) + '” in the title">' + icon('x') + '</button>' : '') + '</span>';
  }).join('');
  return '<div id="sLive">' +
    (tok ? '<div class="detected" aria-live="polite">' + tok + '</div>' : '<p class="hint cap-hint">Type dates in French: <i>demain 14h</i>, <i>lundi prochain</i>, <i>le 15</i>. <i>#area</i> or <i>#tag</i>, <i>!</i> to <i>!!!</i> for priority, <i>~1h</i> for an estimate. Paste several lines to add several tasks.</p>') +
    dateField(f) +
    '<div class="field"><span class="label">Time</span><input type="time" data-in="time" value="' + esc(f.due_time || '') + '" aria-label="Time of day"></div>' +
    seg('Priority', 's-prio', PRIORITY.map((l, i) => [i, l]), f.priority || 0) +
    seg('Estimate', 's-est', ESTIMATES, f.estimate_min == null ? '' : f.estimate_min) +
    areaField(f) +
    ((f.tags || []).length ? '<div class="field"><span class="label">Tags</span><p class="hint">' + f.tags.map((g) => '#' + esc(g)).join(' ') + '</p></div>' : '') +
    '<button type="button" class="toggle' + (f.someday ? ' on' : '') + '" data-act="s-someday">' + icon('someday') + '<span>Someday / maybe</span><i></i></button>' +
    '<div class="sheet-foot"><button class="btn primary big" data-act="s-add">Add task</button></div></div>';
}

function scheduleHtml() {
  const f = getTask(ui.sheet.id);
  if (!f) return '<p class="empty">This task no longer exists.</p>';
  const t0 = today();
  const c = (v, label, on) => '<button type="button" class="chip-b' + (on ? ' on' : '') + '" data-act="sc-pick" data-v="' + v + '">' + label + '</button>';
  return '<div class="sheet-head"><h2>Schedule</h2>' + closeB + '</div><p class="sched-t">' + esc(f.title) + '</p>' +
    '<div class="chips">' + c('today', 'Today', f.due === t0) + c('tomorrow', 'Tomorrow', f.due === addDays(t0, 1)) + c('nextmon', 'Next Mon', f.due === nextMonday(t0)) +
    c('someday', 'Someday', f.someday) + (f.due || f.someday ? c('none', 'No date', false) : '') + '</div>' +
    datePicker(ui.sheet.cal || monthOf(f.due), f.due);
}

function areaHtml() {
  const s = ui.sheet;
  const a = s.id ? getArea(s.id) : s.draft;
  if (!a) return '<p class="empty">This area no longer exists.</p>';
  return '<div class="sheet-head"><h2>' + (s.id ? 'Area' : 'New area') + '</h2>' + closeB + '</div>' +
    '<label class="field"><span class="label">Name</span><input id="aName" class="title-in" value="' + esc(a.name) + '" placeholder="Work, Home, Health…" maxlength="60" autocomplete="off" enterkeyhint="done"></label>' +
    '<div class="field"><span class="label">Colour</span><div class="swatches" role="radiogroup" aria-label="Colour">' +
    AREA_COLORS.map((c) => '<button type="button" class="swatch c-' + c + (a.color === c ? ' on' : '') + '" data-act="a-color" data-v="' + c + '" role="radio" aria-checked="' + (a.color === c) + '" aria-label="' + COLOR_NAMES[c] + '"></button>').join('') +
    '</div></div>' +
    (s.id
      ? '<div class="sheet-foot split"><button class="btn danger" data-act="a-delete">' + icon('trash') + ' Delete area</button><button class="btn" data-act="a-open">Open</button></div>' +
        '<p class="hint">Deleting an area keeps its tasks; they lose the area.</p>'
      : '<div class="sheet-foot"><button class="btn primary big" data-act="a-add">Create area</button></div>');
}

function projectHtml() {
  const s = ui.sheet;
  const p = s.id ? getProject(s.id) : s.draft;
  if (!p) return '<p class="empty">This project no longer exists.</p>';
  const areas = liveAreas();
  return '<div class="sheet-head"><h2>' + (s.id ? 'Project' : 'New project') + '</h2>' + closeB + '</div>' +
    '<label class="field"><span class="label">Name</span><input id="pName" class="title-in" value="' + esc(p.name) + '" placeholder="A goal with several steps" maxlength="80" autocomplete="off" enterkeyhint="done"></label>' +
    (areas.length ? '<div class="field"><span class="label">Area</span><div class="chips">' +
      areas.map((a) => '<button type="button" class="chip-b' + (p.area_id === a.id ? ' on' : '') + '" data-act="p-area" data-v="' + esc(a.id) + '"><i class="sw c-' + esc(a.color) + '"></i>' + esc(a.name) + '</button>').join('') +
      '<button type="button" class="chip-b' + (!p.area_id ? ' on' : '') + '" data-act="p-area" data-v="">None</button></div></div>' : '') +
    '<label class="field"><span class="label">Notes</span><textarea id="pNotes" rows="3" placeholder="Goal, links, context">' + esc(p.notes || '') + '</textarea></label>' +
    (s.id
      ? '<div class="sheet-foot split"><button class="btn danger" data-act="p-delete">' + icon('trash') + ' Delete</button>' +
        '<button class="btn' + (p.completed_at ? '' : ' primary') + '" data-act="p-done">' + (p.completed_at ? 'Reopen project' : icon('check') + ' Complete project') + '</button></div>'
      : '<div class="sheet-foot"><button class="btn primary big" data-act="p-add">Create project</button></div>');
}

function settingsHtml() {
  const p = pending();
  const st = LOCAL_MODE ? 'Local only. No account, no sync.'
    : sync.state === 'synced' && !p ? 'Synced' + (sync.at ? ' at ' + new Date(sync.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '')
    : sync.state === 'syncing' ? 'Syncing…'
    : sync.state === 'offline' ? 'Offline' + (p ? ' · ' + p + ' change(s) waiting' : '')
    : sync.state === 'error' ? 'Sync error' : p ? p + ' change(s) waiting' : 'Not synced yet';
  const use = ui.sheet.use;
  return (
    '<div class="sheet-head"><h2>Settings</h2>' + closeB + '</div>' +
    '<div class="field"><span class="label">Account</span><p>' + (LOCAL_MODE ? 'Local-only mode' : esc(state.user.email || '')) + '</p>' +
    '<p class="hint">' + esc(st) + '</p>' + (sync.err ? '<p class="err small">' + esc(sync.err) + '</p>' : '') + '</div>' +
    '<div class="field"><span class="label">Images</span><p class="hint">' +
    (LOCAL_MODE ? 'Kept on this device only.' : use ? fmtBytes(use.used) + (use.max != null ? ' of ' + fmtBytes(use.max) + ' used' : ' used, no limit') : 'Usage unknown while offline.') +
    (imgSync.waiting ? ' · ' + imgSync.waiting + ' waiting to upload' : '') + '</p>' +
    (imgSync.err ? '<p class="err small">' + esc(imgSync.err) + '</p>' : '') + '</div>' +
    seg('Appearance', 's-theme', [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']], ui.theme) +
    '<div class="sheet-foot split">' + (LOCAL_MODE ? '' : '<button class="btn" data-act="s-sync">' + icon('refresh') + ' Sync now</button><button class="btn danger" data-act="s-logout">' + icon('logout') + ' Log out</button>') + '</div>'
  );
}

function moreHtml() {
  const areas = liveAreas();
  return '<div class="sheet-head"><h2>More</h2>' + closeB + '</div><div class="menu">' +
    NAV.filter((n) => ['someday', 'timer'].includes(n.id)).map((n) => '<button class="menu-i" data-act="s-nav" data-v="' + n.id + '">' + icon(n.icon) + '<span>' + n.label + '</span>' + icon('chevron-right') + '</button>').join('') +
    '</div><div class="menu-h">Areas</div><div class="menu">' +
    areas.map((a) => '<button class="menu-i" data-act="s-nav" data-v="area:' + esc(a.id) + '"><i class="sw c-' + esc(a.color) + '"></i><span>' + esc(a.name) + '</span>' + icon('chevron-right') + '</button>' +
      liveProjects(a.id).filter((p) => !p.completed_at).map((p) => '<button class="menu-i sub" data-act="s-nav" data-v="project:' + esc(p.id) + '">' + icon('project') + '<span>' + esc(p.name) + '</span>' + icon('chevron-right') + '</button>').join('')).join('') +
    liveProjects(null).filter((p) => !p.completed_at).map((p) => '<button class="menu-i" data-act="s-nav" data-v="project:' + esc(p.id) + '">' + icon('project') + '<span>' + esc(p.name) + '</span>' + icon('chevron-right') + '</button>').join('') +
    '<button class="menu-i muted-i" data-act="s-new-area">' + icon('plus') + '<span>New area</span></button>' +
    '<button class="menu-i muted-i" data-act="s-new-project">' + icon('plus') + '<span>New project</span></button></div>' +
    '<div class="menu"><button class="menu-i" data-act="s-settings">' + icon('settings') + '<span>Settings</span>' + icon('chevron-right') + '</button></div>';
}

/* ---------------------------------------------------------------- openers */
const done = () => { ui.sheet = null; };
export function openNew(raw) {
  const base = newDefaults();
  ui.sheet = { mode: 'new', base, raw: raw || '', draft: Object.assign({ title: '' }, base), manual: new Set(), ignore: new Set(), tokens: [] };
  if (raw) reparse();
  openSheet(content(), done);
  focusTitle();
}
export function openEdit(id) {
  if (!getTask(id)) return;
  ui.sheet = { mode: 'edit', id };
  openSheet(content(), done);
  afterRender();
}
export function openSchedule(id) {
  const t = getTask(id);
  if (!t) return;
  ui.sheet = { mode: 'schedule', id, cal: monthOf(t.due) };
  openSheet(content(), done);
}
export function openArea(id) {
  ui.sheet = id ? { mode: 'area', id } : { mode: 'area', draft: { name: '', color: AREA_COLORS[liveAreas().length % AREA_COLORS.length] } };
  openSheet(content(), done);
  if (!id) setTimeout(() => { const i = $('#aName'); if (i) i.focus(); }, 60);
}
export function openProject(id, areaId) {
  ui.sheet = id ? { mode: 'project', id } : { mode: 'project', draft: { name: '', area_id: areaId || null, notes: '' } };
  openSheet(content(), done);
  if (!id) setTimeout(() => { const i = $('#pName'); if (i) i.focus(); }, 60);
}
export function openSettings() {
  ui.sheet = { mode: 'settings' };
  openSheet(content(), done);
  storageUse().then((u) => { if (ui.sheet && ui.sheet.mode === 'settings') { ui.sheet.use = u; render(); } });
}
export function openMore() { ui.sheet = { mode: 'more' }; openSheet(content(), done); }
export const refreshSheet = () => { if (ui.sheet && ui.sheet.mode === 'settings') render(); };

function focusTitle() { setTimeout(() => { const i = $('#sTitle'); if (i) { i.focus(); const n = i.value.length; try { i.setSelectionRange(n, n); } catch (e) {} } }, 60); }

function submitNew(keepOpen) {
  const s = ui.sheet;
  if (!s.raw.trim()) { focusTitle(); return; }
  reparse();
  addTask(Object.assign({}, s.draft));
  if (keepOpen) {
    toast('Added');
    openNew();
  } else closeSheet();
}

/* ---------------------------------------------------------------- lightbox */
function openLightbox(taskId, imgId) {
  const t = getTask(taskId);
  const im = t && (t.images || []).find((i) => i.id === imgId);
  if (!im) return;
  const el = document.createElement('div');
  el.className = 'lightbox';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Image');
  const u = cachedUrl(im.id);
  el.innerHTML = '<img alt="" data-img="' + esc(im.id) + '" data-path="' + esc(im.path) + '"' + (u ? ' src="' + esc(u) + '"' : '') + '>' +
    '<div class="lb-bar"><button class="btn danger" data-lb="del">' + icon('trash') + ' Remove</button><button class="btn" data-lb="close">Close</button></div>';
  document.body.appendChild(el);
  hydrateImages(el);
  requestAnimationFrame(() => el.classList.add('in'));
  const close = () => { el.classList.remove('in'); setTimeout(() => el.remove(), 250); document.removeEventListener('keydown', key, true); };
  const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  document.addEventListener('keydown', key, true);
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-lb]');
    if (!b && e.target.tagName === 'IMG') return;
    if (b && b.dataset.lb === 'del') { await removeImage(taskId, imgId); if (ui.sheet && ui.sheet.id === taskId) part('fImages', imagesField(getTask(taskId))); toast('Image removed'); }
    close();
  });
}

async function attach(files) {
  const id = ui.sheet && ui.sheet.id;
  if (!id || !files || !files.length) return;
  ui.sheet.imgBusy = true; part('fImages', imagesField(getTask(id)));
  try {
    await addImages(id, files);
  } catch (err) {
    toast((err && err.message) || 'Could not add the image');
  } finally {
    if (ui.sheet && ui.sheet.id === id) { ui.sheet.imgBusy = false; part('fImages', imagesField(getTask(id))); }
  }
}

/* ---------------------------------------------------------------- checklist helpers */
function setChecklist(list, opts) {
  set({ checklist: list }, { quiet: true });
  if (!(opts && opts.quiet)) part('fCheck', checklistField(cur()));
}
const saveText = debounce((id, patch) => patchTask(id, patch), 250);

function addTag(raw) {
  const tag = String(raw || '').replace(/^[\s,#]+|[\s,]+$/g, '').replace(/[\s,]+/g, '-').toLowerCase();
  if (!tag) return;
  const tags = cur().tags || [];
  if (!tags.includes(tag)) set({ tags: tags.concat(tag) }, { quiet: true });
  part('fTags', tagsField(cur()));
  const i = $('#sTagIn'); if (i) i.focus();
}

/* ---------------------------------------------------------------- events */
export function bindSheetEvents() {
  const root = $('#sheetRoot');

  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-sheet-close]')) { closeSheet(); return; }
    const el = e.target.closest('[data-act]');
    if (!el || !ui.sheet || e.target.closest('a')) return;
    const v = el.dataset.v;
    const s = ui.sheet;
    const t0 = today();
    const dayFor = (k) => (k === 'today' ? t0 : k === 'tomorrow' ? addDays(t0, 1) : k === 'nextmon' ? nextMonday(t0) : null);
    switch (el.dataset.act) {
      case 's-due': s.cal = null; set({ due: dayFor(v) }); break;
      case 's-cal': s.cal = s.cal ? null : monthOf(cur().due); render(); break;
      case 'dp-month': s.cal = shiftMonth(s.cal || monthOf(), Number(v)); if (s.mode === 'schedule') render(); else part('fDate', dateField(cur())); break;
      case 'dp-day':
        if (s.mode === 'schedule') { schedule(s.id, { due: v, someday: false }); break; }
        s.cal = null; set({ due: v }); break;
      case 'sc-pick':
        if (v === 'someday') schedule(s.id, { someday: true, due: null });
        else if (v === 'none') schedule(s.id, { someday: false, due: null });
        else schedule(s.id, { due: dayFor(v), someday: false });
        break;
      case 's-prio': set({ priority: Number(v) }); break;
      case 's-est': set({ estimate_min: v === '' ? null : Number(v) }); break;
      case 's-someday': set({ someday: !cur().someday }); break;
      case 's-area': set({ area_id: v || null }); break;
      case 's-ignore': s.ignore.add(v); if (v === 'area') s.ignore.add('tag'); reparse(); part('sLive', liveHtml(s.draft)); break;
      case 's-add': submitNew(false); break;
      case 's-notes-edit': s.editNotes = true; part('fNotes', notesField(cur())); setTimeout(() => { const d = $('#sDesc'); if (d) d.focus(); }, 0); break;
      case 's-cl-toggle': setChecklist((cur().checklist || []).map((c) => (c.id === v ? Object.assign({}, c, { done: !c.done }) : c))); break;
      case 's-cl-x': setChecklist((cur().checklist || []).filter((c) => c.id !== v)); break;
      case 's-tag-x': set({ tags: (cur().tags || []).filter((g) => g !== v) }, { quiet: true }); part('fTags', tagsField(cur())); break;
      case 's-tag-go': closeSheet(); nav('tag:' + v); break;
      case 's-img': openLightbox(s.id, v); break;
      case 's-done': {
        const id = s.id, t = getTask(id);
        if (t.completed_at) { reopenTask(id); render(); } else { completeTask(id); closeSheet(); toast('Done', { label: 'Undo', fn: () => reopenTask(id) }); }
        break;
      }
      case 's-delete': {
        const id = s.id;
        deleteTask(id); closeSheet();
        toast('Task deleted', { label: 'Undo', fn: () => restoreTask(id) });
        break;
      }
      /* areas */
      case 's-new-area': openArea(); break;
      case 's-new-project': openProject(null, ui.view.startsWith('area:') ? ui.view.slice(5) : null); break;
      case 'a-color': if (s.id) patchArea(s.id, { color: v }); else s.draft.color = v; render(); break;
      case 'a-add': {
        const a = addArea(s.draft);
        if (!a) { const i = $('#aName'); if (i) i.focus(); break; }
        closeSheet(); nav('area:' + a.id);
        break;
      }
      case 'a-open': closeSheet(); nav('area:' + s.id); break;
      case 'a-delete': {
        const id = s.id;
        const tasks = liveTasks().filter((t) => t.area_id === id).map((t) => t.id);
        const projs = liveProjects(id).map((p) => p.id);
        patchArea(id, { deleted: true });
        if (tasks.length) patchTasks(tasks.map((tid) => [tid, { area_id: null }]));
        projs.forEach((pid) => patchProject(pid, { area_id: null }));
        closeSheet();
        if (ui.view === 'area:' + id) nav('today');
        toast('Area deleted', { label: 'Undo', fn: () => { patchArea(id, { deleted: false }); patchTasks(tasks.map((tid) => [tid, { area_id: id }])); projs.forEach((pid) => patchProject(pid, { area_id: id })); } });
        break;
      }
      /* projects */
      case 'p-area': if (s.id) patchProject(s.id, { area_id: v || null }); else s.draft.area_id = v || null; render(); break;
      case 'p-add': {
        const p = addProject(s.draft);
        if (!p) { const i = $('#pName'); if (i) i.focus(); break; }
        closeSheet(); nav('project:' + p.id);
        break;
      }
      case 'p-done': {
        const p = getProject(s.id);
        patchProject(s.id, { completed_at: p.completed_at ? null : new Date().toISOString() });
        if (!p.completed_at) { const id = s.id; closeSheet(); toast('Project completed', { label: 'Undo', fn: () => patchProject(id, { completed_at: null }) }); } else render();
        break;
      }
      case 'p-delete': {
        const id = s.id;
        const tasks = liveTasks().filter((t) => t.project_id === id).map((t) => t.id);
        patchProject(id, { deleted: true });
        if (tasks.length) patchTasks(tasks.map((tid) => [tid, { project_id: null }]));
        closeSheet();
        if (ui.view === 'project:' + id) nav('today');
        toast('Project deleted', { label: 'Undo', fn: () => { patchProject(id, { deleted: false }); patchTasks(tasks.map((tid) => [tid, { project_id: id }])); } });
        break;
      }
      /* settings / menu */
      case 's-theme': setTheme(v); render(); break;
      case 's-sync': runSync(true); break;
      case 's-logout': closeSheet(); window.dispatchEvent(new CustomEvent('ardoise:logout')); break;
      case 's-nav': closeSheet(); nav(v); break;
      case 's-settings': openSettings(); break;
    }
  });

  root.addEventListener('keydown', (e) => {
    const s = ui.sheet;
    if (!s) return;
    if (e.key === 'Enter' && e.target.dataset && e.target.dataset.act === 's-notes-edit') { e.preventDefault(); e.target.click(); return; }
    if (e.key !== 'Enter' || e.isComposing) return;
    const id = e.target.id;
    if (id === 'sTitle' && s.mode === 'new') { e.preventDefault(); submitNew(true); }
    else if (id === 'sTitle') { e.preventDefault(); e.target.blur(); }
    else if (id === 'sClAdd') {
      e.preventDefault();
      const text = e.target.value.trim();
      if (!text) return;
      setChecklist((cur().checklist || []).concat({ id: uid(), text, done: false }));
      const i = $('#sClAdd'); if (i) i.focus();
    } else if (e.target.dataset.cl) { e.preventDefault(); const i = $('#sClAdd'); if (i) i.focus(); }
    else if (id === 'sTagIn') { e.preventDefault(); addTag(e.target.value); }
    else if (id === 'aName' && !s.id) { e.preventDefault(); $('[data-act="a-add"]').click(); }
    else if (id === 'pName' && !s.id) { e.preventDefault(); $('[data-act="p-add"]').click(); }
  });

  root.addEventListener('input', (e) => {
    const s = ui.sheet;
    if (!s) return;
    const el = e.target, id = el.id;
    if (id === 'sTitle') {
      if (s.mode === 'new') { s.raw = el.value; reparse(); part('sLive', liveHtml(s.draft)); }
      else if (el.value.trim()) saveText(s.id, { title: el.value });
    } else if (id === 'sDesc') saveText(s.id, { description: el.value });
    else if (el.dataset.cl) {
      const list = (cur().checklist || []).map((c) => (c.id === el.dataset.cl ? Object.assign({}, c, { text: el.value }) : c));
      saveText(s.id, { checklist: list });
    } else if (id === 'sTagIn' && /[,\s]$/.test(el.value)) addTag(el.value);
    else if (id === 'sTagIn' && el.value && allTags().includes(el.value.toLowerCase()) && e.inputType === 'insertReplacementText') addTag(el.value);
    else if (id === 'aName') { if (s.id) debouncedArea(s.id, el.value); else s.draft.name = el.value; }
    else if (id === 'pName') { if (s.id) debouncedProject(s.id, { name: el.value }); else s.draft.name = el.value; }
    else if (id === 'pNotes') { if (s.id) debouncedProject(s.id, { notes: el.value }); else s.draft.notes = el.value; }
  });

  root.addEventListener('change', (e) => {
    const s = ui.sheet;
    if (!s) return;
    const k = e.target.dataset.in;
    if (k === 'time') set({ due_time: e.target.value || null }, { quiet: true });
    if (k === 'project') {
      const p = getProject(e.target.value);
      set(p ? { project_id: p.id, area_id: p.area_id || cur().area_id || null } : { project_id: null });
    }
    if (k === 'images') { attach(e.target.files); e.target.value = ''; }
    if (e.target.id === 'sTagIn' && e.target.value) addTag(e.target.value);
  });

  // Notes go back to showing clickable links when you leave them.
  root.addEventListener('focusout', (e) => {
    const s = ui.sheet;
    if (!s || e.target.id !== 'sDesc') return;
    s.editNotes = false;
    const t = cur();
    if (t && e.target.value !== t.description) patchTask(s.id, { description: e.target.value });
    setTimeout(() => { if (ui.sheet === s && document.activeElement && document.activeElement.id !== 'sDesc') part('fNotes', notesField(cur())); }, 120);
  });

  root.addEventListener('paste', (e) => {
    const s = ui.sheet;
    if (!s) return;
    const cd = e.clipboardData;
    if (!cd) return;
    const files = Array.from(cd.files || []).filter((f) => /^image\//.test(f.type));
    if (files.length && s.mode === 'edit') { e.preventDefault(); attach(files); return; }
    if (e.target.id === 'sTitle' && s.mode === 'new') {
      const lines = splitLines(cd.getData('text'));
      if (lines.length > 1) { e.preventDefault(); addLines(lines, s.base); closeSheet(); }
    }
    if (e.target.id === 'sClAdd' && s.mode === 'edit') {
      const lines = splitLines(cd.getData('text'));
      if (lines.length > 1) { e.preventDefault(); setChecklist((cur().checklist || []).concat(lines.map((text) => ({ id: uid(), text, done: false })))); }
    }
  });

  // Checklist reorder by the grip.
  root.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest('[data-grip]');
    if (!grip || !ui.sheet || ui.sheet.mode !== 'edit') return;
    e.preventDefault();
    const li = grip.closest('.cl-i');
    startDrag(e, li, '.cl-i', (ids) => {
      const byId = new Map((cur().checklist || []).map((c) => [c.id, c]));
      setChecklist(ids.map((i) => byId.get(i)).filter(Boolean));
    });
  });
}

const debouncedArea = debounce((id, name) => { if (name.trim()) patchArea(id, { name: name.trim() }); }, 300);
const debouncedProject = debounce((id, patch) => { if (patch.name !== undefined && !patch.name.trim()) return; patchProject(id, patch); }, 300);

/** Apply a schedule choice from the swipe-left sheet, with undo. */
function schedule(id, patch) {
  const t = getTask(id);
  if (!t) return;
  const before = { due: t.due, someday: t.someday };
  patchTask(id, patch);
  closeSheet();
  const label = patch.someday ? 'Moved to Someday' : patch.due ? 'Scheduled for ' + fmtShort(patch.due) : 'Date removed';
  toast(label, { label: 'Undo', fn: () => patchTask(id, before) });
}

