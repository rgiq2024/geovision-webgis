// AI Training studio: build object-detection training data and models.
//  1. Collect images — image chips captured from the map (Esri World Imagery,
//     any Wayback release, tile or raster layers; georeferenced) or uploaded
//     pictures / an existing YOLO dataset.
//  2. Annotate — boxes and rotated boxes with classes, keyboard driven, with
//     AI pre-annotation from the active model and labels pre-filled from any
//     vector layer (e.g. digitised features or earlier detections).
//  3. Export — YOLO detect, YOLO OBB, COCO JSON, georeferenced GeoJSON, or a
//     complete training kit (dataset + Python script + Google Colab notebook).
//  4. Train in Colab / on a PC, import the ONNX model (AI models), evaluate it
//     here (precision, recall, mAP@0.5) and deploy it to the site.
import { map, state, viewBBox } from './map.js';
import { APP, CATEGORY_COLORS, CLASS_COLORS } from './config.js';
import { h, toast, runTask, setKids, fmt, download, slug, pickFile, readFileAs, uid } from './util.js';
import { field, select, btn, row, num, text, confirmBox, openModal } from './ui.js';
import { getLayer, selectedFeatures, addVectorLayer, zoomToLayer } from './layers.js';
import { captureTiles, gsdAt, detectCanvas, detectState, ensureActiveModel, boxIoU, boxCorners, setDetectorModel } from './detect.js';
import { loadWayback } from './wayback.js';
import { resolveModel, activeModelId, openModels, listModels } from './models.js';

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const DBN = 'gv-train', STORE = 'kv';
const T = { ds: null, cur: 0, tool: 'select', sel: null, view: { s: 1, x: 0, y: 0 }, labels: true, filter: 'all', hist: new Map(), clip: null, img: null, imgId: null, draft: null, shell: null };
const blankDS = () => ({ name: 'My training dataset', classes: [{ name: 'plane', color: CLASS_COLORS.plane }, { name: 'ship', color: CLASS_COLORS.ship }], items: [], created: new Date().toISOString(), split: 0.2, seed: 7 });
let wayback = null;

// ------------------------------------------------------------------ persistence (IndexedDB)
function idb() {
  return new Promise((res, rej) => {
    if (!window.indexedDB) return rej(new Error('IndexedDB unavailable'));
    const r = indexedDB.open(DBN, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function kv(mode, fn) { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction(STORE, mode); const q = fn(t.objectStore(STORE)); t.oncomplete = () => res(q?.result); t.onerror = () => rej(t.error); }); }
let saveTimer = 0;
function changed(redrawList = true) {
  T.ds.updated = new Date().toISOString();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => kv('readwrite', (s) => s.put(T.ds, 'dataset')).then(() => { if (T.ui?.saved) T.ui.saved.textContent = 'Saved in this browser'; }).catch(() => { if (T.ui?.saved) T.ui.saved.textContent = 'Not saved (storage full?) — export the dataset'; }), 700);
  if (T.ui?.saved) T.ui.saved.textContent = 'Saving…';
  if (redrawList) { drawList(); drawSide(); drawHead(); }
}
async function loadDS() { try { return (await kv('readonly', (s) => s.get('dataset'))) || null; } catch { return null; } }

// ------------------------------------------------------------------ helpers
const item = () => T.ds.items[T.cur] || null;
const clsColor = (name) => T.ds.classes.find((c) => c.name === name)?.color || '#9a9893';
const nextColor = () => CATEGORY_COLORS[T.ds.classes.length % CATEGORY_COLORS.length];
const cornersOf = (a) => boxCorners(a.cx, a.cy, a.w, a.h, a.a || 0);
/** Outline of any annotation shape (box / rotated box → 4 corners, circle → 32-gon, polygon → its vertices). */
const outlineOf = (a, n = 32) => (a.shape === 'circle' ? Array.from({ length: n }, (_, i) => [a.cx + Math.cos((i / n) * 2 * Math.PI) * (a.w / 2), a.cy + Math.sin((i / n) * 2 * Math.PI) * (a.w / 2)]) : a.shape === 'poly' ? a.pts : cornersOf(a));
function syncPoly(a) { const r = minRect(a.pts); Object.assign(a, { cx: r.cx, cy: r.cy, w: r.w, h: r.h, a: r.a }); return a; }
const polyArea = (p) => Math.abs(p.reduce((s, [x, y], i) => { const [x2, y2] = p[(i + 1) % p.length]; return s + x * y2 - x2 * y; }, 0)) / 2;
const shapeArea = (a) => (a.shape === 'circle' ? Math.PI * (a.w / 2) ** 2 : a.shape === 'poly' ? polyArea(a.pts) : a.w * a.h);
function pip(pts, x, y) { let inside = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, yi] = pts[i], [xj, yj] = pts[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside; } return inside; }
const toIoUBox = (a) => { const poly = cornersOf(a); const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]); return { poly, bb: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], area: a.w * a.h, cls: a.cls }; };
const counts = () => { const m = Object.fromEntries(T.ds.classes.map((c) => [c.name, 0])); for (const it of T.ds.items) for (const a of it.anns) if (!a.sug) m[a.cls] = (m[a.cls] || 0) + 1; return m; };
const nAnn = (it) => it.anns.filter((a) => !a.sug).length;
const nSug = (it) => it.anns.filter((a) => a.sug).length;
function statusOf(it) { if (it.status === 'empty') return 'empty'; if (nSug(it)) return 'review'; return nAnn(it) ? 'done' : 'todo'; }
function splitOf(it, i) {
  if (it.split === 'train' || it.split === 'val') return it.split;
  // deterministic pseudo-random split from the id
  let hsh = T.ds.seed || 7; for (const ch of it.id) hsh = (hsh * 31 + ch.charCodeAt(0)) >>> 0;
  void i;
  return (hsh % 1000) / 1000 < (T.ds.split ?? 0.2) ? 'val' : 'train';
}
function loadImage(src) { return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('Image could not be decoded')); im.src = src; }); }
async function itemCanvas(it) { const im = await loadImage(it.src); const cv = document.createElement('canvas'); cv.width = it.w; cv.height = it.h; cv.getContext('2d').drawImage(im, 0, 0); return cv; }
function pxToLL(it, x, y) {
  const g = it.geo; if (!g) return null;
  const X = g.bbox[0] + (x / it.w) * (g.bbox[2] - g.bbox[0]), Y = g.bbox[3] - (y / it.h) * (g.bbox[3] - g.bbox[1]);
  return proj4(g.crs, 'EPSG:4326', [X, Y]);
}
function llToPx(it, lng, lat) {
  const g = it.geo; const [X, Y] = proj4('EPSG:4326', g.crs, [lng, lat]);
  return [((X - g.bbox[0]) / (g.bbox[2] - g.bbox[0])) * it.w, ((g.bbox[3] - Y) / (g.bbox[3] - g.bbox[1])) * it.h];
}
/** Minimum-area rotated rectangle of points (rotating calipers over the convex hull). */
function minRect(pts) {
  const hull = (() => { const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]); const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); const lo = [], up = []; for (const q of p) { while (lo.length >= 2 && cr(lo.at(-2), lo.at(-1), q) <= 0) lo.pop(); lo.push(q); } for (const q of p.reverse()) { while (up.length >= 2 && cr(up.at(-2), up.at(-1), q) <= 0) up.pop(); up.push(q); } return lo.slice(0, -1).concat(up.slice(0, -1)); })();
  if (hull.length < 3) { const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]); return { cx: (Math.min(...xs) + Math.max(...xs)) / 2, cy: (Math.min(...ys) + Math.max(...ys)) / 2, w: Math.max(1, Math.max(...xs) - Math.min(...xs)), h: Math.max(1, Math.max(...ys) - Math.min(...ys)), a: 0 }; }
  let best = null;
  for (let i = 0; i < hull.length; i++) {
    const [x1, y1] = hull[i], [x2, y2] = hull[(i + 1) % hull.length];
    const ang = Math.atan2(y2 - y1, x2 - x1), c = Math.cos(-ang), s = Math.sin(-ang);
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const [x, y] of hull) { const u = x * c - y * s, v = x * s + y * c; a0 = Math.min(a0, u); a1 = Math.max(a1, u); b0 = Math.min(b0, v); b1 = Math.max(b1, v); }
    const area = (a1 - a0) * (b1 - b0);
    if (!best || area < best.area) { const um = (a0 + a1) / 2, vm = (b0 + b1) / 2, cb = Math.cos(ang), sb = Math.sin(ang); best = { area, cx: um * cb - vm * sb, cy: um * sb + vm * cb, w: a1 - a0, h: b1 - b0, a: ang }; }
  }
  if (best.h > best.w) { [best.w, best.h] = [best.h, best.w]; best.a += Math.PI / 2; }
  return { cx: best.cx, cy: best.cy, w: Math.max(1, best.w), h: Math.max(1, best.h), a: best.a };
}
const aabb = (a) => { const p = outlineOf(a); const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };

// ------------------------------------------------------------------ undo per image
function snap() { const it = item(); if (!it) return; const st = T.hist.get(it.id) || []; st.push(JSON.stringify(it.anns)); if (st.length > 60) st.shift(); T.hist.set(it.id, st); }
function undo() { const it = item(); const st = it && T.hist.get(it.id); if (!st?.length) return toast('Nothing to undo on this image.', 'info', { timeout: 1200 }); it.anns = JSON.parse(st.pop()); T.sel = null; changed(); paint(); }

