/* Light / dark. "auto" follows the system. The result is written to <html data-theme>. */
import { LS } from './util.js';
import { ui } from './ui/state.js';

const COLORS = { light: '#f5f1e8', dark: '#1b2023' };

export function applyTheme() {
  const dark = ui.theme === 'dark' || (ui.theme === 'auto' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
  const mode = dark ? 'dark' : 'light';
  document.documentElement.dataset.theme = mode;
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', COLORS[mode]));
}
export function setTheme(v) { ui.theme = v; LS.set('ardoise:theme', v); applyTheme(); }
if (window.matchMedia) matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
