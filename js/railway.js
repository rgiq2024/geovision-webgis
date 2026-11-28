// Railway (v2.9): animated Indian Railways weekly timetable on the GeoVision map.
// Idea and data from “Rail Route Rendering” by Sonakshi Mehrotra
// (https://sonakshimehrotra.github.io/Rail-Route-Rendering/), converted to a
// compact file (data/railway/india-trains.json: 14,484 trains, 8,639 stations).
// GeoVision implementation:
//  • trains move along their real route geometry by the TIMETABLE (they stop at
//    stations for the halt time, speed per section), weekly loop, live IST clock;
//  • rail network coloured by traffic (trains per week on each section);
//  • filters (type, search, region, density), train inspector with timetable,
//    station departure / arrival board, network statistics;
//  • export network / stations / running trains / one route as normal GeoVision
//    layers for styling, analysis, layouts and stories.
import { map, state, fitBBox } from './map.js';
import { h, toast, setKids, fmt, download, bus } from './util.js';
import { btn } from './ui.js';
import { addVectorLayer } from './layers.js';
import { addHistory } from './project.js';

const DATA_URL = 'data/railway/india-trains.json';
const WEEK = 10080;
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const TYPE_COLORS = { Rajdhani: '#ff3b57', Shatabdi: '#00e676', 'Vande Bharat': '#f8fafc', Superfast: '#ffd000', Express: '#ff7a00', Special: '#c084fc' };
const REGIONS = [
  ['all', 'All India', [68.0, 6.5, 97.5, 35.5]], ['north', 'North', [72.5, 26.0, 81.5, 34.5]], ['south', 'South', [73.5, 7.8, 81.0, 17.5]],
  ['west', 'West', [68.5, 17.0, 76.5, 26.5]], ['east', 'East', [82.5, 19.5, 89.5, 27.5]], ['northeast', 'Northeast', [88.5, 22.0, 97.5, 29.5]], ['central', 'Central', [74.5, 18.5, 84.0, 26.5]],
];
const SPEEDS = [[1 / 60, 'Real time'], [1, '1 min / s'], [5, '5 min / s'], [15, '15 min / s'], [60, '1 h / s'], [180, '3 h / s']];
const ID = { net: 'ov-rail-net', st: 'ov-rail-st', tr: 'ov-rail-tr', sel: 'ov-rail-sel' };

const R = {
  data: null, loading: null, trains: [], stations: [], hubs: [], types: [], byStation: null,
  t: 0, speed: 5, playing: true, interval: 70, dirty: true, live: false, raf: 0, lastTick: 0, lastPaint: 0,
  on: false, typeOn: null, maxTrains: 6000, showNet: true, showSt: true, showLabels: true,
  query: '', sel: null, selInst: null, station: null, follow: false, running: 0, ui: null, root: null, hoverPopup: null, stats: null,
};

// ------------------------------------------------------------------ data
function decodePolyline(str, p = 100) {
  const out = []; let i = 0, lat = 0, lng = 0;
  while (i < str.length) {
    for (const k of [0, 1]) {
      let b, sh = 0, r = 0;
      do { b = str.charCodeAt(i++) - 63; r |= (b & 0x1f) << sh; sh += 5; } while (b >= 0x20);
      const d = r & 1 ? ~(r >> 1) : r >> 1;
      if (k === 0) lat += d; else lng += d;
    }
    out.push(lng / p, lat / p);
  }
  return out; // flat [lng, lat, lng, lat …]
}
const hav = (a, b, c, d) => { const R6 = 6371, t = Math.PI / 180; const x = Math.sin(((d - b) * t) / 2) ** 2 + Math.cos(b * t) * Math.cos(d * t) * Math.sin(((c - a) * t) / 2) ** 2; return 2 * R6 * Math.asin(Math.sqrt(x)); };
function geom(tr) { // lazily decode path + cumulative distance
  if (tr.path) return tr;
  const p = decodePolyline(tr.enc);
  const n = p.length / 2, cum = new Float64Array(n);
  for (let k = 1; k < n; k++) cum[k] = cum[k - 1] + hav(p[2 * k - 2], p[2 * k - 1], p[2 * k], p[2 * k + 1]);
  tr.path = p; tr.cum = cum; tr.len = cum[n - 1] || 1;
  return tr;
}
export async function loadRailData() {
  if (R.data) return R.data;
  if (!R.loading) {
    R.loading = (async () => {
      const r = await fetch(DATA_URL);
      if (!r.ok) throw new Error(`Railway data not found (${DATA_URL}, HTTP ${r.status}).`);
      const d = await r.json();
      R.types = d.types;
      R.stations = d.stations.map(([code, name, lat, lng], i) => ({ i, code, name, lat, lng, n: 0 }));
      R.hubs = d.hubs.map(([code, name, lat, lng]) => ({ code, name, lat, lng }));
      R.trains = d.trains.map(([no, name, type, sm, dur, days, km, enc, fs], i) => {
        const stops = [];
        for (let k = 0; k < fs.length; k += 5) stops.push({ s: fs[k], arr: fs[k + 1], dep: fs[k + 2], km: fs[k + 3], halt: fs[k + 4] });
        const last = stops[stops.length - 1];
        const end = Math.max(1, last.arr >= 0 ? last.arr : last.dep, stops.reduce((m, x) => Math.max(m, x.arr, x.dep), 0));
        for (const x of stops) R.stations[x.s].n++;
        return { i, no, name, type: d.types[type], ti: type, sm, dur, days: days || 127, km, enc, stops, end, kmTot: last.km || km || 1, src: R.stations[stops[0].s], dst: R.stations[last.s] };
      });
      R.typeOn = R.typeOn || new Set(R.types);
      R.data = d;
      return d;
    })();
    R.loading.catch(() => { R.loading = null; });
  }
  return R.loading;
}

