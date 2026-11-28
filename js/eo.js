// Earth Observation Data Explorer — redesigned search workspace:
// mission presets → area → dates → cloud → results grid / timeline →
// scene detail (composites, quick indices, assets, metadata).
import { MISSIONS, COMPOSITES, ROLE_LABEL } from './config.js';
import { map, state, viewBBox, fitBBox } from './map.js';
import { h, bus, toast, runTask, fmt, pickFile, readFileAs, download, setStatus, setKids } from './util.js';
import { openPanel, field, select, btn, prompt } from './ui.js';
import {
  catalogs, catalogManager, signer, search, fetchCollections, aoiBBox, stacSearch, drawFootprints, clearFootprints,
  isHttp, thumbnail, sceneInfo, sceneMetadata, sceneDownloads, addSceneToMap, readCOGWindow, extentForAnalysis,
} from './stac.js';
import { resolveAsset } from './raster.js';
import { getLayer } from './layers.js';
import { drawAOI, setAOI } from './draw.js';
import { addHistory } from './project.js';
import { waybackView, openDataView } from './opendata.js';
import { oamView, clearOAMFootprints } from './oam.js';

const ui = { source: 'stac', mission: 's2', sort: 'date-desc', view: 'grid', selected: null, advanced: false };
const DAY = 864e5;
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const DATE_PRESETS = [
  { label: '30 days', days: 30 }, { label: '90 days', days: 90 }, { label: '6 months', days: 182 },
  { label: '1 year', days: 365 }, { label: '3 years', days: 1095 }, { label: 'Since 2020', from: '2020-01-01' },
];
const QUICK_INDICES = ['NDVI', 'NDWI', 'MNDWI', 'NDBI', 'NBR', 'NDMI', 'EVI', 'SAVI'];

const I = (d, s = 16) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const IC = {
  view: I('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18"/>'),
  box: I('<rect x="4" y="4" width="16" height="16" rx="1" stroke-dasharray="3 2.5"/>'),
  poly: I('<path d="M5 8l7-4 7 5-2 10H7z"/>'),
  upload: I('<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3"/>'),
  coords: I('<circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>'),
  feature: I('<path d="M4 7l8-4 8 4-8 4z"/><path d="M4 12l8 4 8-4M4 17l8 4 8-4"/>'),
  back: I('<path d="M15 18l-6-6 6-6"/>'),
  plus: I('<path d="M12 5v14M5 12h14"/>'),
  search: I('<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>'),
  grid: I('<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>'),
  list: I('<path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>'),
  copy: I('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3"/>'),
};
const isOptical = (item) => !!resolveAsset(item, 'red') && !/modis/i.test(item.collection || '');
const cloudColor = (c) => (c == null ? '#8a969c' : c < 10 ? '#2e7d32' : c < 30 ? '#8a9a1a' : c < 60 ? '#c77700' : '#b3261e');
const mission = () => MISSIONS.find((m) => m.id === ui.mission) || null;

// ------------------------------------------------------------------ AOI helpers
function polygonsOf(gj) {
  const feats = gj.type === 'FeatureCollection' ? gj.features : gj.type === 'Feature' ? [gj] : [{ type: 'Feature', geometry: gj }];
  return feats.filter((f) => /Polygon/.test(f?.geometry?.type));
}
function aoiFromFeatures(polys) {
  if (!polys.length) throw new Error('The file contains no polygons to use as an area of interest.');
  const coords = polys.flatMap((f) => (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates));
  return { type: 'Feature', properties: {}, geometry: coords.length === 1 ? { type: 'Polygon', coordinates: coords[0] } : { type: 'MultiPolygon', coordinates: coords } };
}
async function uploadAOI() {
  const [f] = await pickFile('.geojson,.json,.kml,.zip');
  if (!f) return false;
  const ext = f.name.split('.').pop().toLowerCase();
  let gj;
  if (ext === 'kml') gj = toGeoJSON.kml(new DOMParser().parseFromString(await readFileAs(f, 'text'), 'text/xml'));
  else if (ext === 'zip') { gj = await shp(await readFileAs(f, 'buffer')); if (Array.isArray(gj)) gj = { type: 'FeatureCollection', features: gj.flatMap((x) => x.features) }; }
  else gj = JSON.parse(await readFileAs(f, 'text'));
  const aoi = aoiFromFeatures(polygonsOf(gj));
  setAOI(aoi);
  fitBBox(turf.bbox(aoi));
  toast(`AOI loaded from ${f.name}.`, 'ok');
  return true;
}
async function coordsAOI() {
  const v = await prompt('AOI from coordinates', 'min lon, min lat, max lon, max lat (WGS84)', '55.2, 25.1, 55.6, 25.4');
  if (!v) return false;
  const n = v.split(/[\s,;]+/).map(Number).filter(Number.isFinite);
  if (n.length !== 4) throw new Error('Enter four numbers: min lon, min lat, max lon, max lat.');
  let [a, b, c, d] = n;
  if (a > c) [a, c] = [c, a];
  if (b > d) [b, d] = [d, b];
  if (Math.abs(b) > 90 || Math.abs(d) > 90 || Math.abs(a) > 180 || Math.abs(c) > 180) throw new Error('Coordinates are out of range.');
  const aoi = turf.bboxPolygon([a, b, c, d]);
  setAOI(aoi);
  fitBBox([a, b, c, d]);
  return true;
}
function featureAOI() {
  const l = getLayer(state.selection.layerId);
  const f = l?.geojson.features.filter((x) => state.selection.ids.has(x.properties._fid) && /Polygon/.test(x.geometry.type));
  if (!f?.length) throw new Error('Select one or more polygon features on the map first (click them).');
  setAOI(aoiFromFeatures(f));
  return true;
}

