// Imagery timeline ("historical imagery"): put images from several dates in
// order and play them back with a cross-fade, or scrub with a slider.
// Frames can be your own raster / tile layers (e.g. 2002, 2003, 2024 images),
// Esri World Imagery Wayback releases (2014 →), or NASA GIBS MODIS / VIIRS
// daily true colour (2000 →). A WebM video of the animation can be recorded.
import { map, state } from './map.js';
import { h, bus, toast, setKids, download, slug } from './util.js';
import { openPanel, field, select, btn, num, text, section, helpBlock } from './ui.js';
import { getLayer } from './layers.js';
import { svg } from './icons.js';
import { loadWayback } from './wayback.js';

const GIBS_PRODUCTS = [
  { value: 'MODIS_Terra_CorrectedReflectance_TrueColor', label: 'MODIS Terra true colour (2000 →, 250 m)', from: 2000, level: 9 },
  { value: 'MODIS_Aqua_CorrectedReflectance_TrueColor', label: 'MODIS Aqua true colour (2002 →, 250 m)', from: 2002, level: 9 },
  { value: 'VIIRS_SNPP_CorrectedReflectance_TrueColor', label: 'VIIRS SNPP true colour (2016 →, 250 m)', from: 2016, level: 9 },
  { value: 'MODIS_Terra_CorrectedReflectance_Bands721', label: 'MODIS Terra false colour 7-2-1 (2000 →)', from: 2000, level: 9 },
  { value: 'MODIS_Terra_NDVI_8Day', label: 'MODIS Terra NDVI 8-day (2000 →)', from: 2000, level: 9, ext: 'png' },
];

export const T = { frames: [], pos: 0, playing: false, speed: 1.6, loop: true, fade: true, hold: 0.35, active: false };
let raf = 0, last = 0, bar = null, stamp = null, body = null, saved = new Map();
let wayback = null;
const loadWaybackCached = async () => (wayback = await loadWayback());

// ------------------------------------------------------------------ helpers
export function dateOfLayer(l) {
  const a = l.meta?.acquisition || l.meta?.datetime || l.meta?.date;
  if (a) return String(a).slice(0, 10);
  const m = String(l.name).match(/(19|20)\d{2}(?:[-_./](0[1-9]|1[0-2]))?(?:[-_./](0[1-9]|[12]\d|3[01]))?/);
  return m ? m[0].replace(/[_./]/g, '-') : '';
}
const isFrameLayer = (l) => l.kind === 'raster' || l.kind === 'tiles' || l.kind === 'vector';
const frameKey = (f) => (f.type === 'layer' ? `L:${f.layerId}` : `T:${f.tiles[0]}`);
function sortFrames() { T.frames.sort((a, b) => String(a.date).localeCompare(String(b.date))); }
function firstUserLayerId() {
  const ls = map.getStyle().layers;
  return ls.find((l) => l.id !== 'background' && !/^basemap/.test(l.id) && !/^tl-/.test(l.id))?.id;
}
function subLayers(l) {
  if (!l) return [];
  if (l.kind === 'vector') return ['fill', 'line', 'circle', 'extrude', 'label'].map((s) => `${l.id}-${s}`).filter((id) => map.getLayer(id));
  return [`${l.id}-raster`].filter((id) => map.getLayer(id));
}
function setAlpha(f, a) {
  const vis = a > 0.001 || f.preload ? 'visible' : 'none';
  if (f.type === 'tiles') {
    const id = `tl-${f.uid}`;
    if (!map.getLayer(id)) return;
    map.setLayoutProperty(id, 'visibility', vis);
    map.setPaintProperty(id, 'raster-opacity', a);
    return;
  }
  const l = getLayer(f.layerId);
  if (!l) return;
  const o = (l.opacity ?? 1) * a;
  for (const id of subLayers(l)) {
    map.setLayoutProperty(id, 'visibility', id.endsWith('-label') && !l.label?.field ? 'none' : vis);
    const t = map.getLayer(id).type;
    if (t === 'raster') map.setPaintProperty(id, 'raster-opacity', o);
    else if (t === 'fill') map.setPaintProperty(id, 'fill-opacity', (l.style?.fillOpacity ?? 0.45) * o);
    else if (t === 'line') map.setPaintProperty(id, 'line-opacity', o);
    else if (t === 'circle') { map.setPaintProperty(id, 'circle-opacity', o); map.setPaintProperty(id, 'circle-stroke-opacity', o); }
    else if (t === 'fill-extrusion') map.setPaintProperty(id, 'fill-extrusion-opacity', (l.extrude?.opacity ?? 0.85) * o);
    else if (t === 'symbol') map.setPaintProperty(id, 'text-opacity', o);
  }
}
/** z-order: true when frame a is drawn above frame b. */
function above(a, b) {
  if (a.type === 'layer' && b.type === 'layer') return state.layers.findIndex((l) => l.id === a.layerId) < state.layers.findIndex((l) => l.id === b.layerId);
  if (a.type === 'layer') return true;
  if (b.type === 'layer') return false;
  return T.frames.indexOf(a) > T.frames.indexOf(b);
}

