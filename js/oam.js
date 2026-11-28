// OpenAerialMap (v2.8): open drone, aerial and satellite imagery from the
// Humanitarian OpenStreetMap Team (https://imagery.hotosm.org).
//  • search the OAM STAC API (api.imagery.hotosm.org/stac, collection "openaerialmap")
//    by map view / AOI / worldwide, date, platform (drone / aircraft / satellite)
//    and pixel size; footprints and thumbnails;
//  • add any image as web tiles (TiTiler, served by OAM) — works with compare,
//    clip, timeline and object detection like other imagery layers;
//  • load the original pixels (Cloud-Optimized GeoTIFF) at native resolution as a
//    red / green / blue raster for RGB vegetation indices (VARI, GLI, ExG…),
//    classification and export.
import { map, state, viewBBox, fitBBox } from './map.js';
import { h, toast, runTask, fmt, setKids } from './util.js';
import { btn, field, select } from './ui.js';
import { addTileLayer } from './layers.js';
import { readCOGWindow } from './stac.js';
import { addHistory } from './project.js';

export const OAM = {
  stac: 'https://api.imagery.hotosm.org/stac',
  raster: 'https://api.imagery.hotosm.org/raster',
  collection: 'openaerialmap',
  site: 'https://imagery.hotosm.org',
};
const PLATFORMS = [['all', 'All'], ['uav', 'Drone'], ['aircraft', 'Aircraft'], ['satellite', 'Satellite']];
const GSDS = [['', 'Any pixel size'], ['0.05', '≤ 5 cm'], ['0.1', '≤ 10 cm'], ['0.3', '≤ 30 cm'], ['1', '≤ 1 m'], ['5', '≤ 5 m']];
const O = { area: 'view', platform: 'all', gsd: '', from: '', to: '', sort: 'newest', items: [], next: null, sel: null, busy: false, error: '', searched: false, total: null };
let rootEl = null, redrawFn = null;

