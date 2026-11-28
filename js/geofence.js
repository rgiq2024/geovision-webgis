// Geofencing: define fences (polygons, buffers, drawn shapes), tag points
// inside / outside, detect enter / exit events and dwell time from tracks,
// and monitor a live or simulated position with alerts.
import { map, state, overlaySource, raiseOverlays } from './map.js';
import { h, bus, toast, runTask, fmt, download, toCSV, uid, setKids } from './util.js';
import { openPanel, field, select, btn, row, num, text, table, helpBlock, section, confirmBox } from './ui.js';
import { getLayer, vectorLayers, fieldsOf, addVectorLayer, applyStyle, updateVector, snapshot } from './layers.js';
import { startSketch, cancelSketch } from './draw.js';
import { addHistory } from './project.js';
import { pushResult } from './rs.js';

const GF = { fences: [], tab: 'fences', src: '', nameField: '', onlySel: false, buffer: 500, tagLayer: '', trackLayer: '', idField: '', timeField: '', live: null, sim: false, device: null, inside: new Set(), log: [] };
export const geofenceState = () => ({ fences: GF.fences });
export function restoreGeofences(s) { if (s?.fences) { GF.fences = s.fences; drawFences(); } }

// ------------------------------------------------------------------ pure helpers (exported for tests)
export function fencesAt(pt, fences) {
  const p = turf.point(pt);
  return fences.filter((f) => { try { return turf.booleanPointInPolygon(p, f.geometry); } catch { return false; } });
}
/**
 * Enter / exit events from time-ordered positions of one object.
 * positions: [{t: epoch ms, c:[lon,lat], props}]; returns [{fence, event, t, dwellMin?}]
 */
export function detectEvents(positions, fences) {
  const out = [];
  let inside = new Map(); // fence id → enter time
  positions.forEach((p, i) => {
    const now = new Set(fencesAt(p.c, fences).map((f) => f.id));
    for (const f of fences) {
      const was = inside.has(f.id), is = now.has(f.id);
      if (!was && is) { inside.set(f.id, p.t); if (i > 0 || true) out.push({ fence: f, event: 'enter', t: p.t, c: p.c, i }); }
      if (was && !is) { const t0 = inside.get(f.id); inside.delete(f.id); out.push({ fence: f, event: 'exit', t: p.t, c: p.c, i, dwellMin: (p.t - t0) / 60000 }); }
    }
  });
  for (const [fid, t0] of inside) {
    const last = positions[positions.length - 1];
    out.push({ fence: fences.find((f) => f.id === fid), event: 'still inside', t: last.t, c: last.c, i: positions.length - 1, dwellMin: (last.t - t0) / 60000 });
  }
  return out;
}