// ------------------------------------------------------------------ mount / render
function mount() {
  unmount(true);
  if (!T.frames.length) return;
  const before = firstUserLayerId();
  T.frames.forEach((f) => {
    f.uid = f.uid || Math.random().toString(36).slice(2, 8);
    if (f.type === 'tiles') {
      map.addSource(`tl-src-${f.uid}`, { type: 'raster', tiles: f.tiles, tileSize: 256, maxzoom: f.maxzoom || 19, attribution: f.attribution || '' });
      map.addLayer({ id: `tl-${f.uid}`, type: 'raster', source: `tl-src-${f.uid}`, layout: { visibility: 'none' }, paint: { 'raster-opacity': 0, 'raster-fade-duration': 0 } }, before);
    } else {
      const l = getLayer(f.layerId);
      if (l && !saved.has(l.id)) saved.set(l.id, { visible: l.visible });
    }
  });
  T.active = true;
  showBar();
  render();
}
function unmount(keepBar) {
  stopPlay();
  for (const l of [...map.getStyle().layers]) if (/^tl-/.test(l.id)) map.removeLayer(l.id);
  for (const s of Object.keys(map.getStyle().sources)) if (/^tl-src-/.test(s)) map.removeSource(s);
  // restore user layers to their normal state
  for (const [id, s] of saved) {
    const l = getLayer(id);
    if (!l) continue;
    for (const sid of subLayers(l)) map.setLayoutProperty(sid, 'visibility', s.visible && !(sid.endsWith('-label') && !l.label?.field) ? 'visible' : 'none');
    setAlphaRestore(l);
  }
  saved = new Map();
  T.active = false;
  if (!keepBar) { bar?.remove(); stamp?.remove(); bar = stamp = null; }
}
function setAlphaRestore(l) {
  const o = l.opacity ?? 1;
  for (const id of subLayers(l)) {
    const t = map.getLayer(id).type;
    if (t === 'raster') map.setPaintProperty(id, 'raster-opacity', o);
    else if (t === 'fill') map.setPaintProperty(id, 'fill-opacity', (l.style?.fillOpacity ?? 0.45) * o);
    else if (t === 'line') map.setPaintProperty(id, 'line-opacity', o);
    else if (t === 'circle') { map.setPaintProperty(id, 'circle-opacity', o); map.setPaintProperty(id, 'circle-stroke-opacity', o); }
    else if (t === 'fill-extrusion') map.setPaintProperty(id, 'fill-extrusion-opacity', (l.extrude?.opacity ?? 0.85) * o);
    else if (t === 'symbol') map.setPaintProperty(id, 'text-opacity', 1);
  }
}

