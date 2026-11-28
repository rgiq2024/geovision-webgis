// Earth Observation Data Explorer: configurable STAC client + search UI.
import { STAC_CATALOGS, COMPOSITES, ROLE_LABEL } from './config.js';
import { map, state, viewBBox, fitBBox, overlaySource, raiseOverlays } from './map.js';
import { h, bus, toast, runTask, fmt, escapeHtml, download, setKids } from './util.js';
import { openPanel, openModal, field, select, btn, row, section, text, num, table } from './ui.js';
import { readScene, resolveAsset, sampledPercentiles, openCOG, imageEPSG, ensureProj, ensureNamedCRS, transformBBox, fitSize, resolutionNote } from './raster.js';
import { addRasterLayer, refreshRaster } from './layers.js';
import { addHistory } from './project.js';

// ------------------------------------------------------------------ catalogs
const LS_KEY = 'gv-stac-catalogs';
export function catalogs() {
  let custom = [];
  try { custom = JSON.parse(localStorage.getItem(LS_KEY) || '[]'); } catch { custom = []; }
  return [...STAC_CATALOGS, ...custom.map((c) => ({ ...c, custom: true }))].filter((c) => c.enabled !== false);
}
function saveCustom(list) {
  try { localStorage.setItem(LS_KEY, JSON.stringify(list)); } catch { toast('Could not save catalogs in this browser.', 'warn'); }
}
export function catalogManager() {
  const draw = () => {
    let custom = [];
    try { custom = JSON.parse(localStorage.getItem(LS_KEY) || '[]'); } catch { custom = []; }
    const nm = text('', { placeholder: 'Catalog name' });
    const url = text('', { placeholder: 'https://…/stac/v1' });
    const desc = text('', { placeholder: 'Description (optional)' });
    setKids(body, 
      table(['Catalog', 'URL', ''], catalogs().map((c) => [c.name, h('span', { class: 'mono small' }, c.url),
        c.custom ? btn('Remove', () => { saveCustom(custom.filter((x) => x.url !== c.url)); draw(); }, 'btn small') : h('small', { class: 'muted' }, 'built-in')])),
      section('Add a STAC API', field('Name', nm), field('STAC API URL', url), field('Description', desc),
        btn('Test & add catalog', () => runTask('Check STAC API', async () => {
          const u = url.value.trim().replace(/\/$/, '');
          const r = await fetch(u);
          if (!r.ok) throw new Error(`STAC service unavailable (HTTP ${r.status}).`);
          const j = await r.json();
          if (!j.links) throw new Error('This URL does not look like a STAC API landing page.');
          custom.push({ id: `custom-${Date.now()}`, name: nm.value.trim() || j.title || u, url: u, description: desc.value.trim(), enabled: true });
          saveCustom(custom);
          toast('Catalog added.', 'ok');
          draw();
        }), 'btn primary')),
      h('p', { class: 'hint' }, 'Custom catalogs are stored in this browser only. Credentials are never stored; use public or token-free STAC APIs.'),
    );
  };
  const body = h('div');
  draw();
  openModal('STAC catalog manager', body, { wide: true });
}

// ------------------------------------------------------------------ signing
const pcTokens = {};
export async function signer(catalog, collection) {
  if (catalog?.signing !== 'planetary-computer') return async (u) => u;
  const t = pcTokens[collection];
  if (!t || t.exp < Date.now() + 60000) {
    const r = await fetch(`https://planetarycomputer.microsoft.com/api/sas/v1/token/${collection}`);
    if (!r.ok) throw new Error(`Could not obtain a Planetary Computer access token (HTTP ${r.status}).`);
    const j = await r.json();
    pcTokens[collection] = { token: j.token, exp: Date.parse(j['msft:expiry']) || Date.now() + 30 * 60000 };
  }
  return async (u) => (u.includes('?') ? `${u}&${pcTokens[collection].token}` : `${u}?${pcTokens[collection].token}`);
}

export async function readSceneFor(entry, roles, extentLL, opts = {}) {
  const sign = await signer(entry.catalog, entry.item.collection);
  return readScene(entry.item, roles, extentLL, { ...opts, sign });
}

