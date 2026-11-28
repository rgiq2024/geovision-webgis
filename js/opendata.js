// Extra imagery sources for the Earth Observation Explorer (v2.3):
//  • Esri World Imagery Wayback — every archived version at a place, with
//    acquisition metadata, add / compare / timeline / detect.
//  • Open data static STAC catalogs — Maxar Open Data (very high-resolution
//    optical), Umbra, Capella and ICEYE SAR, or any static STAC catalog URL.
import { map, state } from './map.js';
import { h, toast, runTask, setKids, fmt } from './util.js';
import { field, btn, text } from './ui.js';
import { addTileLayer } from './layers.js';
import { readCOGWindow } from './stac.js';
import { versionsAt, metadataAt, WAYBACK_ATTR } from './wayback.js';

export const OPEN_CATALOGS = [
  { id: 'maxar', name: 'Maxar Open Data', sub: 'Disaster events · 30–50 cm optical', url: 'https://maxar-opendata.s3.dualstack.us-west-2.amazonaws.com/events/catalog.json', licence: 'CC BY-NC 4.0', kind: 'optical', color: '#1d5fa8' },
  { id: 'umbra', name: 'Umbra SAR', sub: 'X-band spotlight SAR · to 25 cm', url: 'https://s3.us-west-2.amazonaws.com/umbra-open-data-catalog/stac/catalog.json', licence: 'CC BY 4.0', kind: 'sar', color: '#7a3fb8' },
  { id: 'capella', name: 'Capella SAR', sub: 'X-band SAR · 0.5–1 m', url: 'https://capella-open-data.s3.us-west-2.amazonaws.com/stac/catalog.json', licence: 'CC BY 4.0', kind: 'sar', color: '#c2410c' },
  { id: 'iceye', name: 'ICEYE SAR', sub: 'X-band SAR · events', url: 'https://iceye-open-data-catalog.s3-us-west-2.amazonaws.com/catalog.json', licence: 'CC BY 4.0', kind: 'sar', color: '#0f766e' },
];
const CUSTOM_KEY = 'gv-open-catalogs';
const customCats = () => { try { return JSON.parse(localStorage.getItem(CUSTOM_KEY) || '[]'); } catch { return []; } };
const allCats = () => [...OPEN_CATALOGS, ...customCats()];

