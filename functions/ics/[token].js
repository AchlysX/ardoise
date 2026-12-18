/* Cloudflare Pages Function: GET /ics/<token>.ics -> the owner's dated open tasks as an iCalendar feed.
   It only uses the public anon key: the database function ics_feed(token) decides what the token may read.
   The Supabase URL and key come from the SUPABASE_URL / SUPABASE_ANON_KEY environment variables if set,
   otherwise from the site's own config.js. */
import { buildIcs } from '../../js/ics.js';

async function config(env, request) {
  if (env && env.SUPABASE_URL && env.SUPABASE_ANON_KEY) return { url: env.SUPABASE_URL, key: env.SUPABASE_ANON_KEY };
  const res = await fetch(new URL('/config.js', request.url));
  const js = await res.text();
  const url = (js.match(/SUPABASE_URL\s*:\s*["']([^"']+)["']/) || [])[1];
  const key = (js.match(/SUPABASE_ANON_KEY\s*:\s*["']([^"']+)["']/) || [])[1];
  return url && key ? { url, key } : null;
}

export async function onRequestGet({ params, env, request }) {
  const token = String(params.token || '').replace(/\.ics$/i, '');
  if (!/^[A-Za-z0-9_-]{24,64}$/.test(token)) return new Response('Not found', { status: 404 });
  const cfg = await config(env, request);
  if (!cfg) return new Response('Feed not configured', { status: 503 });
  const r = await fetch(cfg.url.replace(/\/$/, '') + '/rest/v1/rpc/ics_feed', {
    method: 'POST',
    headers: { apikey: cfg.key, Authorization: 'Bearer ' + cfg.key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_token: token }),
  });
  if (!r.ok) return new Response('Feed unavailable', { status: 502 });
  const data = await r.json();
  if (!data) return new Response('Not found', { status: 404 });
  return new Response(buildIcs(data.tasks || [], data.tz || 'Europe/Paris', 'Ardoise'), {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="ardoise.ics"',
      'Cache-Control': 'private, max-age=300',
      'X-Robots-Tag': 'noindex',
    },
  });
}