// ------------------------------------------------------------------ adding images
function sourceOptions() {
  const o = [{ value: 'esri', label: 'Esri World Imagery (latest)' }];
  for (const w of (wayback || []).slice().reverse()) o.push({ value: `wb:${w.release}`, label: `Esri Wayback ${w.date}` });
  for (const l of state.layers.filter((x) => x.kind === 'tiles')) o.push({ value: `ly:${l.id}`, label: `Layer · ${l.name}` });
  for (const l of state.layers.filter((x) => x.kind === 'raster' && x.url)) o.push({ value: `ly:${l.id}`, label: `Raster · ${l.name}` });
  return o;
}
function describe(v) {
  if (v === 'esri') return { template: ESRI, label: 'Esri World Imagery', date: '' };
  if (v.startsWith('wb:')) { const w = (wayback || []).find((x) => x.release === +v.slice(3)); return { template: w?.url, label: `Esri Wayback ${w?.date}`, date: w?.date }; }
  const l = getLayer(v.slice(3));
  if (l?.kind === 'tiles') return { template: l.tiles[0], label: l.name, date: l.meta?.acquisition || '' };
  if (l?.kind === 'raster') return { raster: l, label: l.name, date: l.meta?.acquisition || '' };
  return {};
}
function areaBBox(area) {
  if (area === 'aoi' && state.aoi) return turf.bbox(state.aoi);
  if (area === 'selected') { const f = selectedFeatures(); if (f.length) return turf.bbox({ type: 'FeatureCollection', features: f }); }
  return viewBBox();
}
const CAP = { src: 'esri', area: state.aoi ? 'aoi' : 'view', zoom: 18, chip: 640, overlap: 0.1, prefill: '', clsField: '', fixedCls: '', obb: true, onlyWith: false, pointM: 30 };
async function captureFromMap(onProgress) {
  const d = describe(CAP.src);
  const b = areaBBox(CAP.area);
  const C = CAP.chip, step = Math.max(32, Math.round(C * (1 - CAP.overlap)));
  let big, geoOf;
  if (d.template) {
    const cap = await captureTiles(d.template, b, CAP.zoom, (f) => onProgress?.(f * 0.6));
    big = cap.canvas;
    const R = 6378137, merc = ([lng, lat]) => [(lng * Math.PI / 180) * R, Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * R];
    geoOf = (ox, oy, w, hh) => { const [x0, y1] = merc(cap.toLngLat(ox, oy)), [x1, y0] = merc(cap.toLngLat(ox + w, oy + hh)); return { crs: 'EPSG:3857', bbox: [x0, y0, x1, y1], z: CAP.zoom, gsd: cap.gsd }; };
  } else if (d.raster) {
    const l = d.raster, im = await loadImage(l.url);
    big = document.createElement('canvas'); big.width = l.grid.width; big.height = l.grid.height; big.getContext('2d').drawImage(im, 0, 0);
    const g = l.grid, px = (g.bbox[2] - g.bbox[0]) / g.width, py = (g.bbox[3] - g.bbox[1]) / g.height;
    geoOf = (ox, oy, w, hh) => ({ crs: g.crs, bbox: [g.bbox[0] + ox * px, g.bbox[3] - (oy + hh) * py, g.bbox[0] + (ox + w) * px, g.bbox[3] - oy * py] });
  } else throw new Error('Choose an imagery source.');
  const W = big.width, H = big.height;
  const xs = [], ys = [];
  for (let x = 0; ; x += step) { xs.push(Math.min(x, Math.max(0, W - C))); if (x + C >= W) break; }
  for (let y = 0; ; y += step) { ys.push(Math.min(y, Math.max(0, H - C))); if (y + C >= H) break; }
  const tiles = [...new Set(ys)].flatMap((y) => [...new Set(xs)].map((x) => [x, y]));
  if (tiles.length > 400) throw new Error(`${tiles.length} chips — too many (max 400). Use a smaller area, a lower zoom or bigger chips.`);
  const pre = CAP.prefill ? getLayer(CAP.prefill) : null;
  const ctx = big.getContext('2d', { willReadFrequently: true });
  let added = 0, skipped = 0;
  const base = T.ds.items.length;
  for (const [k, [ox, oy]] of tiles.entries()) {
    const w = Math.min(C, W - ox), hh = Math.min(C, H - oy);
    const px = ctx.getImageData(ox, oy, w, hh).data;
    let sum = 0, sq = 0; for (let i = 0; i < px.length; i += 16) { const v = px[i] + px[i + 1] + px[i + 2]; sum += v; sq += v * v; }
    const n = px.length / 16, sd = Math.sqrt(Math.max(0, sq / n - (sum / n) ** 2));
    if (sd < 3) { skipped++; continue; } // blank / no-data chip
    const cv = document.createElement('canvas'); cv.width = w; cv.height = hh; cv.getContext('2d').drawImage(big, ox, oy, w, hh, 0, 0, w, hh);
    const it = { id: uid('img'), name: `${slug(d.label)}_${CAP.zoom || 'r'}_${base + k + 1}`, w, h: hh, src: cv.toDataURL('image/jpeg', 0.92), geo: geoOf(ox, oy, w, hh), source: d.label, date: d.date || '', split: 'auto', status: 'todo', anns: [] };
    if (pre) it.anns = annsFromLayer(it, pre);
    if (pre && CAP.onlyWith && !it.anns.length) { skipped++; continue; }
    T.ds.items.push(it); added++;
    onProgress?.(0.6 + 0.4 * (k + 1) / tiles.length);
  }
  return { added, skipped };
}
function annsFromLayer(it, l) {
  const out = [];
  const ensureCls = (name) => { if (!T.ds.classes.some((c) => c.name === name)) T.ds.classes.push({ name, color: CLASS_COLORS[name] || nextColor() }); return name; };
  for (const f of l.geojson.features) {
    const name = String((CAP.clsField ? f.properties[CAP.clsField] : CAP.fixedCls) || CAP.fixedCls || l.name).trim();
    if (!name) continue;
    let pts = [];
    if (/Polygon/.test(f.geometry.type)) turf.coordEach(f, (c) => pts.push(c));
    else if (/Point/.test(f.geometry.type)) { const c = f.geometry.type === 'Point' ? f.geometry.coordinates : f.geometry.coordinates[0]; const r = CAP.pointM / 2; pts = [[-r, -r], [r, -r], [r, r], [-r, r]].map(([dx, dy]) => turf.destination(turf.destination(c, dx / 1000, 90).geometry.coordinates, dy / 1000, 0).geometry.coordinates); }
    else if (/Line/.test(f.geometry.type)) turf.coordEach(f, (c) => pts.push(c));
    if (!pts.length) continue;
    const pp = pts.map(([lng, lat]) => llToPx(it, lng, lat));
    let a = CAP.obb ? minRect(pp) : (() => { const xs = pp.map((q) => q[0]), ys = pp.map((q) => q[1]); return { cx: (Math.min(...xs) + Math.max(...xs)) / 2, cy: (Math.min(...ys) + Math.max(...ys)) / 2, w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), a: 0 }; })();
    if (a.cx < 0 || a.cy < 0 || a.cx > it.w || a.cy > it.h || a.w < 2 || a.h < 2) continue;
    if (!CAP.obb) { const [x0, y0, x1, y1] = [Math.max(0, a.cx - a.w / 2), Math.max(0, a.cy - a.h / 2), Math.min(it.w, a.cx + a.w / 2), Math.min(it.h, a.cy + a.h / 2)]; a = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0, a: 0 }; }
    out.push({ id: uid('a'), cls: ensureCls(name), ...a });
  }
  return out;
}
async function addUploads(files) {
  let n = 0;
  for (const f of files) {
    if (!/^image\//.test(f.type)) continue;
    const url = await readFileAs(f, 'dataurl');
    const im = await loadImage(url);
    const k = Math.min(1, 4096 / Math.max(im.width, im.height));
    let src = url, w = im.width, hh = im.height;
    if (k < 1 || !/jpe?g|png/i.test(f.type)) { const cv = document.createElement('canvas'); cv.width = Math.round(w * k); cv.height = Math.round(hh * k); cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height); src = cv.toDataURL('image/jpeg', 0.92); w = cv.width; hh = cv.height; }
    T.ds.items.push({ id: uid('img'), name: f.name.replace(/\.\w+$/, ''), w, h: hh, src, geo: null, source: 'Upload', date: '', split: 'auto', status: 'todo', anns: [] });
    n++;
  }
  return n;
}
/** Import a YOLO dataset zip (images/…, labels/…, data.yaml) — detect or OBB labels. */
async function importYoloZip(file) {
  const zip = await JSZip.loadAsync(await readFileAs(file, 'buffer'));
  const yaml = Object.keys(zip.files).find((p) => /(^|\/)data\.ya?ml$/i.test(p));
  if (yaml) {
    const { parseClassFile } = await import('./models.js');
    const ytxt = await zip.file(yaml).async('string');
    const names = parseClassFile(ytxt);
    T.ds._seg = /^\s*task:\s*segment/m.test(ytxt);
    for (const n of names) if (!T.ds.classes.some((c) => c.name === n)) T.ds.classes.push({ name: n, color: CLASS_COLORS[n] || nextColor() });
    T.ds._names = names;
  }
  const names = T.ds._names || T.ds.classes.map((c) => c.name);
  const segTask = !!T.ds._seg;
  delete T.ds._names; delete T.ds._seg;
  const imgs = Object.keys(zip.files).filter((p) => /\.(jpe?g|png|webp|bmp)$/i.test(p) && !zip.files[p].dir);
  let n = 0, nb = 0;
  for (const p of imgs) {
    const base = p.replace(/\.[^.]+$/, '');
    const lp = base.replace(/(^|\/)images(\/|$)/, '$1labels$2') + '.txt';
    const blob = await zip.file(p).async('blob');
    const url = await readFileAs(new File([blob], p, { type: /png$/i.test(p) ? 'image/png' : 'image/jpeg' }), 'dataurl');
    const im = await loadImage(url);
    const it = { id: uid('img'), name: base.split('/').pop(), w: im.width, h: im.height, src: url, geo: null, source: file.name, date: '', split: /(^|\/)(val|valid|validation)(\/|$)/i.test(p) ? 'val' : /(^|\/)train(\/|$)/i.test(p) ? 'train' : 'auto', status: 'todo', anns: [] };
    const lf = zip.file(lp);
    if (lf) {
      for (const line of (await lf.async('string')).split(/\r?\n/)) {
        const v = line.trim().split(/\s+/).map(Number);
        if (v.length < 5 || v.some((x) => !Number.isFinite(x))) continue;
        const cls = names[v[0]] ?? String(v[0]);
        if (!T.ds.classes.some((c) => c.name === cls)) T.ds.classes.push({ name: cls, color: nextColor() });
        if ((v.length > 9 || (segTask && v.length >= 7)) && (v.length - 1) % 2 === 0) { const pts = []; for (let q = 1; q < v.length; q += 2) pts.push([v[q] * it.w, v[q + 1] * it.h]); it.anns.push(syncPoly({ id: uid('a'), cls, shape: 'poly', pts })); }
        else if (v.length >= 9) { const pts = [[v[1], v[2]], [v[3], v[4]], [v[5], v[6]], [v[7], v[8]]].map(([x, y]) => [x * it.w, y * it.h]); it.anns.push({ id: uid('a'), cls, ...minRect(pts) }); }
        else it.anns.push({ id: uid('a'), cls, cx: v[1] * it.w, cy: v[2] * it.h, w: v[3] * it.w, h: v[4] * it.h, a: 0 });
        nb++;
      }
      if (!it.anns.length) it.status = 'empty';
    }
    T.ds.items.push(it); n++;
  }
  return { n, nb };
}
function addImagesDialog() {
  const body = h('div', { class: 'trn-add' });
  let tab = 'map';
  const vl = state.layers.filter((l) => l.kind === 'vector');
  const draw = () => {
    const d = describe(CAP.src);
    const b = areaBBox(CAP.area);
    let est = '';
    if (d.template) {
      const n = 256 * 2 ** CAP.zoom, lat = (b[1] + b[3]) / 2, yy = (la) => ((1 - Math.log(Math.tan((la * Math.PI) / 180) + 1 / Math.cos((la * Math.PI) / 180)) / Math.PI) / 2) * n;
      const W = ((b[2] - b[0]) / 360) * n, H = yy(b[1]) - yy(b[3]), st = CAP.chip * (1 - CAP.overlap);
      est = `≈${fmt(gsdAt(lat, CAP.zoom), 2)} m/pixel · area ${fmt(W, 0)} × ${fmt(H, 0)} px → about ${fmt(Math.max(1, Math.ceil((W - CAP.chip) / st) + 1) * Math.max(1, Math.ceil((H - CAP.chip) / st) + 1), 0)} chips of ${CAP.chip} px`;
    }
    const preL = getLayer(CAP.prefill);
    setKids(body,
      h('div', { class: 'seg' }, [['map', 'From the map'], ['upload', 'Upload pictures'], ['yolo', 'Import YOLO dataset']].map(([v, lab]) => h('button', { type: 'button', class: tab === v ? 'active' : '', onclick: () => { tab = v; draw(); } }, lab))),
      tab === 'map' ? h('div', null,
        h('p', { class: 'hint' }, 'Cuts the imagery under your area into square image chips (the size the model trains on). Chips keep their georeference, so annotations can be exported as map features too.'),
        row(field('Imagery', select(sourceOptions(), CAP.src, (v) => { CAP.src = v; draw(); })),
          !wayback ? h('div', { class: 'field' }, h('span', { class: 'field-label' }, ' '), btn('Load Wayback history', () => runTask('Load Wayback', async () => { wayback = await loadWayback(); draw(); }), 'btn small')) : null),
        row(field('Area', select([{ value: 'aoi', label: `Area of interest${state.aoi ? '' : ' (not drawn)'}` }, { value: 'view', label: 'Current map view' }, { value: 'selected', label: 'Extent of selected features' }], CAP.area, (v) => { CAP.area = v; draw(); })),
          d.template ? field('Detail (zoom)', select([15, 16, 17, 18, 19, 20].map((z) => ({ value: String(z), label: `Zoom ${z} (${fmt(gsdAt((b[1] + b[3]) / 2, z), 2)} m/px)` })), String(CAP.zoom), (v) => { CAP.zoom = +v; draw(); })) : null),
        row(field('Chip size', select([[416, '416 px'], [512, '512 px'], [640, '640 px (YOLO default)'], [1024, '1024 px (DOTA / OBB)']].map(([v, l]) => ({ value: String(v), label: l })), String(CAP.chip), (v) => { CAP.chip = +v; draw(); })),
          field('Overlap', select([[0, 'None'], [0.1, '10 %'], [0.2, '20 %'], [0.3, '30 %']].map(([v, l]) => ({ value: String(v), label: l })), String(CAP.overlap), (v) => { CAP.overlap = +v; draw(); }))),
        h('p', { class: 'small mono' }, est),
        h('div', { class: 'trn-prefill' },
          field('Pre-fill labels from a vector layer (optional)', select([{ value: '', label: '(none — annotate by hand or with AI)' }, ...vl.map((l) => ({ value: l.id, label: `${l.name} (${l.meta.featureCount})` }))], CAP.prefill, (v) => { CAP.prefill = v; draw(); })),
          preL ? [
            row(field('Class from field', select([{ value: '', label: '(one class for all)' }, ...preL.meta.fields], CAP.clsField, (v) => { CAP.clsField = v; draw(); })),
              !CAP.clsField ? field('Class name', text(CAP.fixedCls || preL.name, { oninput: (e) => { CAP.fixedCls = e.target.value; } })) : null),
            row(h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: CAP.obb, onchange: (e) => { CAP.obb = e.target.checked; } }), 'Rotated boxes (fit polygons tightly)'),
              h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: CAP.onlyWith, onchange: (e) => { CAP.onlyWith = e.target.checked; } }), 'Keep only chips with objects')),
            preL.meta.geometryTypes.some((t) => /Point/.test(t)) ? field('Box size for points (m)', num(CAP.pointM, { min: 1, max: 500, onchange: (e) => { CAP.pointM = +e.target.value || 30; } })) : null,
            h('p', { class: 'hint' }, 'Polygons become (rotated) boxes, points become boxes of the given size. Tip: run object detection first and use its result layer here as pseudo-labels, then correct them.'),
          ] : null),
        btn('Capture chips', () => runTask('Capture training chips', async () => { const r = await captureFromMap(); changed(); close(); if (T.cur >= T.ds.items.length) T.cur = 0; await openItem(T.ds.items.length - r.added); toast(`${r.added} chips added${r.skipped ? ` (${r.skipped} blank / empty skipped)` : ''}.`, 'ok'); }), 'btn primary wide'))
        : tab === 'upload' ? h('div', null,
          h('p', { class: 'hint' }, 'JPEG / PNG / WebP pictures — drone photos, screenshots, satellite crops. Large pictures are reduced to 4096 px.'),
          btn('Choose pictures…', async () => { const fs = await pickFile('image/*', true); if (!fs.length) return; runTask('Add pictures', async () => { const n = await addUploads(fs); changed(); close(); await openItem(T.ds.items.length - n); toast(`${n} picture(s) added.`, 'ok'); }); }, 'btn primary'))
          : h('div', null,
            h('p', { class: 'hint' }, 'A .zip with images/ and labels/ folders (YOLO detect or OBB txt files) and a data.yaml with the class names — e.g. exported from Roboflow, CVAT or an earlier GeoVision export.'),
            btn('Choose dataset .zip…', async () => { const [f] = await pickFile('.zip'); if (!f) return; runTask('Import YOLO dataset', async () => { const r = await importYoloZip(f); changed(); close(); await openItem(T.ds.items.length - r.n); toast(`${r.n} images and ${r.nb} boxes imported.`, 'ok'); }); }, 'btn primary')));
  };
  draw();
  const close = openModal('Add images to the dataset', body, { wide: true });
  if (!wayback) loadWayback().then((w) => { wayback = w; draw(); }).catch(() => {});
}

