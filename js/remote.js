/* The Ardoise Worker (ardoise-sync): Google Calendar sync and push notifications. */
import { sb, LOCAL_MODE } from './supa.js';
import { LS } from './util.js';

const CFG = window.APP_CONFIG || {};
export const WORKER = (CFG.WORKER_URL || '').replace(/\/$/, '');
export const VAPID = CFG.VAPID_PUBLIC || '';
export const remoteOn = () => !LOCAL_MODE && !!WORKER && !!sb;
const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Paris';

async function call(path, method, body) {
  const { data } = await sb.auth.getSession();
  const token = data && data.session && data.session.access_token;
  if (!token) throw new Error('Sign in first.');
  const res = await fetch(WORKER + path, {
    method: method || 'GET',
    headers: Object.assign({ Authorization: 'Bearer ' + token }, body ? { 'Content-Type': 'application/json' } : {}),
    body: body ? JSON.stringify(body) : undefined,
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(out.error || 'Server error ' + res.status); e.status = res.status; throw e; }
  return out;
}

/* ---------------------------------------------------------------- Google Calendar */
const GKEY = 'ardoise:gcal';
export const gcalOn = () => LS.get(GKEY, false) === true;
export async function gcalStatus() {
  const s = await call('/google/status');
  LS.set(GKEY, !!s.connected);
  return s;
}
export async function gcalConnect() {
  const { url } = await call('/google/connect', 'POST', { tz: tz(), back: location.origin });
  location.href = url;
}
export async function gcalDisconnect() { await call('/google/disconnect', 'POST', {}); LS.set(GKEY, false); }
export const gcalSync = () => call('/google/sync', 'POST', {});

// After tasks were saved to the server, ask the Worker to send them to Google soon (the minute cron is the fallback).
let pingTimer = null;
export function pingGcal() {
  if (!remoteOn() || !gcalOn()) return;
  clearTimeout(pingTimer);
  pingTimer = setTimeout(() => gcalSync().catch(() => {}), 3000);
}

/* ---------------------------------------------------------------- push notifications */
export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && !!VAPID;
export const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export async function pushState() {
  if (!pushSupported()) return { supported: false, needsInstall: isIOS() && !isStandalone() };
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = reg && (await reg.pushManager.getSubscription());
  return { supported: true, permission: Notification.permission, on: !!sub && Notification.permission === 'granted' };
}

function keyBytes(b64) {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export async function enablePush() {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(perm === 'denied' ? 'Notifications are blocked for Ardoise. Allow them in your browser or iPhone settings.' : 'Notifications were not allowed.');
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID) });
  const j = sub.toJSON();
  const row = { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, tz: tz(), ua: navigator.userAgent.slice(0, 200) };
  const { error } = await sb.from('push_subs').upsert(row, { onConflict: 'endpoint' });
  if (error) throw new Error(error.message);
}
export async function disablePush() {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = reg && (await reg.pushManager.getSubscription());
  if (!sub) return;
  await sb.from('push_subs').delete().eq('endpoint', sub.endpoint);
  await sub.unsubscribe();
}
export const pushTest = () => call('/push/test', 'POST', {});
