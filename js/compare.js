// Compare tools: swipe (vertical / horizontal), side-by-side and spyglass
// comparison of any two sets of layers (imagery, rasters, vectors) and
// basemaps. Two synchronised maps are laid over the main map.
import { installImageProvider } from './symbols.js';
import { map, state, getBasemaps, basemapById } from './map.js';
import { h, bus, toast, setKids } from './util.js';
import { openPanel, closePanel, field, select, btn, helpBlock, section } from './ui.js';
import { svg, P } from './icons.js';

const C = { mode: 'swipe', left: { layers: [], basemap: '' }, right: { layers: [], basemap: '' }, pos: 50, lens: 140, active: false };
let wrap = null, A = null, B = null, syncing = false, handle = null;

const LAYER_SUBS = ['fill', 'line', 'flow', 'anim', 'circle', 'icon', 'extrude', 'label', 'hl-fill', 'hl-line', 'hl-circle', 'raster', 'hillshade'];
function styleFor(side) {
  const st = map.getStyle();
  const want = new Set(side.layers);
  st.layers = st.layers.filter((l) => !/^ov-(sketch|measure|footprints)/.test(l.id));
  for (const l of st.layers) {
    const owner = state.layers.find((x) => l.id.startsWith(`${x.id}-`) && LAYER_SUBS.includes(l.id.slice(x.id.length + 1)));
    if (!owner) continue;
    l.layout = { ...(l.layout || {}), visibility: want.has(owner.id) && !l.id.endsWith('-label') ? 'visible' : (l.id.endsWith('-label') && want.has(owner.id) && owner.label?.field ? 'visible' : 'none') };
  }
  // basemap for this side
  const bm = basemapById(side.basemap || state.basemap);
  st.layers = st.layers.filter((l) => !/^basemap/.test(l.id));
  for (const k of Object.keys(st.sources)) if (/^basemap/.test(k)) delete st.sources[k];
  const bg = st.layers.find((l) => l.id === 'background');
  if (bg) bg.paint = { ...(bg.paint || {}), 'background-color': bm?.background || (bm?.tiles ? '#0b1317' : '#dde5e8') };
  const insertAt = st.layers.findIndex((l) => l.id !== 'background');
  const add = [];
  if (bm?.tiles) { st.sources.basemap = { type: 'raster', tiles: bm.tiles, tileSize: bm.tileSize || 256, maxzoom: bm.maxzoom || 19, attribution: bm.attribution }; add.push({ id: 'basemap', type: 'raster', source: 'basemap' }); }
  (bm?.overlay || []).forEach((u, i) => { st.sources[`basemap-ref${i}`] = { type: 'raster', tiles: [u], tileSize: 256, maxzoom: bm.maxzoom || 19 }; add.push({ id: `basemap-ref${i}`, type: 'raster', source: `basemap-ref${i}` }); });
  st.layers.splice(insertAt < 0 ? st.layers.length : insertAt, 0, ...add);
  delete st.terrain;
  return st;
}
const camera = (m) => ({ center: m.getCenter(), zoom: m.getZoom(), bearing: m.getBearing(), pitch: m.getPitch() });
function link(src, dst) {
  src.on('move', () => {
    if (syncing) return;
    syncing = true;
    dst.jumpTo(camera(src));
    map.jumpTo(camera(src));
    syncing = false;
  });
}
const sideLabel = (side) => {
  const names = side.layers.map((id) => state.layers.find((l) => l.id === id)?.name).filter(Boolean);
  const bm = basemapById(side.basemap || state.basemap)?.name;
  return names.length ? names.join(' + ') : bm || 'Basemap';
};

