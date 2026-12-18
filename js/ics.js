/* iCalendar (.ics) text for the read-only calendar feed. Pure: used by functions/ics/[token].js on Cloudflare.
   Timed tasks become events of their estimate's length (30 min by default); dated tasks without a time become
   all-day events. Fixed repeats carry an RRULE so the calendar shows the coming occurrences. */
import { rrule } from './recur.js';

const esc = (s) => String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const compact = (k) => k.replace(/-/g, '');
const pad = (n) => String(n).padStart(2, '0');

function nextDay(k) {
  const d = new Date(k + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate());
}
function stamp(iso) {
  const d = iso ? new Date(iso) : new Date();
  return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + 'T' + pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + 'Z';
}

/** Lines longer than 75 bytes are folded (RFC 5545 3.1), without splitting a UTF-8 character. */
function fold(line) {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out = [];
  let cur = '', n = 0, limit = 75;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (n + b > limit) { out.push(cur); cur = ' '; n = 1; limit = 75; }
    cur += ch; n += b;
  }
  out.push(cur);
  return out.join('\r\n');
}

/**
 * tasks: [{ id, title, description, due, due_time, estimate_min, recurrence, checklist, area, priority, updated_at }]
 * tz: IANA zone of the owner (times in the app are wall-clock times there).
 */
export function buildIcs(tasks, tz, name) {
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Ardoise//Tasks//FR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:' + esc(name || 'Ardoise'), 'X-WR-TIMEZONE:' + tz, 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'];
  for (const t of tasks) {
    if (!t.due) continue;
    L.push('BEGIN:VEVENT', 'UID:' + t.id + '@ardoise', 'DTSTAMP:' + stamp(t.updated_at));
    if (t.due_time) {
      const [h, m] = t.due_time.slice(0, 5).split(':').map(Number);
      L.push('DTSTART;TZID=' + tz + ':' + compact(t.due) + 'T' + pad(h) + pad(m) + '00');
      const min = Math.min(Math.max(t.estimate_min || 30, 5), 12 * 60);
      L.push('DURATION:PT' + (min >= 60 ? Math.floor(min / 60) + 'H' : '') + (min % 60 ? (min % 60) + 'M' : ''));
    } else {
      L.push('DTSTART;VALUE=DATE:' + compact(t.due), 'DTEND;VALUE=DATE:' + nextDay(t.due), 'TRANSP:TRANSPARENT');
    }
    const rr = rrule(t.recurrence);
    if (rr) L.push('RRULE:' + rr);
    L.push('SUMMARY:' + esc(t.title));
    const desc = [];
    if (t.description) desc.push(t.description);
    const cl = Array.isArray(t.checklist) ? t.checklist : [];
    if (cl.length) desc.push(cl.map((c) => (c.done ? '[x] ' : '[ ] ') + c.text).join('\n'));
    if (desc.length) L.push('DESCRIPTION:' + esc(desc.join('\n\n')));
    if (t.area) L.push('CATEGORIES:' + esc(t.area));
    if (t.priority) L.push('PRIORITY:' + [0, 9, 5, 1][t.priority]);
    L.push('END:VEVENT');
  }
  L.push('END:VCALENDAR');
  return L.map(fold).join('\r\n') + '\r\n';
}
