// Terrain: 3D view, elevation query, elevation profile, and DEM derivatives
// (elevation, slope, aspect, hillshade, TRI) from AWS Terrain Tiles (Terrarium).
import { map, state, viewBBox } from './map.js';
import { TERRAIN } from './config.js';
import { h, bus, toast, runTask, fmt, download, toCSV, setKids } from './util.js';
import { openPanel, field, select, btn, row, section, num, helpBlock, setToolActive } from './ui.js';
import { startSketch } from './draw.js';
import { addRasterLayer } from './layers.js';
import { computeStats } from './raster.js';
import { chartBox, makeChart, chartExport } from './charts.js';
import { resultBlock, whenAttached, pushResult } from './rs.js';
import { addHistory } from './project.js';

// ------------------------------------------------------------------ 3D
let exaggeration = 1.5;
export function is3D() { return !!map.getTerrain?.(); }
export const getExaggeration = () => exaggeration;
export function setExaggeration(v) {
  exaggeration = v;
  if (is3D()) map.setTerrain({ source: 'terrain-dem', exaggeration });
}
export function toggle3D(force) {
  const on = force ?? !is3D();
  if (on) {
    if (!map.getSource('terrain-dem')) map.addSource('terrain-dem', { type: 'raster-dem', tiles: TERRAIN.tiles, encoding: TERRAIN.encoding, tileSize: 256, maxzoom: TERRAIN.maxzoom, attribution: TERRAIN.attribution });
    map.setTerrain({ source: 'terrain-dem', exaggeration });
    if (map.getPitch() < 30) map.easeTo({ pitch: 60, duration: 800 });
    toast('3D terrain on. Right-drag or Ctrl+drag to tilt and rotate.', 'info');
  } else {
    map.setTerrain(null);
    map.easeTo({ pitch: 0, bearing: 0, duration: 600 });
  }
  bus.emit('terrain', on);
}
export function terrainPanel() {
  openPanel('3D Terrain', h('div', null,
    helpBlock({ description: 'Drapes all layers over a global elevation model (AWS Terrain Tiles: SRTM, GMTED, ETOPO and national DEMs; resolution varies by region, ~30 m on land).', limits: 'Elevation tiles go to zoom 15. 3D is a visualization; use DEM analysis for values.' }),
    row(btn(is3D() ? 'Turn 3D off' : 'Turn 3D on', () => { toggle3D(); terrainPanel(); }, 'btn primary')),
    field('Vertical exaggeration', h('input', { type: 'range', min: 0.5, max: 5, step: 0.1, value: exaggeration, oninput: (e) => { exaggeration = +e.target.value; if (is3D()) map.setTerrain({ source: 'terrain-dem', exaggeration }); } })),
    row(btn('Tilt 60°', () => map.easeTo({ pitch: 60 }), 'btn small'), btn('Top-down', () => map.easeTo({ pitch: 0, bearing: 0 }), 'btn small'), btn('Rotate 90°', () => map.easeTo({ bearing: map.getBearing() + 90 }), 'btn small'))));
}

// ------------------------------------------------------------------ tile sampling
const tileCache = new Map();
function tileURL(z, x, y) { return TERRAIN.tiles[0].replace('{z}', z).replace('{x}', x).replace('{y}', y); }
function loadTile(z, x, y) {
  const key = `${z}/${x}/${y}`;
  if (!tileCache.has(key)) {
    tileCache.set(key, new Promise((res, rej) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        const cv = document.createElement('canvas'); cv.width = 256; cv.height = 256;
        const ctx = cv.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0);
        const d = ctx.getImageData(0, 0, 256, 256).data;
        const e = new Float32Array(65536);
        for (let i = 0; i < 65536; i++) e[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
        res(e);
      };
      img.onerror = () => { tileCache.delete(key); rej(new Error(`Elevation tile ${key} could not be loaded (network or CORS).`)); };
      img.src = tileURL(z, x, y);
    }));
  }
  return tileCache.get(key);
}
const lon2x = (lon, z) => ((lon + 180) / 360) * 2 ** z;
const lat2y = (lat, z) => { const r = (lat * Math.PI) / 180; return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z; };
export async function elevationAt(lng, lat, z = 13) {
  const fx = lon2x(lng, z), fy = lat2y(lat, z);
  const x = Math.floor(fx), y = Math.floor(fy);
  const t = await loadTile(z, x, y);
  const px = Math.min(255, Math.floor((fx - x) * 256)), py = Math.min(255, Math.floor((fy - y) * 256));
  return t[py * 256 + px];
}

