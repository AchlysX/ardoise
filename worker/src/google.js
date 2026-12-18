/* Google Calendar: OAuth and two-way sync between Ardoise tasks and a dedicated "Ardoise" calendar.
   Ardoise → Google: every dated, open task is an event whose id is derived from the task id (so a retry can never
   create a duplicate). Google → Ardoise: events added or moved in that calendar become or update tasks. */
import { rpc } from './db.js';

const API = 'https://www.googleapis.com/calendar/v3';
const SCOPES = 'openid email https://www.googleapis.com/auth/calendar.app.created';
export const stateKey = (uid) => 'g:' + uid;
const calKey = (uid) => 'cal:' + uid;

/* ------------------------------------------------------------ OAuth */
export function authUrl(env, origin, state) {
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: origin + '/google/callback', response_type: 'code',
    scope: SCOPES, access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state,
  });
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + q;
}

async function tokenCall(env, params, net) {
  const res = await net('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(Object.assign({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET }, params)),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || 'token ' + res.status); e.code = data.error; throw e; }
  return data;
}

/** Finish OAuth: store tokens, find or create the Ardoise calendar. */
export async function connect(env, uid, code, origin, tz, net = fetch) {
  const tok = await tokenCall(env, { code, grant_type: 'authorization_code', redirect_uri: origin + '/google/callback' }, net);
  if (!tok.refresh_token) throw new Error('Google did not return a refresh token');
  let email = '';
  try { email = JSON.parse(atob(tok.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).email || ''; } catch (e) { /* optional */ }
  const st = { rt: tok.refresh_token, at: tok.access_token, exp: Date.now() + (tok.expires_in - 60) * 1000, tz: tz || 'Europe/Paris', email, cal: null, syncToken: null, last: null, error: null };
  const prev = await env.STATE.get(calKey(uid));
  if (prev) {
    const r = await net(API + '/calendars/' + encodeURIComponent(prev), { headers: { Authorization: 'Bearer ' + st.at } });
    if (r.ok) st.cal = prev;
  }
  if (!st.cal) {
    const r = await net(API + '/calendars', {
      method: 'POST', headers: { Authorization: 'Bearer ' + st.at, 'Content-Type': 'application/json' },
      body: JSON.stringify({ summary: 'Ardoise', description: 'Tasks from Ardoise. Add or move events here and Ardoise follows.', timeZone: st.tz }),
    });
    if (!r.ok) throw new Error('Could not create the Ardoise calendar (' + r.status + ')');
    st.cal = (await r.json()).id;
    await env.STATE.put(calKey(uid), st.cal);
  }
  await rpc(env, 'w_gcal_reset', { p_user: uid }, net); // links from an earlier connection are stale
  await env.STATE.put(stateKey(uid), JSON.stringify(st));
  return st;
}

export async function disconnect(env, uid, net = fetch) {
  const st = JSON.parse((await env.STATE.get(stateKey(uid))) || 'null');
  if (st && st.rt) await net('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: st.rt }) }).catch(() => {});
  await env.STATE.delete(stateKey(uid));
  await rpc(env, 'w_gcal_reset', { p_user: uid }, net);
}

async function accessToken(env, st, net) {
  if (st.at && st.exp > Date.now() + 30000) return st.at;
  try {
    const tok = await tokenCall(env, { refresh_token: st.rt, grant_type: 'refresh_token' }, net);
    st.at = tok.access_token;
    st.exp = Date.now() + (tok.expires_in - 60) * 1000;
    st.dirty = true;
    return st.at;
  } catch (e) {
    if (e.code === 'invalid_grant') { st.error = 'Google access was revoked or expired. Connect again.'; st.rt = null; st.dirty = true; }
    throw e;
  }
}

/* ------------------------------------------------------------ mapping */
const pad = (n) => String(n).padStart(2, '0');
function addMinutes(date, time, min) {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d, hh, mm) + min * 60000);
  return t.getUTCFullYear() + '-' + pad(t.getUTCMonth() + 1) + '-' + pad(t.getUTCDate()) + 'T' + pad(t.getUTCHours()) + ':' + pad(t.getUTCMinutes()) + ':00';
}
function nextDay(date) {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + 1));
  return t.getUTCFullYear() + '-' + pad(t.getUTCMonth() + 1) + '-' + pad(t.getUTCDate());
}
function localParts(iso, tz) {
  const p = {};
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(iso)).forEach((x) => { p[x.type] = x.value; });
  return { date: p.year + '-' + p.month + '-' + p.day, time: p.hour + ':' + p.minute };
}
export const eventIdFor = (taskId) => taskId.replace(/-/g, '').toLowerCase(); // valid base32hex