// ------------------------------------------------------------------ overlay
const OV = 'ov-geofence';
function drawFences() {
  if (!map?.isStyleLoaded?.()) return;
  overlaySource(OV);
  if (!map.getLayer(`${OV}-fill`)) {
    map.addLayer({ id: `${OV}-fill`, type: 'fill', source: OV, filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': ['case', ['==', ['get', 'rule'], 'restricted'], '#e34948', '#2a78d6'], 'fill-opacity': ['case', ['get', 'active'], 0.28, 0.08] } });
    map.addLayer({ id: `${OV}-line`, type: 'line', source: OV, filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'line-color': ['case', ['==', ['get', 'rule'], 'restricted'], '#b3261e', '#1d5fa8'], 'line-width': 2.2, 'line-dasharray': [3, 2] } });
    map.addLayer({ id: `${OV}-label`, type: 'symbol', source: OV, filter: ['==', ['geometry-type'], 'Point'], layout: { 'text-field': ['get', 'name'], 'text-size': 11, 'text-font': ['Open Sans Bold'], 'text-allow-overlap': false }, paint: { 'text-color': '#13222b', 'text-halo-color': '#fff', 'text-halo-width': 1.6 } });
    map.addLayer({ id: `${OV}-device`, type: 'circle', source: `${OV}`, filter: ['==', ['get', 'kind'], 'device'], paint: { 'circle-radius': 8, 'circle-color': '#e8590c', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });
  }
  const feats = [];
  for (const f of GF.fences) {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const pc of polys) feats.push({ type: 'Feature', properties: { name: f.name, rule: f.rule, active: GF.inside.has(f.id) }, geometry: { type: 'Polygon', coordinates: pc } });
    try { feats.push({ type: 'Feature', properties: { name: f.name }, geometry: turf.pointOnFeature(f).geometry }); } catch { /* */ }
  }
  if (GF.device) feats.push({ type: 'Feature', properties: { kind: 'device' }, geometry: { type: 'Point', coordinates: GF.device } });
  map.getSource(OV).setData({ type: 'FeatureCollection', features: feats });
  raiseOverlays();
}

// ------------------------------------------------------------------ fence management
const polyLayers = () => vectorLayers().filter((l) => l.meta.geometryTypes.some((t) => /Polygon/.test(t)));
function addFence(geometry, name, meta = {}) {
  const fence = { type: 'Feature', id: uid('gf'), name: name || `Fence ${GF.fences.length + 1}`, rule: 'alert-enter', geometry, properties: {}, ...meta };
  fence.areaKm2 = turf.area(fence) / 1e6;
  GF.fences.push(fence);
  drawFences();
  bus.emit('geofences');
  return fence;
}

let body = null;
export function openGeofence(tab) {
  if (tab) GF.tab = tab;
  body = h('div', { class: 'gf' });
  const mine = body;
  render();
  openPanel('Geofencing', body, { wide: true, onClose: () => { if (body !== mine) return; body = null; cancelSketch(true); } });
  drawFences();
}
function render() {
  if (!body) return;
  const tabs = [['fences', 'Fences'], ['tag', 'Points in fences'], ['events', 'Track events'], ['live', 'Live monitor']];
  setKids(body, 
    h('div', { class: 'seg net-tabs' }, tabs.map(([id, lab]) => h('button', { type: 'button', class: GF.tab === id ? 'active' : '', onclick: () => { GF.tab = id; render(); } }, lab))),
    { fences: fencesTab, tag: tagTab, events: eventsTab, live: liveTab }[GF.tab](),
    h('div', { class: 'results', id: 'gf-results' }));
}

function fencesTab() {
  const pl = polyLayers();
  if (!getLayer(GF.src)) GF.src = (pl.find((l) => /zone|fence|area/i.test(l.name)) || pl[0])?.id || '';
  const l = getLayer(GF.src);
  if (l && !fieldsOf(l).includes(GF.nameField)) GF.nameField = fieldsOf(l).find((f) => /name/i.test(f)) || '';
  const vl = vectorLayers();
  return h('div', null,
    helpBlock({ description: 'A geofence is a virtual boundary. Create fences from polygon features, from a buffer around points or lines, or draw them. Each fence has a rule: alert on enter (restricted area) or alert on exit (allowed area).', output: 'Fences are drawn on the map and saved with the project.' }),
    section('From a polygon layer',
      pl.length ? [field('Polygon layer', select(pl.map((x) => ({ value: x.id, label: x.name })), GF.src, (v) => { GF.src = v; render(); })),
        row(field('Name field', select([{ value: '', label: '(numbered)' }, ...fieldsOf(l)], GF.nameField, (v) => { GF.nameField = v; })),
          h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: GF.onlySel, onchange: (e) => { GF.onlySel = e.target.checked; } }), 'Selected only')),
        btn('Create fences', () => {
          let feats = l.geojson.features.filter((f) => /Polygon/.test(f.geometry?.type));
          if (GF.onlySel) feats = feats.filter((f) => state.selection.layerId === l.id && state.selection.ids.has(f.properties._fid));
          if (!feats.length) return toast('No polygons to use.', 'warn');
          feats.forEach((f, i) => addFence(f.geometry, GF.nameField ? String(f.properties[GF.nameField]) : `${l.name} ${i + 1}`, { source: l.name }));
          toast(`${feats.length} fence(s) created.`, 'ok'); render();
        }, 'btn small primary')] : h('p', { class: 'hint' }, 'No polygon layer loaded.')),
    section('Buffer around features',
      vl.length ? [row(field('Layer (points or lines)', select(vl.map((x) => ({ value: x.id, label: x.name })), GF.bufLayer || vl[0].id, (v) => { GF.bufLayer = v; })),
        field('Radius (m)', num(GF.buffer, { min: 1, onchange: (e) => { GF.buffer = +e.target.value; } }))),
        btn('Create buffer fences', () => runTask('Buffer fences', async () => {
          const bl = getLayer(GF.bufLayer || vl[0].id);
          let feats = bl.geojson.features;
          if (state.selection.layerId === bl.id && state.selection.ids.size) feats = feats.filter((f) => state.selection.ids.has(f.properties._fid));
          if (feats.length > 300) throw new Error('More than 300 features — select the ones you need first.');
          const nf = fieldsOf(bl).find((f) => /name/i.test(f));
          feats.forEach((f, i) => { const b = turf.buffer(f, GF.buffer, { units: 'meters', steps: 24 }); if (b) addFence(b.geometry, `${nf ? f.properties[nf] : `${bl.name} ${i + 1}`} (${GF.buffer} m)`, { source: `buffer ${bl.name}` }); });
          toast(`${feats.length} buffer fence(s) created.`, 'ok'); render();
        }), 'btn small')] : null),
    section('Draw',
      h('div', { class: 'row wrap' },
        btn('Draw polygon fence', () => startSketch('polygon', { label: 'Draw the geofence', onDone: async (f) => { addFence(f.geometry); render(); } }), 'btn small'),
        btn('Draw circle fence', () => startSketch('circle', { label: 'Draw a circular geofence', onDone: (f) => { addFence(f.geometry); render(); } }), 'btn small'),
        btn('Draw rectangle fence', () => startSketch('rectangle', { label: 'Draw a rectangular geofence', onDone: (f) => { addFence(f.geometry); render(); } }), 'btn small'))),
    section(`Fences (${GF.fences.length})`,
      GF.fences.length ? h('ul', { class: 'gf-list' }, GF.fences.map((f) => h('li', null,
        h('input', { type: 'text', value: f.name, 'aria-label': 'Fence name', onchange: (e) => { f.name = e.target.value; drawFences(); } }),
        select([{ value: 'alert-enter', label: 'Alert on enter' }, { value: 'alert-exit', label: 'Alert on exit' }, { value: 'restricted', label: 'Restricted (violation on enter)' }], f.rule, (v) => { f.rule = v; drawFences(); }, { class: 'mini', 'aria-label': 'Rule' }),
        h('small', { class: 'muted mono' }, `${fmt(f.areaKm2, 2)} km²`),
        btn('Zoom', () => map.fitBounds(turf.bbox(f), { padding: 60, maxZoom: 15 }), 'link-btn'),
        btn('✕', () => { GF.fences = GF.fences.filter((x) => x !== f); drawFences(); render(); }, 'icon-btn small', { 'aria-label': 'Delete fence' })))) : h('p', { class: 'hint' }, 'No fences yet.'),
      GF.fences.length ? h('div', { class: 'row wrap' },
        btn('Export fences (GeoJSON)', () => download('geofences.geojson', JSON.stringify({ type: 'FeatureCollection', features: GF.fences.map((f) => ({ type: 'Feature', properties: { name: f.name, rule: f.rule, area_km2: +f.areaKm2.toFixed(4) }, geometry: f.geometry })) }), 'application/geo+json'), 'btn small'),
        btn('Add as layer', () => { const l2 = addVectorLayer({ type: 'FeatureCollection', features: GF.fences.map((f) => ({ type: 'Feature', properties: { name: f.name, rule: f.rule }, geometry: f.geometry })) }, 'Geofences', { source: 'Geofencing' }); l2.style.color = '#e34948'; l2.style.fillOpacity = 0.15; applyStyle(l2); }, 'btn small'),
        btn('Delete all', async () => { if (await confirmBox('Delete fences', 'Remove all geofences?')) { GF.fences = []; drawFences(); render(); } }, 'btn small danger')) : null));
}
const needFences = () => (GF.fences.length ? null : h('div', { class: 'callout small' }, 'Create at least one fence in the Fences tab first.'));

