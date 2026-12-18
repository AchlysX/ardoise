/* Task images. Shrunk on the device (longest side 1600 px, WebP or JPEG), kept in IndexedDB, then uploaded to the
   private Supabase Storage bucket "task-images" under <user id>/<image id>. Uploads wait in a queue while offline.
   The task row only stores a small record: { id, path, w, h, bytes }. */
import { sb, LOCAL_MODE } from './supa.js';
import { state, getTask, patchTask, patchRecord, refresh } from './store.js';
import { uid, LS } from './util.js';
import { idbGet, idbPut, idbDel, idbAll } from './idb.js';

const BUCKET = 'task-images';
const MAX_SIDE = 1600;
export const GUEST_CAP = 50 * 1024 * 1024; // must match image_storage() in supabase-setup.sql
export const imgSync = { err: '', waiting: 0 };

const urls = new Map();     // image id -> object URL
const loading = new Map();  // image id -> Promise<url|null>
let pumping = false;

/* ---------------------------------------------------------------- shrink */
function loadImg(file) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => { res(im); setTimeout(() => URL.revokeObjectURL(u), 1000); };
    im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('This file is not an image the browser can read.')); };
    im.src = u;
  });
}
const toBlob = (c, type, q) => new Promise((res) => c.toBlob(res, type, q));