export function toEvent(t, tz) {
  const ev = {
    summary: t.title || 'Untitled',
    description: t.description || '',
    extendedProperties: { private: { ardoise: t.id } },
  };
  if (t.due_time) {
    const start = t.due + 'T' + t.due_time + ':00';
    ev.start = { dateTime: start, timeZone: tz };
    ev.end = { dateTime: addMinutes(t.due, t.due_time, t.estimate_min || 30), timeZone: tz };
    const rm = t.remind_min == null ? 10 : t.remind_min;
    ev.reminders = { useDefault: false, overrides: rm >= 0 ? [{ method: 'popup', minutes: rm }] : [] };
  } else {
    ev.start = { date: t.due };
    ev.end = { date: nextDay(t.due) };
    ev.reminders = { useDefault: false, overrides: [] };
    ev.transparency = 'transparent';
  }
  return ev;
}

export function fromEvent(ev, tz) {
  const f = { title: (ev.summary || '').trim() };
  if (ev.start && ev.start.date) {
    f.due = ev.start.date;
    f.due_time = null;
  } else if (ev.start && ev.start.dateTime) {
    const s = localParts(ev.start.dateTime, tz);
    f.due = s.date;
    f.due_time = s.time;
    const dur = Math.round((new Date(ev.end.dateTime) - new Date(ev.start.dateTime)) / 60000);
    if (dur > 0 && dur !== 30) f.estimate_min = dur;
  }
  return f;
}

/* ------------------------------------------------------------ sync */
async function gapi(st, net, method, path, body) {
  return net(API + path, {
    method,
    headers: Object.assign({ Authorization: 'Bearer ' + st.at }, body ? { 'Content-Type': 'application/json' } : {}),
    body: body ? JSON.stringify(body) : undefined,
  });
}

