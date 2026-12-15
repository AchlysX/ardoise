/* One sheet component. Phone: bottom sheet you can drag down to close. Desktop (>= 900px): side panel.
   Motion is a spring (CSS), interruptible, and switched off by prefers-reduced-motion. */
import { $, mq } from '../util.js';

const root = () => $('#sheetRoot');
let el = null;
let onCloseCb = null;

export const sheetOpen = () => !!el;

export function openSheet(html, onClose) {
  onCloseCb = onClose || null;
  if (el) { setSheet(html); return; }
  const r = root();
  r.innerHTML =
    '<div class="scrim" data-sheet-close></div>' +
    '<section class="sheet" role="dialog" aria-modal="true">' +
    '<div class="grip" aria-hidden="true"><i></i></div>' +
    '<div class="sheet-body">' + html + '</div></section>';
  el = r.querySelector('.sheet');
  bindDrag(el.querySelector('.grip'));
  requestAnimationFrame(() => requestAnimationFrame(() => r.classList.add('open')));
}

export function setSheet(html) {
  if (el) el.querySelector('.sheet-body').innerHTML = html;
}

export function closeSheet() {
  if (!el) return;
  const r = root();
  r.classList.remove('open');
  el = null;
  const cb = onCloseCb; onCloseCb = null;
  if (cb) cb();
  setTimeout(() => { if (!el) r.innerHTML = ''; }, 450);
}

function bindDrag(grip) {
  let y0 = 0, t0 = 0, dy = 0, drag = false;
  grip.addEventListener('pointerdown', (e) => {
    if (mq('(min-width: 900px)')) return;
    drag = true; y0 = e.clientY; t0 = e.timeStamp; dy = 0;
    grip.setPointerCapture(e.pointerId);
    el.style.transition = 'none';
  });
  grip.addEventListener('pointermove', (e) => {
    if (!drag) return;
    dy = Math.max(0, e.clientY - y0);
    el.style.transform = 'translateY(' + dy + 'px)';
  });
  const end = (e) => {
    if (!drag) return;
    drag = false;
    const v = dy / Math.max(1, e.timeStamp - t0); // px per ms
    const s = el;
    s.style.transition = ''; s.style.transform = '';
    if (dy > 110 || v > 0.6) closeSheet();
  };
  grip.addEventListener('pointerup', end);
  grip.addEventListener('pointercancel', end);
}
