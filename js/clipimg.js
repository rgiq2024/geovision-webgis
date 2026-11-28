// Clip / mask imagery by an AOI or features: Esri World Imagery (latest or any
// Wayback release), any XYZ tile layer, or raster layers. Tiles are stitched at
// a chosen zoom, outside-mask pixels become transparent (NoData), and the result
// is a georeferenced RGB raster layer (EPSG:3857) — analysable, exportable as
// PNG + world file, usable in detection, compare, timeline and layouts.
import { map, state, viewBBox } from './map.js';
import { h, bus, toast, runTask, setKids, fmt, download, slug } from './util.js';
import { openPanel, field, select, btn, row, section, helpBlock } from './ui.js';
import { getLayer, addRasterLayer, zoomToLayer, selectedFeatures } from './layers.js';
import { polygonMask, sampledPercentiles } from './raster.js';
import { captureTiles, gsdAt } from './detect.js';
import { loadWayback, WAYBACK_ATTR } from './wayback.js';
import { drawAOI } from './draw.js';

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const C = { src: 'esri', area: 'aoi', layerId: '', mode: 'mask', zoom: 'auto', addLayer: true };
let body = null, wayback = null;
const R = 6378137;
const toMerc = ([lng, lat]) => [(lng * Math.PI / 180) * R, Math.log(Math.tan(Math.PI / 4 + (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 360)) * R];

// ------------------------------------------------------------------ mask geometry
const polysOf = (feats) => feats.filter((f) => /Polygon/.test(f.geometry?.type)).map((f) => f.geometry);
export function clipGeometries(area = C.area, layerId = C.layerId, quiet = false) {
  if (area === 'aoi') { if (state.aoi) return [state.aoi.geometry]; if (!quiet) toast('No area of interest drawn — using the current map view.', 'info'); return [turf.bboxPolygon(viewBBox()).geometry]; }
  if (area === 'selected') { const g = polysOf(selectedFeatures()); if (!g.length) throw new Error('Select one or more polygon features first.'); return g; }
  if (area === 'layer') { const l = getLayer(layerId); if (!l) throw new Error('Choose a polygon layer.'); const g = polysOf(l.geojson.features); if (!g.length) throw new Error('That layer has no polygons.'); return g; }
  return [turf.bboxPolygon(viewBBox()).geometry];
}
export function unionMask(geoms, grid) {
  const n = grid.width * grid.height, m = new Uint8Array(n);
  for (const g of geoms) { const k = polygonMask(g, grid); for (let i = 0; i < n; i++) if (k[i]) m[i] = 1; }
  return m;
}
const bboxOf = (geoms) => turf.bbox({ type: 'FeatureCollection', features: geoms.map((g) => ({ type: 'Feature', properties: {}, geometry: g })) });

// ------------------------------------------------------------------ raster layers
/** Clip (crop to mask extent) and optionally mask (NoData outside) a raster layer. */
export function clipRaster(l, geoms, { mask = true, name } = {}) {
  if (!l.bands || !Object.keys(l.bands).length) throw new Error('This raster has no pixel values in memory (restored from an image) — re-create it first.');
  const g = l.grid;
  const m = unionMask(geoms, g);
  let x0 = g.width, y0 = g.height, x1 = -1, y1 = -1;
  for (let y = 0; y < g.height; y++) for (let x = 0; x < g.width; x++) if (m[y * g.width + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) throw new Error('The clip area does not overlap this raster.');
  const W = x1 - x0 + 1, H = y1 - y0 + 1;
  const px = (g.bbox[2] - g.bbox[0]) / g.width, py = (g.bbox[3] - g.bbox[1]) / g.height;
  const grid = { ...g, bbox: [g.bbox[0] + x0 * px, g.bbox[3] - (y1 + 1) * py, g.bbox[0] + (x1 + 1) * px, g.bbox[3] - y0 * py], width: W, height: H };
  const bands = {};
  let kept = 0;
  for (const [k, arr] of Object.entries(l.bands)) {
    const out = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const si = (y + y0) * g.width + x + x0;
      out[y * W + x] = !mask || m[si] ? arr[si] : NaN;
    }
    bands[k] = out;
  }
  for (let i = 0; i < W * H; i++) if (bands[Object.keys(bands)[0]][i] === bands[Object.keys(bands)[0]][i]) kept++;
  const render = JSON.parse(JSON.stringify(l.render));
  return { name: name || `${l.name} (${mask ? 'masked' : 'clipped'})`, grid, bands, render, meta: { ...l.meta, kind: mask ? 'Masked raster' : 'Clipped raster', clippedPixels: kept }, source: l.source };
}

// ------------------------------------------------------------------ tile imagery
function sourceList() {
  const o = [{ value: 'esri', label: 'Esri World Imagery (latest)' }];
  for (const l of state.layers.filter((x) => x.kind === 'tiles')) o.push({ value: `ly:${l.id}`, label: `Layer · ${l.name}` });
  for (const l of state.layers.filter((x) => x.kind === 'raster' && x.bands && Object.keys(x.bands).length)) o.push({ value: `ly:${l.id}`, label: `Raster · ${l.name}` });
  for (const w of (wayback || []).slice().reverse()) o.push({ value: `wb:${w.release}`, label: `Esri Wayback ${w.date}` });
  return o;
}
function describe(v) {
  if (v === 'esri') return { template: ESRI, label: 'Esri World Imagery', attribution: 'Esri, Maxar, Earthstar Geographics, GIS User Community', maxz: 19 };
  if (v.startsWith('wb:')) { const w = (wayback || []).find((x) => x.release === +v.slice(3)); return { template: w?.url, label: `Esri Wayback ${w?.date}`, date: w?.date, attribution: WAYBACK_ATTR, maxz: 19 }; }
  const l = getLayer(v.slice(3));
  if (!l) return {};
  if (l.kind === 'tiles') return { template: l.tiles[0], label: l.name, attribution: l.meta?.source || '', date: l.meta?.acquisition || '', maxz: l.meta?.maxzoom || 19 };
  return { raster: l, label: l.name };
}
function autoZoom(b, maxz = 19, budget = 9e6) {
  for (let z = maxz; z >= 3; z--) {
    const n = 256 * 2 ** z, w = ((b[2] - b[0]) / 360) * n;
    const yy = (lat) => ((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * n;
    const hh = yy(b[1]) - yy(b[3]);
    if (w * hh <= budget) return { z, w: Math.round(w), h: Math.round(hh) };
  }
  return { z: 3, w: 0, h: 0 };
}
export async function clipTiles(template, geoms, { zoom = 'auto', mask = true, name = 'Clipped imagery', meta = {}, maxz = 19 } = {}) {
  const b = bboxOf(geoms);
  const est = autoZoom(b, maxz);
  const z = zoom === 'auto' ? est.z : Math.min(+zoom, maxz);
  const cap = await captureTiles(template, b, z);
  const W = cap.canvas.width, H = cap.canvas.height;
  const [lng0, lat0] = cap.toLngLat(0, 0), [lng1, lat1] = cap.toLngLat(W, H);
  const [mx0, my1] = toMerc([lng0, lat0]), [mx1, my0] = toMerc([lng1, lat1]);
  const grid = { crs: 'EPSG:3857', epsg: 3857, bbox: [mx0, my0, mx1, my1], width: W, height: H };
  const m = mask ? unionMask(geoms, grid) : null;
  const px = cap.canvas.getContext('2d').getImageData(0, 0, W, H).data;
  const r = new Float32Array(W * H), g = new Float32Array(W * H), bl = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    if (m && !m[i]) { r[i] = g[i] = bl[i] = NaN; continue; }
    r[i] = px[i * 4]; g[i] = px[i * 4 + 1]; bl[i] = px[i * 4 + 2];
  }
  return { name, grid, bands: { red: r, green: g, blue: bl }, render: { mode: 'rgb', r: 'red', g: 'green', b: 'blue', min: [0, 0, 0], max: [255, 255, 255], gamma: 1 },
    meta: { kind: mask ? 'Imagery masked to area' : 'Imagery clipped to extent', zoom: z, pixelSize: `${fmt(gsdAt((b[1] + b[3]) / 2, z), 2)} m`, ...meta } };
}

/** Download a raster layer's current rendering as PNG + world file + .prj (EPSG:3857 / UTM / 4326). */
export async function downloadPNGWorld(l) {
  const img = new Image(); img.src = l.url; await img.decode();
  const cv = document.createElement('canvas'); cv.width = l.grid.width; cv.height = l.grid.height;
  cv.getContext('2d').drawImage(img, 0, 0);
  const blob = await new Promise((res) => cv.toBlob(res, 'image/png'));
  const g = l.grid, px = (g.bbox[2] - g.bbox[0]) / g.width, py = (g.bbox[3] - g.bbox[1]) / g.height;
  const base = slug(l.name);
  download(`${base}.png`, blob);
  download(`${base}.pgw`, [px, 0, 0, -py, g.bbox[0] + px / 2, g.bbox[3] - py / 2].map((v) => v.toFixed(10)).join('\n'), 'text/plain');
  const epsg = g.epsg || +(String(g.crs).match(/\d+/) || [3857])[0];
  try { const r = await fetch(`https://epsg.io/${epsg}.wkt`); if (r.ok) download(`${base}.prj`, await r.text(), 'text/plain'); } catch { /* optional */ }
}

// ------------------------------------------------------------------ panel
function render() {
  if (!body) return;
  const vl = state.layers.filter((l) => l.kind === 'vector' && l.meta.geometryTypes.some((t) => /Polygon/.test(t)));
  if (C.area === 'layer' && !vl.some((l) => l.id === C.layerId)) C.layerId = vl[0]?.id || '';
  const d = describe(C.src);
  let info = '';
  try {
    const b = bboxOf(clipGeometries(C.area, C.layerId, true));
    if (d.template) {
      const e = autoZoom(b, d.maxz);
      const z = C.zoom === 'auto' ? e.z : +C.zoom;
      const n = 256 * 2 ** z, w = ((b[2] - b[0]) / 360) * n;
      info = `Area ${fmt(turf.area(turf.bboxPolygon(b)) / 1e6, 2)} km² · zoom ${z} ≈ ${fmt(gsdAt((b[1] + b[3]) / 2, z), 2)} m/pixel · ≈${fmt(w, 0)} px wide${C.zoom !== 'auto' && z > e.z ? ' — too many pixels, lower the zoom' : ''}`;
    } else if (d.raster) info = `Raster ${d.raster.grid.width} × ${d.raster.grid.height} px`;
  } catch (e) { info = e.message; }
  setKids(body,
    helpBlock({ description: 'Cuts imagery to your area of interest or to polygon features. “Mask” keeps the exact shape (outside becomes transparent / NoData); “Clip” keeps the bounding rectangle. Works with Esri World Imagery, every Esri Wayback release, any XYZ imagery layer and raster layers.', output: 'An RGB raster layer (or the clipped raster) you can analyse, compare, run object detection on, or download as PNG + world file.', limits: 'Up to about 9 megapixels per clip (zoom is reduced automatically). Tile services must allow browser access (CORS).' }),
    section('1 · Imagery',
      field('Source', select(sourceList(), C.src, (v) => { C.src = v; render(); })),
      !wayback ? btn('Load Esri Wayback releases (historical imagery)', () => runTask('Load Wayback', async () => { wayback = await loadWayback(); render(); }), 'btn small') : h('p', { class: 'hint' }, `${wayback.length} Wayback releases available.`)),
    section('2 · Clip area',
      field('Area', select([{ value: 'aoi', label: `Area of interest${state.aoi ? '' : ' (not drawn yet)'}` }, { value: 'selected', label: 'Selected polygon features' }, { value: 'layer', label: 'All polygons of a layer' }, { value: 'view', label: 'Current map view' }], C.area, (v) => { C.area = v; render(); })),
      C.area === 'layer' ? field('Polygon layer', select(vl.map((l) => ({ value: l.id, label: l.name })), C.layerId, (v) => { C.layerId = v; render(); })) : null,
      C.area === 'aoi' ? h('div', { class: 'row wrap' }, btn('Draw rectangle AOI', () => drawAOI('rectangle', () => render()), 'btn tiny'), btn('Draw polygon AOI', () => drawAOI('polygon', () => render()), 'btn tiny')) : null,
      field('Method', h('div', { class: 'seg' }, [['mask', 'Mask to shape'], ['clip', 'Clip to rectangle']].map(([v, lab]) => h('button', { type: 'button', class: C.mode === v ? 'active' : '', onclick: () => { C.mode = v; render(); } }, lab)))),
      d.template ? field('Detail (zoom level)', select([{ value: 'auto', label: 'Automatic (best that fits)' }, ...[20, 19, 18, 17, 16, 15, 14, 13, 12].map((z) => ({ value: String(z), label: `Zoom ${z}` }))], C.zoom, (v) => { C.zoom = v; render(); })) : null,
      h('p', { class: 'small mono' }, info)),
    row(btn('Clip imagery', run, 'btn primary wide')));
}
function run() {
  return runTask('Clip imagery', async () => {
    const geoms = clipGeometries();
    const d = describe(C.src);
    let out;
    if (d.raster) out = clipRaster(d.raster, geoms, { mask: C.mode === 'mask' });
    else if (d.template) out = await clipTiles(d.template, geoms, { zoom: C.zoom, mask: C.mode === 'mask', name: `${d.label} — ${C.mode === 'mask' ? 'masked' : 'clipped'}`, maxz: d.maxz, meta: { source: d.attribution, acquisition: d.date || '' } });
    else throw new Error('Choose an imagery source.');
    const l = addRasterLayer(out);
    zoomToLayer(l);
    toast(`Created “${l.name}” (${l.grid.width} × ${l.grid.height} px).`, 'ok', { action: { label: 'Download PNG + world file', run: () => downloadPNGWorld(l) } });
    bus.emit('layers');
  });
}
export function openClipImagery(opts = {}) {
  if (opts.src) C.src = opts.src;
  if (opts.area) C.area = opts.area;
  if (!state.aoi && C.area === 'aoi' && selectedFeatures().some((f) => /Polygon/.test(f.geometry.type))) C.area = 'selected';
  body = h('div');
  const mine = body;
  render();
  openPanel('Clip / mask imagery', body, { onClose: () => { if (body === mine) body = null; } });
  if (!wayback) loadWayback().then((w) => { wayback = w; render(); }).catch(() => {});
}
export { sampledPercentiles };