const O = { cat: null, stack: [], items: [], itemLinks: [], itemPos: 0, filter: '', inView: false, item: null, wb: { list: null, here: null, sel: new Set(), meta: {} } };
const cache = new Map();
async function getJSON(url) {
  if (cache.has(url)) return cache.get(url);
  const p = fetch(url).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status} for ${url.split('/').slice(-2).join('/')}`); return r.json(); });
  cache.set(url, p);
  p.catch(() => cache.delete(url));
  return p;
}
const abs = (href, base) => new URL(href, base).href;

// ------------------------------------------------------------------ footprints overlay
const FP = 'ov-od-fp';
function drawItemFootprints() {
  const fc = { type: 'FeatureCollection', features: O.items.filter((it) => it.geometry).map((it) => ({ type: 'Feature', properties: { id: it.id, sel: O.item?.id === it.id ? 1 : 0 }, geometry: it.geometry })) };
  if (!map.getSource(FP)) {
    map.addSource(FP, { type: 'geojson', data: fc });
    map.addLayer({ id: `${FP}-fill`, type: 'fill', source: FP, paint: { 'fill-color': ['case', ['==', ['get', 'sel'], 1], '#ffb454', '#45b0c9'], 'fill-opacity': 0.12 } });
    map.addLayer({ id: `${FP}-line`, type: 'line', source: FP, paint: { 'line-color': ['case', ['==', ['get', 'sel'], 1], '#ff8c1a', '#2a8fb0'], 'line-width': ['case', ['==', ['get', 'sel'], 1], 2.5, 1.2] } });
  } else map.getSource(FP).setData(fc);
}
export function clearOpenFootprints() { if (map.getSource(FP)) map.getSource(FP).setData({ type: 'FeatureCollection', features: [] }); }

// ------------------------------------------------------------------ open data view
export function openDataView(rerender) {
  const wrap = h('div', { class: 'odc' });
  const draw = () => {
    if (!O.cat) return setKids(wrap, catalogPicker(draw));
    if (O.item) return setKids(wrap, itemView(draw));
    setKids(wrap, nodeView(draw));
  };
  draw();
  return wrap;
}
function catalogPicker(draw) {
  const url = text('', { placeholder: 'https://…/catalog.json (any static STAC catalog)' });
  return h('div', null,
    h('p', { class: 'hint' }, 'Free very-high-resolution imagery published by satellite companies as static STAC catalogs. Browse events / collections, see footprints on the map and load any image (Cloud-Optimized GeoTIFF) for the current view — then run object detection or compare.'),
    h('div', { class: 'eo-missions' }, allCats().map((c) => h('button', { type: 'button', class: 'eo-mission', style: { '--m': c.color || '#51626c' }, onclick: () => openCatalog(c, draw) },
      h('span', { class: 'eo-dot' }), h('b', null, c.name), h('small', null, c.sub || c.url.split('/')[2])))),
    h('details', { class: 'odc-custom' }, h('summary', null, 'Add another static STAC catalog'),
      field('Catalog URL', url),
      btn('Open', () => { const u = url.value.trim(); if (!/^https:\/\/.+\.json$/.test(u)) return toast('Enter an https URL ending in .json', 'error'); const c = { id: `c${Date.now()}`, name: u.split('/')[2], sub: 'Custom catalog', url: u, kind: 'optical' }; try { localStorage.setItem(CUSTOM_KEY, JSON.stringify([...customCats(), c])); } catch { /* */ } openCatalog(c, draw); }, 'btn small primary')),
    h('p', { class: 'hint' }, 'Licences: Maxar CC BY-NC 4.0 (non-commercial); Umbra, Capella, ICEYE CC BY 4.0. Credit the provider when you publish.'));
}
function openCatalog(c, draw) {
  O.cat = c; O.stack = []; O.item = null;
  pushNode(c.url, c.name, draw);
}
function pushNode(url, title, draw) {
  return runTask(`Open ${title}`, async () => {
    const j = await getJSON(url);
    O.stack.push({ url, title: j.title || title || j.id, json: j });
    O.items = []; O.itemPos = 0; O.filter = '';
    O.itemLinks = (j.links || []).filter((l) => l.rel === 'item').map((l) => abs(l.href, url));
    if (j.type === 'FeatureCollection') O.items = j.features || [];
    if (O.itemLinks.length) await loadMoreItems();
    drawItemFootprints();
    draw();
  });
}
async function loadMoreItems(n = 24) {
  const next = O.itemLinks.slice(O.itemPos, O.itemPos + n);
  O.itemPos += next.length;
  const got = await Promise.all(next.map((u) => getJSON(u).then((it) => ({ ...it, _url: u })).catch(() => null)));
  O.items.push(...got.filter(Boolean));
}
function crumbs(draw) {
  return h('div', { class: 'odc-crumbs' },
    h('button', { type: 'button', class: 'link-btn', onclick: () => { O.cat = null; O.stack = []; O.items = []; O.item = null; clearOpenFootprints(); draw(); } }, 'Catalogs'),
    O.stack.map((n, i) => [h('span', { class: 'muted' }, ' › '), h('button', { type: 'button', class: 'link-btn', disabled: i === O.stack.length - 1 && !O.item, onclick: () => { O.stack = O.stack.slice(0, i); O.item = null; pushNode(n.url, n.title, draw); } }, n.title)]));
}
function nodeView(draw) {
  const node = O.stack.at(-1);
  if (!node) return h('p', { class: 'hint' }, 'Loading…');
  const j = node.json;
  const kids = (j.links || []).filter((l) => l.rel === 'child').map((l) => ({ href: abs(l.href, node.url), title: l.title || decodeURIComponent(l.href.replace(/\/(catalog|collection)\.json$/, '').split('/').filter(Boolean).pop() || l.href) }));
  const flt = h('input', { type: 'search', placeholder: `Filter ${kids.length} entries…`, value: O.filter, oninput: (e) => { O.filter = e.target.value; setKids(list, listRows()); } });
  const listRows = () => kids.filter((k) => !O.filter || k.title.toLowerCase().includes(O.filter.toLowerCase())).slice(0, 300).map((k) => h('li', null, h('button', { type: 'button', class: 'odc-child', onclick: () => pushNode(k.href, k.title, draw) }, h('span', { class: 'ellipsis' }, k.title), h('span', { class: 'muted' }, '›'))));
  const list = h('ul', { class: 'odc-list' }, listRows());
  const vb = map.getBounds();
  const items = O.items.filter((it) => !O.inView || !it.bbox || !(it.bbox[2] < vb.getWest() || it.bbox[0] > vb.getEast() || it.bbox[3] < vb.getSouth() || it.bbox[1] > vb.getNorth()));
  return h('div', null, crumbs(draw),
    h('h3', { class: 'odc-title' }, node.title),
    j.description ? h('p', { class: 'small muted odc-desc' }, String(j.description).slice(0, 280)) : null,
    kids.length ? [kids.length > 8 ? flt : null, list] : null,
    O.items.length ? [
      h('div', { class: 'row wrap odc-items-head' }, h('b', null, `${O.items.length}${O.itemLinks.length > O.itemPos ? ` of ${O.itemLinks.length}` : ''} images`),
        h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: O.inView, onchange: (e) => { O.inView = e.target.checked; draw(); } }), 'only in map view'),
        btn('Zoom to all', () => { const fc = { type: 'FeatureCollection', features: O.items.filter((i) => i.geometry).map((i) => ({ type: 'Feature', properties: {}, geometry: i.geometry })) }; if (fc.features.length) map.fitBounds(turf.bbox(fc), { padding: 50 }); }, 'link-btn')),
      h('div', { class: 'odc-items' }, items.map((it) => itemCard(it, draw))),
      O.itemLinks.length > O.itemPos ? btn('Load more', () => runTask('Load items', async () => { await loadMoreItems(); drawItemFootprints(); draw(); }), 'btn small') : null] : null,
    !kids.length && !O.items.length ? h('p', { class: 'hint' }, 'This node has no children or items.') : null);
}
const thumbOf = (it) => {
  const a = it.assets || {};
  const t = a.thumbnail || a.overview || a.preview || Object.values(a).find((x) => /image\/(png|jpe?g)/.test(x.type || '') && /thumb|preview|overview/i.test((x.roles || []).join(' ') + (x.title || '')));
  return t ? abs(t.href, it._url || location.href) : null;
};
function itemCard(it, draw) {
  const p = it.properties || {};
  const t = thumbOf(it);
  const res = p.gsd ?? p['sar:resolution_range'] ?? p['umbra:resolution'] ?? p.resolution;
  return h('button', { type: 'button', class: 'odc-item', onclick: () => { O.item = it; drawItemFootprints(); if (it.bbox) map.fitBounds([[it.bbox[0], it.bbox[1]], [it.bbox[2], it.bbox[3]]], { padding: 60, maxZoom: 16 }); draw(); } },
    t ? h('img', { src: t, alt: '', loading: 'lazy', onerror: (e) => { e.target.replaceWith(h('span', { class: 'odc-noimg' }, O.cat?.kind === 'sar' ? 'SAR' : 'IMG')); } }) : h('span', { class: 'odc-noimg' }, O.cat?.kind === 'sar' ? 'SAR' : 'IMG'),
    h('span', { class: 'odc-item-txt' },
      h('b', { class: 'ellipsis' }, it.id),
      h('small', null, [String(p.datetime || p.start_datetime || '').slice(0, 10), p.platform || p.constellation, res != null ? `${typeof res === 'number' ? `${fmt(res, 2)} m` : res}` : null, p['sar:instrument_mode'] || p['sar:product_type']].filter(Boolean).join(' · '))));
}
function itemView(draw) {
  const it = O.item, p = it.properties || {};
  const assets = Object.entries(it.assets || {});
  const isCOG = (a) => /tiff/.test(a.type || '') || /\.tif{1,2}(\?|$)/i.test(a.href);
  const keys = ['datetime', 'platform', 'constellation', 'instrument', 'gsd', 'view:off_nadir', 'view:sun_elevation', 'eo:cloud_cover', 'sar:instrument_mode', 'sar:product_type', 'sar:polarizations', 'sar:frequency_band', 'sar:resolution_range', 'sar:observation_direction', 'sat:orbit_state', 'proj:epsg', 'quadkey', 'catalog_id'];
  const t = thumbOf(it);
  return h('div', null, crumbs(draw),
    h('button', { type: 'button', class: 'link-btn', onclick: () => { O.item = null; drawItemFootprints(); draw(); } }, '‹ Back to list'),
    h('h3', { class: 'odc-title' }, it.id),
    t ? h('img', { class: 'odc-big', src: t, alt: 'Preview', onerror: (e) => e.target.remove() }) : null,
    h('table', { class: 'data-table' }, h('tbody', null, keys.filter((k) => p[k] != null).map((k) => h('tr', null, h('th', null, k), h('td', null, Array.isArray(p[k]) ? p[k].join(', ') : String(p[k])))))),
    h('h4', null, 'Assets'),
    h('ul', { class: 'odc-assets' }, assets.map(([k, a]) => h('li', null,
      h('span', null, h('b', null, a.title || k), h('small', { class: 'muted block' }, `${a.type || ''}${(a.roles || []).length ? ` · ${a.roles.join(', ')}` : ''}`)),
      isCOG(a) ? btn('Add to map (view)', () => addCOG(it, k, a), 'btn tiny primary') : h('a', { class: 'link-btn', href: abs(a.href, it._url || location.href), target: '_blank', rel: 'noopener' }, 'Open')))),
    h('p', { class: 'hint' }, 'Images are read for the current map view (or AOI) from the Cloud-Optimized GeoTIFF — zoom into the footprint first for full detail. SAR amplitude is shown in grey with a percentile stretch.'),
    h('p', { class: 'hint' }, `Licence: ${O.cat?.licence || 'see catalog'} · © ${O.cat?.name || 'provider'}.`));
}
function addCOG(it, key, a) {
  return runTask(`Load ${key}`, async () => {
    const p = it.properties || {};
    const layer = await readCOGWindow(abs(a.href, it._url || location.href), `${O.cat?.name || 'Open data'} ${String(p.datetime || '').slice(0, 10)} · ${a.title || key}`, {
      ramp: O.cat?.kind === 'sar' ? 'gray' : 'viridis',
      meta: { provider: O.cat?.name, stacItemId: it.id, acquisition: p.datetime || p.start_datetime, asset: key, licence: O.cat?.licence, platform: p.platform || p.constellation },
    });
    toast(`“${layer.name}” added. Tip: Imagery → Object detection works on it.`, 'ok');
    return layer;
  });
}

// ------------------------------------------------------------------ Esri Wayback view
export function waybackView(hooks = {}) {
  const wrap = h('div', { class: 'wbx' });
  const W = O.wb;
  const draw = () => {
    const list = W.here || [];
    setKids(wrap,
      h('p', { class: 'hint' }, 'Esri keeps every version of its World Imagery basemap since February 2014 (Wayback). Find the versions that actually changed at the map centre, see the capture date and provider, and use them like any image: show, compare, play as a timeline or detect objects.'),
      h('div', { class: 'row wrap' },
        btn(W.here ? 'Search again here' : 'Find imagery versions at map centre', () => runTask('Find Wayback versions', async () => {
          const c = map.getCenter();
          W.here = await versionsAt(c.lng, c.lat, Math.max(12, Math.min(18, Math.round(map.getZoom()))));
          W.at = [c.lng, c.lat]; W.sel = new Set(); W.meta = {};
          draw();
          for (const v of W.here) metadataAt(v, c.lng, c.lat, map.getZoom()).then((m) => { W.meta[v.release] = m; const el = wrap.querySelector(`[data-rel="${v.release}"] .wbx-meta`); if (el) el.textContent = metaText(v, m); });
        }), 'btn primary small'),
        W.here ? h('span', { class: 'small muted' }, `${W.here.length} distinct version(s)`) : null),
      W.here && W.sel.size ? h('div', { class: 'wbx-bar' },
        h('span', { class: 'small' }, `${W.sel.size} selected`),
        btn('Add as layers', () => selected().forEach(addVersion), 'btn tiny'),
        W.sel.size >= 2 ? btn('Timeline', () => hooks.timeline?.(selected().sort((a, b) => a.date.localeCompare(b.date))), 'btn tiny') : null,
        W.sel.size === 2 ? btn('Compare', () => { const [a, b] = selected().sort((x, y) => x.date.localeCompare(y.date)); const la = addVersion(a), lb = addVersion(b); hooks.compare?.([la.id], [lb.id]); }, 'btn tiny') : null,
        W.sel.size === 2 ? btn('Detect changes', () => { const [a, b] = selected().sort((x, y) => x.date.localeCompare(y.date)); hooks.detect?.({ mode: 'compare', srcA: `wb:${a.release}`, srcB: `wb:${b.release}` }); }, 'btn tiny primary') : null) : null,
      h('div', { class: 'wbx-list' }, list.map((v) => h('div', { class: `wbx-card ${W.sel.has(v.release) ? 'on' : ''}`, 'data-rel': v.release },
        h('label', { class: 'wbx-pick' }, h('input', { type: 'checkbox', checked: W.sel.has(v.release), onchange: (e) => { e.target.checked ? W.sel.add(v.release) : W.sel.delete(v.release); draw(); } })),
        h('img', { src: v.tile, alt: '', loading: 'lazy' }),
        h('div', { class: 'wbx-txt' }, h('b', null, `Release ${v.date}`), h('small', { class: 'wbx-meta' }, metaText(v, W.meta[v.release])),
          h('div', { class: 'row wrap' },
            btn('Show', () => addVersion(v), 'link-btn'),
            btn('Detect objects', () => hooks.detect?.({ mode: 'detect', srcA: `wb:${v.release}` }), 'link-btn'),
            btn('Clip to AOI', () => import('./clipimg.js').then((m) => m.openClipImagery({ src: `wb:${v.release}` })), 'link-btn')))))),
      !W.here ? h('p', { class: 'hint' }, 'Tip: zoom to level 15+ over your site first (an airport, a port, a construction site).') : null);
  };
  const selected = () => (W.here || []).filter((v) => W.sel.has(v.release));
  draw();
  return wrap;
}
const metaText = (v, m) => (m === undefined ? 'Reading capture date…' : m?.acquired ? `Captured ${m.acquired}${m.provider ? ` · ${m.provider}` : ''}${m.resolution ? ` · ${fmt(m.resolution, 2)} m` : ''}` : 'Capture date not available');
export function addVersion(v) {
  const name = `Esri Wayback ${v.date}`;
  const ex = state.layers.find((l) => l.kind === 'tiles' && l.tiles?.[0] === v.url);
  if (ex) return ex;
  const m = O.wb.meta[v.release] || {};
  return addTileLayer({ name, tiles: [v.url], maxzoom: 23, attribution: WAYBACK_ATTR, meta: { acquisition: m.acquired || v.date, release: v.date, provider: m.provider || 'Esri', kind: 'Historical imagery (Wayback)' } });
}