// ------------------------------------------------------------------ panel
let root = null;
export function openStacPanel(source) {
  if (typeof source === 'string') ui.source = source;
  root = h('div', { class: 'eo' });
  const mine = root;
  render();
  openPanel('Earth Observation Explorer', root, { wide: true, onClose: () => { if (root === mine) root = null; clearOAMFootprints(); } });
  if (state.stac.results.length) drawFootprints(ui.selected?.item.id);
}
bus.on('footprint-click', (id) => {
  const e = state.stac.results.find((x) => x.item.id === id);
  if (!e) return;
  if (!root) openStacPanel();
  selectScene(e);
});

function sourceTabs() {
  const tabs = [['stac', 'Satellite search', 'Sentinel · Landsat · NAIP · MODIS'], ['wayback', 'Esri Wayback', 'Historical very-high-res'], ['oam', 'OpenAerialMap', 'Drone & aerial · HOT'], ['open', 'Open data', 'Maxar · Umbra · Capella · ICEYE']];
  return h('div', { class: 'eo-src-tabs', role: 'tablist' }, tabs.map(([id, t, s]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(ui.source === id), class: ui.source === id ? 'active' : '', onclick: () => { if (ui.source === 'oam' && id !== 'oam') clearOAMFootprints(); ui.source = id; render(); } }, h('b', null, t), h('small', null, s))));
}
function render() {
  if (!root) return;
  if (ui.source === 'wayback') return setKids(root, sourceTabs(), waybackView({
    detect: (o) => bus.emit('open-detect', o),
    compare: (a, b) => bus.emit('compare-layers', { left: a, right: b }),
    timeline: (versions) => bus.emit('timeline-frames', versions.map((v) => ({ type: 'tiles', tiles: [v.url], maxzoom: 23, label: `Esri Wayback ${v.date}`, date: v.date, attribution: 'Esri World Imagery Wayback' }))),
  }));
  if (ui.source === 'open') return setKids(root, sourceTabs(), openDataView(render));
  if (ui.source === 'oam') return setKids(root, sourceTabs(), oamView(render));
  if (ui.selected && state.stac.results.includes(ui.selected)) setKids(root, sourceTabs(), detailView(ui.selected));
  else { ui.selected = null; setKids(root, sourceTabs(), searchView()); }
}

function stepHead(n, title, extra) {
  return h('div', { class: 'eo-step-head' }, h('span', { class: 'eo-step-n' }, String(n)), h('h3', null, title), extra || null);
}

