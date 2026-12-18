/* ardoise-sync: Google Calendar two-way sync and web push reminders for Ardoise. */
import { rpc, userFrom, counted } from './db.js';
import { sendPush, b64u } from './push.js';
import * as google from './google.js';

const enc = new TextEncoder();

function cors(env, request) {
  const origin = request.headers.get('Origin') || '';
  const ok = env.APP_ORIGINS.split(',').map((s) => s.trim()).includes(origin);
  return ok ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } : {};
}
const json = (data, status, headers) => new Response(JSON.stringify(data), { status: status || 200, headers: Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, headers) });

/* OAuth state: user id, where to go back, expiry; signed so it cannot be forged. */
async function sign(env, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(env.STATE_SIGNING_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u.encode(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}
async function makeState(env, obj) {
  const body = b64u.encode(enc.encode(JSON.stringify(obj)));
  return body + '.' + (await sign(env, body));
}
async function readState(env, s) {
  const [body, mac] = String(s || '').split('.');
  if (!body || !mac || (await sign(env, body)) !== mac) return null;
  const obj = JSON.parse(new TextDecoder().decode(b64u.decode(body)));
  return obj.exp > Date.now() ? obj : null;
}

const fmtMin = (m) => (m >= 1440 && m % 1440 === 0 ? m / 1440 + ' day' + (m > 1440 ? 's' : '') : m >= 60 && m % 60 === 0 ? m / 60 + ' h' : m + ' min');

async function sendReminders(env, net) {
  const due = (await rpc(env, 'w_reminders', {}, net)) || [];
  let sent = 0;
  for (const r of due) {
    for (const sub of r.subs || []) {
      if (net.left() < 2) return sent;
      const body = r.min > 0 ? 'In ' + fmtMin(r.min) + ' · ' + r.time : 'Now · ' + r.time;
      const res = await sendPush(env, sub, { title: r.title, body, task: r.task, tag: 'task-' + r.task }, net).catch((e) => String(e));
      if (res === 'gone') await rpc(env, 'w_push_gone', { p_endpoint: sub.endpoint }, net);
      else if (res === 'ok') sent++;
      else console.log('push failed', res);
    }
  }
  return sent;
}

async function syncAll(env, net) {
  const list = await env.STATE.list({ prefix: 'g:' });
  for (const k of list.keys) {
    if (net.left() < 10) break;
    const r = await google.syncUser(env, k.name.slice(2), net);
    if (r.error) console.log('gcal sync error', r.error);
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const h = cors(env, request);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    const origin = url.origin;
    try {
      if (url.pathname === '/' || url.pathname === '/health') return json({ ok: true, service: 'ardoise-sync' }, 200, h);
      if (url.pathname === '/push/key') return json({ key: env.VAPID_PUBLIC }, 200, h);

      if (url.pathname === '/google/callback') {
        const st = await readState(env, url.searchParams.get('state'));
        if (!st) return new Response('This link has expired. Go back to Ardoise and try again.', { status: 400 });
        const back = (r) => Response.redirect(st.b + '/?gcal=' + r, 302);
        if (url.searchParams.get('error') || !url.searchParams.get('code')) return back('cancelled');
        try {
          await google.connect(env, st.u, url.searchParams.get('code'), origin, st.tz);
          ctx.waitUntil(google.syncUser(env, st.u, counted()));
          return back('ok');
        } catch (e) {
          console.log('connect failed', String(e));
          return back('error');
        }
      }

      const user = await userFrom(env, request);
      if (!user) return json({ error: 'Sign in to Ardoise first.' }, 401, h);

      if (url.pathname === '/push/test' && request.method === 'POST') {
        const net = counted();
        const subs = (await rpc(env, 'w_push_subs', { p_user: user.id }, net)) || [];
        let sent = 0, failed = [];
        for (const sub of subs) {
          const r = await sendPush(env, sub, { title: 'Ardoise', body: 'Notifications work on this device.', tag: 'test' }, net).catch((e) => String(e));
          if (r === 'ok') sent++;
          else if (r === 'gone') await rpc(env, 'w_push_gone', { p_endpoint: sub.endpoint }, net);
          else failed.push(r);
        }
        return json({ devices: subs.length, sent, failed }, 200, h);
      }

      if (url.pathname.startsWith('/google/')) {
        if (!(await rpc(env, 'w_is_owner', { p_user: user.id }))) return json({ error: 'Google Calendar sync is for the owner account.' }, 403, h);
        if (!env.GOOGLE_CLIENT_ID) return json({ error: 'Google sync is not set up on the server yet.' }, 503, h);
        const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {};
        if (url.pathname === '/google/status') return json(await google.status(env, user.id), 200, h);
        if (url.pathname === '/google/connect' && request.method === 'POST') {
          const allowed = env.APP_ORIGINS.split(',').map((s) => s.trim());
          const b = allowed.includes(body.back) ? body.back : allowed[0];
          const state = await makeState(env, { u: user.id, b, tz: String(body.tz || 'Europe/Paris').slice(0, 64), exp: Date.now() + 15 * 60000 });
          return json({ url: google.authUrl(env, origin, state) }, 200, h);
        }
        if (url.pathname === '/google/sync' && request.method === 'POST') return json(await google.syncUser(env, user.id, counted(45)), 200, h);
        if (url.pathname === '/google/disconnect' && request.method === 'POST') { await google.disconnect(env, user.id); return json({ ok: true }, 200, h); }
      }
      return json({ error: 'Not found' }, 404, h);
    } catch (e) {
      console.log('error', url.pathname, String(e));
      return json({ error: 'Server error' }, 500, h);
    }
  },

  async scheduled(event, env, ctx) {
    const net = counted();
    try { await sendReminders(env, net); } catch (e) { console.log('reminders failed', String(e)); }
    const minute = new Date(event.scheduledTime).getUTCMinutes();
    if (minute % 3 === 0 && env.GOOGLE_CLIENT_ID) {
      try { await syncAll(env, net); } catch (e) { console.log('sync failed', String(e)); }
    }
  },
};
