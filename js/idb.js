/* Minimal IndexedDB for image blobs (localStorage cannot hold them).
   Stores: "blobs" (id -> { blob, user }) and "queue" (id -> { path, user, blob }) for uploads waiting to go out. */
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open('ardoise', 1);
    r.onupgradeneeded = () => { const db = r.result; db.createObjectStore('blobs'); db.createObjectStore('queue'); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => { dbp = null; rej(r.error); };
  });
  return dbp;
}

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => res(req && req.result);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}

export const idbGet = (store, key) => tx(store, 'readonly', (s) => s.get(key));
export const idbPut = (store, key, val) => tx(store, 'readwrite', (s) => s.put(val, key));
export const idbDel = (store, key) => tx(store, 'readwrite', (s) => s.delete(key));
export async function idbAll(store) {
  const db = await open();
  return new Promise((res, rej) => {
    const out = [];
    const req = db.transaction(store, 'readonly').objectStore(store).openCursor();
    req.onsuccess = () => { const c = req.result; if (c) { out.push([c.key, c.value]); c.continue(); } else res(out); };
    req.onerror = () => rej(req.error);
  });
}