const ease = (x) => x * x * (3 - 2 * x);
function render() {
  if (!T.active || !T.frames.length) return;
  const n = T.frames.length;
  const p = Math.max(0, Math.min(n - 1, T.pos));
  const i = Math.floor(p);
  let frac = p - i;
  if (!T.fade) frac = frac >= 0.999 ? 1 : 0;
  else frac = ease(Math.max(0, Math.min(1, (frac - T.hold) / (1 - T.hold))));
  const j = Math.min(n - 1, i + 1);
  T.frames.forEach((f, k) => {
    f.preload = k === j || k === i + 2;
    let a = 0;
    if (k === i || k === j) {
      if (i === j) a = 1;
      else {
        const top = above(T.frames[j], T.frames[i]) ? j : i;
        if (k === top) a = top === j ? frac : 1 - frac;
        else a = 1;
      }
    }
    setAlpha(f, a);
  });
  const cur = T.frames[frac < 0.5 ? i : j];
  if (stamp) {
    stamp.querySelector('.tl-stamp-date').textContent = cur.date || cur.label;
    stamp.querySelector('.tl-stamp-name').textContent = cur.label;
  }
  if (bar) {
    const s = bar.querySelector('.tl-slider');
    if (document.activeElement !== s) s.value = String(p);
    bar.style.setProperty('--tl-pct', `${n > 1 ? (p / (n - 1)) * 100 : 0}%`);
    bar.querySelectorAll('.tl-tick').forEach((t, k) => t.classList.toggle('on', k === (frac < 0.5 ? i : j)));
    bar.querySelector('.tl-play').innerHTML = T.playing ? svg('<path d="M8 5v14M16 5v14"/>', 18) : svg('<path d="M7 4.5v15l12-7.5z"/>', 18);
  }
}

// ------------------------------------------------------------------ playback
function tick(t) {
  if (!T.playing) return;
  const dt = last ? (t - last) / 1000 : 0;
  last = t;
  T.pos += dt / T.speed;
  const end = T.frames.length - 1;
  if (T.pos >= end) {
    if (recorder || !T.loop) {
      if (T.pos >= end + (recorder ? 0.6 : 0)) { T.pos = end; stopPlay(); recorder?.stop(); return; }
    } else if (T.pos >= end + 0.8) T.pos = 0; // hold the last frame briefly, then loop
  }
  render();
  raf = requestAnimationFrame(tick);
}
export function play() {
  if (!T.active) mount();
  if (T.frames.length < 2) return toast('Add at least two frames to play the timeline.', 'warn');
  if (T.pos >= T.frames.length - 1) T.pos = 0;
  T.playing = true; last = 0;
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(tick);
  render();
}
export function stopPlay() { T.playing = false; cancelAnimationFrame(raf); if (bar) render(); }
function step(d) { stopPlay(); T.pos = Math.max(0, Math.min(T.frames.length - 1, Math.round(T.pos) + d)); render(); }