function layout() {
  if (!wrap) return;
  wrap.className = `cmp-wrap cmp-${C.mode}`;
  const bEl = B.getContainer();
  bEl.style.clipPath = '';
  handle.hidden = !(C.mode === 'swipe' || C.mode === 'swipe-h');
  if (C.mode === 'swipe') { bEl.style.clipPath = `inset(0 0 0 ${C.pos}%)`; handle.style.left = `${C.pos}%`; handle.style.top = ''; }
  else if (C.mode === 'swipe-h') { bEl.style.clipPath = `inset(${C.pos}% 0 0 0)`; handle.style.top = `${C.pos}%`; handle.style.left = ''; }
  else if (C.mode === 'lens') bEl.style.clipPath = 'circle(0px at -100px -100px)';
  wrap.querySelector('.cmp-tag.l').textContent = `◀ ${sideLabel(C.left)}`;
  wrap.querySelector('.cmp-tag.r').textContent = `${sideLabel(C.right)} ▶`;
  requestAnimationFrame(() => { A.resize(); B.resize(); });
}
function start() {
  stop(true);
  C.active = true;
  wrap = h('div', { class: `cmp-wrap cmp-${C.mode}` });
  const aEl = h('div', { class: 'cmp-map a' }), bEl = h('div', { class: 'cmp-map b' });
  handle = h('div', { class: 'cmp-handle', role: 'slider', 'aria-label': 'Swipe position', tabindex: '0', 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('span', { html: svg('<path d="M9 6l-6 6 6 6M15 6l6 6-6 6"/>', 16) }));
  wrap.append(aEl, bEl, handle, h('span', { class: 'cmp-tag l' }), h('span', { class: 'cmp-tag r' }),
    h('button', { type: 'button', class: 'cmp-close', onclick: () => stop(), title: 'Close compare (Esc)' }, '✕ Close compare'));
  document.querySelector('.map-col').append(wrap);
  const cam = camera(map);
  A = new maplibregl.Map({ container: aEl, style: styleFor(C.left), ...cam, attributionControl: false, fadeDuration: 0 });
  B = new maplibregl.Map({ container: bEl, style: styleFor(C.right), ...cam, attributionControl: { compact: true }, fadeDuration: 0 });
  installImageProvider(A); installImageProvider(B);
  A.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
  link(A, B); link(B, A);
  // swipe handle
  const drag = (ev) => {
    const r = wrap.getBoundingClientRect();
    C.pos = Math.max(0, Math.min(100, C.mode === 'swipe-h' ? ((ev.clientY - r.top) / r.height) * 100 : ((ev.clientX - r.left) / r.width) * 100));
    layout();
  };
  handle.addEventListener('pointerdown', (ev) => {
    ev.preventDefault(); handle.setPointerCapture(ev.pointerId);
    const mv = (m) => drag(m);
    const up = () => { handle.removeEventListener('pointermove', mv); handle.removeEventListener('pointerup', up); };
    handle.addEventListener('pointermove', mv); handle.addEventListener('pointerup', up);
  });
  handle.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { C.pos = Math.max(0, C.pos - 2); layout(); } if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { C.pos = Math.min(100, C.pos + 2); layout(); } });
  // spyglass
  wrap.addEventListener('pointermove', (e) => {
    if (C.mode !== 'lens') return;
    const r = wrap.getBoundingClientRect();
    B.getContainer().style.clipPath = `circle(${C.lens}px at ${e.clientX - r.left}px ${e.clientY - r.top}px)`;
  });
  wrap.addEventListener('wheel', (e) => { if (C.mode === 'lens' && e.shiftKey) { e.preventDefault(); C.lens = Math.max(40, Math.min(400, C.lens - e.deltaY * 0.3)); } }, { passive: false });
  layout();
  document.addEventListener('keydown', onKey);
}
function onKey(e) { if (e.key === 'Escape' && C.active && !document.querySelector('.modal-wrap')) stop(); }
export function stop(silent) {
  if (!C.active && !wrap) return;
  A?.remove(); B?.remove(); A = B = null;
  wrap?.remove(); wrap = null;
  C.active = false;
  document.removeEventListener('keydown', onKey);
  if (!silent) renderPanel();
}
function refresh() {
  if (!C.active) return;
  A.setStyle(styleFor(C.left)); B.setStyle(styleFor(C.right));
  layout();
}
bus.on('layers', () => { if (C.active) refresh(); });

