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
import { normalize, describe } from '../recur.js';
import { seriesHistory } from '../store.js';
import { sb } from '../supa.js';
import { parseKey } from '../dates.js';
import { startDrag } from './gestures.js';
import { remoteOn, gcalStatus, gcalConnect, gcalDisconnect, gcalSync, pushSupported, pushState, enablePush, disablePush, pushTest } from '../remote.js';

const ESTIMATES = [[null, '—'], [15, '15 min'], [60, '1 h'], [240, 'Half day']];
const COLOR_NAMES = { terracotta: 'Terracotta', blue: 'Ink blue', green: 'Forest green', ochre: 'Ochre', graphite: 'Graphite' };
const nav = (v) => window.dispatchEvent(new CustomEvent('ardoise:nav', { detail: v }));

/* ---------------------------------------------------------------- capture defaults and parsing */
/** What a new task starts with, from the view you are in. */
export function newDefaults() {
  const d = { due: null, due_time: null, priority: 0, estimate_min: null, someday: false, area_id: null, project_id: null, tags: [], recurrence: null };
  const v = ui.view;
  if (v === 'today') d.due = today();
  if (v === 'upcoming') d.due = addDays(today(), 1);
  if (v === 'someday') d.someday = true;
  if (v.startsWith('area:')) d.area_id = v.slice(5);
  if (v.startsWith('project:')) { const p = getProject(v.slice(8)); d.project_id = v.slice(8); d.area_id = p ? p.area_id || null : null; }
  if (v.startsWith('tag:')) d.tags = [v.slice(4)];
  if (v === 'calendar') d.due = ui.calDay || today();
  return d;
}

