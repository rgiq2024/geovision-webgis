// Object detection & change analysis on high-resolution imagery.
// Imagery: Esri World Imagery (latest), any Esri Wayback release, your raster /
// tile layers, or uploaded pictures (screenshots, drone photos). The built-in
// model is YOLO11n-OBB trained on DOTA (planes, ships, helicopters, vehicles,
// storage tanks, harbours, bridges …) running fully in the browser with ONNX
// Runtime Web. Results become map layers, counts, a date-to-date change
// analysis and a downloadable report.
import { APP, LIBS, DETECT_MODEL, CLASS_COLORS } from './config.js';
import { map, state, viewBBox } from './map.js';
import { h, bus, toast, setKids, download, slug, pickFile, readFileAs, fmt, loadScript, escapeHtml, setStatus } from './util.js';
import { openPanel, field, select, btn, num, row, section, helpBlock, table } from './ui.js';
import { addVectorLayer, addTileLayer, applyStyle, getLayer, zoomToLayer } from './layers.js';
import { loadWayback, versionsAt, metadataAt, WAYBACK_ATTR } from './wayback.js';
import { pushResult } from './rs.js';
import { svg } from './icons.js';
import { resolveModel, activeModelId, openModels } from './models.js';

const ESRI_LATEST = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const D = {
  mode: 'detect', method: 'yolo', cfar: { k: 5, minM: 12, maxM: 450, land: true }, model: { ...DETECT_MODEL }, customBuf: null, session: null, sessionKey: '',
  classes: new Set(['plane', 'ship', 'helicopter', 'large vehicle', 'small vehicle', 'storage tank']),
  conf: 0.3, iou: 0.3, zoom: 17, overlap: 160, addImagery: true,
  srcA: 'esri', srcB: 'esri', images: { A: null, B: null }, matchM: 20,
  runs: [], last: null, change: null, busy: false, cancel: false,
};
let body = null, waybackList = null, versionsHere = null;
const colorOf = (c) => CLASS_COLORS[c] || '#9a9893';

// ------------------------------------------------------------------ model
async function session() {
  const key = D.customBuf ? `custom:${D.modelId || ''}:${D.customBuf.byteLength}` : D.model.url;
  if (D.session && D.sessionKey === key) return D.session;
  setStatus('Loading detection model…');
  await loadScript(LIBS.ort);
  /* global ort */
  ort.env.wasm.wasmPaths = new URL(LIBS.ortBase, location.href).href;
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
  let src = D.customBuf;
  if (!src) {
    const r = await fetch(D.model.url);
    if (!r.ok) throw new Error(window.GV_SINGLE_FILE ? 'The built-in detection model is not inside the single-file version. Enter your published site address once (Map → Share map view → “Published site address”) so it loads from there, or import an ONNX model in Imagery → AI models.' : `Model file not found (${D.model.url}). Make sure the models/ folder was uploaded to your site.`);
    src = await r.arrayBuffer();
  }
  D.session = await ort.InferenceSession.create(new Uint8Array(src), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  D.sessionKey = key;
  setStatus('Detection model ready');
  return D.session;
}

// ------------------------------------------------------------------ geometry helpers
function polyArea(p) { let a = 0; for (let i = 0; i < p.length; i++) { const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length]; a += x1 * y2 - x2 * y1; } return Math.abs(a) / 2; }
function clip(subject, clipPoly) { // Sutherland–Hodgman for convex polygons
  let out = subject;
  for (let i = 0; i < clipPoly.length && out.length; i++) {
    const [ax, ay] = clipPoly[i], [bx, by] = clipPoly[(i + 1) % clipPoly.length];
    const inside = ([x, y]) => (bx - ax) * (y - ay) - (by - ay) * (x - ax) >= 0;
    const inter = ([px, py], [qx, qy]) => { const a1 = by - ay, b1 = ax - bx, c1 = a1 * ax + b1 * ay, a2 = qy - py, b2 = px - qx, c2 = a2 * px + b2 * py, d = a1 * b2 - a2 * b1; return d ? [(b2 * c1 - b1 * c2) / d, (a1 * c2 - a2 * c1) / d] : [px, py]; };
    const inp = out; out = [];
    for (let k = 0; k < inp.length; k++) {
      const cur = inp[k], prev = inp[(k + inp.length - 1) % inp.length];
      if (inside(cur)) { if (!inside(prev)) out.push(inter(prev, cur)); out.push(cur); } else if (inside(prev)) out.push(inter(prev, cur));
    }
  }
  return out;
}
const orient = (p) => { let a = 0; for (let i = 0; i < p.length; i++) { const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length]; a += x1 * y2 - x2 * y1; } return a < 0 ? p.slice().reverse() : p; };
function iou(a, b) {
  if (a.bb[2] < b.bb[0] || b.bb[2] < a.bb[0] || a.bb[3] < b.bb[1] || b.bb[3] < a.bb[1]) return 0;
  const inter = polyArea(clip(orient(a.poly), orient(b.poly)));
  return inter / (a.area + b.area - inter || 1);
}
function corners(cx, cy, w, hgt, r) {
  const c = Math.cos(r), s = Math.sin(r), v1 = [w / 2 * c, w / 2 * s], v2 = [-hgt / 2 * s, hgt / 2 * c];
  return [[cx + v1[0] + v2[0], cy + v1[1] + v2[1]], [cx + v1[0] - v2[0], cy + v1[1] - v2[1]], [cx - v1[0] - v2[0], cy - v1[1] - v2[1]], [cx - v1[0] + v2[0], cy - v1[1] + v2[1]]];
}

// ------------------------------------------------------------------ inference

// ------------------------------------------------------------------ SAR ship detection (CFAR, no training)
/**
 * Two-parameter CFAR on a greyscale image: a pixel is a target when it is
 * brighter than mean + k·std of the surrounding background ring (guard window
 * excluded). Bright blobs become oriented boxes via PCA. Works on SAR
 * amplitude / intensity images (Sentinel-1, Umbra, Capella, ICEYE).
 */
