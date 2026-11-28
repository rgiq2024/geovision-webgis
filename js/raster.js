// Raster engine. Everything here is UI-free so it can be unit-tested.
//
// A raster "grid" = { crs:'EPSG:32640', epsg, bbox:[minx,miny,maxx,maxy] in crs units, width, height }
// Bands are Float32Array (row-major, top row first) with NaN for NoData.
import { BAND_KEYS, COMMON_NAMES, ROLE_LABEL, RAMPS } from './config.js';

// ------------------------------------------------------------------ CRS
export async function ensureProj(epsg) {
  const name = `EPSG:${epsg}`;
  if (proj4.defs(name)) return name;
  let def;
  if (epsg >= 32601 && epsg <= 32660) def = `+proj=utm +zone=${epsg - 32600} +datum=WGS84 +units=m +no_defs`;
  else if (epsg >= 32701 && epsg <= 32760) def = `+proj=utm +zone=${epsg - 32700} +south +datum=WGS84 +units=m +no_defs`;
  else {
    let r;
    try { r = await fetch(`https://epsg.io/${epsg}.proj4`); } catch { r = null; }
    if (!r?.ok) throw new Error(`Unsupported CRS: EPSG:${epsg}. Its definition could not be loaded from epsg.io.`);
    def = (await r.text()).trim();
    if (!def.startsWith('+')) throw new Error(`Unsupported CRS: EPSG:${epsg}.`);
  }
  proj4.defs(name, def);
  return name;
}

/** Projections without an EPSG code that appear in open EO archives. */
export const NAMED_CRS = {
  'MODIS:SINUSOIDAL': '+proj=sinu +lon_0=0 +x_0=0 +y_0=0 +R=6371007.181 +units=m +no_defs',
};
export function ensureNamedCRS(name) {
  if (!NAMED_CRS[name]) throw new Error(`Unknown projection ${name}.`);
  if (!proj4.defs(name)) proj4.defs(name, NAMED_CRS[name]);
  return name;
}

export function imageEPSG(img) {
  const g = img.geoKeys || {};
  const c = g.ProjectedCSTypeGeoKey || g.GeographicTypeGeoKey;
  return c && c !== 32767 ? c : null;
}

export function itemEPSG(item) {
  const p = item?.properties || {};
  if (p['proj:epsg']) return p['proj:epsg'];
  const code = p['proj:code'];
  if (code && /^EPSG:\d+$/.test(code)) return +code.split(':')[1];
  return null;
}

/** Transform a bbox with densified edges (handles curvature). */
export function transformBBox(b, from, to, n = 12) {
  const xs = [], ys = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const pts = [[b[0] + (b[2] - b[0]) * t, b[1]], [b[0] + (b[2] - b[0]) * t, b[3]], [b[0], b[1] + (b[3] - b[1]) * t], [b[2], b[1] + (b[3] - b[1]) * t]];
    for (const pt of pts) {
      const q = proj4(from, to, pt);
      if (Number.isFinite(q[0]) && Number.isFinite(q[1])) { xs.push(q[0]); ys.push(q[1]); }
    }
  }
  if (!xs.length) throw new Error('Extent could not be transformed to the raster CRS.');
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

