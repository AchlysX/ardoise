/* Touch and mouse gestures on task rows, without a library.
   - Swipe right: complete. Swipe left: schedule. (touch, pen and mouse)
   - Reorder: long-press then drag on touch; press and drag vertically with a mouse. Also used by checklist handles.
   Rows must look like <li class="task" data-id> containing .task-in (the part that slides). */
import { mq } from '../util.js';

const SWIPE_AT = 84;   // px to arm a swipe
const LONG_PRESS = 380;
const reduced = () => mq('(prefers-reduced-motion: reduce)');

let g = null;              // the gesture in progress
let swallowClick = false;  // a gesture just ended: the click that follows is not a tap
let dd = null;             // a calendar drag in progress

document.addEventListener('click', (e) => { if (swallowClick) { e.stopPropagation(); e.preventDefault(); swallowClick = false; } }, true);
// While dragging on touch, stop the page from scrolling (rows use touch-action: pan-y so swipes reach us).
document.addEventListener('touchmove', (e) => { if ((g && (g.mode === 'drag' || g.mode === 'swipe')) || (dd && dd.on)) e.preventDefault(); }, { passive: false });

/**
 * opts.onSwipe(id, 'right'|'left', li) and opts.onReorder(ids, ul). opts.canReorder(ul) -> bool.
 */
export function bindRowGestures(root, opts) {
  root.addEventListener('pointerdown', (e) => {
    if (g || e.button !== 0) return;
    const li = e.target.closest('li.task');
    if (!li || !root.contains(li) || e.target.closest('.check, a, input, select, textarea')) return;
    const touch = e.pointerType !== 'mouse';
    g = { li, id: li.dataset.id, x0: e.clientX, y0: e.clientY, pid: e.pointerId, touch, mode: null, dx: 0, opts, timer: null };
    if (touch && opts.canReorder(li.parentElement)) {
      g.timer = setTimeout(() => {
        if (g && !g.mode) { try { navigator.vibrate && navigator.vibrate(8); } catch (err) {} startDrag(e, li, '.task', (ids) => opts.onReorder(ids, li.parentElement)); }
      }, LONG_PRESS);
    }
  });
}

window.addEventListener('pointermove', (e) => {
  if (!g || e.pointerId !== g.pid) return;
  const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
  if (!g.mode) {
    if (Math.abs(dx) > 9 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      clearTimeout(g.timer);
      g.mode = 'swipe';
      g.li.classList.add('swiping');
      g.inner = g.li.querySelector('.task-in');
      try { g.li.setPointerCapture(e.pointerId); } catch (err) {}
    } else if (Math.abs(dy) > 7) {
      clearTimeout(g.timer);
      if (!g.touch && g.opts.canReorder(g.li.parentElement)) { const li = g.li, o = g.opts; startDrag(e, li, '.task', (ids) => o.onReorder(ids, li.parentElement)); }
      else g = null; // a scroll
      return;
    } else return;
  }
  if (g.mode === 'swipe') {
    const max = g.li.offsetWidth * 0.6;
    const d = Math.abs(dx) > max ? Math.sign(dx) * (max + (Math.abs(dx) - max) * 0.25) : dx;
    g.dx = dx;
    g.inner.style.transform = 'translateX(' + d + 'px)';
    g.li.dataset.dir = dx > 0 ? 'right' : 'left';
    g.li.classList.toggle('armed', Math.abs(dx) >= SWIPE_AT);
  } else if (g.mode === 'drag') moveDrag(e);
});

function endPointer(e) {
  if (!g || e.pointerId !== g.pid) return;
  clearTimeout(g.timer);
  const cur = g;
  if (cur.mode === 'swipe') {
    swallowClick = true; setTimeout(() => { swallowClick = false; }, 50);
    const armed = Math.abs(cur.dx) >= SWIPE_AT && e.type === 'pointerup';
    const dir = cur.dx > 0 ? 'right' : 'left';
    cur.li.classList.remove('swiping', 'armed');
    if (armed && dir === 'right') {
      cur.inner.style.transform = 'translateX(' + (reduced() ? 0 : cur.li.offsetWidth) + 'px)';
      cur.opts.onSwipe(cur.id, dir, cur.li);
    } else {
      cur.inner.style.transform = '';
      if (armed) cur.opts.onSwipe(cur.id, dir, cur.li);
    }
    g = null;
  } else if (cur.mode === 'drag') {
    if (e.type === 'pointerup') { cur.lastY = e.clientY; layoutDrag(); }
    endDrag(e.type === 'pointerup');
  }
  else g = null;
}
window.addEventListener('pointerup', endPointer);
window.addEventListener('pointercancel', endPointer);

/* ---------------------------------------------------------------- drag to reorder (shared) */
/** Start dragging `li` among its siblings matching `sel`. done(ids) gets the new order of data-id values. */
export function startDrag(e, li, sel, done) {
  const ul = li.parentElement;
  const items = Array.from(ul.children).filter((n) => n.matches(sel));
  const sy = window.scrollY;
  const y0 = g && g.li === li && g.y0 != null ? g.y0 : e.clientY; // measure from where the press began
  g = Object.assign(g || {}, {
    mode: 'drag', li, pid: e.pointerId, y0, sy, done, items,
    from: items.indexOf(li), to: items.indexOf(li),
    tops: items.map((n) => n.getBoundingClientRect().top + sy),
    h: li.getBoundingClientRect().height,
    lastY: e.clientY, raf: 0,
  });
  li.classList.add('dragging');
  ul.classList.add('sorting');
  try { li.setPointerCapture(e.pointerId); } catch (err) {}
  autoScroll();
}

