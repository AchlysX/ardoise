/* Dates. Everything is a "day key" (YYYY-MM-DD, local time). Display is French: lun. 15 déc. / 15/12/2026.
   Weeks start on Monday. */

const pad = (n) => String(n).padStart(2, '0');
const FR = 'fr-FR';

export function dayKey(d) {
  d = d instanceof Date ? d : new Date(d);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}
export const today = () => dayKey(new Date());
export const parseKey = (k) => new Date(k + 'T12:00:00');

export function addDays(k, n) {
  const d = parseKey(k);
  d.setDate(d.getDate() + n);
  return dayKey(d);
}
export const diffDays = (a, b) => Math.round((parseKey(b) - parseKey(a)) / 864e5);

/** Next Monday strictly after the given day (default today). */
export function nextMonday(from) {
  const k = from || today();
  const wd = (parseKey(k).getDay() + 6) % 7; // Monday = 0
  return addDays(k, 7 - wd);
}
export function weekStart(from) {
  const k = from || today();
  return addDays(k, -((parseKey(k).getDay() + 6) % 7));
}

export const fmtShort = (k) => parseKey(k).toLocaleDateString(FR, { weekday: 'short', day: 'numeric', month: 'short' });
export const fmtLong = (k) => parseKey(k).toLocaleDateString(FR, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
export const fmtNumeric = (k) => parseKey(k).toLocaleDateString(FR, { day: '2-digit', month: '2-digit', year: 'numeric' });
export const fmtMonth = (k) => parseKey(k).toLocaleDateString(FR, { month: 'long', year: 'numeric' });

/** "Today" / "Tomorrow" / "Yesterday", otherwise the French short date. */
export function fmtRel(k) {
  const n = diffDays(today(), k);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  return fmtShort(k);
}

/** 90 -> "1 h 30", 15 -> "15 min" */
export function fmtMin(m) {
  if (!m) return '';
  if (m < 60) return m + ' min';
  const h = Math.floor(m / 60), r = m % 60;
  return h + ' h' + (r ? ' ' + pad(r) : '');
}

export function fmtClock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return pad(Math.floor(s / 60)) + ':' + pad(s % 60);
}

export const fmtTimeOfDay = (ts) => new Date(ts).toLocaleTimeString(FR, { hour: '2-digit', minute: '2-digit' });
