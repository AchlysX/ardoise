/* Offline-first sync with Supabase. Last write wins. Each table is pushed (dirty rows) then pulled (rows changed since the cursor). */
import { sb, LOCAL_MODE } from './supa.js';
import { state, TABLES, save, on, refresh, ensureTask, ensureNote } from './store.js';
import { pingGcal } from './remote.js';
import { pumpImages } from './images.js';

export const sync = { state: LOCAL_MODE ? 'local' : 'idle', at: null, err: '' };

let running = false, queued = false, timer = null;

function set(s, err) {
  sync.state = s;
  if (s === 'synced') { sync.at = Date.now(); sync.err = ''; }
  if (err !== undefined) sync.err = err;
  refresh();
}
export function resetSync() { sync.state = LOCAL_MODE ? 'local' : navigator.onLine ? 'idle' : 'offline'; sync.at = null; sync.err = ''; }
export function scheduleSync(ms) { clearTimeout(timer); timer = setTimeout(() => runSync(), ms == null ? 800 : ms); }
export function setOffline(off) { if (state.user) { set(off ? 'offline' : 'idle'); if (!off) scheduleSync(200); } }

on('commit', () => scheduleSync());

function merge(table, row) {
  const db = state.db;
  const local = db[table][row.id];
  if (local && local._dirty) return; // our pending change will overwrite the server copy
  const rec = Object.assign({}, row);
  delete rec.user_id; delete rec.updated_at;
  rec._v = local ? local._v || 0 : 0;
  if (table === 'tasks') ensureTask(rec);
  if (table === 'notes') ensureNote(rec);
  db[table][row.id] = rec;
}

function hint(err) {
  const msg = (err && (err.message || err.error_description)) || String(err);
  const missing = err && (['42703', '42P01', 'PGRST204', 'PGRST205'].includes(err.code) || /schema cache|does not exist|column/i.test(msg));
  return missing ? msg + ' (the database is not migrated yet: run supabase-setup.sql in Supabase)' : msg;
}

export async function runSync(manual) {
  if (!sb || !state.user || LOCAL_MODE) return;
  if (!navigator.onLine) { set('offline'); return; }
  if (running) { queued = true; return; }
  running = true; set('syncing');
  const db = state.db;
  try {
    for (const table of TABLES) {
      const store = db[table];
      // 1) push local changes
      const dirty = Object.values(store).filter((r) => r._dirty);
      for (let i = 0; i < dirty.length; i += 200) {
        const chunk = dirty.slice(i, i + 200);
        const sent = chunk.map((r) => [r.id, r._v]);
        const rows = chunk.map((r) => { const o = Object.assign({}, r, { user_id: state.user.id }); delete o._dirty; delete o._v; return o; });
        const { error } = await sb.from(table).upsert(rows, { onConflict: 'id' });
        if (error) throw error;
        sent.forEach(([id, v]) => { const r = store[id]; if (r && r._v === v) delete r._dirty; });
        if (table === 'tasks') pingGcal();
      }
      // 2) pull remote changes (10 s overlap guards against clock skew; merging is idempotent)
      const cur = db.cursor[table];
      const since = cur ? new Date(new Date(cur).getTime() - 10000).toISOString() : null;
      let maxTs = cur, from = 0;
      for (;;) {
        let q = sb.from(table).select('*').order('updated_at', { ascending: true }).order('id', { ascending: true }).range(from, from + 999);
        if (since) q = q.gte('updated_at', since);
        const { data, error } = await q;
        if (error) throw error;
        data.forEach((row) => { merge(table, row); if (!maxTs || row.updated_at > maxTs) maxTs = row.updated_at; });
        if (data.length < 1000) break;
        from += 1000;
      }
      db.cursor[table] = maxTs;
    }
    save();
    set('synced');
    pumpImages();
  } catch (err) {
    save();
    set(navigator.onLine ? 'error' : 'offline', hint(err));
    if (manual) window.dispatchEvent(new CustomEvent('ardoise:toast', { detail: 'Sync failed: ' + hint(err).slice(0, 80) }));
  } finally {
    running = false;
    if (queued) { queued = false; scheduleSync(300); }
  }
}
