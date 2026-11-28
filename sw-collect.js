// Service worker for GeoVision Collect: keeps the collector app (and recently
// viewed map tiles) available offline. Records themselves live in IndexedDB.
const APP = 'gv-collect-app-v1', TILES = 'gv-collect-tiles-v1';
const CORE = ['collect.html', 'js/collect-app.js', 'js/formcodec.js', 'collect.webmanifest',
  'https://cdn.jsdelivr.net/npm/maplibre-gl@4.7.1/dist/maplibre-gl.js', 'https://cdn.jsdelivr.net/npm/maplibre-gl@4.7.1/dist/maplibre-gl.css'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(APP).then((c) => Promise.all(CORE.map((u) => c.add(u).catch(() => null))))); self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => ![APP, TILES].includes(k)).map((k) => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  const isTile = /\/\d+\/\d+\/\d+(\.png|\.jpg)?$/.test(u.pathname) && /openstreetmap|arcgisonline/.test(u.host);
  if (isTile) {
    e.respondWith(caches.open(TILES).then(async (c) => {
      try { const res = await fetch(r); if (res.ok || res.type === 'opaque') { c.put(r, res.clone()); trim(c); } return res; } catch { return (await c.match(r)) || Response.error(); }
    }));
    return;
  }
  if (u.origin === location.origin || /cdn\.jsdelivr\.net/.test(u.host)) {
    e.respondWith(caches.open(APP).then(async (c) => {
      const hit = await c.match(r, { ignoreSearch: u.origin === location.origin });
      const net = fetch(r).then((res) => { if (res.ok) c.put(r, res.clone()); return res; }).catch(() => null);
      return hit || (await net) || Response.error();
    }));
  }
});
let trimming = false;
async function trim(c) { if (trimming) return; trimming = true; try { const ks = await c.keys(); for (const k of ks.slice(0, Math.max(0, ks.length - 1500))) await c.delete(k); } finally { trimming = false; } }
