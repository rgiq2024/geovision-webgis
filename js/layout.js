// Map Layout Designer: a WYSIWYG page where every element (map frame, title,
// legend, north arrow, scale bar, overview map, logo, images, text blocks)
// can be dragged, resized, styled, added or removed. The page is described as
// element boxes in millimetres and rendered through one painter, so the
// on-screen preview and the PNG / JPEG / PDF / SVG export are identical.
import { map, state, metersPerPixel, basemapById } from './map.js';
import { APP } from './config.js';
import { h, toast, runTask, download, readFileAs, pickFile, slug, fmt, uid, setStatus, setKids } from './util.js';
import { field, select, btn, row, text, num, confirmBox } from './ui.js';
import { legendItems, getLayer, fieldsOf } from './layers.js';
import { symbolDataURL, symbolPicker, ensureMil, isMilitary, installImageProvider } from './symbols.js';
import { CATEGORY_COLORS } from './config.js';
import { openModal } from './ui.js';
import { utmZone } from './mapmenu.js';
import { ensureQR, qrReady, qrDataURL, mapViewURL, publicBase } from './qr.js';
import { rampLUT } from './raster.js';
import { addHistory } from './project.js';

const PAPER = { A4: [210, 297], A3: [297, 420], A2: [420, 594], A1: [594, 841], A0: [841, 1189], Letter: [215.9, 279.4], Legal: [215.9, 355.6], Custom: null };
const PT = 0.3528; // mm per typographic point
const FONT = '"Source Sans 3", "Helvetica Neue", Arial, sans-serif';
const CRS_TEXT = 'WGS 84 / Pseudo-Mercator (EPSG:3857)';

// ------------------------------------------------------------------ state
const L = {
  paper: 'A4', orient: 'landscape', custom: [400, 300], dpi: 150, format: 'pdf', snap: true, bg: '#ffffff',
  elements: null, selected: null,
  map: { img: null, info: null, grat: null, key: '', busy: false },
  ov: { img: null, rect: null, key: '' },
};
export const layoutState = () => ({ paper: L.paper, orient: L.orient, custom: L.custom, dpi: L.dpi, format: L.format, bg: L.bg, elements: L.elements });
export function restoreLayout(s) {
  if (!s?.elements) return;
  Object.assign(L, { paper: s.paper, orient: s.orient, custom: s.custom || L.custom, dpi: s.dpi || 150, format: s.format || 'pdf', bg: s.bg || '#ffffff', elements: s.elements });
  L.map.key = ''; L.ov.key = '';
}

function pageSize() {
  let [w, hh] = L.paper === 'Custom' ? L.custom : PAPER[L.paper];
  if (L.paper !== 'Custom' && L.orient === 'landscape') [w, hh] = [hh, w];
  return [w, hh];
}

// ------------------------------------------------------------------ element catalogue
const TYPES = {
  map: { label: 'Map frame', single: true },
  title: { label: 'Title' },
  subtitle: { label: 'Subtitle' },
  text: { label: 'Text box' },
  legend: { label: 'Legend' },
  north: { label: 'North arrow' },
  scale: { label: 'Scale bar' },
  overview: { label: 'Overview map' },
  info: { label: 'Map info' },
  credits: { label: 'Data credits' },
  disclaimer: { label: 'Disclaimer' },
  logo: { label: 'Logo / image' },
  line: { label: 'Neatline / box' },
  chart: { label: 'Chart / graph' },
  symbol: { label: 'Symbol / marker' },
  anim: { label: 'Animated symbol' },
  arrow: { label: 'Arrow / shape' },
  qr: { label: 'QR code' },
};
const ADD_GROUPS = [['Map', ['map', 'overview', 'legend', 'north', 'scale']], ['Text', ['title', 'subtitle', 'text', 'info', 'credits', 'disclaimer']], ['Graphics', ['chart', 'symbol', 'anim', 'arrow', 'qr', 'logo', 'line']]];
const GRAT_DEF = { type: 'geo', interval: 0, fmt: 'dms', style: 'lines', sides: 'all', orient: 'horizontal', inside: false, size: 6.5, color: '#333333', line: '#1e1e1e', lineOpacity: 0.45, width: 0.18, dash: false };
const baseText = { size: 10, bold: false, italic: false, color: '#1b2830', align: 'left', bg: '', border: false, pad: 1.5 };
function newElement(type, box, props = {}) {
  const defaults = {
    map: { graticule: true, border: true, scaleMode: 'fit', scale: 50000, grat: { ...GRAT_DEF } },
    chart: { layerId: '', cat: '', val: '', agg: 'sum', kind: 'bar', title: 'Chart', top: 8, size: 7, showValues: true, palette: 'layer', bg: '#ffffff', border: false },
    symbol: { sym: 'pin', fill: '#e8590c', stroke: '#1b2830', rot: 0, label: '', size: 8 },
    anim: { kind: 'pulse', color: '#e8590c', sym: '', label: '', size: 8 },
    arrow: { kind: 'arrow', color: '#e8590c', stroke: '#1b2830', rot: 0, width: 0.4, fill: true },
    qr: { url: '', caption: 'Scan to open the map', dark: '#13222b', light: '#ffffff', logo: true, size: 7 },
    title: { ...baseText, text: '{project}', size: 22, bold: true },
    subtitle: { ...baseText, text: 'Prepared by {author} · {date}', size: 11, color: '#51626c' },
    text: { ...baseText, text: 'Double-click to edit this text.', size: 10 },
    legend: { title: 'Legend', size: 8.5, cols: 1, bg: '#ffffff', border: true, exclude: [] },
    north: { style: 'arrow', color: '#1b2830', bg: true },
    scale: { units: 'metric', segments: 4, showText: true, bg: true },
    overview: { offset: -5, color: '#e8590c', border: true },
    info: { ...baseText, text: 'Map by: {author}\nDate: {date}\nProjection: {crs}\nScale 1:{scale} (at centre)', size: 7.5, color: '#333333' },
    credits: { ...baseText, text: 'Data: {credits}', size: 6.5, color: '#51626c' },
    disclaimer: { ...baseText, text: 'For information only. Not a survey-grade product.', size: 6.5, color: '#51626c', align: 'right' },
    logo: { src: null, fit: 'contain' },
    line: { stroke: '#1b2830', width: 0.5, fill: '' },
  }[type];
  return { id: uid('el'), type, ...box, props: { ...defaults, ...props } };
}
function defaultElements() {
  const [pw, ph] = pageSize();
  const m = 10, land = pw >= ph;
  const legendW = land ? Math.min(70, pw * 0.24) : 0;
  const top = 29, bottom = land ? 16 : Math.min(62, ph * 0.22);
  const mapBox = { x: m, y: top, w: pw - 2 * m - (legendW ? legendW + 4 : 0), h: ph - top - bottom - m };
  const els = [
    newElement('line', { x: m / 2, y: m / 2, w: pw - m, h: ph - m }, { width: 0.6 }),
    newElement('title', { x: m, y: m + 1, w: pw * 0.62, h: 10 }),
    newElement('subtitle', { x: m, y: m + 11, w: pw * 0.62, h: 6 }),
    newElement('map', mapBox),
    newElement('north', { x: mapBox.x + mapBox.w - 18, y: mapBox.y + 4, w: 14, h: 18 }),
    newElement('scale', { x: mapBox.x + 4, y: mapBox.y + mapBox.h - 14, w: 70, h: 11 }),
  ];
  if (land) {
    const lx = mapBox.x + mapBox.w + 4;
    els.push(newElement('overview', { x: lx, y: top, w: legendW, h: legendW * 0.72 }));
    els.push(newElement('legend', { x: lx, y: top + legendW * 0.72 + 4, w: legendW, h: mapBox.h - legendW * 0.72 - 4 - 26 }));
    els.push(newElement('info', { x: lx, y: mapBox.y + mapBox.h - 22, w: legendW, h: 22 }));
    els.push(newElement('credits', { x: m, y: ph - m - 5, w: pw * 0.62, h: 4.5 }));
    els.push(newElement('disclaimer', { x: pw - m - pw * 0.3, y: ph - m - 5, w: pw * 0.3, h: 4.5 }));
  } else {
    const y0 = mapBox.y + mapBox.h + 4, colW = (pw - 2 * m - 8) / 3;
    els.push(newElement('legend', { x: m, y: y0, w: colW * 1.4, h: bottom - 12 }));
    els.push(newElement('overview', { x: m + colW * 1.4 + 4, y: y0, w: colW * 0.8, h: bottom - 12 }));
    els.push(newElement('info', { x: m + colW * 2.2 + 8, y: y0, w: colW * 0.8, h: bottom - 12 }));
    els.push(newElement('credits', { x: m, y: ph - m - 5, w: pw * 0.55, h: 4.5 }));
    els.push(newElement('disclaimer', { x: pw - m - pw * 0.35, y: ph - m - 5, w: pw * 0.35, h: 4.5 }));
  }
  return els;
}
const mapEl = () => L.elements.find((e) => e.type === 'map');

// ------------------------------------------------------------------ tokens
function attributions() {
  const t = [...document.querySelectorAll('#map .maplibregl-ctrl-attrib-inner')].map((e) => e.textContent).join(' ');
  return t.replace(/\s+/g, ' ').trim() || 'see layer metadata';
}
function tokens(s) {
  const denom = L.map.info ? Math.round(L.map.info.denom / 100) * 100 : null;
  const vals = {
    date: new Date().toISOString().slice(0, 10), author: state.project.author || `${APP.creator}, ${APP.creatorTitle}`,
    creator: `${APP.creator}, ${APP.creatorTitle}`, project: state.project.name === 'Untitled project' ? 'Map' : state.project.name,
    crs: CRS_TEXT, scale: denom ? fmt(denom, 0) : '—', credits: attributions(), app: APP.name,
  };
  return String(s ?? '').replace(/\{(\w+)\}/g, (m0, k) => (k in vals ? vals[k] : m0));
}