function moveDrag(e) {
  g.lastY = e.clientY;
  layoutDrag();
}

function layoutDrag() {
  const dy = g.lastY - g.y0 + (window.scrollY - g.sy);
  g.li.style.transform = 'translateY(' + dy + 'px)';
  const center = g.tops[g.from] + g.h / 2 + dy;
  let to = 0;
  g.items.forEach((n, i) => { if (i !== g.from && center > g.tops[i] + n.offsetHeight / 2) to = i >= g.from ? i : i + 1; });
  if (center < g.tops[0] + g.h / 2) to = 0;
  to = Math.max(0, Math.min(g.items.length - 1, to));
  g.to = to;
  g.items.forEach((n, i) => {
    if (i === g.from) return;
    let s = 0;
    if (g.from < to && i > g.from && i <= to) s = -g.h;
    if (g.from > to && i >= to && i < g.from) s = g.h;
    n.style.transform = s ? 'translateY(' + s + 'px)' : '';
  });
}

function autoScroll() {
  if (!g || g.mode !== 'drag') return;
  const edge = 70, y = g.lastY, H = window.innerHeight;
  const v = y < edge ? -(edge - y) / 5 : y > H - edge ? (y - (H - edge)) / 5 : 0;
  if (v) { window.scrollBy(0, v); layoutDrag(); }
  g.raf = requestAnimationFrame(autoScroll);
}

function endDrag(commit) {
  const cur = g; g = null;
  cancelAnimationFrame(cur.raf);
  swallowClick = true; setTimeout(() => { swallowClick = false; }, 50);
  const order = cur.items.slice();
  if (commit && cur.to !== cur.from) { const [m] = order.splice(cur.from, 1); order.splice(cur.to, 0, m); }
  // Settle: put the dragged row at its new place without a jump, then let the re-render take over.
  cur.items.forEach((n) => { n.style.transition = 'none'; n.style.transform = ''; });
  cur.li.classList.remove('dragging');
  cur.li.parentElement.classList.remove('sorting');
  const ul = cur.li.parentElement;
  order.forEach((n) => ul.appendChild(n));
  requestAnimationFrame(() => cur.items.forEach((n) => { n.style.transition = ''; }));
  if (commit && cur.to !== cur.from) cur.done(order.map((n) => n.dataset.id));
}

/* ---------------------------------------------------------------- calendar: drag a task to another day */
/** Elements with data-drag="<task id>" can be dropped on any [data-day] cell. onDrop(id, day). */
export function bindDayDrag(root, onDrop) {
  root.addEventListener('pointerdown', (e) => {
    const c = e.target.closest('[data-drag]');
    if (!c || e.button !== 0 || dd) return;
    dd = { c, id: c.dataset.drag, x0: e.clientX, y0: e.clientY, pid: e.pointerId, touch: e.pointerType !== 'mouse', on: false, timer: null, over: null };
    if (dd.touch) dd.timer = setTimeout(() => { if (dd && !dd.on) { try { navigator.vibrate && navigator.vibrate(8); } catch (err) {} begin(e); } }, LONG_PRESS);
  });
  const begin = (e) => {
    dd.on = true;
    const r = dd.c.getBoundingClientRect();
    const ghost = dd.c.cloneNode(true);
    ghost.classList.add('cal-ghost');
    ghost.style.width = r.width + 'px';
    document.body.appendChild(ghost);
    dd.ghost = ghost; dd.dx = dd.x0 - r.left; dd.dy = dd.y0 - r.top;
    dd.c.classList.add('lifting');
    place(e.clientX, e.clientY);
  };
  const place = (x, y) => {
    dd.ghost.style.transform = 'translate(' + (x - dd.dx) + 'px,' + (y - dd.dy) + 'px)';
    const el = document.elementFromPoint(x, y);
    const cell = el && el.closest('[data-day]');
    if (dd.over && dd.over !== cell) dd.over.classList.remove('drop');
    if (cell) cell.classList.add('drop');
    dd.over = cell;
  };
  window.addEventListener('pointermove', (e) => {
    if (!dd || e.pointerId !== dd.pid) return;
    const dist = Math.hypot(e.clientX - dd.x0, e.clientY - dd.y0);
    if (!dd.on) {
      if (dd.touch) { if (dist > 8) { clearTimeout(dd.timer); dd = null; } return; }
      if (dist > 6) begin(e); else return;
    }
    place(e.clientX, e.clientY);
  });
  const end = (e) => {
    if (!dd || e.pointerId !== dd.pid) return;
    clearTimeout(dd.timer);
    const cur = dd; dd = null;
    if (!cur.on) return;
    swallowClick = true; setTimeout(() => { swallowClick = false; }, 50);
    cur.ghost.remove();
    cur.c.classList.remove('lifting');
    if (cur.over) cur.over.classList.remove('drop');
    if (e.type === 'pointerup' && cur.over) onDrop(cur.id, cur.over.dataset.day);
  };
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}