export function gridCorners(g) {
  const [x0, y0, x1, y1] = g.bbox;
  return [[x0, y1], [x1, y1], [x1, y0], [x0, y0]].map((p) => proj4(g.crs, 'EPSG:4326', p));
}
export function gridBBoxLL(g) {
  const c = gridCorners(g);
  const xs = c.map((p) => p[0]), ys = c.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
export const pixelSize = (g) => [(g.bbox[2] - g.bbox[0]) / g.width, (g.bbox[3] - g.bbox[1]) / g.height];
export const sameGrid = (a, b) => a.crs === b.crs && a.width === b.width && a.height === b.height && a.bbox.every((v, i) => Math.abs(v - b.bbox[i]) < 1e-6 * Math.max(1, Math.abs(v)));

/** Pixel area in m² (projected metric CRS) or approximate for geographic CRS. */
export function pixelAreaM2(g) {
  const [px, py] = pixelSize(g);
  if (g.crs === 'EPSG:4326') {
    const lat = ((g.bbox[1] + g.bbox[3]) / 2) * (Math.PI / 180);
    return px * 111320 * Math.cos(lat) * py * 110540;
  }
  if (g.crs === 'EPSG:3857') {
    // Mercator scale factor at grid centre latitude.
    const cy = (g.bbox[1] + g.bbox[3]) / 2;
    const lat = proj4('EPSG:3857', 'EPSG:4326', [0, cy])[1] * (Math.PI / 180);
    return px * py * Math.cos(lat) ** 2;
  }
  const units = proj4.defs(g.crs)?.units;
  if (units && units !== 'm') return NaN;
  return px * py;
}

export function lonLatToPixel(g, lng, lat) {
  const [x, y] = proj4('EPSG:4326', g.crs, [lng, lat]);
  const col = Math.floor(((x - g.bbox[0]) / (g.bbox[2] - g.bbox[0])) * g.width);
  const row = Math.floor(((g.bbox[3] - y) / (g.bbox[3] - g.bbox[1])) * g.height);
  if (col < 0 || row < 0 || col >= g.width || row >= g.height) return null;
  return { col, row, i: row * g.width + col };
}

// ------------------------------------------------------------------ COG access
const tiffCache = new Map();
export function openCOG(href) {
  if (!tiffCache.has(href)) {
    const p = GeoTIFF.fromUrl(href, { allowFullFile: false, cacheSize: 200 }).catch((e) => {
      tiffCache.delete(href);
      throw new Error(`Unable to open raster ${href.split('?')[0]}: ${e.message}`);
    });
    tiffCache.set(href, p);
  }
  return tiffCache.get(href);
}

const isHttp = (u) => /^https?:\/\//.test(u || '');

function defaultScaling(item, role) {
  const col = (item.collection || '').toLowerCase();
  if (role === 'scl' || role === 'qa' || role === 'fmask') return { scale: 1, offset: 0, nodata: role === 'qa' ? 1 : null };
  if (col.includes('landsat') && role === 'lwir') return { scale: 0.00341802, offset: 149, nodata: 0 }; // C2 L2 ST_B10 → Kelvin
  if (col.includes('landsat')) return { scale: 0.0000275, offset: -0.2, nodata: 0 };
  if (col.startsWith('hls')) return role === 'fmask' ? { scale: 1, offset: 0, nodata: 255 } : { scale: 0.0001, offset: 0, nodata: -9999 };
  if (col.includes('sentinel-2')) {
    const pb = parseFloat(item.properties?.['s2:processing_baseline'] || '0');
    return { scale: 0.0001, offset: pb >= 4 ? -0.1 : 0, nodata: 0 };
  }
  return { scale: 1, offset: 0, nodata: null };
}

/** Locate the asset for a spectral role and read its scale/offset/nodata from STAC metadata. */
export function resolveAsset(item, role) {
  const assets = item.assets || {};
  let key = (BAND_KEYS[role] || [role]).find((k) => assets[k] && isHttp(assets[k].href));
  if (!key && COMMON_NAMES[role]) {
    key = Object.keys(assets).find((k) => {
      const bands = assets[k]['eo:bands'] || assets[k].bands;
      return bands?.length === 1 && COMMON_NAMES[role].includes(bands[0].common_name) && isHttp(assets[k].href);
    });
  }
  if (!key) return null;
  const a = assets[key];
  const rb = (a['raster:bands'] || a.bands || [])[0] || {};
  const d = defaultScaling(item, role);
  return {
    role, key, href: a.href,
    scale: rb.scale ?? d.scale, offset: rb.offset ?? d.offset,
    nodata: rb.nodata ?? a.nodata ?? d.nodata,
  };
}

// ------------------------------------------------------------------ resolution policy (v2.8)
// Rasters are read at their ORIGINAL (native) pixel size by default. Only when an
// area would exceed the pixel budget (Settings → Raster detail, default 16 Mpx per
// band) is it reduced — and the result says so. Display textures are capped
// separately (GPU limit) without touching the data values.
const MPX_KEY = 'gv-max-mpx';
export function maxMegapixels() { let v = 16; try { v = +localStorage.getItem(MPX_KEY) || 16; } catch { /* private mode */ } return Math.min(100, Math.max(1, v)); }
export function setMaxMegapixels(v) { try { localStorage.setItem(MPX_KEY, String(v)); } catch { /* private mode */ } }
/** Fit w×h into maxSize (per side, Infinity = native) and the megapixel budget. */
export function fitSize(w, h, maxSize = Infinity) {
  let s = Math.min(1, (maxSize || Infinity) / Math.max(w, h));
  const budget = maxMegapixels() * 1e6;
  if (w * h * s * s > budget) s = Math.sqrt(budget / (w * h));
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)), s };
}
/** Human description of a grid's resolution vs. the source's native pixel size. */
export function resolutionNote(g) {
  if (!g?.nativeRes) return '';
  const px = Math.abs((g.bbox[2] - g.bbox[0]) / g.width);
  const f = px / g.nativeRes;
  const u = g.crs === 'EPSG:4326' ? '°' : ' m';
  const n = (v) => (v >= 10 ? v.toFixed(1) : v >= 0.1 ? v.toFixed(2) : v.toPrecision(2));
  return f <= 1.02 ? `Original resolution ✓ (${n(g.nativeRes)}${u} pixels)` : `Reduced ×${f.toFixed(1)} → ${n(px)}${u} pixels (native ${n(g.nativeRes)}${u}) — zoom in / smaller AOI, or raise the pixel limit in Tools → Appearance & performance`;
}