// ------------------------------------------------------------------ timetable maths
const istNow = () => { // minutes since Monday 00:00 IST
  const d = new Date(Date.now() + 330 * 60000); // UTC+5:30
  return ((d.getUTCDay() + 6) % 7) * 1440 + d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60;
};
const clockText = (t) => { const m = ((t % WEEK) + WEEK) % WEEK; const d = Math.floor(m / 1440), mm = Math.floor(m % 1440); return [DAYS[d], `${String(Math.floor(mm / 60)).padStart(2, '0')}:${String(mm % 60).padStart(2, '0')}`]; };
const hhmm = (m) => { const v = ((Math.round(m) % 1440) + 1440) % 1440; return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`; };
/** Elapsed minutes since departure for every running instance of the train at week-minute t. */
function instances(tr, t) {
  const out = [];
  for (let d = 0; d < 7; d++) {
    if (!(tr.days & (1 << d))) continue;
    let e = (t - (d * 1440 + tr.sm)) % WEEK;
    if (e < 0) e += WEEK;
    if (e <= tr.end) out.push({ d, e });
  }
  return out;
}
/** Where is the train after e minutes? → {km, i (last stop index), halted, next, speed} */
function status(tr, e) {
  const S = tr.stops;
  for (let k = 0; k < S.length; k++) {
    const a = S[k].arr >= 0 ? S[k].arr : S[k].dep, dp = S[k].dep >= 0 ? S[k].dep : S[k].arr;
    if (e < a) { // moving from k-1 to k
      const p = S[k - 1] || S[0], pd = p.dep >= 0 ? p.dep : p.arr;
      const f = a > pd ? (e - pd) / (a - pd) : 1;
      const km = p.km + (S[k].km - p.km) * Math.max(0, Math.min(1, f));
      return { km, i: Math.max(0, k - 1), halted: false, next: k, speed: a > pd ? ((S[k].km - p.km) / (a - pd)) * 60 : 0 };
    }
    if (e <= dp) return { km: S[k].km, i: k, halted: true, next: Math.min(k + 1, S.length - 1), speed: 0 };
  }
  return { km: tr.kmTot, i: S.length - 1, halted: true, next: S.length - 1, speed: 0, done: true };
}
function pointAt(tr, km) {
  geom(tr);
  const d = Math.max(0, Math.min(1, km / tr.kmTot)) * tr.len, c = tr.cum, p = tr.path;
  let lo = 0, hi = c.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] < d) lo = m; else hi = m; }
  const seg = c[hi] - c[lo] || 1, u = Math.max(0, Math.min(1, (d - c[lo]) / seg));
  return [p[2 * lo] + (p[2 * hi] - p[2 * lo]) * u, p[2 * lo + 1] + (p[2 * hi + 1] - p[2 * lo + 1]) * u, lo];
}
const visible = (tr) => R.typeOn.has(tr.type) && (!R.qFilter || R.qFilter.has(tr.i));

// ------------------------------------------------------------------ map layers
const fc = (features) => ({ type: 'FeatureCollection', features });
function networkFC() {
  const seen = new Map();
  for (const tr of R.trains) {
    const p = decodePolyline(tr.enc);
    const runs = popcount(tr.days);
    for (let k = 2; k < p.length; k += 2) {
      const a = `${p[k - 2]},${p[k - 1]}`, b = `${p[k]},${p[k + 1]}`;
      if (a === b) continue;
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      const e = seen.get(key);
      if (e) { e.n += runs; e.t[tr.ti] = (e.t[tr.ti] || 0) + 1; } else seen.set(key, { c: [[p[k - 2], p[k - 1]], [p[k], p[k + 1]]], n: runs, t: { [tr.ti]: 1 } });
    }
  }
  return fc([...seen.values()].map((e) => ({ type: 'Feature', properties: { trains_per_week: e.n, premium: (e.t[0] || 0) + (e.t[1] || 0) + (e.t[2] || 0) }, geometry: { type: 'LineString', coordinates: e.c } })));
}
const popcount = (d) => { let n = 0; for (let k = 0; k < 7; k++) if (d & (1 << k)) n++; return n; };
function stationsFC() {
  const hub = new Set(R.hubs.map((x) => x.code));
  return fc(R.stations.filter((s) => s.n > 0).map((s) => ({ type: 'Feature', id: s.i, properties: { i: s.i, code: s.code, name: s.name, trains: s.n, hub: hub.has(s.code) ? 1 : 0 }, geometry: { type: 'Point', coordinates: [s.lng, s.lat] } })));
}
function addLayers() {
  if (map.getSource(ID.net)) return;
  map.addSource(ID.net, { type: 'geojson', data: R.netFC || (R.netFC = networkFC()), tolerance: 0.6 });
  map.addLayer({ id: `${ID.net}-glow`, type: 'line', source: ID.net, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#38bdf8', 'line-opacity': 0.18, 'line-blur': 2, 'line-width': ['interpolate', ['linear'], ['zoom'], 4, ['interpolate', ['linear'], ['get', 'trains_per_week'], 1, 1.5, 400, 4, 1500, 7], 10, ['interpolate', ['linear'], ['get', 'trains_per_week'], 1, 4, 1500, 16]] } });
  map.addLayer({ id: `${ID.net}-line`, type: 'line', source: ID.net, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: {
    'line-color': ['interpolate', ['linear'], ['get', 'trains_per_week'], 1, '#1d4f91', 60, '#2f7fd1', 250, '#38bdf8', 700, '#a5f3fc', 1500, '#ffffff'],
    'line-opacity': 0.6, 'line-width': ['interpolate', ['linear'], ['zoom'], 4, ['interpolate', ['linear'], ['get', 'trains_per_week'], 1, 0.4, 400, 1.2, 1500, 2.4], 10, ['interpolate', ['linear'], ['get', 'trains_per_week'], 1, 1.2, 1500, 6]] } });
  map.addSource(ID.sel, { type: 'geojson', data: fc([]) });
  map.addLayer({ id: `${ID.sel}-route`, type: 'line', source: ID.sel, filter: ['==', ['get', 'k'], 'todo'], layout: { 'line-cap': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 3, 'line-opacity': 0.55, 'line-dasharray': [1.5, 1.2] } });
  map.addLayer({ id: `${ID.sel}-done`, type: 'line', source: ID.sel, filter: ['==', ['get', 'k'], 'done'], layout: { 'line-cap': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 4.5, 'line-opacity': 0.95 } });
  map.addLayer({ id: `${ID.sel}-stops`, type: 'circle', source: ID.sel, filter: ['==', ['get', 'k'], 'stop'], paint: { 'circle-radius': 4.5, 'circle-color': '#071528', 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 2 } });
  map.addLayer({ id: `${ID.sel}-stop-lbl`, type: 'symbol', source: ID.sel, filter: ['==', ['get', 'k'], 'stop'], minzoom: 5, layout: { 'text-field': ['get', 'label'], 'text-size': 11, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-optional': true, 'text-font': ['Open Sans Semibold'] }, paint: { 'text-color': '#ffffff', 'text-halo-color': '#071528', 'text-halo-width': 1.6 } });
  map.addSource(ID.st, { type: 'geojson', data: stationsFC() });
  map.addLayer({ id: `${ID.st}-dot`, type: 'circle', source: ID.st, minzoom: 5, filter: ['any', ['==', ['get', 'hub'], 1], ['>=', ['zoom'], 7], ['>=', ['get', 'trains'], 120]], paint: {
    'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, ['interpolate', ['linear'], ['get', 'trains'], 1, 1.2, 300, 3.5], 11, ['interpolate', ['linear'], ['get', 'trains'], 1, 3, 300, 8]],
    'circle-color': '#e2f2ff', 'circle-stroke-color': '#0d2440', 'circle-stroke-width': 1, 'circle-opacity': 0.9 } });
  map.addLayer({ id: `${ID.st}-hub`, type: 'circle', source: ID.st, filter: ['==', ['get', 'hub'], 1], paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 4, 10, 9], 'circle-color': 'rgba(92,184,255,0.18)', 'circle-stroke-color': '#5cb8ff', 'circle-stroke-width': 1.6 } });
  map.addLayer({ id: `${ID.st}-lbl`, type: 'symbol', source: ID.st, filter: ['any', ['==', ['get', 'hub'], 1], ['all', ['>=', ['zoom'], 7], ['>=', ['get', 'trains'], 60]], ['>=', ['zoom'], 9.5]], layout: {
    'text-field': ['concat', ['get', 'name'], ' (', ['get', 'code'], ')'], 'text-size': ['interpolate', ['linear'], ['zoom'], 4, 10, 10, 12.5], 'text-offset': [0, 0.9], 'text-anchor': 'top', 'text-optional': true, 'text-font': ['Open Sans Semibold'], 'symbol-sort-key': ['-', 0, ['get', 'trains']] },
  paint: { 'text-color': '#e6eef7', 'text-halo-color': '#071528', 'text-halo-width': 1.6 } });
  map.addSource(ID.tr, { type: 'geojson', data: fc([]) });
  map.addLayer({ id: `${ID.tr}-glow`, type: 'circle', source: ID.tr, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, ['case', ['==', ['get', 'sel'], 1], 14, 4.5], 10, ['case', ['==', ['get', 'sel'], 1], 22, 11]], 'circle-color': ['get', 'color'], 'circle-opacity': ['case', ['==', ['get', 'sel'], 1], 0.5, 0.35], 'circle-blur': 1 } });
  map.addLayer({ id: `${ID.tr}-dot`, type: 'circle', source: ID.tr, paint: {
    'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, ['case', ['==', ['get', 'sel'], 1], 6, ['==', ['get', 'premium'], 1], 3.2, 2.4], 10, ['case', ['==', ['get', 'sel'], 1], 9, 5.5]],
    'circle-color': ['get', 'color'], 'circle-stroke-color': ['case', ['==', ['get', 'halted'], 1], '#071528', 'rgba(255,255,255,0.85)'], 'circle-stroke-width': ['case', ['==', ['get', 'sel'], 1], 2.5, ['interpolate', ['linear'], ['zoom'], 4, 0, 8, 1]] } });
  map.addLayer({ id: `${ID.tr}-lbl`, type: 'symbol', source: ID.tr, filter: ['any', ['==', ['get', 'sel'], 1], ['>=', ['zoom'], 8.5]], layout: { 'text-field': ['get', 'no'], 'text-size': 11, 'text-offset': [0, -1.2], 'text-anchor': 'bottom', 'text-optional': true, 'text-allow-overlap': false, 'text-font': ['Open Sans Bold'] }, paint: { 'text-color': '#ffffff', 'text-halo-color': '#071528', 'text-halo-width': 1.8 } });
  // interactions
  map.on('mousemove', `${ID.tr}-dot`, hoverTrain);
  map.on('mouseleave', `${ID.tr}-dot`, () => { map.getCanvas().style.cursor = ''; R.hoverPopup?.remove(); R.hoverPopup = null; });
  map.on('click', `${ID.tr}-dot`, (e) => { const f = e.features?.[0]; if (f) selectTrain(+f.properties.i, +f.properties.d); });
  map.on('click', `${ID.st}-dot`, (e) => { if (map.queryRenderedFeatures(e.point, { layers: [`${ID.tr}-dot`] }).length) return; const f = e.features?.[0]; if (f) selectStation(+f.properties.i); });
  map.on('click', `${ID.st}-hub`, (e) => { if (map.queryRenderedFeatures(e.point, { layers: [`${ID.tr}-dot`, `${ID.st}-dot`] }).length) return; const f = e.features?.[0]; if (f) selectStation(+f.properties.i); });
  for (const l of [`${ID.st}-dot`, `${ID.st}-hub`]) { map.on('mouseenter', l, () => { map.getCanvas().style.cursor = 'pointer'; }); map.on('mouseleave', l, () => { map.getCanvas().style.cursor = ''; }); }
  applyVisibility();
}
function removeLayers() {
  const style = map.getStyle?.();
  if (!style) return; // map not ready yet
  for (const l of [...style.layers]) if (l.id.startsWith('ov-rail-')) map.removeLayer(l.id);
  for (const s of Object.values(ID)) if (map.getSource(s)) map.removeSource(s);
  R.hoverPopup?.remove();
}
function applyVisibility() {
  const vis = (ids, on) => ids.forEach((id) => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'));
  vis([`${ID.net}-glow`, `${ID.net}-line`], R.showNet);
  vis([`${ID.st}-dot`, `${ID.st}-hub`], R.showSt);
  vis([`${ID.st}-lbl`, `${ID.tr}-lbl`, `${ID.sel}-stop-lbl`], R.showLabels);
}
function hoverTrain(e) {
  const f = e.features?.[0];
  if (!f) return;
  map.getCanvas().style.cursor = 'pointer';
  const tr = R.trains[+f.properties.i], st = status(tr, +f.properties.e);
  const html = `<div class="rail-tip"><b>${tr.no} · ${escapeHTML(tr.name)}</b><span class="rail-type" style="--c:${TYPE_COLORS[tr.type] || '#38bdf8'}">${tr.type}</span><br>${statusText(tr, st)}</div>`;
  if (!R.hoverPopup) R.hoverPopup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 10, className: 'rail-popup' });
  R.hoverPopup.setLngLat(e.lngLat).setHTML(html).addTo(map);
}
const escapeHTML = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function statusText(tr, st) {
  const S = tr.stops, name = (k) => R.stations[S[k].s]?.name || '';
  if (st.done) return `Arrived at ${name(S.length - 1)}`;
  if (st.halted) return `At <b>${escapeHTML(name(st.i))}</b> · departs ${hhmm(tr.sm + S[st.i].dep)}`;
  return `${fmt(st.speed, 0)} km/h · next <b>${escapeHTML(name(st.next))}</b> ${hhmm(tr.sm + S[st.next].arr)}`;
}

// ------------------------------------------------------------------ animation
function frame(ts) {
  if (!R.on) return;
  R.raf = requestAnimationFrame(frame);
  const dt = R.lastTick ? Math.min(0.25, (ts - R.lastTick) / 1000) : 0;
  R.lastTick = ts;
  if (R.live) R.t = istNow();
  else if (R.playing) R.t = (R.t + dt * R.speed + WEEK) % WEEK;
  const moving = R.live || R.playing;
  if (!moving && !R.dirty) return; // paused: nothing to redraw
  if (ts - R.lastPaint < R.interval) return; // adaptive: ~14 fps, slower on weak devices
  R.lastPaint = ts; R.dirty = false;
  const t0 = performance.now();
  paintTrains();
  updateClockUI();
  R.interval = Math.min(500, Math.max(70, (performance.now() - t0) * 4));
}
function paintTrains() {
  const src = map.getSource(ID.tr);
  if (!src) return;
  const feats = [];
  let running = 0;
  const cap = R.maxTrains;
  for (const tr of R.trains) {
    if (!visible(tr)) continue;
    const ins = instances(tr, R.t);
    for (const it of ins) {
      running++;
      const isSel = R.sel === tr.i && (R.selInst == null || R.selInst === it.d);
      if (feats.length >= cap && !isSel) continue;
      const st = status(tr, it.e);
      const [x, y] = pointAt(tr, st.km);
      feats.push({ type: 'Feature', properties: { i: tr.i, d: it.d, e: it.e, no: tr.no, color: TYPE_COLORS[tr.type] || '#38bdf8', sel: isSel ? 1 : 0, halted: st.halted ? 1 : 0, premium: tr.ti <= 2 ? 1 : 0 }, geometry: { type: 'Point', coordinates: [x, y] } });
      if (isSel) { R.selPos = { x, y, st, e: it.e, d: it.d }; if (R.follow) map.easeTo({ center: [x, y], duration: 300 }); }
    }
  }
  feats.sort((a, b) => a.properties.sel - b.properties.sel);
  src.setData(fc(feats));
  R.running = running;
  if (R.sel != null) paintSelected();
}
function paintSelected() {
  const src = map.getSource(ID.sel);
  if (!src) return;
  if (R.sel == null) { src.setData(fc([])); return; }
  const tr = geom(R.trains[R.sel]);
  const color = TYPE_COLORS[tr.type] || '#38bdf8';
  const all = []; for (let k = 0; k < tr.path.length; k += 2) all.push([tr.path[k], tr.path[k + 1]]);
  const feats = [];
  const pos = R.selPos && R.selPos.d === R.selInst ? R.selPos : null;
  if (pos && !pos.st.done) {
    const [, , seg] = pointAt(tr, pos.st.km);
    const done = all.slice(0, seg + 1).concat([[pos.x, pos.y]]);
    feats.push({ type: 'Feature', properties: { k: 'done', color }, geometry: { type: 'LineString', coordinates: done } });
    feats.push({ type: 'Feature', properties: { k: 'todo', color }, geometry: { type: 'LineString', coordinates: [[pos.x, pos.y], ...all.slice(seg + 1)] } });
  } else feats.push({ type: 'Feature', properties: { k: 'todo', color }, geometry: { type: 'LineString', coordinates: all } });
  for (const s of tr.stops) { const st = R.stations[s.s]; feats.push({ type: 'Feature', properties: { k: 'stop', color, label: st.code }, geometry: { type: 'Point', coordinates: [st.lng, st.lat] } }); }
  src.setData(fc(feats));
}

// ------------------------------------------------------------------ selection
function selectTrain(i, d = null) {
  R.sel = i; R.station = null;
  const tr = R.trains[i];
  const ins = instances(tr, R.t);
  R.selInst = d ?? ins[0]?.d ?? null;
  R.selPos = null;
  paintTrains(); paintSelected();
  drawPanel();
  const b = bboxOf(geom(tr));
  if (!R.follow) fitBBox(b, { padding: 60, maxZoom: 9 });
}
function selectStation(i) { R.station = i; drawPanel(); }
function bboxOf(tr) { let a = 180, b = 90, c = -180, d = -90; for (let k = 0; k < tr.path.length; k += 2) { a = Math.min(a, tr.path[k]); c = Math.max(c, tr.path[k]); b = Math.min(b, tr.path[k + 1]); d = Math.max(d, tr.path[k + 1]); } return [a, b, c, d]; }

// ------------------------------------------------------------------ panel (left “Rail” tab)
function updateClockUI() {
  const u = R.ui;
  if (!u?.clock?.isConnected) return;
  const [d, tm] = clockText(R.t);
  u.day.textContent = d; u.clock.textContent = tm;
  u.running.textContent = fmt(R.running, 0);
  if (document.activeElement !== u.scrub) u.scrub.value = String(Math.floor(R.t));
  u.play.textContent = R.live ? '● Live' : R.playing ? '❚❚' : '▶';
  if (R.sel != null && u.selStatus?.isConnected && R.selPos) {
    const tr = R.trains[R.sel];
    u.selStatus.innerHTML = statusText(tr, R.selPos.st);
    u.selBar.style.width = `${Math.min(100, (R.selPos.st.km / tr.kmTot) * 100).toFixed(1)}%`;
    const cur = R.selPos.st.halted ? R.selPos.st.i : -1;
    u.selTable?.querySelectorAll('tr[data-k]').forEach((row) => { const k = +row.dataset.k; row.classList.toggle('now', k === cur); row.classList.toggle('past', k <= R.selPos.st.i && k !== cur); });
  }
}
function typeCounts() { const c = {}; for (const tr of R.trains) c[tr.type] = (c[tr.type] || 0) + 1; return c; }
function searchResults(q) {
  q = q.trim().toLowerCase();
  if (q.length < 2) return { trains: [], stations: [] };
  const trains = R.trains.filter((t) => t.no.toLowerCase().startsWith(q) || t.name.toLowerCase().includes(q)).slice(0, 8);
  const stations = R.stations.filter((s) => s.n && (s.code.toLowerCase() === q || s.code.toLowerCase().startsWith(q) || s.name.toLowerCase().includes(q))).sort((a, b) => b.n - a.n).slice(0, 6);
  return { trains, stations };
}
function trainCard(tr) {
  const color = TYPE_COLORS[tr.type] || '#38bdf8';
  const dur = tr.end;
  const S = tr.stops;
  const runDays = DAYS.map((d, k) => h('span', { class: `rail-day ${tr.days & (1 << k) ? 'on' : ''}` }, d[0]));
  R.ui.selStatus = h('div', { class: 'rail-sel-status' }, 'Not running at this time');
  R.ui.selBar = h('span');
  R.ui.selTable = h('table', { class: 'rail-tt' },
    h('thead', null, h('tr', null, ['Station', 'Arr', 'Dep', 'Halt', 'Km', 'Day'].map((x) => h('th', null, x)))),
    h('tbody', null, S.map((s, k) => {
      const st = R.stations[s.s];
      const day = Math.floor((tr.sm + Math.max(0, s.arr >= 0 ? s.arr : s.dep)) / 1440) + 1;
      return h('tr', { 'data-k': k, onclick: () => map.flyTo({ center: [st.lng, st.lat], zoom: Math.max(map.getZoom(), 10) }) },
        h('td', null, h('b', null, st.code), h('small', null, st.name)), h('td', null, s.arr >= 0 ? hhmm(tr.sm + s.arr) : '—'), h('td', null, s.dep >= 0 ? hhmm(tr.sm + s.dep) : '—'),
        h('td', null, s.halt ? `${s.halt}′` : ''), h('td', { class: 'num' }, fmt(s.km, 0)), h('td', { class: 'num' }, String(day)));
    })));
  const uiColor = tr.type === 'Vande Bharat' ? '#7c8da6' : color; // white trains → slate on light cards
  return h('div', { class: 'rail-card rail-train', style: { '--c': uiColor } },
    h('div', { class: 'rail-train-head' },
      h('span', { class: 'rail-type', style: { '--c': uiColor } }, tr.type),
      h('button', { type: 'button', class: 'icon-btn small', 'aria-label': 'Close train', onclick: () => { R.sel = null; R.selPos = null; R.follow = false; paintSelected(); drawPanel(); } }, '✕')),
    h('h3', null, `${tr.no} · ${tr.name}`),
    h('div', { class: 'rail-route' }, h('b', null, tr.src.code), h('span', null, '➜'), h('b', null, tr.dst.code), h('small', null, `${tr.src.name} → ${tr.dst.name}`)),
    h('div', { class: 'rail-kpis' },
      h('div', null, h('b', null, `${fmt(tr.kmTot, 0)} km`), h('small', null, 'distance')),
      h('div', null, h('b', null, `${Math.floor(dur / 60)}h ${String(Math.round(dur % 60)).padStart(2, '0')}m`), h('small', null, 'journey')),
      h('div', null, h('b', null, String(S.length)), h('small', null, 'stops')),
      h('div', null, h('b', null, `${fmt((tr.kmTot / dur) * 60, 0)}`), h('small', null, 'avg km/h'))),
    h('div', { class: 'rail-days' }, runDays, h('small', { class: 'muted' }, `Departs ${hhmm(tr.sm)}`)),
    h('div', { class: 'rail-progress' }, R.ui.selBar), R.ui.selStatus,
    h('div', { class: 'row wrap' },
      btn(R.follow ? 'Stop following' : 'Follow train', () => { R.follow = !R.follow; drawPanel(); }, `btn tiny ${R.follow ? 'primary' : ''}`),
      btn('Zoom to route', () => fitBBox(bboxOf(geom(tr)), { padding: 60, maxZoom: 9 }), 'btn tiny'),
      btn('Add route as layer', () => routeLayer(tr), 'btn tiny'),
      btn('⇩ Timetable CSV', () => timetableCSV(tr), 'btn tiny')),
    h('div', { class: 'rail-tt-wrap' }, R.ui.selTable));
}
function stationBoard(i) {
  const st = R.stations[i];
  const rows = [];
  for (const tr of R.trains) {
    if (!visible(tr)) continue;
    tr.stops.forEach((s, k) => {
      if (s.s !== i) return;
      const tm = tr.sm + (s.dep >= 0 ? s.dep : s.arr);
      rows.push({ tr, k, t: ((tm % 1440) + 1440) % 1440, arr: s.arr >= 0 ? hhmm(tr.sm + s.arr) : '—', dep: s.dep >= 0 ? hhmm(tr.sm + s.dep) : '—', to: k === tr.stops.length - 1 ? `from ${tr.src.code}` : `to ${tr.dst.code}` });
    });
  }
  const now = R.t % 1440;
  rows.sort((a, b) => ((a.t - now + 1440) % 1440) - ((b.t - now + 1440) % 1440));
  return h('div', { class: 'rail-card' },
    h('div', { class: 'rail-train-head' }, h('span', { class: 'rail-type', style: { '--c': '#5cb8ff' } }, 'Station'), h('button', { type: 'button', class: 'icon-btn small', 'aria-label': 'Close station', onclick: () => { R.station = null; drawPanel(); } }, '✕')),
    h('h3', null, `${st.name} (${st.code})`),
    h('p', { class: 'small muted' }, `${fmt(st.n, 0)} trains stop here · next departures from ${clockText(R.t)[1]}`),
    h('div', { class: 'row wrap' }, btn('Zoom to station', () => map.flyTo({ center: [st.lng, st.lat], zoom: 12 }), 'btn tiny')),
    h('div', { class: 'rail-tt-wrap' }, h('table', { class: 'rail-tt board' },
      h('thead', null, h('tr', null, ['Train', 'Arr', 'Dep', ''].map((x) => h('th', null, x)))),
      h('tbody', null, rows.slice(0, 60).map((r) => h('tr', { onclick: () => selectTrain(r.tr.i) },
        h('td', null, h('b', { style: { color: TYPE_COLORS[r.tr.type] } }, r.tr.no), h('small', null, r.tr.name)), h('td', null, r.arr), h('td', null, r.dep), h('td', { class: 'small muted' }, r.to)))))),
    rows.length > 60 ? h('p', { class: 'hint' }, `Showing the next 60 of ${rows.length} calls.`) : null);
}
function networkStats() {
  if (R.stats) return R.stats;
  const busiest = [...R.stations].sort((a, b) => b.n - a.n).slice(0, 8);
  const fastest = [...R.trains].filter((t) => t.kmTot > 150 && t.end > 0).map((t) => ({ t, v: (t.kmTot / t.end) * 60 })).sort((a, b) => b.v - a.v).slice(0, 6);
  const longest = [...R.trains].sort((a, b) => b.kmTot - a.kmTot).slice(0, 5);
  R.stats = { busiest, fastest, longest, sections: R.netFC?.features.length || 0 };
  return R.stats;
}
function statsCard() {
  const s = networkStats();
  const list = (items) => h('ol', { class: 'rail-list' }, items);
  return h('details', { class: 'rail-card rail-stats' }, h('summary', null, 'Network statistics'),
    h('p', { class: 'small muted' }, `${fmt(s.sections, 0)} mapped route sections · ${fmt(R.stations.filter((x) => x.n).length, 0)} stations · ${fmt(R.trains.length, 0)} trains (route geometry is generalised to ≈ 1 km)`),
    h('h4', null, 'Busiest stations (trains stopping)'),
    list(s.busiest.map((x) => h('li', { onclick: () => { selectStation(x.i); map.flyTo({ center: [x.lng, x.lat], zoom: 11 }); } }, h('b', null, x.code), ` ${x.name}`, h('span', null, fmt(x.n, 0))))),
    h('h4', null, 'Fastest trains (average incl. halts)'),
    list(s.fastest.map(({ t, v }) => h('li', { onclick: () => selectTrain(t.i) }, h('b', { style: { color: TYPE_COLORS[t.type] } }, t.no), ` ${t.name}`, h('span', null, `${fmt(v, 0)} km/h`)))),
    h('h4', null, 'Longest journeys'),
    list(s.longest.map((t) => h('li', { onclick: () => selectTrain(t.i) }, h('b', { style: { color: TYPE_COLORS[t.type] } }, t.no), ` ${t.name}`, h('span', null, `${fmt(t.kmTot, 0)} km`)))));
}
export function drawPanel() {
  const root = R.root;
  if (!root) return;
  if (!R.data) {
    setKids(root, h('div', { class: 'rail-hero' }, h('h3', null, 'Indian Railways — live timetable map'), h('p', null, 'Every passenger train of the weekly timetable moving on the map: 14,484 trains, 8,639 stations.')),
      h('div', { class: 'pad' }, h('p', { class: 'small muted' }, R.error || 'Loading timetable (≈ 2 MB)…'), R.error ? btn('Try again', () => startRailway(), 'btn small primary') : h('div', { class: 'rail-loading' })));
    return;
  }
  const counts = typeCounts();
  const res = searchResults(R.query);
  const u = R.ui = {
    day: h('span', { class: 'rail-day-badge' }), clock: h('span', { class: 'rail-clock' }), running: h('b'),
    play: h('button', { type: 'button', class: 'rail-play', 'aria-label': 'Play / pause', onclick: () => { if (R.live) { R.live = false; R.playing = false; } else R.playing = !R.playing; updateClockUI(); } }),
    scrub: h('input', { type: 'range', min: 0, max: WEEK - 1, step: 5, value: Math.floor(R.t), 'aria-label': 'Time of the week', oninput: (e) => { R.live = false; R.t = +e.target.value; paintTrains(); updateClockUI(); } }),
  };
  const q = h('input', { type: 'search', class: 'rail-search', placeholder: 'Train number, name or station…', value: R.query, 'aria-label': 'Search trains and stations', oninput: (e) => { R.query = e.target.value; clearTimeout(q._t); q._t = setTimeout(() => { drawPanel(); const n = R.root.querySelector('.rail-search'); n?.focus(); n?.setSelectionRange(n.value.length, n.value.length); }, 180); } });
  setKids(root,
    h('div', { class: 'rail-hero' },
      h('div', { class: 'rail-hero-top' }, h('h3', null, 'Indian Railways'), h('button', { type: 'button', class: 'icon-btn small hdr', title: 'Hide railway layers', 'aria-label': 'Hide railway layers', onclick: stopRailway }, '✕')),
      h('div', { class: 'rail-clock-row' }, u.day, u.clock, h('small', null, R.live ? 'IST · live' : 'IST · simulated')),
      h('div', { class: 'rail-ctrl' }, u.play,
        h('button', { type: 'button', class: `rail-now ${R.live ? 'on' : ''}`, title: 'Follow the real clock (India Standard Time)', onclick: () => { R.live = !R.live; R.playing = true; drawPanel(); } }, 'Now'),
        h('select', { class: 'rail-speed', 'aria-label': 'Simulation speed', onchange: (e) => { R.speed = +e.target.value; R.live = false; R.playing = true; drawPanel(); } }, SPEEDS.map(([v, l]) => h('option', { value: v, selected: Math.abs(v - R.speed) < 1e-9 }, l)))),
      u.scrub,
      h('div', { class: 'rail-ticks', 'aria-hidden': 'true' }, DAYS.map((d) => h('span', null, d))),
      h('div', { class: 'rail-stats-row' }, h('div', null, u.running, h('small', null, 'running now')), h('div', null, h('b', null, fmt(R.trains.length, 0)), h('small', null, 'trains')), h('div', null, h('b', null, fmt(R.stations.filter((s) => s.n).length, 0)), h('small', null, 'stations')))),
    h('div', { class: 'rail-body' },
      q,
      res.trains.length || res.stations.length ? h('ul', { class: 'rail-results' },
        res.trains.map((t) => h('li', { onclick: () => { R.query = ''; selectTrain(t.i); } }, h('i', { style: { background: TYPE_COLORS[t.type] } }), h('b', null, t.no), h('span', null, t.name), h('small', null, `${t.src.code} ➜ ${t.dst.code}`))),
        res.stations.map((s) => h('li', { onclick: () => { R.query = ''; selectStation(s.i); map.flyTo({ center: [s.lng, s.lat], zoom: 11 }); } }, h('i', { class: 'st' }), h('b', null, s.code), h('span', null, s.name), h('small', null, `${s.n} trains`)))) : null,
      R.sel != null ? trainCard(R.trains[R.sel]) : null,
      R.station != null ? stationBoard(R.station) : null,
      h('div', { class: 'rail-card' },
        h('h4', null, 'Train types'),
        h('div', { class: 'rail-chips' }, R.types.map((t) => h('button', { type: 'button', class: `rail-chip ${R.typeOn.has(t) ? 'on' : ''}`, style: { '--c': TYPE_COLORS[t] || '#38bdf8' }, onclick: () => { if (R.typeOn.has(t)) R.typeOn.delete(t); else R.typeOn.add(t); paintTrains(); drawPanel(); } }, h('i'), t, h('small', null, fmt(counts[t] || 0, 0))))),
        h('div', { class: 'row wrap' }, btn('All', () => { R.typeOn = new Set(R.types); paintTrains(); drawPanel(); }, 'btn tiny'), btn('Premium only', () => { R.typeOn = new Set(['Rajdhani', 'Shatabdi', 'Vande Bharat']); paintTrains(); drawPanel(); }, 'btn tiny')),
        h('h4', null, 'Region'),
        h('div', { class: 'rail-chips regions' }, REGIONS.map(([id, l, b]) => h('button', { type: 'button', class: 'rail-chip plain', onclick: () => fitBBox(b, { padding: 20, maxZoom: 9 }) }, l))),
        h('h4', null, 'Map'),
        ...[['showNet', 'Rail network (by trains per week)'], ['showSt', 'Stations & hubs'], ['showLabels', 'Labels']].map(([k, l]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: R[k], onchange: (e) => { R[k] = e.target.checked; applyVisibility(); } }), l)),
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, `Max trains drawn: ${fmt(R.maxTrains, 0)}`), h('input', { type: 'range', min: 200, max: 15000, step: 100, value: R.maxTrains, oninput: (e) => { R.maxTrains = +e.target.value; e.target.previousElementSibling.textContent = `Max trains drawn: ${fmt(R.maxTrains, 0)}`; paintTrains(); } })),
        h('div', { class: 'rail-legend' }, h('span', null, 'Trains / week on a section'), h('i', { class: 'ramp' }), h('small', null, '1'), h('small', null, '1,500+'))),
      statsCard(),
      h('div', { class: 'rail-card' },
        h('h4', null, 'Use in GeoVision'),
        h('div', { class: 'row wrap' },
          btn('Network → layer', () => exportNetwork(), 'btn tiny'),
          btn('Stations → layer', () => exportStations(), 'btn tiny'),
          btn('Running trains → layer', () => exportRunning(), 'btn tiny'),
          btn('Dark basemap', () => import('./map.js').then((m) => m.setBasemap('carto-dark-nolabels')), 'btn tiny')),
        h('p', { class: 'hint' }, 'Exported layers work with styling, attribute table, analysis tools, dashboards, layouts and story maps.')),
      h('p', { class: 'rail-credit' }, 'Timetable & route data: ', h('a', { href: 'https://sonakshimehrotra.github.io/Rail-Route-Rendering/', target: '_blank', rel: 'noopener' }, 'Rail Route Rendering'), ' by Sonakshi Mehrotra (Indian Railways public timetable). Positions are scheduled, not live GPS — real trains may be late.')));
  updateClockUI();
}

// ------------------------------------------------------------------ exports
function routeLayer(tr) {
  geom(tr);
  const line = []; for (let k = 0; k < tr.path.length; k += 2) line.push([tr.path[k], tr.path[k + 1]]);
  const feats = [{ type: 'Feature', properties: { train_no: tr.no, name: tr.name, type: tr.type, from: tr.src.code, to: tr.dst.code, km: Math.round(tr.kmTot), journey_min: Math.round(tr.end), stops: tr.stops.length, feature: 'route' }, geometry: { type: 'LineString', coordinates: line } },
    ...tr.stops.map((s, k) => { const st = R.stations[s.s]; return { type: 'Feature', properties: { train_no: tr.no, seq: k + 1, code: st.code, station: st.name, arr: s.arr >= 0 ? hhmm(tr.sm + s.arr) : '', dep: s.dep >= 0 ? hhmm(tr.sm + s.dep) : '', halt_min: s.halt, km: s.km, feature: 'stop' }, geometry: { type: 'Point', coordinates: [st.lng, st.lat] } }; })];
  const l = addVectorLayer({ type: 'FeatureCollection', features: feats }, `Train ${tr.no} · ${tr.src.code}–${tr.dst.code}`, { source: 'Rail Route Rendering timetable', kind: 'Railway route' });
  addHistory('Railway route to layer', tr.no, {}, l.name);
  toast(`Added route of ${tr.no} (${tr.stops.length} stops) as a layer.`, 'ok');
}
function exportNetwork() {
  const l = addVectorLayer(R.netFC, 'Indian rail network (trains per week)', { source: 'Rail Route Rendering timetable', kind: 'Railway network' });
  toast(`${fmt(R.netFC.features.length, 0)} network sections added. Style by “trains_per_week” for a traffic map.`, 'ok'); void l;
}
function exportStations() {
  const l = addVectorLayer(stationsFC(), 'Railway stations (trains stopping)', { source: 'Rail Route Rendering timetable', kind: 'Railway stations' }); void l;
  toast('Stations added — use “trains” for graduated symbols or hot-spot analysis.', 'ok');
}
function exportRunning() {
  const [d, tm] = clockText(R.t);
  const feats = map.getSource(ID.tr)?._data?.features || [];
  const out = feats.map((f) => { const tr = R.trains[f.properties.i]; const st = status(tr, f.properties.e); return { type: 'Feature', properties: { train_no: tr.no, name: tr.name, type: tr.type, from: tr.src.code, to: tr.dst.code, status: st.halted ? 'halted' : 'running', speed_kmh: Math.round(st.speed), km_done: Math.round(st.km), at: `${d} ${tm} IST` }, geometry: f.geometry }; });
  addVectorLayer({ type: 'FeatureCollection', features: out }, `Trains running ${d} ${tm}`, { source: 'Rail Route Rendering timetable (scheduled positions)', kind: 'Railway snapshot' });
  toast(`${out.length} train positions saved as a layer.`, 'ok');
}
function timetableCSV(tr) {
  const rows = [['seq', 'code', 'station', 'arr', 'dep', 'halt_min', 'km', 'day', 'lat', 'lon']];
  tr.stops.forEach((s, k) => { const st = R.stations[s.s]; rows.push([k + 1, st.code, st.name, s.arr >= 0 ? hhmm(tr.sm + s.arr) : '', s.dep >= 0 ? hhmm(tr.sm + s.dep) : '', s.halt, s.km, Math.floor((tr.sm + Math.max(0, s.arr >= 0 ? s.arr : s.dep)) / 1440) + 1, st.lat, st.lng]); });
  download(`train_${tr.no}_timetable.csv`, rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n'), 'text/csv');
}

// ------------------------------------------------------------------ lifecycle
export async function startRailway({ fit = true } = {}) {
  R.error = '';
  drawPanel();
  try { await loadRailData(); } catch (e) { R.error = e.message; drawPanel(); toast(e.message, 'error'); return; }
  if (!R.on) {
    if (!R.started) { R.t = istNow(); R.started = true; }
    addLayers();
    R.on = true; R.lastTick = 0;
    R.raf = requestAnimationFrame(frame);
    if (fit && map.getZoom() < 4.5 || fit && !insideIndia()) fitBBox(REGIONS[0][2], { padding: 10 });
  }
  drawPanel();
}
const insideIndia = () => { const c = map.getCenter(); return c.lng > 66 && c.lng < 99 && c.lat > 5 && c.lat < 37; };
export function stopRailway() {
  R.on = false; cancelAnimationFrame(R.raf); R.follow = false;
  removeLayers();
  if (R.root) setKids(R.root, h('div', { class: 'rail-hero' }, h('h3', null, 'Indian Railways — live timetable map'), h('p', null, 'Every passenger train of the weekly timetable moving on the map, by schedule.')),
    h('div', { class: 'pad' }, btn('▶ Show trains on the map', () => startRailway(), 'btn primary wide'), h('p', { class: 'hint' }, 'Loads ≈ 2 MB of timetable data the first time.')));
}
/** Left-sidebar tab renderer: keeps one root element so the state survives re-renders. */
export function railTab() {
  if (!R.root) { R.root = h('div', { class: 'rail' }); }
  if (R.on || R.loading) drawPanel(); else stopRailway();
  return R.root;
}
export function openRailway() {
  import('./ui.js').then((u) => { document.body.classList.add('left-open'); u.showTab('railway'); startRailway(); });
}
bus.on('basemap', () => { if (R.on && !map.getSource(ID.net)) addLayers(); });
export const railState = () => R;
export { status as railStatus, instances as railInstances, istNow };
void state;
