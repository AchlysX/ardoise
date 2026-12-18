/* Calls to the Ardoise database functions (w_*). The Worker proves itself with WORKER_KEY; it never holds a master key. */
export async function rpc(env, fn, args, net = fetch) {
  const res = await net(env.SUPABASE_URL + '/rest/v1/rpc/' + fn, {
    method: 'POST',
    headers: { apikey: env.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(Object.assign({ p_key: env.WORKER_KEY }, args || {})),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(fn + ' ' + res.status + ' ' + text.slice(0, 160));
  return text ? JSON.parse(text) : null;
}

/** The signed-in Ardoise user behind a request, from their Supabase access token. */
export async function userFrom(env, request) {
  const h = request.headers.get('Authorization') || '';
  if (!h.startsWith('Bearer ')) return null;
  const res = await fetch(env.SUPABASE_URL + '/auth/v1/user', { headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: h } });
  if (!res.ok) return null;
  const u = await res.json();
  return u && u.id ? { id: u.id, email: u.email } : null;
}

/** fetch() that counts subrequests: the free plan allows 50 per invocation. */
export function counted(limit = 48) {
  let n = 0;
  const net = (url, init) => { n++; return fetch(url, init); };
  net.left = () => limit - n;
  net.used = () => n;
  return net;
}
