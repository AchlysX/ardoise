/* Smart capture: reads dates, times, #area / #tag, !priority and ~estimate out of a typed line.
   French first ("demain 14h", "lundi prochain", "dans 3 jours", "15/12", "le 15", "15 déc."), a little English too.
   Pure: no DOM, no store. The caller passes the areas so "#santé" can match the "Santé" area. */
import { today, addDays, parseKey, dayKey } from './dates.js';
import { describe } from './recur.js';

/** Lowercase, no accents: "Après-demain" -> "apres-demain". */
export const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const DAYS = { lundi: 1, mardi: 2, mercredi: 3, jeudi: 4, vendredi: 5, samedi: 6, dimanche: 0,
  monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, sunday: 0 };
const MONTHS = { janvier: 1, janv: 1, jan: 1, fevrier: 2, fevr: 2, fev: 2, mars: 3, avril: 4, avr: 4, mai: 5, juin: 6,
  juillet: 7, juil: 7, aout: 8, septembre: 9, sept: 9, sep: 9, octobre: 10, oct: 10, novembre: 11, nov: 11, decembre: 12, dec: 12 };
const NUMS = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, quinze: 15 };

const B = '(?<![\\p{L}\\p{N}])'; // start of word (works with accents, unlike \b)
const E = '(?![\\p{L}\\p{N}])';  // end of word
const rx = (src) => new RegExp(B + src + E, 'iu');

/* Each rule finds one thing in the folded text. Order matters: longer phrases first. */
const DATE_RULES = [
  [rx("(?:aujourd['’]?hui|auj|today)"), () => today()],
  [rx('(?:apres[- ]demain)'), () => addDays(today(), 2)],
  [rx('(?:demain|tomorrow|tmrw)'), () => addDays(today(), 1)],
  [rx('ce soir|tonight'), () => today(), '19:00'],
  [rx('(?:la )?semaine prochaine|next week'), () => nextWeekday(1)],
  [rx('(?:ce |le )?week-?end(?: prochain)?'), () => nextWeekday(6, true)],
  [rx('dans (\\d+|' + Object.keys(NUMS).join('|') + ') (jours?|semaines?|mois|ans?)'), (m) => inN(m[1], m[2])],
  [rx('in (\\d+) (days?|weeks?|months?)'), (m) => inN(m[1], m[2])],
  [rx('(?:(?:ce |le )?(' + Object.keys(DAYS).join('|') + ')(?: (?:prochain|next))?)'), (m) => nextWeekday(DAYS[m[1].toLowerCase()])],
  [rx('(?:le )?(\\d{1,2})([/.-])(\\d{1,2})\\2(\\d{2,4})'), (m) => ymd(m[4], m[3], m[1])],
  [rx('(?:le )?(\\d{1,2})[/-](\\d{1,2})'), (m) => ymd(null, m[2], m[1])],
  [rx('(?:le )?(\\d{1,2}|1er) (' + Object.keys(MONTHS).join('|') + ')\\.?(?: (\\d{4}))?'), (m) => ymd(m[3], MONTHS[m[2]], parseInt(m[1], 10))],
  [rx('le (\\d{1,2}|1er)'), (m) => nextDayOfMonth(parseInt(m[1], 10))],
];
const TIME_RULES = [
  [rx('(?:a |à |at )?(\\d{1,2})[h:](\\d{2})?'), (m) => hm(m[1], m[2])],
  [rx('(?:a |à )?midi'), () => '12:00'],
  [rx('(?:a |à )?minuit'), () => '00:00'],
  [rx('(?:at )?(\\d{1,2}) ?(am|pm)'), (m) => hm((parseInt(m[1], 10) % 12) + (m[2].toLowerCase() === 'pm' ? 12 : 0), '0')],
];