/**
 * Read bands of a STAC item on a common grid.
 * @param {object} item STAC item
 * @param {string[]} roles e.g. ['red','nir']
 * @param {number[]} extentLL lon/lat bbox (ignored when opts.grid is given)
 * @param {object} opts {maxSize, cloudMask, grid, sign:(href)=>Promise<string>}
 */
export async function readScene(item, roles, extentLL, opts = {}) {
  const { maxSize = Infinity, cloudMask = true, grid = null, sign = async (u) => u, onProgress } = opts;
  const assets = roles.map((r) => {
    const a = resolveAsset(item, r);
    if (!a) throw new Error(`Selected image does not contain the required ${ROLE_LABEL[r] || r} band.`);
    return a;
  });
  const refTiff = await openCOG(await sign(assets[0].href));
  const refImg = await refTiff.getImage();
  const epsg = imageEPSG(refImg) || itemEPSG(item);
  if (!epsg) throw new Error('Unsupported CRS: the image has no EPSG code in its GeoKeys or STAC metadata.');
  const crs = await ensureProj(epsg);
  let g = grid;
  if (g) {
    if (g.crs !== crs) throw new Error(`Scenes use different CRS (${g.crs} vs ${crs}). Choose scenes from the same tile / path-row.`);
  } else {
    const ib = refImg.getBoundingBox();
    const e = transformBBox(extentLL, 'EPSG:4326', crs);
    const b = [Math.max(e[0], ib[0]), Math.max(e[1], ib[1]), Math.min(e[2], ib[2]), Math.min(e[3], ib[3])];
    if (b[2] <= b[0] || b[3] <= b[1]) throw new Error('The area of interest is outside the image extent.');
    const res = Math.abs(refImg.getResolution()[0]);
    const f = fitSize(Math.round((b[2] - b[0]) / res), Math.round((b[3] - b[1]) / res), maxSize);
    g = { crs, epsg, bbox: b, width: f.w, height: f.h, nativeRes: res };
  }
  const bands = {};
  let done = 0;
  const readOne = async (a, tiff) => {
    const r = await tiff.readRasters({ bbox: g.bbox, width: g.width, height: g.height, resampleMethod: 'nearest', interleave: false });
    const raw = r[0];
    const out = new Float32Array(raw.length);
    const { scale, offset, nodata } = a;
    for (let i = 0; i < raw.length; i++) {
      const v = raw[i];
      out[i] = (nodata != null && v === nodata) || v !== v ? NaN : v * scale + offset;
    }
    onProgress?.(++done, assets.length);
    return out;
  };
  await Promise.all(assets.map(async (a, k) => {
    const tiff = k === 0 ? refTiff : await openCOG(await sign(a.href));
    bands[a.role] = await readOne(a, tiff);
  }));

  let masked = 0;
  if (cloudMask) {
    const scl = resolveAsset(item, 'scl');
    const fm = scl ? null : resolveAsset(item, 'fmask');
    const qa = scl || fm ? null : resolveAsset(item, 'qa');
    const m = scl || fm || qa;
    if (m) {
      const t = await openCOG(await sign(m.href));
      const r = await t.readRasters({ bbox: g.bbox, width: g.width, height: g.height, resampleMethod: 'nearest', interleave: false });
      const q = r[0];
      // SCL: 0 no data, 1 saturated, 3 cloud shadow, 8/9 cloud, 10 cirrus.
      // Landsat QA_PIXEL bits: 0 fill, 1 dilated cloud, 3 cloud, 4 cloud shadow.
      // HLS Fmask bits: 1 cloud, 2 adjacent to cloud, 3 cloud shadow (255 = fill).
      const bad = scl ? (v) => v === 0 || v === 1 || v === 3 || v === 8 || v === 9 || v === 10
        : fm ? (v) => v === 255 || (v & 0b1110) !== 0
          : (v) => (v & 0b11011) !== 0;
      for (let i = 0; i < q.length; i++) {
        if (bad(q[i])) { masked++; for (const k in bands) bands[k][i] = NaN; }
      }
    }
  }
  return { grid: g, bands, maskedFraction: masked / (g.width * g.height) };
}