function searchView() {
  const cats = catalogs();
  const m = mission();
  if (m) { search.catalogId = m.catalog; search.collection = m.collection; }
  const cat = () => cats.find((c) => c.id === search.catalogId) || cats[0];

  // --- missions
  const missions = h('div', { class: 'eo-missions', role: 'radiogroup', 'aria-label': 'Satellite mission' },
    MISSIONS.filter((x) => cats.some((c) => c.id === x.catalog)).map((x) => h('button', {
      type: 'button', role: 'radio', 'aria-checked': String(ui.mission === x.id), class: `eo-mission ${ui.mission === x.id ? 'active' : ''}`,
      style: { '--m': x.color }, onclick: () => { ui.mission = x.id; ui.advanced = false; render(); },
    }, h('span', { class: 'eo-dot' }), h('b', null, x.label), h('small', null, x.sub))),
    h('button', { type: 'button', class: `eo-mission ${!m ? 'active' : ''}`, style: { '--m': '#51626c' }, onclick: () => { ui.mission = null; ui.advanced = true; render(); } },
      h('span', { class: 'eo-dot' }), h('b', null, 'Other…'), h('small', null, 'Any catalog / collection')));

  const advanced = h('div', { class: 'eo-advanced', hidden: !!m && !ui.advanced });
  if (!m || ui.advanced) {
    const colWrap = h('div', null, h('p', { class: 'muted small' }, 'Loading collections…'));
    advanced.append(
      field('STAC catalog', select(cats.map((c) => ({ value: c.id, label: c.name })), search.catalogId, (v) => { search.catalogId = v; ui.mission = null; render(); })),
      colWrap, btn('Manage catalogs…', catalogManager, 'link-btn'));
    fetchCollections(cat()).then((list) => {
      if (!list.find((c) => c.id === search.collection)) search.collection = (cat().preferred || []).find((p) => list.some((c) => c.id === p)) || list[0]?.id;
      setKids(colWrap, field('Collection', select(list.map((c) => ({ value: c.id, label: `${c.title}` })), search.collection, (v) => { search.collection = v; })));
    }).catch((e) => setKids(colWrap, h('p', { class: 'callout small' }, `Could not load collections: ${e.message}`)));
  }

  // --- area
  const areaStatus = h('p', { class: 'eo-area-status small' });
  const updArea = () => {
    if (search.area === 'aoi' && state.aoi) areaStatus.textContent = `Area of interest · ${fmt(turf.area(state.aoi) / 1e6, 1)} km²`;
    else { search.area = 'view'; const b = viewBBox(); areaStatus.textContent = `Current map view · ${fmt(turf.area(turf.bboxPolygon(b)) / 1e6, 0)} km²`; }
  };
  const setAoiMode = async (fn) => {
    try { if (await fn()) { search.area = 'aoi'; render(); } } catch (e) { toast(e.message, 'error'); }
  };
  const areaBtn = (id, icon, label, run) => h('button', {
    type: 'button', class: `eo-seg ${(id === 'view' && search.area === 'view') || (id !== 'view' && search.area === 'aoi' && ui.aoiMode === id) ? 'active' : ''}`,
    title: label, onclick: () => { ui.aoiMode = id; run(); }, html: `${icon}<span>${label}</span>`,
  });
  const area = h('div', { class: 'eo-segs' },
    areaBtn('view', IC.view, 'Map view', () => { search.area = 'view'; render(); }),
    areaBtn('box', IC.box, 'Box', () => drawAOI('rectangle', () => { search.area = 'aoi'; render(); })),
    areaBtn('poly', IC.poly, 'Polygon', () => drawAOI('polygon', () => { search.area = 'aoi'; render(); })),
    areaBtn('upload', IC.upload, 'Upload', () => setAoiMode(uploadAOI)),
    areaBtn('coords', IC.coords, 'Coords', () => setAoiMode(coordsAOI)),
    areaBtn('feature', IC.feature, 'Feature', () => setAoiMode(featureAOI)));
  updArea();

  // --- dates
  const start = h('input', { type: 'date', value: search.start, 'aria-label': 'Start date', onchange: (e) => { search.start = e.target.value; } });
  const end = h('input', { type: 'date', value: search.end, 'aria-label': 'End date', onchange: (e) => { search.end = e.target.value; } });
  const presets = h('div', { class: 'chips' }, DATE_PRESETS.map((p) => btn(p.label, () => {
    search.end = iso(Date.now()); search.start = p.from || iso(Date.now() - p.days * DAY);
    start.value = search.start; end.value = search.end;
  }, 'chip plain')));

  // --- cloud
  const showCloud = m ? m.cloud : true;
  const cloudOut = h('output', { class: 'eo-cloud-val mono' }, `≤ ${search.cloud}%`);
  const cloud = h('input', { type: 'range', min: 0, max: 100, step: 5, value: search.cloud, class: 'eo-cloud', 'aria-label': 'Maximum cloud cover', oninput: (e) => { search.cloud = +e.target.value; cloudOut.textContent = `≤ ${search.cloud}%`; } });

  const go = btn(h('span', { html: `${IC.search}<span>Search imagery</span>` }), () => runSearch(false), 'btn primary eo-go');
  return h('div', null,
    h('section', { class: 'eo-step' }, stepHead(1, 'Mission'), missions, advanced),
    h('section', { class: 'eo-step' }, stepHead(2, 'Area', search.area === 'aoi' ? btn('Clear AOI', () => { setAOI(null); search.area = 'view'; render(); }, 'link-btn') : null), area, areaStatus),
    h('section', { class: 'eo-step' }, stepHead(3, 'Dates'), h('div', { class: 'eo-dates' }, start, h('span', { class: 'muted' }, '→'), end), presets),
    showCloud ? h('section', { class: 'eo-step' }, stepHead(4, 'Cloud cover', cloudOut), cloud, h('div', { class: 'eo-cloud-scale tiny muted' }, h('span', null, 'Clear'), h('span', null, 'Cloudy'))) : null,
    h('div', { class: 'eo-go-row' }, go, select([10, 30, 50, 100].map((v) => ({ value: v, label: `${v} / page` })), search.limit, (v) => { search.limit = +v; }, { 'aria-label': 'Results per page', class: 'mini' })),
    resultsBlock());
}