// ------------------------------------------------------------------ API
const DATE = (it) => it.properties.datetime || it.properties.end_datetime || it.properties.start_datetime || '';
export function oamInfo(it) {
  const p = it.properties || {};
  const gsd = +p.gsd || null;
  const plat = p['oam:platform_type'] || (/(uav|drone|mavic|phantom|dji)/i.test(String(p.instruments || '')) ? 'uav' : '');
  return {
    title: p.title || it.id, date: DATE(it).slice(0, 10), gsd,
    gsdLabel: gsd ? (gsd < 1 ? `${fmt(gsd * 100, gsd < 0.1 ? 1 : 0)} cm` : `${fmt(gsd, 1)} m`) : '—',
    platform: plat, platformLabel: { uav: 'Drone', aircraft: 'Aircraft', satellite: 'Satellite' }[plat] || (plat || 'Imagery'),
    sensor: [].concat(p.instruments || []).join(', '), provider: p['oam:producer_name'] || p.providers?.[0]?.name || '',
    license: p.license || '', uploaded: (p.created || '').slice(0, 10),
  };
}
function visualAsset(it) {
  const as = it.assets || {};
  const k = ['visual', 'image', 'data'].find((x) => as[x]) || Object.keys(as).find((x) => /tiff/i.test(as[x].type || '') || /\.tiff?$/i.test(as[x].href || ''));
  return k ? { key: k, ...as[k] } : null;
}
const thumbOf = (it) => it.assets?.thumbnail?.href || null;
/** XYZ template served by the OAM TiTiler (256 px tiles so detection / clipping work like other tile layers). */
export function oamTileURL(it) {
  const a = visualAsset(it);
  return `${OAM.raster}/collections/${OAM.collection}/items/${encodeURIComponent(it.id)}/tiles/WebMercatorQuad/{z}/{x}/{y}?assets=${a?.key || 'visual'}&tilesize=256`;
}
async function tileJSON(it) {
  const a = visualAsset(it);
  try {
    const r = await fetch(`${OAM.raster}/collections/${OAM.collection}/items/${encodeURIComponent(it.id)}/WebMercatorQuad/tilejson.json?assets=${a?.key || 'visual'}&tilesize=256`);
    if (r.ok) return await r.json();
  } catch { /* fall back to the template */ }
  return null;
}
function searchURL() {
  const q = new URLSearchParams({ collections: OAM.collection, limit: '60' });
  const bb = O.area === 'world' ? null : O.area === 'aoi' && state.aoi ? turf.bbox(state.aoi) : viewBBox();
  if (bb) q.set('bbox', bb.map((v, i) => Math.max(i % 2 ? -90 : -180, Math.min(i % 2 ? 90 : 180, v)).toFixed(5)).join(','));
  if (O.from || O.to) q.set('datetime', `${O.from ? `${O.from}T00:00:00Z` : '..'}/${O.to ? `${O.to}T23:59:59Z` : '..'}`);
  q.set('sortby', '-properties.datetime');
  return `${OAM.stac}/search?${q}`;
}
async function getJSON(url) {
  const r = await fetch(url, { headers: { Accept: 'application/geo+json, application/json' } });
  if (!r.ok) { const e = new Error(`OpenAerialMap API: HTTP ${r.status}`); e.status = r.status; throw e; }
  return r.json();
}
/** Run a search (or load the next page). */
export async function searchOAM({ more = false } = {}) {
  O.busy = true; O.error = ''; redraw();
  try {
    let url = more && O.next ? O.next : searchURL();
    let j;
    try { j = await getJSON(url); } catch (e) { if (e.status === 400 && !more) { url = url.replace(/&sortby=[^&]*/, ''); j = await getJSON(url); } else throw e; }
    const feats = (j.features || []).filter((f) => f && f.id);
    O.items = more ? [...O.items, ...feats.filter((f) => !O.items.some((x) => x.id === f.id))] : feats;
    const nx = (j.links || []).find((l) => l.rel === 'next' && (!l.method || l.method === 'GET'));
    O.next = nx?.href || null;
    O.total = j.numberMatched ?? j.context?.matched ?? null;
    O.searched = true;
    if (!more) O.sel = null;
  } catch (e) {
    O.error = /Failed to fetch|NetworkError|Load failed/i.test(e.message) ? 'Could not reach the OpenAerialMap API (offline, blocked network or the service is down). Try again later.' : e.message;
  } finally { O.busy = false; drawFootprints(); redraw(); }
  return O.items;
}
const filtered = () => {
  let l = O.items.filter((it) => {
    const i = oamInfo(it);
    if (O.platform !== 'all' && i.platform !== O.platform) return false;
    if (O.gsd && !(i.gsd && i.gsd <= +O.gsd + 1e-9)) return false;
    return true;
  });
  if (O.sort === 'sharpest') l = [...l].sort((a, b) => (oamInfo(a).gsd || 99) - (oamInfo(b).gsd || 99));
  else if (O.sort === 'oldest') l = [...l].sort((a, b) => DATE(a).localeCompare(DATE(b)));
  return l;
};