export function cfarDetect(src, { k = 5, minPx = 6, maxPx = 4000, land = true, gsd = null } = {}) {
  const W = src.width, H = src.height;
  const px = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
  const g = new Float64Array(W * H);
  for (let i = 0; i < W * H; i++) g[i] = (px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2]) / 3;
  // integral images of value and value²
  const I = new Float64Array((W + 1) * (H + 1)), I2 = new Float64Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) { let r = 0, r2 = 0; for (let x = 0; x < W; x++) { const v = g[y * W + x]; r += v; r2 += v * v; I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + r; I2[(y + 1) * (W + 1) + x + 1] = I2[y * (W + 1) + x + 1] + r2; } }
  const box = (A, x0, y0, x1, y1) => { x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(W, x1); y1 = Math.min(H, y1); return [A[y1 * (W + 1) + x1] - A[y0 * (W + 1) + x1] - A[y1 * (W + 1) + x0] + A[y0 * (W + 1) + x0], Math.max(0, (x1 - x0) * (y1 - y0))]; };
  const lenPx = gsd ? Math.max(3, Math.round(60 / gsd)) : 12;
  const G = Math.min(40, Math.max(3, Math.round(lenPx * 0.8))), B = Math.min(120, G * 3);
  // land heuristic: very bright / textured background = land, harbour or urban
  const sorted = Float64Array.from(g).sort(), p60 = sorted[Math.floor(sorted.length * 0.6)];
  const mask = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, v = g[i];
    if (v < 30) continue;
    const [sb, nb] = box(I, x - B, y - B, x + B + 1, y + B + 1), [sg, ng] = box(I, x - G, y - G, x + G + 1, y + G + 1);
    const [sb2] = box(I2, x - B, y - B, x + B + 1, y + B + 1), [sg2] = box(I2, x - G, y - G, x + G + 1, y + G + 1);
    const n = nb - ng; if (n < 20) continue;
    const m = (sb - sg) / n, sd = Math.sqrt(Math.max(1e-6, (sb2 - sg2) / n - m * m));
    if (land && m > Math.max(p60 * 1.6, 60)) continue;
    if (v > m + k * sd) mask[i] = 1;
  }
  // connected components (8-neighbour)
  const lab = new Int32Array(W * H), out = [];
  let next = 1;
  for (let i = 0; i < W * H; i++) {
    if (!mask[i] || lab[i]) continue;
    const st = [i]; lab[i] = next; const pts = [];
    while (st.length) {
      const j = st.pop(), x = j % W, y = (j / W) | 0; pts.push([x, y, g[j]]);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue; const q = yy * W + xx; if (mask[q] && !lab[q]) { lab[q] = next; st.push(q); } }
    }
    next++;
    if (pts.length < minPx || pts.length > maxPx) continue;
    let cx = 0, cy = 0; for (const p of pts) { cx += p[0]; cy += p[1]; } cx /= pts.length; cy /= pts.length;
    let sxx = 0, syy = 0, sxy = 0; for (const [x, y] of pts) { sxx += (x - cx) ** 2; syy += (y - cy) ** 2; sxy += (x - cx) * (y - cy); }
    const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    const c = Math.cos(ang), s = Math.sin(ang);
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const [x, y] of pts) { const a = (x - cx) * c + (y - cy) * s, b = -(x - cx) * s + (y - cy) * c; a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b); }
    const w = a1 - a0 + 1.5, hh = b1 - b0 + 1.5;
    if (w / Math.max(1, hh) > 25) continue; // long thin streaks (wakes, edges)
    const peak = Math.max(...pts.map((p) => p[2]));
    out.push({ cls: 'ship (SAR)', conf: Math.min(0.99, 0.5 + pts.length / 200 + (peak - 128) / 512), cx: cx + 0.5, cy: cy + 0.5, w, h: hh, angle: ang });
  }
  for (const b of out) { b.poly = corners(b.cx, b.cy, b.w, b.h, b.angle); }
  return out.sort((a, b) => b.conf - a.conf);
}

/** Detect objects on a canvas. Returns [{cls, conf, poly, cx, cy, w, h, angle}] in canvas pixels. */
export async function detectCanvas(src, opts = {}, onProgress = () => {}) {
  if (D.method === 'cfar') {
    const gsd = opts.gsd || null;
    const minPx = gsd ? Math.max(3, Math.round((D.cfar.minM / gsd) ** 2 * 0.15)) : 6;
    const maxPx = gsd ? Math.round((D.cfar.maxM / gsd) ** 2 * 0.25) : 6000;
    onProgress(0.5, 1, 1);
    const r = cfarDetect(src, { k: D.cfar.k, minPx, maxPx, land: D.cfar.land, gsd });
    onProgress(1, 1, 1);
    return r;
  }
  return detectCanvasYolo(src, opts, onProgress);
}
async function detectCanvasYolo(src, opts = {}, onProgress = () => {}) {
  const sess = await session();
  const S = D.model.input, nc = D.model.classes.length;
  const W = src.width, H = src.height;
  let scale = opts.scale || 1;
  if (opts.upscale !== false && Math.max(W, H) * scale < S * 0.9) scale = Math.min(3, S / Math.max(W, H)); // small, un-georeferenced pictures (screenshots) are upsampled like the training letterbox
  const sw = Math.round(W * scale), sh = Math.round(H * scale);
  const step = Math.max(256, S - (opts.overlap ?? D.overlap));
  const xs = [], ys = [];
  for (let x = 0; ; x += step) { xs.push(Math.min(x, Math.max(0, sw - S))); if (x + S >= sw) break; }
  for (let y = 0; ; y += step) { ys.push(Math.min(y, Math.max(0, sh - S))); if (y + S >= sh) break; }
  const tiles = [...new Set(ys)].flatMap((y) => [...new Set(xs)].map((x) => [x, y]));
  const tc = document.createElement('canvas'); tc.width = S; tc.height = S;
  const tx = tc.getContext('2d', { willReadFrequently: true });
  const want = new Set([...(opts.classes || D.classes)].map((c) => D.model.classes.indexOf(c)).filter((i) => i >= 0));
  const conf = opts.conf ?? D.conf;
  const raw = [];
  const input = new Float32Array(3 * S * S);
  for (let t = 0; t < tiles.length; t++) {
    if (D.cancel) throw new Error('Detection cancelled.');
    const [ox, oy] = tiles[t];
    tx.fillStyle = 'rgb(114,114,114)'; tx.fillRect(0, 0, S, S);
    const cw = Math.min(S, sw - ox), ch = Math.min(S, sh - oy);
    tx.drawImage(src, ox / scale, oy / scale, cw / scale, ch / scale, 0, 0, cw, ch);
    const px = tx.getImageData(0, 0, S, S).data;
    for (let i = 0, n = S * S; i < n; i++) { input[i] = px[i * 4] / 255; input[n + i] = px[i * 4 + 1] / 255; input[2 * n + i] = px[i * 4 + 2] / 255; }
    const out = await sess.run({ [sess.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, S, S]) });
    const o = out[sess.outputNames[0]];
    if (o.dims.length === 3 && (o.dims[2] === 6 || o.dims[2] === 7) && o.dims[1] > o.dims[2]) { // end-to-end (NMS-free) export: rows of [box…, score, class(, angle)]
      const [, N2, K] = o.dims, d2 = o.data;
      for (let j = 0; j < N2; j++) {
        const r0 = j * K, sc = d2[r0 + 4], c = Math.round(d2[r0 + 5]);
        if (sc < conf || !want.has(c)) continue;
        let cx, cy, w, hh, ang = 0;
        if (K === 7 || D.model.obb) { cx = d2[r0]; cy = d2[r0 + 1]; w = d2[r0 + 2]; hh = d2[r0 + 3]; ang = K === 7 ? d2[r0 + 6] : 0; }
        else { cx = (d2[r0] + d2[r0 + 2]) / 2; cy = (d2[r0 + 1] + d2[r0 + 3]) / 2; w = d2[r0 + 2] - d2[r0]; hh = d2[r0 + 3] - d2[r0 + 1]; }
        if (cx > cw + 2 || cy > ch + 2) continue;
        raw.push({ cls: D.model.classes[c], conf: sc, cx: (ox + cx) / scale, cy: (oy + cy) / scale, w: w / scale, h: hh / scale, angle: ang });
      }
      onProgress((t + 1) / tiles.length, t + 1, tiles.length);
      await new Promise((r) => setTimeout(r, 0));
      continue;
    }
    const [, C, N] = o.dims;
    const obb = C - 4 - nc === 1;
    if (C - 4 - nc !== 0 && !obb) throw new Error(`Unexpected model output (${o.dims.join('×')}). Check the class list of the custom model.`);
    const d = o.data;
    for (let j = 0; j < N; j++) {
      let best = -1, bs = conf;
      for (const c of want) { const s = d[(4 + c) * N + j]; if (s > bs) { bs = s; best = c; } }
      if (best < 0) continue;
      const cx = d[j], cy = d[N + j];
      if (cx > cw + 2 || cy > ch + 2) continue; // padding area
      const w = d[2 * N + j], hh = d[3 * N + j], r = obb ? d[(4 + nc) * N + j] : 0;
      raw.push({ cls: D.model.classes[best], conf: bs, cx: (ox + cx) / scale, cy: (oy + cy) / scale, w: w / scale, h: hh / scale, angle: r });
    }
    onProgress((t + 1) / tiles.length, t + 1, tiles.length);
    await new Promise((r) => setTimeout(r, 0));
  }
  // rotated non-maximum suppression (per class)
  for (const b of raw) { b.poly = corners(b.cx, b.cy, b.w, b.h, b.angle); const xsP = b.poly.map((p) => p[0]), ysP = b.poly.map((p) => p[1]); b.bb = [Math.min(...xsP), Math.min(...ysP), Math.max(...xsP), Math.max(...ysP)]; b.area = b.w * b.h; }
  raw.sort((a, b) => b.conf - a.conf);
  const keep = [];
  for (const b of raw) if (!keep.some((k) => k.cls === b.cls && iou(k, b) > (opts.iou ?? D.iou))) keep.push(b);
  return keep;
}

