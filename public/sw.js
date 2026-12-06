// Lesefund Service Worker: App offline nutzbar, Daten und besuchte Kartenteile werden gespeichert.
const VERSION = 'lesefund-2026-12-06d';
const SHELL = ['/', '/site.css', '/app.js', '/theme.js', '/fonts.css', '/vendor/maplibre-gl.js', '/vendor/maplibre-gl.css', '/favicon.svg', '/manifest.webmanifest', '/icons/icon-192.png'];
const TILES = 'lesefund-karte', IMGS = 'lesefund-fotos', PUSH = 'lesefund-push';
const LIMITS = { [TILES]: 3000, [IMGS]: 300 };

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== TILES && k !== IMGS && k !== PUSH).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

async function trim(name) {
  const c = await caches.open(name), keys = await c.keys(), max = LIMITS[name];
  for (let i = 0; i < keys.length - max; i++) await c.delete(keys[i]);
}
// Erst aus dem Speicher, im Hintergrund auffrischen
async function staleWhileRevalidate(req, name) {
  const c = await caches.open(name), hit = await c.match(req);
  const fresh = fetch(req).then((r) => { if (r.ok) c.put(req, r.clone()); return r; }).catch(() => hit);
  return hit || fresh;
}
// Kartenteile und Fotos ändern sich kaum: aus dem Speicher, sonst laden und merken
async function cacheFirst(req, name) {
  const c = await caches.open(name), hit = await c.match(req);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok || r.type === 'opaque') { c.put(req, r.clone()); if (Math.random() < 0.05) trim(name); }
  return r;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    if (req.mode === 'navigate') {
      // Startseite (auch /?s=…) unter „/“ merken, andere Seiten (Orte, Impressum …) unter ihrer eigenen Adresse
      const key = url.pathname === '/' ? '/' : url.pathname;
      e.respondWith(fetch(req).then((r) => { if (r.ok) { const copy = r.clone(); caches.open(VERSION).then((c) => c.put(key, copy)); } return r; })
        .catch(async () => (await caches.match(key)) || caches.match('/')));
      return;
    }
    if (url.pathname === '/sw.js' || url.pathname.startsWith('/api/')) return;
    e.respondWith(staleWhileRevalidate(req, VERSION));
    return;
  }
  if (url.hostname === 'tiles.openfreemap.org' || url.hostname === 'sgx.geodatenzentrum.de') { e.respondWith(cacheFirst(req, TILES)); return; }
  if (/(^|\.)wikimedia\.org$|^de\.wikipedia\.org$/.test(url.hostname) && req.destination === 'image') { e.respondWith(cacheFirst(req, IMGS)); return; }
});

/* ---------- „Neu in deiner Nähe“ ----------
   Der Server schickt nur einen leeren Anstupser. Welche Schränke neu sind, rechnen wir hier selbst aus:
   Einstellungen (Standort, Umkreis) legt die App unter /__push im Speicher „lesefund-push“ ab. */
function km(a, b) {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
}
async function pushNote() {
  const c = await caches.open(PUSH);
  const hit = await c.match('/__push'); const cfg = hit ? await hit.json() : null;
  let found = [];
  try {
    const chg = await (await fetch('/data/changes.json', { cache: 'no-store' })).json();
    const shown = new Set(cfg && cfg.shown || []);
    found = chg.slice(0, 10).flatMap((x) => x.added || []).filter((a) => !shown.has(a.k) && (!cfg || km(cfg, a) <= cfg.r + 1));
    if (cfg) { cfg.shown = [...shown, ...found.map((a) => a.k)].slice(-300); await c.put('/__push', new Response(JSON.stringify(cfg))); }
  } catch (e) { /* offline: allgemeine Nachricht */ }
  const fmt = (a) => (a.n || 'Bücherschrank') + (a.pl ? ' – ' + a.pl : '') + (cfg ? ` (${km(cfg, a).toFixed(1).replace('.', ',')} km)` : '');
  const first = found[0];
  const id = first && first.k;
  return self.registration.showNotification(!cfg ? 'Neue Bücherschränke bei Lesefund' : found.length > 1 ? `${found.length} neue Bücherschränke in deiner Nähe` : 'Neuer Bücherschrank in deiner Nähe', {
    body: found.length ? found.slice(0, 3).map(fmt).join('\n') : 'Schau mal in Lesefund vorbei.',
    icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', tag: 'lesefund-neu',
    data: { url: id ? '/?s=' + encodeURIComponent(id) : '/?aktion=neu' }
  });
}
self.addEventListener('push', (e) => e.waitUntil(pushNote()));
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const w = list.find((c) => new URL(c.url).origin === location.origin);
    return w ? w.navigate(url).then((c) => (c || w).focus()).catch(() => self.clients.openWindow(url)) : self.clients.openWindow(url);
  }));
});