/** A task built from one typed line plus the view's defaults. */
export function fromLine(line, base, ignore) {
  base = base || newDefaults();
  const b = Object.assign({}, base);
  const p = parse(line, { areas: liveAreas(), ignore });
  const f = Object.assign(b, { title: p.title || line.trim() });
  ['due', 'due_time', 'priority', 'estimate_min', 'area_id', 'recurrence'].forEach((k) => { if (p[k] !== undefined) f[k] = p[k]; });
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

/* Reminder before a timed task: null = default (10 min), -1 = none. Sent by push and shown by Google Calendar. */
const REMINDERS = [[-1, 'None'], [0, 'At time'], [10, '10 min'], [30, '30 min'], [60, '1 h']];
function remindField(f) {
  if (!f.due_time || !f.due) return '';
  return seg('Remind me', 's-remind', REMINDERS, f.remind_min == null ? 10 : f.remind_min) +
    (f.remind_min !== -1 && !LOCAL_MODE ? '<p class="hint remind-hint">Before the time, on devices where notifications are on (Settings).</p>' : '');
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

const ISO = (k) => ((parseKey(k).getDay() + 6) % 7) + 1;
const WD1 = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
const WDL = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];

function repeatField(f) {
  const r = normalize(f.recurrence);
  const freq = r ? r.freq : '';
  const unit = { daily: ['day', 'days'], weekly: ['week', 'weeks'], monthly: ['month', 'months'], yearly: ['year', 'years'] }[freq];
  let html = '<div class="field" id="fRepeat"><span class="label">Repeat</span><div class="seg" role="group" aria-label="Repeat">' +
    [['', 'Never'], ['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['yearly', 'Yearly']]
      .map(([v, l]) => '<button type="button" class="seg-b' + (freq === v ? ' on' : '') + '" data-act="s-rep" data-v="' + v + '">' + l + '</button>').join('') + '</div>';
  if (r) {
    html += '<div class="rep-opts"><label class="rep-n">Every <input type="number" min="1" max="365" inputmode="numeric" data-in="rep-n" value="' + r.interval + '" aria-label="Interval"> ' + unit[r.interval === 1 ? 0 : 1] + '</label>';
    if (freq === 'weekly') {
      const days = r.days && r.days.length ? r.days : [ISO(f.due || today())];
      html += '<div class="wdays" role="group" aria-label="Days of the week">' + WD1.map((l, i) =>
        '<button type="button" class="wd' + (days.includes(i + 1) ? ' on' : '') + '" data-act="s-rep-day" data-v="' + (i + 1) + '" aria-pressed="' + days.includes(i + 1) + '" aria-label="' + WDL[i] + '">' + l + '</button>').join('') + '</div>';
    }
    html += '<div class="seg" role="group" aria-label="Next occurrence">' +
      [['fixed', 'On schedule'], ['after', 'After completion']].map(([v, l]) => '<button type="button" class="seg-b' + (r.mode === v ? ' on' : '') + '" data-act="s-rep-mode" data-v="' + v + '">' + l + '</button>').join('') + '</div></div>' +
      '<p class="hint">' + esc(describe(r, f.due).replace(/\.$/, '')) + '. ' + (r.mode === 'after' ? 'The next one is created when you complete this one, counted from that day.' : 'The next one is created when you complete this one.') + '</p>';
    const hist = !isNew() && r.series ? seriesHistory(r.series) : [];
    if (hist.length) html += '<p class="hint">' + icon('archive') + ' Done ' + hist.length + ' time' + (hist.length > 1 ? 's' : '') + ', last on ' + esc(fmtShort(hist[0].completed_at.slice(0, 10))) + '.</p>';
  }
  return html + '</div>';
}

/** Change the repeat rule, keeping the day-of-month and weekdays consistent with the due date. */
function setRepeat(change) {
  const f = cur();
  const old = normalize(f.recurrence);
  if (change.freq === '') { set({ recurrence: null }); return; }
  const r = Object.assign({ interval: 1, mode: 'fixed' }, old || {}, change);
  if (change.freq && (!old || old.freq !== change.freq)) { r.interval = 1; delete r.days; delete r.dom; }
  const due = f.due || today();
  if (r.freq === 'weekly' && (!r.days || !r.days.length)) r.days = [ISO(due)];
  if (r.freq === 'monthly' || r.freq === 'yearly') r.dom = parseKey(due).getDate();
  const patch = { recurrence: normalize(r) };
  if (!f.due) patch.due = due;
  set(patch);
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
  if (s.mode === 'paste') return pasteHtml();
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
    '<div id="sRemind">' + remindField(f) + '</div>' +
    repeatField(f) +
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
    return '<span class="det k-' + t.kind + '">' + icon(t.kind === 'date' ? 'calendar' : t.kind === 'time' ? 'clock' : t.kind === 'priority' ? 'flag' : t.kind === 'area' ? 'area' : t.kind === 'tag' ? 'tag' : t.kind === 'repeat' ? 'repeat' : 'timer') +
      esc(label) + (t.text ? '<button type="button" data-act="s-ignore" data-v="' + t.kind + '" aria-label="Keep “' + esc(t.text) + '” in the title">' + icon('x') + '</button>' : '') + '</span>';
  }).join('');
  return '<div id="sLive">' +
    (tok ? '<div class="detected" aria-live="polite">' + tok + '</div>' : '<p class="hint cap-hint">Type dates in French: <i>demain 14h</i>, <i>lundi prochain</i>, <i>le 15</i>. <i>#area</i> or <i>#tag</i>, <i>!</i> to <i>!!!</i> for priority, <i>~1h</i> for an estimate, <i>tous les lundis</i> to repeat. Paste several lines to add several tasks.</p>') +
    dateField(f) +
    '<div class="field"><span class="label">Time</span><input type="time" data-in="time" value="' + esc(f.due_time || '') + '" aria-label="Time of day"></div>' +
    repeatField(f) +
    seg('Priority', 's-prio', PRIORITY.map((l, i) => [i, l]), f.priority || 0) +
    seg('Estimate', 's-est', ESTIMATES, f.estimate_min == null ? '' : f.estimate_min) +
    areaField(f) +
    ((f.tags || []).length ? '<div class="field"><span class="label">Tags</span><p class="hint">' + f.tags.map((g) => '#' + esc(g)).join(' ') + '</p></div>' : '') +
    '<button type="button" class="toggle' + (f.someday ? ' on' : '') + '" data-act="s-someday">' + icon('someday') + '<span>Someday / maybe</span><i></i></button>' +
    '<div class="sheet-foot"><button class="btn primary big" data-act="s-add">Add task</button></div></div>';
}

/* Paste a pile of reminders: one task per line, each line read by the capture parser. */
function pastePreview() {
  const lines = splitLines(ui.sheet.text || '');
  if (!lines.length) return '<p class="hint">One task per line. List markers (-, *, 1., [ ]) are removed. Dates, #areas, !priority and repeats are understood on each line.</p>';
  return '<ul class="pl-prev">' + lines.slice(0, 200).map((l) => {
    const { task, tokens } = fromLine(l, ui.sheet.base);
    return '<li><span class="pl-t">' + esc(task.title) + '</span>' + tokens.map((t) => '<span class="det k-' + t.kind + '">' + esc(t.kind === 'date' ? fmtShort(t.due) : t.kind === 'time' ? t.time : t.label) + '</span>').join('') + '</li>';
  }).join('') + '</ul>';
}
function pasteHtml() {
  const n = splitLines(ui.sheet.text || '').length;
  return '<div class="sheet-head"><h2>Paste a list</h2>' + closeB + '</div>' +
    '<label class="field"><span class="label sr">Reminders</span><textarea id="plText" rows="7" placeholder="Paste or type reminders, one per line">' + esc(ui.sheet.text || '') + '</textarea></label>' +
    '<div id="plPrev">' + pastePreview() + '</div>' +
    '<div class="sheet-foot"><button class="btn primary big" data-act="s-pl-add" id="plAdd"' + (n ? '' : ' disabled') + '>' + (n ? 'Add ' + n + ' task' + (n > 1 ? 's' : '') : 'Add tasks') + '</button></div>';
}
export function openPasteList() {
  ui.sheet = { mode: 'paste', text: '', base: newDefaults() };
  openSheet(content(), done);
  setTimeout(() => { const t = $('#plText'); if (t) t.focus(); }, 60);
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
    pushHtml() + gcalHtml() + feedHtml() +
    seg('Appearance', 's-theme', [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']], ui.theme) +
    '<div class="sheet-foot split">' + (LOCAL_MODE ? '' : '<button class="btn" data-act="s-sync">' + icon('refresh') + ' Sync now</button><button class="btn danger" data-act="s-logout">' + icon('logout') + ' Log out</button>') + '</div>'
  );
}

function moreHtml() {
  const areas = liveAreas();
  return '<div class="sheet-head"><h2>More</h2>' + closeB + '</div><div class="menu">' +
    NAV.filter((n) => ['upcoming', 'someday', 'archive', 'timer'].includes(n.id)).map((n) => '<button class="menu-i" data-act="s-nav" data-v="' + n.id + '">' + icon(n.icon) + '<span>' + n.label + '</span>' + icon('chevron-right') + '</button>').join('') +
    '</div><div class="menu-h">Areas</div><div class="menu">' +
    areas.map((a) => '<button class="menu-i" data-act="s-nav" data-v="area:' + esc(a.id) + '"><i class="sw c-' + esc(a.color) + '"></i><span>' + esc(a.name) + '</span>' + icon('chevron-right') + '</button>' +
      liveProjects(a.id).filter((p) => !p.completed_at).map((p) => '<button class="menu-i sub" data-act="s-nav" data-v="project:' + esc(p.id) + '">' + icon('project') + '<span>' + esc(p.name) + '</span>' + icon('chevron-right') + '</button>').join('')).join('') +
    liveProjects(null).filter((p) => !p.completed_at).map((p) => '<button class="menu-i" data-act="s-nav" data-v="project:' + esc(p.id) + '">' + icon('project') + '<span>' + esc(p.name) + '</span>' + icon('chevron-right') + '</button>').join('') +
    '<button class="menu-i muted-i" data-act="s-new-area">' + icon('plus') + '<span>New area</span></button>' +
    '<button class="menu-i muted-i" data-act="s-new-project">' + icon('plus') + '<span>New project</span></button></div>' +
    '<div class="menu"><button class="menu-i" data-act="s-settings">' + icon('settings') + '<span>Settings</span>' + icon('chevron-right') + '</button></div>';
}

/* ---------------------------------------------------------------- notifications (web push) */
function pushHtml() {
  if (!remoteOn()) return '';
  const p = ui.sheet.push;
  const head = '<div class="field"><span class="label">Notifications</span>';
  if (!p) return head + '<p class="hint">Checking…</p></div>';
  if (!p.supported) return head + '<p class="hint">' + (p.needsInstall ? 'On iPhone, add Ardoise to the Home Screen first (Share → Add to Home Screen), then open it from there to turn on notifications.' : 'This browser cannot receive notifications.') + '</p></div>';
  if (p.permission === 'denied') return head + '<p class="hint">Notifications are blocked for Ardoise on this device. Allow them in the browser or iPhone settings, then come back.</p></div>';
  return head + (p.on
    ? '<p class="hint">On for this device. Timed tasks remind you 10 minutes before unless you change it on the task.</p><div class="row"><button class="btn" data-act="s-push" data-v="test">Send a test</button><button class="btn danger" data-act="s-push" data-v="off">Turn off here</button></div>'
    : '<p class="hint">Get a reminder on this device before timed tasks.</p><div class="row"><button class="btn" data-act="s-push" data-v="on">Turn on</button></div>') +
    (p.msg ? '<p class="hint">' + esc(p.msg) + '</p>' : '') + '</div>';
}
async function loadPush() { try { return await pushState(); } catch (e) { return { supported: false }; } }
async function pushAction(v) {
  const s = ui.sheet;
  try {
    if (v === 'on') { await enablePush(); toast('Notifications on for this device'); }
    if (v === 'off') { await disablePush(); toast('Notifications off for this device'); }
    if (v === 'test') {
      const r = await pushTest();
      s.push.msg = r.sent ? 'Test sent to ' + r.sent + ' device' + (r.sent > 1 ? 's' : '') + '. It can take a few seconds.' : r.failed && r.failed.length ? 'The push service refused: ' + r.failed[0] : 'No device to send to.';
      render();
      return;
    }
  } catch (e) { toast((e && e.message) || 'Could not change notifications'); }
  if (ui.sheet !== s) return;
  s.push = await loadPush();
  render();
}

/* ---------------------------------------------------------------- Google Calendar, owner account only */
function gcalHtml() {
  if (!remoteOn()) return '';
  const g = ui.sheet.gcal;
  if (g && g.denied) return '';
  const head = '<div class="field"><span class="label">Google Calendar</span>';
  if (!g) return head + '<p class="hint">Checking…</p></div>';
  if (g.error && !g.connected) return head + '<p class="err small">' + esc(g.error) + '</p>' + (g.retry ? '<div class="row"><button class="btn" data-act="s-gcal" data-v="connect">Connect again</button></div>' : '') + '</div>';
  if (!g.connected) return head + '<p class="hint">Two-way sync with an “Ardoise” calendar in your Google account: dated tasks appear there, and events you add or move there come back as tasks.</p><div class="row"><button class="btn" data-act="s-gcal" data-v="connect">Connect Google Calendar</button></div></div>';
  return head + '<p class="hint">Connected' + (g.email ? ' as ' + esc(g.email) : '') + '. Syncing with the “Ardoise” calendar' +
    (g.last ? ', last change ' + esc(new Date(g.last).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })) : '') + '.</p>' +
    (g.error ? '<p class="err small">' + esc(g.error) + '</p>' : '') +
    '<div class="row"><button class="btn" data-act="s-gcal" data-v="sync">' + icon('refresh') + ' Sync now</button><button class="btn danger" data-act="s-gcal" data-v="off">Disconnect</button></div></div>';
}
async function loadGcal() {
  if (!navigator.onLine) return { error: 'Offline.' };
  try { return await gcalStatus(); }
  catch (e) { return e.status === 403 ? { denied: true } : { error: e.message }; }
}
async function gcalAction(v) {
  const s = ui.sheet;
  try {
    if (v === 'connect') { await runSync(); await gcalConnect(); return; }
    if (v === 'off') { await gcalDisconnect(); toast('Google Calendar disconnected. The Ardoise calendar stays in Google; delete it there if you want.'); }
    if (v === 'sync') {
      await runSync();
      const r = await gcalSync();
      toast(r.busy ? 'A sync is already running' : r.error ? 'Sync error: ' + r.error : 'Synced: ' + (r.pushed + r.removed) + ' sent, ' + r.pulled + ' received');
      runSync();
    }
  } catch (e) { toast((e && e.message) || 'Google Calendar error'); }
  if (ui.sheet !== s) return;
  s.gcal = await loadGcal();
  render();
}