// ------------------------------------------------------------------ offscreen rendering
function mapView(el) {
  const p = el.props;
  if (p.scaleMode === 'fixed' && p.scale > 0) {
    const c = map.getCenter();
    const mpp = (p.scale * 0.0254) / 96;
    const zoom = Math.log2((40075016.686 * Math.cos((c.lat * Math.PI) / 180)) / (512 * mpp));
    return { center: [c.lng, c.lat], zoom, bearing: map.getBearing(), pitch: map.getPitch() };
  }
  const b = map.getBounds();
  return { bounds: [[b.getWest(), b.getSouth()], [b.getEast(), b.getNorth()]], fitBoundsOptions: { padding: 0 }, bearing: map.getBearing(), pitch: map.getPitch() };
}
function offscreenMap(cssW, cssH, ratio, style, view, after) {
  return new Promise((resolve, reject) => {
    const div = h('div', { style: { position: 'fixed', left: '-20000px', top: '0', width: `${cssW}px`, height: `${cssH}px` } });
    document.body.append(div);
    let m;
    let done = false, poll = 0;
    // Slow or blocked tile servers must not block the export: after 25 s render whatever has loaded.
    const timer = setTimeout(() => { if (m) { console.warn('Layout map: some tiles did not load in time; exporting what is available.'); finish(); } else finish(new Error('Map rendering timed out.')); }, 25000);
    function finish(err) {
      if (done) return;
      done = true;
      clearTimeout(timer); clearInterval(poll);
      if (err) { try { m?.remove(); } catch { /* */ } div.remove(); return reject(err); }
      try {
        const data = m.getCanvas().toDataURL('image/png');
        const extra = after(m);
        m.remove(); div.remove();
        resolve({ data, ...extra });
      } catch (e) { try { m?.remove(); } catch { /* */ } div.remove(); reject(new Error(`Map export failed: ${e.message}. A tile provider may block cross-origin export — switch basemap.`)); }
    }
    try {
      m = new maplibregl.Map({ container: div, style, ...view, interactive: false, attributionControl: false, preserveDrawingBuffer: true, pixelRatio: ratio, fadeDuration: 0 });
      installImageProvider(m);
      m.on('error', (ev) => console.warn('Layout map:', ev?.error?.message || ev)); // e.g. a blocked tile / glyph request — export continues
      if (map.getTerrain?.() && style.sources?.['terrain-dem']) m.once('load', () => m.setTerrain(map.getTerrain()));
      m.once('idle', () => setTimeout(() => finish(), 150));
      poll = setInterval(() => { try { if (m.loaded() && m.areTilesLoaded()) { m.triggerRepaint(); setTimeout(() => finish(), 300); clearInterval(poll); } } catch { /* */ } }, 700);
    } catch (e) { finish(e); }
  });
}
function niceStep(span, target = 5) {
  const raw = span / target, p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((k) => k * p).find((s) => s >= raw) || 10 * p;
}
function graticule(m, w, hh, o = GRAT_DEF) {
  if (m.getPitch() > 1) return null;
  const b = m.getBounds();
  const W = b.getWest(), E = b.getEast(), S = b.getSouth(), N = b.getNorth();
  const P = (lng, lat) => { const p = m.project([lng, lat]); return [p.x / w, p.y / hh]; };
  const lons = [], lats = [];
  if (o.type === 'utm') {
    const z = utmZone((W + E) / 2, (S + N) / 2), def = `+proj=utm +zone=${z}${(S + N) / 2 < 0 ? ' +south' : ''} +datum=WGS84 +units=m +no_defs`;
    const c = [[W, S], [E, S], [E, N], [W, N]].map((q) => proj4('EPSG:4326', def, q));
    const x0 = Math.min(...c.map((q) => q[0])), x1 = Math.max(...c.map((q) => q[0])), y0 = Math.min(...c.map((q) => q[1])), y1 = Math.max(...c.map((q) => q[1]));
    const st = o.interval > 0 ? o.interval : niceStep(Math.max(x1 - x0, y1 - y0), 5);
    const inv = (x, y) => proj4(def, 'EPSG:4326', [x, y]);
    for (let x = Math.ceil(x0 / st) * st; x <= x1 && lons.length < 200; x += st) lons.push({ v: x, label: `${fmt(x, 0)}mE`, pts: Array.from({ length: 21 }, (_, k) => P(...inv(x, y0 + ((y1 - y0) * k) / 20))) });
    for (let y = Math.ceil(y0 / st) * st; y <= y1 && lats.length < 200; y += st) lats.push({ v: y, label: `${fmt(y, 0)}mN`, pts: Array.from({ length: 21 }, (_, k) => P(...inv(x0 + ((x1 - x0) * k) / 20, y))) });
    const cross = [];
    for (const lo of lons) for (const la of lats) cross.push(P(...inv(lo.v, la.v)));
    return { lons, lats, cross, zone: z };
  }
  const st = o.interval > 0 ? o.interval : niceStep(Math.max(E - W, N - S), 5);
  const dec = st < 1 ? Math.min(4, Math.ceil(-Math.log10(st)) + 1) : 0;
  const lab = (v, lat) => {
    const hs = lat ? (v > 0 ? 'N' : v < 0 ? 'S' : '') : v > 0 ? 'E' : v < 0 ? 'W' : '';
    const A = Math.abs(v);
    if (o.fmt === 'dd') return `${A.toFixed(dec)}°${hs}`;
    const d = Math.floor(A + 1e-9), mm = (A - d) * 60;
    if (o.fmt === 'ddm') return `${d}°${mm.toFixed(st * 60 < 1 ? 2 : 0).padStart(2, '0')}′${hs}`;
    const mi = Math.floor(mm + 1e-9), sec = (mm - mi) * 60;
    return `${d}°${String(mi).padStart(2, '0')}′${sec > 0.05 ? `${sec.toFixed(st * 3600 < 1 ? 1 : 0).padStart(2, '0')}″` : ''}${hs}`;
  };
  for (let x = Math.ceil(W / st) * st; x <= E && lons.length < 200; x += st) lons.push({ v: x, label: lab(x, false), pts: Array.from({ length: 21 }, (_, k) => P(x, S + ((N - S) * k) / 20)) });
  for (let y = Math.ceil(S / st) * st; y <= N && lats.length < 200; y += st) lats.push({ v: y, label: lab(y, true), pts: Array.from({ length: 21 }, (_, k) => P(W + ((E - W) * k) / 20, y)) });
  const cross = [];
  for (const lo of lons) for (const la of lats) cross.push(P(lo.v, la.v));
  return { lons, lats, cross };
}
async function renderMapFor(el, ratio) {
  const cssW = Math.max(40, Math.round((el.w / 25.4) * 96)), cssH = Math.max(40, Math.round((el.h / 25.4) * 96));
  const style = map.getStyle();
  style.layers = style.layers.filter((l) => !/^ov-(footprints|sketch)/.test(l.id));
  return offscreenMap(cssW, cssH, ratio, style, mapView(el), (m) => {
    const b = m.getBounds();
    const corners = [[0, 0], [cssW, 0], [cssW, cssH], [0, cssH]].map(([x, y]) => m.unproject([x, y]).toArray());
    return {
      info: { mpp: metersPerPixel(m), denom: metersPerPixel(m) / (0.0254 / 96), bearing: m.getBearing(), pitch: m.getPitch(), center: m.getCenter().toArray(), zoom: m.getZoom(), corners, bounds: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] },
      grat: graticule(m, cssW, cssH, { ...GRAT_DEF, ...(el.props.grat || {}) }),
    };
  });
}
function overviewStyle() {
  const cur = basemapById(state.basemap);
  const bm = cur?.tiles ? cur : basemapById('carto-light');
  return { version: 8, sources: { bm: { type: 'raster', tiles: bm.tiles, tileSize: 256, maxzoom: bm.maxzoom || 19 } }, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#dde5e8' } }, { id: 'bm', type: 'raster', source: 'bm' }] };
}
async function renderOverviewFor(el, ratio) {
  const info = L.map.info;
  if (!info) return null;
  const cssW = Math.max(30, Math.round((el.w / 25.4) * 96)), cssH = Math.max(30, Math.round((el.h / 25.4) * 96));
  return offscreenMap(cssW, cssH, ratio, overviewStyle(), { center: info.center, zoom: Math.max(0, info.zoom + (+el.props.offset || -5)) }, (m) => ({
    rect: info.corners.map((c) => { const p = m.project(c); return [p.x / cssW, p.y / cssH]; }),
  }));
}

// ------------------------------------------------------------------ element → drawing ops (page px)
const measureCtx = document.createElement('canvas').getContext('2d');
function wrap(textIn, font, maxW) {
  measureCtx.font = font;
  const out = [];
  for (const para of String(textIn).split('\n')) {
    const words = para.split(/\s+/);
    let line = '';
    for (const w of words) {
      const t = line ? `${line} ${w}` : w;
      if (measureCtx.measureText(t).width > maxW && line) { out.push(line); line = w; } else line = t;
    }
    out.push(line);
  }
  return out;
}
function textOps(el, k, str, p) {
  const ops = [];
  const pad = (p.pad ?? 1.5) * k;
  const X = el.x * k, Y = el.y * k, W = el.w * k, H = el.h * k;
  if (p.bg) ops.push({ t: 'rect', x: X, y: Y, w: W, h: H, fill: p.bg });
  if (p.border) ops.push({ t: 'rect', x: X, y: Y, w: W, h: H, stroke: '#1b2830', width: Math.max(1, 0.25 * k) });
  const size = p.size * PT * k;
  const font = `${p.italic ? 'italic ' : ''}${p.bold ? 700 : 400} ${size}px ${FONT}`;
  const lines = wrap(str, font, W - 2 * pad);
  const lh = size * 1.22;
  const x = p.align === 'center' ? X + W / 2 : p.align === 'right' ? X + W - pad : X + pad;
  lines.forEach((ln, i) => {
    const y = Y + pad + size * 0.92 + i * lh;
    if (y - size > Y + H) return;
    ops.push({ t: 'text', x, y, s: ln, size, weight: p.bold ? 700 : 400, italic: p.italic, color: p.color, anchor: p.align === 'center' ? 'middle' : p.align === 'right' ? 'end' : 'start', clip: { x: X, y: Y, w: W, h: H } });
  });
  return ops;
}
function elementOps(el, k) {
  const p = el.props;
  const X = el.x * k, Y = el.y * k, W = el.w * k, H = el.h * k;
  const box = { x: X, y: Y, w: W, h: H };
  const ops = [];
  switch (el.type) {
    case 'map': {
      if (L.map.img) ops.push({ t: 'image', ...box, href: L.map.img });
      else ops.push({ t: 'rect', ...box, fill: '#e3e9eb' }, { t: 'text', x: X + W / 2, y: Y + H / 2, s: 'Map is rendering…', size: 4 * k, anchor: 'middle', color: '#51626c' });
      if (p.graticule && L.map.grat?.lons) {
        const g = { ...GRAT_DEF, ...(p.grat || {}) };
        const G = L.map.grat, lineCol = hexA(g.line, g.lineOpacity), lw = Math.max(1, g.width * k), fs = g.size * PT * k;
        const sides = g.sides === 'all' ? ['top', 'bottom', 'left', 'right'] : g.sides === 'bl' ? ['bottom', 'left'] : g.sides === 'tr' ? ['top', 'right'] : g.sides === 'none' ? [] : g.sides.split(',');
        const toPx = (pts) => pts.map(([u, v]) => [X + u * W, Y + v * H]);
        if (g.style === 'lines') for (const ln of [...G.lons, ...G.lats]) ops.push({ t: 'poly', pts: toPx(ln.pts), stroke: lineCol, width: lw, clip: box, dash: g.dash });
        if (g.style === 'crosses') for (const [u, v] of G.cross) { const cx = X + u * W, cy = Y + v * H, d = 1.8 * k; if (cx < X || cx > X + W || cy < Y || cy > Y + H) continue; ops.push({ t: 'poly', pts: [[cx - d, cy], [cx + d, cy]], stroke: lineCol, width: lw }, { t: 'poly', pts: [[cx, cy - d], [cx, cy + d]], stroke: lineCol, width: lw }); }
        if (g.style === 'ticks' || g.style === 'lines' || g.style === 'crosses') {
          const tl = (g.style === 'ticks' ? 2.2 : 1.1) * k;
          for (const ln of G.lons) { const q = toPx(ln.pts); const bx = q[0][0], tx = q.at(-1)[0]; if (bx > X && bx < X + W) ops.push({ t: 'poly', pts: [[bx, Y + H], [bx, Y + H - tl]], stroke: g.line, width: lw }); if (tx > X && tx < X + W) ops.push({ t: 'poly', pts: [[tx, Y], [tx, Y + tl]], stroke: g.line, width: lw }); }
          for (const ln of G.lats) { const q = toPx(ln.pts); const ly = q[0][1], ry = q.at(-1)[1]; if (ly > Y && ly < Y + H) ops.push({ t: 'poly', pts: [[X, ly], [X + tl, ly]], stroke: g.line, width: lw }); if (ry > Y && ry < Y + H) ops.push({ t: 'poly', pts: [[X + W, ry], [X + W - tl, ry]], stroke: g.line, width: lw }); }
        }
        const gap = 0.9 * k, inside = g.inside;
        const vert = (side) => g.orient === 'vertical' || (g.orient === 'parallel' && (side === 'left' || side === 'right'));
        const putLabel = (s0, x, y, side) => {
          const v = vert(side);
          let anchor = 'middle', rot = 0, tx = x, ty = y;
          if (side === 'bottom') { if (v) { rot = -90; anchor = inside ? 'start' : 'end'; ty = inside ? Y + H - gap : Y + H + gap; tx = x + fs * 0.35; } else ty = inside ? Y + H - gap : Y + H + gap + fs * 0.8; }
          if (side === 'top') { if (v) { rot = -90; anchor = inside ? 'end' : 'start'; ty = inside ? Y + gap : Y - gap; tx = x + fs * 0.35; } else ty = inside ? Y + gap + fs * 0.8 : Y - gap; }
          if (side === 'left') { if (v) { rot = -90; anchor = 'middle'; tx = inside ? X + gap + fs * 0.8 : X - gap; ty = y; } else { anchor = inside ? 'start' : 'end'; tx = inside ? X + gap : X - gap; ty = y + fs * 0.35; } }
          if (side === 'right') { if (v) { rot = 90; anchor = 'middle'; tx = inside ? X + W - gap - fs * 0.8 : X + W + gap; ty = y; } else { anchor = inside ? 'end' : 'start'; tx = inside ? X + W - gap : X + W + gap; ty = y + fs * 0.35; } }
          ops.push({ t: 'text', x: tx, y: ty, s: s0, size: fs, anchor, color: g.color, rot, halo: inside ? '#ffffff' : null });
        };
        for (const ln of G.lons) { const q = toPx(ln.pts); if (sides.includes('bottom') && q[0][0] > X + 2 * k && q[0][0] < X + W - 2 * k) putLabel(ln.label, q[0][0], 0, 'bottom'); if (sides.includes('top') && q.at(-1)[0] > X + 2 * k && q.at(-1)[0] < X + W - 2 * k) putLabel(ln.label, q.at(-1)[0], 0, 'top'); }
        for (const ln of G.lats) { const q = toPx(ln.pts); if (sides.includes('left') && q[0][1] > Y + 2 * k && q[0][1] < Y + H - 2 * k) putLabel(ln.label, 0, q[0][1], 'left'); if (sides.includes('right') && q.at(-1)[1] > Y + 2 * k && q.at(-1)[1] < Y + H - 2 * k) putLabel(ln.label, 0, q.at(-1)[1], 'right'); }
      }
      if (p.border) ops.push({ t: 'rect', ...box, stroke: '#1b2830', width: Math.max(1, 0.35 * k) });
      break;
    }
    case 'title': case 'subtitle': case 'text': case 'info': case 'credits': case 'disclaimer':
      ops.push(...textOps(el, k, tokens(p.text), p));
      break;
    case 'line':
      ops.push({ t: 'rect', ...box, fill: p.fill || null, stroke: p.stroke, width: Math.max(1, p.width * k) });
      break;
    case 'logo':
      if (p.src) ops.push({ t: 'image', ...box, href: p.src, contain: p.fit === 'contain' });
      else ops.push({ t: 'rect', ...box, stroke: '#9fb0b8', width: 1, dash: true }, { t: 'text', x: X + W / 2, y: Y + H / 2 + 1 * k, s: 'Logo / image', size: 3 * k, anchor: 'middle', color: '#9fb0b8' });
      break;
    case 'north': {
      const cx = X + W / 2, s = Math.min(W, H * 0.8) * 0.42, cy = Y + H * 0.56;
      const rot = (-(L.map.info?.bearing || 0) * Math.PI) / 180;
      const P = (x, y) => [cx + x * Math.cos(rot) - y * Math.sin(rot), cy + x * Math.sin(rot) + y * Math.cos(rot)];
      if (p.bg) ops.push({ t: 'circle', x: cx, y: cy, r: s * 1.28, fill: 'rgba(255,255,255,0.88)', stroke: p.color, width: Math.max(1, 0.2 * k) });
      if (p.style === 'compass') {
        for (const a of [0, 90, 180, 270]) {
          const r = (a * Math.PI) / 180, q = (x, y) => P(x * Math.cos(r) - y * Math.sin(r), x * Math.sin(r) + y * Math.cos(r));
          ops.push({ t: 'poly', pts: [q(0, -s), q(s * 0.22, 0), q(0, 0)], fill: p.color, close: true });
          ops.push({ t: 'poly', pts: [q(0, -s), q(-s * 0.22, 0), q(0, 0)], fill: '#ffffff', stroke: p.color, width: Math.max(1, 0.15 * k), close: true });
        }
      } else {
        ops.push({ t: 'poly', pts: [P(0, -s), P(s * 0.45, s * 0.6), P(0, s * 0.25)], fill: p.color, close: true });
        ops.push({ t: 'poly', pts: [P(0, -s), P(-s * 0.45, s * 0.6), P(0, s * 0.25)], fill: '#ffffff', stroke: p.color, width: Math.max(1, 0.2 * k), close: true });
      }
      const [nx, ny] = P(0, -s * 1.02);
      ops.push({ t: 'text', x: nx, y: ny - 0.8 * k, s: 'N', size: Math.max(2.5, Math.min(el.w, el.h) * 0.2) * k, weight: 700, anchor: 'middle', color: p.color });
      break;
    }
    case 'scale': {
      const info = L.map.info;
      if (p.bg) ops.push({ t: 'rect', ...box, fill: 'rgba(255,255,255,0.88)' });
      if (!info || info.pitch > 1) { ops.push({ t: 'text', x: X + 2 * k, y: Y + H / 2, s: info ? 'Scale bar unavailable for tilted views' : 'Scale bar', size: 2.4 * k, color: '#51626c' }); break; }
      const imperial = p.units === 'imperial';
      const unitM = imperial ? 1609.344 : 1000;
      const mPerMM = info.denom / 1000;
      const avail = Math.max(10, el.w - 10);
      let meters = niceStep(avail * mPerMM, 1);
      while (meters / mPerMM > avail) meters /= 2;
      const lenMM = meters / mPerMM, segs = Math.max(1, +p.segments || 4);
      const x0 = X + 3 * k, y0 = Y + H * 0.42;
      for (let i = 0; i < segs; i++) ops.push({ t: 'rect', x: x0 + ((lenMM * k) / segs) * i, y: y0, w: (lenMM * k) / segs, h: 1.5 * k, fill: i % 2 ? '#ffffff' : '#1b2830', stroke: '#1b2830', width: Math.max(1, 0.15 * k) });
      const lbl = (v) => (imperial ? (v >= unitM / 2 ? `${fmt(v / unitM, 2)} mi` : `${fmt(v * 3.28084, 0)} ft`) : v >= 1000 ? `${fmt(v / 1000, 2)} km` : `${fmt(v, 0)} m`);
      ops.push({ t: 'text', x: x0, y: y0 - 0.9 * k, s: '0', size: 2.3 * k, anchor: 'middle' });
      ops.push({ t: 'text', x: x0 + lenMM * k, y: y0 - 0.9 * k, s: lbl(meters), size: 2.3 * k, anchor: 'middle' });
      if (p.showText) ops.push({ t: 'text', x: x0, y: y0 + 4.6 * k, s: `Scale 1:${fmt(Math.round(info.denom / 100) * 100, 0)} (at centre)`, size: 2.1 * k, color: '#333' });
      break;
    }
    case 'overview': {
      if (L.ov.img) ops.push({ t: 'image', ...box, href: L.ov.img });
      else ops.push({ t: 'rect', ...box, fill: '#e3e9eb' }, { t: 'text', x: X + W / 2, y: Y + H / 2, s: 'Overview', size: 3 * k, anchor: 'middle', color: '#51626c' });
      if (L.ov.rect) {
        const pts = L.ov.rect.map(([u, v]) => [X + u * W, Y + v * H]);
        const tiny = Math.hypot(pts[2][0] - pts[0][0], pts[2][1] - pts[0][1]) < 3 * k;
        if (tiny) { const c = pts.reduce((a, q) => [a[0] + q[0] / 4, a[1] + q[1] / 4], [0, 0]); ops.push({ t: 'circle', x: c[0], y: c[1], r: 1.4 * k, fill: p.color, clip: box }); }
        else ops.push({ t: 'poly', pts, close: true, fill: `${p.color}33`, stroke: p.color, width: Math.max(1, 0.4 * k), clip: box });
      }
      if (p.border) ops.push({ t: 'rect', ...box, stroke: '#1b2830', width: Math.max(1, 0.25 * k) });
      break;
    }
    case 'legend': {
      if (p.bg) ops.push({ t: 'rect', ...box, fill: p.bg });
      if (p.border) ops.push({ t: 'rect', ...box, stroke: '#1b2830', width: Math.max(1, 0.2 * k) });
      const fs = p.size * PT * k, pad = 2 * k, cols = Math.max(1, +p.cols || 1), colW = (W - pad * 2) / cols;
      let col = 0, y = Y + pad + fs * 1.3;
      if (p.title) { ops.push({ t: 'text', x: X + pad, y, s: p.title, size: fs * 1.3, weight: 700, clip: box }); y += fs * 0.9; }
      const top = y;
      const next = (dy) => { y += dy; if (y > Y + H - pad && col < cols - 1) { col++; y = top + dy; } };
      for (const lyr of state.layers.filter((x) => x.visible && !p.exclude?.includes(x.id))) {
        const cx = X + pad + col * colW;
        next(fs * 1.6);
        ops.push({ t: 'text', x: X + pad + col * colW, y, s: wrap(lyr.name, `600 ${fs}px ${FONT}`, colW - 2 * k)[0], size: fs, weight: 600, clip: box });
        for (const it of legendItems(lyr).slice(0, 12)) {
          next(fs * 1.45);
          const lx = X + pad + col * colW;
          if (it.ramp) {
            const lut = rampLUT(it.ramp, 16), bw = Math.min(colW - 2 * k, 30 * k) / 16;
            for (let i = 0; i < 16; i++) { const j = it.invert ? 15 - i : i; ops.push({ t: 'rect', x: lx + i * bw, y: y - fs * 0.85, w: bw + 0.5, h: fs * 0.85, fill: `rgb(${lut[j * 3]},${lut[j * 3 + 1]},${lut[j * 3 + 2]})`, clip: box }); }
            next(fs * 1.2);
            ops.push({ t: 'text', x: lx, y, s: fmt(it.min, 2), size: fs * 0.85, clip: box });
            ops.push({ t: 'text', x: lx + bw * 16, y, s: `${fmt(it.max, 2)} ${it.unit || ''}`, size: fs * 0.85, anchor: 'end', clip: box });
          } else {
            const sw = fs * 1.6, sh = fs * 0.85;
            const symU = it.sym ? symbolDataURL(it.sym.id, { fill: it.sym.id.startsWith('mil:') && it.sym.mil ? 'auto' : it.fillNone ? 'none' : it.color, stroke: it.strokeNone ? 'none' : it.stroke, S: 96, custom: it.sym.custom }) : null;
            if (symU) ops.push({ t: 'image', x: lx + sw / 2 - sh * 0.75, y: y - sh * 1.25, w: sh * 1.5, h: sh * 1.5, href: symU, contain: true });
            else if (it.pattern) ops.push({ t: 'rect', x: lx, y: y - sh, w: sw, h: sh, fill: it.color, stroke: it.stroke || '#555', width: Math.max(1, 0.12 * k), clip: box }, { t: 'poly', pts: [[lx, y], [lx + sw, y - sh]], stroke: '#ffffff', width: Math.max(1, 0.3 * k), clip: box });
            else if (it.geom === 'line') ops.push({ t: 'poly', pts: [[lx, y - sh / 2], [lx + sw, y - sh / 2]], stroke: it.color, width: Math.max(1.5, 0.6 * k), clip: box, dash: it.dash && it.dash !== 'solid' });
            else if (it.geom === 'point') ops.push({ t: 'circle', x: lx + sw / 2, y: y - sh / 2, r: sh / 2, fill: it.color, stroke: it.stroke || '#333', width: Math.max(1, 0.12 * k), clip: box });
            else if (it.color) ops.push({ t: 'rect', x: lx, y: y - sh, w: sw, h: sh, fill: it.color, stroke: it.stroke || '#555', width: Math.max(1, 0.12 * k), clip: box });
            ops.push({ t: 'text', x: lx + sw + 1.5 * k, y, s: wrap(it.label, `400 ${fs}px ${FONT}`, colW - sw - 3 * k)[0], size: fs, clip: box });
          }
        }
        void cx;
      }
      break;
    }
    case 'chart': ops.push(...chartOps(el, k)); break;
    case 'symbol': {
      const u = symbolDataURL(p.sym, { fill: isMilitary(p.sym) && p.fill === 'auto' ? 'auto' : p.fill, stroke: p.stroke, S: 256 });
      const lblH = p.label ? p.size * PT * k * 1.5 : 0;
      if (u) ops.push({ t: 'image', x: X, y: Y, w: W, h: H - lblH, href: u, contain: true, rot: +p.rot || 0 });
      else { ops.push({ t: 'circle', x: X + W / 2, y: Y + (H - lblH) / 2, r: Math.min(W, H - lblH) / 3, fill: p.fill === 'auto' ? '#80b0ff' : p.fill }); ensureMil().then(() => designer.redraw?.()).catch(() => {}); }
      if (p.label) ops.push({ t: 'text', x: X + W / 2, y: Y + H - lblH * 0.25, s: tokens(p.label), size: p.size * PT * k, anchor: 'middle', color: '#1b2830', weight: 600 });
      break;
    }
    case 'anim': {
      const lblH = p.label ? p.size * PT * k * 1.5 : 0;
      const cx = X + W / 2, cy = Y + (H - lblH) / 2, r = Math.min(W, H - lblH) / 2;
      ops.push({ t: 'anim', kind: p.kind, x: cx, y: cy, r, color: p.color, core: p.sym ? symbolDataURL(p.sym, { fill: p.color, stroke: '#1b2830', S: 128 }) : null });
      if (p.label) ops.push({ t: 'text', x: cx, y: Y + H - lblH * 0.25, s: tokens(p.label), size: p.size * PT * k, anchor: 'middle', color: '#1b2830', weight: 600 });
      break;
    }
    case 'arrow': ops.push(...shapeOps(el, k)); break;
    case 'qr': {
      const url = p.url || mapViewURL(publicBase());
      const capH = p.caption ? p.size * PT * k * 1.6 : 0;
      const s = Math.min(W, H - capH);
      if (!qrReady()) { ops.push({ t: 'rect', x: X, y: Y, w: s, h: s, fill: '#eef2f4', stroke: '#9fb0b8', width: 1, dash: true }); ensureQR().then(() => designer.redraw?.()).catch(() => {}); }
      else { const key = `${url}|${p.dark}|${p.light}|${p.logo}`; if (qrCache.k !== key) { qrCache.k = key; qrCache.u = qrDataURL(url, { size: 900, dark: p.dark, light: p.light, logo: p.logo }); } ops.push({ t: 'image', x: X + (W - s) / 2, y: Y, w: s, h: s, href: qrCache.u }); }
      if (p.caption) ops.push({ t: 'text', x: X + W / 2, y: Y + s + capH * 0.75, s: tokens(p.caption), size: p.size * PT * k, anchor: 'middle', color: p.dark || '#13222b', weight: 600 });
      break;
    }
    default: break;
  }
  return ops;
}
const qrCache = { k: '', u: '' };
const hexA = (hex, a = 1) => { const n = parseInt(String(hex || '#000').slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; };
function chartData(p) {
  const l = getLayer(p.layerId) || state.layers.find((x) => x.kind === 'vector');
  if (!l || l.kind !== 'vector') return { rows: [], layer: null };
  const cat = p.cat && fieldsOf(l).includes(p.cat) ? p.cat : fieldsOf(l)[0];
  const m = new Map();
  for (const f of l.geojson.features) {
    const k = f.properties[cat] == null || f.properties[cat] === '' ? '(empty)' : String(f.properties[cat]);
    const v = p.val ? +f.properties[p.val] : 1;
    if (p.val && !Number.isFinite(v)) continue;
    const e = m.get(k) || { sum: 0, n: 0 }; e.sum += v; e.n += 1; m.set(k, e);
  }
  let rows = [...m].map(([k, e]) => ({ k, v: p.agg === 'mean' ? e.sum / e.n : e.sum }));
  if (p.kind !== 'line') rows.sort((a, b) => b.v - a.v);
  else rows.sort((a, b) => String(a.k).localeCompare(String(b.k), undefined, { numeric: true }));
  if (rows.length > p.top) { const rest = rows.slice(p.top - 1); rows = rows.slice(0, p.top - 1); if (p.kind !== 'line') rows.push({ k: `Other (${rest.length})`, v: rest.reduce((s, r) => s + r.v, 0) }); }
  const clsColor = new Map(l.style.mode === 'categorized' && l.style.field === cat ? l.style.classes.map((c) => [String(c.value), c.color]) : []);
  rows.forEach((r, i) => { r.c = (p.palette === 'layer' && clsColor.get(r.k)) || (p.palette === 'mono' ? (l.style.color || '#2a78d6') : CATEGORY_COLORS[i % CATEGORY_COLORS.length]); });
  return { rows, layer: l, cat };
}
function chartOps(el, k) {
  const p = el.props, X = el.x * k, Y = el.y * k, W = el.w * k, H = el.h * k, box = { x: X, y: Y, w: W, h: H };
  const ops = [];
  if (p.bg) ops.push({ t: 'rect', ...box, fill: p.bg });
  if (p.border) ops.push({ t: 'rect', ...box, stroke: '#1b2830', width: Math.max(1, 0.2 * k) });
  const fs = p.size * PT * k, pad = 2 * k;
  let top = Y + pad;
  if (p.title) { ops.push({ t: 'text', x: X + pad, y: top + fs * 1.15, s: tokens(p.title), size: fs * 1.3, weight: 700, clip: box }); top += fs * 1.9; }
  const { rows } = chartData(p);
  if (!rows.length) { ops.push({ t: 'text', x: X + W / 2, y: Y + H / 2, s: 'Choose a vector layer in the chart settings', size: fs, anchor: 'middle', color: '#51626c' }); return ops; }
  const max = Math.max(...rows.map((r) => r.v), 0) || 1;
  const fv = (v) => (Math.abs(v) >= 1000 ? fmt(v, 0) : fmt(v, Math.abs(v) < 10 ? 2 : 1));
  const area = { x: X + pad, y: top, w: W - 2 * pad, h: Y + H - pad - top };
  if (p.kind === 'pie' || p.kind === 'donut') {
    const legendW = Math.min(area.w * 0.48, 45 * k), r = Math.min((area.w - legendW) / 2, area.h / 2) * 0.92;
    const cx = area.x + r + 1 * k, cy = area.y + area.h / 2, tot = rows.reduce((s, q) => s + Math.max(0, q.v), 0) || 1;
    let a0 = -Math.PI / 2;
    for (const row of rows) {
      const a1 = a0 + (Math.max(0, row.v) / tot) * Math.PI * 2, pts = [[cx, cy]];
      for (let i = 0; i <= 24; i++) { const a = a0 + ((a1 - a0) * i) / 24; pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); }
      ops.push({ t: 'poly', pts, close: true, fill: row.c, stroke: '#ffffff', width: Math.max(1, 0.25 * k) });
      a0 = a1;
    }
    if (p.kind === 'donut') ops.push({ t: 'circle', x: cx, y: cy, r: r * 0.55, fill: p.bg || '#ffffff' });
    let ly = area.y + fs;
    for (const row of rows) { if (ly > Y + H - pad) break; const lx = cx + r + 3 * k; ops.push({ t: 'rect', x: lx, y: ly - fs * 0.8, w: fs, h: fs * 0.8, fill: row.c }); ops.push({ t: 'text', x: lx + fs * 1.4, y: ly, s: `${String(row.k).slice(0, 22)}${p.showValues ? ` (${fmt((row.v / tot) * 100, 0)}%)` : ''}`, size: fs * 0.9, clip: box }); ly += fs * 1.35; }
    return ops;
  }
  if (p.kind === 'bar') { // horizontal bars
    const labW = Math.min(area.w * 0.38, 40 * k), bh = Math.min(area.h / rows.length, fs * 2.2);
    rows.forEach((row, i) => {
      const y = area.y + i * bh, w = ((area.w - labW - (p.showValues ? fs * 3.5 : 0)) * Math.max(0, row.v)) / max;
      ops.push({ t: 'text', x: area.x + labW - 1 * k, y: y + bh * 0.62, s: String(row.k).slice(0, 24), size: fs * 0.9, anchor: 'end', clip: box });
      ops.push({ t: 'rect', x: area.x + labW, y: y + bh * 0.15, w: Math.max(0.5, w), h: bh * 0.7, fill: row.c });
      if (p.showValues) ops.push({ t: 'text', x: area.x + labW + w + 1 * k, y: y + bh * 0.62, s: fv(row.v), size: fs * 0.85, color: '#333', clip: box });
    });
    return ops;
  }
  // column / line
  const axisH = fs * 1.6, ch = area.h - axisH, bw = area.w / rows.length;
  ops.push({ t: 'poly', pts: [[area.x, area.y + ch], [area.x + area.w, area.y + ch]], stroke: '#888', width: Math.max(1, 0.15 * k) });
  if (p.kind === 'line') {
    const pts = rows.map((row, i) => [area.x + bw * (i + 0.5), area.y + ch - (ch * 0.9 * Math.max(0, row.v)) / max]);
    ops.push({ t: 'poly', pts, stroke: rows[0].c, width: Math.max(1.5, 0.5 * k) });
    pts.forEach(([x, y], i) => { ops.push({ t: 'circle', x, y, r: 0.9 * k, fill: rows[0].c }); if (p.showValues) ops.push({ t: 'text', x, y: y - 1.5 * k, s: fv(rows[i].v), size: fs * 0.8, anchor: 'middle', clip: box }); });
  } else rows.forEach((row, i) => {
    const hgt = (ch * 0.9 * Math.max(0, row.v)) / max, x = area.x + bw * i + bw * 0.15;
    ops.push({ t: 'rect', x, y: area.y + ch - hgt, w: bw * 0.7, h: hgt, fill: row.c });
    if (p.showValues) ops.push({ t: 'text', x: x + bw * 0.35, y: area.y + ch - hgt - 1 * k, s: fv(row.v), size: fs * 0.8, anchor: 'middle', clip: box });
  });
  rows.forEach((row, i) => ops.push({ t: 'text', x: area.x + bw * (i + 0.5), y: area.y + ch + fs * 1.1, s: String(row.k).slice(0, Math.max(3, Math.floor(bw / (fs * 0.55)))), size: fs * 0.82, anchor: 'middle', clip: box }));
  return ops;
}
function shapeOps(el, k) {
  const p = el.props, X = el.x * k, Y = el.y * k, W = el.w * k, H = el.h * k;
  const cx = X + W / 2, cy = Y + H / 2, rot = ((+p.rot || 0) * Math.PI) / 180;
  const R = (x, y) => [cx + x * Math.cos(rot) - y * Math.sin(rot), cy + x * Math.sin(rot) + y * Math.cos(rot)];
  const fill = p.fill ? p.color : null, stroke = p.stroke || null, width = Math.max(1, (+p.width || 0.3) * k);
  const hw = W / 2, hh = H / 2;
  if (p.kind === 'ellipse') { const pts = Array.from({ length: 48 }, (_, i) => { const a = (i / 48) * Math.PI * 2; return R(Math.cos(a) * hw, Math.sin(a) * hh); }); return [{ t: 'poly', pts, close: true, fill: fill ? hexA(p.color, 0.85) : null, stroke: p.fill ? stroke : p.color, width }]; }
  if (p.kind === 'callout') { const pts = [[-hw, -hh], [hw, -hh], [hw, hh * 0.45], [-hw * 0.2, hh * 0.45], [-hw * 0.55, hh], [-hw * 0.5, hh * 0.45], [-hw, hh * 0.45]].map(([x, y]) => R(x, y)); return [{ t: 'poly', pts, close: true, fill: fill || '#ffffff', stroke: stroke || p.color, width }]; }
  if (p.kind === 'line-arrow') { const t = Math.min(hh, hw * 0.35); return [{ t: 'poly', pts: [R(-hw, 0), R(hw - t, 0)], stroke: p.color, width: Math.max(1.5, width * 2) }, { t: 'poly', pts: [R(hw, 0), R(hw - t * 1.4, -t * 0.8), R(hw - t * 1.4, t * 0.8)], close: true, fill: p.color }]; }
  const sh = hh * 0.42, head = Math.min(hw * 0.55, hh * 1.2);
  const pts = [[-hw, -sh], [hw - head, -sh], [hw - head, -hh], [hw, 0], [hw - head, hh], [hw - head, sh], [-hw, sh]].map(([x, y]) => R(x, y));
  return [{ t: 'poly', pts, close: true, fill: fill || null, stroke: stroke || (fill ? null : p.color), width }];
}
function pageOps(k) {
  const [pw, ph] = pageSize();
  const ops = [{ t: 'rect', x: 0, y: 0, w: pw * k, h: ph * k, fill: L.bg || '#ffffff' }];
  for (const el of L.elements) if (!el.hidden) ops.push(...elementOps(el, k));
  return { W: Math.round(pw * k), H: Math.round(ph * k), ops, pw, ph };
}

// ------------------------------------------------------------------ painters
const imgCache = new Map();
function loadImg(src) {
  if (!imgCache.has(src)) imgCache.set(src, new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => { imgCache.delete(src); rej(new Error('Image failed to load')); }; i.src = src; }));
  if (imgCache.size > 40) imgCache.delete(imgCache.keys().next().value);
  return imgCache.get(src);
}
async function paint(ctx, ops) {
  for (const o of ops) {
    ctx.save();
    if (o.clip) { ctx.beginPath(); ctx.rect(o.clip.x, o.clip.y, o.clip.w, o.clip.h); ctx.clip(); }
    if (o.dash) ctx.setLineDash([4, 3]);
    if (o.t === 'rect') { if (o.fill) { ctx.fillStyle = o.fill; ctx.fillRect(o.x, o.y, o.w, o.h); } if (o.stroke) { ctx.strokeStyle = o.stroke; ctx.lineWidth = o.width || 1; ctx.strokeRect(o.x, o.y, o.w, o.h); } }
    else if (o.t === 'text') {
      ctx.font = `${o.italic ? 'italic ' : ''}${o.weight || 400} ${o.size}px ${FONT}`; ctx.fillStyle = o.color || '#1b2830'; ctx.textAlign = o.anchor === 'middle' ? 'center' : o.anchor === 'end' ? 'right' : 'left';
      if (o.rot) { ctx.translate(o.x, o.y); ctx.rotate((o.rot * Math.PI) / 180); ctx.translate(-o.x, -o.y); }
      if (o.halo) { ctx.strokeStyle = o.halo; ctx.lineWidth = Math.max(2, o.size * 0.22); ctx.lineJoin = 'round'; ctx.strokeText(o.s, o.x, o.y); }
      ctx.fillText(o.s, o.x, o.y);
    } else if (o.t === 'anim') {
      const c = o.color || '#e8590c';
      if (o.kind === 'radar') { ctx.beginPath(); ctx.moveTo(o.x, o.y); ctx.arc(o.x, o.y, o.r * 0.95, -Math.PI / 2, -Math.PI / 2 + 0.9); ctx.closePath(); ctx.fillStyle = hexA(c, 0.35); ctx.fill(); ctx.strokeStyle = hexA(c, 0.6); ctx.lineWidth = Math.max(1, o.r * 0.03); for (const f of [0.35, 0.65, 0.95]) { ctx.beginPath(); ctx.arc(o.x, o.y, o.r * f, 0, Math.PI * 2); ctx.stroke(); } }
      else for (const [f, a] of [[0.95, 0.18], [0.7, 0.32], [0.45, 0.5]]) { ctx.beginPath(); ctx.arc(o.x, o.y, o.r * f, 0, Math.PI * 2); if (o.kind === 'ripple') { ctx.strokeStyle = hexA(c, a + 0.2); ctx.lineWidth = Math.max(1, o.r * 0.05); ctx.stroke(); } else { ctx.fillStyle = hexA(c, a); ctx.fill(); } }
      if (o.core) { try { const img = await loadImg(o.core); const s = o.r * 0.6; ctx.drawImage(img, o.x - s / 2, o.y - s / 2, s, s); } catch { /* */ } }
      else { ctx.beginPath(); ctx.arc(o.x, o.y, o.r * 0.2, 0, Math.PI * 2); ctx.fillStyle = c; ctx.fill(); ctx.lineWidth = Math.max(1, o.r * 0.05); ctx.strokeStyle = '#ffffff'; ctx.stroke(); }
    }
    else if (o.t === 'image') {
      try {
        const img = await loadImg(o.href);
        if (o.rot) { const cx = o.x + o.w / 2, cy = o.y + o.h / 2; ctx.translate(cx, cy); ctx.rotate((o.rot * Math.PI) / 180); ctx.translate(-cx, -cy); }
        if (o.contain) { const s = Math.min(o.w / img.width, o.h / img.height); ctx.drawImage(img, o.x + (o.w - img.width * s) / 2, o.y + (o.h - img.height * s) / 2, img.width * s, img.height * s); }
        else ctx.drawImage(img, o.x, o.y, o.w, o.h);
      } catch { /* missing image: leave blank */ }
    } else if (o.t === 'poly') {
      ctx.beginPath(); o.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); if (o.close) ctx.closePath();
      if (o.fill) { ctx.fillStyle = o.fill; ctx.fill(); } if (o.stroke) { ctx.strokeStyle = o.stroke; ctx.lineWidth = o.width || 1; ctx.stroke(); }
    } else if (o.t === 'circle') {
      ctx.beginPath(); ctx.arc(o.x, o.y, o.r, 0, Math.PI * 2);
      if (o.fill) { ctx.fillStyle = o.fill; ctx.fill(); } if (o.stroke) { ctx.strokeStyle = o.stroke; ctx.lineWidth = o.width || 1; ctx.stroke(); }
    }
    ctx.restore();
  }
}
async function toCanvas(page) {
  const cv = document.createElement('canvas'); cv.width = page.W; cv.height = page.H;
  await paint(cv.getContext('2d'), page.ops);
  return cv;
}
/** Animated symbol as SVG with SMIL animation (plays in browsers and many viewers). */
function animSVG(o) {
  const c = o.color || '#e8590c', r = o.r;
  let g = '';
  if (o.kind === 'radar') {
    g += [0.35, 0.65, 0.95].map((f) => `<circle cx="${o.x}" cy="${o.y}" r="${r * f}" fill="none" stroke="${c}" stroke-opacity=".6" stroke-width="${Math.max(1, r * 0.03)}"/>`).join('');
    const a = 0.9, x1 = o.x, y1 = o.y - r * 0.95, x2 = o.x + Math.sin(a) * r * 0.95, y2 = o.y - Math.cos(a) * r * 0.95;
    g += `<path d="M${o.x} ${o.y}L${x1} ${y1}A${r * 0.95} ${r * 0.95} 0 0 1 ${x2} ${y2}Z" fill="${c}" fill-opacity=".35"><animateTransform attributeName="transform" type="rotate" from="0 ${o.x} ${o.y}" to="360 ${o.x} ${o.y}" dur="3s" repeatCount="indefinite"/></path>`;
  } else if (o.kind === 'blink') {
    g += `<circle cx="${o.x}" cy="${o.y}" r="${r * 0.6}" fill="${c}" fill-opacity=".45"><animate attributeName="fill-opacity" values=".55;.05;.55" dur="1.2s" repeatCount="indefinite"/></circle>`;
  } else {
    for (const d of [0, 0.8]) g += o.kind === 'ripple'
      ? `<circle cx="${o.x}" cy="${o.y}" r="${r * 0.25}" fill="none" stroke="${c}" stroke-width="${Math.max(1, r * 0.05)}"><animate attributeName="r" from="${r * 0.25}" to="${r * 0.95}" dur="1.6s" begin="${d}s" repeatCount="indefinite"/><animate attributeName="stroke-opacity" from="1" to="0" dur="1.6s" begin="${d}s" repeatCount="indefinite"/></circle>`
      : `<circle cx="${o.x}" cy="${o.y}" r="${r * 0.25}" fill="${c}"><animate attributeName="r" from="${r * 0.25}" to="${r * 0.95}" dur="1.6s" begin="${d}s" repeatCount="indefinite"/><animate attributeName="fill-opacity" from=".6" to="0" dur="1.6s" begin="${d}s" repeatCount="indefinite"/></circle>`;
  }
  g += o.core ? `<image x="${o.x - r * 0.3}" y="${o.y - r * 0.3}" width="${r * 0.6}" height="${r * 0.6}" href="${o.core}"/>` : `<circle cx="${o.x}" cy="${o.y}" r="${r * 0.2}" fill="${c}" stroke="#fff" stroke-width="${Math.max(1, r * 0.05)}"/>`;
  return `<g>${g}</g>`;
}
function toSVG({ W, H, ops }) {
  const e = (s) => String(s).replace(/[<>&"]/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[ch]));
  const st = (o) => `fill="${o.fill || 'none'}" stroke="${o.stroke || 'none'}" stroke-width="${o.width || 0}"${o.dash ? ' stroke-dasharray="4 3"' : ''}`;
  const clips = new Map();
  const clipId = (c) => { const key = `${c.x},${c.y},${c.w},${c.h}`; if (!clips.has(key)) clips.set(key, `c${clips.size}`); return clips.get(key); };
  const body = ops.map((o) => {
    let el = '';
    if (o.t === 'rect') el = `<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" ${st(o)}/>`;
    else if (o.t === 'text') el = `<text x="${o.x}" y="${o.y}" font-family="'Source Sans 3', Arial, sans-serif" font-size="${o.size}" font-weight="${o.weight || 400}"${o.italic ? ' font-style="italic"' : ''} fill="${o.color || '#1b2830'}" text-anchor="${o.anchor || 'start'}"${o.rot ? ` transform="rotate(${o.rot} ${o.x} ${o.y})"` : ''}${o.halo ? ` stroke="${o.halo}" stroke-width="${Math.max(2, o.size * 0.22)}" paint-order="stroke" stroke-linejoin="round"` : ''}>${e(o.s)}</text>`;
    else if (o.t === 'image') el = `<image x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" href="${o.href}" preserveAspectRatio="${o.contain ? 'xMidYMid meet' : 'none'}"${o.rot ? ` transform="rotate(${o.rot} ${o.x + o.w / 2} ${o.y + o.h / 2})"` : ''}/>`;
    else if (o.t === 'anim') el = animSVG(o);
    else if (o.t === 'poly') el = `<${o.close ? 'polygon' : 'polyline'} points="${o.pts.map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' ')}" ${st(o)}/>`;
    else if (o.t === 'circle') el = `<circle cx="${o.x}" cy="${o.y}" r="${o.r}" ${st(o)}/>`;
    return o.clip ? `<g clip-path="url(#${clipId(o.clip)})">${el}</g>` : el;
  }).join('\n');
  const defs = [...clips].map(([k, id]) => { const [x, y, w, hh] = k.split(','); return `<clipPath id="${id}"><rect x="${x}" y="${y}" width="${w}" height="${hh}"/></clipPath>`; }).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${defs}</defs>\n${body}\n</svg>`;
}

// ------------------------------------------------------------------ map image management
const PREVIEW_RATIO = 0.75;
async function refreshMapImages(force = false) {
  const el = mapEl();
  if (!el) return;
  const c = map.getCenter();
  const key = JSON.stringify([el.w.toFixed(1), el.h.toFixed(1), el.props.scaleMode, el.props.scale, c.lng.toFixed(5), c.lat.toFixed(5), map.getZoom().toFixed(3), map.getBearing(), map.getPitch(), state.basemap, state.layers.map((l) => `${l.id}${l.visible}${l.opacity}`)]);
  if (!force && key === L.map.key && L.map.img) return;
  L.map.key = key;
  L.map.busy = true;
  designer.busy?.(true);
  try {
    const r = await renderMapFor(el, PREVIEW_RATIO);
    if (L.map.key !== key) return; // superseded
    Object.assign(L.map, { img: r.data, info: r.info, grat: r.grat });
    const ov = L.elements.find((x) => x.type === 'overview' && !x.hidden);
    if (ov) { const o = await renderOverviewFor(ov, PREVIEW_RATIO).catch(() => null); if (o) Object.assign(L.ov, { img: o.data, rect: o.rect }); }
  } catch (e) { toast(e.message, 'error'); } finally { L.map.busy = false; designer.busy?.(false); designer.redraw?.(); }
}

// ------------------------------------------------------------------ export
function exportDpi() {
  const [pw, ph] = pageSize();
  let dpi = L.format === 'svg' ? 96 : L.dpi;
  const px = (d) => [(pw / 25.4) * d, (ph / 25.4) * d];
  while (dpi > 72 && (Math.max(...px(dpi)) > 14000 || px(dpi)[0] * px(dpi)[1] > 110e6)) dpi -= 25;
  return dpi;
}
async function doExport() {
  return runTask(`Export ${L.format.toUpperCase()}`, async () => {
    const dpi = exportDpi();
    if (dpi < L.dpi && L.format !== 'svg') toast(`Resolution reduced to ${dpi} dpi so the page fits in browser memory.`, 'warn');
    const el = mapEl();
    const saved = { img: L.map.img, info: L.map.info, grat: L.map.grat, ovImg: L.ov.img, ovRect: L.ov.rect };
    try {
      setStatus('Rendering map at export resolution…');
      if (el && !el.hidden) {
        const r = await renderMapFor(el, dpi / 96);
        Object.assign(L.map, { img: r.data, info: r.info, grat: r.grat });
        const ov = L.elements.find((x) => x.type === 'overview' && !x.hidden);
        if (ov) { const o = await renderOverviewFor(ov, dpi / 96).catch(() => null); if (o) Object.assign(L.ov, { img: o.data, rect: o.rect }); }
      }
      const page = pageOps(dpi / 25.4);
      const name = slug(tokens('{project}') || 'map');
      if (L.format === 'svg') download(`${name}.svg`, toSVG(page), 'image/svg+xml');
      else {
        const cv = await toCanvas(page);
        if (L.format === 'png' || L.format === 'jpeg') {
          const blob = await new Promise((res) => cv.toBlob(res, `image/${L.format}`, 0.92));
          if (!blob) throw new Error('The browser could not encode the image (too large). Lower the DPI or paper size.');
          download(`${name}.${L.format === 'jpeg' ? 'jpg' : 'png'}`, blob);
        } else {
          const { jsPDF } = window.jspdf;
          const pdf = new jsPDF({ orientation: page.pw >= page.ph ? 'landscape' : 'portrait', unit: 'mm', format: [page.pw, page.ph] });
          pdf.setProperties({ title: tokens('{project}'), author: tokens('{author}'), creator: `${APP.name} — ${APP.creator}` });
          pdf.addImage(cv.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, page.pw, page.ph);
          pdf.save(`${name}.pdf`);
        }
      }
      addHistory('Export map layout', tokens('{project}'), { paper: L.paper, orientation: L.orient, dpi, format: L.format, elements: L.elements.length }, `${name}.${L.format}`);
      toast('Map exported.', 'ok');
    } finally {
      Object.assign(L.map, { img: saved.img, info: saved.info, grat: saved.grat });
      Object.assign(L.ov, { img: saved.ovImg, rect: saved.ovRect });
    }
  });
}

// ------------------------------------------------------------------ designer UI
const designer = {};
const Ico = (d) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ADD_ICONS = {
  title: Ico('<path d="M5 6h14M12 6v13"/>'), subtitle: Ico('<path d="M6 8h12M9 8v9M4 19h8"/>'), text: Ico('<rect x="4" y="5" width="16" height="14" rx="1"/><path d="M8 10h8M8 14h5"/>'),
  legend: Ico('<rect x="4" y="5" width="4" height="3"/><rect x="4" y="11" width="4" height="3"/><rect x="4" y="17" width="4" height="3" opacity=".5"/><path d="M11 6.5h9M11 12.5h9M11 18.5h6"/>'),
  north: Ico('<path d="M12 3l5 16-5-4-5 4z"/>'), scale: Ico('<path d="M3 15h18M3 11v8M9 13v4M15 13v4M21 11v8"/>'),
  overview: Ico('<rect x="3" y="4" width="18" height="16" rx="1"/><rect x="11" y="9" width="6" height="5" rx=".5"/>'),
  info: Ico('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>'), credits: Ico('<path d="M4 7h16M4 12h16M4 17h10"/>'),
  disclaimer: Ico('<path d="M12 3l9 16H3z"/><path d="M12 10v4M12 17v.5"/>'), logo: Ico('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 17l-6-6-8 9"/>'),
  line: Ico('<rect x="4" y="4" width="16" height="16"/>'), map: Ico('<path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>'),
  chart: Ico('<path d="M4 20h16"/><rect x="5.5" y="11" width="3" height="7" rx=".8"/><rect x="10.5" y="6" width="3" height="12" rx=".8"/><rect x="15.5" y="13" width="3" height="5" rx=".8"/>'),
  symbol: Ico('<path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0113 0c0 4.8-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>'),
  anim: Ico('<circle cx="12" cy="12" r="2.5" fill="currentColor"/><circle cx="12" cy="12" r="6" opacity=".6"/><circle cx="12" cy="12" r="9.5" opacity=".3"/>'),
  arrow: Ico('<path d="M3 10h11V6l7 6-7 6v-4H3z"/>'),
  qr: Ico('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM18 18h3v3h-3z"/>'),
};

export function openLayout() {
  if (!L.elements) L.elements = defaultElements();
  if (!L.selected || !L.elements.find((e) => e.id === L.selected)) L.selected = null;
  document.querySelector('.lay-shell')?.remove();
  const pageWrap = h('div', { class: 'lay-canvas-wrap' });
  const props = h('div', { class: 'lay-props' });
  const busy = h('div', { class: 'lay-busy', hidden: true }, h('span', { class: 'spinner' }), 'Rendering map…');
  const sizeLbl = h('span', { class: 'lay-size mono' });
  let zoomF = 1;
  const zoomLbl = h('span', { class: 'lay-zoom-lbl mono', title: 'Zoom relative to fit-to-window' }, '100%');
  const setZoom = (z) => { zoomF = Math.max(0.3, Math.min(6, z)); zoomLbl.textContent = `${Math.round(zoomF * 100)}%`; layoutPage(); };
  const close = () => { shell.remove(); document.removeEventListener('keydown', onKey); window.removeEventListener('resize', layoutPage); };
  const fmtSel = select([{ value: 'pdf', label: 'PDF' }, { value: 'png', label: 'PNG' }, { value: 'jpeg', label: 'JPEG' }, { value: 'svg', label: 'SVG' }], L.format, (v) => { L.format = v; }, { 'aria-label': 'Export format', class: 'mini' });
  const shell = h('div', { class: 'lay-shell', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Map layout designer' },
    h('header', { class: 'lay-head' },
      h('div', { class: 'lay-brand' }, h('b', null, 'Map Layout Designer'), sizeLbl),
      h('span', { class: 'grow' }),
      busy,
      h('div', { class: 'lay-zoom', role: 'group', 'aria-label': 'Page zoom' },
        h('button', { type: 'button', class: 'icon-btn', title: 'Zoom out', 'aria-label': 'Zoom out', onclick: () => setZoom(zoomF / 1.25) }, '−'),
        zoomLbl,
        h('button', { type: 'button', class: 'icon-btn', title: 'Zoom in', 'aria-label': 'Zoom in', onclick: () => setZoom(zoomF * 1.25) }, '+'),
        h('button', { type: 'button', class: 'btn small', title: 'Fit page to window', onclick: () => setZoom(1) }, 'Fit')),
      h('label', { class: 'lay-gridtog', title: 'Show a 5 mm guide grid' }, h('input', { type: 'checkbox', checked: !!L.showGrid, onchange: (ev) => { L.showGrid = ev.target.checked; pageWrap.classList.toggle('show-grid', L.showGrid); layoutPage(); } }), 'Grid'),
      btn('↻ Refresh map', () => refreshMapImages(true), 'btn small'),
      btn('Reset layout', async () => { if (await confirmBox('Reset layout', 'Replace all elements with the default template for this page size?')) { L.elements = defaultElements(); L.selected = null; L.map.key = ''; rebuild(); refreshMapImages(true); } }, 'btn small'),
      fmtSel,
      btn('Export', doExport, 'btn primary small'),
      h('button', { class: 'icon-btn', 'aria-label': 'Close designer', onclick: close }, '✕')),
    h('div', { class: 'lay-body' },
      h('aside', { class: 'lay-tools', 'aria-label': 'Add elements' }, h('div', { class: 'lay-tools-h' }, 'Add'),
        ADD_GROUPS.map(([g, types]) => h('div', { class: 'lay-tool-group' }, h('div', { class: 'lay-tool-gh' }, g), types.map((t) => h('button', {
          type: 'button', class: 'lay-tool', title: `Add ${TYPES[t].label}`, onclick: () => addElement(t), html: `${ADD_ICONS[t]}<span>${TYPES[t].label}</span>`,
        }))))),
      pageWrap,
      props));
  document.body.append(shell);

  let page, cv, overlay, scale = 1;
  let raf = 0;
  const redraw = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(async () => {
    if (!cv) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const k = scale * dpr;
    const pg = pageOps(k);
    cv.width = pg.W; cv.height = pg.H;
    await paint(cv.getContext('2d'), pg.ops);
  }); };
  designer.redraw = () => { redraw(); drawProps(); };
  designer.busy = (b) => { busy.hidden = !b; };

  function layoutPage() {
    const [pw, ph] = pageSize();
    const r = pageWrap.getBoundingClientRect();
    scale = Math.max(0.5, Math.min((r.width - 48) / pw, (r.height - 48) / ph)) * zoomF;
    pageWrap.classList.toggle('zoomed', zoomF > 1.01);
    page.style.setProperty('--grid', `${5 * scale}px`);
    page.classList.toggle('show-grid', !!L.showGrid);
    page.style.width = `${pw * scale}px`; page.style.height = `${ph * scale}px`;
    cv.style.width = `${pw * scale}px`; cv.style.height = `${ph * scale}px`;
    sizeLbl.textContent = `${L.paper} ${L.paper === 'Custom' ? '' : L.orient} · ${fmt(pw, 0)} × ${fmt(ph, 0)} mm`;
    placeBoxes();
    redraw();
  }
  function placeBoxes() {
    setKids(overlay, ...L.elements.filter((e) => !e.hidden).map((e) => {
      const b = h('div', {
        class: `lay-box ${e.id === L.selected ? 'sel' : ''} ${e.locked ? 'locked' : ''}`, 'data-id': e.id, tabindex: '0', 'aria-label': TYPES[e.type].label,
        style: { left: `${e.x * scale}px`, top: `${e.y * scale}px`, width: `${e.w * scale}px`, height: `${e.h * scale}px` },
        onpointerdown: (ev) => startDrag(ev, e, 'move'),
        ondblclick: () => { if (/title|subtitle|text|info|credits|disclaimer/.test(e.type)) { select_(e.id); props.querySelector('textarea')?.focus(); } },
      }, h('span', { class: 'lay-tag' }, TYPES[e.type].label), e.type === 'anim' ? h('span', { class: `lay-anim-preview k-${e.props.kind}`, style: { '--c': e.props.color } }) : null);
      if (e.id === L.selected && !e.locked) for (const d of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']) b.append(h('span', { class: `lay-h ${d}`, onpointerdown: (ev) => startDrag(ev, e, d) }));
      return b;
    }));
  }
  function rebuild() {
    page = h('div', { class: 'lay-page', onpointerdown: (ev) => { if (ev.target === page || ev.target === overlay || ev.target === cv) select_(null); } });
    cv = h('canvas', { class: 'lay-cv' });
    overlay = h('div', { class: 'lay-overlay' });
    page.append(cv, overlay);
    setKids(pageWrap, page);
    requestAnimationFrame(layoutPage);
    drawProps();
  }
  function select_(id) { L.selected = id; placeBoxes(); drawProps(); }

  // --- drag / resize
  function startDrag(ev, e, mode) {
    ev.stopPropagation();
    if (ev.button !== 0) return;
    select_(e.id);
    if (e.locked) return;
    ev.preventDefault();
    const [pw, ph] = pageSize();
    const start = { x: ev.clientX, y: ev.clientY, box: { x: e.x, y: e.y, w: e.w, h: e.h } };
    const snap = (v) => (L.snap && !ev.altKey ? Math.round(v) : Math.round(v * 10) / 10);
    const move = (m) => {
      const dx = (m.clientX - start.x) / scale, dy = (m.clientY - start.y) / scale;
      const b = { ...start.box };
      if (mode === 'move') { b.x = snap(Math.max(-b.w + 5, Math.min(pw - 5, b.x + dx))); b.y = snap(Math.max(-b.h + 5, Math.min(ph - 5, b.y + dy))); }
      else {
        if (mode.includes('e')) b.w = snap(Math.max(4, b.w + dx));
        if (mode.includes('s')) b.h = snap(Math.max(3, b.h + dy));
        if (mode.includes('w')) { const nw = snap(Math.max(4, b.w - dx)); b.x = snap(b.x + b.w - nw); b.w = nw; }
        if (mode.includes('n')) { const nh = snap(Math.max(3, b.h - dy)); b.y = snap(b.y + b.h - nh); b.h = nh; }
      }
      Object.assign(e, b);
      const box = overlay.querySelector(`[data-id="${e.id}"]`);
      if (box) Object.assign(box.style, { left: `${e.x * scale}px`, top: `${e.y * scale}px`, width: `${e.w * scale}px`, height: `${e.h * scale}px` });
      redraw();
    };
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      drawProps();
      if (mode !== 'move' && (e.type === 'map' || e.type === 'overview')) refreshMapImages();
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  }

  // --- add / remove
  function addElement(type) {
    if (TYPES[type].single && L.elements.some((x) => x.type === type)) { const ex = L.elements.find((x) => x.type === type); ex.hidden = false; select_(ex.id); placeBoxes(); redraw(); return; }
    const [pw, ph] = pageSize();
    const size = { title: [120, 10], subtitle: [100, 6], text: [60, 20], legend: [55, 60], north: [14, 18], scale: [70, 11], overview: [55, 40], info: [60, 20], credits: [120, 5], disclaimer: [80, 5], logo: [30, 15], line: [60, 40], map: [pw - 40, ph - 60], chart: [70, 50], symbol: [12, 12], anim: [16, 16], arrow: [30, 12], qr: [30, 36] }[type];
    const el = newElement(type, { x: Math.round((pw - size[0]) / 2), y: Math.round((ph - size[1]) / 2), w: size[0], h: size[1] });
    if (type === 'chart') { const vl = state.layers.find((l) => l.kind === 'vector' && l.visible) || state.layers.find((l) => l.kind === 'vector'); if (vl) { el.props.layerId = vl.id; el.props.cat = vl.style.mode === 'categorized' ? vl.style.field : fieldsOf(vl).find((f) => vl.geojson.features.some((x) => typeof x.properties[f] === 'string')) || fieldsOf(vl)[0] || ''; el.props.title = `${vl.name} by ${el.props.cat}`; } }
    L.elements.push(el);
    select_(el.id);
    redraw();
    if (type === 'overview' || type === 'map') refreshMapImages(true);
    if (type === 'logo') chooseImage(el);
  }
  async function chooseImage(el) {
    const [f] = await pickFile('image/*');
    if (!f) return;
    el.props.src = await readFileAs(f, 'dataurl');
    redraw(); drawProps();
  }
  function removeSelected() {
    const e = L.elements.find((x) => x.id === L.selected);
    if (!e) return;
    L.elements = L.elements.filter((x) => x !== e);
    select_(null); redraw();
  }
  function onKey(ev) {
    if (/input|textarea|select/i.test(document.activeElement?.tagName)) return;
    if (ev.key === 'Escape') { if (L.selected) select_(null); else close(); return; }
    const e = L.elements.find((x) => x.id === L.selected);
    if (!e) return;
    const d = ev.shiftKey ? 5 : 1;
    if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); removeSelected(); return; }
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'd') { ev.preventDefault(); duplicate(e); return; }
    const mv = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[ev.key];
    if (mv && !e.locked) { ev.preventDefault(); e.x += mv[0]; e.y += mv[1]; placeBoxes(); redraw(); drawProps(); }
  }
  function duplicate(e) {
    if (TYPES[e.type].single) return toast('Only one map frame is supported.', 'info');
    const c = { ...JSON.parse(JSON.stringify(e)), id: uid('el'), x: e.x + 5, y: e.y + 5 };
    L.elements.push(c); select_(c.id); redraw();
  }
  document.addEventListener('keydown', onKey);
  window.addEventListener('resize', layoutPage);

  // --- properties panel
  function drawProps() {
    const e = L.elements.find((x) => x.id === L.selected);
    setKids(props, e ? elementProps(e) : pageProps());
  }
  const upd = () => { redraw(); };
  const color = (v, on) => h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(v) ? v : '#ffffff', oninput: (ev) => { on(ev.target.value); upd(); } });
  const chk = (label, v, on) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!v, onchange: (ev) => { on(ev.target.checked); upd(); drawProps(); } }), label);

  function pageProps() {
    return h('div', null,
      h('h3', { class: 'lay-props-h' }, 'Page'),
      row(field('Paper', select(Object.keys(PAPER), L.paper, (v) => { L.paper = v; layoutPage(); refreshMapImages(); })),
        L.paper !== 'Custom' ? field('Orientation', select(['landscape', 'portrait'], L.orient, (v) => { L.orient = v; layoutPage(); refreshMapImages(); })) : null),
      L.paper === 'Custom' ? row(field('Width (mm)', num(L.custom[0], { min: 50, max: 2000, onchange: (ev) => { L.custom[0] = +ev.target.value; layoutPage(); } })),
        field('Height (mm)', num(L.custom[1], { min: 50, max: 2000, onchange: (ev) => { L.custom[1] = +ev.target.value; layoutPage(); } }))) : null,
      field('Resolution', select([{ value: 96, label: '96 dpi (screen)' }, { value: 150, label: '150 dpi' }, { value: 200, label: '200 dpi' }, { value: 300, label: '300 dpi (print)' }], L.dpi, (v) => { L.dpi = +v; })),
      field('Page background', color(L.bg, (v) => { L.bg = v; })),
      chk('Snap to 1 mm grid (hold Alt to move freely)', L.snap, (v) => { L.snap = v; }),
      h('p', { class: 'hint' }, 'Changing the paper keeps element positions. Use “Reset layout” for a fresh template sized to the page.'),
      h('h3', { class: 'lay-props-h' }, 'Elements'),
      h('ul', { class: 'lay-list' }, L.elements.slice().reverse().map((e) => h('li', { class: e.hidden ? 'off' : '' },
        h('button', { type: 'button', class: 'lay-list-btn', onclick: () => { e.hidden = false; select_(e.id); redraw(); }, html: `${ADD_ICONS[e.type]}<span>${TYPES[e.type].label}${/title|text|subtitle/.test(e.type) ? ` · ${tokens(e.props.text).slice(0, 18)}` : ''}</span>` }),
        h('button', { type: 'button', class: 'icon-btn small', title: e.hidden ? 'Show' : 'Hide', onclick: () => { e.hidden = !e.hidden; placeBoxes(); redraw(); drawProps(); } }, e.hidden ? '◌' : '●')))),
      h('p', { class: 'hint' }, 'Tips: drag elements to move them, drag the handles to resize, arrow keys nudge (Shift = 5 mm), Delete removes, Ctrl+D duplicates. Text supports {project} {author} {date} {scale} {crs} {credits}.'));
  }

  function graticuleProps(p) {
    p.grat = { ...GRAT_DEF, ...(p.grat || {}) };
    const g = p.grat;
    const re = () => refreshMapImages(true);
    return h('div', { class: 'lay-sub' },
      row(field('Grid type', select([{ value: 'geo', label: 'Latitude / longitude' }, { value: 'utm', label: 'UTM metres' }], g.type, (v) => { g.type = v; re(); drawProps(); })),
        field(g.type === 'utm' ? 'Interval (m, 0 = auto)' : 'Interval (°, 0 = auto)', num(g.interval, { min: 0, step: g.type === 'utm' ? 100 : 0.01, onchange: (ev) => { g.interval = +ev.target.value; re(); } }))),
      g.type === 'geo' ? field('Label format', select([{ value: 'dms', label: '25°15′30″N (DMS)' }, { value: 'ddm', label: '25°15.5′N (DDM)' }, { value: 'dd', label: '25.25°N (decimal)' }], g.fmt, (v) => { g.fmt = v; re(); })) : null,
      field('Draw as', h('div', { class: 'seg seg-wrap' }, [['lines', 'Lines'], ['crosses', 'Crosses'], ['ticks', 'Frame ticks'], ['none', 'Labels only']].map(([v, lab]) => h('button', { type: 'button', class: g.style === v ? 'active' : '', onclick: () => { g.style = v; upd(); drawProps(); } }, lab)))),
      field('Label direction', h('div', { class: 'seg seg-wrap' }, [['horizontal', 'Horizontal'], ['vertical', 'Vertical'], ['parallel', 'Parallel to frame']].map(([v, lab]) => h('button', { type: 'button', class: g.orient === v ? 'active' : '', onclick: () => { g.orient = v; upd(); drawProps(); } }, lab)))),
      row(field('Labels on', select([{ value: 'all', label: 'All four sides' }, { value: 'bl', label: 'Bottom & left' }, { value: 'tr', label: 'Top & right' }, { value: 'bottom,top', label: 'Top & bottom' }, { value: 'left,right', label: 'Left & right' }, { value: 'none', label: 'No labels' }], g.sides, (v) => { g.sides = v; upd(); })),
        field('Text size (pt)', num(g.size, { min: 3, max: 18, step: 0.5, onchange: (ev) => { g.size = +ev.target.value; upd(); } }))),
      row(field('Text colour', color(g.color, (v) => { g.color = v; })), field('Line colour', color(g.line, (v) => { g.line = v; }))),
      row(field('Line opacity', num(g.lineOpacity, { min: 0.05, max: 1, step: 0.05, onchange: (ev) => { g.lineOpacity = +ev.target.value; upd(); } })), field('Line width (mm)', num(g.width, { min: 0.05, max: 1.5, step: 0.05, onchange: (ev) => { g.width = +ev.target.value; upd(); } }))),
      h('div', { class: 'row wrap' }, chk('Labels inside the frame', g.inside, (v) => { g.inside = v; }), chk('Dashed lines', g.dash, (v) => { g.dash = v; })));
  }
  function elementProps(e) {
    const p = e.props;
    const common = h('div', null,
      h('div', { class: 'lay-props-top' }, h('h3', { class: 'lay-props-h' }, TYPES[e.type].label), btn('← Page', () => select_(null), 'link-btn')),
      h('div', { class: 'lay-geom' }, ['x', 'y', 'w', 'h'].map((k) => field(k.toUpperCase() + (k === 'w' || k === 'h' ? ' (mm)' : ''), num(+e[k].toFixed(1), { step: 0.5, onchange: (ev) => { e[k] = +ev.target.value; placeBoxes(); redraw(); if (e.type === 'map' || e.type === 'overview') refreshMapImages(); } })))),
      h('div', { class: 'row wrap' },
        btn('Bring to front', () => { L.elements = [...L.elements.filter((x) => x !== e), e]; placeBoxes(); redraw(); }, 'btn tiny'),
        btn('Send to back', () => { L.elements = [e, ...L.elements.filter((x) => x !== e)]; placeBoxes(); redraw(); }, 'btn tiny'),
        btn(e.locked ? 'Unlock' : 'Lock', () => { e.locked = !e.locked; placeBoxes(); drawProps(); }, 'btn tiny'),
        TYPES[e.type].single ? null : btn('Duplicate', () => duplicate(e), 'btn tiny'),
        btn('Delete', removeSelected, 'btn tiny danger')),
      h('div', { class: 'lay-align', role: 'group', 'aria-label': 'Align on page' }, h('span', { class: 'tiny muted' }, 'Align on page'),
        [['L', 'Left', () => { e.x = 10; }], ['C', 'Centre horizontally', () => { e.x = (pageSize()[0] - e.w) / 2; }], ['R', 'Right', () => { e.x = pageSize()[0] - 10 - e.w; }],
          ['T', 'Top', () => { e.y = 10; }], ['M', 'Middle vertically', () => { e.y = (pageSize()[1] - e.h) / 2; }], ['B', 'Bottom', () => { e.y = pageSize()[1] - 10 - e.h; }]]
          .map(([t, title, fn]) => h('button', { type: 'button', class: 'btn tiny', title, onclick: () => { if (e.locked) return; fn(); e.x = Math.round(e.x * 10) / 10; e.y = Math.round(e.y * 10) / 10; placeBoxes(); redraw(); drawProps(); } }, t))));
    let specific = null;
    if (/title|subtitle|text|info|credits|disclaimer/.test(e.type)) {
      const ta = h('textarea', { rows: 4, oninput: (ev) => { p.text = ev.target.value; upd(); } });
      ta.value = p.text;
      specific = h('div', null,
        field('Text', ta, 'Tokens: {project} {author} {date} {scale} {crs} {credits} {creator}'),
        row(field('Size (pt)', num(p.size, { min: 4, max: 96, step: 0.5, onchange: (ev) => { p.size = +ev.target.value; upd(); } })), field('Colour', color(p.color, (v) => { p.color = v; }))),
        h('div', { class: 'seg' }, ['left', 'center', 'right'].map((a) => h('button', { type: 'button', class: p.align === a ? 'active' : '', onclick: () => { p.align = a; upd(); drawProps(); } }, a[0].toUpperCase() + a.slice(1)))),
        h('div', { class: 'row wrap' }, chk('Bold', p.bold, (v) => { p.bold = v; }), chk('Italic', p.italic, (v) => { p.italic = v; }), chk('Border', p.border, (v) => { p.border = v; })),
        row(chk('Background', !!p.bg, (v) => { p.bg = v ? '#ffffff' : ''; }), p.bg ? color(p.bg, (v) => { p.bg = v; }) : null));
    } else if (e.type === 'map') {
      specific = h('div', null,
        field('Map extent / scale', select([{ value: 'fit', label: 'Fit current map view' }, { value: 'fixed', label: 'Fixed scale at map centre' }], p.scaleMode, (v) => { p.scaleMode = v; drawProps(); refreshMapImages(); })),
        p.scaleMode === 'fixed' ? field('Scale 1:', num(p.scale, { min: 100, step: 1000, onchange: (ev) => { p.scale = +ev.target.value; refreshMapImages(); } })) : null,
        L.map.info ? h('p', { class: 'small mono' }, `Current: 1:${fmt(Math.round(L.map.info.denom / 100) * 100, 0)}`) : null,
        chk('Graticule / grid', p.graticule, (v) => { p.graticule = v; }),
        p.graticule ? graticuleProps(p) : null,
        chk('Frame border', p.border, (v) => { p.border = v; }),
        btn('↻ Update from current map view', () => refreshMapImages(true), 'btn small'),
        h('p', { class: 'hint' }, 'Pan / zoom the main map behind this window, then update. The map is re-rendered at full resolution on export.'));
    } else if (e.type === 'legend') {
      specific = h('div', null,
        field('Legend title', text(p.title, { oninput: (ev) => { p.title = ev.target.value; upd(); } })),
        row(field('Size (pt)', num(p.size, { min: 5, max: 24, step: 0.5, onchange: (ev) => { p.size = +ev.target.value; upd(); } })), field('Columns', select([1, 2, 3], p.cols, (v) => { p.cols = +v; upd(); }))),
        h('div', { class: 'row wrap' }, chk('Border', p.border, (v) => { p.border = v; }), chk('Background', !!p.bg, (v) => { p.bg = v ? '#ffffff' : ''; })),
        field('Layers in legend', h('div', { class: 'lay-layer-list' }, state.layers.filter((l) => l.visible).map((l) => h('label', { class: 'check small' },
          h('input', { type: 'checkbox', checked: !p.exclude.includes(l.id), onchange: (ev) => { p.exclude = ev.target.checked ? p.exclude.filter((x) => x !== l.id) : [...p.exclude, l.id]; upd(); } }), l.name))), 'Only visible layers are listed.'));
    } else if (e.type === 'north') {
      specific = h('div', null,
        field('Style', select([{ value: 'arrow', label: 'Arrow' }, { value: 'compass', label: 'Compass rose' }], p.style, (v) => { p.style = v; upd(); })),
        field('Colour', color(p.color, (v) => { p.color = v; })), chk('White background', p.bg, (v) => { p.bg = v; }),
        h('p', { class: 'hint' }, 'Rotates with the map bearing.'));
    } else if (e.type === 'scale') {
      specific = h('div', null,
        field('Units', select([{ value: 'metric', label: 'Metric (m / km)' }, { value: 'imperial', label: 'Imperial (ft / mi)' }], p.units, (v) => { p.units = v; upd(); })),
        field('Segments', select([1, 2, 3, 4, 5], p.segments, (v) => { p.segments = +v; upd(); })),
        chk('Show scale text 1:N', p.showText, (v) => { p.showText = v; }), chk('White background', p.bg, (v) => { p.bg = v; }),
        h('p', { class: 'hint' }, 'The bar length adapts to the element width; exact at the map centre.'));
    } else if (e.type === 'overview') {
      specific = h('div', null,
        field('Zoom out by', select([-2, -3, -4, -5, -6, -7, -8, -10].map((v) => ({ value: v, label: `${-v} levels` })), p.offset, (v) => { p.offset = +v; refreshMapImages(true); })),
        field('Extent colour', color(p.color, (v) => { p.color = v; })), chk('Border', p.border, (v) => { p.border = v; }));
    } else if (e.type === 'logo') {
      specific = h('div', null, row(btn(p.src ? 'Replace image…' : 'Choose image…', () => chooseImage(e), 'btn small'), p.src ? btn('Remove image', () => { p.src = null; upd(); drawProps(); }, 'btn small') : null),
        field('Fit', select([{ value: 'contain', label: 'Keep proportions' }, { value: 'fill', label: 'Stretch to box' }], p.fit, (v) => { p.fit = v; upd(); })));
    } else if (e.type === 'chart') {
      const vl = state.layers.filter((l) => l.kind === 'vector');
      const lyr = getLayer(p.layerId) || vl[0];
      const fs = lyr ? fieldsOf(lyr) : [];
      const nums = lyr ? fs.filter((f) => lyr.geojson.features.some((x) => typeof x.properties[f] === 'number')) : [];
      specific = h('div', null,
        field('Chart type', h('div', { class: 'seg seg-wrap' }, [['bar', 'Bars'], ['column', 'Columns'], ['pie', 'Pie'], ['donut', 'Donut'], ['line', 'Line']].map(([v, lab]) => h('button', { type: 'button', class: p.kind === v ? 'active' : '', onclick: () => { p.kind = v; upd(); drawProps(); } }, lab)))),
        field('Title', text(p.title, { oninput: (ev) => { p.title = ev.target.value; upd(); } })),
        field('Layer', select(vl.map((l) => ({ value: l.id, label: l.name })), lyr?.id || '', (v) => { p.layerId = v; p.cat = ''; p.val = ''; upd(); drawProps(); })),
        row(field('Category field', select(fs, fs.includes(p.cat) ? p.cat : fs[0], (v) => { p.cat = v; upd(); })),
          field('Value', select([{ value: '', label: 'Count of features' }, ...nums.map((f) => ({ value: f, label: f }))], p.val, (v) => { p.val = v; upd(); drawProps(); }))),
        p.val ? field('Aggregate', select([{ value: 'sum', label: 'Sum' }, { value: 'mean', label: 'Mean' }], p.agg, (v) => { p.agg = v; upd(); })) : null,
        row(field('Max categories', num(p.top, { min: 2, max: 30, onchange: (ev) => { p.top = +ev.target.value; upd(); } })), field('Text size (pt)', num(p.size, { min: 4, max: 18, step: 0.5, onchange: (ev) => { p.size = +ev.target.value; upd(); } }))),
        field('Colours', select([{ value: 'layer', label: 'Layer categories' }, { value: 'palette', label: 'Palette' }, { value: 'mono', label: 'Single colour' }], p.palette, (v) => { p.palette = v; upd(); })),
        h('div', { class: 'row wrap' }, chk('Show values', p.showValues, (v) => { p.showValues = v; }), chk('Border', p.border, (v) => { p.border = v; }), chk('White background', !!p.bg, (v) => { p.bg = v ? '#ffffff' : ''; })));
    } else if (e.type === 'symbol' || e.type === 'anim') {
      const isAnim = e.type === 'anim';
      const symImg = p.sym ? symbolDataURL(p.sym, { fill: isMilitary(p.sym) && p.fill === 'auto' ? 'auto' : (isAnim ? p.color : p.fill), stroke: '#1b2830', S: 48 }) : null;
      specific = h('div', null,
        isAnim ? field('Animation', h('div', { class: 'seg seg-wrap' }, [['pulse', 'Pulse'], ['ripple', 'Ripple'], ['radar', 'Radar sweep'], ['blink', 'Blink']].map(([v, lab]) => h('button', { type: 'button', class: p.kind === v ? 'active' : '', onclick: () => { p.kind = v; upd(); placeBoxes(); drawProps(); } }, lab)))) : null,
        field(isAnim ? 'Centre symbol' : 'Symbol', h('div', { class: 'row' }, symImg ? h('img', { src: symImg, alt: '', width: 32, height: 32 }) : h('span', { class: 'sym-dot', style: { background: isAnim ? p.color : p.fill } }),
          btn('Choose…', () => { const close = openModal('Choose a symbol', symbolPicker(h, p.sym, (id) => { close(); p.sym = id; if (isMilitary(id)) { p.fill = 'auto'; ensureMil().then(() => { upd(); drawProps(); }); } upd(); drawProps(); }, { fill: isAnim ? p.color : p.fill, allowCustom: false }), { wide: true }); }, 'btn small'),
          isAnim && p.sym ? btn('Dot only', () => { p.sym = ''; upd(); drawProps(); }, 'btn small') : null)),
        isAnim ? field('Colour', color(p.color, (v) => { p.color = v; placeBoxes(); })) : row(
          field('Fill', h('div', { class: 'row' }, color(p.fill === 'auto' ? '#80b0ff' : p.fill, (v) => { p.fill = v; }), isMilitary(p.sym) ? chk('Standard colours', p.fill === 'auto', (v) => { p.fill = v ? 'auto' : '#2a78d6'; }) : null)),
          field('Outline', color(p.stroke, (v) => { p.stroke = v; }))),
        !isAnim ? field('Rotation (°)', num(p.rot, { step: 5, onchange: (ev) => { p.rot = +ev.target.value; upd(); } })) : null,
        row(field('Label', text(p.label, { placeholder: 'optional caption', oninput: (ev) => { p.label = ev.target.value; upd(); } })), field('Size (pt)', num(p.size, { min: 4, max: 30, step: 0.5, onchange: (ev) => { p.size = +ev.target.value; upd(); } }))),
        isAnim ? h('p', { class: 'hint' }, 'Animates in the designer and in SVG export (open the SVG in a browser). PNG / PDF show a still frame.') : null);
    } else if (e.type === 'qr') {
      const u = text(p.url || '', { placeholder: 'empty = link to the current map view', onchange: (ev) => { p.url = ev.target.value.trim(); upd(); } });
      specific = h('div', null,
        field('Link or text in the QR code', u),
        h('div', { class: 'row wrap' }, btn('Use map view link', () => { p.url = mapViewURL(publicBase()); u.value = p.url; upd(); }, 'btn tiny'), btn('Published site', () => { p.url = publicBase(); u.value = p.url; upd(); }, 'btn tiny')),
        row(field('Caption', text(p.caption || '', { oninput: (ev) => { p.caption = ev.target.value; upd(); } })), field('Size (pt)', num(p.size, { min: 4, max: 20, step: 0.5, onchange: (ev) => { p.size = +ev.target.value; upd(); } }))),
        row(field('Colour', color(p.dark, (v) => { p.dark = v; })), field('Background', color(p.light, (v) => { p.light = v; }))),
        chk('GeoVision logo in the centre', p.logo, (v) => { p.logo = v; }),
        h('p', { class: 'hint' }, 'Readers scan it with a phone camera to open the interactive map. The map link needs your published site address (Map → Share map view).'));
    } else if (e.type === 'arrow') {
      specific = h('div', null,
        field('Shape', h('div', { class: 'seg seg-wrap' }, [['arrow', 'Block arrow'], ['line-arrow', 'Line arrow'], ['ellipse', 'Ellipse'], ['callout', 'Callout']].map(([v, lab]) => h('button', { type: 'button', class: p.kind === v ? 'active' : '', onclick: () => { p.kind = v; upd(); drawProps(); } }, lab)))),
        row(field('Colour', color(p.color, (v) => { p.color = v; })), field('Outline', color(p.stroke || '#1b2830', (v) => { p.stroke = v; }))),
        row(field('Rotation (°)', num(p.rot, { step: 15, onchange: (ev) => { p.rot = +ev.target.value; upd(); } })), field('Line width (mm)', num(p.width, { min: 0.1, max: 3, step: 0.1, onchange: (ev) => { p.width = +ev.target.value; upd(); } }))),
        chk('Filled', p.fill, (v) => { p.fill = v; }));
    } else if (e.type === 'line') {
      specific = h('div', null, row(field('Line colour', color(p.stroke, (v) => { p.stroke = v; })), field('Width (mm)', num(p.width, { min: 0.1, max: 5, step: 0.1, onchange: (ev) => { p.width = +ev.target.value; upd(); } }))),
        row(chk('Fill', !!p.fill, (v) => { p.fill = v ? '#f4f6f6' : ''; }), p.fill ? color(p.fill, (v) => { p.fill = v; }) : null));
    }
    return h('div', null, common, specific);
  }

  rebuild();
  refreshMapImages();
}

// ------------------------------------------------------------------ helpers used by the Report builder
/** Overview (locator) image of the current main-map view: basemap zoomed out + extent box. */
export async function renderOverviewImage(cssW = 420, cssH = 280, offset = -5, color = '#e8590c') {
  const c = map.getContainer();
  const corners = [[0, 0], [c.clientWidth, 0], [c.clientWidth, c.clientHeight], [0, c.clientHeight]].map(([x, y]) => map.unproject([x, y]).toArray());
  const r = await offscreenMap(cssW, cssH, 2, overviewStyle(), { center: map.getCenter().toArray(), zoom: Math.max(0, map.getZoom() + offset) }, (m) => ({ rect: corners.map((q) => { const p = m.project(q); return [p.x / cssW, p.y / cssH]; }) }));
  const img = await loadImg(r.data);
  const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
  const ctx = cv.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const pts = r.rect.map(([u, v]) => [u * cv.width, v * cv.height]);
  ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath();
  ctx.fillStyle = `${color}33`; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = color; ctx.stroke();
  ctx.strokeStyle = '#1b2830'; ctx.lineWidth = 2; ctx.strokeRect(1, 1, cv.width - 2, cv.height - 2);
  return cv.toDataURL('image/png');
}
/** The current Map Layout Designer page (or the default template) as a JPEG data URL. */
export async function renderLayoutImage(dpi = 110) {
  if (!L.elements) L.elements = defaultElements();
  const saved = { img: L.map.img, info: L.map.info, grat: L.map.grat, ovImg: L.ov.img, ovRect: L.ov.rect };
  try {
    const el = mapEl();
    if (el && !el.hidden) {
      const r = await renderMapFor(el, dpi / 96);
      Object.assign(L.map, { img: r.data, info: r.info, grat: r.grat });
      const ov = L.elements.find((x) => x.type === 'overview' && !x.hidden);
      if (ov) { const o = await renderOverviewFor(ov, dpi / 96).catch(() => null); if (o) Object.assign(L.ov, { img: o.data, rect: o.rect }); }
    }
    const cv = await toCanvas(pageOps(dpi / 25.4));
    return { url: cv.toDataURL('image/jpeg', 0.9), paper: `${L.paper} ${L.orient}` };
  } finally {
    Object.assign(L.map, { img: saved.img, info: saved.info, grat: saved.grat });
    Object.assign(L.ov, { img: saved.ovImg, rect: saved.ovRect });
  }
}

/** Quick screenshot of the current map view. */
export function exportMapImage() {
  try {
    const url = map.getCanvas().toDataURL('image/png');
    h('a', { href: url, download: `${slug(state.project.name)}_map.png` }).click();
  } catch (e) { toast(`Could not export the map image: ${e.message}`, 'error'); }
}
export { text };