// ------------------------------------------------------------------ search
function runSearch(more) {
  return runTask('Search imagery', async () => {
    const cats = catalogs();
    const c = cats.find((x) => x.id === search.catalogId) || cats[0];
    const m = mission();
    let body;
    if (more && search.next) {
      if (search.next.method === 'POST' || search.next.body) body = { ...(search.next.merge ? search.lastBody : {}), ...search.next.body };
      else {
        const r = await fetch(search.next.href);
        if (!r.ok) throw new Error(`STAC service unavailable (HTTP ${r.status}).`);
        const j = await r.json();
        return showResults(c, j.features || [], true, (j.links || []).find((l) => l.rel === 'next'));
      }
    } else {
      if (!search.collection) throw new Error('Choose a collection.');
      if (search.start > search.end) throw new Error('Start date is after end date.');
      body = {
        collections: [search.collection], bbox: aoiBBox(), limit: search.limit,
        datetime: `${search.start}T00:00:00Z/${search.end}T23:59:59Z`,
        sortby: [{ field: 'properties.datetime', direction: 'desc' }],
      };
      if (state.aoi && search.area === 'aoi') body.intersects = state.aoi.geometry;
      if (body.intersects) delete body.bbox;
      const cloudy = m ? m.cloud : (await fetchCollections(c).catch(() => [])).find((x) => x.id === search.collection)?.cloud;
      if (search.cloud < 100 && cloudy) body.query = { 'eo:cloud_cover': { lte: search.cloud } };
      search.lastBody = body;
    }
    const { feats, next, matched } = await stacSearch(c, body);
    showResults(c, feats, more, next, matched);
    addHistory('STAC search', c.name, { collection: search.collection, dates: `${search.start}/${search.end}`, cloud: search.cloud, area: search.area }, `${feats.length} scenes`);
  });
}
function showResults(cat, feats, append, next, matched) {
  search.next = next || null;
  search.matched = matched;
  const entries = feats.map((item) => ({ item, catalog: cat }));
  state.stac.results = append ? [...state.stac.results, ...entries] : entries;
  state.stac.catalog = cat;
  ui.selected = null;
  drawFootprints();
  if (!root) openStacPanel(); else render();
  setTimeout(() => root?.querySelector('.eo-results-head')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60);
}