function nextWeekday(wd, allowToday) {
  const t = today();
  const cur = parseKey(t).getDay();
  let n = (wd - cur + 7) % 7;
  if (n === 0 && !allowToday) n = 7;
  return addDays(t, n);
}
function inN(n, unit) {
  const k = /^\d+$/.test(n) ? parseInt(n, 10) : NUMS[fold(n)];
  const u = fold(unit);
  if (/^(jour|day)/.test(u)) return addDays(today(), k);
  if (/^(semaine|week)/.test(u)) return addDays(today(), 7 * k);
  const d = parseKey(today());
  if (/^(mois|month)/.test(u)) d.setMonth(d.getMonth() + k); else d.setFullYear(d.getFullYear() + k);
  return dayKey(d);
}
/** Day + month (+ optional year). Without a year, the next time that date comes round. Invalid dates give null. */
function ymd(y, m, d) {
  d = String(d) === '1er' ? 1 : parseInt(d, 10); m = parseInt(m, 10);
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const t = today();
  let year = y ? parseInt(y, 10) : parseKey(t).getFullYear();
  if (y && year < 100) year += 2000;
  const make = (yy) => { const dt = new Date(yy, m - 1, d, 12); return dt.getMonth() === m - 1 ? dayKey(dt) : null; };
  let k = make(year);
  if (!y && k && k < t) k = make(year + 1);
  return k;
}
function nextDayOfMonth(d) {
  if (!(d >= 1 && d <= 31)) return null;
  const now = parseKey(today());
  for (let i = 0; i < 3; i++) {
    const dt = new Date(now.getFullYear(), now.getMonth() + i, d, 12);
    if (dt.getDate() === d && dayKey(dt) >= today()) return dayKey(dt);
  }
  return null;
}
function hm(h, m) {
  h = parseInt(h, 10); m = parseInt(m || '0', 10);
  if (!(h >= 0 && h <= 23 && m >= 0 && m <= 59)) return null;
  return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
}

/**
 * parse("appeler le dentiste demain 14h #santé !!", { areas, ignore })
 * -> { title: "appeler le dentiste", due, due_time, area_id, tags, priority, estimate_min, tokens: [{ kind, text }] }
 * `ignore` is a set of kinds ('date', 'time', 'area', 'tag', 'priority', 'estimate') to leave in the title.
 * Fields that were not found are left out (undefined), so the caller can merge.
 */