/* ---------------------------------------------------------------- calendar feed (.ics), owner account only */
const feedUrl = (token) => location.origin + '/ics/' + token + '.ics';

function feedHtml() {
  if (LOCAL_MODE) return '';
  const f = ui.sheet.feed;
  if (!f) return '<div class="field"><span class="label">Calendar feed</span><p class="hint">Checking…</p></div>';
  if (f.denied) return '';
  if (f.error) return '<div class="field"><span class="label">Calendar feed</span><p class="err small">' + esc(f.error) + '</p></div>';
  return '<div class="field"><span class="label">Calendar feed</span>' +
    (f.token
      ? '<p class="hint">Subscribe to this link in Google Calendar, Apple Calendar or Outlook to see your dated tasks there (read-only, refreshed by the calendar app every few hours). Anyone with the link can read them.</p>' +
        '<div class="feed"><input readonly value="' + esc(feedUrl(f.token)) + '" aria-label="Feed link" id="feedUrl"><button class="btn" data-act="s-feed" data-v="copy">' + icon('copy') + ' Copy</button></div>' +
        '<div class="row"><button class="btn" data-act="s-feed" data-v="reset">' + icon('refresh') + ' New link</button><button class="btn danger" data-act="s-feed" data-v="off">Turn off</button></div>'
      : '<p class="hint">Show your dated tasks in another calendar app with a private, read-only link.</p><div class="row"><button class="btn" data-act="s-feed" data-v="on">Create feed link</button></div>') +
    '</div>';
}

