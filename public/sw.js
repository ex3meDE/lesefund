// Lesefund Service Worker: App offline nutzbar, Daten und besuchte Kartenteile werden gespeichert.
const VERSION = 'lesefund-2026-12-06b';
const SHELL = ['/', '/site.css', '/app.js', '/theme.js', '/fonts.css', '/vendor/maplibre-gl.js', '/vendor/maplibre-gl.css', '/favicon.svg', '/manifest.webmanifest', '/icons/icon-192.png'];
const TILES = 'lesefund-karte', IMGS = 'lesefund-fotos';
const LIMITS = { [TILES]: 3000, [IMGS]: 300 };

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== TILES && k !== IMGS).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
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
      e.respondWith(fetch(req).then((r) => { caches.open(VERSION).then((c) => c.put('/', r.clone())); return r; }).catch(() => caches.match('/')));
      return;
    }
    if (url.pathname === '/sw.js') return;
    e.respondWith(staleWhileRevalidate(req, VERSION));
    return;
  }
  if (url.hostname === 'tiles.openfreemap.org' || url.hostname === 'sgx.geodatenzentrum.de') { e.respondWith(cacheFirst(req, TILES)); return; }
  if (/(^|\.)wikimedia\.org$|^de\.wikipedia\.org$/.test(url.hostname) && req.destination === 'image') { e.respondWith(cacheFirst(req, IMGS)); return; }
});