export function parse(input, opts = {}) {
  const ignore = opts.ignore || new Set();
  const areas = opts.areas || [];
  let text = ' ' + String(input || '').normalize('NFC') + ' ';
  const out = { tokens: [], tags: [] };
  const cut = (m) => { text = text.slice(0, m.index) + ' ' + text.slice(m.index + m[0].length); };

  // #area or #tag (tags keep their accents; matching an area ignores case and accents)
  if (!ignore.has('area') || !ignore.has('tag')) {
    const re = /(^|\s)#([\p{L}\p{N}_-]+)/gu;
    let m;
    const found = [];
    while ((m = re.exec(text))) found.push(m);
    for (const f of found.reverse()) {
      const word = f[2];
      const area = areas.find((a) => fold(a.name) === fold(word) || fold(a.name).replace(/\s+/g, '-') === fold(word));
      if (area && !ignore.has('area') && !out.area_id) {
        out.area_id = area.id; out.tokens.unshift({ kind: 'area', text: '#' + word, label: area.name });
      } else if (!area && !ignore.has('tag')) {
        const tag = word.toLowerCase();
        if (!out.tags.includes(tag)) out.tags.unshift(tag);
        out.tokens.unshift({ kind: 'tag', text: '#' + word, label: '#' + tag });
      } else continue;
      text = text.slice(0, f.index + f[1].length) + text.slice(f.index + f[0].length);
    }
  }

  // !, !!, !!! (or !1..!3) as a word of its own
  if (!ignore.has('priority')) {
    const m = /(^|\s)(!{1,3}|![123])(?=\s)/.exec(text);
    if (m) {
      out.priority = /\d/.test(m[2]) ? parseInt(m[2].slice(1), 10) : m[2].length;
      out.tokens.push({ kind: 'priority', text: m[2], label: ['', 'Low', 'Medium', 'High'][out.priority] + ' priority' });
      text = text.slice(0, m.index + m[1].length) + text.slice(m.index + m[0].length);
    }
  }

  // ~15m, ~1h, ~1h30, ~2 h, ~30min
  if (!ignore.has('estimate')) {
    const m = /(^|\s)~\s?(\d+(?:[.,]\d+)?)\s?(m|min|mn|h)(\d{2})?(?=\s)/i.exec(text);
    if (m) {
      const n = parseFloat(m[2].replace(',', '.'));
      const min = /h/i.test(m[3]) ? Math.round(n * 60) + (m[4] ? parseInt(m[4], 10) : 0) : Math.round(n);
      if (min > 0) {
        out.estimate_min = min;
        out.tokens.push({ kind: 'estimate', text: m[0].trim(), label: '~' + (min < 60 ? min + ' min' : Math.floor(min / 60) + ' h' + (min % 60 ? ' ' + String(min % 60).padStart(2, '0') : '')) });
        text = text.slice(0, m.index + m[1].length) + text.slice(m.index + m[0].length);
      }
    }
  }

  // Repeats: "tous les jours", "chaque lundi et jeudi", "toutes les 2 semaines", "tous les mois", "every week"
  if (!ignore.has('repeat')) {
    const f = fold(text);
    const dayW = '(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?';
    const mDays = new RegExp(B + '(?:tous les|chaque|every) ' + dayW + '((?:(?:,| et| and|,? &) ' + dayW + ')*)' + E, 'iu').exec(f);
    const mUnit = new RegExp(B + '(?:(?:tous les|toutes les|chaque|every) (?:(\\d+) )?(jours?|semaines?|mois|ans?|annees?|days?|weeks?|months?|years?))' + E, 'iu').exec(f);
    let rule = null, m = null;
    if (mDays) {
      m = mDays;
      const days = (m[0].match(new RegExp(dayW, 'giu')) || []).map((w) => { const d = DAYS[w.toLowerCase().replace(/s$/, '')]; return d === 0 ? 7 : d; });
      rule = { freq: 'weekly', interval: 1, days: Array.from(new Set(days)).sort(), mode: 'fixed' };
    } else if (mUnit) {
      m = mUnit;
      const w = fold(m[2]);
      const freq = /^(jour|day)/.test(w) ? 'daily' : /^(semaine|week)/.test(w) ? 'weekly' : /^(mois|month)/.test(w) ? 'monthly' : 'yearly';
      rule = { freq, interval: m[1] ? parseInt(m[1], 10) : 1, mode: 'fixed' };
    }
    if (rule) {
      cut(m);
      out.recurrence = rule;
      out.tokens.push({ kind: 'repeat', text: m[0].trim(), label: describe(rule) });
    }
  }

  // Dates and times work on a folded copy (same length, so indexes line up).
  if (!ignore.has('date')) {
    for (const [re, fn, time] of DATE_RULES) {
      const m = re.exec(fold(text));
      if (!m) continue;
      const due = fn(m);
      if (!due) continue;
      out.due = due;
      out.tokens.push({ kind: 'date', text: text.substr(m.index, m[0].length).trim(), due });
      if (time && !ignore.has('time')) { out.due_time = time; out.tokens.push({ kind: 'time', text: '', time }); }
      cut(m);
      break;
    }
  }
  if (!ignore.has('time') && !out.due_time) {
    for (const [re, fn] of TIME_RULES) {
      const m = re.exec(fold(text));
      if (!m) continue;
      const t = fn(m);
      if (!t) continue;
      out.due_time = t;
      out.tokens.push({ kind: 'time', text: text.substr(m.index, m[0].length).trim(), time: t });
      cut(m);
      if (!out.due && !out.recurrence && !ignore.has('date')) out.due = t > nowHM() ? today() : addDays(today(), 1);
      break;
    }
  }

  if (out.recurrence && !out.due && !ignore.has('date')) {
    const r = out.recurrence;
    out.due = r.days && r.days.length ? r.days.map((d) => nextWeekday(d % 7, true)).sort()[0] : today();
  }
  if (out.recurrence && out.due && (out.recurrence.freq === 'monthly' || out.recurrence.freq === 'yearly')) out.recurrence.dom = parseKey(out.due).getDate();

  out.title = text.replace(/\s+/g, ' ').trim();
  if (!out.tags.length) delete out.tags;
  return out;
}

const nowHM = () => { const d = new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };

/** Several lines pasted at once become several tasks. Strips list markers ("- ", "* ", "1. ", "- [ ] "). */
export function splitLines(text) {
  return String(text || '').split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*•]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+|\[[ xX]\]\s+)/, '').trim()).filter(Boolean);
}
