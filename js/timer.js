/* Timer: a plain time log. Start it, finish it, the minutes are recorded against a task. No rewards. */
import { state, saveTimer, addSession, refresh } from './store.js';
import { $ } from './util.js';
import { fmtClock } from './dates.js';
import { ui } from './ui/state.js';

let tickId = null;
const TITLE = 'Ardoise';

export function startTimer() {
  state.timer = { end: Date.now() + ui.focusMin * 60000, minutes: ui.focusMin, taskId: ui.focusTask || null };
  ui.logged = null;
  saveTimer();
  ensureTick();
  refresh();
}

export function stopTimer() {
  state.timer = null; saveTimer();
  document.title = TITLE;
  refresh();
}

function finish() {
  const t = state.timer;
  if (!t) return;
  state.timer = null; saveTimer();
  document.title = TITLE;
  addSession(t.minutes, t.taskId);
  ui.logged = { taskId: t.taskId, minutes: t.minutes };
  try { if (navigator.vibrate) navigator.vibrate([120, 80, 120]); } catch (e) {}
  refresh();
}

export function ensureTick() { if (!tickId) tickId = setInterval(tick, 250); }

export function tick() {
  if (!state.timer) { clearInterval(tickId); tickId = null; return; }
  const left = state.timer.end - Date.now();
  if (left <= 0) { finish(); return; }
  const str = fmtClock(left);
  const text = $('#timerText'); if (text) text.textContent = str;
  const ring = $('#timerRing'); if (ring) ring.style.setProperty('--p', String(1 - left / (state.timer.minutes * 60000)));
  document.title = str + ' · ' + TITLE;
}