// ------------------------------------------------------------------ elevation profile
export function elevationProfile() {
  setToolActive('profile');
  startSketch('line', {
    label: 'Elevation profile: click points along the path, double-click to finish',
    onDone: (f) => runTask('Elevation profile', async () => {
      const len = turf.length(f, { units: 'kilometers' });
      const n = Math.min(400, Math.max(50, Math.round(len * 20)));
      const z = len > 200 ? 9 : len > 50 ? 11 : len > 10 ? 12 : 13;
      const pts = Array.from({ length: n + 1 }, (_, i) => turf.along(f, (len * i) / n, { units: 'kilometers' }).geometry.coordinates);
      const el = await Promise.all(pts.map(([x, y]) => elevationAt(x, y, z)));
      let gain = 0, loss = 0;
      for (let i = 1; i < el.length; i++) { const d = el[i] - el[i - 1]; if (d > 0) gain += d; else loss -= d; }
      const dist = pts.map((_, i) => +((len * i) / n).toFixed(3));
      const csv = [['distance_km', 'lon', 'lat', 'elevation_m'], ...pts.map((p, i) => [dist[i], +p[0].toFixed(6), +p[1].toFixed(6), +el[i].toFixed(1)])];
      const option = {
        title: { text: `Elevation profile (${fmt(len, 2)} km)`, textStyle: { fontSize: 12 } },
        xAxis: { type: 'value', name: 'km', nameLocation: 'middle', nameGap: 24 }, yAxis: { type: 'value', name: 'm', scale: true },
        series: [{ type: 'line', symbol: 'none', areaStyle: { opacity: 0.25 }, data: dist.map((d, i) => [d, +el[i].toFixed(1)]), itemStyle: { color: '#8c6d31' } }],
      };
      const cb = chartBox(240), exp = h('div');
      const st = computeStats(Float32Array.from(el));
      openPanel('Elevation Profile', h('div', null, cb, exp,
        h('dl', { class: 'kv' }, ...[['Length', `${fmt(len, 3)} km`], ['Min elevation', `${fmt(st.min, 1)} m`], ['Max elevation', `${fmt(st.max, 1)} m`], ['Mean', `${fmt(st.mean, 1)} m`], ['Total ascent', `${fmt(gain, 0)} m`], ['Total descent', `${fmt(loss, 0)} m`], ['Samples', `${n + 1} (tile zoom ${z})`]].flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)])),
        row(btn('New profile', elevationProfile, 'btn small'), btn('CSV', () => download('elevation_profile.csv', toCSV(csv), 'text/csv'), 'btn small'))));
      whenAttached(cb, () => { const c = makeChart(cb, option); setKids(exp, chartExport(c, 'elevation profile', csv)); });
      pushResult({ kind: 'profile', title: `Elevation profile ${fmt(len, 2)} km`, chart: option, summary: [['Length km', fmt(len, 3)], ['Ascent m', fmt(gain, 0)], ['Descent m', fmt(loss, 0)]] });
      addHistory('Elevation profile', 'Drawn line', { samples: n + 1, zoom: z }, `${fmt(len, 2)} km`);
    }),
  });
}