/** One sync pass for one user. `net` counts subrequests (the free plan allows 50 per invocation). */
export async function syncUser(env, uid, net) {
  const raw = await env.STATE.get(stateKey(uid));
  if (!raw) return { connected: false };
  const st = JSON.parse(raw);
  if (!st.rt) return { connected: true, error: st.error };
  if (!(await rpc(env, 'w_lock', { p_name: 'gcal:' + uid, p_secs: 55 }, net))) return { busy: true };
  const out = { pulled: 0, pushed: 0, removed: 0 };
  const before = JSON.stringify([st.syncToken, st.error]);
  try {
    await accessToken(env, st, net);
    const cal = '/calendars/' + encodeURIComponent(st.cal) + '/events';

    /* Google → Ardoise */
    let pageToken = null, nextSync = null, events = [], restarted = false;
    for (let page = 0; page < 4; page++) {
      const q = new URLSearchParams({ showDeleted: 'true', maxResults: '100' });
      if (pageToken) q.set('pageToken', pageToken);
      else if (st.syncToken) q.set('syncToken', st.syncToken);
      else q.set('timeMin', new Date(Date.now() - 30 * 86400000).toISOString());
      const r = await gapi(st, net, 'GET', cal + '?' + q);
      if (r.status === 410 && !restarted) { st.syncToken = null; restarted = true; page = -1; events = []; continue; }
      if (r.status === 404) throw new Error('The Ardoise calendar was deleted in Google. Disconnect and connect again to recreate it.');
      if (!r.ok) throw new Error('Google list ' + r.status);
      const data = await r.json();
      events = events.concat(data.items || []);
      pageToken = data.nextPageToken || null;
      nextSync = data.nextSyncToken || null;
      if (!pageToken) break;
    }
    if (events.length) {
      const links = await rpc(env, 'w_gcal_by_events', { p_user: uid, p_events: events.map((e) => e.id) }, net) || {};
      for (const ev of events) {
        if (net.left() < 8) { nextSync = null; break; } // finish next time
        const link = links[ev.id];
        if (link && link.etag === ev.etag) continue; // our own write
        if (ev.status === 'cancelled') {
          if (link) { await rpc(env, 'w_gcal_apply', { p_user: uid, p_task: link.task, p_event: null, p_etag: null, p_event_updated: new Date().toISOString(), p_fields: { due: null, due_time: null } }, net); out.pulled++; }
          continue;
        }
        if (ev.recurrence || ev.recurringEventId) continue; // repeating events made in Google are not imported
        const fields = fromEvent(ev, st.tz);
        if (!fields.due) continue;
        const own = ev.extendedProperties && ev.extendedProperties.private && ev.extendedProperties.private.ardoise;
        const task = link ? link.task : own || null;
        await rpc(env, 'w_gcal_apply', { p_user: uid, p_task: task, p_event: ev.id, p_etag: ev.etag, p_event_updated: ev.updated, p_fields: fields }, net);
        out.pulled++;
      }
    }
    if (nextSync) st.syncToken = nextSync;

    /* Ardoise → Google */
    const room = Math.floor((net.left() - 3) / 2);
    const tasks = room > 0 ? await rpc(env, 'w_gcal_changed', { p_user: uid, p_limit: Math.min(15, room) }, net) || [] : [];
    for (const t of tasks) {
      if (net.left() < 3) break;
      const gone = t.deleted || t.done || !t.due || t.someday;
      if (gone) {
        if (t.event_id) {
          const r = await gapi(st, net, 'DELETE', cal + '/' + encodeURIComponent(t.event_id));
          if (!r.ok && r.status !== 404 && r.status !== 410) throw new Error('Google delete ' + r.status);
        }
        await rpc(env, 'w_gcal_link', { p_user: uid, p_task: t.id, p_event: null, p_etag: null, p_task_updated: t.updated_at }, net);
        out.removed++;
        continue;
      }
      const body = toEvent(t, st.tz);
      let id = t.event_id || eventIdFor(t.id);
      let r = await gapi(st, net, t.event_id ? 'PUT' : 'POST', t.event_id ? cal + '/' + encodeURIComponent(id) : cal, t.event_id ? body : Object.assign({ id }, body));
      if (r.status === 409 || ((r.status === 404 || r.status === 410) && t.event_id)) {
        // Already exists (earlier attempt, or deleted in Google and re-dated in Ardoise): bring it back.
        if (net.left() < 2) break;
        if (r.status !== 409) id = eventIdFor(t.id);
        r = await gapi(st, net, 'PUT', cal + '/' + encodeURIComponent(id), Object.assign({ status: 'confirmed' }, body));
        if (r.status === 404 && net.left() > 1) r = await gapi(st, net, 'POST', cal, Object.assign({ id }, body));
      }
      if (!r.ok) throw new Error('Google write ' + r.status + ' ' + (await r.text()).slice(0, 120));
      const ev = await r.json();
      await rpc(env, 'w_gcal_link', { p_user: uid, p_task: t.id, p_event: ev.id, p_etag: ev.etag, p_task_updated: t.updated_at }, net);
      out.pushed++;
    }
    out.more = tasks.length >= Math.min(15, Math.max(room, 0)) && tasks.length > 0;
    st.error = null;
    st.last = new Date().toISOString();
  } catch (e) {
    st.error = st.error || String((e && e.message) || e).slice(0, 200);
    out.error = st.error;
  } finally {
    await rpc(env, 'w_unlock', { p_name: 'gcal:' + uid }, net).catch(() => {});
  }
  // KV allows ~1,000 writes a day on the free plan: write only when something worth keeping changed.
  const changed = st.dirty || JSON.stringify([st.syncToken, st.error]) !== before || out.pulled || out.pushed || out.removed;
  const stale = !st.last || Date.now() - Date.parse(JSON.parse(raw).last || 0) > 3600000;
  if (changed || stale) { delete st.dirty; await env.STATE.put(stateKey(uid), JSON.stringify(st)); }
  return out;
}

export async function status(env, uid) {
  const st = JSON.parse((await env.STATE.get(stateKey(uid))) || 'null');
  if (!st) return { connected: false };
  return { connected: !!st.rt, email: st.email, last: st.last, error: st.error, tz: st.tz };
}