// ------------------------------------------------------------------ local GeoTIFF
export async function readGeoTIFFBuffer(buf, maxSize = Infinity) {
  const tiff = await GeoTIFF.fromArrayBuffer(buf);
  const img = await tiff.getImage();
  const epsg = imageEPSG(img);
  if (!epsg) throw new Error('Unsupported CRS: the GeoTIFF has no EPSG code (user-defined projections are not supported).');
  const crs = await ensureProj(epsg);
  const bbox = img.getBoundingBox();
  let w = img.getWidth(), hgt = img.getHeight();
  const { w: outW, h: outH, s } = fitSize(w, hgt, maxSize);
  const r = await tiff.readRasters({ bbox, width: outW, height: outH, resampleMethod: 'nearest', interleave: false });
  const nodata = img.getGDALNoData();
  const bands = {};
  r.forEach((arr, k) => {
    const out = new Float32Array(arr.length);
    for (let i = 0; i < arr.length; i++) { const v = arr[i]; out[i] = (nodata != null && v === nodata) || v !== v ? NaN : v; }
    bands[`b${k + 1}`] = out;
  });
  return {
    grid: { crs, epsg, bbox, width: outW, height: outH, nativeRes: Math.abs(img.getResolution()[0]) },
    bands,
    info: {
      originalSize: `${w} × ${hgt}`, bands: r.length, nodata, bitsPerSample: img.getBitsPerSample?.() ?? img.fileDirectory.BitsPerSample?.[0],
      downsampled: s < 1 ? `Read at ${outW} × ${outH} (factor ${(1 / s).toFixed(2)}, ${maxMegapixels()} Mpx limit — raise it in Tools → Appearance & performance)` : 'Full (original) resolution',
    },
  };
}

// ------------------------------------------------------------------ computation
export function computeIndex(def, bands, n) {
  const out = new Float32Array(n);
  const b = {};
  const roles = def.bands;
  const f = def.fn;
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < roles.length; k++) b[roles[k]] = bands[roles[k]][i];
    const v = f(b);
    out[i] = Number.isFinite(v) ? v : NaN;
  }
  return out;
}

