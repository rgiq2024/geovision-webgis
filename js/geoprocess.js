// Geoprocessing toolbox (v2.2): geometry tools, sampling, spatial statistics,
// interpolation surfaces and contours. Declared in the same format as the
// analysis TOOLS so forms, menu entries and the command palette are generated.
// Raster-producing tools return { raster: { name, grid, bands, render } }.
import { viewBBox, state } from './map.js';
import { toast, download, slug } from './util.js';
import { ensureProj, sampledPercentiles, lonLatToPixel } from './raster.js';
import { clipRaster, clipGeometries } from './clipimg.js';
import { utmZone } from './mapmenu.js';

const fc = (features) => ({ type: 'FeatureCollection', features });
const clean = (p) => { const o = { ...(p || {}) }; delete o._fid; return o; };
const isPoly = (f) => /Polygon/.test(f.geometry?.type);
const isLine = (f) => /LineString/.test(f.geometry?.type);
const isPoint = (f) => /Point/.test(f.geometry?.type);
const hasType = (l, re) => l.meta.geometryTypes.some((t) => re.test(t));
const safe = (fn, fb = null) => { try { return fn(); } catch { return fb; } };
const pointsOf = (l) => l.geojson.features.flatMap((f) => (isPoint(f) ? turf.flatten(f).features.map((p) => ({ ...p, properties: clean(f.properties) })) : []));
const centroidsOf = (l) => l.geojson.features.map((f) => ({ ...turf.centroid(f), properties: clean(f.properties) }));
const numVal = (v) => (v === null || v === '' || v === undefined ? NaN : +v);
const R = 6378137;
const fmtN = (v) => Math.round(v).toLocaleString('en-US').replace(/,/g, ' ');
const toM = ([lng, lat]) => [(lng * Math.PI / 180) * R, Math.log(Math.tan(Math.PI / 4 + (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 360)) * R];
const UNITS = [{ value: 'meters', label: 'meters' }, { value: 'kilometers', label: 'kilometers' }];
const RAMP_OPTS = ['heat', 'magma', 'viridis', 'water', 'ndvi', 'terrain', 'diverging'].map((v) => ({ value: v, label: v }));
const POINTS = (l) => hasType(l, /Point/);
const POLYS = (l) => hasType(l, /Polygon/);
const LINES = (l) => hasType(l, /Line/);


// ---- v2.5 helpers: extents, local metric CRS, raster sampling
function extentOf(src, a) {
  if (src === 'layer' && a) return a.meta.bbox;
  if (src === 'aoi') { if (!state.aoi) throw new Error('No area of interest — draw one first.'); return turf.bbox(state.aoi); }
  return viewBBox();
}
function localUTM(b) {
  const lng = (b[0] + b[2]) / 2, lat = (b[1] + b[3]) / 2, z = utmZone(lng, lat);
  const def = `+proj=utm +zone=${z}${lat < 0 ? ' +south' : ''} +datum=WGS84 +units=m +no_defs`;
  return { fwd: (c) => proj4('EPSG:4326', def, c), inv: (c) => proj4(def, 'EPSG:4326', c), epsg: (lat < 0 ? 32700 : 32600) + z };
}
const colName = (i) => { let s = ''; i += 1; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
function sampleRaster(r, band, lng, lat, bilinear) {
  const g = r.grid, arr = r.bands[band];
  if (!bilinear) { const p = lonLatToPixel(g, lng, lat); if (!p) return null; const v = arr[p.i]; return v === v ? v : null; }
  const [x, y] = proj4('EPSG:4326', g.crs, [lng, lat]);
  const fx = ((x - g.bbox[0]) / (g.bbox[2] - g.bbox[0])) * g.width - 0.5, fy = ((g.bbox[3] - y) / (g.bbox[3] - g.bbox[1])) * g.height - 0.5;
  const x0 = Math.floor(fx), y0 = Math.floor(fy), dx = fx - x0, dy = fy - y0;
  const at = (c, rr) => (c < 0 || rr < 0 || c >= g.width || rr >= g.height ? NaN : arr[rr * g.width + c]);
  const v = [at(x0, y0), at(x0 + 1, y0), at(x0, y0 + 1), at(x0 + 1, y0 + 1)];
  const w = [(1 - dx) * (1 - dy), dx * (1 - dy), (1 - dx) * dy, dx * dy];
  let s = 0, ws = 0;
  v.forEach((q, i) => { if (q === q) { s += q * w[i]; ws += w[i]; } });
  return ws > 0 ? s / ws : null;
}
const EXTENT_OPTS = [{ value: 'view', label: 'Current map view' }, { value: 'aoi', label: 'Area of interest' }, { value: 'layer', label: 'Extent of a layer' }];
const MASK_OPTS = [{ value: 'aoi', label: 'Area of interest' }, { value: 'selected', label: 'Selected polygon features' }, { value: 'layer', label: 'All polygons of the mask layer' }, { value: 'view', label: 'Current map view' }];

function rasterOut(name, bbox, W, H, values, ramp, meta = {}, unit = '') {
  const [lo, hi] = sampledPercentiles(values, 0.01, 0.99);
  return { raster: { name, grid: { crs: 'EPSG:3857', epsg: 3857, bbox, width: W, height: H }, bands: { value: values }, render: { mode: 'single', band: 'value', ramp, min: lo, max: hi > lo ? hi : lo + 1 }, meta: { kind: 'Analysis product (raster surface)', unit, ...meta } } };
}
function mercGrid(ptsM, padM, cells) {
  const xs = ptsM.map((p) => p[0]), ys = ptsM.map((p) => p[1]);
  const b = [Math.min(...xs) - padM, Math.min(...ys) - padM, Math.max(...xs) + padM, Math.max(...ys) + padM];
  const span = Math.max(b[2] - b[0], b[3] - b[1]) || 1;
  const cs = span / Math.max(16, Math.min(1500, cells));
  const W = Math.max(2, Math.ceil((b[2] - b[0]) / cs)), H = Math.max(2, Math.ceil((b[3] - b[1]) / cs));
  return { bbox: [b[0], b[3] - H * cs, b[0] + W * cs, b[3]], W, H, cs };
}
function normalCdf(z) { // Abramowitz–Stegun
  const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}
function reprojectCoords(c, f) { return typeof c[0] === 'number' ? f(c) : c.map((x) => reprojectCoords(x, f)); }

/** Marching-squares contour lines from a grid (row 0 = north). Returns arrays of [x,y] in pixel-centre space. */
export function marchingSquares(vals, W, H, level) {
  const at = (r, c) => vals[r * W + c];
  const segs = [];
  const key = (e) => e.join(':');
  const pt = (e) => {
    const [t, r, c] = e;
    if (t === 'h') { const a = at(r, c), b = at(r, c + 1); const f = (level - a) / (b - a); return [c + f + 0.5, r + 0.5]; }
    const a = at(r, c), b = at(r + 1, c); const f = (level - a) / (b - a); return [c + 0.5, r + f + 0.5];
  };
  for (let r = 0; r < H - 1; r++) {
    for (let c = 0; c < W - 1; c++) {
      const tl = at(r, c), tr = at(r, c + 1), br = at(r + 1, c + 1), bl = at(r + 1, c);
      if (tl !== tl || tr !== tr || br !== br || bl !== bl) continue;
      const idx = (tl >= level ? 8 : 0) | (tr >= level ? 4 : 0) | (br >= level ? 2 : 0) | (bl >= level ? 1 : 0);
      if (idx === 0 || idx === 15) continue;
      const T = ['h', r, c], B = ['h', r + 1, c], L = ['v', r, c], Rr = ['v', r, c + 1];
      const centre = (tl + tr + br + bl) / 4 >= level;
      const table = {
        1: [[L, B]], 2: [[B, Rr]], 3: [[L, Rr]], 4: [[T, Rr]], 5: centre ? [[L, T], [B, Rr]] : [[L, B], [T, Rr]], 6: [[T, B]], 7: [[L, T]],
        8: [[L, T]], 9: [[T, B]], 10: centre ? [[T, Rr], [L, B]] : [[L, T], [B, Rr]], 11: [[T, Rr]], 12: [[L, Rr]], 13: [[B, Rr]], 14: [[L, B]],
      };
      for (const [a, b] of table[idx]) segs.push([a, b]);
    }
  }
  // chain segments into polylines via shared edge keys
  const adj = new Map();
  segs.forEach((s, i) => { for (const e of s) { const k = key(e); if (!adj.has(k)) adj.set(k, []); adj.get(k).push(i); } });
  const used = new Uint8Array(segs.length);
  const lines = [];
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const chain = [segs[i][0], segs[i][1]];
    for (const dir of [1, 0]) {
      let cur = dir ? chain[chain.length - 1] : chain[0];
      for (;;) {
        const next = (adj.get(key(cur)) || []).find((j) => !used[j]);
        if (next === undefined) break;
        used[next] = 1;
        const s = segs[next];
        const other = key(s[0]) === key(cur) ? s[1] : s[0];
        if (dir) chain.push(other); else chain.unshift(other);
        cur = other;
      }
    }
    lines.push(chain.map(pt));
  }
  return lines;
}

// ------------------------------------------------------------------ tool declarations
export const GP_TOOLS = [
  // ---------------- geometry
  { id: 'explode', name: 'Multipart to singlepart (explode)', menu: 'Geoprocessing', section: 'geom', group: 'Geometry', keywords: 'explode multipart singlepart split parts',
    help: { description: 'Splits multipart features (MultiPolygon, MultiLineString, MultiPoint) into one feature per part. Attributes are copied to every part.', output: 'Layer of single-part features with part_no.' },
    params: [{ key: 'a', label: 'Input layer', type: 'layer' }],
    run: ({ a }) => ({ features: a.geojson.features.flatMap((f) => turf.flatten(f).features.map((p, i) => ({ ...p, properties: { ...clean(f.properties), part_no: i + 1 } }))), name: `${a.name} singlepart` }) },
  { id: 'poly-to-line', name: 'Polygons to lines', menu: 'Geoprocessing', section: 'geom', group: 'Geometry', keywords: 'boundary outline convert',
    help: { description: 'Converts polygon boundaries (outer and inner rings) to lines.', output: 'Line layer.' },
    params: [{ key: 'a', label: 'Polygons', type: 'layer', filter: POLYS }],
    run: ({ a }) => ({ features: a.geojson.features.filter(isPoly).flatMap((f) => turf.flatten(f).features.map((p) => ({ ...turf.polygonToLine(p), properties: clean(f.properties) }))), name: `${a.name} boundaries` }) },
  { id: 'line-to-poly', name: 'Lines to polygons', menu: 'Geoprocessing', section: 'geom', group: 'Geometry', keywords: 'close ring convert',
    help: { description: 'Turns each line into a polygon (the line is closed automatically if its ends don\'t meet).', output: 'Polygon layer.', limits: 'Self-crossing lines give invalid polygons.' },
    params: [{ key: 'a', label: 'Lines', type: 'layer', filter: LINES }],
    run: ({ a }) => ({ features: a.geojson.features.filter(isLine).flatMap((f) => turf.flatten(f).features.filter((l) => l.geometry.coordinates.length >= 3).map((l) => ({ ...turf.lineToPolygon(l, { autoComplete: true }), properties: clean(f.properties) }))), name: `${a.name} polygons` }) },
  { id: 'polygonize', name: 'Polygonize (lines → enclosed areas)', menu: 'Geoprocessing', section: 'geom', group: 'Geometry', keywords: 'polygonize faces network enclosed',
    help: { description: 'Builds polygons from every area completely enclosed by a set of lines (e.g. a street network or field boundaries).', output: 'Polygon layer with area_ha.', limits: 'Lines must be noded (touch at their ends).' },
    params: [{ key: 'a', label: 'Lines', type: 'layer', filter: LINES }],
    run: ({ a }) => {
      const lines = fc(a.geojson.features.filter(isLine).flatMap((f) => turf.flatten(f).features).map((l) => ({ type: 'Feature', properties: {}, geometry: l.geometry })));
      const out = turf.polygonize(lines).features;
      out.forEach((f, i) => { f.properties = { poly_id: i + 1, area_ha: +(turf.area(f) / 1e4).toFixed(3) }; });
      return { features: out, name: `${a.name} polygonized` };
    } },
  { id: 'smooth', name: 'Smooth lines / polygons', menu: 'Geoprocessing', section: 'geom', group: 'Geometry', keywords: 'bezier spline smooth generalize curve',
    help: { description: 'Smooths lines with a Bézier spline and polygons with Chaikin corner cutting.', output: 'Smoothed copy of the layer.' },
    params: [{ key: 'a', label: 'Lines or polygons', type: 'layer', filter: (l) => hasType(l, /Line|Polygon/) }, { key: 'iter', label: 'Strength (polygon iterations 1–5)', type: 'num', def: 3 }],
    run: ({ a, iter }) => ({ features: a.geojson.features.flatMap((f) => {
      if (isLine(f)) return turf.flatten(f).features.map((l) => ({ ...safe(() => turf.bezierSpline(l, { resolution: 10000, sharpness: 0.85 }), l), properties: clean(f.properties) }));
      if (isPoly(f)) return turf.flatten(f).features.map((p) => ({ ...safe(() => turf.polygonSmooth(p, { iterations: Math.max(1, Math.min(5, iter | 0)) }).features[0], p), properties: clean(f.properties) }));
      return [];
    }), name: `${a.name} smoothed` }) },
  { id: 'concave', name: 'Concave hull', menu: 'Geoprocessing', section: 'geom', group: 'Geometry', keywords: 'alpha shape footprint outline',
    help: { description: 'A “shrink-wrapped” outline around points: edges longer than the maximum edge length are removed.', output: 'Polygon layer.', limits: 'If the result is empty, increase the maximum edge length.' },
    params: [{ key: 'a', label: 'Points (or any layer: vertices are used)', type: 'layer' }, { key: 'maxEdge', label: 'Max edge length (km, 0 = automatic)', type: 'num', def: 0 }],
    run: ({ a, maxEdge }) => {
      const pts = fc(a.geojson.features.flatMap((f) => turf.explode(f).features));
      if (pts.features.length < 3) throw new Error('At least three points / vertices are needed.');
      let edge = maxEdge;
      if (!(edge > 0)) { // automatic: start from 3 × the largest nearest-neighbour gap, grow until a single hull forms
        const P = pts.features.slice(0, 800);
        edge = 3 * Math.max(...P.map((p, i) => Math.min(...P.filter((_, j) => j !== i).map((q) => turf.distance(p, q))))) || 1;
      }
      let hull = null;
      for (let k = 0; k < 12 && !hull; k++) { hull = safe(() => turf.concave(pts, { maxEdge: edge, units: 'kilometers' })); if (!hull) { if (maxEdge > 0) break; edge *= 1.6; } }
      if (!hull) throw new Error('No hull — increase the maximum edge length (or use 0 for automatic).');
      maxEdge = +edge.toFixed(3);
      hull.properties = { area_km2: +(turf.area(hull) / 1e6).toFixed(3), max_edge_km: maxEdge };
      return { features: [hull], name: `${a.name} concave hull` };
    } },
  { id: 'multi-buffer', name: 'Multi-ring buffer', menu: 'Geoprocessing', section: 'geom', group: 'Geometry', keywords: 'rings zones distance bands',
    help: { description: 'Concentric, non-overlapping buffer rings at several distances (e.g. 100, 250, 500 m) around all features.', output: 'Ring polygons with dist_from / dist_to.' },
    params: [{ key: 'a', label: 'Input layer', type: 'layer' }, { key: 'dists', label: 'Distances (comma-separated)', type: 'text', def: '100, 250, 500' }, { key: 'units', label: 'Units', type: 'select', options: UNITS, def: 'meters' }],
    run: ({ a, dists, units }) => {
      const ds = String(dists).split(/[,; ]+/).map(Number).filter((d) => d > 0).sort((x, y) => x - y);
      if (!ds.length) throw new Error('Enter at least one positive distance.');
      let prev = null, from = 0;
      const out = [];
      for (const d of ds) {
        const parts = a.geojson.features.map((f) => safe(() => turf.buffer(f, d, { units, steps: 24 }))).filter((f) => f?.geometry).flatMap((f) => turf.flatten(f).features);
        const u = parts.length > 1 ? turf.union(fc(parts)) : parts[0];
        if (!u) continue;
        const ring = prev ? safe(() => turf.difference(fc([u, prev]))) : u;
        if (ring) out.push({ ...ring, properties: { dist_from: from, dist_to: d, units } });
        prev = u; from = d;
      }
      return { features: out, name: `${a.name} rings ${ds.join('/')} ${units}` };
    } },
  { id: 'points-along', name: 'Points along lines', menu: 'Geoprocessing', section: 'geom', group: 'Geometry', keywords: 'chainage interval stations sample along',
    help: { description: 'Places points at a fixed interval along every line (chainage), including the start and end.', output: 'Point layer with line_fid and dist_m.' },
    params: [{ key: 'a', label: 'Lines', type: 'layer', filter: LINES }, { key: 'step', label: 'Interval (m)', type: 'num', def: 500 }],
    run: ({ a, step }) => {
      if (!(step > 0)) throw new Error('Interval must be positive.');
      const out = [];
      for (const f of a.geojson.features.filter(isLine)) for (const l of turf.flatten(f).features) {
        const len = turf.length(l, { units: 'meters' });
        if (len / step > 20000) throw new Error('More than 20 000 points per line — increase the interval.');
        for (let d = 0; d <= len + 1e-6; d += step) out.push({ ...turf.along(l, Math.min(d, len), { units: 'meters' }), properties: { line_fid: f.properties._fid, dist_m: +Math.min(d, len).toFixed(2) } });
        if (len % step > 1e-6) out.push({ ...turf.along(l, len, { units: 'meters' }), properties: { line_fid: f.properties._fid, dist_m: +len.toFixed(2) } });
      }
      return { features: out, name: `${a.name} points every ${step} m` };
    } },
  { id: 'split-lines', name: 'Split lines into segments', menu: 'Geoprocessing', section: 'geom', group: 'Geometry', keywords: 'chunk segment divide length',
    help: { description: 'Cuts lines into pieces of a fixed length (the last piece may be shorter).', output: 'Line layer with seg_no and length_m.' },
    params: [{ key: 'a', label: 'Lines', type: 'layer', filter: LINES }, { key: 'len', label: 'Segment length (m)', type: 'num', def: 1000 }],
    run: ({ a, len }) => ({ features: a.geojson.features.filter(isLine).flatMap((f) => turf.lineChunk(f, len, { units: 'meters' }).features.map((s, i) => ({ ...s, properties: { ...clean(f.properties), seg_no: i + 1, length_m: +turf.length(s, { units: 'meters' }).toFixed(2) } }))), name: `${a.name} ${len} m segments` }) },
  { id: 'transform', name: 'Move / rotate / scale features', menu: 'Geoprocessing', section: 'geom', group: 'Geometry', keywords: 'translate rotate scale shift affine',
    help: { description: 'Shifts features by a distance and direction, rotates them about their centroid and/or scales them.', output: 'Transformed copy.' },
    params: [{ key: 'a', label: 'Input layer', type: 'layer' }, { key: 'dist', label: 'Move distance (m)', type: 'num', def: 0 }, { key: 'dir', label: 'Move direction (° from north)', type: 'num', def: 90 }, { key: 'angle', label: 'Rotate (°, clockwise)', type: 'num', def: 0 }, { key: 'scale', label: 'Scale factor', type: 'num', def: 1 }],
    run: ({ a, dist, dir, angle, scale }) => ({ features: a.geojson.features.map((f) => {
      let g = JSON.parse(JSON.stringify(f));
      if (angle) g = turf.transformRotate(g, angle);
      if (scale && scale !== 1) g = turf.transformScale(g, scale);
      if (dist) g = turf.transformTranslate(g, dist, dir, { units: 'meters' });
      return { ...g, properties: clean(f.properties) };
    }), name: `${a.name} transformed` }) },
  { id: 'reproject', name: 'Reproject & export (EPSG)', menu: 'Geoprocessing', section: 'geom', group: 'Data management', keywords: 'reproject crs epsg utm projection export transform',
    help: { description: 'Writes the layer as GeoJSON in another coordinate reference system (e.g. UTM 43N = 32643). Definitions for other EPSG codes are fetched from epsg.io.', output: 'Downloaded .geojson file (the map layer stays in WGS84).' },
    params: [{ key: 'a', label: 'Layer', type: 'layer' }, { key: 'epsg', label: 'Target EPSG code', type: 'num', def: 32643 }, { key: 'dec', label: 'Decimal places', type: 'num', def: 3 }],
    run: async ({ a, epsg, dec }) => {
      const crs = await ensureProj(epsg | 0);
      const f = (c) => proj4('EPSG:4326', crs, c).map((v) => +v.toFixed(Math.max(0, Math.min(12, dec | 0))));
      const out = { type: 'FeatureCollection', crs: { type: 'name', properties: { name: `urn:ogc:def:crs:EPSG::${epsg | 0}` } }, features: a.geojson.features.map((x) => ({ type: 'Feature', properties: clean(x.properties), geometry: { ...x.geometry, coordinates: reprojectCoords(x.geometry.coordinates, f) } })) };
      download(`${slug(a.name)}_epsg${epsg | 0}.geojson`, JSON.stringify(out), 'application/geo+json');
      return { message: `“${a.name}” exported in EPSG:${epsg | 0} (${a.geojson.features.length} features).` };
    } },
  // ---------------- sampling
  { id: 'random-points', name: 'Random points in polygons', menu: 'Geoprocessing', section: 'sample', group: 'Sampling', keywords: 'random sample survey points',
    help: { description: 'Generates random points inside each polygon (stratified sampling), e.g. for field survey or accuracy assessment.', output: 'Point layer with poly_fid.' },
    params: [{ key: 'a', label: 'Polygons', type: 'layer', filter: POLYS }, { key: 'n', label: 'Points per polygon', type: 'num', def: 10 }, { key: 'minDist', label: 'Minimum spacing (m, 0 = none)', type: 'num', def: 0 }],
    run: ({ a, n, minDist }) => {
      const out = [];
      for (const f of a.geojson.features.filter(isPoly)) {
        const b = turf.bbox(f), got = [];
        let tries = 0;
        while (got.length < n && tries < n * 400) {
          tries++;
          const p = turf.randomPoint(1, { bbox: b }).features[0];
          if (!turf.booleanPointInPolygon(p, f)) continue;
          if (minDist > 0 && got.some((q) => turf.distance(p, q, { units: 'meters' }) < minDist)) continue;
          got.push(p);
        }
        got.forEach((p, i) => out.push({ ...p, properties: { poly_fid: f.properties._fid, sample_id: i + 1 } }));
      }
      return { features: out, name: `${a.name} random points` };
    } },
  { id: 'point-grid', name: 'Regular point grid', menu: 'Geoprocessing', section: 'sample', group: 'Sampling', keywords: 'systematic sample grid points lattice',
    help: { description: 'A regular grid of points over a layer extent (or the current view), optionally kept only inside the layer\'s polygons.', output: 'Point layer.' },
    params: [{ key: 'a', label: 'Extent / mask layer', type: 'layer', optional: true }, { key: 'size', label: 'Spacing (km)', type: 'num', def: 1 }, { key: 'mask', label: 'Keep only points inside polygons', type: 'check', def: true }],
    run: ({ a, size, mask }) => {
      const b = a ? a.meta.bbox : viewBBox();
      if (turf.area(turf.bboxPolygon(b)) / 1e6 / (size * size) > 50000) throw new Error('More than 50 000 points — increase the spacing.');
      const polys = a && mask ? a.geojson.features.filter(isPoly) : [];
      const g = turf.pointGrid(b, size, { units: 'kilometers' }).features.filter((p) => !polys.length || polys.some((q) => turf.booleanPointInPolygon(p, q)));
      g.forEach((p, i) => { p.properties = { pt_id: i + 1 }; });
      return { features: g, name: `Point grid ${size} km` };
    } },
  // ---------------- spatial statistics
  { id: 'mean-center', name: 'Mean & median centre', menu: 'Geoprocessing', section: 'stats', group: 'Spatial statistics', keywords: 'central tendency centroid weighted mean center median',
    help: { description: 'The (optionally weighted) mean centre and median centre of features — overall or per category.', output: 'Point layer (type = mean / median).' },
    params: [{ key: 'a', label: 'Input layer', type: 'layer' }, { key: 'w', label: 'Weight field (optional)', type: 'field', of: 'a', optional: true }, { key: 'g', label: 'Group by (optional)', type: 'field', of: 'a', optional: true }],
    run: ({ a, w, g }) => {
      const pts = centroidsOf(a);
      const groups = new Map();
      for (const p of pts) { const k = g ? String(p.properties[g] ?? '(empty)') : 'all'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); }
      const out = [];
      for (const [k, ps] of groups) {
        const opt = w ? { weight: w } : {};
        out.push({ ...turf.centerMean(fc(ps), opt), properties: { type: 'mean', group: k, n: ps.length } });
        if (ps.length > 2) out.push({ ...turf.centerMedian(fc(ps), opt), properties: { type: 'median', group: k, n: ps.length } });
      }
      return { features: out, name: `${a.name} centres` };
    } },
  { id: 'sde', name: 'Standard deviational ellipse', menu: 'Geoprocessing', section: 'stats', group: 'Spatial statistics', keywords: 'directional distribution ellipse dispersion trend',
    help: { description: 'Summarises the spread and orientation of points with a 1-standard-deviation ellipse (optionally weighted, per category).', output: 'Polygon layer with axes and angle.' },
    params: [{ key: 'a', label: 'Points', type: 'layer', filter: POINTS }, { key: 'w', label: 'Weight field (optional)', type: 'field', of: 'a', optional: true }, { key: 'g', label: 'Group by (optional)', type: 'field', of: 'a', optional: true }],
    run: ({ a, w, g }) => {
      const groups = new Map();
      for (const p of pointsOf(a)) { const k = g ? String(p.properties[g] ?? '(empty)') : 'all'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); }
      const out = [];
      for (const [k, ps] of groups) {
        if (ps.length < 3) continue;
        const e = turf.standardDeviationalEllipse(fc(ps), { weight: w || undefined, steps: 72 });
        const sp = e.properties.standardDeviationalEllipse || {};
        out.push({ ...e, properties: { group: k, n: ps.length, semi_x_km: +(sp.semiMajorAxis * 111.32).toFixed(2), semi_y_km: +(sp.semiMinorAxis * 111.32).toFixed(2), angle_deg: +(+sp.angle).toFixed(1), pct_inside: +(+sp.percentageWithinEllipse).toFixed(1) } });
      }
      if (!out.length) throw new Error('At least three points (per group) are needed.');
      return { features: out, name: `${a.name} SDE` };
    } },
  { id: 'nni', name: 'Average nearest neighbour (clustering test)', menu: 'Geoprocessing', section: 'stats', group: 'Spatial statistics', keywords: 'nearest neighbor index nni clustered dispersed random pattern',
    help: { description: 'Compares the observed mean nearest-neighbour distance with that of a random pattern over the layer extent. NNI < 1 = clustered, > 1 = dispersed.', output: 'Statistics table.' },
    params: [{ key: 'a', label: 'Points', type: 'layer', filter: POINTS }],
    run: ({ a }) => {
      const pts = fc(pointsOf(a));
      if (pts.features.length < 3) throw new Error('At least three points are needed.');
      const r = turf.nearestNeighborAnalysis(pts, { units: 'kilometers' }).properties.nearestNeighborAnalysis;
      const z = r.zScore, p = 2 * (1 - normalCdf(Math.abs(z)));
      const verdict = p > 0.05 ? 'random (not significant)' : r.nearestNeighborIndex < 1 ? 'CLUSTERED' : 'DISPERSED';
      return { message: `Pattern is ${verdict} — NNI ${r.nearestNeighborIndex.toFixed(3)}, z = ${z.toFixed(2)}, p = ${p.toExponential(2)}.`,
        table: [['Statistic', 'Value'], ['Points', r.numberOfPoints], ['Observed mean distance (km)', r.observedMeanDistance], ['Expected mean distance (km)', r.expectedMeanDistance], ['Nearest neighbour index', r.nearestNeighborIndex], ['z-score', z], ['p-value', p]] };
    } },
  { id: 'moran', name: 'Global Moran\'s I (autocorrelation)', menu: 'Geoprocessing', section: 'stats', group: 'Spatial statistics', keywords: 'moran autocorrelation spatial pattern',
    help: { description: 'Tests whether similar values of a field cluster in space (inverse-distance weights).', output: 'Statistics table.' },
    params: [{ key: 'a', label: 'Layer', type: 'layer' }, { key: 'f', label: 'Numeric field', type: 'field', of: 'a' }],
    run: ({ a, f }) => {
      const pts = centroidsOf(a).filter((p) => Number.isFinite(numVal(p.properties[f])));
      if (pts.length < 5) throw new Error('At least five features with numeric values are needed.');
      pts.forEach((p) => { p.properties[f] = +p.properties[f]; });
      const r = turf.moranIndex(fc(pts), { inputField: f });
      const p = 2 * (1 - normalCdf(Math.abs(r.zNorm)));
      return { message: `Moran's I = ${r.moranIndex.toFixed(4)} (expected ${r.expectedMoranIndex.toFixed(4)}), z = ${r.zNorm.toFixed(2)}, p = ${p.toExponential(2)} — ${p > 0.05 ? 'no significant autocorrelation' : r.moranIndex > r.expectedMoranIndex ? 'similar values cluster' : 'values are dispersed'}.`,
        table: [['Statistic', 'Value'], ["Moran's I", r.moranIndex], ['Expected I', r.expectedMoranIndex], ['Std. deviation', r.stdNorm], ['z-score', r.zNorm], ['p-value', p]] };
    } },
  { id: 'hotspot', name: 'Hot spot analysis (Getis-Ord Gi*)', menu: 'Geoprocessing', section: 'stats', group: 'Spatial statistics', keywords: 'hotspot coldspot getis ord gi cluster significance',
    help: { description: 'Finds statistically significant clusters of high values (hot spots) and low values (cold spots) of a field, using a fixed distance band.', output: 'Copy of the layer with gi_z, gi_p and gi_class, styled red–blue.', limits: 'Up to 4 000 features. Choose a distance band so every feature has a few neighbours.' },
    params: [{ key: 'a', label: 'Layer', type: 'layer' }, { key: 'f', label: 'Numeric field', type: 'field', of: 'a' }, { key: 'band', label: 'Distance band (km)', type: 'num', def: 5 }],
    run: ({ a, f, band }) => {
      const feats = a.geojson.features.filter((x) => Number.isFinite(numVal(x.properties[f])));
      const n = feats.length;
      if (n < 8) throw new Error('At least 8 features with numeric values are needed.');
      if (n > 4000) throw new Error('Too many features for in-browser Gi* (limit 4 000).');
      const x = feats.map((g) => +g.properties[f]);
      const c = feats.map((g) => turf.centroid(g).geometry.coordinates);
      const mean = x.reduce((s, v) => s + v, 0) / n;
      const S = Math.sqrt(x.reduce((s, v) => s + v * v, 0) / n - mean * mean);
      if (!(S > 0)) throw new Error('The field has no variation.');
      let noNb = 0;
      const out = feats.map((g, i) => {
        let sw = 0, swx = 0;
        for (let j = 0; j < n; j++) if (turf.distance(c[i], c[j], { units: 'kilometers' }) <= band) { sw++; swx += x[j]; }
        if (sw <= 1) noNb++;
        const z = (swx - mean * sw) / (S * Math.sqrt((n * sw - sw * sw) / (n - 1)) || 1);
        const p = 2 * (1 - normalCdf(Math.abs(z)));
        const az = Math.abs(z);
        const lvl = az >= 2.576 ? 99 : az >= 1.96 ? 95 : az >= 1.645 ? 90 : 0;
        const cls = lvl ? `${z > 0 ? 'Hot' : 'Cold'} spot ${lvl}%` : 'Not significant';
        return { ...g, properties: { ...clean(g.properties), gi_z: +z.toFixed(3), gi_p: +p.toPrecision(3), gi_nb: sw - 1, gi_class: cls } };
      });
      if (noNb > n * 0.2) toast(`${noNb} features have no neighbours within ${band} km — consider a larger distance band.`, 'warn');
      const classes = [['Hot spot 99%', '#b2182b'], ['Hot spot 95%', '#ef8a62'], ['Hot spot 90%', '#fddbc7'], ['Not significant', '#e7e7e7'], ['Cold spot 90%', '#d1e5f0'], ['Cold spot 95%', '#67a9cf'], ['Cold spot 99%', '#2166ac']];
      return { features: out, name: `${a.name} hot spots (${f})`, style: { mode: 'categorized', field: 'gi_class', classes: classes.map(([v, col]) => ({ value: v, label: v, color: col })), fillOpacity: 0.75 } };
    } },
  { id: 'dbscan', name: 'Density clustering (DBSCAN)', menu: 'Geoprocessing', section: 'stats', group: 'Spatial statistics', keywords: 'cluster dbscan density noise group',
    help: { description: 'Groups points that have at least “minimum points” neighbours within the search distance; isolated points are labelled noise.', output: 'Copy of the points with cluster and dbscan (core / edge / noise).' },
    params: [{ key: 'a', label: 'Points', type: 'layer', filter: POINTS }, { key: 'd', label: 'Search distance (km)', type: 'num', def: 2 }, { key: 'm', label: 'Minimum points', type: 'num', def: 4 }],
    run: ({ a, d, m }) => {
      const r = turf.clustersDbscan(fc(pointsOf(a)), d, { units: 'kilometers', minPoints: Math.max(1, m | 0) });
      const out = r.features.map((p) => ({ ...p, properties: { ...p.properties, cluster: p.properties.cluster ?? -1 } }));
      const k = new Set(out.map((p) => p.properties.cluster).filter((c) => c >= 0)).size;
      toast(`${k} cluster(s) found; ${out.filter((p) => p.properties.dbscan === 'noise').length} noise point(s).`, 'info');
      return { features: out, name: `${a.name} DBSCAN`, style: { mode: 'categorized', field: 'cluster' } };
    } },
  { id: 'kmeans', name: 'K-means clustering (points)', menu: 'Geoprocessing', section: 'stats', group: 'Spatial statistics', keywords: 'cluster kmeans partition group',
    help: { description: 'Partitions points into k spatial clusters around moving centroids.', output: 'Copy of the points with cluster id.' },
    params: [{ key: 'a', label: 'Points', type: 'layer', filter: POINTS }, { key: 'k', label: 'Number of clusters', type: 'num', def: 5 }],
    run: ({ a, k }) => {
      const pts = pointsOf(a);
      if (pts.length < k) throw new Error('Fewer points than clusters.');
      const r = turf.clustersKmeans(fc(pts), { numberOfClusters: Math.max(2, k | 0) });
      return { features: r.features.map((p) => ({ ...p, properties: { ...p.properties, centroid: undefined } })), name: `${a.name} k-means ${k}`, style: { mode: 'categorized', field: 'cluster' } };
    } },
  // ---------------- surfaces
  { id: 'kde', name: 'Kernel density (heat map raster)', menu: 'Geoprocessing', section: 'surface', group: 'Surfaces & interpolation', keywords: 'kde kernel density heatmap hotspot raster',
    help: { description: 'A smooth density surface of points (quartic kernel), optionally weighted by a field — e.g. incidents per km².', output: 'Raster layer (features per km²; low values transparent).' },
    params: [{ key: 'a', label: 'Points', type: 'layer', filter: POINTS }, { key: 'bw', label: 'Search radius / bandwidth (km)', type: 'num', def: 3 }, { key: 'w', label: 'Weight field (optional)', type: 'field', of: 'a', optional: true }, { key: 'cells', label: 'Resolution (cells on long side)', type: 'num', def: 300 }, { key: 'ramp', label: 'Colour ramp', type: 'select', options: RAMP_OPTS, def: 'heat' }],
    run: ({ a, bw, w, cells, ramp }) => {
      const pts = pointsOf(a);
      if (!pts.length) throw new Error('No points.');
      const lat0 = pts.reduce((s, p) => s + p.geometry.coordinates[1], 0) / pts.length;
      const k = Math.cos((lat0 * Math.PI) / 180);
      const hM = (bw * 1000) / k; // bandwidth in mercator metres
      const P = pts.map((p) => toM(p.geometry.coordinates));
      const W8 = pts.map((p) => (w ? numVal(p.properties[w]) : 1)).map((v) => (Number.isFinite(v) ? v : 0));
      const g = mercGrid(P, hM, cells);
      const vals = new Float32Array(g.W * g.H);
      const r = Math.ceil(hM / g.cs);
      const norm = 3 / (Math.PI * bw * bw); // per km²
      P.forEach(([x, y], i) => {
        const c0 = Math.floor((x - g.bbox[0]) / g.cs), r0 = Math.floor((g.bbox[3] - y) / g.cs);
        for (let rr = Math.max(0, r0 - r); rr <= Math.min(g.H - 1, r0 + r); rr++) {
          const cy = g.bbox[3] - (rr + 0.5) * g.cs;
          for (let cc = Math.max(0, c0 - r); cc <= Math.min(g.W - 1, c0 + r); cc++) {
            const cx = g.bbox[0] + (cc + 0.5) * g.cs;
            const d2 = ((cx - x) ** 2 + (cy - y) ** 2) / (hM * hM);
            if (d2 < 1) vals[rr * g.W + cc] += W8[i] * norm * (1 - d2) ** 2;
          }
        }
      });
      let mx = 0;
      for (const v of vals) if (v > mx) mx = v;
      for (let i = 0; i < vals.length; i++) if (vals[i] <= mx * 0.02) vals[i] = NaN;
      return rasterOut(`${a.name} kernel density`, g.bbox, g.W, g.H, vals, ramp, { source: a.name, bandwidth_km: bw, weight: w || 'none' }, 'per km²');
    } },
  { id: 'idw', name: 'IDW interpolation (raster)', menu: 'Geoprocessing', section: 'surface', group: 'Surfaces & interpolation', keywords: 'idw interpolation inverse distance surface rainfall raster',
    help: { description: 'Estimates a continuous surface from sample points (e.g. rainfall, groundwater level, pollution) by inverse-distance weighting.', output: 'Raster layer.', limits: 'Up to 5 000 points. The surface is clipped to the convex hull of the points unless you untick it.' },
    params: [{ key: 'a', label: 'Sample points', type: 'layer', filter: POINTS }, { key: 'f', label: 'Value field', type: 'field', of: 'a' }, { key: 'power', label: 'Power', type: 'num', def: 2 }, { key: 'nn', label: 'Nearest points used (0 = all)', type: 'num', def: 12 }, { key: 'cells', label: 'Resolution (cells on long side)', type: 'num', def: 250 }, { key: 'hull', label: 'Clip to convex hull of points', type: 'check', def: true }, { key: 'ramp', label: 'Colour ramp', type: 'select', options: RAMP_OPTS, def: 'viridis' }],
    run: ({ a, f, power, nn, cells, hull, ramp }) => {
      const pts = pointsOf(a).filter((p) => Number.isFinite(numVal(p.properties[f])));
      if (pts.length < 3) throw new Error('At least three points with numeric values are needed.');
      if (pts.length > 5000) throw new Error('Too many points for in-browser IDW (limit 5 000).');
      const P = pts.map((p) => toM(p.geometry.coordinates)), V = pts.map((p) => +p.properties[f]);
      const span = Math.max(...P.map((p) => p[0])) - Math.min(...P.map((p) => p[0]));
      const g = mercGrid(P, span * 0.03, cells);
      const hullM = hull && pts.length >= 3 ? safe(() => turf.convex(fc(P.map((p) => turf.point(p))))) : null;
      const vals = new Float32Array(g.W * g.H);
      const K = nn > 0 ? Math.min(nn | 0, P.length) : P.length;
      const dist = new Float64Array(P.length), idx = new Int32Array(P.length);
      for (let r = 0; r < g.H; r++) {
        const y = g.bbox[3] - (r + 0.5) * g.cs;
        for (let c = 0; c < g.W; c++) {
          const x = g.bbox[0] + (c + 0.5) * g.cs;
          if (hullM && !turf.booleanPointInPolygon([x, y], hullM)) { vals[r * g.W + c] = NaN; continue; }
          for (let i = 0; i < P.length; i++) { dist[i] = (P[i][0] - x) ** 2 + (P[i][1] - y) ** 2; idx[i] = i; }
          let use = idx;
          if (K < P.length) use = Array.from(idx).sort((p, q) => dist[p] - dist[q]).slice(0, K);
          let sw = 0, sv = 0, exact = NaN;
          for (const i of use) { if (dist[i] < 1e-6) { exact = V[i]; break; } const wgt = 1 / dist[i] ** (power / 2); sw += wgt; sv += wgt * V[i]; }
          vals[r * g.W + c] = exact === exact ? exact : sv / sw;
        }
      }
      return rasterOut(`${a.name} IDW ${f}`, g.bbox, g.W, g.H, vals, ramp, { source: a.name, field: f, power, neighbours: K });
    } },
  { id: 'tin', name: 'TIN (triangulated surface)', menu: 'Geoprocessing', section: 'surface', group: 'Surfaces & interpolation', keywords: 'tin delaunay triangulation triangles',
    help: { description: 'Delaunay triangulation of points; each triangle stores the corner values of a field (a, b, c) and their mean.', output: 'Triangle polygons.' },
    params: [{ key: 'a', label: 'Points', type: 'layer', filter: POINTS }, { key: 'f', label: 'Value field (optional)', type: 'field', of: 'a', optional: true }],
    run: ({ a, f }) => {
      const pts = pointsOf(a);
      if (pts.length < 3) throw new Error('At least three points are needed.');
      const t = turf.tin(fc(pts.map((p) => ({ ...p, properties: f ? { z: numVal(p.properties[f]) } : {} }))), f ? 'z' : undefined);
      return { features: t.features.map((tr, i) => ({ ...tr, properties: { tri_id: i + 1, ...(f ? { a: tr.properties.a, b: tr.properties.b, c: tr.properties.c, mean: +(((tr.properties.a + tr.properties.b + tr.properties.c) / 3) || 0).toFixed(4) } : {}) } })), name: `${a.name} TIN` };
    } },
  { id: 'contours', name: 'Contours from raster', menu: 'Geoprocessing', section: 'surface', group: 'Surfaces & interpolation', keywords: 'contour isolines elevation dem lines',
    help: { description: 'Draws contour lines (isolines) from any single-band raster — a DEM, an index, a KDE or IDW surface.', output: 'Line layer with the contour value in “level”.', limits: 'Large rasters are resampled to at most 600 px for contouring.' },
    params: [{ key: 'r', label: 'Raster', type: 'raster' }, { key: 'band', label: 'Band', type: 'band', of: 'r' }, { key: 'interval', label: 'Interval (0 = 10 levels)', type: 'num', def: 0 }],
    run: ({ r, band, interval }) => {
      if (!r.bands?.[band]) throw new Error('This raster has no pixel values in memory (restored from an image). Re-create it, or reopen the project saved with pixel values.');
      const g = r.grid, src = r.bands[band];
      const f = Math.max(1, Math.ceil(Math.max(g.width, g.height) / 600));
      const W = Math.floor(g.width / f), H = Math.floor(g.height / f);
      const v = new Float32Array(W * H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) v[y * W + x] = src[(y * f) * g.width + x * f];
      let lo = Infinity, hi = -Infinity;
      for (const x of v) if (x === x) { if (x < lo) lo = x; if (x > hi) hi = x; }
      if (!(hi > lo)) throw new Error('The raster is constant — nothing to contour.');
      const step = interval > 0 ? interval : (() => { const raw = (hi - lo) / 10, p = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= raw); })();
      const levels = [];
      for (let L = Math.ceil(lo / step) * step; L <= hi; L += step) levels.push(+L.toPrecision(10));
      if (levels.length > 200) throw new Error('More than 200 contour levels — increase the interval.');
      const px = ((g.bbox[2] - g.bbox[0]) / g.width) * f, py = ((g.bbox[3] - g.bbox[1]) / g.height) * f;
      const toLL = ([cx, cy]) => proj4(g.crs, 'EPSG:4326', [g.bbox[0] + cx * px, g.bbox[3] - cy * py]);
      const out = [];
      for (const L of levels) for (const line of marchingSquares(v, W, H, L)) if (line.length >= 2) out.push({ type: 'Feature', properties: { level: L }, geometry: { type: 'LineString', coordinates: line.map(toLL) } });
      return { features: out, name: `${r.name} contours ${+step.toPrecision(4)}`, style: { mode: 'single', color: '#9c5b2e', width: 1.1 } };
    } },

  // ---------------- v2.5: grids, splitting, raster sampling and clipping
  { id: 'fishnet', name: 'Fishnet (rectangular grid)', menu: 'Geoprocessing', section: 'sample', group: 'Grids & sampling', keywords: 'fishnet grid cells rectangles mesh tiles index map sheets a1',
    help: { description: 'Creates a fishnet of rectangular cells (exact metres in the local UTM zone) over the map view, the AOI or a layer extent — for sampling, aggregation, map sheets or field-survey grids. Cells get row / column numbers and an index label like B4.', output: 'Polygon (or line) layer with cell_id, row, col, label, area_m2.' },
    params: [{ key: 'src', label: 'Extent', type: 'select', options: EXTENT_OPTS, def: 'view' }, { key: 'a', label: 'Layer (extent / clip)', type: 'layer', optional: true },
      { key: 'by', label: 'Define cells by', type: 'select', options: [{ value: 'size', label: 'Cell size (m)' }, { value: 'count', label: 'Number of rows × columns' }], def: 'size' },
      { key: 'cw', label: 'Cell width (m) / columns (0 = automatic)', type: 'num', def: 0 }, { key: 'ch', label: 'Cell height (m) / rows (0 = same as width)', type: 'num', def: 0 },
      { key: 'geom', label: 'Output', type: 'select', options: [{ value: 'poly', label: 'Polygons (cells)' }, { value: 'line', label: 'Lines (grid lines)' }, { value: 'point', label: 'Cell centre points' }], def: 'poly' },
      { key: 'clip', label: 'Keep only cells touching the layer\'s polygons', type: 'check', def: false }],
    run: ({ src, a, by, cw, ch, geom, clip }) => {
      const b = extentOf(src, a), T = localUTM(b);
      const pts = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].map(T.fwd);
      const xmin = Math.min(...pts.map((p) => p[0])), xmax = Math.max(...pts.map((p) => p[0])), ymin = Math.min(...pts.map((p) => p[1])), ymax = Math.max(...pts.map((p) => p[1]));
      let nx, ny, dx, dy;
      if (by === 'count') { nx = Math.max(1, Math.round(cw) || 10); ny = Math.max(1, Math.round(ch) || nx); dx = (xmax - xmin) / nx; dy = (ymax - ymin) / ny; }
      else {
        dx = +cw > 0 ? +cw : (() => { const raw = Math.max(xmax - xmin, ymax - ymin) / 20, p = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 2.5, 5, 10].map((q) => q * p).find((q) => q >= raw); })();
        dy = +ch > 0 ? +ch : dx;
        nx = Math.ceil((xmax - xmin) / dx); ny = Math.ceil((ymax - ymin) / dy);
      }
      if (nx * ny > 60000) throw new Error(`${fmtN(nx * ny)} cells — too many (max 60 000). Increase the cell size.`);
      const polys = clip && a ? a.geojson.features.filter(isPoly) : [];
      const P = (x, y) => T.inv([x, y]);
      const out = [];
      if (geom === 'line') {
        for (let i = 0; i <= nx; i++) { const x = xmin + i * dx; out.push({ type: 'Feature', properties: { kind: 'column', index: i, label: colName(i) }, geometry: { type: 'LineString', coordinates: Array.from({ length: 11 }, (_, k) => P(x, ymax - ((ymax - ymin) * k) / 10)) } }); }
        for (let j = 0; j <= ny; j++) { const y = ymax - j * dy; out.push({ type: 'Feature', properties: { kind: 'row', index: j + 1, label: String(j + 1) }, geometry: { type: 'LineString', coordinates: Array.from({ length: 11 }, (_, k) => P(xmin + ((xmax - xmin) * k) / 10, y)) } }); }
        return { features: out, name: `Fishnet lines ${fmtN(dx)} × ${fmtN(dy)} m`, style: { mode: 'single', color: '#3b4b55', width: 0.9 } };
      }
      let id = 1;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const x0 = xmin + i * dx, y1 = ymax - j * dy, x1 = x0 + dx, y0 = y1 - dy;
        const ring = [P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1), P(x0, y0)];
        const cell = { type: 'Feature', properties: { cell_id: id++, row: j + 1, col: i + 1, label: `${colName(i)}${j + 1}`, area_m2: +(dx * dy).toFixed(1) }, geometry: { type: 'Polygon', coordinates: [ring] } };
        if (polys.length && !polys.some((q) => safe(() => turf.booleanIntersects(cell, q), false))) continue;
        out.push(geom === 'point' ? { ...turf.centroid(cell), properties: cell.properties } : cell);
      }
      return { features: out, name: `Fishnet ${fmtN(dx)} × ${fmtN(dy)} m`, style: geom === 'poly' ? { mode: 'single', color: '#2a78d6', fillOpacity: 0.05, width: 0.9, stroke: '#2a78d6' } : undefined };
    } },
  { id: 'graticule', name: 'Grid lines (graticule: lat/long or UTM)', menu: 'Geoprocessing', section: 'sample', group: 'Grids & sampling', keywords: 'graticule grid lines latitude longitude utm reference grid coordinates',
    help: { description: 'Reference grid lines for maps: latitude / longitude lines at a degree interval, or UTM metre lines in the local zone. Each line carries its label (e.g. 25°15′N, 3 450 000 mN) for labelling.', output: 'Line layer with value and label.' },
    params: [{ key: 'src', label: 'Extent', type: 'select', options: EXTENT_OPTS, def: 'view' }, { key: 'a', label: 'Layer (extent)', type: 'layer', optional: true },
      { key: 'type', label: 'Grid type', type: 'select', options: [{ value: 'geo', label: 'Latitude / longitude (degrees)' }, { value: 'utm', label: 'UTM (metres)' }], def: 'geo' },
      { key: 'step', label: 'Interval (degrees or metres, 0 = automatic)', type: 'num', def: 0 },
      { key: 'fmt', label: 'Degree labels', type: 'select', options: [{ value: 'dms', label: 'DMS 25°15′00″N' }, { value: 'dd', label: 'Decimal 25.25°N' }, { value: 'ddm', label: 'DDM 25°15.00′N' }], def: 'dms' }],
    run: ({ src, a, type, step, fmt: f }) => {
      const b = extentOf(src, a), out = [];
      const nice = (span) => { const raw = span / 6, p = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 2.5, 5, 10].map((k) => k * p).find((x) => x >= raw); };
      if (type === 'utm') {
        const T = localUTM(b);
        const c = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].map(T.fwd);
        const x0 = Math.min(...c.map((p) => p[0])), x1 = Math.max(...c.map((p) => p[0])), y0 = Math.min(...c.map((p) => p[1])), y1 = Math.max(...c.map((p) => p[1]));
        const st = step > 0 ? step : nice(Math.max(x1 - x0, y1 - y0));
        if ((x1 - x0) / st + (y1 - y0) / st > 2000) throw new Error('Too many lines — increase the interval.');
        for (let x = Math.ceil(x0 / st) * st; x <= x1; x += st) out.push({ type: 'Feature', properties: { axis: 'E', value: x, label: `${fmtN(x)} mE` }, geometry: { type: 'LineString', coordinates: Array.from({ length: 21 }, (_, k) => T.inv([x, y0 + ((y1 - y0) * k) / 20])) } });
        for (let y = Math.ceil(y0 / st) * st; y <= y1; y += st) out.push({ type: 'Feature', properties: { axis: 'N', value: y, label: `${fmtN(y)} mN` }, geometry: { type: 'LineString', coordinates: Array.from({ length: 21 }, (_, k) => T.inv([x0 + ((x1 - x0) * k) / 20, y])) } });
        return { features: out, name: `UTM grid ${fmtN(st)} m (EPSG:${T.epsg})`, style: { mode: 'single', color: '#6d4c9b', width: 0.8 } };
      }
      const st = step > 0 ? step : nice(Math.max(b[2] - b[0], b[3] - b[1]));
      const lab = (v, lat) => { const hs = lat ? (v >= 0 ? 'N' : 'S') : v >= 0 ? 'E' : 'W'; const A = Math.abs(v); if (f === 'dd') return `${+A.toFixed(5)}°${hs}`; const d = Math.floor(A + 1e-9), m = (A - d) * 60; if (f === 'ddm') return `${d}°${m.toFixed(2)}′${hs}`; const mi = Math.floor(m + 1e-9), sec = (m - mi) * 60; return `${d}°${String(mi).padStart(2, '0')}′${sec.toFixed(sec % 1 ? 1 : 0).padStart(2, '0')}″${hs}`; };
      if ((b[2] - b[0]) / st + (b[3] - b[1]) / st > 2000) throw new Error('Too many lines — increase the interval.');
      for (let x = Math.ceil(b[0] / st) * st; x <= b[2] + 1e-12; x += st) out.push({ type: 'Feature', properties: { axis: 'lon', value: +x.toFixed(10), label: lab(x, false) }, geometry: { type: 'LineString', coordinates: Array.from({ length: 21 }, (_, k) => [x, b[1] + ((b[3] - b[1]) * k) / 20]) } });
      for (let y = Math.ceil(b[1] / st) * st; y <= b[3] + 1e-12; y += st) out.push({ type: 'Feature', properties: { axis: 'lat', value: +y.toFixed(10), label: lab(y, true) }, geometry: { type: 'LineString', coordinates: Array.from({ length: 21 }, (_, k) => [b[0] + ((b[2] - b[0]) * k) / 20, y]) } });
      return { features: out, name: `Graticule ${+st.toPrecision(4)}°`, style: { mode: 'single', color: '#6d4c9b', width: 0.8 } };
    } },
  { id: 'split-attr', name: 'Split layer by attribute', menu: 'Geoprocessing', section: 'table', group: 'Data management', keywords: 'split by attribute separate layers group partition unique values',
    help: { description: 'Creates one new layer per unique value of a field — e.g. one layer per land-use class, district or status.', output: 'Several layers named “<layer> = <value>”.', limits: 'At most 50 values.' },
    params: [{ key: 'a', label: 'Input layer', type: 'layer' }, { key: 'field', label: 'Split field', type: 'field', of: 'a' }, { key: 'keepStyle', label: 'Keep the layer style', type: 'check', def: true }],
    run: ({ a, field: f, keepStyle }) => {
      const groups = new Map();
      for (const ft of a.geojson.features) { const k = ft.properties[f] == null || ft.properties[f] === '' ? '(empty)' : String(ft.properties[f]); if (!groups.has(k)) groups.set(k, []); groups.get(k).push({ ...ft, properties: clean(ft.properties) }); }
      if (groups.size > 50) throw new Error(`${groups.size} unique values — more than 50 layers. Choose another field or dissolve first.`);
      const cls = a.style.mode === 'categorized' && a.style.field === f ? new Map(a.style.classes.map((c) => [String(c.value), c.color])) : null;
      return { layers: [...groups].sort((x, y) => x[0].localeCompare(y[0], undefined, { numeric: true })).map(([k, feats]) => ({ name: `${a.name} = ${k}`, features: feats, style: keepStyle ? { ...JSON.parse(JSON.stringify(a.style)), mode: 'single', color: cls?.get(k) || a.style.color } : undefined })) };
    } },
  { id: 'extract-raster', name: 'Extract raster values to points', menu: 'Geoprocessing', section: 'table', group: 'Raster ↔ vector', keywords: 'extract values to points sample raster pixel value point attribute elevation ndvi',
    help: { description: 'Reads the raster value under each point (or each polygon / line centroid) and writes it to new fields — e.g. NDVI, elevation or temperature at sample sites. Every band of the chosen raster, or of all rasters, can be sampled.', output: 'Copy of the layer with one field per raster band.', limits: 'Points outside the raster or on NoData get an empty value.' },
    params: [{ key: 'a', label: 'Points (or features → centroids)', type: 'layer' }, { key: 'r', label: 'Raster', type: 'raster' }, { key: 'all', label: 'Sample all raster layers', type: 'check', def: false },
      { key: 'bilinear', label: 'Bilinear interpolation (otherwise nearest pixel)', type: 'check', def: false }, { key: 'prefix', label: 'Field prefix (optional)', type: 'text', def: '' }],
    run: ({ a, r, all, bilinear, prefix }) => {
      const rs = all ? state.layers.filter((l) => l.kind === 'raster' && l.bands && Object.keys(l.bands).length) : [r];
      const short = (l) => (prefix || '') + String(l.name).replace(/[^\w]+/g, '_').replace(/^_|_$/g, '').slice(0, 18);
      let hits = 0;
      const out = a.geojson.features.map((f) => {
        const c = isPoint(f) && f.geometry.type === 'Point' ? f.geometry.coordinates : turf.centroid(f).geometry.coordinates;
        const props = clean(f.properties);
        for (const l of rs) for (const band of Object.keys(l.bands)) {
          const v = sampleRaster(l, band, c[0], c[1], bilinear);
          props[`${short(l)}${Object.keys(l.bands).length > 1 || all ? `_${band}` : ''}`] = v == null ? null : +v.toPrecision(7);
          if (v != null) hits++;
        }
        return { ...f, properties: props };
      });
      if (!hits) throw new Error('No point falls on the raster(s).');
      return { features: out, name: `${a.name} + raster values` };
    } },
  { id: 'clip-raster', name: 'Clip / mask raster (AOI or features)', menu: 'Geoprocessing', section: 'surface', group: 'Raster ↔ vector', keywords: 'clip raster mask extract by mask cut image aoi polygon crop subset',
    help: { description: 'Cuts a raster to an area: “mask” keeps the exact shape (outside becomes NoData), “clip” keeps the bounding rectangle. The area can be the AOI, selected polygons, all polygons of a layer or the map view. For web imagery (Esri / Wayback / tiles) use Imagery → Clip / mask imagery.', output: 'New raster layer with the same bands and styling.' },
    params: [{ key: 'r', label: 'Raster', type: 'raster' }, { key: 'area', label: 'Clip area', type: 'select', options: MASK_OPTS, def: 'aoi' },
      { key: 'a', label: 'Mask layer (polygons)', type: 'layer', optional: true, filter: POLYS }, { key: 'mask', label: 'Mask to the exact shape (outside = NoData)', type: 'check', def: true }],
    run: ({ r, area, a, mask }) => ({ raster: clipRaster(r, clipGeometries(area, a?.id), { mask }) }) },
  { id: 'vertices', name: 'Extract vertices', menu: 'Geoprocessing', section: 'geom', group: 'Geometry', keywords: 'vertices nodes points from lines polygons corners',
    help: { description: 'Converts every vertex of lines / polygons into a point with its part, ring and vertex index.', output: 'Point layer.' },
    params: [{ key: 'a', label: 'Lines / polygons', type: 'layer', filter: (l) => hasType(l, /Line|Polygon/) }, { key: 'nodup', label: 'Skip closing vertex of rings', type: 'check', def: true }],
    run: ({ a, nodup }) => {
      const out = [];
      for (const f of a.geojson.features) {
        let k = 0;
        turf.coordEach(f, (c, ci, fi, mi, gi) => { out.push({ type: 'Feature', properties: { ...clean(f.properties), src_fid: f.properties._fid, part: mi, vertex: k++ }, geometry: { type: 'Point', coordinates: c } }); }, nodup);
      }
      return { features: out, name: `${a.name} vertices` };
    } },
  { id: 'dedupe', name: 'Delete duplicate geometries', menu: 'Geoprocessing', section: 'geom', group: 'Data management', keywords: 'duplicates dedupe unique geometry remove repeated',
    help: { description: 'Removes features whose geometry is identical (to the chosen precision) to an earlier feature.', output: 'Copy of the layer without duplicates.' },
    params: [{ key: 'a', label: 'Input layer', type: 'layer' }, { key: 'dec', label: 'Coordinate precision (decimals)', type: 'num', def: 7 }],
    run: ({ a, dec }) => {
      const seen = new Set(), out = [];
      const round = (c) => (typeof c[0] === 'number' ? c.map((v) => +v.toFixed(dec)) : c.map(round));
      for (const f of a.geojson.features) { const k = JSON.stringify([f.geometry.type, round(f.geometry.coordinates)]); if (seen.has(k)) continue; seen.add(k); out.push({ ...f, properties: clean(f.properties) }); }
      toast(`${a.geojson.features.length - out.length} duplicate(s) removed.`, 'info');
      return { features: out, name: `${a.name} (no duplicates)` };
    } },
  // ---------------- table
  { id: 'attr-join', name: 'Join attributes by field', menu: 'Geoprocessing', section: 'table', group: 'Data management', keywords: 'join table key field vlookup merge attributes',
    help: { description: 'Copies attributes from another layer where a key field matches (like a VLOOKUP) — e.g. census table onto district polygons. Import CSV tables without coordinates as a layer first.', output: 'Copy of the target layer with joined fields (prefix “j_”).' },
    params: [{ key: 'a', label: 'Target layer', type: 'layer' }, { key: 'ka', label: 'Target key field', type: 'field', of: 'a' }, { key: 'b', label: 'Join layer', type: 'layer' }, { key: 'kb', label: 'Join key field', type: 'field', of: 'b' }, { key: 'ci', label: 'Ignore case & spaces', type: 'check', def: true }],
    run: ({ a, ka, b, kb, ci }) => {
      const norm = (v) => (ci ? String(v ?? '').trim().toLowerCase() : String(v ?? ''));
      const idx = new Map();
      for (const f of b.geojson.features) { const k = norm(f.properties[kb]); if (!idx.has(k)) idx.set(k, f.properties); }
      let hit = 0;
      const out = a.geojson.features.map((f) => {
        const m = idx.get(norm(f.properties[ka]));
        if (m) hit++;
        return { ...f, properties: { ...clean(f.properties), ...(m ? Object.fromEntries(Object.entries(clean(m)).filter(([k]) => k !== kb).map(([k, v]) => [`j_${k}`, v])) : {}) } };
      });
      toast(`${hit} of ${out.length} features matched.`, hit ? 'ok' : 'warn');
      return { features: out, name: `${a.name} + ${b.name}` };
    } },
];