// ------------------------------------------------------------------ imagery acquisition
function lonLatOfGlobalPx(gx, gy, z) {
  const n = 256 * 2 ** z;
  return [(gx / n) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * gy) / n))) * 180) / Math.PI];
}
function globalPxOf(lng, lat, z) {
  const n = 256 * 2 ** z, la = (Math.max(-85.05, Math.min(85.05, lat)) * Math.PI) / 180;
  return [((lng + 180) / 360) * n, ((1 - Math.log(Math.tan(la) + 1 / Math.cos(la)) / Math.PI) / 2) * n];
}
export const gsdAt = (lat, z) => (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** z;
function areaBBox() {
  if (state.aoi) return turf.bbox(state.aoi);
  return viewBBox();
}
function tileEstimate(b, z) {
  const [x0, y0] = globalPxOf(b[0], b[3], z), [x1, y1] = globalPxOf(b[2], b[1], z);
  return { w: Math.round(x1 - x0), h: Math.round(y1 - y0), tiles: (Math.floor(x1 / 256) - Math.floor(x0 / 256) + 1) * (Math.floor(y1 / 256) - Math.floor(y0 / 256) + 1) };
}
/** Stitch XYZ tiles covering bbox at zoom z into a canvas, with pixel ↔ lon/lat georeferencing. */
export async function captureTiles(template, b, z, onProgress = () => {}) {
  const [gx0, gy0] = globalPxOf(b[0], b[3], z), [gx1, gy1] = globalPxOf(b[2], b[1], z);
  const W = Math.max(1, Math.round(gx1 - gx0)), H = Math.max(1, Math.round(gy1 - gy0));
  if (W * H > 6000 * 6000) throw new Error('Area too large for this zoom level — zoom in, draw a smaller AOI or lower the detail level.');
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#727272'; ctx.fillRect(0, 0, W, H);
  const jobs = [];
  for (let ty = Math.floor(gy0 / 256); ty <= Math.floor((gy1 - 1e-9) / 256); ty++) for (let tx = Math.floor(gx0 / 256); tx <= Math.floor((gx1 - 1e-9) / 256); tx++) jobs.push([tx, ty]);
  let done = 0, failed = 0;
  const load = ([tx, ty]) => new Promise((res) => {
    const img = new Image(); img.crossOrigin = 'anonymous';
    img.onload = () => { ctx.drawImage(img, tx * 256 - gx0, ty * 256 - gy0); res(); };
    img.onerror = () => { failed++; res(); };
    img.src = template.replace('{z}', z).replace('{x}', tx).replace('{y}', ty).replace('{s}', 'a');
  }).then(() => onProgress(++done / jobs.length));
  for (let i = 0; i < jobs.length; i += 8) { if (D.cancel) throw new Error('Cancelled.'); await Promise.all(jobs.slice(i, i + 8).map(load)); }
  if (failed === jobs.length) throw new Error('No imagery tiles could be loaded (offline, or the service blocks browser access).');
  try { ctx.getImageData(0, 0, 1, 1); } catch { throw new Error('The tile service does not allow pixel access (CORS), so it cannot be analysed.'); }
  const lat = (b[1] + b[3]) / 2;
  return { canvas: cv, gsd: gsdAt(lat, z), z, failed, toLngLat: (px, py) => lonLatOfGlobalPx(gx0 + px, gy0 + py, z), bbox: b };
}
async function captureLayer(l, b) {
  if (l.kind === 'tiles') return captureTiles(l.tiles[0], b, D.zoom);
  if (l.kind !== 'raster' || !l.url) throw new Error('Choose an imagery (raster or tile) layer.');
  const img = new Image(); img.src = l.url; await img.decode();
  const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
  cv.getContext('2d').drawImage(img, 0, 0);
  const g = l.grid, [x0, y0, x1, y1] = g.bbox, px = (x1 - x0) / g.width, py = (y1 - y0) / g.height;
  const toLngLat = (cx, cy) => proj4(g.crs, 'EPSG:4326', [x0 + cx * px, y1 - cy * py]);
  const c0 = toLngLat(0, 0), c1 = toLngLat(1, 0);
  const gsd = turf.distance(c0, c1, { units: 'meters' });
  return { canvas: cv, gsd, toLngLat, bbox: null };
}
async function imageCanvas(file) {
  const url = await readFileAs(file, 'dataurl');
  const img = new Image(); img.src = url; await img.decode();
  const s = Math.min(1, 8000 / Math.max(img.width, img.height));
  const cv = document.createElement('canvas'); cv.width = Math.round(img.width * s); cv.height = Math.round(img.height * s);
  cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
  return { canvas: cv, gsd: null, toLngLat: null, name: file.name };
}

// ------------------------------------------------------------------ sources
function sourceOptions() {
  const opts = [{ value: 'esri', label: 'Esri World Imagery (latest)', group: 'Web imagery' }];
  for (const w of (versionsHere || waybackList || []).slice().reverse()) opts.push({ value: `wb:${w.release}`, label: `Wayback ${w.date}${versionsHere ? ' ✓ change here' : ''}`, group: versionsHere ? 'Esri Wayback — versions at this place' : 'Esri Wayback — all releases' });
  for (const l of state.layers.filter((x) => x.kind === 'raster' || x.kind === 'tiles')) opts.push({ value: `ly:${l.id}`, label: l.name, group: 'Your imagery layers' });
  opts.push({ value: 'img', label: 'Uploaded picture (screenshot, drone photo…)', group: 'Files' });
  return opts;
}
function describeSource(v) {
  if (v === 'esri') return { label: 'Esri World Imagery (latest)', date: 'latest', template: ESRI_LATEST };
  if (v.startsWith('wb:')) { const w = (waybackList || []).find((x) => x.release === +v.slice(3)) || (versionsHere || []).find((x) => x.release === +v.slice(3)); return { label: `Esri Wayback ${w?.date}`, date: w?.date, template: w?.url, wayback: w }; }
  if (v.startsWith('ly:')) { const l = getLayer(v.slice(3)); return { label: l?.name, date: l?.meta?.acquisition?.slice?.(0, 10) || '', layer: l }; }
  return { label: 'Uploaded picture', date: '' };
}
async function acquire(which, onProgress) {
  const v = which === 'A' ? D.srcA : D.srcB;
  const s = describeSource(v);
  if (v === 'img') {
    const f = D.images[which];
    if (!f) throw new Error(`Choose a picture for ${which === 'A' ? 'the first' : 'the second'} image.`);
    return { ...(await imageCanvas(f)), label: f.name, date: '' };
  }
  const b = areaBBox();
  if (s.layer) return { ...(await captureLayer(s.layer, b)), label: s.label, date: s.date };
  if (!s.template) throw new Error('Imagery source unavailable.');
  const cap = await captureTiles(s.template, b, D.zoom, onProgress);
  let meta = {};
  if (s.wayback || v === 'esri') {
    const c = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
    const w = s.wayback || (waybackList || []).at(-1);
    if (w) meta = await metadataAt(w, c[0], c[1], D.zoom);
  }
  return { ...cap, label: s.label, date: s.date, template: s.template, meta };
}

// ------------------------------------------------------------------ results
function toFeatures(run) {
  if (!run.toLngLat) return [];
  return run.dets.map((d, i) => {
    const ring = d.poly.map(([x, y]) => run.toLngLat(x, y));
    ring.push(ring[0]);
    const len = Math.max(d.w, d.h) * (run.gsd || 0), wid = Math.min(d.w, d.h) * (run.gsd || 0);
    const headingDeg = ((((d.w >= d.h ? d.angle : d.angle + Math.PI / 2) * 180) / Math.PI) % 180 + 180) % 180;
    return { type: 'Feature', properties: { id: i + 1, class: d.cls, confidence: +d.conf.toFixed(3), length_m: run.gsd ? +len.toFixed(1) : null, width_m: run.gsd ? +wid.toFixed(1) : null, axis_deg: +headingDeg.toFixed(0), image: run.label, date: run.date || '', status: d.status || '' }, geometry: { type: 'Polygon', coordinates: [ring] } };
  });
}
function classStyle(l, field = 'class', colors = null) {
  const vals = [...new Set(l.geojson.features.map((f) => f.properties[field]))];
  Object.assign(l.style, { mode: 'categorized', field, fillOpacity: 0.15, width: 2, classes: vals.map((v) => ({ value: String(v), label: String(v), color: (colors || CLASS_COLORS)[v] || '#9a9893' })) });
  try { applyStyle(l); } catch (e) { console.warn(e); }
}
function counts(dets) { const m = {}; for (const d of dets) m[d.cls] = (m[d.cls] || 0) + 1; return m; }

/** Draw detections on a copy of the image; returns a canvas (max side ≤ maxSide). */
export function annotate(run, { maxSide = 1800, status = false } = {}) {
  const s = Math.min(1, maxSide / Math.max(run.canvas.width, run.canvas.height));
  const cv = document.createElement('canvas'); cv.width = Math.round(run.canvas.width * s); cv.height = Math.round(run.canvas.height * s);
  const ctx = cv.getContext('2d');
  ctx.drawImage(run.canvas, 0, 0, cv.width, cv.height);
  const lw = Math.max(1.5, cv.width / 600);
  ctx.font = `600 ${Math.max(10, Math.round(cv.width / 90))}px system-ui, sans-serif`;
  const STATUS = { new: '#1baf7a', removed: '#e34948', unchanged: '#d9dde0' };
  for (const d of run.dets) {
    const col = status ? STATUS[d.status] || '#d9dde0' : colorOf(d.cls);
    ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.setLineDash(d.status === 'removed' ? [lw * 3, lw * 2] : []);
    ctx.beginPath(); d.poly.forEach(([x, y], i) => (i ? ctx.lineTo(x * s, y * s) : ctx.moveTo(x * s, y * s))); ctx.closePath(); ctx.stroke();
    const label = status ? d.status : `${d.cls} ${d.conf.toFixed(2)}`;
    const top = d.poly.reduce((a, p) => (p[1] < a[1] ? p : a));
    const tw = ctx.measureText(label).width + 6, th = parseInt(ctx.font.match(/(\d+)px/)[1], 10) + 4;
    ctx.setLineDash([]); ctx.fillStyle = col; ctx.fillRect(top[0] * s - tw / 2, top[1] * s - th - 2, tw, th);
    ctx.fillStyle = status && d.status === 'unchanged' ? '#13222b' : '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, top[0] * s, top[1] * s - th / 2 - 2);
  }
  return cv;
}

/** Match two runs of the same area. Marks dets with status, returns per-class summary. */
export function matchRuns(A, B, distM = D.matchM) {
  const geo = !!(A.toLngLat && B.toLngLat);
  const pos = (run, d) => (geo ? run.toLngLat(d.cx, d.cy) : [d.cx / A.canvas.width * 1000, d.cy / A.canvas.height * 1000]);
  const sizeM = (run, d) => Math.max(d.w, d.h) * (geo ? run.gsd : 1000 / A.canvas.width);
  const dist = (p, q) => (geo ? turf.distance(p, q, { units: 'meters' }) : Math.hypot(p[0] - q[0], p[1] - q[1]));
  const pairs = [];
  A.dets.forEach((a, i) => { const pa = pos(A, a); B.dets.forEach((b, j) => { if (a.cls !== b.cls) return; const d = dist(pa, pos(B, b)); const thr = Math.max(geo ? distM : 20, 0.35 * Math.max(sizeM(A, a), sizeM(B, b))); if (d <= thr) pairs.push([d, i, j]); }); });
  pairs.sort((x, y) => x[0] - y[0]);
  const ua = new Set(), ub = new Set();
  for (const [, i, j] of pairs) if (!ua.has(i) && !ub.has(j)) { ua.add(i); ub.add(j); }
  A.dets.forEach((d, i) => { d.status = ua.has(i) ? 'unchanged' : 'removed'; });
  B.dets.forEach((d, j) => { d.status = ub.has(j) ? 'unchanged' : 'new'; });
  const classes = [...new Set([...A.dets, ...B.dets].map((d) => d.cls))].sort();
  const rows = classes.map((c) => {
    const a = A.dets.filter((d) => d.cls === c), b = B.dets.filter((d) => d.cls === c);
    return { cls: c, a: a.length, b: b.length, persisting: b.filter((d) => d.status === 'unchanged').length, added: b.filter((d) => d.status === 'new').length, removed: a.filter((d) => d.status === 'removed').length };
  });
  return { rows, geo };
}

// ------------------------------------------------------------------ report
function barsSVG(rows, keys, names, colors) {
  const W = 640, rowH = 22, top = 28, left = 120, H = top + rows.length * (rowH * keys.length + 10) + 10;
  const max = Math.max(1, ...rows.flatMap((r) => keys.map((k) => r[k])));
  let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Counts by class" style="font:12px system-ui,sans-serif">`;
  keys.forEach((k, i) => { s += `<rect x="${left + i * 110}" y="6" width="10" height="10" rx="2" fill="${colors[i]}"/><text x="${left + i * 110 + 15}" y="15" fill="#444">${escapeHtml(names[i])}</text>`; });
  rows.forEach((r, ri) => {
    const y0 = top + ri * (rowH * keys.length + 10);
    s += `<text x="${left - 8}" y="${y0 + (rowH * keys.length) / 2 + 4}" text-anchor="end" fill="#222">${escapeHtml(r.cls)}</text>`;
    keys.forEach((k, i) => { const w = ((W - left - 60) * r[k]) / max; s += `<rect x="${left}" y="${y0 + i * rowH + 3}" width="${Math.max(1, w)}" height="${rowH - 6}" rx="3" fill="${colors[i]}"/><text x="${left + w + 6}" y="${y0 + i * rowH + rowH / 2 + 4}" fill="#222">${r[k]}</text>`; });
  });
  return `${s}</svg>`;
}
export function buildReport() {
  const runs = D.change ? [D.change.A, D.change.B] : D.last ? [D.last] : [];
  if (!runs.length) return null;
  const esc = escapeHtml;
  const when = new Date().toLocaleString();
  const ctr = runs[0].bbox ? [(runs[0].bbox[0] + runs[0].bbox[2]) / 2, (runs[0].bbox[1] + runs[0].bbox[3]) / 2] : null;
  const imgs = runs.map((r) => annotate(r, { maxSide: 1400 }).toDataURL('image/jpeg', 0.85));
  let sum = '', change = '';
  const tbl = (head, rows) => `<table><thead><tr>${head.map((x) => `<th>${esc(x)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  if (D.change) {
    const { A, B, rows } = D.change;
    const tot = (k) => rows.reduce((s, r) => s + r[k], 0);
    sum = `<div class="kpis"><div><b>${tot('a')}</b><span>objects · ${esc(A.date || A.label)}</span></div><div><b>${tot('b')}</b><span>objects · ${esc(B.date || B.label)}</span></div><div class="g"><b>+${tot('added')}</b><span>new</span></div><div class="r"><b>−${tot('removed')}</b><span>gone</span></div><div><b>${tot('persisting')}</b><span>unchanged</span></div></div>`;
    change = `<h2>Change by class</h2>${barsSVG(rows, ['a', 'b'], [A.date || A.label || 'Image A', B.date || B.label || 'Image B'], ['#2a78d6', '#eb6834'])}
      ${tbl(['Class', A.date || A.label || 'Image A', B.date || B.label || 'Image B', 'Net change', 'New', 'Gone', 'Unchanged'], rows.map((r) => [r.cls, r.a, r.b, (r.b - r.a > 0 ? '+' : '') + (r.b - r.a), r.added, r.removed, r.persisting]))}
      <h2>Change map</h2><p class="meta">Outlines on the later image: <span style="color:#1baf7a">■ new</span> · <span style="color:#e34948">▢ gone (position in the earlier image)</span> · <span style="color:#8a969c">■ unchanged</span></p>
      <img src="${changeImage().toDataURL('image/jpeg', 0.85)}" alt="Change map">`;
  } else {
    const c = counts(runs[0].dets);
    sum = `<div class="kpis"><div><b>${runs[0].dets.length}</b><span>objects detected</span></div>${Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `<div><b>${v}</b><span>${esc(k)}</span></div>`).join('')}</div>`;
    change = `<h2>Counts by class</h2>${barsSVG(Object.entries(c).map(([cls, n]) => ({ cls, n })), ['n'], ['Objects'], ['#2a78d6'])}`;
  }
  const detRows = runs.flatMap((r) => r.dets.map((d, i) => {
    const ll = r.toLngLat ? r.toLngLat(d.cx, d.cy) : null;
    return [r.date || r.label, i + 1, d.cls, d.conf.toFixed(2), d.status || '', ll ? `${ll[1].toFixed(6)}, ${ll[0].toFixed(6)}` : `${Math.round(d.cx)}, ${Math.round(d.cy)} px`, r.gsd ? `${(Math.max(d.w, d.h) * r.gsd).toFixed(1)} m` : '—'];
  }));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(D.change ? 'Object change report' : 'Object detection report')}</title>
<style>body{font:14px/1.5 system-ui,Segoe UI,Roboto,sans-serif;color:#1d2a31;max-width:1040px;margin:0 auto;padding:28px 22px;background:#fff}h1{font-size:26px;margin:0}h2{font-size:18px;margin:28px 0 8px;border-bottom:2px solid #e6ebee;padding-bottom:4px}.meta{color:#5b6b74;font-size:13px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin:16px 0}.kpis div{border:1px solid #e1e6e9;border-radius:10px;padding:12px}.kpis b{display:block;font-size:26px}.kpis span{color:#5b6b74;font-size:12px}.kpis .g b{color:#14875e}.kpis .r b{color:#c62f2f}
table{border-collapse:collapse;width:100%;font-size:12.5px;margin:8px 0}th,td{border:1px solid #e1e6e9;padding:4px 7px;text-align:left}th{background:#f3f6f7}img{max-width:100%;border-radius:8px;border:1px solid #e1e6e9}.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px}figure{margin:0}figcaption{font-size:12.5px;color:#5b6b74;margin-top:4px}
.note{background:#fff8e6;border:1px solid #f0dca8;border-radius:8px;padding:10px 12px;font-size:12.5px}footer{margin-top:30px;color:#8a969c;font-size:12px;border-top:1px solid #e6ebee;padding-top:10px}@media print{body{padding:0}h2{break-after:avoid}img{break-inside:avoid}}</style></head><body>
<h1>${esc(D.change ? 'Object change report' : 'Object detection report')}</h1>
<p class="meta">${esc(state.project.name)} · generated ${esc(when)}${ctr ? ` · centre ${ctr[1].toFixed(5)}, ${ctr[0].toFixed(5)}` : ''} · ${esc(D.model.name)}</p>
${sum}${change}
<h2>Imagery & detections</h2><div class="pair">${runs.map((r, i) => `<figure><img src="${imgs[i]}" alt="Detections"><figcaption><b>${esc(r.label)}</b>${r.date ? ` · ${esc(r.date)}` : ''}${r.meta?.acquired ? ` · acquired ${esc(r.meta.acquired)}` : ''}${r.meta?.provider ? ` · ${esc(r.meta.provider)}` : ''}${r.gsd ? ` · ≈${r.gsd.toFixed(2)} m/pixel` : ''} · ${r.dets.length} objects</figcaption></figure>`).join('')}</div>
<h2>Parameters</h2>${tbl(['Setting', 'Value'], [['Model', D.model.name], ['Classes', [...D.classes].join(', ')], ['Confidence threshold', D.conf], ['Overlap suppression (IoU)', D.iou], ...(D.change ? [['Match distance', `${D.matchM} m (or 35 % of object length)`]] : []), ['Imagery detail', runs[0].gsd ? `zoom ${runs[0].z ?? '—'}, ≈${runs[0].gsd.toFixed(2)} m/pixel` : 'native picture resolution']])}
<h2>Detections (${detRows.length})</h2>${tbl(['Image', '#', 'Class', 'Confidence', 'Status', 'Location', 'Length'], detRows.slice(0, 500))}${detRows.length > 500 ? '<p class="meta">First 500 rows shown.</p>' : ''}
<h2>Method & limitations</h2><div class="note">Objects were detected automatically with a deep-learning model (oriented bounding boxes) trained on the DOTA aerial dataset, run in the browser on the imagery shown. Counts are estimates: small, partly hidden or unusual objects may be missed, and look-alike shapes can be false detections — review the annotated images. Change status compares positions of objects of the same class between the two images; imagery from different dates can be offset by several metres. Web imagery release dates (Wayback) are publication dates; the acquisition date is shown where Esri metadata is available.</div>
<footer>${esc(APP.name)} ${esc(APP.version)} · created by ${esc(APP.creator)}, ${esc(APP.creatorTitle)}</footer></body></html>`;
}
function changeImage() {
  const { A, B } = D.change;
  const merged = { ...B, dets: [...B.dets, ...A.dets.filter((d) => d.status === 'removed').map((d) => (A.toLngLat && B.toLngLat ? reproject(d, A, B) : d))] };
  return annotate(merged, { maxSide: 1800, status: true });
}
function reproject(d, A, B) { // A pixel → lon/lat → B pixel (both tile mosaics share zoom, so this is a shift)
  const [lng, lat] = A.toLngLat(d.cx, d.cy), [bx, by] = B.toLngLat(0, 0);
  const z = B.z ?? D.zoom, [gx, gy] = globalPxOf(lng, lat, z), [g0x, g0y] = globalPxOf(bx, by, z);
  const dx = gx - g0x - d.cx, dy = gy - g0y - d.cy;
  return { ...d, cx: d.cx + dx, cy: d.cy + dy, poly: d.poly.map(([x, y]) => [x + dx, y + dy]) };
}

// ------------------------------------------------------------------ run
async function runOne(which, prog) {
  const t0 = performance.now();
  prog(`Loading imagery ${which}…`, 0);
  const src = await acquire(which, (f) => prog(`Loading imagery ${which}… ${Math.round(f * 100)}%`, f * 0.3));
  if (src.failed) toast(`${src.failed} imagery tile(s) could not be loaded — those areas appear grey.`, 'warn');
  const dets = await detectCanvas(src.canvas, { upscale: !src.gsd, gsd: src.gsd }, (f, k, n) => prog(`Detecting objects ${which}… tile ${k}/${n}`, 0.3 + f * 0.7));
  const run = { id: Date.now() + which, ...src, dets, ms: performance.now() - t0, z: src.z };
  return run;
}
function progressUI() {
  const bar = h('div', { class: 'od-prog' }, h('i'));
  const txt = h('span', { class: 'small' }, 'Starting…');
  const box = h('div', { class: 'od-progress' }, txt, bar, btn('Cancel', () => { D.cancel = true; }, 'btn tiny'));
  return { box, set: (t, f) => { txt.textContent = t; bar.firstChild.style.width = `${Math.round(f * 100)}%`; } };
}
async function run() {
  if (D.busy) return;
  if (!D.classes.size) return toast('Choose at least one object class.', 'warn');
  D.busy = true; D.cancel = false;
  const out = body.querySelector('.od-out');
  const p = progressUI();
  setKids(out, p.box);
  try {
    if (D.mode === 'compare') {
      const A = await runOne('A', (t, f) => p.set(t, f / 2));
      const B = await runOne('B', (t, f) => p.set(t, 0.5 + f / 2));
      const m = matchRuns(A, B);
      D.change = { A, B, rows: m.rows, geo: m.geo };
      D.last = null;
      if (m.geo) {
        const fa = toFeatures(A).filter((f) => f.properties.status === 'removed'), fb = toFeatures(B);
        const l = addVectorLayer({ type: 'FeatureCollection', features: [...fb, ...fa] }, `Object change ${A.date || 'A'} → ${B.date || 'B'}`, { source: 'GeoVision object detection', kind: 'Analysis product (object change)' });
        classStyle(l, 'status', { new: '#1baf7a', removed: '#e34948', unchanged: '#8a969c' });
        if (D.addImagery && B.template) addTileLayer({ name: `Imagery ${B.date || B.label}`, tiles: [B.template], maxzoom: 23, attribution: WAYBACK_ATTR, meta: { acquisition: B.meta?.acquired || B.date } });
      }
      record();
    } else {
      const R = await runOne('A', p.set);
      D.last = R; D.change = null;
      if (R.toLngLat) {
        if (D.addImagery && R.template && R.template !== ESRI_LATEST) addTileLayer({ name: `Imagery ${R.date || R.label}`, tiles: [R.template], maxzoom: 23, attribution: WAYBACK_ATTR, meta: { acquisition: R.meta?.acquired || R.date } });
        if (R.dets.length) { const l = addVectorLayer({ type: 'FeatureCollection', features: toFeatures(R) }, `Detections · ${R.date || R.label}`, { source: 'GeoVision object detection', kind: 'Analysis product (object detection)', model: D.model.name }); classStyle(l); }
      }
      record();
    }
    D.runs.unshift(D.change ? { label: `Change ${D.change.A.date || 'A'} → ${D.change.B.date || 'B'}`, change: D.change } : { label: `${D.last.label} · ${D.last.dets.length} objects`, run: D.last });
    renderPanel();
    body?.querySelector('.od-out')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) {
    setKids(out, h('p', { class: 'callout' }, e.message));
    if (!/cancel/i.test(e.message)) toast(`Object detection: ${e.message}`, 'error');
  } finally { D.busy = false; D.cancel = false; setStatus('Ready'); }
}
function record() {
  if (D.change) {
    const { A, B, rows } = D.change;
    pushResult({ title: `Object change ${A.date || A.label} → ${B.date || B.label}`, kind: 'Object detection (change)', notes: [`Model: ${D.model.name}`, `Confidence ≥ ${D.conf}`],
      table: { headers: ['Class', A.date || 'A', B.date || 'B', 'New', 'Gone', 'Unchanged'], rows: rows.map((r) => [r.cls, r.a, r.b, r.added, r.removed, r.persisting]) },
      chart: { xAxis: { type: 'category', data: rows.map((r) => r.cls) }, yAxis: { type: 'value', name: 'Objects' }, legend: {}, series: [{ name: A.date || 'A', type: 'bar', data: rows.map((r) => r.a), itemStyle: { color: '#2a78d6' } }, { name: B.date || 'B', type: 'bar', data: rows.map((r) => r.b), itemStyle: { color: '#eb6834' } }] } });
  } else {
    const c = Object.entries(counts(D.last.dets));
    pushResult({ title: `Object detection · ${D.last.label}`, kind: 'Object detection', notes: [`Model: ${D.model.name}`, `${D.last.dets.length} objects, confidence ≥ ${D.conf}`],
      table: { headers: ['Class', 'Count'], rows: c }, chart: { xAxis: { type: 'category', data: c.map((x) => x[0]) }, yAxis: { type: 'value', name: 'Objects' }, series: [{ type: 'bar', data: c.map((x) => x[1]), itemStyle: { color: '#2a78d6' } }] } });
  }
}

// ------------------------------------------------------------------ panel
function sourcePicker(which) {
  const key = which === 'A' ? 'srcA' : 'srcB';
  const fileName = h('span', { class: 'small muted ellipsis' }, D.images[which]?.name || 'no file chosen');
  return h('div', { class: 'od-src' },
    select(sourceOptions(), D[key], (v) => { D[key] = v; renderPanel(); }, { 'aria-label': `Imagery ${which}` }),
    D[key] === 'img' ? h('div', { class: 'row' }, btn('Choose picture…', async () => { const [f] = await pickFile('image/*'); if (f) { D.images[which] = f; fileName.textContent = f.name; } }, 'btn small'), fileName) : null);
}
function areaInfo() {
  const b = areaBBox(), lat = (b[1] + b[3]) / 2, e = tileEstimate(b, D.zoom);
  const big = e.w * e.h > 6000 * 6000;
  return h('p', { class: `small ${big ? 'od-warn' : 'muted'}` }, `${state.aoi ? 'Area of interest' : 'Current map view'} · ≈${gsdAt(lat, D.zoom).toFixed(2)} m/pixel · ${fmt(e.w, 0)} × ${fmt(e.h, 0)} px (${e.tiles} tiles)${big ? ' — too large: zoom in or lower the detail' : ''}`);
}
function classChips() {
  return h('div', { class: 'od-classes' }, D.model.classes.map((c) => h('label', { class: `od-chip ${D.classes.has(c) ? 'on' : ''}`, style: { '--c': colorOf(c) } },
    h('input', { type: 'checkbox', checked: D.classes.has(c), onchange: (e) => { e.target.checked ? D.classes.add(c) : D.classes.delete(c); e.target.parentNode.classList.toggle('on', e.target.checked); } }), h('i'), c)));
}
function resultsView() {
  if (D.change) {
    const { A, B, rows } = D.change;
    const tot = (k) => rows.reduce((s, r) => s + r[k], 0);
    const img = changeImage();
    img.className = 'od-img';
    return h('div', { class: 'od-res' },
      h('div', { class: 'od-kpis' }, kpi(tot('a'), A.date || A.label || 'Image A'), kpi(tot('b'), B.date || B.label || 'Image B'), kpi(`+${tot('added')}`, 'new', 'g'), kpi(`−${tot('removed')}`, 'gone', 'r')),
      table(['Class', A.date || 'A', B.date || 'B', 'Δ', 'New', 'Gone'], rows.map((r) => [h('span', { class: 'od-cls', style: { '--c': colorOf(r.cls) } }, r.cls), String(r.a), String(r.b), `${r.b - r.a > 0 ? '+' : ''}${r.b - r.a}`, String(r.added), String(r.removed)])),
      h('a', { href: '#', class: 'od-imgwrap', title: 'Open full size', onclick: (e) => { e.preventDefault(); openImage(img.toDataURL('image/png')); } }, img),
      h('p', { class: 'hint' }, 'Green = new, red dashed = gone (earlier position), grey = unchanged.'),
      outputButtons());
  }
  if (!D.last) return h('p', { class: 'hint' }, 'Results appear here.');
  const R = D.last, c = counts(R.dets);
  const img = annotate(R, { maxSide: 1400 }); img.className = 'od-img';
  return h('div', { class: 'od-res' },
    h('div', { class: 'od-kpis' }, kpi(R.dets.length, 'objects'), ...Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => kpi(v, k))),
    h('a', { href: '#', class: 'od-imgwrap', title: 'Open full size', onclick: (e) => { e.preventDefault(); openImage(annotate(R, { maxSide: 4000 }).toDataURL('image/png')); } }, img),
    h('p', { class: 'small muted' }, `${R.label}${R.meta?.acquired ? ` · acquired ${R.meta.acquired}` : ''}${R.meta?.provider ? ` · ${R.meta.provider}` : ''}${R.gsd ? ` · ≈${R.gsd.toFixed(2)} m/px` : ''} · ${(R.ms / 1000).toFixed(1)} s`),
    outputButtons());
}
const kpi = (v, label, cls = '') => h('div', { class: `od-kpi ${cls}` }, h('b', null, String(v)), h('span', null, label));
function outputButtons() {
  return h('div', { class: 'row wrap' },
    btn('Report (HTML)', () => { const html = buildReport(); if (html) download(`${slug(D.change ? 'object-change-report' : 'object-detection-report')}.html`, html, 'text/html'); }, 'btn small primary'),
    btn('Print / PDF', () => { const html = buildReport(); const w = window.open('', '_blank'); if (!w) return toast('Allow pop-ups to print the report.', 'warn'); w.document.write(html); w.document.close(); setTimeout(() => w.print(), 600); }, 'btn small'),
    btn('Annotated image', () => { const R = D.change ? null : D.last; const cv = R ? annotate(R, { maxSide: 6000 }) : changeImage(); cv.toBlob((b) => download('detections.png', b, 'image/png')); }, 'btn small'),
    btn('CSV', () => {
      const runs = D.change ? [D.change.A, D.change.B] : [D.last];
      const rows = [['image', 'date', 'class', 'confidence', 'status', 'lon', 'lat', 'px', 'py', 'length_m']];
      for (const r of runs) for (const d of r.dets) { const ll = r.toLngLat ? r.toLngLat(d.cx, d.cy) : ['', '']; rows.push([r.label, r.date || '', d.cls, d.conf.toFixed(3), d.status || '', ll[0], ll[1], Math.round(d.cx), Math.round(d.cy), r.gsd ? (Math.max(d.w, d.h) * r.gsd).toFixed(1) : '']); }
      download('detections.csv', rows.map((r) => r.join(',')).join('\n'), 'text/csv');
    }, 'btn small'));
}
function openImage(url) {
  const w = window.open('', '_blank');
  if (w) { w.document.write(`<title>Detections</title><body style="margin:0;background:#111"><img src="${url}" style="max-width:100%;display:block;margin:auto">`); w.document.close(); }
}
function renderPanel() {
  if (!body) return;
  setKids(body,
    helpBlock({ description: 'Finds aircraft, ships, helicopters, vehicles, storage tanks and more in high-resolution imagery with a deep-learning model running in your browser, maps them, counts them and compares two dates.', limits: 'Works best at 0.3–1.2 m/pixel (zoom 16–18 on Esri imagery). Counts are estimates — review the annotated image. Nothing is uploaded.' }),
    h('div', { class: 'seg' }, [['detect', 'Detect objects'], ['compare', 'Compare two dates']].map(([m, lab]) => h('button', { type: 'button', class: D.mode === m ? 'active' : '', onclick: () => { D.mode = m; renderPanel(); } }, lab))),
    section(D.mode === 'compare' ? 'Imagery' : 'Imagery',
      D.mode === 'compare' ? h('div', { class: 'od-pair' }, field('Earlier (A)', sourcePicker('A')), field('Later (B)', sourcePicker('B'))) : field('Source', sourcePicker('A')),
      h('div', { class: 'row wrap' },
        btn(waybackList ? 'Reload Wayback list' : 'Load Esri Wayback releases', async () => { try { waybackList = await loadWayback(); versionsHere = null; renderPanel(); } catch (e) { toast(e.message, 'error'); } }, 'btn tiny'),
        btn('Only versions with changes here', async () => {
          try { const c = map.getCenter(); setStatus('Finding imagery versions here…'); waybackList = waybackList || await loadWayback(); versionsHere = (await versionsAt(c.lng, c.lat, 16)).reverse(); toast(`${versionsHere.length} distinct imagery version(s) at the map centre.`, 'ok'); renderPanel(); } catch (e) { toast(e.message, 'error'); } finally { setStatus('Ready'); }
        }, 'btn tiny')),
      (D.mode === 'compare' ? [D.srcA, D.srcB] : [D.srcA]).some((v) => v !== 'img') ? [
        field('Detail', select([15, 16, 17, 18, 19].map((z) => ({ value: String(z), label: `Zoom ${z}${z === 17 ? ' (recommended)' : ''}` })), String(D.zoom), (v) => { D.zoom = +v; renderPanel(); })),
        areaInfo()] : null),
    section('Detector', h('div', { class: 'seg' }, [['yolo', 'AI model (YOLO · optical or SAR)'], ['cfar', 'SAR ships (CFAR · no model)']].map(([m, lab]) => h('button', { type: 'button', class: D.method === m ? 'active' : '', onclick: () => { D.method = m; renderPanel(); } }, lab))),
      D.method === 'cfar' ? [
        h('p', { class: 'hint' }, 'Classical constant-false-alarm-rate detector for SAR images (Sentinel-1, Umbra, Capella, ICEYE): finds bright targets (ships, platforms) against darker water. No model download, works offline. Load a SAR layer (Imagery → Open data, or Sentinel-1) and choose it as the source.'),
        row(field('Sensitivity k (lower = more)', num(D.cfar.k, { min: 2, max: 12, step: 0.5, onchange: (e) => { D.cfar.k = +e.target.value || 5; } })),
          field('Min length (m)', num(D.cfar.minM, { min: 1, max: 200, onchange: (e) => { D.cfar.minM = +e.target.value || 12; } })),
          field('Max length (m)', num(D.cfar.maxM, { min: 20, max: 2000, onchange: (e) => { D.cfar.maxM = +e.target.value || 450; } }))),
        h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: D.cfar.land, onchange: (e) => { D.cfar.land = e.target.checked; } }), 'Ignore bright land / harbour areas'),
      ] : null),
    D.method === 'cfar' ? null : section('Objects', classChips(),
      row(field('Min. confidence', num(D.conf, { min: 0.05, max: 0.95, step: 0.05, onchange: (e) => { D.conf = Math.max(0.05, Math.min(0.95, +e.target.value || 0.3)); } })),
        field('Overlap IoU', num(D.iou, { min: 0.1, max: 0.9, step: 0.05, onchange: (e) => { D.iou = +e.target.value || 0.3; } })),
        D.mode === 'compare' ? field('Match within (m)', num(D.matchM, { min: 2, max: 500, onchange: (e) => { D.matchM = +e.target.value || 20; } })) : null),
      h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: D.addImagery, onchange: (e) => { D.addImagery = e.target.checked; } }), 'Add the analysed Wayback imagery as a layer')),
    D.method === 'cfar' ? null : section('Model',
      h('div', { class: 'od-model-cur' }, h('b', null, D.model.name), h('small', { class: 'muted' }, `${D.model.classes.length} classes · ${D.model.input} px${D.customBuf ? ` · ${fmt(D.customBuf.byteLength / 1048576, 1)} MB` : ''}`)),
      h('div', { class: 'row wrap' },
        btn('Change / import model…', openModels, 'btn tiny'),
        btn('Training studio…', () => import('./train.js').then((t) => t.openTraining()), 'btn tiny')),
      h('p', { class: 'hint' }, 'Import any YOLO (v8 / 11 / 26, detect or OBB) ONNX model — class names are read from the file — or train your own on annotated imagery. Free models: see models/README.md.')),
    h('div', { class: 'od-go' }, btn(h('span', { html: `${svg('<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/><path d="M8 11h6M11 8v6"/>', 16)}<span>${D.mode === 'compare' ? 'Detect & compare' : 'Detect objects'}</span>` }), run, 'btn primary wide')),
    h('div', { class: 'od-out' }, resultsView()),
    D.runs.length > 1 ? section('Earlier runs', h('ul', { class: 'od-runs' }, D.runs.slice(0, 8).map((r) => h('li', null, h('button', { type: 'button', class: 'link-btn', onclick: () => { if (r.change) { D.change = r.change; D.last = null; } else { D.last = r.run; D.change = null; } renderPanel(); } }, r.label))))) : null);
}
export function openDetect(opts = {}) {
  if (opts.mode) D.mode = opts.mode;
  if (opts.method) D.method = opts.method;
  if (opts.srcA) D.srcA = opts.srcA;
  if (opts.srcB) D.srcB = opts.srcB;
  body = h('div', { class: 'od-panel' });
  const mine = body;
  renderPanel();
  openPanel('Object detection', body, { wide: true, onClose: () => { if (body === mine) body = null; } });
  if (!waybackList) loadWayback().then((w) => { waybackList = w; renderPanel(); }).catch(() => {});
  ensureActiveModel().then(() => renderPanel()).catch((e) => toast(`Active model could not be loaded: ${e.message}`, 'warn'));
}
bus.on('layers', () => { if (body && !D.busy && !body.contains(document.activeElement)) renderPanel(); });
export { D as detectState };
export { iou as boxIoU, corners as boxCorners };
/** Make a resolved registry model the active detector. */
export function setDetectorModel({ model, buf, id }) {
  D.model = { ...DETECT_MODEL, ...model, url: model.url || (buf ? null : DETECT_MODEL.url) };
  D.customBuf = buf || null; D.modelId = id; D.session = null;
  D.classes = new Set(id === 'builtin' ? ['plane', 'ship', 'helicopter', 'large vehicle', 'small vehicle', 'storage tank'] : D.model.classes);
}
export async function ensureActiveModel() {
  const id = activeModelId();
  if (D.modelId === id || (!D.modelId && id === 'builtin')) return;
  setDetectorModel(await resolveModel(id));
}
bus.on('model-active', (r) => { setDetectorModel(r); if (body) renderPanel(); });
