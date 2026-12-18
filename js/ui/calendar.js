/* Calendar: a month grid or a week of columns. Tasks sit on their due day; open recurring tasks also show their
   coming occurrences (pale, not yet real tasks). Pick a day to see and add its tasks. Drag a task to another day. */
import { esc } from '../util.js';
import { icon } from '../icons.js';
import { today, addDays, parseKey, dayKey, fmtLong, fmtMonth, fmtShort, weekStart, diffDays } from '../dates.js';
import { liveTasks, openTasks, taskArea, SORTS } from '../store.js';
import { normalize, nextDue } from '../recur.js';
import { ui } from './state.js';
import { row } from './views.js';
import { monthOf } from './datepicker.js';

const WD = ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'];

/** day key -> [{ t, ghost }] for days in [from, to] */
function byDay(from, to) {
  const m = new Map();
  const put = (k, t, ghost) => { if (!m.has(k)) m.set(k, []); m.get(k).push({ t, ghost }); };
  liveTasks().forEach((t) => { if (t.due && t.due >= from && t.due <= to) put(t.due, t, false); });
  openTasks().forEach((t) => {
    const r = normalize(t.recurrence);
    if (!r || r.mode !== 'fixed' || !t.due) return;
    let k = t.due;
    for (let i = 0; i < 120; i++) {
      k = nextDue(r, k, k);
      if (!k || k > to) break;
      if (k >= from) put(k, t, true);
    }
  });
  m.forEach((list) => list.sort((a, b) => (a.ghost - b.ghost) || (!!a.t.completed_at - !!b.t.completed_at) || SORTS.date(a.t, b.t)));
  return m;
}

function chip(it, k) {
  const t = it.t, a = taskArea(t);
  const cls = 'cal-t' + (it.ghost ? ' ghost' : '') + (t.completed_at ? ' done' : '') + (a ? ' c-' + esc(a.color) : '');
  return '<button class="' + cls + '" data-act="open" data-id="' + esc(t.id) + '"' + (it.ghost || t.completed_at ? '' : ' data-drag="' + esc(t.id) + '"') +
    ' title="' + esc(t.title + (it.ghost ? ' (repeats)' : '')) + '">' +
    (t.due_time ? '<span class="cal-time">' + esc(t.due_time) + '</span>' : '') + '<span class="cal-tt">' + esc(t.title) + '</span></button>';
}

function head() {
  const label = ui.calMode === 'week'
    ? (() => { const s = weekStart(ui.calDay || today()); const e = addDays(s, 6); return fmtShort(s) + ' – ' + fmtShort(e); })()
    : fmtMonth(ui.calMonth || monthOf());
  return '<header class="view-head cal-head"><div><h1>' + esc(label.charAt(0).toUpperCase() + label.slice(1)) + '</h1></div><div class="head-tools">' +
    '<button class="icon-b" data-act="cal-move" data-v="-1" aria-label="Previous">' + icon('chevron-left') + '</button>' +
    '<button class="btn small-b" data-act="cal-today">Today</button>' +
    '<button class="icon-b" data-act="cal-move" data-v="1" aria-label="Next">' + icon('chevron-right') + '</button>' +
    '<div class="seg" role="group" aria-label="Calendar layout">' +
    [['month', 'Month'], ['week', 'Week']].map(([v, l]) => '<button class="seg-b' + (ui.calMode === v ? ' on' : '') + '" data-act="cal-mode" data-v="' + v + '">' + l + '</button>').join('') +
    '</div></div></header>';
}