// ------------------------------------------------------------------ results
function sorted() {
  const r = state.stac.results.slice();
  const t = (e) => Date.parse(e.item.properties.datetime || e.item.properties.start_datetime || 0);
  if (ui.sort === 'date-asc') r.sort((a, b) => t(a) - t(b));
  else if (ui.sort === 'cloud') r.sort((a, b) => (a.item.properties['eo:cloud_cover'] ?? 101) - (b.item.properties['eo:cloud_cover'] ?? 101));
  else r.sort((a, b) => t(b) - t(a));
  return r;
}
function resultsBlock() {
  const res = state.stac.results;
  if (!res.length) return h('div', { class: 'eo-empty' }, h('div', { class: 'eo-empty-art', html: IC.search.replace('width="16" height="16"', 'width="28" height="28"') }),
    h('p', null, search.lastBody ? 'No scenes found. Widen the dates, raise the cloud limit or move the map.' : 'Choose a mission, area and dates, then search. Results appear here as cards and as footprints on the map.'));
  const list = sorted();
  return h('section', { class: 'eo-results' },
    h('div', { class: 'eo-results-head' },
      h('b', null, `${res.length} scene${res.length === 1 ? '' : 's'}`), search.matched ? h('small', { class: 'muted' }, ` of ${fmt(search.matched, 0)}`) : null,
      h('span', { class: 'grow' }),
      select([{ value: 'date-desc', label: 'Newest' }, { value: 'date-asc', label: 'Oldest' }, { value: 'cloud', label: 'Least cloud' }], ui.sort, (v) => { ui.sort = v; render(); }, { class: 'mini', 'aria-label': 'Sort results' }),
      h('button', { type: 'button', class: `icon-btn ${ui.view === 'grid' ? 'on' : ''}`, 'aria-label': 'Grid view', onclick: () => { ui.view = 'grid'; render(); }, html: IC.grid }),
      h('button', { type: 'button', class: `icon-btn ${ui.view === 'list' ? 'on' : ''}`, 'aria-label': 'List view', onclick: () => { ui.view = 'list'; render(); }, html: IC.list }),
      btn('Clear', () => { state.stac.results = []; search.lastBody = null; clearFootprints(); render(); }, 'link-btn')),
    timeline(res),
    h('div', { class: `eo-${ui.view}` }, list.map(ui.view === 'grid' ? gridCard : listRow)),
    search.next ? btn('Load more results', () => runSearch(true), 'btn wide') : null);
}

function timeline(res) {
  const ts = res.map((e) => Date.parse(e.item.properties.datetime || e.item.properties.start_datetime)).filter(Number.isFinite);
  if (ts.length < 2) return null;
  let t0 = Math.min(...ts), t1 = Math.max(...ts);
  if (t1 - t0 < DAY) { t0 -= DAY; t1 += DAY; }
  const W = 400, H = 58, pad = 8;
  const x = (t) => pad + ((t - t0) / (t1 - t0)) * (W - 2 * pad);
  const y = (c) => H - 14 - ((c ?? 50) / 100) * (H - 22);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'eo-timeline');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Scenes by date and cloud cover');
  svg.innerHTML = `<line x1="${pad}" x2="${W - pad}" y1="${H - 14}" y2="${H - 14}" class="axis"/>
    <text x="${pad}" y="${H - 2}" class="lbl">${iso(t0)}</text><text x="${W - pad}" y="${H - 2}" text-anchor="end" class="lbl">${iso(t1)}</text>`;
  for (const e of res) {
    const t = Date.parse(e.item.properties.datetime || e.item.properties.start_datetime);
    if (!Number.isFinite(t)) continue;
    const c = e.item.properties['eo:cloud_cover'];
    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    dot.setAttribute('cx', x(t)); dot.setAttribute('cy', y(c)); dot.setAttribute('r', 4);
    dot.setAttribute('fill', cloudColor(c)); dot.setAttribute('class', 'dot');
    dot.innerHTML = `<title>${iso(t)}${c != null ? ` · ${fmt(c, 0)}% cloud` : ''}</title>`;
    dot.addEventListener('click', () => selectScene(e));
    dot.addEventListener('mouseenter', () => drawFootprints(e.item.id));
    svg.append(dot);
  }
  return h('div', { class: 'eo-timeline-wrap' }, svg, h('small', { class: 'tiny muted' }, 'Timeline · height = cloud cover · click a dot to open the scene'));
}