// ------------------------------------------------------------------ DEM analysis
const R = 6378137;
const dem = { product: 'slope', zoom: 'auto', azimuth: 315, altitude: 45 };
export function openDEMAnalysis() {
  openPanel('Terrain Analysis', h('div', null,
    helpBlock({
      description: 'Reads elevation tiles for the current view (or AOI bounds), mosaics them on a Web Mercator grid and computes terrain derivatives with Horn\'s 3×3 method. Pixel spacing is corrected by cos(latitude) to true ground distance.',
      formula: 'slope = atan(√(dz/dx² + dz/dy²))   aspect = atan2(dz/dy, −dz/dx)   hillshade = 255·(cos Zs cos S + sin Zs sin S cos(Az − A))   TRI = mean |z − zᵢ|',
      output: 'Float32 raster (m, degrees or index) in EPSG:3857, stats, histogram, GeoTIFF.',
      limits: 'Source DEM resolution varies by region (≈30 m SRTM on most land). Derivatives from resampled tiles are smoother than native-resolution DEMs.',
    }),
    field('Product', select([{ value: 'elevation', label: 'Elevation (m)' }, { value: 'slope', label: 'Slope (degrees)' }, { value: 'aspect', label: 'Aspect (degrees from north)' }, { value: 'hillshade', label: 'Hillshade' }, { value: 'tri', label: 'Terrain Ruggedness Index' }], dem.product, (v) => { dem.product = v; })),
    field('Tile zoom', select([{ value: 'auto', label: 'Auto (≤ 16 tiles)' }, ...[8, 9, 10, 11, 12, 13, 14].map((z) => ({ value: z, label: `z${z} (~${fmt(156543 / 2 ** z, 0)} m px at equator)` }))], dem.zoom, (v) => { dem.zoom = v; })),
    row(field('Sun azimuth °', num(dem.azimuth, { onchange: (e) => { dem.azimuth = +e.target.value; } })), field('Sun altitude °', num(dem.altitude, { onchange: (e) => { dem.altitude = +e.target.value; } }))),
    h('p', { class: 'small' }, state.aoi ? 'Extent: AOI bounding box.' : 'Extent: current map view.'),
    row(btn('Run terrain analysis', runDEM, 'btn primary wide')),
    h('div', { class: 'results', id: 'dem-results' })));
}

async function readDEM(bbox, zoomSel) {
  let z = zoomSel === 'auto' ? 14 : +zoomSel;
  const tiles = (zz) => { const x0 = Math.floor(lon2x(bbox[0], zz)), x1 = Math.floor(lon2x(bbox[2], zz)), y0 = Math.floor(lat2y(bbox[3], zz)), y1 = Math.floor(lat2y(bbox[1], zz)); return { x0, x1, y0, y1, n: (x1 - x0 + 1) * (y1 - y0 + 1) }; };
  if (zoomSel === 'auto') while (z > 2 && tiles(z).n > 16) z--;
  const t = tiles(z);
  if (t.n > 64) throw new Error(`The extent needs ${t.n} tiles at z${z}. Zoom in or choose a lower tile zoom.`);
  const W = (t.x1 - t.x0 + 1) * 256, H = (t.y1 - t.y0 + 1) * 256;
  const mos = new Float32Array(W * H);
  await Promise.all(Array.from({ length: t.n }, async (_, k) => {
    const tx = t.x0 + (k % (t.x1 - t.x0 + 1)), ty = t.y0 + Math.floor(k / (t.x1 - t.x0 + 1));
    const e = await loadTile(z, tx, ty);
    const ox = (tx - t.x0) * 256, oy = (ty - t.y0) * 256;
    for (let r = 0; r < 256; r++) mos.set(e.subarray(r * 256, r * 256 + 256), (oy + r) * W + ox);
  }));
  // crop to bbox
  const px = (lon) => Math.round((lon2x(lon, z) - t.x0) * 256), py = (lat) => Math.round((lat2y(lat, z) - t.y0) * 256);
  const cx0 = Math.max(0, px(bbox[0])), cx1 = Math.min(W, px(bbox[2])), cy0 = Math.max(0, py(bbox[3])), cy1 = Math.min(H, py(bbox[1]));
  const w = cx1 - cx0, hh = cy1 - cy0;
  if (w < 3 || hh < 3) throw new Error('The extent is too small for terrain analysis at this zoom.');
  const out = new Float32Array(w * hh);
  for (let r = 0; r < hh; r++) out.set(mos.subarray((cy0 + r) * W + cx0, (cy0 + r) * W + cx0 + w), r * w);
  const res = (2 * Math.PI * R) / (256 * 2 ** z);
  const mx = (gx) => (gx / (256 * 2 ** z)) * 2 * Math.PI * R - Math.PI * R;
  const my = (gy) => Math.PI * R - (gy / (256 * 2 ** z)) * 2 * Math.PI * R;
  const gx0 = t.x0 * 256 + cx0, gy0 = t.y0 * 256 + cy0;
  const grid = { crs: 'EPSG:3857', epsg: 3857, bbox: [mx(gx0), my(gy0 + hh), mx(gx0 + w), my(gy0)], width: w, height: hh, nativeRes: res };
  return { grid, z: out, zoom: z, res };
}