// ------------------------------------------------------------------ footprints
const FP = 'ov-oam-fp';
function drawFootprints() {
  if (!map.getStyle()) return;
  const fc = { type: 'FeatureCollection', features: filtered().filter((it) => it.geometry || it.bbox).map((it) => ({ type: 'Feature', properties: { id: it.id, sel: O.sel === it.id ? 1 : 0 }, geometry: it.geometry || turf.bboxPolygon(it.bbox).geometry })) };
  if (!map.getSource(FP)) {
    map.addSource(FP, { type: 'geojson', data: fc });
    map.addLayer({ id: `${FP}-fill`, type: 'fill', source: FP, paint: { 'fill-color': ['case', ['==', ['get', 'sel'], 1], '#ffb454', '#5cb8ff'], 'fill-opacity': ['case', ['==', ['get', 'sel'], 1], 0.28, 0.14] } });
    map.addLayer({ id: `${FP}-line`, type: 'line', source: FP, paint: { 'line-color': ['case', ['==', ['get', 'sel'], 1], '#ff8c1a', '#1f7ae0'], 'line-width': ['case', ['==', ['get', 'sel'], 1], 2.6, 1.4] } });
    map.on('click', `${FP}-fill`, (e) => { const id = e.features?.[0]?.properties?.id; if (id) { O.sel = id; drawFootprints(); redraw(); rootEl?.querySelector(`[data-oam="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } });
    map.on('mouseenter', `${FP}-fill`, () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', `${FP}-fill`, () => { map.getCanvas().style.cursor = ''; });
  } else map.getSource(FP).setData(fc);
}
export function clearOAMFootprints() { map.getSource(FP)?.setData({ type: 'FeatureCollection', features: [] }); }

// ------------------------------------------------------------------ actions
export async function addOAMLayer(it) {
  return runTask('Add OpenAerialMap image', async () => {
    const i = oamInfo(it);
    const tj = await tileJSON(it);
    const bounds = tj?.bounds || it.bbox || null;
    const maxz = Math.min(24, tj?.maxzoom ?? (i.gsd ? Math.round(Math.log2(156543.03 / i.gsd)) : 22));
    const minz = Math.max(0, (tj?.minzoom ?? maxz - 4) - 6);
    const name = `OAM · ${i.title}${i.date ? ` · ${i.date}` : ''}`;
    const ex = state.layers.find((l) => l.kind === 'tiles' && l.meta?.oamId === it.id);
    if (ex) { toast('This image is already on the map.', 'info'); fitBBox(bounds, { padding: 40 }); return ex; }
    const layer = addTileLayer({
      name, tiles: tj?.tiles?.length ? tj.tiles : [oamTileURL(it)], tileSize: 256, maxzoom: maxz, minzoom: minz, bounds,
      attribution: `© ${i.provider || 'OpenAerialMap contributors'} · ${i.license || 'CC BY 4.0'} · OpenAerialMap / HOT`,
      meta: { kind: 'Aerial / drone imagery (OpenAerialMap)', provider: i.provider, acquisition: i.date, pixelSize: i.gsdLabel, platform: i.platformLabel, sensor: i.sensor, license: i.license, oamId: it.id, cog: visualAsset(it)?.href || '' },
    });
    if (bounds) fitBBox(bounds, { padding: 40, maxZoom: Math.min(maxz, 20) });
    addHistory('Add OpenAerialMap image', it.id, { pixel: i.gsdLabel, date: i.date }, layer.name);
    toast(`Added “${i.title}” (${i.gsdLabel} pixels). Zoom in to see full detail.`, 'ok');
    return layer;
  });
}
/** Read the original pixels (COG) over the AOI / view at native resolution → red, green, blue raster. */
export async function loadOAMPixels(it) {
  const a = visualAsset(it);
  if (!a?.href) return toast('This image has no GeoTIFF asset.', 'warn');
  return runTask('Load OpenAerialMap pixels', async () => {
    const i = oamInfo(it);
    const ib = it.bbox;
    let ext = state.aoi ? turf.bbox(state.aoi) : viewBBox();
    if (ib) {
      ext = [Math.max(ext[0], ib[0]), Math.max(ext[1], ib[1]), Math.min(ext[2], ib[2]), Math.min(ext[3], ib[3])];
      if (ext[2] <= ext[0] || ext[3] <= ext[1]) ext = ib; // view does not overlap: use the whole image
    }
    const layer = await readCOGWindow(a.href, `OAM pixels · ${i.title}`, {
      extent: ext, roles: { b1: 'red', b2: 'green', b3: 'blue' }, alphaMask: true,
      meta: { kind: 'Aerial / drone image (pixel values, RGB)', provider: i.provider, acquisition: i.date, sensor: i.sensor, license: i.license, oamId: it.id, bitsPerSample: 8 },
    }).catch((e) => {
      if (/Unable to open raster|Failed to fetch|NetworkError|Request failed/i.test(e.message)) throw new Error(`The image file could not be read directly from this browser (${e.message.replace(/^Unable to open raster [^:]+: /, '')}). Use “+ Add to map” (tiles) instead, or download the GeoTIFF (⋯ menu) and drop it on the map — local GeoTIFFs keep full resolution too.`);
      throw e;
    });
    toast(`${layer.grid.width} × ${layer.grid.height} px loaded — ${layer.meta.pixelSize}.`, 'ok', { timeout: 9000, action: { label: 'Vegetation index (GLI)…', run: () => import('./rs.js').then((m) => m.openIndexLab({ index: 'GLI', src: `lyr:${layer.id}` })) } });
    return layer;
  });
}

// ------------------------------------------------------------------ UI (EO Explorer tab and stand-alone panel)
function redraw() { if (rootEl?.isConnected) redrawFn?.(); }
const stepHead = (n, title, extra) => h('div', { class: 'eo-step-head' }, h('span', { class: 'eo-step-n' }, String(n)), h('h3', null, title), extra || null);
const seg = (opts, cur, on, label) => h('div', { class: 'seg', role: 'radiogroup', 'aria-label': label }, opts.map(([v, l]) => h('button', { type: 'button', class: cur === v ? 'active' : '', role: 'radio', 'aria-checked': String(cur === v), onclick: () => on(v) }, l)));

function card(it) {
  const i = oamInfo(it);
  const th = thumbOf(it);
  const on = O.sel === it.id;
  return h('article', { class: `oam-card ${on ? 'on' : ''}`, 'data-oam': it.id, tabindex: '0',
    onmouseenter: () => { if (O.sel !== it.id) { O.sel = it.id; drawFootprints(); rootEl?.querySelectorAll('.oam-card.on').forEach((c) => c.classList.remove('on')); rootEl?.querySelector(`[data-oam="${CSS.escape(it.id)}"]`)?.classList.add('on'); } },
    onkeydown: (e) => { if (e.key === 'Enter') addOAMLayer(it); } },
  h('div', { class: 'oam-thumb' }, th ? h('img', { src: th, alt: `Preview of ${i.title}`, loading: 'lazy', onerror: (e) => e.target.replaceWith(h('span', null, 'No preview')) }) : h('span', null, 'No preview'),
    h('span', { class: `oam-plat p-${i.platform || 'x'}` }, i.platformLabel), h('span', { class: 'oam-gsd' }, i.gsdLabel)),
  h('div', { class: 'oam-body' },
    h('b', { class: 'oam-title', title: i.title }, i.title),
    h('small', { class: 'muted' }, [i.date, i.provider].filter(Boolean).join(' · ')),
    h('small', { class: 'muted ellipsis' }, [i.sensor, i.license].filter(Boolean).join(' · ')),
    h('div', { class: 'oam-actions' },
      btn('+ Add to map', () => addOAMLayer(it), 'btn tiny primary'),
      btn('Zoom', () => { const b = it.bbox || turf.bbox(it); fitBBox(b, { padding: 40, maxZoom: 19 }); }, 'btn tiny'),
      btn('Pixels / indices', () => loadOAMPixels(it), 'btn tiny', { title: 'Read the original pixels (GeoTIFF) at full resolution for analysis' }),
      h('details', { class: 'oam-more' }, h('summary', { class: 'btn tiny', 'aria-label': 'More actions' }, '⋯'),
        h('div', { class: 'oam-menu' },
          h('button', { type: 'button', onclick: async () => { await navigator.clipboard.writeText(oamTileURL(it)).catch(() => {}); toast('XYZ tile URL copied (QGIS / JOSM / iD).', 'ok'); } }, 'Copy XYZ tile URL'),
          visualAsset(it)?.href ? h('a', { href: visualAsset(it).href, target: '_blank', rel: 'noopener', download: '' }, 'Download GeoTIFF (COG)') : null,
          h('a', { href: `${OAM.stac}/collections/${OAM.collection}/items/${encodeURIComponent(it.id)}`, target: '_blank', rel: 'noopener' }, 'STAC metadata (JSON)'),
          h('a', { href: OAM.site, target: '_blank', rel: 'noopener' }, 'Open OpenAerialMap ↗'))))));
}

export function oamView(rerender) {
  rootEl = h('div', { class: 'oam' });
  redrawFn = () => { if (rootEl) setKids(rootEl, ...content()); };
  void rerender;
  const content = () => {
    const list = filtered();
    return [
      h('div', { class: 'oam-intro' },
        h('div', { class: 'oam-logo', 'aria-hidden': 'true' }, 'OAM'),
        h('p', { class: 'small' }, h('b', null, 'OpenAerialMap'), ' — open drone, aerial and satellite imagery shared by the Humanitarian OpenStreetMap Team community (mostly CC BY 4.0), often 2–20 cm per pixel. ', h('a', { href: OAM.site, target: '_blank', rel: 'noopener' }, 'imagery.hotosm.org ↗'))),
      h('div', { class: 'eo-step' }, stepHead(1, 'Area'),
        seg([['view', 'Map view'], ['aoi', 'AOI'], ['world', 'Worldwide']], O.area, (v) => { if (v === 'aoi' && !state.aoi) return toast('Draw an area of interest first (toolbar → AOI).', 'warn'); O.area = v; redraw(); }, 'Search area'),
        h('p', { class: 'hint' }, O.area === 'world' ? 'Latest uploads anywhere in the world.' : O.area === 'aoi' ? 'Images that intersect your area of interest.' : 'Images that intersect the current map view — zoom to a city or district first.')),
      h('div', { class: 'eo-step' }, stepHead(2, 'Filters'),
        seg(PLATFORMS, O.platform, (v) => { O.platform = v; drawFootprints(); redraw(); }, 'Platform'),
        h('div', { class: 'row' },
          field('From', h('input', { type: 'date', value: O.from, onchange: (e) => { O.from = e.target.value; } })),
          field('To', h('input', { type: 'date', value: O.to, onchange: (e) => { O.to = e.target.value; } }))),
        h('div', { class: 'row' },
          field('Pixel size', select(GSDS.map(([v, l]) => ({ value: v, label: l })), O.gsd, (v) => { O.gsd = v; drawFootprints(); redraw(); })),
          field('Sort', select([{ value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' }, { value: 'sharpest', label: 'Sharpest first' }], O.sort, (v) => { O.sort = v; redraw(); })))),
      h('div', { class: 'eo-step' }, stepHead(3, 'Search', O.searched ? h('span', { class: 'small muted' }, `${list.length} shown${O.total != null ? ` · ${O.total} found` : ''}`) : null),
        btn(O.busy ? 'Searching…' : 'Search OpenAerialMap', () => searchOAM(), 'btn primary wide', { disabled: O.busy }),
        O.error ? h('p', { class: 'callout small' }, O.error) : null),
      O.searched && !list.length && !O.busy && !O.error ? h('div', { class: 'empty pad' }, h('p', null, 'No images here with these filters.'), h('p', { class: 'small' }, 'Try “Worldwide”, a wider area, “All” platforms or no date limit.')) : null,
      list.length ? h('div', { class: 'oam-list' }, list.map(card)) : null,
      O.next && !O.busy ? btn('Load more', () => searchOAM({ more: true }), 'btn small wide') : null,
      h('p', { class: 'hint' }, 'Tip: “Add to map” streams the image as tiles (compare, clip, detect, layouts). “Pixels / indices” reads the original GeoTIFF at full resolution for the map view or AOI, so you can compute VARI, GLI, ExG or NGRDI in the Spectral Index Lab.'),
    ];
  };
  redrawFn();
  if (O.items.length) drawFootprints();
  return rootEl;
}
export const oamState = () => O;