// ------------------------------------------------------------------ search
export const search = {
  catalogId: STAC_CATALOGS[0].id, collection: 'sentinel-2-l2a', area: 'view',
  start: new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10), end: new Date().toISOString().slice(0, 10),
  cloud: 20, limit: 30, collections: {}, next: null,
};

export async function fetchCollections(cat) {
  if (search.collections[cat.id]) return search.collections[cat.id];
  const r = await fetch(`${cat.url}/collections`);
  if (!r.ok) throw new Error(`STAC service unavailable (HTTP ${r.status}).`);
  const j = await r.json();
  const list = (j.collections || []).map((c) => ({ id: c.id, title: c.title || c.id, cloud: !!c.summaries?.['eo:cloud_cover'] || /sentinel-2|landsat|hls|aster/i.test(c.id) }));
  list.sort((a, b) => a.title.localeCompare(b.title));
  search.collections[cat.id] = list;
  return list;
}

export function aoiBBox() {
  if (search.area === 'aoi') {
    if (!state.aoi) throw new Error('No area of interest set. Draw one or choose "Current map extent".');
    return turf.bbox(state.aoi);
  }
  return viewBBox();
}

export async function stacSearch(cat, body) {
  const post = (b) => fetch(`${cat.url}/search`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/geo+json' }, body: JSON.stringify(b) });
  let r = await post(body);
  let clientCloud = false;
  if (!r.ok && (body.query || body.sortby)) {
    // Some APIs don't support the query/sort extensions: retry and filter client-side.
    const { query, sortby, ...rest } = body;
    r = await post(rest);
    clientCloud = !!query;
  }
  if (!r.ok) throw new Error(`STAC service unavailable or rejected the search (HTTP ${r.status}).`);
  const j = await r.json();
  let feats = j.features || [];
  if (clientCloud) feats = feats.filter((f) => (f.properties['eo:cloud_cover'] ?? 0) <= search.cloud);
  const next = (j.links || []).find((l) => l.rel === 'next');
  return { feats, next, matched: j.numberMatched ?? j.context?.matched };
}

// ------------------------------------------------------------------ footprints
export function drawFootprints(hlId) {
  overlaySource('ov-footprints');
  if (!map.getLayer('ov-footprints-line')) {
    map.addLayer({ id: 'ov-footprints-fill', type: 'fill', source: 'ov-footprints', paint: { 'fill-color': '#7a3fb8', 'fill-opacity': ['case', ['get', 'hl'], 0.12, 0.02] } });
    map.addLayer({ id: 'ov-footprints-line', type: 'line', source: 'ov-footprints', paint: { 'line-color': ['case', ['get', 'hl'], '#ffd400', '#7a3fb8'], 'line-width': ['case', ['get', 'hl'], 3, 1.2] } });
    map.on('click', 'ov-footprints-fill', (e) => { const id = e.features?.[0]?.properties?.id; if (id) bus.emit('footprint-click', id); });
    map.on('mouseenter', 'ov-footprints-fill', () => { if (!map.getCanvas().style.cursor) map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', 'ov-footprints-fill', () => { if (map.getCanvas().style.cursor === 'pointer') map.getCanvas().style.cursor = ''; });
    raiseOverlays();
  }
  map.getSource('ov-footprints').setData({ type: 'FeatureCollection', features: state.stac.results.filter((e) => e.item.geometry).map((e) => ({ type: 'Feature', properties: { id: e.item.id, hl: e.item.id === hlId }, geometry: e.item.geometry })) });
}
export function clearFootprints() { map.getSource('ov-footprints')?.setData({ type: 'FeatureCollection', features: [] }); }

// ------------------------------------------------------------------ cards
export const isHttp = (u) => /^https?:\/\//.test(u || '');
export function thumbnail(item) {
  const a = item.assets || {};
  const t = a.thumbnail || a.rendered_preview || Object.values(a).find((x) => x.roles?.includes('thumbnail'));
  return isHttp(t?.href) ? t.href : null;
}
export function sceneInfo(item) {
  const p = item.properties;
  return {
    platform: p.platform || p.constellation || item.collection,
    sensor: (p.instruments || []).join(', ') || '—',
    date: (p.datetime || p.start_datetime || '').replace('T', ' ').slice(0, 16),
    cloud: p['eo:cloud_cover'],
    gsd: p.gsd || item.assets?.red?.gsd || item.assets?.B04?.gsd,
    epsg: p['proj:epsg'] || p['proj:code'],
  };
}
export function sceneMetadata({ item, catalog }) {
  const p = item.properties;
  const rows = Object.entries(p).map(([k, v]) => [k, h('span', { class: 'mono small' }, typeof v === 'object' ? JSON.stringify(v) : String(v))]);
  openModal(`Metadata · ${item.id}`, h('div', null,
    h('dl', { class: 'kv' },
      h('dt', null, 'Catalog'), h('dd', null, catalog.name),
      h('dt', null, 'Collection'), h('dd', null, item.collection),
      h('dt', null, 'STAC item ID'), h('dd', { class: 'mono' }, item.id),
      h('dt', null, 'Bounding box'), h('dd', { class: 'mono' }, (item.bbox || []).map((v) => v.toFixed(4)).join(', ')),
      h('dt', null, 'Assets'), h('dd', null, Object.keys(item.assets || {}).join(', '))),
    table(['Property', 'Value'], rows),
    btn('Download item JSON', () => download(`${item.id}.json`, JSON.stringify(item, null, 2), 'application/json'), 'btn')), { wide: true });
}

export async function sceneDownloads({ item, catalog }) {
  const sign = await signer(catalog, item.collection).catch(() => async (u) => u);
  const rows = await Promise.all(Object.entries(item.assets || {}).map(async ([k, a]) => {
    const href = isHttp(a.href) ? await sign(a.href) : null;
    return [k, a.title || '', (a.type || '').replace('image/tiff; application=geotiff; profile=cloud-optimized', 'COG'),
      href ? h('a', { href, target: '_blank', rel: 'noopener' }, 'Open') : h('small', { class: 'muted' }, a.href?.split(':')[0] || 'n/a')];
  }));
  openModal(`Download assets · ${item.id}`, h('div', null,
    h('p', { class: 'hint' }, 'Links open the original files from the provider. Planetary Computer links include a temporary access token.'),
    table(['Asset', 'Title', 'Type', ''], rows)), { wide: true });
}

// ------------------------------------------------------------------ add scene
export function sceneLabel(item) {
  const s = sceneInfo(item);
  return `${s.platform} ${s.date.slice(0, 10)}`;
}
export function extentForAnalysis() {
  return state.aoi ? turf.bbox(state.aoi) : viewBBox();
}

export async function addSceneToMap(entry, compositeId = 'true') {
  return runTask('Load scene', async () => {
    const comp = COMPOSITES.find((c) => c.id === compositeId);
    if (map.getZoom() < 7) toast('Zoomed out: the image is read from overviews at reduced resolution. Zoom in for full detail.', 'info');
    const r = await readSceneFor(entry, comp.bands, extentForAnalysis(), { cloudMask: false });
    const st = comp.bands.map((b) => sampledPercentiles(r.bands[b]));
    const layer = addRasterLayer({
      name: `${sceneLabel(entry.item)} · ${comp.name}`, grid: r.grid, bands: r.bands,
      render: { mode: 'rgb', r: comp.bands[0], g: comp.bands[1], b: comp.bands[2], min: st.map((s) => s[0]), max: st.map((s) => s[1]), gamma: 1 },
      meta: {
        kind: 'Satellite image (visualization + reflectance)', provider: entry.catalog.name, collection: entry.item.collection,
        stacItemId: entry.item.id, acquisition: entry.item.properties.datetime, cloudCover: entry.item.properties['eo:cloud_cover'],
        platform: entry.item.properties.platform, units: 'Surface reflectance (0–1)', composite: comp.name,
        pixelSize: resolutionNote(r.grid),
      },
      source: { type: 'stac', entry },
    });
    addHistory('Add satellite image', entry.item.id, { composite: comp.name }, layer.name);
    if ((r.grid.bbox[2] - r.grid.bbox[0]) / r.grid.width > r.grid.nativeRes * 1.02) toast(`Large area: ${resolutionNote(r.grid)}`, 'info', { timeout: 7000 });
    return layer;
  });
}

/** Switch band composite of an existing STAC raster layer (reads missing bands on the same grid). */
export async function setComposite(layer, bandsRGB) {
  return runTask('Change band combination', async () => {
    const need = bandsRGB.filter((b) => !layer.bands[b]);
    if (need.length) {
      const r = await readSceneFor(layer.source.entry, need, null, { grid: layer.grid, cloudMask: false });
      Object.assign(layer.bands, r.bands);
      layer.meta.bands = Object.keys(layer.bands);
    }
    const st = bandsRGB.map((b) => sampledPercentiles(layer.bands[b]));
    layer.render = { mode: 'rgb', r: bandsRGB[0], g: bandsRGB[1], b: bandsRGB[2], min: st.map((s) => s[0]), max: st.map((s) => s[1]), gamma: layer.render.gamma || 1 };
    refreshRaster(layer);
  });
}

/** Read a COG from URL over the current view. */
export async function readCOGWindow(url, name, { crsName = null, extent = null, meta = {}, scale = 1, offset = 0, ramp = 'viridis', maxSize = Infinity, roles = null, alphaMask = false } = {}) {
  const tiff = await openCOG(url);
  const img = await tiff.getImage();
  const epsg = imageEPSG(img);
  let crs;
  if (epsg) crs = await ensureProj(epsg);
  else if (crsName) crs = ensureNamedCRS(crsName);
  else throw new Error('Unsupported CRS: the COG has no EPSG code (user-defined projection).');
  const ib = img.getBoundingBox();
  const e = transformBBox(extent || viewBBox(), 'EPSG:4326', crs);
  const b = [Math.max(e[0], ib[0]), Math.max(e[1], ib[1]), Math.min(e[2], ib[2]), Math.min(e[3], ib[3])];
  if (b[2] <= b[0] || b[3] <= b[1]) {
    const ll = transformBBox(ib, crs, 'EPSG:4326');
    fitBBox(ll);
    throw new Error('The COG does not cover the current view. The map was zoomed to its extent; run the command again.');
  }
  const res = Math.abs(img.getResolution()[0]);
  const { w, h: hh } = fitSize(Math.round((b[2] - b[0]) / res), Math.round((b[3] - b[1]) / res), maxSize);
  const r = await tiff.readRasters({ bbox: b, width: w, height: hh, resampleMethod: 'nearest', interleave: false });
  const nd = img.getGDALNoData();
  const bands = {};
  r.forEach((arr, k) => { const o = new Float32Array(arr.length); for (let i = 0; i < arr.length; i++) o[i] = (nd != null && arr[i] === nd) || arr[i] !== arr[i] ? NaN : arr[i] * scale + offset; bands[`b${k + 1}`] = o; });
  if (alphaMask && r.length === 4) { const a = r[3]; for (const k of ['b1', 'b2', 'b3']) { const o = bands[k]; for (let i = 0; i < o.length; i++) if (a[i] === 0) o[i] = NaN; } delete bands.b4; }
  if (roles) for (const [k, role] of Object.entries(roles)) if (bands[k]) { bands[role] = bands[k]; delete bands[k]; } // e.g. b1→red
  const keys = Object.keys(bands);
  const grid = { crs, epsg, bbox: b, width: w, height: hh, nativeRes: res };
  let render;
  if (keys.length >= 3) { const st = keys.slice(0, 3).map((k) => sampledPercentiles(bands[k])); render = { mode: 'rgb', r: keys[0], g: keys[1], b: keys[2], min: st.map((q) => q[0]), max: st.map((q) => q[1]) }; }
  else { const [lo, hi] = sampledPercentiles(bands[keys[0]]); render = { mode: 'single', band: keys[0], ramp, min: lo, max: hi }; }
  return addRasterLayer({ name, grid, bands, render, meta: { source: url.split('?')[0], kind: 'COG (window of current view / AOI)', pixelSize: resolutionNote(grid), ...meta } });
}

export { ROLE_LABEL, escapeHtml };