function monthGrid() {
  const month = ui.calMonth || monthOf();
  const first = parseKey(month);
  const start = addDays(month, -((first.getDay() + 6) % 7));
  const weeks = Math.ceil((diffDays(start, month) + new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()) / 7);
  const end = addDays(start, weeks * 7 - 1);
  const map = byDay(start, end);
  const t0 = today(), sel = ui.calDay || t0;
  let cells = '';
  for (let i = 0; i < weeks * 7; i++) {
    const k = addDays(start, i);
    const items = map.get(k) || [];
    const out = parseKey(k).getMonth() !== first.getMonth();
    const shown = items.slice(0, 3);
    cells += '<div class="cal-d' + (out ? ' out' : '') + (k === t0 ? ' today' : '') + (k === sel ? ' picked' : '') + (k < t0 ? ' past' : '') + '" data-day="' + k + '">' +
      '<button class="cal-n" data-act="cal-pick" data-v="' + k + '" aria-label="' + esc(fmtLong(k)) + (items.length ? ', ' + items.length + ' task' + (items.length > 1 ? 's' : '') : '') + '">' + parseKey(k).getDate() + '</button>' +
      '<div class="cal-list">' + shown.map((it) => chip(it, k)).join('') +
      (items.length > 3 ? '<button class="cal-more" data-act="cal-pick" data-v="' + k + '">+' + (items.length - 3) + '</button>' : '') + '</div>' +
      (items.length ? '<span class="cal-dots" aria-hidden="true">' + items.slice(0, 4).map((it) => '<i class="' + (it.ghost ? 'g' : '') + (it.t.completed_at ? ' d' : '') + '"></i>').join('') + '</span>' : '') +
      '</div>';
  }
  return '<div class="cal-month"><div class="cal-wd">' + WD.map((w) => '<span>' + w + '</span>').join('') + '</div><div class="cal-g">' + cells + '</div></div>';
}

function weekCols() {
  const s = weekStart(ui.calDay || today());
  const e = addDays(s, 6);
  const map = byDay(s, e);
  const t0 = today(), sel = ui.calDay || t0;
  let cols = '';
  for (let i = 0; i < 7; i++) {
    const k = addDays(s, i);
    const items = map.get(k) || [];
    cols += '<div class="cal-col' + (k === t0 ? ' today' : '') + (k === sel ? ' picked' : '') + '" data-day="' + k + '">' +
      '<button class="cal-ch" data-act="cal-pick" data-v="' + k + '"><span>' + WD[i] + '</span><b>' + parseKey(k).getDate() + '</b></button>' +
      '<div class="cal-list">' + items.map((it) => chip(it, k)).join('') + '</div></div>';
  }
  return '<div class="cal-week">' + cols + '</div>';
}

export function viewCalendar() {
  const sel = ui.calDay || today();
  const items = byDay(sel, sel).get(sel) || [];
  const real = items.filter((it) => !it.ghost).map((it) => it.t);
  const ghosts = items.filter((it) => it.ghost).map((it) => it.t);
  const n = diffDays(today(), sel);
  return head() + (ui.calMode === 'week' ? weekCols() : monthGrid()) +
    '<section class="cal-day"><div class="group-h"><span>' + esc(n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n === -1 ? 'Yesterday' : '') + (Math.abs(n) <= 1 ? ' · ' : '') + esc(fmtLong(sel)) + '</span></div>' +
    '<form class="inline-add" id="inlineAdd" autocomplete="off">' + icon('plus') +
    '<input id="inlineTitle" placeholder="Add a task for ' + esc(fmtShort(sel)) + '" value="' + esc(ui.draft) + '" maxlength="300" enterkeyhint="done" aria-label="New task"></form><div class="inline-hint" id="inlineHint" aria-live="polite"></div>' +
    (real.length ? '<ul class="list" data-list="day">' + real.map((t) => row(t, 'calendar')).join('') + '</ul>' : '<p class="empty small-empty">Nothing on this day.</p>') +
    (ghosts.length ? '<p class="foot">' + icon('repeat') + ' Also repeats today: ' + ghosts.map((t) => esc(t.title)).join(', ') + '</p>' : '') +
    '</section>';
}

/** Move the calendar by one month or week. */
export function calMove(n) {
  if (ui.calMode === 'week') {
    ui.calDay = addDays(ui.calDay || today(), 7 * n);
    ui.calMonth = monthOf(ui.calDay);
  } else {
    const d = parseKey(ui.calMonth || monthOf()); d.setDate(1); d.setMonth(d.getMonth() + n);
    ui.calMonth = dayKey(d);
    const sel = ui.calDay || today();
    if (sel.slice(0, 7) !== ui.calMonth.slice(0, 7)) ui.calDay = ui.calMonth;
  }
}
