// Georeferencer: give a plain image (scanned map, drone photo, sketch,
// screenshot) real-world coordinates. Two workflows:
//  • Control points (GCPs): click a spot on the image, then the same spot on
//    the map. Similarity (≥2), affine (≥3), projective (≥4) or 2nd-order
//    polynomial (≥6) transforms with residuals and RMSE.
//  • Quick placement: drag the image's four corners on the map.
// Output: an RGB raster layer, a GeoTIFF, or a world file (.pgw/.jgw + .prj).
import { map, state } from './map.js';
import { h, bus, toast, setKids, download, slug, pickFile, readFileAs, fmt, debounce } from './util.js';
import { openPanel, field, select, btn, num, row, section, helpBlock, table } from './ui.js';
import { addRasterLayer } from './layers.js';
import { drawOpts } from './draw.js';
import { svg } from './icons.js';

const R = 6378137;
const toM = ([lng, lat]) => [(lng * Math.PI / 180) * R, Math.log(Math.tan(Math.PI / 4 + (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 360)) * R];
const toLL = ([x, y]) => [(x / R) * 180 / Math.PI, (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * 180 / Math.PI];

const G = { img: null, name: '', w: 0, h: 0, pixels: null, gcps: [], method: 'affine', mode: 'gcp', arm: null, pending: null, corners: null, opacity: 0.7, outMax: 2048, preview: true, view: { s: 1, x: 0, y: 0 } };
const METHODS = [
  { value: 'similarity', label: 'Similarity (shift, scale, rotate) — ≥2 points', min: 2 },
  { value: 'affine', label: 'Affine (1st-order polynomial) — ≥3 points', min: 3 },
  { value: 'projective', label: 'Projective (perspective) — ≥4 points', min: 4 },
  { value: 'poly2', label: 'Polynomial 2nd order — ≥6 points', min: 6 },
];
let body = null, viewer = null, mapMarkers = [], cornerMarkers = [];

// ------------------------------------------------------------------ maths
function solveLS(A, b) {
  // normal equations (AᵀA)x = Aᵀb with Gauss–Jordan elimination
  const n = A[0].length;
  const M = Array.from({ length: n }, () => new Float64Array(n + 1));
  for (let r = 0; r < A.length; r++) for (let i = 0; i < n; i++) { M[i][n] += A[r][i] * b[r]; for (let j = 0; j < n; j++) M[i][j] += A[r][i] * A[r][j]; }
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) throw new Error('Control points are degenerate (e.g. all on one line). Spread them out.');
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
function normalizer(pts) {
  const n = pts.length, mx = pts.reduce((s, p) => s + p[0], 0) / n, my = pts.reduce((s, p) => s + p[1], 0) / n;
  const sc = Math.sqrt(pts.reduce((s, p) => s + (p[0] - mx) ** 2 + (p[1] - my) ** 2, 0) / n) || 1;
  return { f: (p) => [(p[0] - mx) / sc, (p[1] - my) / sc], inv: (p) => [p[0] * sc + mx, p[1] * sc + my] };
}
/** Fit a transform src→dst. Returns a function p → p. */
export function fitTransform(method, src, dst) {
  const ns = normalizer(src), nd = normalizer(dst);
  const S = src.map(ns.f), D = dst.map(nd.f);
  let fn;
  if (method === 'similarity') {
    const A = [], b = [];
    S.forEach(([u, v], i) => { A.push([u, -v, 1, 0]); b.push(D[i][0]); A.push([v, u, 0, 1]); b.push(D[i][1]); });
    const [a, bb, c, d] = solveLS(A, b);
    fn = ([u, v]) => [a * u - bb * v + c, bb * u + a * v + d];
    // allow mirror (image y-down vs map y-up) by also trying the reflected model and keeping the better
    const A2 = [], b2 = [];
    S.forEach(([u, v], i) => { A2.push([u, v, 1, 0]); b2.push(D[i][0]); A2.push([v, -u, 0, 1]); b2.push(D[i][1]); });
    const [a2, c2, e2, f2] = solveLS(A2, b2);
    const fn2 = ([u, v]) => [a2 * u + c2 * v + e2, c2 * u - a2 * v + f2];
    const err = (f) => S.reduce((s, p, i) => { const q = f(p); return s + (q[0] - D[i][0]) ** 2 + (q[1] - D[i][1]) ** 2; }, 0);
    if (err(fn2) < err(fn)) fn = fn2;
  } else if (method === 'affine') {
    const A = S.map(([u, v]) => [u, v, 1]);
    const cx = solveLS(A, D.map((p) => p[0])), cy = solveLS(A, D.map((p) => p[1]));
    fn = ([u, v]) => [cx[0] * u + cx[1] * v + cx[2], cy[0] * u + cy[1] * v + cy[2]];
  } else if (method === 'projective') {
    const A = [], b = [];
    S.forEach(([u, v], i) => {
      const [X, Y] = D[i];
      A.push([u, v, 1, 0, 0, 0, -X * u, -X * v]); b.push(X);
      A.push([0, 0, 0, u, v, 1, -Y * u, -Y * v]); b.push(Y);
    });
    const [a, bb, c, d, e, f, g, hh] = solveLS(A, b);
    fn = ([u, v]) => { const w = g * u + hh * v + 1; return [(a * u + bb * v + c) / w, (d * u + e * v + f) / w]; };
  } else {
    const terms = ([u, v]) => [1, u, v, u * u, u * v, v * v];
    const A = S.map(terms);
    const cx = solveLS(A, D.map((p) => p[0])), cy = solveLS(A, D.map((p) => p[1]));
    fn = (p) => { const t = terms(p); return [t.reduce((s, x, i) => s + x * cx[i], 0), t.reduce((s, x, i) => s + x * cy[i], 0)]; };
  }
  return (p) => nd.inv(fn(ns.f(p)));
}

// ------------------------------------------------------------------ model
const minPts = () => METHODS.find((m) => m.value === G.method).min;
const activeGcps = () => G.gcps.filter((g) => g.on !== false && g.lng != null && g.px != null);
function currentModel() {
  if (G.mode === 'corners') {
    if (!G.corners) return null;
    const src = [[0, 0], [G.w, 0], [G.w, G.h], [0, G.h]];
    const dst = G.corners.map(toM);
    return { fwd: fitTransform('projective', src, dst), inv: fitTransform('projective', dst, src), method: 'projective', rmse: 0 };
  }
  const gs = activeGcps();
  if (gs.length < minPts()) return null;
  const src = gs.map((g) => [g.px, g.py]), dst = gs.map((g) => toM([g.lng, g.lat]));
  const fwd = fitTransform(G.method, src, dst), inv = fitTransform(G.method, dst, src);
  let ss = 0;
  for (const g of G.gcps) {
    if (g.lng == null || g.px == null) { g.res = null; continue; }
    const p = fwd([g.px, g.py]), q = toM([g.lng, g.lat]);
    const k = Math.cos((g.lat * Math.PI) / 180); // mercator metres → ground metres
    g.res = Math.hypot(p[0] - q[0], p[1] - q[1]) * k;
    if (g.on !== false) ss += g.res ** 2;
  }
  return { fwd, inv, method: G.method, rmse: Math.sqrt(ss / gs.length) };
}

/** Warp the image onto an EPSG:3857 grid. */
function warp(model, maxDim) {
  const edge = [];
  for (let i = 0; i <= 20; i++) { const t = i / 20; edge.push([t * G.w, 0], [G.w, t * G.h], [(1 - t) * G.w, G.h], [0, (1 - t) * G.h]); }
  const pts = edge.map(model.fwd).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const bbox = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const bw = bbox[2] - bbox[0], bh = bbox[3] - bbox[1];
  if (!(bw > 0 && bh > 0)) throw new Error('The transform collapses the image — check the control points.');
  const s = Math.min(maxDim / Math.max(bw, bh), Math.max(G.w, G.h) * 1.2 / Math.max(bw, bh));
  const W = Math.max(2, Math.round(bw * s)), H = Math.max(2, Math.round(bh * s));
  const px = bw / W, py = bh / H;
  const out = new ImageData(W, H);
  const d = out.data, src = G.pixels.data, sw = G.w, sh = G.h;
  for (let r = 0; r < H; r++) {
    const Y = bbox[3] - (r + 0.5) * py;
    for (let c = 0; c < W; c++) {
      const [u, v] = model.inv([bbox[0] + (c + 0.5) * px, Y]);
      if (!(u >= 0 && v >= 0 && u < sw && v < sh)) continue;
      // bilinear
      const x0 = Math.min(sw - 2, Math.max(0, Math.floor(u - 0.5))), y0 = Math.min(sh - 2, Math.max(0, Math.floor(v - 0.5)));
      const fx = Math.min(1, Math.max(0, u - 0.5 - x0)), fy = Math.min(1, Math.max(0, v - 0.5 - y0));
      const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
      const o = (r * W + c) * 4;
      for (let k = 0; k < 4; k++) d[o + k] = (src[i00 + k] * (1 - fx) + src[i10 + k] * fx) * (1 - fy) + (src[i01 + k] * (1 - fx) + src[i11 + k] * fx) * fy;
    }
  }
  return { bbox, width: W, height: H, data: out };
}
const bboxCoords = (b) => [[b[0], b[3]], [b[2], b[3]], [b[2], b[1]], [b[0], b[1]]].map(toLL);

// ------------------------------------------------------------------ map overlay + markers
function clearOverlay() {
  if (map.getLayer('ov-georef')) map.removeLayer('ov-georef');
  if (map.getSource('ov-georef')) map.removeSource('ov-georef');
}
function showOverlay(url, coords) {
  const src = map.getSource('ov-georef');
  if (src) src.updateImage({ url, coordinates: coords });
  else {
    map.addSource('ov-georef', { type: 'image', url, coordinates: coords });
    map.addLayer({ id: 'ov-georef', type: 'raster', source: 'ov-georef', paint: { 'raster-opacity': G.opacity, 'raster-fade-duration': 0 } });
  }
  map.setPaintProperty('ov-georef', 'raster-opacity', G.opacity);
}
const refreshPreview = debounce(() => {
  if (!G.img) return;
  if (G.mode === 'corners') { if (G.corners) showOverlay(G.img.src, G.corners); return; }
  if (!G.preview) return clearOverlay();
  let m = null;
  try { m = currentModel(); } catch { m = null; }
  if (!m) return clearOverlay();
  try {
    const wp = warp(m, 700);
    const cv = document.createElement('canvas'); cv.width = wp.width; cv.height = wp.height;
    cv.getContext('2d').putImageData(wp.data, 0, 0);
    showOverlay(cv.toDataURL('image/png'), bboxCoords(wp.bbox));
  } catch { clearOverlay(); }
}, 250);
function pinEl(n, cls) { return h('div', { class: `gr-pin ${cls}` }, h('span', null, String(n))); }
function syncMapMarkers() {
  mapMarkers.forEach((m) => m.remove());
  mapMarkers = [];
  if (G.mode !== 'gcp') return;
  G.gcps.forEach((g, i) => {
    if (g.lng == null) return;
    const mk = new maplibregl.Marker({ element: pinEl(i + 1, g.on === false ? 'off' : ''), draggable: true, anchor: 'bottom' }).setLngLat([g.lng, g.lat]).addTo(map);
    mk.on('dragend', () => { const p = mk.getLngLat(); g.lng = p.lng; g.lat = p.lat; update(); });
    mapMarkers.push(mk);
  });
}
function syncCornerMarkers() {
  cornerMarkers.forEach((m) => m.remove());
  cornerMarkers = [];
  if (G.mode !== 'corners' || !G.corners) return;
  G.corners.forEach((c, i) => {
    const mk = new maplibregl.Marker({ element: h('div', { class: 'gr-corner', title: ['Top-left', 'Top-right', 'Bottom-right', 'Bottom-left'][i] }), draggable: true }).setLngLat(c).addTo(map);
    mk.on('drag', () => { const p = mk.getLngLat(); G.corners[i] = [p.lng, p.lat]; showOverlay(G.img.src, G.corners); });
    mk.on('dragend', () => renderPanel());
    cornerMarkers.push(mk);
  });
}
function initCorners() {
  const b = map.getBounds();
  const c = map.getCenter();
  const spanX = (b.getEast() - b.getWest()) * 0.3, ar = G.h / G.w;
  const cM = toM([c.lng, c.lat]), wM = toM([c.lng + spanX, c.lat])[0] - cM[0], hM = wM * ar;
  G.corners = [[-wM, hM], [wM, hM], [wM, -hM], [-wM, -hM]].map(([dx, dy]) => toLL([cM[0] + dx, cM[1] + dy]));
}

// ------------------------------------------------------------------ image viewer (pan / zoom / click)
function buildViewer() {
  const img = h('img', { src: G.img.src, alt: G.name, draggable: 'false' });
  const layer = h('div', { class: 'gr-layer' }, img);
  const pins = h('div', { class: 'gr-pins' });
  layer.append(pins);
  const el = h('div', { class: `gr-viewer ${G.arm === 'img' ? 'armed' : ''}`, tabindex: '0', 'aria-label': 'Image viewer: scroll to zoom, drag to pan, click to place a control point' }, layer,
    h('div', { class: 'gr-vtools' },
      h('button', { type: 'button', class: 'icon-btn', title: 'Zoom in', onclick: () => zoomAt(1.4) }, '+'),
      h('button', { type: 'button', class: 'icon-btn', title: 'Zoom out', onclick: () => zoomAt(1 / 1.4) }, '−'),
      h('button', { type: 'button', class: 'icon-btn', title: 'Fit', onclick: () => { fit(); apply(); }, html: svg('<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>', 15) })));
  const fit = () => { const r = el.getBoundingClientRect(); const s = Math.min(r.width / G.w, r.height / G.h) || 1; G.view = { s, x: (r.width - G.w * s) / 2, y: (r.height - G.h * s) / 2 }; };
  const apply = () => {
    layer.style.transform = `translate(${G.view.x}px, ${G.view.y}px) scale(${G.view.s})`;
    pins.style.setProperty('--inv', String(1 / G.view.s));
  };
  const zoomAt = (f, cx, cy) => {
    const r = el.getBoundingClientRect();
    cx = cx ?? r.width / 2; cy = cy ?? r.height / 2;
    const s2 = Math.max(0.02, Math.min(40, G.view.s * f));
    G.view.x = cx - ((cx - G.view.x) * s2) / G.view.s; G.view.y = cy - ((cy - G.view.y) * s2) / G.view.s; G.view.s = s2;
    apply();
  };
  el.addEventListener('wheel', (e) => { e.preventDefault(); const r = el.getBoundingClientRect(); zoomAt(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  let drag = null;
  el.addEventListener('pointerdown', (e) => { if (e.target.closest('button')) return; drag = { x: e.clientX, y: e.clientY, vx: G.view.x, vy: G.view.y, moved: false }; el.setPointerCapture(e.pointerId); });
  el.addEventListener('pointermove', (e) => { if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (Math.hypot(dx, dy) > 3) drag.moved = true; if (drag.moved) { G.view.x = drag.vx + dx; G.view.y = drag.vy + dy; apply(); } });
  el.addEventListener('pointerup', (e) => {
    const d = drag; drag = null;
    if (!d || d.moved || G.mode !== 'gcp') return;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left - G.view.x) / G.view.s, py = (e.clientY - r.top - G.view.y) / G.view.s;
    if (px < 0 || py < 0 || px > G.w || py > G.h) return;
    imageClick(px, py);
  });
  const drawPins = () => setKids(pins, G.gcps.map((g, i) => (g.px == null ? null : h('div', { class: `gr-ipin ${g.on === false ? 'off' : ''} ${G.pending === g ? 'pending' : ''}`, style: { left: `${g.px}px`, top: `${g.py}px` } }, h('span', null, String(i + 1))))));
  el._pins = drawPins;
  requestAnimationFrame(() => { if (!G.view.fitted) { fit(); G.view.fitted = true; } apply(); drawPins(); });
  return el;
}

// ------------------------------------------------------------------ GCP capture
function imageClick(px, py) {
  if (G.pending && G.pending.lng == null) { G.pending.px = px; G.pending.py = py; }
  else { const g = { px, py, lng: null, lat: null, on: true }; G.gcps.push(g); G.pending = g; }
  G.arm = 'map';
  armMap();
  renderPanel();
}
function armMap() {
  map.getCanvas().style.cursor = 'crosshair';
  drawOpts.captureClick = (e) => {
    const g = G.pending;
    if (!g) return;
    g.lng = e.lngLat.lng; g.lat = e.lngLat.lat;
    G.pending = null; G.arm = 'img';
    disarmMap();
    update();
    toast(`Control point ${G.gcps.indexOf(g) + 1} added. Click the next spot on the image.`, 'ok', { timeout: 2500 });
  };
}
function disarmMap() { drawOpts.captureClick = null; map.getCanvas().style.cursor = ''; }
function update() { syncMapMarkers(); refreshPreview(); renderPanel(); bus.emit('georef'); }

// ------------------------------------------------------------------ load / outputs
async function loadImage() {
  const [f] = await pickFile('image/png,image/jpeg,image/webp,image/gif,image/bmp,.png,.jpg,.jpeg,.webp,.gif,.bmp');
  if (!f) return;
  const url = await readFileAs(f, 'dataurl');
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('Image could not be decoded.')); img.src = url; });
  const maxPx = 4096;
  const s = Math.min(1, maxPx / Math.max(img.width, img.height));
  const cv = document.createElement('canvas');
  cv.width = Math.round(img.width * s); cv.height = Math.round(img.height * s);
  const ctx = cv.getContext('2d');
  ctx.drawImage(img, 0, 0, cv.width, cv.height);
  if (s < 1) toast(`Large image downsampled to ${cv.width}×${cv.height} px for georeferencing.`, 'info');
  Object.assign(G, { img: s < 1 ? Object.assign(new Image(), { src: cv.toDataURL('image/jpeg', 0.92) }) : img, name: f.name.replace(/\.\w+$/, ''), w: cv.width, h: cv.height, pixels: ctx.getImageData(0, 0, cv.width, cv.height), gcps: [], pending: null, corners: null, view: { s: 1, x: 0, y: 0 }, arm: 'img' });
  initCorners();
  clearOverlay();
  syncCornerMarkers(); syncMapMarkers();
  if (G.mode === 'corners') refreshPreview();
  renderPanel();
}
function buildOutput() {
  const m = currentModel();
  if (!m) { toast(G.mode === 'corners' ? 'Place the corners first.' : `Add at least ${minPts()} control points for this transform.`, 'warn'); return null; }
  const wp = warp(m, G.outMax);
  const n = wp.width * wp.height;
  const R_ = new Float32Array(n), G_ = new Float32Array(n), B_ = new Float32Array(n);
  const d = wp.data.data;
  for (let i = 0; i < n; i++) {
    if (d[i * 4 + 3] < 8) { R_[i] = G_[i] = B_[i] = NaN; continue; }
    R_[i] = d[i * 4]; G_[i] = d[i * 4 + 1]; B_[i] = d[i * 4 + 2];
  }
  return { m, wp, grid: { crs: 'EPSG:3857', epsg: 3857, bbox: wp.bbox, width: wp.width, height: wp.height }, bands: { red: R_, green: G_, blue: B_ } };
}
function createLayer() {
  const o = buildOutput();
  if (!o) return null;
  const { m, wp, grid, bands } = o;
  const l = addRasterLayer({ name: `${G.name} (georeferenced)`, grid, bands, render: { mode: 'rgb', r: 'red', g: 'green', b: 'blue', min: [0, 0, 0], max: [255, 255, 255], gamma: 1 },
    meta: { source: 'Georeferenced image', georef: { method: m.method, rmse: m.rmse, gcps: activeGcps().length }, pixelSize: `${fmt((wp.bbox[2] - wp.bbox[0]) / wp.width, 2)} m (Web Mercator)` } });
  clearOverlay();
  toast(`Layer “${l.name}” created (${wp.width}×${wp.height} px, EPSG:3857).`, 'ok');
  return l;
}
function exportTIFF() {
  const o = buildOutput();
  if (!o) return;
  import('./raster.js').then(({ encodeGeoTIFF }) => {
    download(`${slug(G.name)}_georef.tif`, new Blob([encodeGeoTIFF([o.bands.red, o.bands.green, o.bands.blue], o.grid, -9999)], { type: 'image/tiff' }));
    toast(`GeoTIFF saved (${o.grid.width}×${o.grid.height} px, 3 bands, EPSG:3857).`, 'ok');
  });
}
const PRJ_3857 = 'PROJCS["WGS_84_Pseudo_Mercator",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Mercator"],PARAMETER["False_Easting",0.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",0.0],PARAMETER["Standard_Parallel_1",0.0],UNIT["Meter",1.0]]';
function exportWorldFile() {
  if (G.mode === 'corners' || !['affine', 'similarity'].includes(G.method)) return toast('World files describe affine transforms only. Choose Affine or Similarity, or export a GeoTIFF instead.', 'warn');
  const m = currentModel();
  if (!m) return toast(`Add at least ${minPts()} control points.`, 'warn');
  const o = m.fwd([0.5, 0.5]), ex = m.fwd([1.5, 0.5]), ey = m.fwd([0.5, 1.5]);
  const A = ex[0] - o[0], D = ex[1] - o[1], B = ey[0] - o[0], E = ey[1] - o[1];
  const ext = /png/i.test(G.img.src.slice(5, 20)) ? 'pgw' : 'jgw';
  download(`${slug(G.name)}.${ext}`, [A, D, B, E, o[0], o[1]].map((v) => v.toFixed(10)).join('\n'), 'text/plain');
  setTimeout(() => download(`${slug(G.name)}.prj`, PRJ_3857, 'text/plain'), 300);
  toast(`World file (.${ext}) and .prj (EPSG:3857) downloaded — keep them next to the image with the same base name.`, 'ok', { timeout: 8000 });
}
function exportPoints() {
  // QGIS Georeferencer .points format (sourceY is negative)
  const lines = ['mapX,mapY,sourceX,sourceY,enable,dX,dY,residual', ...G.gcps.filter((g) => g.lng != null).map((g) => [g.lng, g.lat, g.px, -g.py, g.on === false ? 0 : 1, 0, 0, g.res ?? 0].join(','))];
  download(`${slug(G.name || 'gcps')}.points`, `#CRS: GEOGCRS["WGS 84",DATUM["World Geodetic System 1984",ELLIPSOID["WGS 84",6378137,298.257223563]],CS[ellipsoidal,2],AXIS["latitude",north],AXIS["longitude",east],UNIT["degree",0.0174532925199433],ID["EPSG",4326]]\n${lines.join('\n')}\n`, 'text/plain');
}
async function importPoints() {
  const [f] = await pickFile('.points,.csv,.txt');
  if (!f) return;
  const rows = (await readFileAs(f)).split(/\r?\n/).filter((l) => l && !l.startsWith('#') && !/^mapX/i.test(l));
  const gs = rows.map((l) => l.split(/[,;\t]/).map(Number)).filter((r) => r.length >= 4 && r.slice(0, 4).every(Number.isFinite))
    .map(([x, y, sx, sy, en]) => ({ lng: x, lat: y, px: sx, py: Math.abs(sy), on: en !== 0 }));
  if (!gs.length) return toast('No control points found (expected QGIS .points or CSV: lon, lat, pixelX, pixelY).', 'error');
  if (gs.some((g) => Math.abs(g.lng) > 180 || Math.abs(g.lat) > 90)) toast('Some map coordinates are outside lon/lat range — only EPSG:4326 point files are supported.', 'warn');
  G.gcps = gs; G.mode = 'gcp';
  update();
  toast(`${gs.length} control points imported.`, 'ok');
}

// ------------------------------------------------------------------ panel
function gcpTable(model) {
  if (!G.gcps.length) return h('p', { class: 'hint' }, 'No control points yet.');
  const numIn = (g, k, dec) => h('input', { type: 'number', step: 'any', class: 'gr-num', value: g[k] == null ? '' : (+g[k]).toFixed(dec), onchange: (e) => { g[k] = e.target.value === '' ? null : +e.target.value; update(); } });
  return table(['#', 'On', 'Image x', 'Image y', 'Longitude', 'Latitude', 'Residual', ''], G.gcps.map((g, i) => [
    String(i + 1),
    h('input', { type: 'checkbox', checked: g.on !== false, title: 'Use this point', onchange: (e) => { g.on = e.target.checked; update(); } }),
    numIn(g, 'px', 1), numIn(g, 'py', 1), numIn(g, 'lng', 6), numIn(g, 'lat', 6),
    g.res == null || !model ? '—' : h('span', { class: g.res > 3 * (model.rmse || 1) && G.gcps.length > minPts() ? 'gr-bad' : '' }, `${fmt(g.res, 2)} m`),
    h('button', { type: 'button', class: 'icon-btn', title: 'Delete point', onclick: () => { G.gcps.splice(i, 1); if (G.pending === g) { G.pending = null; disarmMap(); G.arm = 'img'; } update(); } }, '✕')]), { cls: 'data-table gr-table' });
}
function renderPanel() {
  if (!body) return;
  if (!G.img) {
    setKids(body,
      helpBlock({ description: 'Georeference a scanned map, aerial photo, drone image or any picture so it lines up with the map. Use control points for accuracy, or drag the four corners for a quick fit.', limits: 'PNG / JPEG / WebP images up to 4096 px are processed in your browser. Outputs are in Web Mercator (EPSG:3857).' }),
      h('div', { class: 'gr-drop' }, h('span', { html: svg('<rect x="3" y="3" width="18" height="14" rx="2"/><path d="M7 13l3-4 3 4 2-2 3 4"/><path d="M12 21v-4"/>', 36) }),
        h('p', null, 'Load an image to start.'), btn('Load image…', loadImage, 'btn primary')),
      section('Already have control points?', btn('Import .points / CSV…', async () => { if (!G.img) toast('Load the matching image first.', 'info'); }, 'btn small')));
    return;
  }
  let model = null, err = '';
  try { model = currentModel(); } catch (e) { err = e.message; }
  const n = activeGcps().length;
  const status = G.mode === 'corners' ? 'Drag the four orange corner handles on the map until the image lines up.'
    : G.arm === 'map' ? `Point ${G.gcps.indexOf(G.pending) + 1}: now click the same place on the MAP.` : 'Click a recognisable spot on the IMAGE (road junction, building corner…), then the same spot on the map.';
  setKids(body,
    h('div', { class: 'seg' }, [['gcp', 'Control points'], ['corners', 'Place by corners']].map(([m, lab]) => h('button', { type: 'button', class: G.mode === m ? 'active' : '', onclick: () => { G.mode = m; if (m === 'corners') { disarmMap(); if (!G.corners) initCorners(); } else if (G.arm === 'map') armMap(); clearOverlay(); syncCornerMarkers(); syncMapMarkers(); refreshPreview(); renderPanel(); } }, lab))),
    h('p', { class: `gr-status ${G.arm === 'map' && G.mode === 'gcp' ? 'map' : ''}` }, status),
    G.mode === 'gcp' ? buildViewer() : null,
    G.mode === 'gcp' ? section(`Control points (${n} active)`,
      field('Transformation', select(METHODS.map(({ value, label }) => ({ value, label })), G.method, (v) => { G.method = v; update(); })),
      model ? h('div', { class: 'gr-rmse' }, h('b', null, `RMSE ${fmt(model.rmse, 2)} m`), h('span', { class: 'muted small' }, ` · ${n} points · ${METHODS.find((m) => m.value === G.method).label.split(' —')[0]}`))
        : h('p', { class: 'hint' }, err || `Add ${Math.max(0, minPts() - n)} more point(s) to compute the ${G.method} transform.`),
      gcpTable(model),
      h('div', { class: 'row wrap' },
        btn('Import .points / CSV…', importPoints, 'btn small'),
        btn('Export .points (QGIS)', exportPoints, 'btn small'),
        G.gcps.length ? btn('Clear points', () => { G.gcps = []; G.pending = null; disarmMap(); G.arm = 'img'; update(); }, 'btn small') : null))
      : section('Corners', h('div', { class: 'row wrap' }, btn('Reset to current view', () => { initCorners(); syncCornerMarkers(); refreshPreview(); }, 'btn small'), btn('Zoom to image', () => { const xs = G.corners.map((c) => c[0]), ys = G.corners.map((c) => c[1]); map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: 60 }); }, 'btn small'))),
    section('Preview & output',
      G.mode === 'gcp' ? h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: G.preview, onchange: (e) => { G.preview = e.target.checked; refreshPreview(); } }), 'Live warped preview on the map') : null,
      field('Preview opacity', h('input', { type: 'range', min: '0', max: '1', step: '0.05', value: String(G.opacity), oninput: (e) => { G.opacity = +e.target.value; if (map.getLayer('ov-georef')) map.setPaintProperty('ov-georef', 'raster-opacity', G.opacity); } })),
      row(field('Max output size (px)', num(G.outMax, { min: 256, max: 4096, step: 256, onchange: (e) => { G.outMax = Math.max(256, Math.min(4096, +e.target.value || 2048)); } })), h('span')),
      h('div', { class: 'row wrap' },
        btn('Create raster layer', () => { try { createLayer(); } catch (e) { toast(e.message, 'error'); } }, 'btn primary'),
        btn('Download GeoTIFF', () => { try { exportTIFF(); } catch (e) { toast(e.message, 'error'); } }, 'btn'),
        G.mode === 'gcp' ? btn('World file + .prj', exportWorldFile, 'btn') : null),
      h('div', { class: 'row wrap' }, btn('Load another image…', loadImage, 'btn small'), btn('Close & clear', () => { stopGeoref(); renderPanel(); }, 'btn small'))));
  viewer = body.querySelector('.gr-viewer');
}
function stopGeoref() {
  disarmMap(); clearOverlay();
  mapMarkers.forEach((m) => m.remove()); cornerMarkers.forEach((m) => m.remove());
  mapMarkers = []; cornerMarkers = [];
  Object.assign(G, { img: null, pixels: null, gcps: [], pending: null, corners: null, arm: null });
}
export function openGeoref(mode) {
  if (mode) G.mode = mode;
  body = h('div', { class: 'gr-panel' });
  const mine = body;
  renderPanel();
  if (G.img) { syncMapMarkers(); syncCornerMarkers(); refreshPreview(); if (G.arm === 'map' && G.mode === 'gcp') armMap(); }
  openPanel('Georeference image', body, { wide: true, onClose: () => { if (body !== mine) return; body = null; disarmMap(); mapMarkers.forEach((m) => m.remove()); cornerMarkers.forEach((m) => m.remove()); mapMarkers = []; cornerMarkers = []; clearOverlay(); } });
  if (!G.img) loadImage();
}
export { G as georefState, warp as _warp, currentModel as _model, toM, toLL };