export function computeStats(arr, g, mask) {
  let n = 0, sum = 0, sum2 = 0, min = Infinity, max = -Infinity;
  const vals = new Float32Array(arr.length);
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    if (v !== v || (mask && !mask[i])) continue;
    vals[n++] = v; sum += v; sum2 += v * v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!n) return { count: 0, min: NaN, max: NaN, mean: NaN, median: NaN, std: NaN, sum: 0, range: NaN, p2: NaN, p98: NaN, areaKm2: 0 };
  const s = vals.subarray(0, n).sort();
  const q = (p) => s[Math.min(n - 1, Math.max(0, Math.round(p * (n - 1))))];
  const mean = sum / n;
  const pa = g ? pixelAreaM2(g) : NaN;
  return {
    count: n, min, max, mean, sum, range: max - min,
    median: q(0.5), p2: q(0.02), p98: q(0.98),
    std: Math.sqrt(Math.max(0, sum2 / n - mean * mean)),
    areaKm2: (n * pa) / 1e6,
    nodataCount: arr.length - n,
  };
}

export function classAreas(arr, classes, g, mask) {
  const counts = classes.map(() => 0);
  let total = 0;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    if (v !== v || (mask && !mask[i])) continue;
    total++;
    for (let k = 0; k < classes.length; k++) if (v >= classes[k][0] && v < classes[k][1]) { counts[k]++; break; }
  }
  const pa = pixelAreaM2(g);
  return classes.map((c, k) => ({ label: c[2], color: c[3], min: c[0], max: c[1], count: counts[k], areaKm2: (counts[k] * pa) / 1e6, pct: total ? (100 * counts[k]) / total : 0 }));
}

export function histogram(arr, min, max, bins = 50, mask) {
  const counts = new Array(bins).fill(0);
  const w = (max - min) / bins || 1;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    if (v !== v || v < min || v > max || (mask && !mask[i])) continue;
    counts[Math.min(bins - 1, Math.floor((v - min) / w))]++;
  }
  return { counts, edges: counts.map((_, k) => min + k * w), width: w };
}

export function applyMask(arr, mask) {
  const out = new Float32Array(arr.length);
  for (let i = 0; i < arr.length; i++) out[i] = mask[i] ? arr[i] : NaN;
  return out;
}

/** Rasterize polygon geometry (WGS84) onto grid → Uint8Array mask. */
export function polygonMask(geometry, g) {
  const cv = document.createElement('canvas');
  cv.width = g.width;
  cv.height = g.height;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const sx = g.width / (g.bbox[2] - g.bbox[0]), sy = g.height / (g.bbox[3] - g.bbox[1]);
  const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
  if (!polys.length) throw new Error('A polygon geometry is required.');
  ctx.beginPath();
  for (const poly of polys) {
    for (const ring of poly) {
      ring.forEach((c, k) => {
        const [x, y] = proj4('EPSG:4326', g.crs, c);
        const px = (x - g.bbox[0]) * sx, py = (g.bbox[3] - y) * sy;
        if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      });
      ctx.closePath();
    }
  }
  ctx.fillStyle = '#000';
  ctx.fill('evenodd');
  const d = ctx.getImageData(0, 0, g.width, g.height).data;
  const m = new Uint8Array(g.width * g.height);
  for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3] > 127 ? 1 : 0;
  return m;
}

// ------------------------------------------------------------------ rendering
function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function rampLUT(name, n = 256) {
  const stops = (RAMPS[name] || RAMPS.viridis).map(hexToRgb);
  const lut = new Uint8ClampedArray(n * 3);
  for (let i = 0; i < n; i++) {
    const t = (i / (n - 1)) * (stops.length - 1);
    const k = Math.min(stops.length - 2, Math.floor(t)), f = t - k;
    for (let c = 0; c < 3; c++) lut[i * 3 + c] = stops[k][c] + (stops[k + 1][c] - stops[k][c]) * f;
  }
  return lut;
}
export function rampCSS(name) {
  return `linear-gradient(90deg, ${(RAMPS[name] || RAMPS.viridis).join(',')})`;
}

