/* Recurring tasks. A rule lives on the task:
     { freq: 'daily'|'weekly'|'monthly'|'yearly', interval: 1, days: [1..7] (weekly, Monday = 1),
       mode: 'fixed'|'after', series: uuid }
   "fixed": the next one follows the calendar (every Monday, the 15th of each month).
   "after": the next one comes `interval` days/weeks/... after the day you complete it.
   Each occurrence is its own task, so every completion stays in the archive. Pure: no DOM, no store. */
import { today, addDays, parseKey, dayKey } from './dates.js';

const WD = ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'];
const ISO = (k) => ((parseKey(k).getDay() + 6) % 7) + 1; // Monday = 1 ... Sunday = 7

export function normalize(r) {
  if (!r || !r.freq) return null;
  const n = Math.max(1, Math.min(365, parseInt(r.interval, 10) || 1));
  const out = { freq: r.freq, interval: n, mode: r.mode === 'after' ? 'after' : 'fixed' };
  if (r.freq === 'weekly') out.days = Array.from(new Set((r.days || []).map(Number).filter((d) => d >= 1 && d <= 7))).sort();
  if ((r.freq === 'monthly' || r.freq === 'yearly') && r.dom >= 1 && r.dom <= 31) out.dom = Number(r.dom); // day of month to come back to
  if (r.series) out.series = r.series;
  return out;
}

/** Add n months to a day key, keeping the day of month (clamped: 31 Jan + 1 month = 28/29 Feb). */
function addMonths(k, n, dom) {
  const d = parseKey(k);
  const want = dom || d.getDate();
  const t = new Date(d.getFullYear(), d.getMonth() + n, 1, 12);
  const last = new Date(t.getFullYear(), t.getMonth() + 1, 0, 12).getDate();
  t.setDate(Math.min(want, last));
  return dayKey(t);
}

/** The first date strictly after `from` that matches the rule, counting from `anchor` (the series' day). */
function step(rule, from, anchor) {
  const n = rule.interval;
  switch (rule.freq) {
    case 'daily': return addDays(from, n);
    case 'weekly': {
      const days = rule.days && rule.days.length ? rule.days : [ISO(anchor || from)];
      // walk day by day; weeks are counted from the Monday of the anchor's week
      const wk0 = addDays(anchor || from, -(ISO(anchor || from) - 1));
      for (let i = 1; i <= 7 * n + 7; i++) {
        const k = addDays(from, i);
        const weeks = Math.floor((parseKey(k) - parseKey(wk0)) / (7 * 864e5));
        if (weeks % n === 0 && days.includes(ISO(k))) return k;
      }
      return addDays(from, 7 * n);
    }
    case 'monthly': return addMonths(from, n, rule.dom || parseKey(anchor || from).getDate());
    case 'yearly': return addMonths(from, 12 * n, rule.dom || parseKey(anchor || from).getDate());
    default: return null;
  }
}

/**
 * When the occurrence due on `due` is completed on `doneDay`, the next due date.
 * Fixed schedules skip dates that are already past, so a long absence does not leave a pile behind.
 */
export function nextDue(rule, due, doneDay) {
  rule = normalize(rule);
  if (!rule) return null;
  const done = doneDay || today();
  const n = rule.interval;
  if (rule.mode === 'after') {
    if (rule.freq === 'daily') return addDays(done, n);
    if (rule.freq === 'weekly') return addDays(done, 7 * n);
    if (rule.freq === 'monthly') return addMonths(done, n);
    return addMonths(done, 12 * n);
  }
  const base = due || done;
  let k = step(rule, base, base);
  for (let guard = 0; k && k <= done && guard < 5000; guard++) k = step(rule, k, base);
  return k;
}

/** "Every day", "Every 2 weeks on lun., jeu.", "Every month on the 15th, after completion" */
export function describe(rule, due) {
  rule = normalize(rule);
  if (!rule) return '';
  const n = rule.interval;
  const unit = { daily: ['day', 'days'], weekly: ['week', 'weeks'], monthly: ['month', 'months'], yearly: ['year', 'years'] }[rule.freq];
  let s = n === 1 ? 'Every ' + unit[0] : 'Every ' + n + ' ' + unit[1];
  if (rule.mode === 'fixed') {
    if (rule.freq === 'weekly' && rule.days && rule.days.length) s += ' on ' + rule.days.map((d) => WD[d - 1]).join(' ');
    if (rule.freq === 'monthly' && (rule.dom || due)) s += ' on the ' + ordinal(rule.dom || parseKey(due).getDate());
    if (rule.freq === 'yearly' && due) s += ' on ' + parseKey(due).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
  } else s += ', after completion';
  return s;
}
const ordinal = (d) => d + (d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th');

/** iCalendar RRULE for a fixed rule (an "after completion" rule cannot be written as one). */
export function rrule(rule) {
  rule = normalize(rule);
  if (!rule || rule.mode !== 'fixed') return null;
  const by = rule.freq === 'weekly' && rule.days && rule.days.length ? ';BYDAY=' + rule.days.map((d) => ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'][d - 1]).join(',') : '';
  return 'FREQ=' + rule.freq.toUpperCase() + (rule.interval > 1 ? ';INTERVAL=' + rule.interval : '') + by;
}