// ------------------------------------------------------------------ video recording
let recorder = null;
function record() {
  if (!window.MediaRecorder) return toast('Video recording is not supported by this browser.', 'error');
  if (T.frames.length < 2) return toast('Add at least two frames first.', 'warn');
  const mc = map.getCanvas();
  const cv = document.createElement('canvas');
  cv.width = mc.width; cv.height = mc.height;
  const ctx = cv.getContext('2d');
  const dpr = mc.width / mc.clientWidth;
  let on = true;
  const draw = () => {
    if (!on) return;
    ctx.drawImage(mc, 0, 0);
    const cur = T.frames[Math.min(T.frames.length - 1, Math.round(T.pos))];
    ctx.font = `700 ${Math.round(34 * dpr)}px Inter, system-ui, sans-serif`;
    const label = cur.date || cur.label;
    const w = ctx.measureText(label).width + 28 * dpr;
    ctx.fillStyle = 'rgba(10,18,24,.72)';
    ctx.fillRect(16 * dpr, 16 * dpr, w, 54 * dpr);
    ctx.fillStyle = '#fff';
    ctx.fillText(label, 30 * dpr, 56 * dpr);
    ctx.font = `500 ${Math.round(12 * dpr)}px Inter, system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,.85)';
    ctx.fillText('GeoVision · Rahul Gawai', 16 * dpr, cv.height - 14 * dpr);
    requestAnimationFrame(draw);
  };
  draw();
  const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m)) || '';
  const chunks = [];
  recorder = new MediaRecorder(cv.captureStream(30), mime ? { mimeType: mime, videoBitsPerSecond: 6e6 } : undefined);
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  recorder.onstop = () => {
    on = false; recorder = null;
    download(`${slug(state.project.name || 'timeline')}-timeline.webm`, new Blob(chunks, { type: 'video/webm' }), 'video/webm');
    toast('Timeline video saved (WebM).', 'ok');
    bar?.classList.remove('rec');
  };
  T.pos = 0;
  recorder.start();
  bar?.classList.add('rec');
  toast('Recording… the video downloads when the timeline reaches the last frame.', 'info');
  play();
}

// ------------------------------------------------------------------ floating timeline bar
function showBar() {
  const col = document.querySelector('.map-col');
  if (!stamp) {
    stamp = h('div', { class: 'tl-stamp', 'aria-live': 'polite' }, h('div', { class: 'tl-stamp-date' }), h('div', { class: 'tl-stamp-name' }));
    col.append(stamp);
  }
  bar?.remove();
  const n = T.frames.length;
  const slider = h('input', { type: 'range', class: 'tl-slider', min: '0', max: String(Math.max(0, n - 1)), step: '0.01', value: String(T.pos), 'aria-label': 'Timeline position',
    oninput: (e) => { stopPlay(); T.pos = +e.target.value; render(); },
    onchange: (e) => { if (!T.fade) { T.pos = Math.round(+e.target.value); render(); } } });
  const ticks = h('div', { class: 'tl-ticks' }, T.frames.map((f, k) => h('button', { type: 'button', class: 'tl-tick', style: `left:${n > 1 ? (k / (n - 1)) * 100 : 0}%`, title: f.label, onclick: () => { stopPlay(); T.pos = k; render(); } }, h('i'), h('span', null, shortDate(f.date) || `#${k + 1}`))));
  const speed = select([{ value: '3', label: '0.5×' }, { value: '1.6', label: '1×' }, { value: '0.9', label: '2×' }, { value: '0.45', label: '4×' }], String(T.speed), (v) => { T.speed = +v; }, { title: 'Playback speed', class: 'tl-speed' });
  bar = h('div', { class: 'tl-bar', role: 'group', 'aria-label': 'Imagery timeline' },
    h('div', { class: 'tl-ctrls' },
      h('button', { type: 'button', class: 'tl-btn', title: 'Previous frame', onclick: () => step(-1), html: svg('<path d="M15 6l-6 6 6 6"/>', 18) }),
      h('button', { type: 'button', class: 'tl-btn tl-play', title: 'Play / pause (Space)', onclick: () => (T.playing ? stopPlay() : play()) }),
      h('button', { type: 'button', class: 'tl-btn', title: 'Next frame', onclick: () => step(1), html: svg('<path d="M9 6l6 6-6 6"/>', 18) })),
    h('div', { class: 'tl-track' }, slider, ticks),
    h('div', { class: 'tl-ctrls' },
      speed,
      h('button', { type: 'button', class: `tl-btn tl-tog ${T.loop ? 'on' : ''}`, title: 'Loop', onclick: (e) => { T.loop = !T.loop; e.currentTarget.classList.toggle('on', T.loop); }, html: svg('<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 013-3h15M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 01-3 3H3"/>', 17) }),
      h('button', { type: 'button', class: `tl-btn tl-tog ${T.fade ? 'on' : ''}`, title: 'Cross-fade between frames', onclick: (e) => { T.fade = !T.fade; e.currentTarget.classList.toggle('on', T.fade); render(); }, html: svg('<circle cx="9" cy="12" r="6"/><circle cx="15" cy="12" r="6" opacity=".55"/>', 17) }),
      h('button', { type: 'button', class: 'tl-btn', title: 'Record a video (WebM)', onclick: record, html: svg('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5" fill="currentColor"/>', 17) }),
      h('button', { type: 'button', class: 'tl-btn', title: 'Timeline settings', onclick: () => openTimeline(), html: svg('<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>', 17) }),
      h('button', { type: 'button', class: 'tl-btn', title: 'Close timeline', onclick: () => closeTimeline(), html: svg('<path d="M6 6l12 12M18 6L6 18"/>', 17) })));
  col.append(bar);
}
const shortDate = (d) => (!d ? '' : /^\d{4}-01-01$/.test(d) ? d.slice(0, 4) : d.length > 7 ? d.slice(0, 7) : d);
export function closeTimeline() { unmount(); renderPanel(); }
document.addEventListener('keydown', (e) => {
  if (!T.active || /input|textarea|select/i.test(document.activeElement?.tagName)) return;
  if (e.key === ' ' && !document.querySelector('.modal-wrap')) { e.preventDefault(); T.playing ? stopPlay() : play(); }
});
bus.on('removed', (l) => {
  const before = T.frames.length;
  T.frames = T.frames.filter((f) => f.layerId !== l.id);
  saved.delete(l.id);
  if (T.frames.length !== before) { if (T.active) mount(); renderPanel(); }
});

// ------------------------------------------------------------------ sources
function addFrames(list) {
  const keys = new Set(T.frames.map(frameKey));
  let added = 0;
  for (const f of list) if (!keys.has(frameKey(f))) { T.frames.push(f); keys.add(frameKey(f)); added++; }
  sortFrames();
  return added;
}

// ------------------------------------------------------------------ panel
let srcTab = 'layers';
function renderPanel() {
  if (!body) return;
  const tabs = [['layers', 'My layers'], ['wayback', 'Esri Wayback'], ['gibs', 'NASA daily']];
  setKids(body,
    helpBlock({ description: 'Build a timeline of images from different dates (e.g. 2002, 2003 … 2024) and play it like a film: frames cross-fade, or scrub with the slider. Use your own imagery layers, Esri World Imagery Wayback releases or NASA daily satellite mosaics.', limits: 'Each frame is a full layer; keep timelines to ~30 frames for smooth playback. Wayback and NASA frames are web tiles (visual only, not analysable pixels).' }),
    h('div', { class: 'seg' }, tabs.map(([id, lab]) => h('button', { type: 'button', class: srcTab === id ? 'active' : '', onclick: () => { srcTab = id; renderPanel(); } }, lab))),
    srcTab === 'layers' ? layersSource() : srcTab === 'wayback' ? waybackSource() : gibsSource(),
    framesEditor());
}
function layersSource() {
  const ls = state.layers.filter(isFrameLayer);
  if (!ls.length) return section('Your layers', h('p', { class: 'hint' }, 'No imagery layers yet. Add GeoTIFFs (Data → Import), STAC scenes (Imagery → Earth Observation Explorer) or tile services, then return here. Dates are read from the scene metadata or from a year in the layer name (e.g. “Pune_2003.tif”).'));
  const picks = ls.map((l) => ({ l, cb: h('input', { type: 'checkbox', checked: l.kind !== 'vector' && T.frames.every((f) => f.layerId !== l.id) }), d: text(dateOfLayer(l), { placeholder: 'YYYY or YYYY-MM-DD', class: 'tl-date' }) }));
  return section('Your layers',
    h('div', { class: 'tl-pick' }, picks.map(({ l, cb, d }) => h('label', { class: 'tl-pick-row' }, cb, h('span', { class: 'ellipsis', title: l.name }, l.name), h('small', { class: 'muted' }, l.kind), d))),
    btn('Add checked layers as frames', () => {
      const sel = picks.filter((p) => p.cb.checked);
      if (!sel.length) return toast('Tick at least one layer.', 'warn');
      const n = addFrames(sel.map(({ l, d }) => ({ type: 'layer', layerId: l.id, label: l.name, date: d.value.trim() || dateOfLayer(l) || '' })));
      toast(`${n} frame(s) added.`, 'ok');
      if (T.active) mount(); renderPanel();
    }, 'btn primary small'));
}
function waybackSource() {
  const from = num(2014, { min: 2014, max: 2100 }), to = num(new Date().getFullYear(), { min: 2014, max: 2100 });
  const mode = select([{ value: 'year', label: 'One release per year (latest)' }, { value: 'all', label: 'Every release in range' }], 'year');
  const status = h('p', { class: 'hint' }, wayback ? `${wayback.length} releases available (${wayback[0].date} → ${wayback.at(-1).date}).` : 'Esri archives every World Imagery update since 2014 — the same basemap, as it looked on each release date.');
  return section('Esri World Imagery Wayback',
    h('div', { class: 'row' }, field('From year', from), field('To year', to)), field('Frames', mode), status,
    btn('Add Wayback frames', async () => {
      try {
        const all = await loadWaybackCached();
        let rel = all.filter((w) => +w.date.slice(0, 4) >= +from.value && +w.date.slice(0, 4) <= +to.value);
        if (mode.value === 'year') rel = Object.values(Object.fromEntries(rel.map((w) => [w.date.slice(0, 4), w])));
        if (!rel.length) return toast('No Wayback releases in that range.', 'warn');
        if (rel.length > 40) { rel = rel.filter((_, i) => i % Math.ceil(rel.length / 40) === 0); toast('Limited to 40 frames for smooth playback.', 'info'); }
        const n = addFrames(rel.map((w) => ({ type: 'tiles', tiles: [w.url], maxzoom: 23, label: `World Imagery Wayback ${w.date}`, date: w.date, attribution: 'Esri World Imagery Wayback — Esri, Maxar, Earthstar Geographics, and the GIS User Community' })));
        toast(`${n} Wayback frame(s) added. Zoom in to a city to see change.`, 'ok');
        mount(); renderPanel();
      } catch (e) { toast(`Could not read the Wayback catalogue: ${e.message}`, 'error'); }
    }, 'btn primary small'));
}
function gibsSource() {
  const prod = select(GIBS_PRODUCTS.map(({ value, label }) => ({ value, label })), GIBS_PRODUCTS[0].value);
  const y = new Date().getFullYear() - 1;
  const from = num(2002, { min: 2000, max: 2100 }), to = num(y, { min: 2000, max: 2100 });
  const md = h('input', { type: 'text', value: '03-15', placeholder: 'MM-DD', 'aria-label': 'Month and day' });
  const stepY = num(1, { min: 1, max: 10 });
  return section('NASA GIBS daily mosaics',
    field('Product', prod),
    h('div', { class: 'row' }, field('From year', from), field('To year', to)),
    h('div', { class: 'row' }, field('Day (MM-DD)', md, 'Same calendar day each year.'), field('Every N years', stepY)),
    btn('Add NASA frames', () => {
      const p = GIBS_PRODUCTS.find((g) => g.value === prod.value);
      if (!/^\d{2}-\d{2}$/.test(md.value.trim())) return toast('Day must look like 03-15.', 'error');
      const frames = [];
      for (let yr = Math.max(p.from, +from.value); yr <= +to.value; yr += Math.max(1, +stepY.value || 1)) {
        const date = `${yr}-${md.value.trim()}`;
        frames.push({ type: 'tiles', tiles: [`https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${p.value}/default/${date}/GoogleMapsCompatible_Level${p.level}/{z}/{y}/{x}.${p.ext || 'jpg'}`], maxzoom: p.level, label: `${p.label.split(' (')[0]} ${date}`, date, attribution: 'NASA EOSDIS GIBS' });
      }
      if (!frames.length) return toast('No years in that range for this product.', 'warn');
      const n = addFrames(frames.slice(0, 40));
      toast(`${n} NASA frame(s) added.`, 'ok');
      mount(); renderPanel();
    }, 'btn primary small'));
}
function framesEditor() {
  if (!T.frames.length) return section('Frames', h('p', { class: 'hint' }, 'No frames yet.'));
  return section(`Frames (${T.frames.length})`,
    h('ol', { class: 'tl-frames' }, T.frames.map((f, k) => h('li', { class: Math.round(T.pos) === k && T.active ? 'on' : '' },
      h('button', { type: 'button', class: 'link-btn', title: 'Show this frame', onclick: () => { if (!T.active) mount(); stopPlay(); T.pos = k; render(); renderPanel(); } }, f.date || '—'),
      h('span', { class: 'ellipsis', title: f.label }, f.label),
      h('input', { type: 'text', class: 'tl-date', value: f.date || '', 'aria-label': 'Frame date', onchange: (e) => { f.date = e.target.value.trim(); sortFrames(); if (T.active) mount(); renderPanel(); } }),
      h('button', { type: 'button', class: 'icon-btn', title: 'Remove frame', onclick: () => { T.frames.splice(k, 1); if (T.active) mount(); renderPanel(); } }, '✕')))),
    h('div', { class: 'row wrap' },
      btn(T.active ? 'Rebuild timeline' : 'Show timeline', () => { mount(); renderPanel(); }, 'btn primary'),
      btn('Play', () => play(), 'btn'),
      btn('Record video', record, 'btn'),
      btn('Clear frames', () => { unmount(); T.frames = []; T.pos = 0; renderPanel(); }, 'btn')),
    field('Seconds per frame', num(T.speed, { min: 0.2, max: 20, step: 0.1, onchange: (e) => { T.speed = Math.max(0.2, +e.target.value || 1.6); if (T.active) showBar(), render(); } })),
    field('Hold before fade (0–0.9)', num(T.hold, { min: 0, max: 0.9, step: 0.05, onchange: (e) => { T.hold = Math.max(0, Math.min(0.9, +e.target.value || 0)); render(); } })));
}

export function openTimeline(src) {
  if (src) srcTab = src;
  body = h('div', { class: 'tl-panel' });
  const mine = body;
  renderPanel();
  openPanel('Imagery timeline', body, { onClose: () => { if (body === mine) body = null; } });
}

// ------------------------------------------------------------------ project persistence
export function timelineState() {
  return { speed: T.speed, loop: T.loop, fade: T.fade, hold: T.hold, frames: T.frames.map((f) => (f.type === 'layer' ? { type: 'layer', layerName: getLayer(f.layerId)?.name, label: f.label, date: f.date } : { type: 'tiles', tiles: f.tiles, maxzoom: f.maxzoom, label: f.label, date: f.date, attribution: f.attribution })) };
}
export function restoreTimeline(s) {
  if (!s) return;
  unmount();
  Object.assign(T, { speed: s.speed ?? 1.6, loop: s.loop ?? true, fade: s.fade ?? true, hold: s.hold ?? 0.35, pos: 0 });
  T.frames = (s.frames || []).map((f) => {
    if (f.type !== 'layer') return { ...f };
    const l = state.layers.find((x) => x.name === f.layerName);
    return l ? { type: 'layer', layerId: l.id, label: f.label, date: f.date } : null;
  }).filter(Boolean);
}

/** Add frames from elsewhere (e.g. the EO Explorer's Wayback list) and show the player. */
export function addTimelineFrames(frames) {
  const n = addFrames(frames);
  openTimeline('layers');
  mount();
  renderPanel();
  toast(`${n} frame(s) added to the imagery timeline.`, 'ok');
}
bus.on('timeline-frames', (f) => addTimelineFrames(f));
