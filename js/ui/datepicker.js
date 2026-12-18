/* Month grid date picker. Weeks start on Monday, labels in French. Returns HTML; the sheet handles the clicks:
   data-act="dp-day" data-v="YYYY-MM-DD", data-act="dp-month" data-v="+1|-1". */
import { esc } from '../util.js';
import { icon } from '../icons.js';
import { today, parseKey, dayKey, fmtMonth } from '../dates.js';

const HEAD = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
const HEAD_LONG = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];

/** First day (YYYY-MM-01) of the month containing key. */
export const monthOf = (k) => (k || today()).slice(0, 7) + '-01';
export function shiftMonth(m, n) { const d = parseKey(m); d.setDate(1); d.setMonth(d.getMonth() + n); return dayKey(d); }

export function datePicker(month, selected) {
  const first = parseKey(month);
  const lead = (first.getDay() + 6) % 7;
  const start = new Date(first); start.setDate(1 - lead);
  const t0 = today();
  let cells = '';
  for (let i = 0; i < 42; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const k = dayKey(d);
    if (i === 35 && d.getMonth() !== first.getMonth()) break; // 5 rows are enough this month
    const cls = ['dp-d'];
    if (d.getMonth() !== first.getMonth()) cls.push('out');
    if (k === t0) cls.push('today');
    if (k === selected) cls.push('on');
    if (k < t0) cls.push('past');
    cells += '<button type="button" class="' + cls.join(' ') + '" data-act="dp-day" data-v="' + k + '" aria-label="' +
      esc(d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })) + '"' + (k === selected ? ' aria-pressed="true"' : '') + '>' + d.getDate() + '</button>';
  }
  const label = fmtMonth(month);
  return '<div class="dp" role="group" aria-label="Choose a date">' +
    '<div class="dp-h"><button type="button" class="icon-b" data-act="dp-month" data-v="-1" aria-label="Previous month">' + icon('chevron-left') + '</button>' +
    '<span class="dp-m">' + esc(label.charAt(0).toUpperCase() + label.slice(1)) + '</span>' +
    '<button type="button" class="icon-b" data-act="dp-month" data-v="1" aria-label="Next month">' + icon('chevron-right') + '</button></div>' +
    '<div class="dp-g">' + HEAD.map((h, i) => '<span class="dp-w" title="' + HEAD_LONG[i] + '">' + h + '</span>').join('') + cells + '</div></div>';
}
