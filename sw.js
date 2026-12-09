// Kombrio · service worker (v15) : installation propre sur Android et page « sem conexão » hors ligne.
// Toujours le réseau d'abord : on ne sert une copie que s'il n'y a pas de connexion.
// Les données (Supabase) et les autres sites ne passent jamais par ici.
const CACHE = 'kombrio-v221';
const BASE = new URL('./', self.location).href;
const HORS = BASE + 'hors-ligne.html';

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll([HORS, BASE + 'icon.svg', BASE + 'icon-192.png'])));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(l => Promise.all(l.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== self.location.origin) return;
  if (r.mode === 'navigate') {
    e.respondWith(fetch(r).catch(() => caches.match(HORS)));
    return;
  }
  // v192 : le code est toujours revérifié (GitHub laissait 10 minutes d'ancienne version, et parfois un mélange des deux).
  const frais = /\.(js|css)$/.test(new URL(r.url).pathname);
  e.respondWith((frais ? fetch(r, { cache: 'no-cache' }) : fetch(r)).then(res => {
    if (res.ok) { const copie = res.clone(); caches.open(CACHE).then(c => c.put(r, copie)); }
    return res;
  }).catch(() => caches.match(r)));
});

// v204 : notifications push (fonction Edge « push »). Le lien ouvert reste toujours sur app.kombrio.com.br.
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data ? e.data.text() : '' }; }
  const link = typeof d.link === 'string' && d.link.startsWith(BASE) ? d.link : BASE + 'guide/';
  e.waitUntil(self.registration.showNotification(d.title || 'Kombrio', { body: d.body || '', icon: BASE + 'icon-192.png', badge: BASE + 'icon-192.png', data: { link } }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const link = (e.notification.data && e.notification.data.link) || BASE + 'guide/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) if (c.url.startsWith(BASE + 'guide/') && 'focus' in c) return c.focus().then(w => (w && w.navigate ? w.navigate(link) : w)).catch(() => self.clients.openWindow(link));
    return self.clients.openWindow(link);
  }));
});
