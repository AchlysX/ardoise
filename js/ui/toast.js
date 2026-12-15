/* Toasts. No sounds, no confetti: a short line, optionally with an Undo. */
import { $, esc } from '../util.js';

export function toast(text, action) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = '<span>' + esc(text) + '</span>' + (action ? '<button class="toast-act">' + esc(action.label) + '</button>' : '');
  const host = $('#toasts');
  host.appendChild(el);
  requestAnimationFrame(() => el.classList.add('in'));
  const kill = () => { el.classList.remove('in'); setTimeout(() => el.remove(), 350); };
  if (action) el.querySelector('.toast-act').onclick = () => { action.fn(); kill(); };
  setTimeout(kill, action ? 5000 : 2400);
}
window.addEventListener('ardoise:toast', (e) => toast(e.detail));
