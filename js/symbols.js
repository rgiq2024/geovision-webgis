// Point-symbol library shared by the map (MapLibre icon images), the layer
// legend and the Map Layout Designer. Vector symbols are 24 × 24 SVG paths
// drawn on a canvas in the requested colours; military symbols (MIL-STD-2525 /
// APP-6) are drawn by milsymbol (MIT, loaded on demand); users can also upload
// their own PNG / SVG icon. Fill patterns (hatch, dots…) for polygons live here too.
import { LIBS } from './config.js';
import { loadScript } from './util.js';

// [id, name, group, path, evenodd]
const RAW = [
  ['circle', 'Circle', 'Shapes', 'M21 12a9 9 0 1 1-18 0a9 9 0 1 1 18 0z'],
  ['square', 'Square', 'Shapes', 'M4 4h16v16H4z'],
  ['triangle', 'Triangle', 'Shapes', 'M12 3l9.5 17h-19z'],
  ['triangle-down', 'Triangle (down)', 'Shapes', 'M2.5 4h19L12 21z'],
  ['diamond', 'Diamond', 'Shapes', 'M12 2l10 10-10 10L2 12z'],
  ['pentagon', 'Pentagon', 'Shapes', 'M12 2.5l9.5 6.9-3.6 11.1H6.1L2.5 9.4z'],
  ['hexagon', 'Hexagon', 'Shapes', 'M12 2l8.7 5v10L12 22l-8.7-5V7z'],
  ['star', 'Star', 'Shapes', 'M12 2l2.9 6.6 7.1.7-5.4 4.7 1.6 7L12 17.3 5.8 21l1.6-7L2 9.3l7.1-.7z'],
  ['cross', 'Cross', 'Shapes', 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z'],
  ['x', 'X mark', 'Shapes', 'M5.6 3.5L12 9.9l6.4-6.4 2.1 2.1L14.1 12l6.4 6.4-2.1 2.1L12 14.1l-6.4 6.4-2.1-2.1L9.9 12 3.5 5.6z'],
  ['ring', 'Target ring', 'Shapes', 'M21 12a9 9 0 1 1-18 0a9 9 0 1 1 18 0zM16 12a4 4 0 1 0-8 0a4 4 0 1 0 8 0z', true],
  ['pin', 'Map pin', 'Shapes', 'M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zM12 6.2a2.8 2.8 0 1 1 0 5.6a2.8 2.8 0 1 1 0-5.6z', true],
  ['flag', 'Flag', 'Shapes', 'M5 2h2v20H5zM7 3h12l-3 4.5L19 12H7z'],
  ['arrow', 'Arrow (north)', 'Shapes', 'M12 2l8 9h-5v11H9V11H4z'],
  ['airplane', 'Aircraft', 'Transport', 'M12 1.5c.9 0 1.5.9 1.5 2.2V9l8 4.6v2.2l-8-2.3v5l2.6 2v1.8L12 21.4l-4.1 1v-1.8l2.6-2v-5l-8 2.3v-2.2l8-4.6V3.7c0-1.3.6-2.2 1.5-2.2z'],
  ['helicopter', 'Helicopter', 'Transport', 'M15 10a3 3.5 0 1 1-6 0a3 3.5 0 1 1 6 0zM11.3 13h1.4v7h-1.4zM9 19.6h6V21H9zM3.6 2.5l17.9 17.9-1.1 1.1L2.5 3.6zM20.4 2.5l1.1 1.1L3.6 21.5l-1.1-1.1z'],
  ['drone', 'Drone / UAV', 'Transport', 'M10 10h4v4h-4zM5 3a2.5 2.5 0 1 1 0 5a2.5 2.5 0 1 1 0-5zM19 3a2.5 2.5 0 1 1 0 5a2.5 2.5 0 1 1 0-5zM5 16a2.5 2.5 0 1 1 0 5a2.5 2.5 0 1 1 0-5zM19 16a2.5 2.5 0 1 1 0 5a2.5 2.5 0 1 1 0-5zM5.8 4.8l1-1 13.4 13.4-1 1zM17.2 3.8l1 1L4.8 18.2l-1-1z'],
  ['ship', 'Ship (top view)', 'Transport', 'M12 1.5c2.6 2.4 4 5.7 4 9.2V21a1.5 1.5 0 0 1-1.5 1.5h-5A1.5 1.5 0 0 1 8 21V10.7c0-3.5 1.4-6.8 4-9.2zM10 12h4v4h-4z', true],
  ['boat', 'Boat', 'Transport', 'M3 14h18l-3 6H6zM11 3h2v10h-2zM13 4l6 7h-6z'],
  ['anchor', 'Port / anchor', 'Transport', 'M11 2h2v3h-2zM12 4.5a2 2 0 1 1 0 4a2 2 0 1 1 0-4zM11 8h2v12.9c2.9-.4 5-2.3 5.6-4.9H17l2.5-3 2.5 3h-1.4c-.8 4-4.4 7-8.6 7s-7.8-3-8.6-7H2l2.5-3L7 16H5.4c.6 2.6 2.7 4.5 5.6 4.9z'],
  ['car', 'Car', 'Transport', 'M3 13l2-5h11l3 5h2v4h-1.6a2.5 2.5 0 0 1-4.8 0H8.4a2.5 2.5 0 0 1-4.8 0H3zM6.5 9.5L5.6 12H10V9.5zM11.5 9.5V12h5.6l-1.5-2.5z', true],
  ['truck', 'Truck', 'Transport', 'M2 6h12v9h1V9h4l3 4v4h-1.6a2.5 2.5 0 0 1-4.8 0H8.4a2.5 2.5 0 0 1-4.8 0H2z'],
  ['bus', 'Bus', 'Transport', 'M4 4h16a1 1 0 0 1 1 1v12h-2.2a2 2 0 0 1-3.6 0H8.8a2 2 0 0 1-3.6 0H3V5a1 1 0 0 1 1-1zM5 6v5h14V6z', true],
  ['train', 'Train', 'Transport', 'M7 2h10a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3l2 3h-2.5l-2-3h-5l-2 3H5l2-3a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3zM6.5 5v5h11V5z', true],
  ['tank', 'Tank / armour', 'Transport', 'M2 14h20v3a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3zM5 10h11l2 3H4zM10 7h4v3h-4zM14 8h8v1.4h-8z'],
  ['fuel', 'Fuel station', 'Transport', 'M4 3h10v18H4zM6 5v5h6V5zM14 7h1.5l3.5 3.5V19a1.5 1.5 0 0 1-3 0v-4h-2v-1.5h3.5V19h.1v-8l-2.6-2.6H14z', true],
  ['building', 'Building', 'Places', 'M4 22V3h11v5h5v14zM7 6v2h2V6zM11 6v2h2V6zM7 10v2h2v-2zM11 10v2h2v-2zM16 10v2h2v-2zM7 14v2h2v-2zM11 14v2h2v-2zM16 14v2h2v-2zM10 18v4h3v-4z', true],
  ['house', 'House', 'Places', 'M12 3l10 9h-3v9h-5v-6h-4v6H5v-9H2z'],
  ['factory', 'Factory', 'Places', 'M2 21V10l6 4v-4l6 4V3h3v6h2V3h3v18z'],
  ['hospital', 'Hospital', 'Places', 'M3 3h18v18H3zM10 6v4H6v4h4v4h4v-4h4v-4h-4V6z', true],
  ['school', 'School', 'Places', 'M12 3l11 6-11 6L1 9zM5 12v5c0 1.7 3.1 3.5 7 3.5s7-1.8 7-3.5v-5l-7 3.8z'],
  ['person', 'Person', 'Places', 'M12 2a3 3 0 1 1 0 6a3 3 0 1 1 0-6zM8 9h8l1 7h-2.5l-.5 6h-4l-.5-6H7z'],
  ['tower', 'Tower / antenna', 'Places', 'M11 8h2l4 14h-2.2l-.8-3h-4l-.8 3H7zM10.6 17h2.8L12 12zM12 2a3 3 0 1 1 0 6a3 3 0 1 1 0-6z', true],
  ['tank-storage', 'Storage tank', 'Places', 'M4 7c0-2 3.6-3 8-3s8 1 8 3v11c0 2-3.6 3-8 3s-8-1-8-3z'],
  ['turbine', 'Wind turbine', 'Places', 'M11.3 10h1.4l.8 12h-3zM12 9.5l-.9-8h1.8zM12.6 10.5l7 3.8-.8 1.4zM11.4 10.5l-6.2 5.2-.8-1.4zM13.4 10a1.4 1.4 0 1 1-2.8 0a1.4 1.4 0 1 1 2.8 0z'],
  ['bolt', 'Power', 'Places', 'M13 2L4 14h6l-1 8 9-12h-6z'],
  ['camera', 'Camera / CCTV', 'Places', 'M3 7h4l2-3h6l2 3h4v13H3zM12 10.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7z', true],
  ['info', 'Information', 'Places', 'M21 12a9 9 0 1 1-18 0a9 9 0 1 1 18 0zM11 10v7h2v-7zM11 6.5v2h2v-2z', true],
  ['warning', 'Warning', 'Nature & hazards', 'M12 2l11 19H1zM11 9v6h2V9zM11 17v2h2v-2z', true],
  ['fire', 'Fire', 'Nature & hazards', 'M12 2c1 4 5 5.5 5 11a5 5 0 0 1-10 0c0-2.6 1.4-4 2.4-5 .3 1.8 1 2.8 2 3.2C11 8.5 11 5 12 2z'],
  ['drop', 'Water', 'Nature & hazards', 'M12 2s7 7.6 7 12.5a7 7 0 0 1-14 0C5 9.6 12 2 12 2z'],
  ['tree', 'Tree', 'Nature & hazards', 'M12 2c3.3 0 6 2.6 6 5.8 0 .5-.1.9-.2 1.4 1.4.9 2.2 2.4 2.2 4 0 2.7-2.3 4.8-5 4.8h-2v4h-2v-4H9c-2.7 0-5-2.1-5-4.8 0-1.6.8-3.1 2.2-4-.1-.5-.2-.9-.2-1.4C6 4.6 8.7 2 12 2z'],
  ['pine', 'Conifer', 'Nature & hazards', 'M12 1l5 7h-2.5l4.5 6h-3l4 6H13v3h-2v-3H4l4-6H5l4.5-6H7z'],
  ['mountain', 'Mountain / peak', 'Nature & hazards', 'M1 20L9 6l4 7 3-4 7 11z'],
  ['quake', 'Earthquake', 'Nature & hazards', 'M2 11h4l2-5 3 12 3-9 2 4h6v2h-7.2l-.7-1.5-3.1 9.3L8 10.9 7.4 13H2z'],
];
export const SYMBOLS = RAW.map(([id, name, group, d, eo]) => ({ id, name, group, d, eo: !!eo }));

// Military symbols — SIDCs (MIL-STD-2525C letter codes) rendered by milsymbol.
export const MILITARY = [
  ['SFGPUCI---*****', 'Friendly infantry'], ['SFGPUCIZ--*****', 'Friendly mech. infantry'], ['SFGPUCA---*****', 'Friendly armour'],
  ['SFGPUCF---*****', 'Friendly artillery'], ['SFGPUCR---*****', 'Friendly reconnaissance'], ['SFGPUCE---*****', 'Friendly engineer'],
  ['SFGPUCD---*****', 'Friendly air defence'], ['SFGPUSM---*****', 'Friendly medical'], ['SFGPUUS---*****', 'Friendly signal'],
  ['SFGPUCI--A*****', 'Friendly HQ (infantry)'], ['SFAPMF----*****', 'Friendly fixed-wing aircraft'], ['SFAPMH----*****', 'Friendly helicopter'],
  ['SFAPMFQ---*****', 'Friendly UAV'], ['SFSPCL----*****', 'Friendly surface combatant'], ['SFUPS-----*****', 'Friendly submarine'],
  ['SHGPUCI---*****', 'Hostile infantry'], ['SHGPUCA---*****', 'Hostile armour'], ['SHGPUCF---*****', 'Hostile artillery'],
  ['SHAPMF----*****', 'Hostile aircraft'], ['SHAPMH----*****', 'Hostile helicopter'], ['SHSPCL----*****', 'Hostile ship'],
  ['SNGPUCI---*****', 'Neutral infantry'], ['SUGPUCI---*****', 'Unknown ground unit'], ['SUAP------*****', 'Unknown air track'],
  ['SUSP------*****', 'Unknown surface track'], ['SFGPEVAT--*****', 'Friendly tank (equipment)'], ['SHGPEVAT--*****', 'Hostile tank (equipment)'],
].map(([sidc, name]) => ({ id: `mil:${sidc}`, name, group: 'Military (APP-6 / 2525)', sidc }));

export const SYMBOL_GROUPS = ['Shapes', 'Transport', 'Places', 'Nature & hazards', 'Military (APP-6 / 2525)'];
export const allSymbols = () => [...SYMBOLS, ...MILITARY];
export const symbolById = (id) => SYMBOLS.find((s) => s.id === id) || MILITARY.find((s) => s.id === id) || (id?.startsWith('mil:') ? { id, name: id.slice(4), group: 'Military (APP-6 / 2525)', sidc: id.slice(4) } : null);
export const isMilitary = (id) => String(id || '').startsWith('mil:');
export const milReady = () => !!window.ms;
export async function ensureMil() { if (!window.ms) await loadScript(LIBS.milsymbol); }

// ------------------------------------------------------------------ rendering
const paths = new Map();
const path2d = (d) => { if (!paths.has(d)) paths.set(d, new Path2D(d)); return paths.get(d); };
const customImgs = new Map(); // dataURL → HTMLImageElement (decoded)

/** Draw a symbol into a new canvas of S × S device pixels. Returns null if not drawable yet. */
export function symbolCanvas(id, { fill = '#e8590c', stroke = '#1b2830', strokeW = 1.2, S = 48, milFrame = true, custom = null } = {}) {
  const cv = document.createElement('canvas'); cv.width = S; cv.height = S;
  const ctx = cv.getContext('2d');
  if (id === 'custom') {
    const img = custom && customImgs.get(custom);
    if (!img) { if (custom) preloadCustom(custom); return null; }
    const k = Math.min(S / img.width, S / img.height);
    ctx.drawImage(img, (S - img.width * k) / 2, (S - img.height * k) / 2, img.width * k, img.height * k);
    return cv;
  }
  if (isMilitary(id)) {
    if (!window.ms) return null;
    const opt = { size: 40, frame: milFrame, outlineWidth: 2, outlineColor: '#ffffff' };
    if (fill && fill !== 'auto' && fill !== 'none') opt.fillColor = fill;
    const sym = new window.ms.Symbol(id.slice(4).replace(/\*/g, '-'), opt);
    const src = sym.asCanvas(2);
    const k = Math.min(S / src.width, S / src.height);
    ctx.drawImage(src, (S - src.width * k) / 2, (S - src.height * k) / 2, src.width * k, src.height * k);
    return cv;
  }
  const sym = symbolById(id) || SYMBOLS[0];
  const sw = stroke && stroke !== 'none' ? strokeW : 0;
  const k = (S - sw * 2 * (S / 24) - 2) / 24;
  ctx.translate(S / 2 - 12 * k, S / 2 - 12 * k); ctx.scale(k, k);
  const p = path2d(sym.d);
  if (fill && fill !== 'none') { ctx.fillStyle = fill; ctx.fill(p, sym.eo ? 'evenodd' : 'nonzero'); }
  if (sw) { ctx.lineJoin = 'round'; ctx.strokeStyle = stroke; ctx.lineWidth = sw * (24 / S) * 2; ctx.stroke(p); }
  return cv;
}
export function preloadCustom(url) {
  if (!url || customImgs.has(url)) return Promise.resolve();
  return new Promise((res) => { const i = new Image(); i.onload = () => { customImgs.set(url, i); res(); }; i.onerror = () => res(); i.src = url; });
}
/** Data URL of a symbol (legend swatches, layout, pickers). */
const urlCache = new Map();
export function symbolDataURL(id, opts = {}) {
  const key = JSON.stringify([id, opts.fill, opts.stroke, opts.S || 48, opts.custom?.length]);
  if (urlCache.has(key)) return urlCache.get(key);
  const cv = symbolCanvas(id, opts);
  if (!cv) return null;
  const u = cv.toDataURL('image/png');
  if (urlCache.size > 400) urlCache.clear();
  urlCache.set(key, u);
  return u;
}

// ------------------------------------------------------------------ MapLibre images
// Names encode everything needed to regenerate the image (after basemap / style changes).
export const iconName = (id, fill, stroke, size, customKey = '') => `gvs~${id}~${fill || 'none'}~${stroke || 'none'}~${Math.round(size * 2)}~${customKey}`;
export const patternName = (pat, color, bg = 'none') => `gvp~${pat}~${color}~${bg}`;
export const customStore = new Map(); // customKey → dataURL

/** Build the canvas + MapLibre image options for an encoded image name (null if not drawable yet). */
export function makeImage(name) {
  if (name.startsWith('gvs~')) {
    const [, id, fill, stroke, S, ck] = name.split('~');
    const cv = symbolCanvas(id, { fill, stroke, S: +S || 48, custom: customStore.get(ck) });
    return cv ? { cv, opts: { pixelRatio: 2 } } : null;
  }
  if (name.startsWith('gvb~')) { // stretchable label background box
    const [, fill, border, rad] = name.split('~');
    const S = 40, r = Math.min(14, (+rad || 4) * 2);
    const cv = document.createElement('canvas'); cv.width = S; cv.height = S;
    const c = cv.getContext('2d');
    c.beginPath(); c.roundRect(2, 2, S - 4, S - 4, r);
    if (fill !== 'none') { c.fillStyle = fill; c.fill(); }
    if (border !== 'none') { c.strokeStyle = border; c.lineWidth = 2.5; c.stroke(); }
    return { cv, opts: { pixelRatio: 2, stretchX: [[r + 2, S - r - 2]], stretchY: [[r + 2, S - r - 2]], content: [r / 2 + 3, r / 2 + 3, S - r / 2 - 3, S - r / 2 - 3] } };
  }
  if (name.startsWith('gvp~')) {
    const [, pat, color, bg] = name.split('~');
    return { cv: patternCanvas(pat, color, bg), opts: { pixelRatio: 2 } };
  }
  return null;
}
export function addIconImage(m, name) {
  if (m.hasImage(name)) return true;
  const r = makeImage(name);
  if (!r) return false;
  m.addImage(name, r.cv.getContext('2d').getImageData(0, 0, r.cv.width, r.cv.height), r.opts);
  return true;
}
/** All GeoVision images referenced by a style, as data URLs (for published story maps). */
export function styleImages(style) {
  const names = new Set();
  const walk = (v) => { if (typeof v === 'string') { if (/^gv[spb]~/.test(v)) names.add(v); } else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  for (const l of style.layers || []) { walk(l.layout); walk(l.paint); }
  const out = {};
  for (const n of names) { const r = makeImage(n); if (r) out[n] = { url: r.cv.toDataURL('image/png'), opts: r.opts }; }
  return out;
}

export const PATTERNS = [
  { value: 'solid', label: 'Solid' }, { value: 'hatch', label: 'Diagonal hatch ////' }, { value: 'back', label: 'Back hatch \\\\\\\\' },
  { value: 'cross', label: 'Cross hatch' }, { value: 'horizontal', label: 'Horizontal lines' }, { value: 'vertical', label: 'Vertical lines' },
  { value: 'grid', label: 'Grid' }, { value: 'dots', label: 'Dots' }, { value: 'zigzag', label: 'Zigzag' },
];
export function patternCanvas(pat, color, bg = 'none') {
  const S = 24;
  const cv = document.createElement('canvas'); cv.width = S; cv.height = S;
  const c = cv.getContext('2d');
  if (bg && bg !== 'none') { c.fillStyle = bg; c.fillRect(0, 0, S, S); }
  c.strokeStyle = color; c.fillStyle = color; c.lineWidth = 2.2; c.lineCap = 'square';
  const line = (x1, y1, x2, y2) => { c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); };
  if (pat === 'hatch' || pat === 'cross') { line(-2, S + 2, S + 2, -2); line(-2, 2, 2, -2); line(S - 2, S + 2, S + 2, S - 2); }
  if (pat === 'back' || pat === 'cross') { line(-2, -2, S + 2, S + 2); line(S - 2, -2, S + 2, 2); line(-2, S - 2, 2, S + 2); }
  if (pat === 'horizontal' || pat === 'grid') line(0, S / 2, S, S / 2);
  if (pat === 'vertical' || pat === 'grid') line(S / 2, 0, S / 2, S);
  if (pat === 'dots') { for (const [x, y] of [[6, 6], [18, 18]]) { c.beginPath(); c.arc(x, y, 2.6, 0, Math.PI * 2); c.fill(); } }
  if (pat === 'zigzag') { c.beginPath(); c.moveTo(0, 16); c.lineTo(6, 8); c.lineTo(12, 16); c.lineTo(18, 8); c.lineTo(24, 16); c.stroke(); }
  return cv;
}
export function patternDataURL(pat, color, bg) { return patternCanvas(pat, color, bg).toDataURL(); }

/** Install a styleimagemissing handler so symbol / pattern images survive style rebuilds. */
export function installImageProvider(m) {
  m.on('styleimagemissing', (e) => {
    if (!/^gv[spb]~/.test(e.id)) return;
    if (addIconImage(m, e.id)) return;
    if (e.id.includes('~mil:')) ensureMil().then(() => { if (!m.hasImage(e.id)) addIconImage(m, e.id); m.triggerRepaint(); }).catch(() => {});
    else { const ck = e.id.split('~')[5]; const u = customStore.get(ck); if (u) preloadCustom(u).then(() => { if (!m.hasImage(e.id)) addIconImage(m, e.id); m.triggerRepaint(); }); }
  });
}

// ------------------------------------------------------------------ picker UI
/** A compact symbol picker: grid of symbols grouped, returns an element. */
export function symbolPicker(h, current, onPick, { fill = '#2a78d6', allowNone = true, allowCustom = true, onCustom = null } = {}) {
  const wrap = h('div', { class: 'sym-picker' });
  const draw = (group) => {
    wrap.textContent = '';
    const tabs = h('div', { class: 'sym-tabs' }, [...(allowNone ? ['Basic'] : []), ...SYMBOL_GROUPS].map((g) => h('button', { type: 'button', class: g === group ? 'active' : '', onclick: () => { draw(g); if (g.startsWith('Military')) ensureMil().then(() => draw(g)).catch(() => {}); } }, g.replace(' (APP-6 / 2525)', ''))));
    const list = group === 'Basic' ? [] : allSymbols().filter((s) => s.group === group);
    const grid = h('div', { class: 'sym-grid' },
      group === 'Basic' && allowNone ? h('button', { type: 'button', class: `sym-cell ${!current ? 'on' : ''}`, title: 'Simple circle (default)', onclick: () => onPick('') }, h('span', { class: 'sym-dot', style: { background: fill } }), h('small', null, 'Circle')) : null,
      group === 'Basic' ? SYMBOLS.filter((s) => s.group === 'Shapes').slice(0, 7).map((s) => cell(s)) : null,
      list.map((s) => cell(s)),
      group.startsWith('Military') && !window.ms ? h('p', { class: 'hint' }, 'Loading military symbols…') : null,
      group.startsWith('Military') ? h('button', { type: 'button', class: 'sym-cell', title: 'Any SIDC code', onclick: () => { const v = window.prompt('SIDC code (MIL-STD-2525 / APP-6, letter or number format):', 'SFGPUCI-----'); if (v) ensureMil().then(() => onPick(`mil:${v.trim().toUpperCase()}`)); } }, h('b', null, 'SIDC'), h('small', null, 'Custom code')) : null,
      allowCustom && group === 'Basic' ? h('button', { type: 'button', class: 'sym-cell', title: 'Upload your own PNG / SVG icon', onclick: () => onCustom?.() }, h('b', null, '⇪'), h('small', null, 'Upload icon')) : null);
    wrap.append(tabs, grid);
  };
  function cell(s) {
    const u = symbolDataURL(s.id, { fill: s.sidc ? 'auto' : fill, stroke: '#1b2830', S: 40 });
    return h('button', { type: 'button', class: `sym-cell ${current === s.id ? 'on' : ''}`, title: s.name, onclick: () => onPick(s.id) },
      u ? h('img', { src: u, alt: '' }) : h('span', { class: 'sym-dot' }), h('small', null, s.name));
  }
  const g0 = current ? (symbolById(current)?.group || 'Basic') : 'Basic';
  draw(g0 === 'Shapes' ? 'Shapes' : g0);
  if (isMilitary(current)) ensureMil().then(() => draw(g0)).catch(() => {});
  return wrap;
}
