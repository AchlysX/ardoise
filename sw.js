/* Ardoise service worker: the app loads and works offline.
   Strategy: serve from cache instantly, refresh the cache in the background (stale-while-revalidate).
   Bump VERSION when you ship changes so old caches are cleaned up. */
const VERSION = 'ardoise-v5';
const CORE = [
  './', 'index.html', 'css/app.css', 'config.js', 'manifest.webmanifest', 'vendor/supabase.js',
  'js/main.js', 'js/util.js', 'js/dates.js', 'js/icons.js', 'js/supa.js', 'js/store.js', 'js/sync.js', 'js/timer.js', 'js/theme.js',
  'js/parse.js', 'js/learn.js', 'js/idb.js', 'js/images.js', 'js/recur.js', 'js/ics.js',
  'js/ui/state.js', 'js/ui/toast.js', 'js/ui/sheet.js', 'js/ui/views.js', 'js/ui/forms.js', 'js/ui/datepicker.js', 'js/ui/gestures.js', 'js/ui/calendar.js', 'js/ui/palette.js',
  'js/notes/md.js', 'js/notes/editor.js', 'js/notes/view.js', 'js/notes/zip.js', 'js/notes/io.js', 'js/remote.js',
  'vendor/fonts/instrument-sans.woff2', 'vendor/fonts/newsreader.woff2', 'vendor/fonts/newsreader-italic.woff2', 'vendor/fonts/jetbrains-mono.woff2',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // never touch Supabase / other origins
  if (url.pathname.startsWith('/ics/')) return; // the calendar feed is always live

  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(req, { ignoreSearch: true });
    const net = fetch(req)
      .then((res) => { if (res && res.ok) cache.put(req, res.clone()); return res; })
      .catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }
    const res = await net;
    if (res) return res;
    if (req.mode === 'navigate') {
      const idx = await cache.match('index.html');
      if (idx) return idx;
    }
    return new Response('Offline', { status: 503, statusText: 'Offline' });
  })());
});

/* ---------------------------------------------------------------- reminders (web push from the ardoise-sync Worker) */
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { title: 'Ardoise', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Ardoise', {
    body: d.body || '',
    tag: d.tag || undefined,
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    data: { task: d.task || null },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const task = e.notification.data && e.notification.data.task;
  const url = new URL(task ? './?task=' + encodeURIComponent(task) : './', self.registration.scope).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = wins.find((w) => w.url.startsWith(self.registration.scope));
    if (win) {
      await win.focus();
      if (task) win.postMessage({ type: 'open-task', id: task });
      return;
    }
    await self.clients.openWindow(url);
  })());
});