// ------------------------------------------------------------------ panel
let body = null;
function defaults() {
  const ls = state.layers.filter((l) => l.kind === 'raster' || l.kind === 'tiles');
  const pool = ls.length >= 2 ? ls : state.layers;
  if (!C.left.layers.length && !C.right.layers.length) {
    if (pool.length >= 2) { C.right.layers = [pool[0].id]; C.left.layers = [pool[1].id]; }
    else if (pool.length === 1) { C.right.layers = [pool[0].id]; C.left.layers = []; }
  }
  C.left.layers = C.left.layers.filter((id) => state.layers.some((l) => l.id === id));
  C.right.layers = C.right.layers.filter((id) => state.layers.some((l) => l.id === id));
  if (!C.left.basemap) C.left.basemap = state.basemap;
  if (!C.right.basemap) C.right.basemap = state.basemap;
}
function sideEditor(side, title) {
  const bms = getBasemaps().map((b) => ({ value: b.id, label: b.name, group: b.group }));
  return section(title,
    field('Basemap', select(bms, side.basemap, (v) => { side.basemap = v; refresh(); })),
    h('div', { class: 'cmp-layer-list' }, state.layers.length ? state.layers.map((l) => h('label', { class: 'check small' },
      h('input', { type: 'checkbox', checked: side.layers.includes(l.id), onchange: (e) => { side.layers = e.target.checked ? [...side.layers, l.id] : side.layers.filter((x) => x !== l.id); refresh(); } }),
      h('span', { class: 'ellipsis' }, l.name), l.meta?.acquisition ? h('small', { class: 'muted' }, ` ${String(l.meta.acquisition).slice(0, 10)}`) : null)) : h('p', { class: 'hint' }, 'No layers loaded — compare two basemaps, or add imagery first.')));
}
function renderPanel() {
  if (!body) return;
  defaults();
  const modes = [['swipe', 'Swipe ↔', 'swipeV'], ['swipe-h', 'Swipe ↕', 'swipeH'], ['side', 'Side by side', 'side'], ['lens', 'Spyglass', 'lens']];
  setKids(body,
    helpBlock({ description: 'Compare two sets of layers — e.g. images from two dates, an index result against true colour, or two vector datasets — with a swipe bar, two synchronised maps, or a spyglass lens that follows the cursor.', limits: 'Both sides show the same map position; panning either side moves both. Hold Shift and scroll to resize the spyglass.' }),
    h('div', { class: 'cmp-modes' }, modes.map(([m, lab, ic]) => h('button', { type: 'button', class: `cmp-mode ${C.mode === m ? 'active' : ''}`, onclick: () => { C.mode = m; if (C.active) layout(); renderPanel(); }, html: `${MODE_ICONS[ic]}<span>${lab}</span>` }))),
    sideEditor(C.left, C.mode === 'swipe-h' ? 'Top' : 'Left'),
    sideEditor(C.right, C.mode === 'swipe-h' ? 'Bottom' : C.mode === 'lens' ? 'Inside the spyglass' : 'Right'),
    h('div', { class: 'row wrap' },
      btn(C.active ? 'Update compare' : 'Start compare', () => { if (C.active) refresh(); else start(); renderPanel(); }, 'btn primary'),
      btn('Swap sides', () => { [C.left, C.right] = [C.right, C.left]; refresh(); renderPanel(); }, 'btn'),
      C.active ? btn('Stop', () => stop(), 'btn') : null));
}
const MODE_ICONS = {
  swipeV: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 2v20"/><path d="M15 12h3M6 12h3" opacity=".5"/>', 22),
  swipeH: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M1 12h22"/>', 22),
  side: svg('<rect x="2" y="5" width="9" height="14" rx="1.5"/><rect x="13" y="5" width="9" height="14" rx="1.5"/>', 22),
  lens: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="13" cy="12" r="4.5"/>', 22),
};
export function openCompare(mode) {
  if (mode) C.mode = mode;
  body = h('div', { class: 'cmp-panel' });
  const mine = body;
  renderPanel();
  openPanel('Compare', body, { onClose: () => { if (body === mine) body = null; } });
  if (!state.layers.length && !mode) toast('Tip: you can compare two basemaps even without layers.', 'info');
}
export const compareActive = () => C.active;


/** Open compare with given layer ids on each side (used by the Wayback browser). */
export function compareLayers(left, right, mode = 'swipe') {
  C.left.layers = left; C.right.layers = right; C.mode = mode;
  openCompare(mode);
  start();
  renderPanel();
}
bus.on('compare-layers', ({ left, right }) => compareLayers(left, right));