function badges(item) {
  const s = sceneInfo(item);
  return [
    s.cloud != null ? h('span', { class: 'eo-badge', style: { background: cloudColor(s.cloud) } }, `☁ ${fmt(s.cloud, 0)}%`) : null,
    s.gsd ? h('span', { class: 'eo-badge dark' }, `${s.gsd} m`) : null,
  ];
}
function thumbEl(item, cls = 'eo-thumb') {
  const th = thumbnail(item);
  return th
    ? h('img', { class: cls, src: th, alt: `Preview of ${item.id}`, loading: 'lazy', onerror: (e) => e.target.replaceWith(h('div', { class: `${cls} missing` }, 'No preview')) })
    : h('div', { class: `${cls} missing` }, 'No preview');
}
function gridCard(entry) {
  const { item } = entry;
  const s = sceneInfo(item);
  const optical = isOptical(item);
  return h('article', {
    class: 'eo-card', tabindex: '0', role: 'button', 'aria-label': `${s.platform} ${s.date}`,
    onmouseenter: () => drawFootprints(item.id), onclick: () => selectScene(entry), onkeydown: (e) => { if (e.key === 'Enter') selectScene(entry); },
  },
  h('div', { class: 'eo-thumb-wrap' }, thumbEl(item), h('div', { class: 'eo-badges' }, badges(item)),
    optical ? h('button', { type: 'button', class: 'eo-quick-add', title: 'Add true colour to map', 'aria-label': 'Add true colour to map', html: IC.plus, onclick: (e) => { e.stopPropagation(); addSceneToMap(entry); } }) : null),
  h('div', { class: 'eo-card-body' }, h('b', null, s.date.slice(0, 10)), h('small', { class: 'muted ellipsis' }, `${s.platform}${s.date.length > 10 ? ` · ${s.date.slice(11)} UTC` : ''}`)));
}
function listRow(entry) {
  const { item } = entry;
  const s = sceneInfo(item);
  return h('div', { class: 'eo-row', tabindex: '0', role: 'button', onmouseenter: () => drawFootprints(item.id), onclick: () => selectScene(entry), onkeydown: (e) => { if (e.key === 'Enter') selectScene(entry); } },
    thumbEl(item, 'eo-thumb small'),
    h('div', { class: 'grow' }, h('b', null, s.date), h('div', { class: 'tiny muted ellipsis' }, `${s.platform} · ${s.sensor}`), h('div', { class: 'mono tiny muted ellipsis' }, item.id)),
    h('div', { class: 'eo-badges static' }, badges(item)));
}

// ------------------------------------------------------------------ detail
function selectScene(entry) {
  ui.selected = entry;
  drawFootprints(entry.item.id);
  if (entry.item.bbox) fitBBox(entry.item.bbox, { duration: 600, padding: 40 });
  render();
  root?.closest('.panel-body')?.scrollTo({ top: 0 });
}