export function sampledPercentiles(arr, lo = 0.02, hi = 0.98) {
  const step = Math.max(1, Math.floor(arr.length / 200000));
  const s = [];
  for (let i = 0; i < arr.length; i += step) if (arr[i] === arr[i]) s.push(arr[i]);
  if (!s.length) return [0, 1];
  s.sort((a, b) => a - b);
  return [s[Math.floor(lo * (s.length - 1))], s[Math.floor(hi * (s.length - 1))]];
}

/**
 * Render a raster layer model to a canvas.
 * render = {mode:'rgb', r,g,b, min:[..], max:[..], gamma} | {mode:'single', band, ramp, min, max, invert}
 *        | {mode:'classes', band, classes:[[min,max,label,color],...]}
 */
export function renderToCanvas(g, bands, render) {
  const cv = renderFull(g, bands, render);
  const max = maxTexture();
  if (cv.width <= max && cv.height <= max) return cv;
  // GPU texture limit: shrink the DISPLAY image only (pixel values stay native)
  const k = max / Math.max(cv.width, cv.height);
  const o = document.createElement('canvas'); o.width = Math.max(1, Math.floor(cv.width * k)); o.height = Math.max(1, Math.floor(cv.height * k));
  const c = o.getContext('2d'); c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high'; c.drawImage(cv, 0, 0, o.width, o.height);
  return o;
}
let texMax = 0;
export function maxTexture() {
  if (texMax) return texMax;
  try { const gl = document.createElement('canvas').getContext('webgl'); texMax = Math.min(16384, gl?.getParameter(gl.MAX_TEXTURE_SIZE) || 4096); } catch { texMax = 4096; }
  return texMax;
}
function renderFull(g, bands, render) {
  const cv = document.createElement('canvas');
  cv.width = g.width;
  cv.height = g.height;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(g.width, g.height);
  const d = img.data;
  const n = g.width * g.height;
  if (render.mode === 'rgb') {
    const ch = [bands[render.r], bands[render.g], bands[render.b]];
    if (ch.some((c) => !c)) throw new Error('RGB rendering needs three bands.');
    const gm = 1 / (render.gamma || 1);
    for (let i = 0; i < n; i++) {
      let valid = true;
      for (let c = 0; c < 3; c++) {
        const v = ch[c][i];
        if (v !== v) { valid = false; break; }
        const t = Math.min(1, Math.max(0, (v - render.min[c]) / (render.max[c] - render.min[c] || 1)));
        d[i * 4 + c] = 255 * t ** gm;
      }
      d[i * 4 + 3] = valid ? 255 : 0;
    }
  } else if (render.mode === 'classes') {
    const arr = bands[render.band];
    const cols = render.classes.map((c) => hexToRgb(c[3]));
    for (let i = 0; i < n; i++) {
      const v = arr[i];
      if (v !== v) continue;
      for (let k = 0; k < render.classes.length; k++) {
        const c = render.classes[k];
        if (v >= c[0] && v < c[1]) { d[i * 4] = cols[k][0]; d[i * 4 + 1] = cols[k][1]; d[i * 4 + 2] = cols[k][2]; d[i * 4 + 3] = 255; break; }
      }
    }
  } else {
    const arr = bands[render.band];
    const lut = rampLUT(render.ramp);
    const span = render.max - render.min || 1;
    for (let i = 0; i < n; i++) {
      const v = arr[i];
      if (v !== v) continue;
      let t = (v - render.min) / span;
      t = Math.min(1, Math.max(0, render.invert ? 1 - t : t));
      const k = Math.round(t * 255) * 3;
      d[i * 4] = lut[k]; d[i * 4 + 1] = lut[k + 1]; d[i * 4 + 2] = lut[k + 2]; d[i * 4 + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

// ------------------------------------------------------------------ GeoTIFF writer
/**
 * Minimal, dependency-free GeoTIFF encoder: single band Float32, uncompressed,
 * one strip, PixelIsArea, EPSG in GeoKeys, GDAL_NODATA tag.
 */
export function encodeGeoTIFF(values, g, nodata = -9999) {
  const { width: w, height: hgt } = g;
  const bandsIn = Array.isArray(values) ? values : [values];
  const nb = bandsIn.length;
  const data = new Float32Array(w * hgt * nb); // chunky (pixel-interleaved)
  for (let b = 0; b < nb; b++) {
    const v = bandsIn[b];
    for (let i = 0; i < w * hgt; i++) data[i * nb + b] = v[i] === v[i] ? v[i] : nodata;
  }
  const [px, py] = pixelSize(g);
  const geographic = g.crs === 'EPSG:4326' || (proj4.defs(g.crs)?.projName === 'longlat');
  const geoKeys = [1, 1, 0, 3, 1024, 0, 1, geographic ? 2 : 1, 1025, 0, 1, 1, geographic ? 2048 : 3072, 0, 1, g.epsg];
  const nodataStr = `${nodata}\0`;
  // tag: [code, type, count, value(s)]  types: 2 ASCII, 3 SHORT, 4 LONG, 12 DOUBLE
  const tags = [
    [256, 4, 1, [w]], [257, 4, 1, [hgt]], [258, 3, nb, Array(nb).fill(32)], [259, 3, 1, [1]], [262, 3, 1, [1]],
    [273, 4, 1, [0]], [277, 3, 1, [nb]], [278, 4, 1, [hgt]], [279, 4, 1, [data.byteLength]],
    [284, 3, 1, [1]], ...(nb > 1 ? [[338, 3, nb - 1, Array(nb - 1).fill(0)]] : []), [339, 3, nb, Array(nb).fill(3)],
    [33550, 12, 3, [px, py, 0]], [33922, 12, 6, [0, 0, 0, g.bbox[0], g.bbox[3], 0]],
    [34735, 3, geoKeys.length, geoKeys], [42113, 2, nodataStr.length, nodataStr],
  ];
  const size = { 2: 1, 3: 2, 4: 4, 12: 8 };
  const ifdSize = 2 + tags.length * 12 + 4;
  let extra = 0;
  for (const t of tags) { const b = size[t[1]] * t[2]; if (b > 4) extra += b + (b % 2); }
  const ifdOff = 8, extraOff = ifdOff + ifdSize, dataOff = Math.ceil((extraOff + extra) / 4) * 4;
  const buf = new ArrayBuffer(dataOff + data.byteLength);
  const dv = new DataView(buf);
  dv.setUint16(0, 0x4949); dv.setUint16(2, 42, true); dv.setUint32(4, ifdOff, true);
  dv.setUint16(ifdOff, tags.length, true);
  let p = extraOff;
  const writeVals = (off, type, vals) => {
    if (type === 2) { for (let i = 0; i < vals.length; i++) dv.setUint8(off + i, vals.charCodeAt(i)); return; }
    vals.forEach((v, i) => {
      if (type === 3) dv.setUint16(off + i * 2, v, true);
      else if (type === 4) dv.setUint32(off + i * 4, v, true);
      else dv.setFloat64(off + i * 8, v, true);
    });
  };
  tags.forEach((t, k) => {
    const e = ifdOff + 2 + k * 12;
    const [code, type, count] = t;
    const vals = code === 273 ? [dataOff] : t[3];
    dv.setUint16(e, code, true); dv.setUint16(e + 2, type, true); dv.setUint32(e + 4, count, true);
    const bytes = size[type] * count;
    if (bytes <= 4) writeVals(e + 8, type, vals);
    else { dv.setUint32(e + 8, p, true); writeVals(p, type, vals); p += bytes + (bytes % 2); }
  });
  dv.setUint32(ifdOff + 2 + tags.length * 12, 0, true);
  new Float32Array(buf, dataOff, data.length).set(data);
  return buf;
}