async function loadFeed() {
  if (LOCAL_MODE || !sb || !navigator.onLine) return { error: 'Connect to the internet to manage the calendar feed.' };
  const { data, error } = await sb.rpc('ics_feed_status');
  if (error) return /function|schema cache/i.test(error.message) ? { error: 'Not set up yet: run supabase-setup.sql.' } : { error: error.message };
  if (!data || !data.owner) return { denied: true };
  return { token: data.token || null };
}

async function feedAction(v) {
  const s = ui.sheet;
  if (v === 'copy') {
    const url = feedUrl(s.feed.token);
    try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch (e) { const i = $('#feedUrl'); if (i) { i.select(); } toast('Select the link and copy it'); }
    return;
  }
  const call = v === 'off' ? sb.rpc('ics_feed_delete') : sb.rpc('ics_feed_create', { p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Paris' });
  const { data, error } = await call;
  if (error) { toast('Could not change the feed: ' + error.message.slice(0, 80)); return; }
  if (ui.sheet !== s) return;
  s.feed = { token: v === 'off' ? null : data };
  render();
  toast(v === 'off' ? 'Feed turned off. The old link no longer works.' : v === 'reset' ? 'New link created. The old one no longer works.' : 'Feed link created');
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
  const s = ui.sheet;
  storageUse().then((u) => { if (ui.sheet === s) { s.use = u; render(); } });
  if (!LOCAL_MODE) loadFeed().then((f) => { if (ui.sheet === s) { s.feed = f; render(); } });
  if (remoteOn()) {
    loadPush().then((p) => { if (ui.sheet === s) { s.push = p; render(); } });
    loadGcal().then((g) => { if (ui.sheet === s) { s.gcal = g; render(); } });
  }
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
      case 's-rep': setRepeat({ freq: v }); break;
      case 's-rep-mode': setRepeat({ mode: v }); break;
      case 's-rep-day': {
        const r = normalize(cur().recurrence);
        const d = Number(v);
        let days = (r.days && r.days.length ? r.days : [ISO(cur().due || today())]).slice();
        days = days.includes(d) ? days.filter((x) => x !== d) : days.concat(d);
        if (days.length) setRepeat({ days });
        break;
      }
      case 's-feed': feedAction(v); break;
      case 's-pl-add': { const lines = splitLines(s.text || ''); if (lines.length) { closeSheet(); addLines(lines, s.base); } break; }
      case 's-est': set({ estimate_min: v === '' ? null : Number(v) }); break;
      case 's-remind': set({ remind_min: Number(v) === 10 ? null : Number(v) }); break;
      case 's-push': pushAction(v); break;
      case 's-gcal': gcalAction(v); break;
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
    else if (id === 'plText') {
      s.text = el.value;
      const prev = $('#plPrev'); if (prev) prev.innerHTML = pastePreview();
      const n = splitLines(s.text).length, b = $('#plAdd');
      if (b) { b.disabled = !n; b.textContent = n ? 'Add ' + n + ' task' + (n > 1 ? 's' : '') : 'Add tasks'; }
    }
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
    if (k === 'time') {
      const had = !!(cur() && cur().due_time);
      set({ due_time: e.target.value || null }, { quiet: true });
      if (had !== !!e.target.value && s.mode === 'edit') part('sRemind', '<div id="sRemind">' + remindField(cur()) + '</div>');
    }
    if (k === 'rep-n') setRepeat({ interval: Math.max(1, parseInt(e.target.value, 10) || 1) });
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