function detailView(entry) {
  const { item, catalog } = entry;
  const s = sceneInfo(item);
  const idx = state.stac.results.indexOf(entry);
  const optical = isOptical(item);
  const cogs = Object.entries(item.assets || {}).filter(([, a]) => isHttp(a.href) && /tiff|geotiff/i.test(a.type || '') && !/thumbnail|overview/i.test((a.roles || []).join(' ')));
  const bandChips = (bands) => h('span', { class: 'eo-rgb' }, bands.map((b, i) => h('i', { class: ['r', 'g', 'b'][i] }, (ROLE_LABEL[b] || b).replace(/ \(.+\)/, ''))));
  const sorted_ = sorted();
  const pos = sorted_.indexOf(entry);
  const nav = (d) => { const n = sorted_[pos + d]; if (n) selectScene(n); };
  const facts = [
    ['Acquired', `${s.date} UTC`], ['Platform', s.platform], ['Sensor', s.sensor],
    ['Cloud cover', s.cloud != null ? `${fmt(s.cloud, 1)} %` : '—'], ['Resolution', s.gsd ? `${s.gsd} m` : '—'], ['CRS', s.epsg ? `EPSG:${String(s.epsg).replace('EPSG:', '')}` : '—'],
    ['Collection', item.collection], ['Catalog', catalog.name],
  ];
  return h('div', { class: 'eo-detail' },
    h('div', { class: 'eo-detail-nav' },
      h('button', { type: 'button', class: 'btn small', onclick: () => { ui.selected = null; drawFootprints(); render(); }, html: `${IC.back}<span>All results</span>` }),
      h('span', { class: 'grow' }),
      h('small', { class: 'muted' }, `${pos + 1} / ${sorted_.length}`),
      btn('‹', () => nav(-1), 'icon-btn', { 'aria-label': 'Previous scene', disabled: pos <= 0 }),
      btn('›', () => nav(1), 'icon-btn', { 'aria-label': 'Next scene', disabled: pos >= sorted_.length - 1 })),
    h('div', { class: 'eo-hero' }, thumbEl(item, 'eo-hero-img'), h('div', { class: 'eo-badges' }, badges(item))),
    h('h3', { class: 'eo-detail-title' }, `${s.platform} · ${s.date.slice(0, 10)}`),
    h('div', { class: 'eo-id' }, h('code', { class: 'mono tiny ellipsis', title: item.id }, item.id),
      h('button', { type: 'button', class: 'icon-btn small', 'aria-label': 'Copy scene ID', html: IC.copy, onclick: () => navigator.clipboard?.writeText(item.id).then(() => toast('Scene ID copied.', 'ok')) })),
    h('div', { class: 'eo-facts' }, facts.map(([k, v]) => h('div', null, h('small', null, k), h('b', null, v)))),
    optical ? h('section', { class: 'eo-step' },
      stepHead('◐', 'Display on map', h('small', { class: 'muted' }, state.aoi ? 'over AOI' : 'over map view')),
      h('div', { class: 'eo-composites' }, COMPOSITES.map((c) => h('button', { type: 'button', class: 'eo-comp', title: c.note, onclick: () => addSceneToMap(entry, c.id) },
        h('b', null, c.name), bandChips(c.bands))))) : null,
    optical ? h('section', { class: 'eo-step' },
      stepHead('∑', 'Analyse this scene'),
      h('div', { class: 'chips' }, QUICK_INDICES.map((id) => btn(id, () => bus.emit('analyse-scene', { i: idx, index: id }), 'chip index'))),
      h('div', { class: 'row wrap' },
        btn('Index Lab…', () => bus.emit('analyse-scene', { i: idx }), 'btn small'),
        btn('Change detection…', () => bus.emit('open-tool', 'change'), 'btn small'),
        btn('Time series (all results)…', () => bus.emit('open-tool', 'timeseries'), 'btn small'),
        /landsat/i.test(item.collection) ? btn('Land surface temperature…', () => bus.emit('open-tool', 'lst'), 'btn small') : null)) : null,
    !optical && cogs.length ? h('section', { class: 'eo-step' },
      stepHead('▦', 'Add a raster asset'),
      h('p', { class: 'hint' }, 'Reads the asset over the AOI / map view as an analysable raster layer.'),
      h('div', { class: 'eo-assets' }, cogs.slice(0, 16).map(([k, a]) => btn(a.title || k, () => addAsset(entry, k, a), 'chip plain')))) : null,
    !optical && !cogs.length ? h('p', { class: 'callout small' }, 'This scene has no directly readable Cloud-Optimized GeoTIFF assets (some providers use requester-pays storage). Use Metadata and Download to access the files.') : null,
    h('div', { class: 'eo-actions' },
      btn('Metadata', () => sceneMetadata(entry), 'btn small'),
      btn('Download assets', () => sceneDownloads(entry), 'btn small'),
      btn('Zoom to scene', () => fitBBox(item.bbox), 'btn small'),
      btn('Item JSON', () => download(`${item.id}.json`, JSON.stringify(item, null, 2), 'application/json'), 'btn small')));
}

function addAsset(entry, key, asset) {
  return runTask(`Add ${key}`, async () => {
    const sign = await signer(entry.catalog, entry.item.collection);
    const rb = (asset['raster:bands'] || asset.bands || [])[0] || {};
    const modis = /modis/i.test(entry.item.collection);
    let scale = rb.scale ?? 1, offset = rb.offset ?? 0;
    if (modis && /NDVI|EVI/.test(key) && scale === 1) scale = 0.0001;
    const s = sceneInfo(entry.item);
    const layer = await readCOGWindow(await sign(asset.href), `${s.platform} ${s.date.slice(0, 10)} · ${asset.title || key}`, {
      crsName: modis ? 'MODIS:SINUSOIDAL' : null, extent: extentForAnalysis(), scale, offset,
      ramp: /NDVI|EVI/.test(key) ? 'ndvi' : /dem|elev|data/i.test(key) && /dem/i.test(entry.item.collection) ? 'terrain' : /vv|vh|hh|hv/i.test(key) ? 'gray' : 'viridis',
      meta: { provider: entry.catalog.name, collection: entry.item.collection, stacItemId: entry.item.id, acquisition: entry.item.properties.datetime, asset: key },
    });
    addHistory('Add STAC asset', entry.item.id, { asset: key }, layer.name, layer.id);
    setStatus(`${layer.name} added`);
  });
}
export { ROLE_LABEL };