// ------------------------------------------------------------------ AI pre-annotation
async function preAnnotate(items, conf = 0.25) {
  await ensureActiveModel();
  const D = detectState;
  if (D.method !== 'yolo') D.method = 'yolo';
  const all = new Set(D.model.classes);
  let n = 0;
  for (const [i, it] of items.entries()) {
    setStatus(`AI pre-annotation ${i + 1} / ${items.length}…`);
    const cv = await itemCanvas(it);
    const dets = await detectCanvas(cv, { upscale: false, conf, classes: all, gsd: it.geo?.gsd });
    snapItem(it);
    it.anns = it.anns.filter((a) => !a.sug);
    for (const d of dets) {
      if (it.anns.some((a) => !a.sug && a.cls === d.cls && boxIoU(toIoUBox(a), toIoUBox({ cx: d.cx, cy: d.cy, w: d.w, h: d.h, a: d.angle })) > 0.5)) continue;
      if (!T.ds.classes.some((c) => c.name === d.cls)) T.ds.classes.push({ name: d.cls, color: CLASS_COLORS[d.cls] || nextColor() });
      it.anns.push({ id: uid('a'), cls: d.cls, cx: d.cx, cy: d.cy, w: d.w, h: d.h, a: d.angle || 0, sug: true, conf: +d.conf.toFixed(3) });
      n++;
    }
  }
  setStatus('');
  return n;
}
function snapItem(it) { const st = T.hist.get(it.id) || []; st.push(JSON.stringify(it.anns)); T.hist.set(it.id, st); }
function setStatus(s) { if (T.ui?.status) T.ui.status.textContent = s || hintText(); }
const acceptAll = (it = item()) => { if (!it) return; snap(); it.anns.forEach((a) => { delete a.sug; delete a.conf; }); changed(); paint(); };
const rejectAll = (it = item()) => { if (!it) return; snap(); it.anns = it.anns.filter((a) => !a.sug); changed(); paint(); };

// ------------------------------------------------------------------ evaluation
async function evaluate(modelId, iouThr = 0.5) {
  const prev = { model: detectState.model, buf: detectState.customBuf, id: detectState.modelId };
  const r = await resolveModel(modelId);
  setDetectorModel(r);
  const prevMethod = detectState.method; detectState.method = 'yolo';
  try {
    const items = T.ds.items.filter((it, i) => splitOf(it, i) === 'val' && (nAnn(it) || it.status === 'empty'));
    const use = items.length ? items : T.ds.items.filter((it) => nAnn(it) || it.status === 'empty');
    if (!use.length) throw new Error('No annotated images to evaluate on — annotate some images first (validation split preferred).');
    const classes = T.ds.classes.map((c) => c.name).filter((c) => r.model.classes.includes(c));
    if (!classes.length) throw new Error(`The model's classes (${r.model.classes.slice(0, 6).join(', ')}…) do not match your dataset classes.`);
    const per = Object.fromEntries(classes.map((c) => [c, { gt: 0, preds: [] }]));
    for (const [i, it] of use.entries()) {
      setStatus(`Evaluating ${i + 1} / ${use.length}…`);
      const gt = it.anns.filter((a) => !a.sug && per[a.cls]).map((a) => ({ ...toIoUBox(a), used: false }));
      gt.forEach((g) => { per[g.cls].gt++; });
      const dets = (await detectCanvas(await itemCanvas(it), { upscale: false, conf: 0.05, classes: new Set(classes), gsd: it.geo?.gsd })).sort((a, b) => b.conf - a.conf);
      for (const d of dets) {
        const db = toIoUBox({ cx: d.cx, cy: d.cy, w: d.w, h: d.h, a: d.angle, cls: d.cls }); db.cls = d.cls;
        let best = null, bi = iouThr;
        for (const g of gt) if (!g.used && g.cls === d.cls) { const v = boxIoU(g, db); if (v >= bi) { bi = v; best = g; } }
        if (best) best.used = true;
        per[d.cls]?.preds.push({ conf: d.conf, tp: !!best });
      }
    }
    const rows = classes.map((c) => {
      const { gt, preds } = per[c];
      preds.sort((a, b) => b.conf - a.conf);
      let tp = 0, fp = 0; const pr = [];
      for (const p of preds) { if (p.tp) tp++; else fp++; pr.push([tp / Math.max(1, gt), tp / (tp + fp)]); }
      // all-point interpolated AP
      let ap = 0, prevR = 0;
      for (let k = 0; k < pr.length; k++) { const rcl = pr[k][0], pmax = Math.max(...pr.slice(k).map((q) => q[1])); ap += (rcl - prevR) * pmax; prevR = rcl; }
      const at = preds.filter((p) => p.conf >= 0.25), tp25 = at.filter((p) => p.tp).length;
      const P = at.length ? tp25 / at.length : 0, R = gt ? tp25 / gt : 0;
      return { cls: c, gt, P, R, F1: P + R ? (2 * P * R) / (P + R) : 0, AP: gt ? ap : 0 };
    }).filter((x) => x.gt > 0);
    const mAP = rows.length ? rows.reduce((s, x) => s + x.AP, 0) / rows.length : 0;
    return { rows, mAP, n: use.length, model: r.model.name, onVal: !!items.length };
  } finally {
    setDetectorModel({ model: prev.model, buf: prev.buf, id: prev.id }); detectState.method = prevMethod;
    setStatus('');
  }
}
async function evaluateDialog(modelId = activeModelId()) {
  const models = await listModels();
  let id = models.some((m) => m.id === modelId) ? modelId : 'builtin';
  const out = h('div');
  const close = openModal('Evaluate a model on your annotations', h('div', { class: 'trn-eval' },
    h('p', { class: 'hint' }, 'Runs the model on your annotated validation images and compares its boxes with yours (match = same class and overlap IoU ≥ 0.5). Precision = how many detections are right; recall = how many of your objects were found; AP / mAP@0.5 = overall quality (1.0 = perfect).'),
    row(field('Model', select(models.map((m) => ({ value: m.id, label: m.name })), id, (v) => { id = v; })),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, ' '), btn('Run evaluation', () => runTask('Evaluate model', async () => {
        const r = await evaluate(id);
        setKids(out, h('p', null, h('b', null, `mAP@0.5 = ${r.mAP.toFixed(3)}`), ` · ${r.n} ${r.onVal ? 'validation' : 'annotated'} images · ${r.model}`),
          h('table', { class: 'data-table' }, h('thead', null, h('tr', null, ['Class', 'Objects', 'Precision', 'Recall', 'F1', 'AP@0.5'].map((x) => h('th', null, x)))),
            h('tbody', null, r.rows.map((x) => h('tr', null, h('td', null, h('span', { class: 'trn-dot', style: { background: clsColor(x.cls) } }), ' ', x.cls), h('td', null, String(x.gt)), ...[x.P, x.R, x.F1, x.AP].map((v) => h('td', { class: 'mono' }, v.toFixed(3))))))),
          h('p', { class: 'hint' }, 'Precision / recall / F1 at confidence ≥ 0.25. Improve weak classes with more (and more varied) annotated examples, then retrain.'));
      }), 'btn primary'))),
    out), { wide: true });
  void close;
}