// ------------------------------------------------------------------ tag points
function tagTab() {
  const pl = vectorLayers().filter((l) => l.meta.geometryTypes.some((t) => /Point/.test(t)));
  if (!getLayer(GF.tagLayer)) GF.tagLayer = pl[0]?.id || '';
  return h('div', null,
    helpBlock({ description: 'Checks every point against every fence and writes the result to the layer.', output: 'Fields gf_inside (1/0) and gf_fences (names), a summary table per fence, and the layer styled inside / outside.' }),
    needFences(),
    pl.length ? [field('Point layer', select(pl.map((x) => ({ value: x.id, label: `${x.name} (${x.meta.featureCount})` })), GF.tagLayer, (v) => { GF.tagLayer = v; })),
      row(btn('Tag points', runTag, 'btn primary wide', { disabled: !GF.fences.length }))] : h('p', { class: 'hint' }, 'Add a point layer (e.g. Catalog → Demo: vehicle tracks).'));
}
function runTag() {
  return runTask('Points in geofences', async () => {
    const l = getLayer(GF.tagLayer);
    snapshot(l);
    const counts = new Map(GF.fences.map((f) => [f.id, 0]));
    let inside = 0;
    for (const f of l.geojson.features) {
      if (f.geometry?.type !== 'Point') continue;
      const hit = fencesAt(f.geometry.coordinates, GF.fences);
      hit.forEach((x) => counts.set(x.id, counts.get(x.id) + 1));
      f.properties.gf_inside = hit.length ? 1 : 0;
      f.properties.gf_fences = hit.map((x) => x.name).join('; ') || null;
      if (hit.length) inside++;
    }
    updateVector(l);
    l.style = { ...l.style, mode: 'categorized', field: 'gf_inside', classes: [{ value: '1', label: 'Inside a fence', color: '#e34948' }, { value: '0', label: 'Outside', color: '#8a969c' }] };
    applyStyle(l);
    const rows = GF.fences.map((f) => [f.name, counts.get(f.id), fmt((100 * counts.get(f.id)) / Math.max(1, l.geojson.features.length), 1)]);
    document.getElementById('gf-results')?.prepend(h('div', { class: 'result' }, h('h4', null, `${inside} of ${l.geojson.features.length} points inside fences`), table(['Fence', 'Points', '%'], rows)));
    pushResult({ kind: 'geofence', title: `Points in geofences — ${l.name}`, table: { headers: ['Fence', 'Points', '%'], rows }, summary: [['Points inside', inside], ['Points total', l.geojson.features.length]] });
    addHistory('Geofence tagging', l.name, { fences: GF.fences.length }, `${inside} inside`, l.id);
  });
}