export async function shrink(file) {
  let src = null;
  try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { src = await loadImg(file); }
  const w0 = src.width, h0 = src.height;
  const k = Math.min(1, MAX_SIDE / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(src, 0, 0, w, h);
  if (src.close) src.close();
  let blob = await toBlob(c, 'image/webp', 0.82);
  if (!blob || blob.type !== 'image/webp') blob = await toBlob(c, 'image/jpeg', 0.85); // Safari cannot encode WebP everywhere
  if (!blob) throw new Error('Could not process the image.');
  return { blob, w, h };
}

/* ---------------------------------------------------------------- quota */
/** { used, max } in bytes; max null = no cap. Unknown (offline, old database) -> null. */
export async function storageUse() {
  if (LOCAL_MODE || !sb || !navigator.onLine) return null;
  try {
    const { data, error } = await sb.rpc('image_storage');
    if (error || !data) return null;
    const r = Array.isArray(data) ? data[0] : data;
    let queued = 0;
    (await idbAll('queue')).forEach(([, q]) => { if (q.user === state.user.id) queued += q.blob.size; });
    return { used: Number(r.used_bytes || 0) + queued, max: r.max_bytes == null ? null : Number(r.max_bytes) };
  } catch (e) { return null; }
}
export const fmtBytes = (b) => (b < 1048576 ? Math.max(1, Math.round(b / 1024)) + ' Ko' : (b / 1048576).toFixed(1).replace('.', ',') + ' Mo');

/* ---------------------------------------------------------------- add / remove */
/** Adds images to a task (or a note with table = 'notes'). Returns the new image records. Throws a readable Error. */
export async function addImages(taskId, files, table = 'tasks') {
  const list = Array.from(files || []).filter((f) => /^image\//.test(f.type));
  if (!list.length) return [];
  const made = [];
  for (const f of list) made.push(await shrink(f));
  const bytes = made.reduce((n, m) => n + m.blob.size, 0);
  const use = await storageUse();
  if (use && use.max != null && use.used + bytes > use.max) {
    throw new Error('Image storage is full (' + fmtBytes(use.max) + '). Remove some images first.');
  }
  const user = state.user.id;
  const recs = [];
  for (const m of made) {
    const id = uid();
    const ext = m.blob.type === 'image/webp' ? '.webp' : '.jpg';
    const rec = { id, path: user + '/' + id + ext, w: m.w, h: m.h, bytes: m.blob.size };
    await idbPut('blobs', id, { blob: m.blob, user });
    if (!LOCAL_MODE) await idbPut('queue', id, { path: rec.path, user, blob: m.blob });
    urls.set(id, URL.createObjectURL(m.blob));
    recs.push(rec);
  }
  const t = state.db[table][taskId];
  if (t) patchRecord(table, taskId, { images: (t.images || []).concat(recs) });
  pumpImages();
  return recs;
}

export async function removeImage(taskId, imgId) {
  const t = getTask(taskId);
  if (!t) return;
  const img = (t.images || []).find((i) => i.id === imgId);
  patchTask(taskId, { images: (t.images || []).filter((i) => i.id !== imgId) });
  if (!img) return;
  // Occurrences of a recurring task share their images: keep the file while another task still uses it.
  const shared = Object.values(state.db.tasks).some((o) => o.id !== taskId && !o.deleted && (o.images || []).some((i) => i.path === img.path));
  if (shared) return;
  const queued = await idbGet('queue', imgId).catch(() => null);
  await idbDel('queue', imgId).catch(() => {});
  await idbDel('blobs', imgId).catch(() => {});
  if (urls.has(imgId)) { URL.revokeObjectURL(urls.get(imgId)); urls.delete(imgId); }
  if (!queued && !LOCAL_MODE) {
    const key = 'ardoise:imgdel:' + state.user.id;
    LS.set(key, LS.get(key, []).concat(img.path));
    pumpImages();
  }
}

/* ---------------------------------------------------------------- upload queue */
export async function pumpImages() {
  if (LOCAL_MODE || !sb || !state.user || pumping) return;
  const user = state.user.id;
  pumping = true;
  try {
    const queue = (await idbAll('queue')).filter(([, q]) => q.user === user);
    imgSync.waiting = queue.length;
    if (!navigator.onLine) return;
    for (const [id, q] of queue) {
      const { error } = await sb.storage.from(BUCKET).upload(q.path, q.blob, { contentType: q.blob.type, upsert: false, cacheControl: '31536000' });
      if (error && !/already exists|duplicate/i.test(error.message || '') && String(error.statusCode) !== '409') throw error;
      await idbDel('queue', id);
      imgSync.waiting--;
    }
    const key = 'ardoise:imgdel:' + user;
    const del = LS.get(key, []);
    if (del.length) {
      const { error } = await sb.storage.from(BUCKET).remove(del);
      if (error) throw error;
      LS.set(key, LS.get(key, []).filter((p) => !del.includes(p)));
    }
    imgSync.err = '';
  } catch (e) {
    const msg = (e && e.message) || String(e);
    imgSync.err = /row-level security|policy|unauthorized|403/i.test(msg)
      ? 'Image upload refused: storage is full, or supabase-setup.sql has not been run yet.'
      : /bucket not found/i.test(msg) ? 'Image storage is not set up yet: run supabase-setup.sql in Supabase.' : 'Image upload failed: ' + msg;
  } finally {
    pumping = false;
    refresh();
  }
}

/* ---------------------------------------------------------------- display */
export const cachedUrl = (id) => urls.get(id) || null;

function resolve(img) {
  if (urls.has(img.id)) return Promise.resolve(urls.get(img.id));
  if (loading.has(img.id)) return loading.get(img.id);
  const p = (async () => {
    const rec = await idbGet('blobs', img.id).catch(() => null);
    let blob = rec && rec.blob;
    if (!blob && !LOCAL_MODE && sb && navigator.onLine) {
      const { data, error } = await sb.storage.from(BUCKET).download(img.path);
      if (!error && data) { blob = data; idbPut('blobs', img.id, { blob, user: state.user.id }).catch(() => {}); }
    }
    if (!blob) return null;
    const u = URL.createObjectURL(blob);
    urls.set(img.id, u);
    return u;
  })().finally(() => loading.delete(img.id));
  loading.set(img.id, p);
  return p;
}

/** Fill in every <img data-img="id" data-path="..."> under root that has no picture yet. */
export function hydrateImages(root) {
  if (!root) return;
  root.querySelectorAll('img[data-img]:not([src])').forEach((el) => {
    resolve({ id: el.dataset.img, path: el.dataset.path }).then((u) => {
      if (u) el.src = u;
      else el.closest('.thumb') && el.closest('.thumb').classList.add('missing');
    });
  });
}

/** The image file itself (from this device, or downloaded), for export. */
export async function imageBlob(img) {
  const rec = await idbGet('blobs', img.id).catch(() => null);
  if (rec && rec.blob) return rec.blob;
  if (LOCAL_MODE || !sb || !navigator.onLine) return null;
  const { data, error } = await sb.storage.from(BUCKET).download(img.path);
  return error ? null : data;
}
