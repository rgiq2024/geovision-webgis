// GeoVision Collect — mobile field data collection app (collect.html).
// The form arrives inside the link (#f=…) created in GeoVision → Data collection.
// Features: GPS (accuracy shown) or tap-on-map location, points / lines / polygons,
// photos, conditional questions, validation, offline queue (IndexedDB) with
// automatic sending (Google Sheets web app or any webhook), export / share as
// GeoJSON or CSV, installable (PWA) and usable offline once opened.
import { decodeForm, visible } from './formcodec.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const el = (tag, attrs = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'html') e.innerHTML = v; else e.setAttribute(k, v === true ? '' : v); } for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(c)); return e; };
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
const PREVIEW = new URLSearchParams(location.search).has('preview') || !!window.GV_COLLECT_PREVIEW; // srcdoc preview in the single-file build
const S = { form: null, answers: {}, photos: {}, gps: null, manual: null, verts: [], map: null, follow: true, basemap: 'streets', errors: {} };

// ------------------------------------------------------------------ storage (IndexedDB)
function idb() {
  return new Promise((res, rej) => { const r = indexedDB.open('gv-collect', 1); r.onupgradeneeded = () => { const s = r.result.createObjectStore('subs', { keyPath: 'id' }); s.createIndex('form', 'form'); }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
async function store(mode, fn) { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction('subs', mode); const q = fn(t.objectStore('subs')); t.oncomplete = () => res(q?.result); t.onerror = () => rej(t.error); }); }
const saveSub = (s) => store('readwrite', (st) => st.put(s));
const delSub = (id) => store('readwrite', (st) => st.delete(id));
const allSubs = () => store('readonly', (st) => st.index('form').getAll(S.form.id)).then((a) => (a || []).sort((x, y) => y.ts.localeCompare(x.ts)));

// ------------------------------------------------------------------ toast / sheet
let toastT = 0;
function toast(msg, kind = '') { document.querySelector('.toast')?.remove(); const t = el('div', { class: `toast ${kind}`, role: 'status' }, msg); document.body.append(t); clearTimeout(toastT); toastT = setTimeout(() => t.remove(), 3200); }
function sheet(title, ...kids) { const s = el('div', { class: 'sheet', onclick: (e) => { if (e.target === s) s.remove(); } }, el('div', { role: 'dialog', 'aria-label': title }, el('h2', null, title), ...kids, el('button', { class: 'b', style: 'width:100%;margin-top:8px', onclick: () => s.remove() }, 'Close'))); document.body.append(s); return s; }

// ------------------------------------------------------------------ boot
async function boot() {
  try {
    const m = /[#&]f=([^&]+)/.exec(location.hash);
    if (m) { S.form = await decodeForm(m[1]); if (!PREVIEW) try { localStorage.setItem('gvc-last', m[1]); } catch { /* full */ } }
    else if (!PREVIEW && !/[#&]u=/.test(location.hash) && localStorage.getItem('gvc-last')) S.form = await decodeForm(localStorage.getItem('gvc-last')); // opened from the home-screen icon
    else if (/[#&]u=([^&]+)/.test(location.hash)) S.form = await (await fetch(decodeURIComponent(/[#&]u=([^&]+)/.exec(location.hash)[1]))).json();
  } catch (e) { return fatal(`This form link is damaged or incomplete (${e.message}). Ask for a new link or QR code.`); }
  if (PREVIEW) {
    window.addEventListener('message', (e) => { if (e.data?.type === 'gv-form') { S.form = e.data.form; render(); } });
    parent.postMessage({ type: 'gv-collect-ready' }, '*');
  }
  if (!S.form) { if (!PREVIEW) fatal('No form in this link. Open the link or scan the QR code you received from the survey organiser.'); return; }
  render();
  if (!PREVIEW && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw-collect.js').catch(() => {});
  window.addEventListener('online', () => { badge(); flush(); });
  window.addEventListener('offline', badge);
  setInterval(flush, 30000);
  flush();
}
function fatal(msg) { document.getElementById('app').replaceChildren(el('div', { class: 'empty' }, el('h2', null, 'GeoVision Collect'), el('p', null, msg))); }

// ------------------------------------------------------------------ rendering
function render() {
  const f = S.form;
  document.documentElement.style.setProperty('--acc', f.color || '#1f7ae0');
  document.title = `${f.title || 'Form'} · GeoVision Collect`;
  document.querySelector('meta[name=theme-color]').setAttribute('content', f.color || '#1f7ae0');
  const app = document.getElementById('app');
  app.replaceChildren(
    el('header', null,
      el('h1', null, f.title || 'Data collection', el('small', null, PREVIEW ? 'Preview' : (localStorage.getItem('gvc-name') ? `Collector: ${localStorage.getItem('gvc-name')}` : 'GeoVision Collect'))),
      el('span', { class: 'badge', id: 'badge' }, '…'),
      el('button', { class: 'hbtn', 'aria-label': 'Menu', onclick: menu }, '☰')),
    el('main', null,
      f.desc ? el('div', { class: 'card' }, el('p', { class: 'desc' }, f.desc)) : null,
      f.collector !== false ? el('div', { class: 'card' }, el('div', { class: 'f', style: 'margin:0' }, el('label', { for: 'q__collector' }, 'Your name'), el('input', { type: 'text', id: 'q__collector', value: localStorage.getItem('gvc-name') || '', placeholder: 'Collector name', autocomplete: 'name', oninput: (e) => localStorage.setItem('gvc-name', e.target.value.trim()) }))) : null,
      f.geom !== 'none' ? locationCard() : null,
      el('form', { class: 'card', id: 'qform', novalidate: true, onsubmit: (e) => { e.preventDefault(); submit(); } }, el('div', { id: 'qs' })),
      el('p', { class: 'powered' }, 'GeoVision Collect · created by Rahul Gawai, Geospatial Analyst')),
    el('div', { class: 'bar' },
      el('button', { class: 'b', type: 'button', onclick: resetForm, 'aria-label': 'Clear form' }, 'Clear'),
      el('button', { class: 'b primary', type: 'button', id: 'submit', onclick: submit }, PREVIEW ? 'Submit (preview)' : 'Save & send')));
  drawQuestions();
  if (f.geom !== 'none') initMap();
  badge();
}
function locationCard() {
  const g = S.form.geom;
  return el('div', { class: 'card loc' },
    el('div', { class: 'row', style: 'justify-content:space-between' }, el('b', null, g === 'point' ? 'Location' : g === 'line' ? 'Line (route, boundary…)' : 'Area (polygon)'),
      el('button', { class: 'b small', type: 'button', onclick: toggleBasemap }, 'Map / Satellite')),
    el('div', { class: 'gps', id: 'gps' }, el('span', { class: 'dot' }), el('span', null, 'Waiting for GPS…')),
    el('div', { id: 'map', role: 'application', 'aria-label': 'Location map' }),
    g === 'point'
      ? el('div', { class: 'row' }, el('button', { class: 'b small', type: 'button', onclick: () => { S.manual = null; S.follow = true; updateMap(); } }, '⌖ Use my GPS location'), S.form.loc !== 'gps' ? el('span', { class: 'vtx' }, 'or tap the map to place the point') : null)
      : el('div', { class: 'row' },
        el('button', { class: 'b small', type: 'button', onclick: () => { if (!S.gps) return toast('No GPS fix yet.', 'err'); S.verts.push([S.gps.lon, S.gps.lat]); updateMap(); } }, '+ Add GPS vertex'),
        el('button', { class: 'b small', type: 'button', onclick: () => { S.verts.pop(); updateMap(); } }, 'Undo'),
        el('button', { class: 'b small', type: 'button', onclick: () => { S.verts = []; updateMap(); } }, 'Clear'),
        el('span', { class: 'vtx', id: 'vtx' }, S.form.loc !== 'gps' ? 'Tap the map to add vertices' : '')));
}
function drawQuestions() {
  const box = $('#qs');
  if (!box) return;
  const a = S.answers;
  box.replaceChildren(...S.form.fields.filter((f) => visible(f, a)).map(question));
}
function question(f) {
  const id = `q_${f.k}`, a = S.answers;
  const set = (v, redraw = true) => { a[f.k] = v; delete S.errors[f.k]; if (redraw && S.form.fields.some((x) => x.show?.k === f.k)) drawQuestions(); };
  if (f.type === 'note') return el('div', { class: 'note' }, f.label, f.hint ? el('small', null, f.hint) : null);
  let input;
  switch (f.type) {
    case 'textarea': input = el('textarea', { id, placeholder: f.placeholder || '', oninput: (e) => set(e.target.value, false) }); input.value = a[f.k] ?? f.def ?? ''; break;
    case 'number': case 'integer': input = el('input', { id, type: 'number', inputmode: f.type === 'integer' ? 'numeric' : 'decimal', step: f.type === 'integer' ? '1' : 'any', min: f.min ?? null, max: f.max ?? null, value: a[f.k] ?? f.def ?? '', oninput: (e) => set(e.target.value === '' ? '' : +e.target.value) }); break;
    case 'select': input = f.opts?.length > 5
      ? el('select', { id, onchange: (e) => set(e.target.value) }, el('option', { value: '' }, '— choose —'), (f.opts || []).map((o) => el('option', { value: o, selected: (a[f.k] ?? f.def) === o }, o)))
      : el('div', { class: 'opts', role: 'radiogroup', id }, (f.opts || []).map((o) => el('label', { class: 'opt' }, el('input', { type: 'radio', name: id, value: o, checked: (a[f.k] ?? f.def) === o, onchange: () => set(o) }), o))); break;
    case 'multiselect': input = el('div', { class: 'opts', id }, (f.opts || []).map((o) => el('label', { class: 'opt' }, el('input', { type: 'checkbox', value: o, checked: (a[f.k] || []).includes(o), onchange: (e) => { const cur = new Set(a[f.k] || []); if (e.target.checked) cur.add(o); else cur.delete(o); set([...cur]); } }), o))); break;
    case 'yesno': input = el('div', { class: 'seg', role: 'radiogroup', id }, ['Yes', 'No'].map((o) => el('label', { class: 'opt' }, el('input', { type: 'radio', name: id, value: o, checked: (a[f.k] ?? f.def) === o, onchange: () => set(o) }), o))); break;
    case 'date': case 'time': case 'datetime': input = el('input', { id, type: f.type === 'datetime' ? 'datetime-local' : f.type, value: a[f.k] ?? (f.def === 'now' ? nowFor(f.type) : f.def ?? ''), onchange: (e) => set(e.target.value) }); if (a[f.k] == null && f.def === 'now') a[f.k] = nowFor(f.type); break;
    case 'rating': input = el('div', { class: 'stars', id }, [1, 2, 3, 4, 5].map((n) => el('button', { type: 'button', class: (a[f.k] || 0) >= n ? 'on' : '', 'aria-label': `${n} of 5`, onclick: () => { set(n); drawQuestions(); } }, '★'))); break;
    case 'photo': {
      const prev = el('div', { class: 'photo' }, ...(S.photos[f.k] || []).map((u) => el('img', { src: u, alt: 'Photo' })));
      input = el('div', null, el('label', { class: 'b small', style: 'display:inline-flex;align-items:center;cursor:pointer' }, '📷 Take / choose photo',
        el('input', { id, type: 'file', accept: 'image/*', capture: 'environment', style: 'display:none', multiple: (f.max || 1) > 1, onchange: async (e) => { const list = [...e.target.files].slice(0, f.max || 1); S.photos[f.k] = []; for (const file of list) S.photos[f.k].push(await shrink(file, S.form.dest?.type === 'sheets' ? 1024 : 1600)); set(S.photos[f.k].length ? `${S.photos[f.k].length} photo(s)` : '', false); drawQuestions(); } })), prev);
      break;
    }
    default: input = el('input', { id, type: f.type === 'email' ? 'email' : f.type === 'phone' ? 'tel' : 'text', inputmode: f.type === 'phone' ? 'tel' : null, placeholder: f.placeholder || '', value: a[f.k] ?? f.def ?? '', oninput: (e) => set(e.target.value, false), onchange: (e) => set(e.target.value) });
  }
  if (a[f.k] == null && f.def != null && f.def !== '' && f.def !== 'now') a[f.k] = f.type === 'number' || f.type === 'integer' ? +f.def : f.def;
  return el('div', { class: `f ${S.errors[f.k] ? 'err' : ''}`, 'data-k': f.k },
    el(f.type === 'select' || f.type === 'multiselect' || f.type === 'yesno' || f.type === 'rating' ? 'span' : 'label', { class: 'lab', for: id }, f.label, f.req ? el('span', { class: 'req' }, ' *') : null),
    input, f.hint ? el('span', { class: 'hint' }, f.hint) : null, S.errors[f.k] ? el('div', { class: 'msg' }, S.errors[f.k]) : null);
}
const nowFor = (t) => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); const ds = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, ts = `${p(d.getHours())}:${p(d.getMinutes())}`; return t === 'date' ? ds : t === 'time' ? ts : `${ds}T${ts}`; };
async function shrink(file, max) {
  const url = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(file); });
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const cv = document.createElement('canvas'); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
  cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
  return cv.toDataURL('image/jpeg', 0.72);
}

// ------------------------------------------------------------------ map & GPS
const BASEMAPS = {
  streets: { tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], attribution: '© OpenStreetMap contributors', maxzoom: 19 },
  satellite: { tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], attribution: 'Esri, Maxar, Earthstar Geographics', maxzoom: 19 },
};
function initMap() {
  S.basemap = S.form.basemap || 'streets';
  if (typeof maplibregl === 'undefined') { $('#map').textContent = 'Map unavailable offline — GPS still works.'; startGPS(); return; }
  const bm = BASEMAPS[S.basemap] || BASEMAPS.streets;
  S.map = new maplibregl.Map({ container: 'map', style: { version: 8, sources: { bm: { type: 'raster', tiles: bm.tiles, tileSize: 256, maxzoom: bm.maxzoom, attribution: bm.attribution }, me: { type: 'geojson', data: fc([]) }, geo: { type: 'geojson', data: fc([]) } },
    layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#dde5e8' } }, { id: 'bm', type: 'raster', source: 'bm' },
      { id: 'acc', type: 'circle', source: 'me', filter: ['==', ['get', 'k'], 'acc'], paint: { 'circle-color': '#2a78d6', 'circle-opacity': 0.15, 'circle-stroke-color': '#2a78d6', 'circle-stroke-width': 1, 'circle-radius': ['get', 'px'] } },
      { id: 'me', type: 'circle', source: 'me', filter: ['==', ['get', 'k'], 'me'], paint: { 'circle-color': '#2a78d6', 'circle-radius': 7, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5 } },
      { id: 'gfill', type: 'fill', source: 'geo', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': S.form.color || '#e8590c', 'fill-opacity': 0.25 } },
      { id: 'gline', type: 'line', source: 'geo', filter: ['!=', ['geometry-type'], 'Point'], paint: { 'line-color': S.form.color || '#e8590c', 'line-width': 3 } },
      { id: 'gpt', type: 'circle', source: 'geo', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-color': S.form.color || '#e8590c', 'circle-radius': 8, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5 } }] },
  center: S.form.center || [0, 20], zoom: S.form.center ? (S.form.zoom || 14) : 1.5, attributionControl: { compact: true } });
  S.map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
  S.map.on('click', (e) => {
    if (S.form.loc === 'gps') return toast('This form uses GPS positions only.');
    if (S.form.geom === 'point') { S.manual = [e.lngLat.lng, e.lngLat.lat]; S.follow = false; }
    else S.verts.push([e.lngLat.lng, e.lngLat.lat]);
    updateMap();
  });
  S.map.on('zoom', () => updateMap(true));
  startGPS();
}
function toggleBasemap() {
  S.basemap = S.basemap === 'streets' ? 'satellite' : 'streets';
  const src = S.map?.getSource('bm');
  if (!src) return;
  const bm = BASEMAPS[S.basemap];
  S.map.removeLayer('bm'); S.map.removeSource('bm');
  S.map.addSource('bm', { type: 'raster', tiles: bm.tiles, tileSize: 256, maxzoom: bm.maxzoom, attribution: bm.attribution });
  S.map.addLayer({ id: 'bm', type: 'raster', source: 'bm' }, 'acc');
}
function startGPS() {
  if (!navigator.geolocation) { gpsText('poor', 'No GPS on this device — tap the map to place the location.'); return; }
  navigator.geolocation.watchPosition((p) => {
    S.gps = { lon: p.coords.longitude, lat: p.coords.latitude, acc: p.coords.accuracy, alt: p.coords.altitude, t: p.timestamp };
    const q = S.gps.acc <= (S.form.minAcc || 15) ? 'good' : S.gps.acc <= (S.form.minAcc || 15) * 3 ? 'fair' : 'poor';
    gpsText(q, `GPS ± ${Math.round(S.gps.acc)} m · ${S.gps.lat.toFixed(6)}, ${S.gps.lon.toFixed(6)}`);
    if (S.map && S.follow && S.form.geom === 'point' && !S.manual) S.map.easeTo({ center: [S.gps.lon, S.gps.lat], zoom: Math.max(S.map.getZoom(), 17), duration: 500 });
    updateMap(true);
  }, (err) => gpsText('poor', err.code === 1 ? 'Location permission denied — allow location for this site, or tap the map.' : 'GPS unavailable — move outdoors, or tap the map.'), { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
}
function gpsText(q, t) { const g = $('#gps'); if (g) g.replaceChildren(el('span', { class: `dot ${q}` }), el('span', { class: 'mono' }, t)); }
const fc = (features) => ({ type: 'FeatureCollection', features });
function geometry() {
  const g = S.form.geom;
  if (g === 'none') return null;
  if (g === 'point') { const c = S.manual || (S.gps ? [S.gps.lon, S.gps.lat] : null); return c ? { type: 'Point', coordinates: c } : null; }
  if (g === 'line') return S.verts.length >= 2 ? { type: 'LineString', coordinates: S.verts } : null;
  return S.verts.length >= 3 ? { type: 'Polygon', coordinates: [[...S.verts, S.verts[0]]] } : null;
}
function updateMap(onlyGps = false) {
  if (!S.map?.getSource('me')) return;
  const feats = [];
  if (S.gps) {
    const mpp = (156543.03392 * Math.cos((S.gps.lat * Math.PI) / 180)) / 2 ** S.map.getZoom();
    feats.push({ type: 'Feature', properties: { k: 'acc', px: Math.min(300, S.gps.acc / mpp) }, geometry: { type: 'Point', coordinates: [S.gps.lon, S.gps.lat] } });
    feats.push({ type: 'Feature', properties: { k: 'me' }, geometry: { type: 'Point', coordinates: [S.gps.lon, S.gps.lat] } });
  }
  S.map.getSource('me').setData(fc(feats));
  if (onlyGps && S.form.geom !== 'point') return;
  const g = geometry();
  const vtx = S.verts.map((c) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: c } }));
  S.map.getSource('geo').setData(fc([...(g ? [{ type: 'Feature', properties: {}, geometry: g }] : []), ...(S.form.geom !== 'point' ? vtx : [])]));
  const v = $('#vtx'); if (v && S.form.geom !== 'point') v.textContent = `${S.verts.length} vertices${S.form.loc !== 'gps' ? ' · tap the map to add' : ''}`;
}

// ------------------------------------------------------------------ submit / validation
function validate() {
  const a = S.answers, err = {};
  for (const f of S.form.fields) {
    if (f.type === 'note' || !visible(f, a)) continue;
    const v = a[f.k], empty = v == null || v === '' || (Array.isArray(v) && !v.length);
    if (f.req && empty) { err[f.k] = 'Required'; continue; }
    if (empty) continue;
    if ((f.type === 'number' || f.type === 'integer') && Number.isNaN(+v)) err[f.k] = 'Enter a number';
    else if (f.type === 'integer' && !Number.isInteger(+v)) err[f.k] = 'Enter a whole number';
    else if ((f.type === 'number' || f.type === 'integer') && f.min != null && f.min !== '' && +v < +f.min) err[f.k] = `Minimum ${f.min}`;
    else if ((f.type === 'number' || f.type === 'integer') && f.max != null && f.max !== '' && +v > +f.max) err[f.k] = `Maximum ${f.max}`;
    else if (f.type === 'email' && !/^\S+@\S+\.\S+$/.test(v)) err[f.k] = 'Enter a valid e-mail';
  }
  S.errors = err;
  return err;
}
async function submit() {
  const err = validate();
  if (S.form.geom !== 'none' && !geometry()) { toast(S.form.geom === 'point' ? 'No location yet — wait for GPS or tap the map.' : `Add at least ${S.form.geom === 'line' ? 2 : 3} vertices.`, 'err'); return; }
  if (S.form.geom === 'point' && S.form.loc === 'gps' && S.gps && S.form.minAcc && S.gps.acc > S.form.minAcc * 3 && !confirm(`GPS accuracy is ± ${Math.round(S.gps.acc)} m. Save anyway?`)) return;
  if (Object.keys(err).length) { drawQuestions(); document.querySelector('.f.err')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); toast('Please complete the highlighted questions.', 'err'); return; }
  const props = {};
  for (const f of S.form.fields) if (f.type !== 'note' && f.type !== 'photo' && visible(f, S.answers)) props[f.k] = Array.isArray(S.answers[f.k]) ? S.answers[f.k].join('; ') : S.answers[f.k] ?? '';
  const g = geometry();
  const sub = {
    id: uuid(), form: S.form.id, formTitle: S.form.title, ts: new Date().toISOString(), collector: localStorage.getItem('gvc-name') || '',
    lon: g?.type === 'Point' ? +g.coordinates[0].toFixed(7) : null, lat: g?.type === 'Point' ? +g.coordinates[1].toFixed(7) : null,
    acc: S.gps && !S.manual ? Math.round(S.gps.acc * 10) / 10 : null, alt: S.gps?.alt ?? null, method: S.manual || S.form.geom !== 'point' ? 'map / vertices' : 'gps',
    geometry: g, props, photos: S.photos, status: 'queued',
  };
  if (PREVIEW) { toast('Preview: the record is valid and would be saved.', 'ok'); parent.postMessage({ type: 'gv-collect-preview-submit', sub }, '*'); return; }
  await saveSub(sub);
  toast(navigator.onLine && S.form.dest?.url ? 'Saved ✓ — sending…' : 'Saved on this phone ✓', 'ok');
  resetForm(true);
  flush();
}
function resetForm(keepLocation = false) {
  S.answers = {}; S.photos = {}; S.errors = {};
  if (!keepLocation || S.form.geom !== 'point') S.verts = [];
  S.manual = null; S.follow = true;
  drawQuestions(); updateMap();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ------------------------------------------------------------------ sending (queue)
let flushing = false;
async function flush() {
  if (PREVIEW || flushing || !S.form?.dest?.url || !navigator.onLine) { badge(); return; }
  flushing = true;
  try {
    const subs = (await allSubs()).filter((s) => s.status !== 'sent').reverse();
    for (const s of subs) {
      const { status, ...payload } = s; void status;
      const body = JSON.stringify({ ...payload, token: S.form.dest.token || '' });
      let ok = false;
      try {
        const r = await fetch(S.form.dest.url, { method: 'POST', body, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow' });
        ok = r.ok;
        if (ok) { const j = await r.json().catch(() => null); if (j && j.ok === false) { ok = false; toast(`Server: ${j.error || 'rejected'}`, 'err'); } }
      } catch {
        try { await fetch(S.form.dest.url, { method: 'POST', body, mode: 'no-cors', headers: { 'Content-Type': 'text/plain;charset=utf-8' } }); ok = true; } catch { ok = false; }
      }
      if (!ok) break;
      s.status = 'sent'; s.sent = new Date().toISOString();
      await saveSub(s);
    }
  } finally { flushing = false; badge(); }
}
async function badge() {
  const b = $('#badge');
  if (!b || !S.form) return;
  if (PREVIEW) { b.textContent = 'preview'; return; }
  const subs = await allSubs().catch(() => []);
  const q = subs.filter((s) => s.status !== 'sent').length;
  b.className = `badge ${navigator.onLine ? '' : 'off'}`;
  b.textContent = !navigator.onLine ? `offline · ${q} queued` : !S.form.dest?.url ? `${subs.length} saved` : q ? `${q} to send` : `✓ ${subs.length} sent`;
}

// ------------------------------------------------------------------ menu, export
async function menu() {
  const subs = PREVIEW ? [] : await allSubs().catch(() => []);
  const s = sheet(S.form.title || 'Menu',
    el('p', { class: 'vtx' }, S.form.dest?.url ? 'Records are sent automatically when online. Unsent records stay on this phone.' : 'This form has no online destination — export your records and send the file to the organiser.'),
    el('div', { class: 'row' },
      S.form.dest?.url ? el('button', { class: 'b small primary', onclick: async () => { await flush(); s.remove(); menu(); } }, 'Send now') : null,
      el('button', { class: 'b small', onclick: () => exportSubs('geojson') }, '⇩ GeoJSON'),
      el('button', { class: 'b small', onclick: () => exportSubs('csv') }, '⇩ CSV'),
      navigator.canShare ? el('button', { class: 'b small', onclick: () => exportSubs('share') }, 'Share file…') : null),
    el('h2', { style: 'margin-top:14px' }, `My records (${subs.length})`),
    subs.length ? el('ul', { class: 'sub' }, subs.map((x) => el('li', null,
      el('span', { class: `st ${x.status === 'sent' ? 'sent' : ''}` }, x.status === 'sent' ? 'sent' : 'queued'),
      el('span', { style: 'flex:1' }, new Date(x.ts).toLocaleString(), el('br'), el('small', { class: 'vtx' }, Object.values(x.props).filter((v) => v !== '').slice(0, 2).join(' · ') || x.geometry?.type || '')),
      el('button', { class: 'b small', 'aria-label': 'Delete record', onclick: async () => { if (x.status !== 'sent' && !confirm('This record has not been sent yet. Delete it?')) return; await delSub(x.id); s.remove(); menu(); badge(); } }, '✕')))) : el('p', { class: 'vtx' }, 'No records yet.'),
    el('div', { class: 'row' }, el('button', { class: 'b small', onclick: () => { const n = prompt('Your name (collector)', localStorage.getItem('gvc-name') || ''); if (n != null) { localStorage.setItem('gvc-name', n.trim()); render(); s.remove(); } } }, 'Change collector name')),
    el('p', { class: 'vtx' }, 'Tip: add this page to your home screen (browser menu → “Add to Home screen”) — it then works offline like an app.'));
}
async function exportSubs(kind) {
  const subs = await allSubs();
  if (!subs.length) return toast('No records to export.');
  const feats = subs.map((x) => ({ type: 'Feature', properties: { _id: x.id, _time: x.ts, _collector: x.collector, _accuracy_m: x.acc, _method: x.method, ...x.props, ...Object.fromEntries(Object.entries(x.photos || {}).map(([k, v]) => [k, v.join(' ')])) }, geometry: x.geometry }));
  const name = `${(S.form.title || 'records').replace(/[^\w]+/g, '_')}_${new Date().toISOString().slice(0, 10)}`;
  let blob, fname;
  if (kind === 'csv') {
    const cols = [...new Set(feats.flatMap((f) => Object.keys(f.properties)))].filter((c) => !S.form.fields.find((f) => f.k === c && f.type === 'photo'));
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [['longitude', 'latitude', 'wkt', ...cols].map(q).join(','), ...feats.map((f) => { const c = f.geometry?.type === 'Point' ? f.geometry.coordinates : [null, null]; return [c[0], c[1], wkt(f.geometry), ...cols.map((k) => f.properties[k])].map(q).join(','); })];
    blob = new Blob([rows.join('\n')], { type: 'text/csv' }); fname = `${name}.csv`;
  } else { blob = new Blob([JSON.stringify({ type: 'FeatureCollection', name: S.form.title, form: S.form.id, features: feats })], { type: 'application/geo+json' }); fname = `${name}.geojson`; }
  if (kind === 'share') { const file = new File([blob], fname, { type: blob.type }); if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file], title: S.form.title }).catch(() => {}); }
  const a = el('a', { href: URL.createObjectURL(blob), download: fname }); document.body.append(a); a.click(); a.remove();
}
function wkt(g) {
  if (!g) return '';
  const p = (c) => `${c[0]} ${c[1]}`;
  if (g.type === 'Point') return `POINT (${p(g.coordinates)})`;
  if (g.type === 'LineString') return `LINESTRING (${g.coordinates.map(p).join(', ')})`;
  return `POLYGON ((${g.coordinates[0].map(p).join(', ')}))`;
}
void esc;
boot();