// ------------------------------------------------------------------ track events
function eventsTab() {
  const pl = vectorLayers().filter((l) => l.meta.geometryTypes.some((t) => /Point/.test(t)));
  if (!getLayer(GF.trackLayer)) GF.trackLayer = (pl.find((l) => /track|gps|vehicle/i.test(l.name)) || pl[0])?.id || '';
  const l = getLayer(GF.trackLayer), fields = l ? fieldsOf(l) : [];
  if (l && !fields.includes(GF.idField)) GF.idField = fields.find((f) => /vehicle|id|device|name|asset/i.test(f)) || '';
  if (l && !fields.includes(GF.timeField)) GF.timeField = fields.find((f) => /time|date|timestamp/i.test(f)) || '';
  return h('div', null,
    helpBlock({ description: 'Orders each object’s positions by time and records when it enters and leaves each fence, with dwell time. Restricted fences flag an entry as a violation; “alert on exit” fences flag leaving.', input: 'Point layer with an object id field and a date/time field (ISO text or epoch).', output: 'Events table + CSV, event point layer (enter / exit), per-fence summary.' }),
    needFences(),
    l ? [field('Track points', select(pl.map((x) => ({ value: x.id, label: x.name })), GF.trackLayer, (v) => { GF.trackLayer = v; render(); })),
      row(field('Object id field', select([{ value: '', label: '(single object)' }, ...fields], GF.idField, (v) => { GF.idField = v; })), field('Time field', select(fields, GF.timeField, (v) => { GF.timeField = v; }))),
      row(btn('Detect enter / exit events', runEvents, 'btn primary wide', { disabled: !GF.fences.length }))] : h('p', { class: 'hint' }, 'Add a point track layer (Catalog → Demo: vehicle tracks).'));
}
function parseTime(v) {
  if (typeof v === 'number') return v < 1e11 ? v * 1000 : v;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : NaN;
}
function runEvents() {
  return runTask('Geofence events', async () => {
    const l = getLayer(GF.trackLayer);
    if (!GF.timeField) throw new Error('Choose the time field.');
    const byId = new Map();
    let bad = 0;
    for (const f of l.geojson.features) {
      if (f.geometry?.type !== 'Point') continue;
      const t = parseTime(f.properties[GF.timeField]);
      if (!Number.isFinite(t)) { bad++; continue; }
      const id = GF.idField ? String(f.properties[GF.idField]) : 'object';
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push({ t, c: f.geometry.coordinates });
    }
    if (!byId.size) throw new Error(`No usable time values in “${GF.timeField}”.`);
    const events = [];
    for (const [id, pos] of byId) { pos.sort((a, b) => a.t - b.t); for (const e of detectEvents(pos, GF.fences)) events.push({ id, ...e }); }
    events.sort((a, b) => a.t - b.t);
    const violation = (e) => (e.fence.rule === 'restricted' && e.event === 'enter') || (e.fence.rule === 'alert-exit' && e.event === 'exit');
    const iso = (t) => new Date(t).toISOString().replace('T', ' ').slice(0, 19);
    const headers = ['object', 'fence', 'event', 'time (UTC)', 'dwell (min)', 'alert'];
    const rows = events.map((e) => [e.id, e.fence.name, e.event, iso(e.t), e.dwellMin != null ? +e.dwellMin.toFixed(1) : '', violation(e) ? 'VIOLATION' : '']);
    if (events.length) {
      const el = addVectorLayer({ type: 'FeatureCollection', features: events.map((e, i) => ({ type: 'Feature', properties: { object: e.id, fence: e.fence.name, event: e.event, time: iso(e.t), dwell_min: e.dwellMin != null ? +e.dwellMin.toFixed(1) : null, violation: violation(e) ? 1 : 0, seq: i + 1 }, geometry: { type: 'Point', coordinates: e.c } })) }, `Geofence events (${events.length})`, { source: `Geofencing — ${l.name}` });
      el.style = { ...el.style, mode: 'categorized', field: 'event', radius: 7, classes: [{ value: 'enter', label: 'Enter', color: '#1baf7a' }, { value: 'exit', label: 'Exit', color: '#e34948' }, { value: 'still inside', label: 'Still inside at end', color: '#eda100' }] };
      applyStyle(el);
    }
    const sum = GF.fences.map((f) => {
      const ev = events.filter((e) => e.fence === f);
      return [f.name, ev.filter((e) => e.event === 'enter').length, new Set(ev.map((e) => e.id)).size, +ev.reduce((s, e) => s + (e.dwellMin || 0), 0).toFixed(1), ev.filter(violation).length];
    });
    document.getElementById('gf-results')?.prepend(h('div', { class: 'result' },
      h('h4', null, `${events.length} events · ${byId.size} object(s)`), bad ? h('p', { class: 'hint' }, `${bad} point(s) skipped (unreadable time).`) : null,
      table(['Fence', 'Entries', 'Objects', 'Dwell (min)', 'Alerts'], sum),
      h('div', { class: 'table-wrap tall' }, table(headers, rows.slice(0, 200))),
      row(btn('Download events CSV', () => download('geofence_events.csv', toCSV([headers, ...rows]), 'text/csv'), 'btn small primary'))));
    pushResult({ kind: 'geofence', title: `Geofence events — ${l.name}`, table: { headers: ['Fence', 'Entries', 'Objects', 'Dwell (min)', 'Alerts'], rows: sum }, summary: [['Events', events.length], ['Objects', byId.size], ['Alerts', rows.filter((r) => r[5]).length]] });
    addHistory('Geofence events', l.name, { fences: GF.fences.length, id: GF.idField, time: GF.timeField }, `${events.length} events`, l.id);
  });
}

