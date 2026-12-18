/* Small shared helpers: DOM, escaping, ids, localStorage. */

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

export const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const mq = (q) => (window.matchMedia ? window.matchMedia(q).matches : false);

export const uid = () =>
  window.crypto && crypto.randomUUID
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        return (c === 'x' ? r : (r & 3) | 8).toString(16);
      });

export const LS = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} },
};

export const debounce = (fn, ms) => {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
};

/** Escaped text with web links made clickable and line breaks kept. "www.x.fr" works too. */
export function linkify(text) {
  const re = /\b((?:https?:\/\/|www\.)[^\s<>"']+[^\s<>"'.,;:!?)\]])/gi;
  let out = '', last = 0, m;
  const s = String(text || '');
  while ((m = re.exec(s))) {
    out += esc(s.slice(last, m.index));
    const href = /^www\./i.test(m[1]) ? 'https://' + m[1] : m[1];
    out += '<a href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + esc(m[1].replace(/^https?:\/\//i, '').replace(/\/$/, '')) + '</a>';
    last = m.index + m[0].length;
  }
  return (out + esc(s.slice(last))).replace(/\n/g, '<br>');
}
