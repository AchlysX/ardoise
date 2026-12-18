/* One keyboard picker, used by the quick switcher (Ctrl+O) and the command palette (Ctrl+P).
   openPicker({ placeholder, items(query) -> [{ label, hint, kbd, run }] }) */
import { esc } from '../util.js';
import { icon } from '../icons.js';

let cur = null;

export const pickerOpen = () => !!cur;

export function closePicker() {
  if (!cur) return;
  const el = cur.el;
  cur = null;
  el.classList.remove('in');
  el.classList.add('out');
  setTimeout(() => el.remove(), 200);
  document.removeEventListener('keydown', onKey, true);
}

function draw() {
  const list = cur.items(cur.input.value);
  cur.list = list;
  cur.i = Math.min(cur.i, Math.max(0, list.length - 1));
  cur.ul.innerHTML = list.length
    ? list.map((it, j) => '<li class="pk-i' + (j === cur.i ? ' on' : '') + '" data-j="' + j + '" role="option" aria-selected="' + (j === cur.i) + '">' +
        (it.icon ? icon(it.icon) : '') + '<span class="pk-l">' + esc(it.label) + '</span>' +
        (it.hint ? '<span class="pk-h">' + esc(it.hint) + '</span>' : '') + (it.kbd ? '<kbd>' + esc(it.kbd) + '</kbd>' : '') + '</li>').join('')
    : '<li class="pk-empty">Nothing matches.</li>';
  const on = cur.ul.querySelector('.on');
  if (on) on.scrollIntoView({ block: 'nearest' });
}

function run(j) {
  const it = cur && cur.list[j];
  if (!it) return;
  closePicker();
  it.run();
}

function onKey(e) {
  if (!cur) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePicker(); return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = cur.list.length; if (n) { cur.i = (cur.i + (e.key === 'ArrowDown' ? 1 : -1) + n) % n; draw(); } return; }
  if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); run(cur.i); }
}

export function openPicker(opts) {
  closePicker();
  const el = document.createElement('div');
  el.className = 'picker';
  el.innerHTML = '<div class="pk-scrim"></div><div class="pk" role="dialog" aria-label="' + esc(opts.placeholder) + '">' +
    '<div class="pk-in">' + icon(opts.icon || 'search') + '<input type="text" placeholder="' + esc(opts.placeholder) + '" autocomplete="off" spellcheck="false" aria-label="' + esc(opts.placeholder) + '"></div>' +
    '<ul class="pk-list" role="listbox"></ul>' + (opts.foot ? '<p class="pk-foot">' + esc(opts.foot) + '</p>' : '') + '</div>';
  document.body.appendChild(el);
  cur = { el, input: el.querySelector('input'), ul: el.querySelector('.pk-list'), items: opts.items, i: 0, list: [] };
  cur.input.value = opts.query || '';
  cur.input.addEventListener('input', () => { cur.i = 0; draw(); });
  el.querySelector('.pk-scrim').addEventListener('click', closePicker);
  cur.ul.addEventListener('mousedown', (e) => e.preventDefault());
  cur.ul.addEventListener('click', (e) => { const li = e.target.closest('[data-j]'); if (li) run(Number(li.dataset.j)); });
  cur.ul.addEventListener('mousemove', (e) => { const li = e.target.closest('[data-j]'); if (li && Number(li.dataset.j) !== cur.i) { cur.i = Number(li.dataset.j); draw(); } });
  document.addEventListener('keydown', onKey, true);
  draw();
  cur.input.focus(); // at once, so keys typed right after the shortcut land here and not in a note
  requestAnimationFrame(() => el.classList.add('in'));
}

/** Rank text against a query: every word must appear; earlier and title-start matches rank higher. */
export function score(text, q, fold) {
  const t = fold(text);
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return 1;
  let s = 0;
  for (const w of words) {
    const i = t.indexOf(w);
    if (i < 0) return 0;
    s += i === 0 ? 30 : t[i - 1] === ' ' ? 15 : 5;
  }
  return s - t.length / 100;
}