// ------------------------------------------------------------------ live monitor
let audio = null;
function beep() {
  try { audio ??= new AudioContext(); const o = audio.createOscillator(), g = audio.createGain(); o.frequency.value = 880; g.gain.value = 0.08; o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + 0.25); } catch { /* no audio */ }
}
function onPosition(c, source) {
  GF.device = c;
  const now = new Set(fencesAt(c, GF.fences).map((f) => f.id));
  for (const f of GF.fences) {
    const was = GF.inside.has(f.id), is = now.has(f.id);
    if (was === is) continue;
    const event = is ? 'enter' : 'exit';
    const alert = (f.rule === 'alert-enter' && is) || (f.rule === 'restricted' && is) || (f.rule === 'alert-exit' && !is);
    GF.log.unshift({ t: new Date(), fence: f.name, event, source, alert });
    if (alert) {
      beep();
      toast(`${f.rule === 'restricted' ? '⚠ Restricted area — ' : ''}${event === 'enter' ? 'Entered' : 'Left'} “${f.name}”`, f.rule === 'restricted' ? 'error' : 'warn', { timeout: 6000 });
      if ('Notification' in window && Notification.permission === 'granted') try { new Notification(`GeoVision geofence: ${event} ${f.name}`); } catch { /* */ }
    }
  }
  GF.inside = now;
  drawFences();
  if (body && GF.tab === 'live') render();
}
function liveTab() {
  const running = GF.live != null;
  return h('div', null,
    helpBlock({ description: 'Monitors your device position (browser GPS, after you allow it) or a simulated position you place by clicking the map. Crossing a fence raises an alert (toast, sound, optional desktop notification) and is logged.', limits: 'Your location stays in this browser — it is not sent anywhere. GPS accuracy depends on the device.' }),
    needFences(),
    h('div', { class: 'row wrap' },
      btn(running ? '■ Stop GPS monitoring' : '▶ Start GPS monitoring', () => {
        if (running) { navigator.geolocation.clearWatch(GF.live); GF.live = null; render(); return; }
        if (!navigator.geolocation) return toast('Geolocation is not available in this browser.', 'error');
        if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
        GF.live = navigator.geolocation.watchPosition((p) => { onPosition([p.coords.longitude, p.coords.latitude], `GPS ±${Math.round(p.coords.accuracy)} m`); }, (e) => { toast(`Location unavailable: ${e.message}`, 'error'); GF.live = null; render(); }, { enableHighAccuracy: true, maximumAge: 5000 });
        render();
      }, `btn ${running ? '' : 'primary'}`, { disabled: !GF.fences.length }),
      btn(GF.sim ? 'Stop simulation' : 'Simulate by clicking the map', () => {
        GF.sim = !GF.sim;
        if (GF.sim) { toast('Click the map to move the simulated device. Press the button again to stop.', 'info'); map.on('click', simClick); } else map.off('click', simClick);
        render();
      }, 'btn', { disabled: !GF.fences.length })),
    GF.device ? h('p', { class: 'small' }, `Position ${GF.device[1].toFixed(5)}, ${GF.device[0].toFixed(5)} · inside: ${[...GF.inside].map((id) => GF.fences.find((f) => f.id === id)?.name).filter(Boolean).join(', ') || 'no fence'}`) : null,
    section(`Event log (${GF.log.length})`,
      GF.log.length ? h('div', { class: 'table-wrap tall' }, table(['Time', 'Fence', 'Event', 'Source', 'Alert'], GF.log.slice(0, 100).map((e) => [e.t.toLocaleTimeString(), e.fence, e.event, e.source, e.alert ? '●' : '']))) : h('p', { class: 'hint' }, 'No events yet.'),
      GF.log.length ? row(btn('Download log CSV', () => download('geofence_live_log.csv', toCSV([['time', 'fence', 'event', 'source', 'alert'], ...GF.log.map((e) => [e.t.toISOString(), e.fence, e.event, e.source, e.alert ? 1 : 0])]), 'text/csv'), 'btn small'), btn('Clear log', () => { GF.log = []; render(); }, 'btn small')) : null));
}
function simClick(e) { if (GF.sim) onPosition([e.lngLat.lng, e.lngLat.lat], 'simulated'); }
export { text };