// ------------------------------------------------------------------ export
function yoloLines(it, obb, names, seg = false) {
  return it.anns.filter((a) => !a.sug && names.includes(a.cls)).map((a) => {
    const c = names.indexOf(a.cls);
    if (seg) return `${c} ${outlineOf(a, 24).map(([x, y]) => `${Math.min(1, Math.max(0, x / it.w)).toFixed(6)} ${Math.min(1, Math.max(0, y / it.h)).toFixed(6)}`).join(' ')}`;
    if (obb) return `${c} ${cornersOf(a).map(([x, y]) => `${Math.min(1, Math.max(0, x / it.w)).toFixed(6)} ${Math.min(1, Math.max(0, y / it.h)).toFixed(6)}`).join(' ')}`;
    const [x0, y0, x1, y1] = aabb(a).map((v, i) => Math.max(0, Math.min(i % 2 ? it.h : it.w, v)));
    return `${c} ${((x0 + x1) / 2 / it.w).toFixed(6)} ${((y0 + y1) / 2 / it.h).toFixed(6)} ${((x1 - x0) / it.w).toFixed(6)} ${((y1 - y0) / it.h).toFixed(6)}`;
  });
}
const dataURLBlob = async (u) => (await fetch(u)).blob();
function usable() { return T.ds.items.filter((it) => nAnn(it) || it.status === 'empty'); }
async function buildZip({ format = 'yolo-obb', kit = false, epochs = 100, imgsz = 640, base = 'yolo11n' } = {}) {
  const names = T.ds.classes.map((c) => c.name);
  const items = usable();
  if (!items.length) throw new Error('No annotated images yet — draw some boxes (or mark images as background) first.');
  if (items.some((it) => nSug(it))) toast('Unreviewed AI suggestions are not exported — accept them first.', 'warn');
  const zip = new JSZip();
  const root = kit ? zip.folder('geovision_training') : zip;
  const dsDir = kit ? root.folder('dataset') : root;
  const splitN = { train: 0, val: 0 };
  const coco = { info: { description: T.ds.name, contributor: `${APP.name} — ${APP.creator}`, date_created: new Date().toISOString() }, images: [], annotations: [], categories: names.map((n, i) => ({ id: i + 1, name: n })) };
  let annId = 1;
  for (const [i, it] of items.entries()) {
    const sp = splitOf(it, i);
    splitN[sp]++;
    const fn = `${slug(it.name) || it.id}_${it.id.slice(-5)}.jpg`;
    const blob = await dataURLBlob(it.src);
    if (format === 'coco') {
      dsDir.file(`${sp}/${fn}`, blob);
      coco.images.push({ id: i + 1, file_name: `${sp}/${fn}`, width: it.w, height: it.h, split: sp, ...(it.geo ? { geo: it.geo } : {}) });
      for (const a of it.anns.filter((x) => !x.sug)) {
        const [x0, y0, x1, y1] = aabb(a);
        coco.annotations.push({ id: annId++, image_id: i + 1, category_id: names.indexOf(a.cls) + 1, bbox: [x0, y0, x1 - x0, y1 - y0].map((v) => +v.toFixed(2)), area: +shapeArea(a).toFixed(2), iscrowd: 0, segmentation: [outlineOf(a, 24).flat().map((v) => +v.toFixed(2))], attributes: { rotation_rad: +(a.a || 0).toFixed(5), shape: a.shape || (a.a ? 'rotated box' : 'box') } });
      }
    } else {
      dsDir.file(`images/${sp}/${fn}`, blob);
      dsDir.file(`labels/${sp}/${fn.replace(/\.jpg$/, '.txt')}`, yoloLines(it, format === 'yolo-obb', names, format === 'yolo-seg').join('\n'));
    }
  }
  if (format === 'coco') dsDir.file('annotations_coco.json', JSON.stringify(coco));
  else dsDir.file('data.yaml', `# ${T.ds.name} — exported by ${APP.name} (${APP.creator}) ${new Date().toISOString().slice(0, 10)}\npath: .\n${format === 'yolo-seg' ? 'task: segment\n' : ''}train: images/train\nval: images/val\nnames:\n${names.map((n, i) => `  ${i}: ${n}`).join('\n')}\n`);
  dsDir.file('annotations.geojson', JSON.stringify(geojson()));
  if (kit) addKit(root, { obb: format === 'yolo-obb', seg: format === 'yolo-seg', epochs, imgsz, base, names, counts: splitN });
  if (!splitN.val) toast('No validation images — set a validation share > 0 or mark some images as “val”.', 'warn');
  return { blob: await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' }), splitN, n: items.length };
}
function geojson() {
  const feats = [];
  for (const it of T.ds.items) {
    if (!it.geo) continue;
    for (const a of it.anns.filter((x) => !x.sug)) {
      const ring = outlineOf(a, 32).map(([x, y]) => pxToLL(it, x, y)); ring.push(ring[0]);
      feats.push({ type: 'Feature', properties: { class: a.cls, shape: a.shape || 'box', image: it.name, source: it.source, date: it.date, length_px: +Math.max(a.w, a.h).toFixed(1), angle_deg: +(((a.a || 0) * 180) / Math.PI).toFixed(1) }, geometry: { type: 'Polygon', coordinates: [ring] } });
    }
  }
  return { type: 'FeatureCollection', features: feats };
}
function addKit(root, { obb, seg, epochs, imgsz, base, names, counts: cn }) {
  const sfx = obb ? '-obb' : seg ? '-seg' : '';
  const weights = `${base}${sfx}.pt`;
  const py = `"""GeoVision training kit — trains a YOLO ${obb ? 'oriented-box (OBB)' : 'detection'} model on the exported dataset
and exports it to ONNX for GeoVision (AI models → Import ONNX model).

  pip install ultralytics       # Python 3.9+; a CUDA GPU is strongly recommended
  python train.py               # or: python train.py --epochs 150 --imgsz 1024 --model yolo11s

Created with ${APP.name} by ${APP.creator}. Ultralytics YOLO is AGPL-3.0 licensed.
"""
import argparse, shutil
from pathlib import Path
from ultralytics import YOLO

p = argparse.ArgumentParser()
p.add_argument("--model", default="${base}", help="yolo11n / yolo11s / yolo11m … (pretrained weights are downloaded automatically)")
p.add_argument("--epochs", type=int, default=${epochs})
p.add_argument("--imgsz", type=int, default=${imgsz})
p.add_argument("--batch", type=int, default=-1, help="-1 = automatic for the GPU memory")
p.add_argument("--device", default=None, help="0 for the first GPU, cpu for CPU")
a = p.parse_args()

here = Path(__file__).resolve().parent
data = here / "dataset" / "data.yaml"
model = YOLO(f"{a.model}${sfx}.pt")          # start from COCO / DOTA pre-trained weights (transfer learning)
res = model.train(data=str(data), epochs=a.epochs, imgsz=a.imgsz, batch=a.batch, device=a.device,
                  patience=30, project=str(here / "runs"), name="geovision", exist_ok=True,
                  degrees=${obb ? 180 : 0}, flipud=0.5, fliplr=0.5, mosaic=1.0)   # aerial imagery: any rotation / flip is valid
best = Path(res.save_dir) / "weights" / "best.pt"
metrics = YOLO(str(best)).val(data=str(data), imgsz=a.imgsz)
print("mAP50:", metrics.box.map50 if hasattr(metrics, "box") else metrics)
onnx = YOLO(str(best)).export(format="onnx", imgsz=a.imgsz, opset=12, simplify=True, nms=False)
out = here / "geovision_model.onnx"
shutil.copy(onnx, out)
print("\\nDone. Import", out, "in GeoVision: Imagery → AI models → Import ONNX model (class names are inside the file).")
`;
  const cell = (type, src) => ({ cell_type: type, metadata: {}, source: src.split('\n').map((l, i, arr) => (i < arr.length - 1 ? `${l}\n` : l)), ...(type === 'code' ? { outputs: [], execution_count: null } : {}) });
  const nb = { nbformat: 4, nbformat_minor: 5, metadata: { accelerator: 'GPU', colab: { provenance: [], gpuType: 'T4' }, kernelspec: { name: 'python3', display_name: 'Python 3' } }, cells: [
    cell('markdown', `# GeoVision — train your object detector\n**Dataset:** ${T.ds.name} · ${names.length} classes (${names.join(', ')}) · ${cn.train} training / ${cn.val} validation images\n\n1. *Runtime → Change runtime type → T4 GPU*\n2. Run the cells in order (▶). Upload **geovision_training.zip** when asked.\n3. Download **geovision_model.onnx** at the end and import it in GeoVision: *Imagery → AI models → Import ONNX model*.\n\nCreated with ${APP.name} by ${APP.creator}. Ultralytics YOLO is AGPL-3.0.`),
    cell('code', '!pip -q install ultralytics\nimport ultralytics; ultralytics.checks()'),
    cell('code', 'from google.colab import files\nup = files.upload()          # choose geovision_training.zip\nimport zipfile, os\nzipfile.ZipFile(next(iter(up))).extractall("/content")\nos.chdir("/content/geovision_training")\n!ls dataset'),
    cell('code', `EPOCHS = ${epochs}\nIMGSZ = ${imgsz}\nMODEL = "${base}"   # yolo11n (fast) · yolo11s · yolo11m (more accurate)\n!python train.py --epochs {EPOCHS} --imgsz {IMGSZ} --model {MODEL} --device 0`),
    cell('code', 'from IPython.display import Image, display\nfor f in ["results.png", "confusion_matrix.png", "val_batch0_pred.jpg"]:\n    p = f"runs/geovision/{f}"\n    if os.path.exists(p): display(Image(p, width=900))'),
    cell('code', 'files.download("geovision_model.onnx")'),
  ] };
  const readme = `# GeoVision training kit

Dataset: **${T.ds.name}** — ${names.length} classes: ${names.join(', ')}
Images: ${cn.train} train / ${cn.val} validation · labels: YOLO ${obb ? 'OBB (rotated boxes, 4 corner points)' : 'detect (cx cy w h)'} · base model: ${weights}

## Option A — Google Colab (free GPU, no installation)
1. Open https://colab.research.google.com → File → Upload notebook → \`train_colab.ipynb\`.
2. Runtime → Change runtime type → **T4 GPU**.
3. Run the cells; upload this zip when asked. Training ${epochs} epochs on a few hundred chips takes roughly 10–40 minutes.
4. Download \`geovision_model.onnx\`.

## Option B — your computer
\`\`\`
pip install ultralytics
python train.py                       # --epochs 150 --imgsz 1024 --model yolo11s --device 0
\`\`\`

## Use the model in GeoVision
*Imagery → AI models → Import ONNX model* → it becomes the active detector for *Object detection* and for AI pre-annotation in the Training studio. Use *Evaluate…* to measure precision / recall / mAP on your validation images, and *Deploy to site…* to publish it for every visitor.

## Tips
- More varied examples beat more epochs: different dates (Wayback), seasons, sensors, lighting and backgrounds.
- Annotate every object of your classes in each chip; mark chips without objects as *background* (they teach the model what to ignore).
- Keep the same ground resolution (zoom level) for training and detection.
- Iterate: train → pre-annotate new chips with the model → correct → retrain.

Ultralytics YOLO is licensed AGPL-3.0 (models you train inherit it unless you hold an Enterprise licence).
Created with ${APP.name} by ${APP.creator}.
`;
  root.file('train.py', py);
  root.file('train_colab.ipynb', JSON.stringify(nb, null, 1));
  root.file('README.md', readme);
}
function exportDialog(kit = false) {
  const o = { format: 'yolo-obb', epochs: 100, imgsz: Math.max(...T.ds.items.map((it) => Math.max(it.w, it.h)), 320) > 800 ? 1024 : 640, base: 'yolo11n' };
  const u = usable(), n = u.length, nb = u.reduce((s, it) => s + nAnn(it), 0);
  const val = u.filter((it, i) => splitOf(it, i) === 'val').length;
  const close = openModal(kit ? 'Training kit (dataset + Colab / Python)' : 'Export annotations', h('div', null,
    h('p', null, `${n} usable images · ${nb} boxes · ${T.ds.classes.length} classes · ${n - val} train / ${val} validation`),
    field('Format', select([{ value: 'yolo-obb', label: 'YOLO OBB — rotated boxes (aerial / satellite, recommended)' }, { value: 'yolo', label: 'YOLO detect — axis-aligned boxes' }, { value: 'yolo-seg', label: 'YOLO segment — polygons / circles (instance segmentation)' }, ...(kit ? [] : [{ value: 'coco', label: 'COCO JSON (+ rotated polygons)' }, { value: 'geojson', label: 'GeoJSON (georeferenced boxes only)' }])], o.format, (v) => { o.format = v; })),
    field('Validation share', select([0, 0.1, 0.15, 0.2, 0.25, 0.3].map((v) => ({ value: String(v), label: `${Math.round(v * 100)} %` })), String(T.ds.split ?? 0.2), (v) => { T.ds.split = +v; changed(false); })),
    kit ? row(field('Base model', select([['yolo11n', 'YOLO11n (fast, small)'], ['yolo11s', 'YOLO11s'], ['yolo11m', 'YOLO11m (accurate, slower)']].map(([v, l]) => ({ value: v, label: l })), o.base, (v) => { o.base = v; })),
      field('Epochs', num(o.epochs, { min: 10, max: 1000, onchange: (e) => { o.epochs = +e.target.value || 100; } })),
      field('Image size', select(['416', '640', '1024'], String(o.imgsz), (v) => { o.imgsz = +v; }))) : null,
    kit ? h('p', { class: 'hint' }, 'The zip contains the dataset, train.py (Python / Ultralytics) and train_colab.ipynb (free Google Colab GPU) and a README. Training produces geovision_model.onnx — import it under AI models.') : null),
  { actions: [{ label: 'Cancel', run: (c) => c() }, { label: kit ? 'Download training kit' : 'Export', primary: true, run: (c) => runTask('Export dataset', async () => {
    if (o.format === 'geojson') { const g = geojson(); if (!g.features.length) throw new Error('No georeferenced annotations (only chips captured from the map carry coordinates).'); download(`${slug(T.ds.name)}_annotations.geojson`, JSON.stringify(g), 'application/geo+json'); c(); return; }
    const r = await buildZip({ ...o, kit });
    download(kit ? 'geovision_training.zip' : `${slug(T.ds.name)}_${o.format}.zip`, r.blob);
    c(); toast(`Exported ${r.n} images (${r.splitN.train} train / ${r.splitN.val} val).`, 'ok');
  }) }] });
  void close;
}

// ------------------------------------------------------------------ studio UI
const KEYHINT = 'V select · B box · R rotated box · C circle · P polygon · 1–9 class · A/D image · arrows nudge · Ctrl D duplicate · Z zoom to shape · Del delete · Ctrl Z undo · Y/N AI · E background · F fit · H labels · scroll zoom, right-drag pan';
const hintText = () => KEYHINT;
function drawHead() {
  if (!T.ui) return;
  const n = T.ds.items.length, done = T.ds.items.filter((it) => statusOf(it) === 'done' || it.status === 'empty').length, boxes = T.ds.items.reduce((s, it) => s + nAnn(it), 0);
  setKids(T.ui.stats, `${n} images · ${done} labelled · ${boxes} boxes · ${T.ds.classes.length} classes`);
}
function drawList() {
  if (!T.ui) return;
  const list = T.ds.items.map((it, i) => [it, i]).filter(([it]) => T.filter === 'all' || statusOf(it) === T.filter || (T.filter === 'done' && it.status === 'empty'));
  setKids(T.ui.list,
    h('div', { class: 'trn-filter' }, [['all', 'All'], ['todo', 'To do'], ['review', 'AI review'], ['done', 'Done']].map(([v, l]) => h('button', { type: 'button', class: T.filter === v ? 'active' : '', onclick: () => { T.filter = v; drawList(); } }, l))),
    list.length ? list.map(([it, i]) => h('button', { type: 'button', class: `trn-thumb ${i === T.cur ? 'on' : ''} st-${statusOf(it)}`, title: `${it.name} — ${statusOf(it)}`, onclick: () => openItem(i) },
      h('img', { src: it.src, alt: '', loading: 'lazy' }),
      h('span', { class: 'trn-tb' }, h('i', { class: 'trn-st' }), `${nAnn(it)}${nSug(it) ? ` +${nSug(it)}?` : ''}`, splitOf(it, i) === 'val' ? h('em', null, 'val') : null))) : h('p', { class: 'hint pad' }, T.ds.items.length ? 'No image in this filter.' : 'No images yet — use “+ Add images”.'));
  T.ui.list.querySelector('.trn-thumb.on')?.scrollIntoView({ block: 'nearest' });
}
function drawSide() {
  if (!T.ui) return;
  const it = item();
  const cn = counts();
  const selA = it?.anns.find((a) => a.id === T.sel);
  setKids(T.ui.side,
    h('section', { class: 'trn-sec' }, h('h4', null, 'Classes ', h('small', { class: 'muted' }, '(1–9 to pick)')),
      h('ul', { class: 'trn-classes' }, T.ds.classes.map((c, k) => h('li', { class: c.name === T.cls ? 'on' : '' },
        h('button', { type: 'button', class: `icon-btn small trn-eye ${T.hidden?.has(c.name) ? 'off' : ''}`, title: T.hidden?.has(c.name) ? 'Show this class' : 'Hide this class (display only)', 'aria-label': `Toggle ${c.name}`, onclick: () => { T.hidden ??= new Set(); if (T.hidden.has(c.name)) T.hidden.delete(c.name); else T.hidden.add(c.name); drawSide(); paint(); } }, T.hidden?.has(c.name) ? '◌' : '●'),
        h('input', { type: 'color', value: c.color, 'aria-label': `Colour of ${c.name}`, oninput: (e) => { c.color = e.target.value; changed(false); paint(); } }),
        h('button', { type: 'button', class: 'trn-cname', onclick: () => { T.cls = c.name; if (selA) { snap(); selA.cls = c.name; delete selA.sug; changed(); } drawSide(); paint(); } }, k < 9 ? h('kbd', null, String(k + 1)) : null, c.name),
        h('small', { class: 'mono muted' }, String(cn[c.name] || 0)),
        h('button', { type: 'button', class: 'icon-btn small', title: 'Rename', 'aria-label': `Rename ${c.name}`, onclick: () => { const n = window.prompt('Class name', c.name)?.trim(); if (!n || n === c.name) return; if (T.ds.classes.some((x) => x.name === n)) return toast('That class exists already.', 'warn'); for (const x of T.ds.items) for (const a of x.anns) if (a.cls === c.name) a.cls = n; if (T.cls === c.name) T.cls = n; c.name = n; changed(); paint(); } }, '✎'),
        h('button', { type: 'button', class: 'icon-btn small', title: 'Delete class', 'aria-label': `Delete ${c.name}`, onclick: async () => { if (cn[c.name] && !(await confirmBox('Delete class', `Delete “${c.name}” and its ${cn[c.name]} boxes?`))) return; for (const x of T.ds.items) x.anns = x.anns.filter((a) => a.cls !== c.name); T.ds.classes = T.ds.classes.filter((x) => x !== c); changed(); paint(); } }, '✕')))),
      h('div', { class: 'row' }, h('input', { type: 'text', placeholder: 'New class, e.g. truck', 'aria-label': 'New class name', onkeydown: (e) => { if (e.key === 'Enter') addClass(e.target); } }), btn('Add', (e) => addClass(e.currentTarget.previousElementSibling), 'btn small'))),
    it ? h('section', { class: 'trn-sec' }, h('h4', null, 'This image'),
      h('div', { class: 'small muted' }, `${it.name} · ${it.w}×${it.h} px${it.geo?.gsd ? ` · ${fmt(it.geo.gsd, 2)} m/px` : ''}${it.date ? ` · ${it.date}` : ''}`),
      h('div', { class: 'row wrap' },
        h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: it.status === 'empty', onchange: (e) => { it.status = e.target.checked ? 'empty' : 'todo'; if (e.target.checked) { snap(); it.anns = []; } changed(); paint(); } }), 'Background (no objects)'),
        field('Split', select([{ value: 'auto', label: `Auto (${splitOf(it, T.cur)})` }, { value: 'train', label: 'Train' }, { value: 'val', label: 'Validation' }], it.split || 'auto', (v) => { it.split = v; changed(); }))),
      h('div', { class: 'row wrap' },
        it.geo ? btn('Show on map', () => { const [a, b] = [pxToLL(it, 0, it.h), pxToLL(it, it.w, 0)]; map.fitBounds([a, b], { padding: 40 }); }, 'btn tiny') : null,
        btn('Delete image', async () => { if (!(await confirmBox('Delete image', `Remove “${it.name}” from the dataset?`))) return; T.ds.items.splice(T.cur, 1); T.cur = Math.min(T.cur, T.ds.items.length - 1); changed(); openItem(T.cur); }, 'btn tiny danger'))) : null,
    it ? h('section', { class: 'trn-sec' }, h('h4', null, `Boxes (${nAnn(it)}${nSug(it) ? ` + ${nSug(it)} AI` : ''})`),
      nSug(it) ? h('div', { class: 'row wrap trn-sug' }, btn(`✓ Accept all ${nSug(it)} (Enter)`, () => acceptAll(), 'btn tiny primary'), btn('✕ Reject all', () => rejectAll(), 'btn tiny')) : null,
      h('ul', { class: 'trn-anns' }, it.anns.map((a) => h('li', { class: `${a.id === T.sel ? 'on' : ''} ${a.sug ? 'sug' : ''}`, onclick: () => { T.sel = a.id; drawSide(); paint(); } },
        h('i', { class: 'trn-dot', style: { background: clsColor(a.cls) } }), h('span', null, a.cls), a.sug ? h('small', { class: 'muted' }, ` AI ${Math.round(a.conf * 100)}%`) : null,
        h('small', { class: 'mono muted grow', style: { textAlign: 'right' } }, a.shape === 'circle' ? `○ r ${Math.round(a.w / 2)}${it.geo?.gsd ? ` · ${fmt((a.w / 2) * it.geo.gsd, 1)} m` : ''}` : a.shape === 'poly' ? `⬠ ${a.pts.length} pts` : `${Math.round(a.w)}×${Math.round(a.h)}${a.a ? ` ${Math.round((a.a * 180) / Math.PI)}°` : ''}${it.geo?.gsd ? ` · ${fmt(Math.max(a.w, a.h) * it.geo.gsd, 1)} m` : ''}`),
        a.sug ? h('button', { type: 'button', class: 'icon-btn small', title: 'Accept (Y)', onclick: (e) => { e.stopPropagation(); snap(); delete a.sug; delete a.conf; changed(); paint(); } }, '✓') : null,
        h('button', { type: 'button', class: 'icon-btn small', title: 'Delete (Del)', onclick: (e) => { e.stopPropagation(); snap(); it.anns = it.anns.filter((x) => x !== a); changed(); paint(); } }, '✕'))))) : null,
    h('section', { class: 'trn-sec' }, h('h4', null, 'AI assist'),
      h('p', { class: 'hint' }, `Active model: ${detectState.model?.name || 'built-in'}. Suggestions appear dashed — accept (Y / Enter) or reject (N).`),
      h('div', { class: 'row wrap' },
        btn('Pre-annotate this image', () => runTask('AI pre-annotation', async () => { const n = await preAnnotate([item()].filter(Boolean), T.conf ?? 0.25); changed(); paint(); toast(`${n} suggestion(s).`, 'ok'); }), 'btn tiny primary', { disabled: !it }),
        btn('… all “to do” images', () => runTask('AI pre-annotation', async () => { const todo = T.ds.items.filter((x) => statusOf(x) === 'todo'); if (!todo.length) throw new Error('No “to do” images.'); const n = await preAnnotate(todo, T.conf ?? 0.25); changed(); paint(); toast(`${n} suggestions on ${todo.length} images.`, 'ok'); }), 'btn tiny'),
        btn('Change model…', () => { closeStudio(); openModels(); }, 'btn tiny')),
      field('Min. confidence', num(T.conf ?? 0.25, { min: 0.05, max: 0.95, step: 0.05, onchange: (e) => { T.conf = +e.target.value || 0.25; } }))));
  const inp = T.ui.side.querySelector('input[placeholder^="New class"]');
  void inp;
}
function addClass(inp) {
  const n = inp.value.trim();
  if (!n) return;
  if (T.ds.classes.some((c) => c.name === n)) return toast('That class exists already.', 'warn');
  T.ds.classes.push({ name: n, color: CLASS_COLORS[n] || nextColor() });
  T.cls = n; inp.value = '';
  changed();
}
async function openItem(i) {
  if (!T.ds.items.length) { T.cur = 0; T.img = null; T.imgId = null; drawList(); drawSide(); paint(); return; }
  T.cur = Math.max(0, Math.min(T.ds.items.length - 1, i));
  T.sel = null;
  const it = item();
  T.img = await loadImage(it.src);
  T.imgId = it.id;
  fit();
  drawList(); drawSide(); paint();
}
function fit() {
  const it = item(), cv = T.ui?.cv;
  if (!it || !cv) return;
  const r = cv.parentElement.getBoundingClientRect();
  const s = Math.min((r.width - 30) / it.w, (r.height - 30) / it.h);
  T.view = { s, x: (r.width - it.w * s) / 2, y: (r.height - it.h * s) / 2 };
}
const toImg = (sx, sy) => [(sx - T.view.x) / T.view.s, (sy - T.view.y) / T.view.s];
const toScr = (ix, iy) => [T.view.x + ix * T.view.s, T.view.y + iy * T.view.s];
function paint() {
  const cv = T.ui?.cv;
  if (!cv) return;
  const r = cv.parentElement.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  if (cv.width !== Math.round(r.width * dpr) || cv.height !== Math.round(r.height * dpr)) { cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr); cv.style.width = `${r.width}px`; cv.style.height = `${r.height}px`; }
  const c = cv.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, r.width, r.height);
  const it = item();
  if (!it || !T.img || T.imgId !== it.id) {
    c.fillStyle = '#8fa3ad'; c.font = '600 15px "Source Sans 3", sans-serif'; c.textAlign = 'center';
    c.fillText(T.ds.items.length ? 'Loading…' : 'Add images to start annotating  →  “+ Add images”', r.width / 2, r.height / 2);
    return;
  }
  c.imageSmoothingEnabled = T.view.s < 2;
  if (T.adj && (T.adj.b !== 100 || T.adj.c !== 100)) c.filter = `brightness(${T.adj.b ?? 100}%) contrast(${T.adj.c ?? 100}%)`;
  c.drawImage(T.img, T.view.x, T.view.y, it.w * T.view.s, it.h * T.view.s);
  c.filter = 'none';
  if (it.status === 'empty') { c.fillStyle = 'rgba(0,0,0,.35)'; c.fillRect(T.view.x, T.view.y, it.w * T.view.s, it.h * T.view.s); c.fillStyle = '#fff'; c.font = '700 16px "Source Sans 3", sans-serif'; c.textAlign = 'center'; c.fillText('Background image (no objects)', T.view.x + (it.w * T.view.s) / 2, T.view.y + 30); }
  for (const a of it.anns) drawBox(c, a, a.id === T.sel);
  if (T.draft) drawDraft(c);
  if (/box|rbox|circle|poly/.test(T.tool) && T.mouse) { c.strokeStyle = 'rgba(255,255,255,.55)'; c.setLineDash([4, 4]); c.lineWidth = 1; c.beginPath(); c.moveTo(T.mouse[0], 0); c.lineTo(T.mouse[0], r.height); c.moveTo(0, T.mouse[1]); c.lineTo(r.width, T.mouse[1]); c.stroke(); c.setLineDash([]); }
  T.ui.zoom.textContent = `${Math.round(T.view.s * 100)}%`;
}
function drawBox(c, a, sel) {
  if (T.hidden?.has(a.cls)) return;
  const col = clsColor(a.cls);
  const pts = (a.shape ? outlineOf(a, 48) : cornersOf(a)).map(([x, y]) => toScr(x, y));
  c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath();
  c.fillStyle = `${col}${sel ? '40' : '1c'}`; c.fill();
  c.setLineDash(a.sug ? [6, 4] : []); c.lineWidth = sel ? 2.6 : 1.8; c.strokeStyle = col; c.stroke(); c.setLineDash([]);
  if (a.a && !a.shape) { const [mx, my] = toScr(...midTop(a)); c.beginPath(); c.moveTo(...toScr(a.cx, a.cy)); c.lineTo(mx, my); c.strokeStyle = `${col}aa`; c.lineWidth = 1; c.stroke(); }
  if (T.labels) {
    const top = pts.reduce((m, p) => (p[1] < m[1] ? p : m), pts[0]);
    const label = `${a.cls}${a.sug ? ` ${Math.round(a.conf * 100)}%` : ''}`;
    c.font = '600 11px "Source Sans 3", sans-serif';
    const w = c.measureText(label).width + 8;
    c.fillStyle = col; c.fillRect(top[0] - 1, top[1] - 16, w, 15);
    c.fillStyle = '#fff'; c.textAlign = 'left'; c.fillText(label, top[0] + 3, top[1] - 5);
  }
  if (sel && a.shape === 'circle') { const [hx, hy] = toScr(a.cx + a.w / 2, a.cy); c.fillStyle = '#fff'; c.strokeStyle = col; c.lineWidth = 1.5; c.beginPath(); c.rect(hx - 4.5, hy - 4.5, 9, 9); c.fill(); c.stroke(); const [mx, my] = toScr(a.cx, a.cy); c.beginPath(); c.arc(mx, my, 3, 0, Math.PI * 2); c.fill(); c.stroke(); }
  else if (sel && a.shape === 'poly') { c.fillStyle = '#fff'; c.strokeStyle = col; c.lineWidth = 1.5; for (const [x, y] of pts) { c.beginPath(); c.arc(x, y, 4.5, 0, Math.PI * 2); c.fill(); c.stroke(); } }
  else if (sel) {
    c.fillStyle = '#fff'; c.strokeStyle = col; c.lineWidth = 1.5;
    for (const [x, y] of pts) { c.beginPath(); c.rect(x - 4.5, y - 4.5, 9, 9); c.fill(); c.stroke(); }
    const [rx, ry] = toScr(...rotHandle(a));
    c.beginPath(); c.moveTo(...toScr(...midTop(a))); c.lineTo(rx, ry); c.stroke();
    c.beginPath(); c.arc(rx, ry, 6, 0, Math.PI * 2); c.fill(); c.stroke();
  }
}
const midTop = (a) => { const p = cornersOf(a); return [(p[2][0] + p[3][0]) / 2, (p[2][1] + p[3][1]) / 2]; };
const rotHandle = (a) => { const [mx, my] = midTop(a), dx = mx - a.cx, dy = my - a.cy, L = Math.hypot(dx, dy) || 1, ext = 22 / T.view.s; return [mx + (dx / L) * ext, my + (dy / L) * ext]; };
function drawDraft(c) {
  const d = T.draft;
  c.strokeStyle = clsColor(T.cls); c.lineWidth = 2; c.setLineDash([5, 3]);
  if (d.kind === 'box') { const [x0, y0] = toScr(d.x0, d.y0), [x1, y1] = toScr(d.x1, d.y1); c.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)); }
  else if (d.kind === 'rbox') {
    if (d.stage === 1) { c.beginPath(); c.moveTo(...toScr(d.p1[0], d.p1[1])); c.lineTo(...toScr(d.p2[0], d.p2[1])); c.stroke(); }
    else { const a = rboxFrom(d); const pts = cornersOf(a).map(([x, y]) => toScr(x, y)); c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); c.stroke(); }
  } else if (d.kind === 'circle') { const [x0, y0] = toScr(d.cx, d.cy); c.beginPath(); c.arc(x0, y0, Math.hypot(d.x1 - d.cx, d.y1 - d.cy) * T.view.s, 0, Math.PI * 2); c.stroke(); c.beginPath(); c.moveTo(x0, y0); c.lineTo(...toScr(d.x1, d.y1)); c.stroke(); }
  else if (d.kind === 'poly') {
    const pts = [...d.pts, T.mouseImg || d.pts.at(-1)].map(([x, y]) => toScr(x, y));
    c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.stroke();
    c.setLineDash([]); c.fillStyle = '#fff';
    d.pts.forEach(([x, y], i) => { const [sx, sy] = toScr(x, y); c.beginPath(); c.arc(sx, sy, i === 0 ? 6 : 3.5, 0, Math.PI * 2); c.fill(); c.stroke(); });
  }
  c.setLineDash([]);
}
function rboxFrom(d) {
  const [x1, y1] = d.p1, [x2, y2] = d.p2, [x3, y3] = d.p3 || d.p2;
  const ang = Math.atan2(y2 - y1, x2 - x1), L = Math.hypot(x2 - x1, y2 - y1);
  const nx = -Math.sin(ang), ny = Math.cos(ang);
  const off = (x3 - x2) * nx + (y3 - y2) * ny;
  const mx = (x1 + x2) / 2 + (nx * off) / 2, my = (y1 + y2) / 2 + (ny * off) / 2;
  return { cx: mx, cy: my, w: Math.max(1, L), h: Math.max(1, Math.abs(off)), a: ang };
}
function inBox(a, x, y) {
  if (a.shape === 'circle') return Math.hypot(x - a.cx, y - a.cy) <= a.w / 2;
  if (a.shape === 'poly') return pip(a.pts, x, y);
  const c = Math.cos(-(a.a || 0)), s = Math.sin(-(a.a || 0)), dx = x - a.cx, dy = y - a.cy;
  const u = dx * c - dy * s, v = dx * s + dy * c;
  return Math.abs(u) <= a.w / 2 && Math.abs(v) <= a.h / 2;
}
function hitHandle(a, sx, sy) {
  if (a.shape === 'circle') { const [hx, hy] = toScr(a.cx + a.w / 2, a.cy); return Math.hypot(hx - sx, hy - sy) < 9 ? { type: 'radius' } : null; }
  if (a.shape === 'poly') { const k = a.pts.findIndex(([x, y]) => { const [px, py] = toScr(x, y); return Math.hypot(px - sx, py - sy) < 8; }); return k >= 0 ? { type: 'vertex', k } : null; }
  const pts = cornersOf(a).map(([x, y]) => toScr(x, y));
  for (let k = 0; k < 4; k++) if (Math.hypot(pts[k][0] - sx, pts[k][1] - sy) < 8) return { type: 'corner', k };
  const [rx, ry] = toScr(...rotHandle(a));
  if (Math.hypot(rx - sx, ry - sy) < 9) return { type: 'rotate' };
  return null;
}
function bindCanvas(cv) {
  let drag = null;
  const pos = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  cv.addEventListener('contextmenu', (e) => e.preventDefault());
  cv.addEventListener('wheel', (e) => {
    e.preventDefault();
    const [sx, sy] = pos(e), [ix, iy] = toImg(sx, sy);
    const k = Math.exp(-e.deltaY * 0.0015);
    T.view.s = Math.max(0.05, Math.min(40, T.view.s * k));
    T.view.x = sx - ix * T.view.s; T.view.y = sy - iy * T.view.s;
    paint();
  }, { passive: false });
  cv.addEventListener('pointerdown', (e) => {
    const it = item(); if (!it) return;
    cv.setPointerCapture(e.pointerId);
    const [sx, sy] = pos(e), [ix, iy] = toImg(sx, sy);
    if (e.button === 1 || e.button === 2 || T.space) { drag = { mode: 'pan', sx, sy, vx: T.view.x, vy: T.view.y }; return; }
    if (T.tool === 'box') { T.draft = { kind: 'box', x0: ix, y0: iy, x1: ix, y1: iy }; drag = { mode: 'draft' }; return; }
    if (T.tool === 'circle') { T.draft = { kind: 'circle', cx: ix, cy: iy, x1: ix, y1: iy }; drag = { mode: 'draft' }; return; }
    if (T.tool === 'poly') {
      if (!T.draft || T.draft.kind !== 'poly') T.draft = { kind: 'poly', pts: [] };
      const p0 = T.draft.pts[0];
      if (p0 && T.draft.pts.length >= 3 && Math.hypot(...toScr(...p0).map((v, i) => v - [sx, sy][i])) < 9) { finishPoly(); return; }
      T.draft.pts.push([ix, iy]); paint(); return;
    }
    if (T.tool === 'rbox') {
      if (T.draft?.kind === 'rbox' && T.draft.stage === 2) { finishRbox(); return; }
      T.draft = { kind: 'rbox', stage: 1, p1: [ix, iy], p2: [ix, iy] }; drag = { mode: 'rbox1' }; return;
    }
    // select tool
    const selA = it.anns.find((a) => a.id === T.sel);
    if (selA) { const hnd = hitHandle(selA, sx, sy); if (hnd) { snap(); drag = { mode: hnd.type, k: hnd.k, a: selA, start: { ...selA, pts: selA.pts?.map((q) => [...q]) } }; return; } }
    const hit = it.anns.slice().reverse().find((a) => inBox(a, ix, iy));
    T.sel = hit?.id || null;
    if (hit) { snap(); drag = { mode: 'move', a: hit, ix, iy, start: { ...hit, pts: hit.pts?.map((q) => [...q]) } }; }
    drawSide(); paint();
  });
  cv.addEventListener('pointermove', (e) => {
    const [sx, sy] = pos(e), [ix, iy] = toImg(sx, sy);
    T.mouse = [sx, sy]; T.mouseImg = [ix, iy];
    const it = item();
    if (it && T.ui) T.ui.cursor.textContent = `${Math.round(ix)}, ${Math.round(iy)} px`;
    if (!drag) { if (T.draft?.kind === 'rbox' && T.draft.stage === 2) { T.draft.p3 = [ix, iy]; } if (T.tool !== 'select' || T.draft) paint(); return; }
    if (drag.mode === 'draft' && T.draft?.kind === 'circle') { T.draft.x1 = ix; T.draft.y1 = iy; paint(); return; }
    if (/move|rotate|corner|radius|vertex/.test(drag.mode)) drag.moved = true;
    if (drag.mode === 'pan') { T.view.x = drag.vx + sx - drag.sx; T.view.y = drag.vy + sy - drag.sy; }
    else if (drag.mode === 'draft') { T.draft.x1 = ix; T.draft.y1 = iy; }
    else if (drag.mode === 'rbox1') { T.draft.p2 = [ix, iy]; }
    else if (drag.mode === 'move') { const dx = ix - drag.ix, dy = iy - drag.iy; drag.a.cx = drag.start.cx + dx; drag.a.cy = drag.start.cy + dy; if (drag.a.pts) drag.a.pts = drag.start.pts.map(([x, y]) => [x + dx, y + dy]); }
    else if (drag.mode === 'radius') { const r = Math.max(2, Math.hypot(ix - drag.a.cx, iy - drag.a.cy)); drag.a.w = drag.a.h = 2 * r; }
    else if (drag.mode === 'vertex') { drag.a.pts[drag.k] = [ix, iy]; syncPoly(drag.a); }
    else if (drag.mode === 'rotate') { const a = drag.a; a.a = Math.atan2(iy - a.cy, ix - a.cx) - Math.PI / 2; if (e.shiftKey) a.a = Math.round(a.a / (Math.PI / 12)) * (Math.PI / 12); }
    else if (drag.mode === 'corner') {
      const a = drag.a, st = drag.start, opp = boxCorners(st.cx, st.cy, st.w, st.h, st.a || 0)[(drag.k + 2) % 4];
      const c = Math.cos(-(st.a || 0)), s = Math.sin(-(st.a || 0));
      const dx = ix - opp[0], dy = iy - opp[1], u = dx * c - dy * s, v = dx * s + dy * c;
      a.w = Math.max(2, Math.abs(u)); a.h = Math.max(2, Math.abs(v));
      a.cx = (ix + opp[0]) / 2; a.cy = (iy + opp[1]) / 2;
    }
    paint();
  });
  cv.addEventListener('pointerup', () => {
    const it = item();
    if (drag?.mode === 'draft' && T.draft?.kind === 'circle') {
      const d = T.draft, r = Math.hypot(d.x1 - d.cx, d.y1 - d.cy);
      if (r > 2) { snap(); const a = { id: uid('a'), cls: T.cls, shape: 'circle', cx: d.cx, cy: d.cy, w: 2 * r, h: 2 * r, a: 0 }; it.anns.push(a); T.sel = a.id; if (it.status === 'empty') it.status = 'todo'; changed(); }
      T.draft = null;
    } else if (drag?.mode === 'draft' && T.draft) {
      const d = T.draft, w = Math.abs(d.x1 - d.x0), hh = Math.abs(d.y1 - d.y0);
      if (w > 3 && hh > 3) { snap(); const a = { id: uid('a'), cls: T.cls, cx: (d.x0 + d.x1) / 2, cy: (d.y0 + d.y1) / 2, w, h: hh, a: 0 }; it.anns.push(a); T.sel = a.id; if (it.status === 'empty') it.status = 'todo'; changed(); }
      T.draft = null;
    } else if (drag?.mode === 'rbox1' && T.draft) {
      if (Math.hypot(T.draft.p2[0] - T.draft.p1[0], T.draft.p2[1] - T.draft.p1[1]) > 3) T.draft.stage = 2; else T.draft = null;
    } else if (drag && /move|rotate|corner|radius|vertex/.test(drag.mode) && drag.moved) { delete drag.a.sug; delete drag.a.conf; changed(); } // a plain click only selects; editing a suggestion accepts it
    drag = null;
    paint();
  });
  cv.addEventListener('dblclick', (e) => {
    if (T.tool === 'rbox' && T.draft?.stage === 2) finishRbox();
    else if (T.tool === 'poly' && T.draft?.kind === 'poly') { T.draft.pts.pop(); finishPoly(); }
    else if (T.tool === 'select') { const it = item(); const [ix, iy] = toImg(...pos(e)); const a = it?.anns.find((x) => x.id === T.sel); if (a?.shape === 'poly') { // double-click on an edge inserts a vertex
      let best = null, bd = 12 / T.view.s;
      a.pts.forEach((p, i) => { const q = a.pts[(i + 1) % a.pts.length]; const L2 = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 || 1; const t = Math.max(0, Math.min(1, ((ix - p[0]) * (q[0] - p[0]) + (iy - p[1]) * (q[1] - p[1])) / L2)); const d = Math.hypot(ix - (p[0] + t * (q[0] - p[0])), iy - (p[1] + t * (q[1] - p[1]))); if (d < bd) { bd = d; best = i; } });
      if (best != null) { snap(); a.pts.splice(best + 1, 0, [ix, iy]); syncPoly(a); changed(); paint(); } } }
  });
}
function finishPoly() {
  const it = item(), d = T.draft;
  const pts = (d?.pts || []).filter((p, i, arr) => i === 0 || Math.hypot(p[0] - arr[i - 1][0], p[1] - arr[i - 1][1]) > 0.5);
  if (pts.length >= 3) { snap(); const a = syncPoly({ id: uid('a'), cls: T.cls, shape: 'poly', pts }); it.anns.push(a); T.sel = a.id; if (it.status === 'empty') it.status = 'todo'; changed(); }
  else toast('A polygon needs at least 3 points.', 'info', { timeout: 1500 });
  T.draft = null; paint();
}
function finishRbox() {
  const it = item(), d = T.draft;
  const a = rboxFrom(d);
  if (a.w > 3 && a.h > 2) { snap(); const n = { id: uid('a'), cls: T.cls, ...a }; it.anns.push(n); T.sel = n.id; if (it.status === 'empty') it.status = 'todo'; changed(); }
  T.draft = null; paint();
}
function setTool(t) { T.tool = t; T.draft = null; T.ui?.tools.querySelectorAll('button[data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === t)); T.ui.cv.style.cursor = t === 'select' ? 'default' : 'crosshair'; paint(); }
function onKey(e) {
  if (!T.shell || document.querySelector('.modal-wrap')) return;
  if (/input|textarea|select/i.test(document.activeElement?.tagName)) return;
  const it = item(), mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  const selA = it?.anns.find((a) => a.id === T.sel);
  if (e.key === ' ') { T.space = true; e.preventDefault(); return; }
  if (mod && k === 'z') { e.preventDefault(); undo(); return; }
  if (mod && k === 'c' && it) { e.preventDefault(); T.clip = JSON.parse(JSON.stringify(selA ? [selA] : it.anns.filter((a) => !a.sug))); toast(`${T.clip.length} box(es) copied.`, 'info', { timeout: 1000 }); return; }
  if (mod && k === 'v' && it && T.clip?.length) { e.preventDefault(); snap(); for (const a of T.clip) it.anns.push({ ...JSON.parse(JSON.stringify(a)), id: uid('a') }); changed(); paint(); return; }
  if (mod && k === 'd' && selA) { e.preventDefault(); snap(); const c = { ...JSON.parse(JSON.stringify(selA)), id: uid('a') }; c.cx += 12; c.cy += 12; if (c.pts) c.pts = c.pts.map(([x, y]) => [x + 12, y + 12]); delete c.sug; it.anns.push(c); T.sel = c.id; changed(); paint(); return; }
  if (mod) return;
  const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (arrow && selA) { // nudge the selected shape (Shift = 10 px)
    const st = e.shiftKey ? 10 : 1;
    if (!T.nudging) { snap(); T.nudging = true; clearTimeout(T.nudgeT); }
    T.nudgeT = setTimeout(() => { T.nudging = false; }, 800);
    selA.cx += arrow[0] * st; selA.cy += arrow[1] * st; if (selA.pts) selA.pts = selA.pts.map(([x, y]) => [x + arrow[0] * st, y + arrow[1] * st]);
    delete selA.sug; changed(false); paint(); e.preventDefault(); return;
  }
  if (e.key === 'Enter' && T.draft?.kind === 'poly') { finishPoly(); e.preventDefault(); return; }
  if (e.key === 'Backspace' && T.draft?.kind === 'poly') { T.draft.pts.pop(); if (!T.draft.pts.length) T.draft = null; paint(); e.preventDefault(); return; }
  if (k === 'v') setTool('select'); else if (k === 'b') setTool('box'); else if (k === 'r') setTool('rbox'); else if (k === 'c') setTool('circle'); else if (k === 'p') setTool('poly');
  else if (k === 'z' && selA) { const [x0, y0, x1, y1] = aabb(selA); const r = T.ui.cv.getBoundingClientRect(); T.view.s = Math.min(8, Math.min(r.width / ((x1 - x0) * 3), r.height / ((y1 - y0) * 3))); T.view.x = r.width / 2 - ((x0 + x1) / 2) * T.view.s; T.view.y = r.height / 2 - ((y0 + y1) / 2) * T.view.s; paint(); }
  else if (k === 'a' || e.key === 'ArrowLeft') openItem(T.cur - 1);
  else if (k === 'd' || e.key === 'ArrowRight') openItem(T.cur + 1);
  else if (k === 'f') { fit(); paint(); }
  else if (k === 'h') { T.labels = !T.labels; paint(); }
  else if (k === 'e' && it) { it.status = it.status === 'empty' ? 'todo' : 'empty'; if (it.status === 'empty') { snap(); it.anns = []; } changed(); paint(); }
  else if ((e.key === 'Delete' || e.key === 'Backspace') && selA) { snap(); it.anns = it.anns.filter((a) => a !== selA); T.sel = null; changed(); paint(); }
  else if (e.key === 'Escape') { if (T.draft) { T.draft = null; paint(); } else if (T.sel) { T.sel = null; drawSide(); paint(); } else closeStudio(); }
  else if (k === 'y' && selA?.sug) { snap(); delete selA.sug; delete selA.conf; changed(); paint(); }
  else if (k === 'n' && selA?.sug) { snap(); it.anns = it.anns.filter((a) => a !== selA); T.sel = null; changed(); paint(); }
  else if (e.key === 'Enter' && it && nSug(it)) acceptAll();
  else if (/^[1-9]$/.test(e.key) && T.ds.classes[+e.key - 1]) { T.cls = T.ds.classes[+e.key - 1].name; if (selA) { snap(); selA.cls = T.cls; delete selA.sug; changed(); } drawSide(); paint(); }
  else if (e.key === 'Tab' && it?.anns.length) { e.preventDefault(); const i = it.anns.findIndex((a) => a.id === T.sel); T.sel = it.anns[(i + 1) % it.anns.length].id; drawSide(); paint(); }
  else return;
  e.preventDefault();
}
const onKeyUp = (e) => { if (e.key === ' ') T.space = false; };
function closeStudio() {
  T.shell?.remove(); T.shell = null; T.ui = null;
  document.removeEventListener('keydown', onKey); document.removeEventListener('keyup', onKeyUp); window.removeEventListener('resize', onResize);
}
const onResize = () => { fit(); paint(); };
const TOOL_IC = {
  select: '<path d="M5.5 3.5l12.5 7-5.6 1.6 3.3 5.9-2.4 1.3-3.3-5.9-4.5 3.8z"/>',
  box: '<rect x="4" y="6" width="16" height="12" rx="1"/><circle cx="4" cy="6" r="1.4" fill="currentColor"/><circle cx="20" cy="18" r="1.4" fill="currentColor"/>',
  rbox: '<path d="M7 3l14 6-5 12L2 15z"/><circle cx="7" cy="3" r="1.4" fill="currentColor"/>',
  circle: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><path d="M12 12h8"/>',
  poly: '<path d="M5 7l8-4 7 6-3 11-12-3z"/><circle cx="5" cy="7" r="1.4" fill="currentColor"/><circle cx="13" cy="3" r="1.4" fill="currentColor"/><circle cx="20" cy="9" r="1.4" fill="currentColor"/>',
};
const ic = (d) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
function headMenu(e, items) {
  e.stopPropagation();
  document.querySelector('.ctx-menu')?.remove();
  const r = e.currentTarget.getBoundingClientRect();
  const close = () => { m.remove(); document.removeEventListener('click', close); };
  const m = h('div', { class: 'ctx-menu', role: 'menu', style: { left: `${Math.min(r.left, innerWidth - 270)}px`, top: `${r.bottom + 4}px`, zIndex: 200 } },
    items.map(([label, fn, cls]) => (label === '-' ? h('div', { class: 'menu-sep' }) : btn(label, () => { close(); fn(); }, cls || 'menu-item'))));
  document.body.append(m);
  setTimeout(() => document.addEventListener('click', close), 0);
}

export async function openTraining(opts = {}) {
  if (!T.ds) T.ds = (await loadDS()) || blankDS();
  if (!T.cls || !T.ds.classes.some((c) => c.name === T.cls)) T.cls = T.ds.classes[0]?.name || 'object';
  if (!T.ds.classes.length) T.ds.classes.push({ name: 'object', color: CATEGORY_COLORS[0] });
  ensureActiveModel().catch(() => {});
  if (T.shell) { if (opts.evaluate) evaluateDialog(opts.evaluate); return; }
  const cv = h('canvas', { class: 'trn-cv', tabindex: '0', 'aria-label': 'Annotation canvas' });
  const ui = T.ui = {
    cv, list: h('aside', { class: 'trn-list', 'aria-label': 'Images' }), side: h('aside', { class: 'trn-side', 'aria-label': 'Classes and boxes' }),
    stats: h('span', { class: 'trn-stats' }), saved: h('span', { class: 'trn-saved' }, 'Saved in this browser'), zoom: h('span', { class: 'mono' }), cursor: h('span', { class: 'mono' }), status: h('span', { class: 'grow' }, KEYHINT),
  };
  ui.tools = h('div', { class: 'trn-tools', role: 'toolbar', 'aria-label': 'Annotation tools' },
    [['select', 'Select / edit (V) — drag shapes, handles and vertices; double-click a polygon edge to add a vertex'], ['box', 'Box (B)'], ['rbox', 'Rotated box (R): drag the long side, then move to set the width and click'], ['circle', 'Circle (C): drag from the centre outwards'], ['poly', 'Polygon (P): click the vertices, then click the first point, double-click or press Enter']].map(([t, title]) => h('button', { type: 'button', 'data-tool': t, class: T.tool === t ? 'active' : '', title, 'aria-label': title, onclick: () => setTool(t), html: ic(TOOL_IC[t]) })),
    h('i', { class: 'trn-sep' }),
    h('button', { type: 'button', title: 'Previous image (A)', 'aria-label': 'Previous image', onclick: () => openItem(T.cur - 1) }, '‹'),
    h('button', { type: 'button', title: 'Next image (D)', 'aria-label': 'Next image', onclick: () => openItem(T.cur + 1) }, '›'),
    h('button', { type: 'button', title: 'Fit image (F)', onclick: () => { fit(); paint(); } }, 'Fit'),
    h('button', { type: 'button', title: 'Undo (Ctrl Z)', onclick: undo }, '↶'),
    h('button', { type: 'button', title: 'Show / hide labels (H)', onclick: () => { T.labels = !T.labels; paint(); } }, 'Aa'),
    h('i', { class: 'trn-sep' }),
    h('label', { class: 'trn-adj', title: 'Brightness (display only)' }, '☀', h('input', { type: 'range', min: 40, max: 220, value: T.adj?.b ?? 100, 'aria-label': 'Brightness', oninput: (e) => { T.adj = { ...(T.adj || { c: 100 }), b: +e.target.value }; paint(); } })),
    h('label', { class: 'trn-adj', title: 'Contrast (display only)' }, '◐', h('input', { type: 'range', min: 40, max: 250, value: T.adj?.c ?? 100, 'aria-label': 'Contrast', oninput: (e) => { T.adj = { ...(T.adj || { b: 100 }), c: +e.target.value }; paint(); } })),
    h('button', { type: 'button', title: 'Reset brightness / contrast', onclick: () => { T.adj = { b: 100, c: 100 }; T.ui.tools.querySelectorAll('.trn-adj input').forEach((i) => { i.value = 100; }); paint(); } }, '↺'));
  const nameInp = h('input', { class: 'trn-name', value: T.ds.name, 'aria-label': 'Dataset name', onchange: (e) => { T.ds.name = e.target.value.trim() || T.ds.name; changed(false); } });
  T.shell = h('div', { class: 'trn-shell', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'AI training studio' },
    h('header', { class: 'trn-head' },
      h('div', { class: 'trn-brand' }, h('b', null, 'AI Training studio'), h('div', { class: 'row' }, nameInp, ui.stats)),
      h('span', { class: 'grow' }), ui.saved,
      btn('+ Add images', addImagesDialog, 'btn small primary'),
      btn('Dataset ▾', (e) => headMenu(e, [
        ['Export annotations (YOLO / COCO / GeoJSON)…', () => exportDialog(false)],
        ['Add annotations to the map (GeoJSON layer)', () => { const g = geojson(); if (!g.features.length) return toast('No georeferenced annotations yet.', 'info'); const l = addVectorLayer(g, `${T.ds.name} annotations`, { source: 'GeoVision training studio' }); Object.assign(l.style, { mode: 'categorized', field: 'class', fillOpacity: 0.15 }); import('./layers.js').then((L) => { L.buildClasses(l); l.style.classes.forEach((c) => { c.color = clsColor(c.value); }); L.applyStyle(l); }); zoomToLayer(l); }],
        ['-'],
        ['Accept all AI suggestions (all images)', () => { T.ds.items.forEach((it) => acceptAll(it)); }],
        ['Remove all AI suggestions', () => { T.ds.items.forEach((it) => { it.anns = it.anns.filter((a) => !a.sug); }); changed(); paint(); }],
        ['Re-shuffle train / validation split', () => { T.ds.seed = Math.floor(Math.random() * 1e6); changed(); }],
        ['-'],
        ['Start a new dataset…', async () => { if (!(await confirmBox('New dataset', 'Discard the current dataset (export it first if you need it)?'))) return; T.ds = blankDS(); T.cls = T.ds.classes[0].name; nameInp.value = T.ds.name; changed(); openItem(0); }, 'menu-item danger'],
      ]), 'btn small'),
      btn('Evaluate model…', () => evaluateDialog(), 'btn small'),
      btn('AI models…', () => { closeStudio(); openModels(); }, 'btn small', { title: 'Close the studio and open the model manager (import, evaluate, deploy)' }),
      btn('⇩ Training kit', () => exportDialog(true), 'btn small primary trn-kit'),
      h('button', { class: 'icon-btn', 'aria-label': 'Close training studio', onclick: closeStudio }, '✕')),
    h('div', { class: 'trn-body' },
      ui.list,
      h('main', { class: 'trn-stage' }, ui.tools, h('div', { class: 'trn-canvas-wrap' }, cv), h('footer', { class: 'trn-foot' }, ui.status, ui.cursor, ui.zoom)),
      ui.side));
  document.body.append(T.shell);
  bindCanvas(cv);
  document.addEventListener('keydown', onKey); document.addEventListener('keyup', onKeyUp); window.addEventListener('resize', onResize);
  drawHead(); drawList(); drawSide();
  setTool(T.tool);
  await openItem(T.cur);
  if (opts.evaluate) evaluateDialog(opts.evaluate);
}
export const trainingState = () => T;
export { minRect, evaluate, buildZip };