export function terrainDerivative(zArr, W, H, cellX, cellY, product, az = 315, alt = 45) {
  const out = new Float32Array(W * H).fill(NaN);
  const zen = ((90 - alt) * Math.PI) / 180, azr = (((360 - az + 90) % 360) * Math.PI) / 180;
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      const a = zArr[i - W - 1], b = zArr[i - W], c = zArr[i - W + 1], d = zArr[i - 1], e = zArr[i], f = zArr[i + 1], g = zArr[i + W - 1], hh = zArr[i + W], k = zArr[i + W + 1];
      if (product === 'tri') { out[i] = (Math.abs(a - e) + Math.abs(b - e) + Math.abs(c - e) + Math.abs(d - e) + Math.abs(f - e) + Math.abs(g - e) + Math.abs(hh - e) + Math.abs(k - e)) / 8; continue; }
      const dzdx = ((c + 2 * f + k) - (a + 2 * d + g)) / (8 * cellX);
      const dzdy = ((g + 2 * hh + k) - (a + 2 * b + c)) / (8 * cellY);
      const slope = Math.atan(Math.hypot(dzdx, dzdy));
      if (product === 'slope') out[i] = (slope * 180) / Math.PI;
      else if (product === 'aspect') {
        if (dzdx === 0 && dzdy === 0) { out[i] = -1; continue; }
        let asp = (Math.atan2(dzdy, -dzdx) * 180) / Math.PI; // math angle
        asp = (90 - asp + 360) % 360; // compass: 0 = north
        out[i] = asp;
      } else if (product === 'hillshade') {
        const aspR = Math.atan2(dzdy, -dzdx);
        out[i] = Math.max(0, 255 * (Math.cos(zen) * Math.cos(slope) + Math.sin(zen) * Math.sin(slope) * Math.cos(azr - aspR)));
      }
    }
  }
  return out;
}

function runDEM() {
  return runTask('Terrain analysis', async () => {
    const bbox = state.aoi ? turf.bbox(state.aoi) : viewBBox();
    const d = await readDEM(bbox, dem.zoom);
    const { grid } = d;
    const lat = (bbox[1] + bbox[3]) / 2;
    const ground = d.res * Math.cos((lat * Math.PI) / 180);
    const arr = dem.product === 'elevation' ? d.z : terrainDerivative(d.z, grid.width, grid.height, ground, ground, dem.product, dem.azimuth, dem.altitude);
    const spec = {
      elevation: { band: 'elevation_m', ramp: 'terrain', unit: 'm' }, slope: { band: 'slope_deg', ramp: 'magma', unit: '°', min: 0, max: 45 },
      aspect: { band: 'aspect_deg', ramp: 'viridis', unit: '°', min: 0, max: 360 }, hillshade: { band: 'hillshade', ramp: 'gray', unit: '', min: 0, max: 255 },
      tri: { band: 'TRI_m', ramp: 'magma', unit: 'm' },
    }[dem.product];
    const st = computeStats(arr, grid);
    const layer = addRasterLayer({
      name: `${dem.product[0].toUpperCase()}${dem.product.slice(1)} (DEM z${d.zoom})`, grid, bands: { [spec.band]: arr },
      render: { mode: 'single', band: spec.band, ramp: spec.ramp, min: spec.min ?? st.p2, max: spec.max ?? st.p98 },
      meta: { kind: 'Analysis product (terrain)', source: TERRAIN.attribution, method: 'Horn (1981) 3×3', groundPixel: `${fmt(ground, 1)} m`, tileZoom: d.zoom, units: spec.unit },
    });
    layer.meta.unit = spec.unit;
    document.getElementById('dem-results')?.prepend(resultBlock({ title: layer.name, layer, arr, stats: st, unit: spec.unit, histRange: [spec.min ?? st.min, spec.max ?? st.max], color: '#8c6d31', notes: [`Ground pixel ≈ ${fmt(ground, 1)} m at latitude ${fmt(lat, 2)}°.`] }));
    addHistory('Terrain analysis', 'AWS Terrain Tiles', { product: dem.product, zoom: d.zoom }, layer.name, layer.id);
  });
}
