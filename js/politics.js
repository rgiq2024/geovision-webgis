// Political map (v2.11): India's electoral geography on the GeoVision map.
//  • boundaries: India (Survey of India outline), states & UTs, 543 Lok Sabha
//    (parliamentary) constituencies, ~4,100 Vidhan Sabha (assembly) constituencies,
//    districts (Census 2011) — plus your own panchayat / ward / municipal maps;
//  • results: Lok Sabha 2024 (all candidates) and the latest assembly election
//    of every state (with bye-elections → the sitting MLA);
//  • thematic maps (party, alliance, margin, turnout, vote share, reservation,
//    women MLAs, assembly-segment lead …), hierarchy MP → assembly segments → MLA,
//    search, profiles, compare map (swipe / side by side), dashboard with charts,
//    delimitation table and export of every view as a normal GeoVision layer.
// Sources are credited in the panel and in data/politics/README.md.
import { map, fitBBox } from './map.js';
import { h, toast, setKids, fmt, download, bus, toCSV } from './util.js';
import { btn, openModal } from './ui.js';
import { addVectorLayer, applyStyle } from './layers.js';
import { addHistory } from './project.js';

const BASE = 'data/politics/';
const IDS = { area: 'ov-pol-area', pcl: 'ov-pol-pcline', st: 'ov-pol-state', ind: 'ov-pol-india', dist: 'ov-pol-dist' };
const ALLIANCE = { NDA: '#ff8c1a', INDIA: '#19aaed', Other: '#8d99a6' };
const CAT = { GEN: '#9fb3c8', SC: '#7b61ff', ST: '#1db954' };
const NODATA = '#d7dde4';
const RAMPS = {
  close: ['#5b0f5e', '#a3207a', '#e05a6e', '#f6a06b', '#fde4a6'], // close contest (dark) → landslide (light)
  seq: ['#eaf4ff', '#a8d1f5', '#5ca9e6', '#1f7ae0', '#0b3d84'],
  green: ['#f2fbe9', '#bfe5a0', '#79c56a', '#2f9a4a', '#0d5b2c'],
  heat: ['#fff5d6', '#fcd27a', '#f49a46', '#dd5a2b', '#9e1f1f'],
};

const P = {
  loading: null, error: null, ready: false, on: false, root: null,
  geo: {}, feats: {}, ls: null, vs: null, parties: {}, meta: {},
  pc: new Map(), ac: new Map(), acByPc: new Map(), states: new Map(),
  level: 'pc', metric: { pc: 'party', ac: 'mla', state: 'ls_alliance', district: 'state' }, party: 'BJP', st: '', focus: null,
  q: '', sel: null, showIndia: true, showDist: false, showPcLines: true, showLabels: true, opacity: 0.78,
  hoverId: null, popup: null, cmpLeft: 'ls_party', cmpRight: 'vs_party', cmpWatch: 0,
};

// ------------------------------------------------------------------ data
function decodeRing(str) {
  const out = []; let i = 0, lat = 0, lng = 0;
  while (i < str.length) {
    for (const k of [0, 1]) {
      let b, sh = 0, r = 0;
      do { b = str.charCodeAt(i++) - 63; r |= (b & 0x1f) << sh; sh += 5; } while (b >= 0x20);
      const d = r & 1 ? ~(r >> 1) : r >> 1;
      if (k === 0) lat += d; else lng += d;
    }
    out.push([lng / 1e4, lat / 1e4]);
  }
  return out;
}
const toGeom = (polys) => ({ type: 'MultiPolygon', coordinates: polys.map((p) => p.map(decodeRing)) });
function bboxOf(g) {
  let a = 180, b = 90, c = -180, d = -90;
  for (const poly of g.coordinates) for (const [x, y] of poly[0]) { if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y; }
  return [a, b, c, d];
}
async function getJSON(name) {
  const r = await fetch(BASE + name);
  if (!r.ok) throw new Error(`${BASE}${name} not found (HTTP ${r.status}).`);
  return r.json();
}
export function loadPolitics() {
  if (P.ready) return Promise.resolve(P);
  if (!P.loading) {
    P.loading = (async () => {
      const [ls, vs, gpc, gac, gst, gin, gdi] = await Promise.all(['lok-sabha-2024.json', 'vidhan-sabha.json', 'geo-pc.json', 'geo-ac.json', 'geo-states.json', 'geo-india.json', 'geo-districts.json'].map(getJSON));
      P.ls = ls; P.vs = vs; P.parties = ls.parties; P.meta = ls.meta;
      for (const r of ls.pcs) P.pc.set(r.k, r);
      for (const a of vs.acs) { P.ac.set(a.id, a); if (a.pc) { if (!P.acByPc.has(a.pc)) P.acByPc.set(a.pc, []); P.acByPc.get(a.pc).push(a); } }
      for (const list of P.acByPc.values()) list.sort((x, y) => x.no - y.no);
      // geometry → features (id = index for feature-state)
      P.feats.pc = gpc.map(([k, g], i) => ({ type: 'Feature', id: i, properties: { fid: i, key: k }, geometry: toGeom(g) }));
      P.feats.ac = gac.map(([k, g], i) => ({ type: 'Feature', id: i, properties: typeof k === 'object' ? { ...k, fid: i, key: `nd${i}`, srcId: k.id } : { fid: i, key: k }, geometry: toGeom(g) }));
      P.feats.state = gst.map(([k, g], i) => ({ type: 'Feature', id: i, properties: { fid: i, key: k }, geometry: toGeom(g) }));
      P.feats.district = gdi.map(([[name, st, code], g], i) => ({ type: 'Feature', id: i, properties: { fid: i, key: `d${code}`, name, st, code }, geometry: toGeom(g) }));
      P.feats.india = gin.map(([, g], i) => ({ type: 'Feature', id: i, properties: {}, geometry: toGeom(g) }));
      for (const lvl of ['pc', 'ac', 'state', 'district']) for (const f of P.feats[lvl]) f.bbox = bboxOf(f.geometry);
      buildStates();
      P.ready = true;
      return P;
    })();
    P.loading.catch((e) => { P.loading = null; P.error = e.message; drawPanel(); });
  }
  return P.loading;
}
const partyName = (a) => P.parties[a]?.name || a;
export const partyColor = (a) => P.parties[a]?.color || '#8d99a6';
const allianceOf = (a) => P.parties[a]?.alliance || 'Other';
const count = (arr, fn) => { const m = new Map(); for (const x of arr) { const k = fn(x); if (k == null) continue; m.set(k, (m.get(k) || 0) + 1); } return [...m.entries()].sort((a, b) => b[1] - a[1]); };
function buildStates() {
  const names = new Set([...P.feats.state.map((f) => f.properties.key)]);
  for (const st of names) {
    const pcs = P.ls.pcs.filter((p) => p.st === st), acs = P.vs.acs.filter((a) => a.st === st);
    const geoAcs = P.feats.ac.filter((f) => f.properties.nodata && !f.properties.gap && !f.properties.old && P.vs.acs.length && f.properties.st === st).length;
    const lsParty = count(pcs, (p) => p.party), lsAll = count(pcs, (p) => p.alliance), vsParty = count(acs, (a) => a.party), mlaParty = count(acs, (a) => a.mla_party);
    const year = acs.length ? Math.max(...acs.filter((a) => !a.by).map((a) => a.year)) : null;
    const tv = acs.reduce((s, a) => s + (a.total || 0), 0), te = acs.reduce((s, a) => s + (a.electors || 0), 0);
    P.states.set(st, {
      st, pcs, acs, lsParty, lsAll, vsParty, mlaParty, year,
      ls_seats: pcs.length, vs_seats: acs.length + geoAcs,
      ls_sc: pcs.filter((p) => p.cat === 'SC').length, ls_st: pcs.filter((p) => p.cat === 'ST').length,
      vs_sc: acs.filter((a) => a.cat === 'SC').length, vs_st: acs.filter((a) => a.cat === 'ST').length,
      turnout: te ? (tv / te) * 100 : null, women: acs.filter((a) => a.gender === 'F').length,
    });
  }
}
/** Party leading the most assembly segments of a parliamentary constituency. */
function segmentLead(k) {
  const list = P.acByPc.get(k) || [];
  if (!list.length) return null;
  const c = count(list, (a) => a.party);
  return { party: c[0][0], n: c[0][1], of: list.length, tie: c[1] && c[1][1] === c[0][1] };
}
const pshare = (rec, party) => { const c = rec.cands.find((x) => x[1] === party); return c ? c[3] : 0; };

// ------------------------------------------------------------------ thematic metrics
const M = {
  pc: [
    { id: 'party', label: 'Winning party (Lok Sabha 2024)', cat: true, get: (r) => r.party },
    { id: 'alliance', label: 'Alliance (NDA · INDIA · others)', cat: true, get: (r) => r.alliance, color: (v) => ALLIANCE[v] },
    { id: 'margin_pct', label: 'Victory margin (% of votes)', ramp: 'close', domain: [0, 5, 10, 20, 35], get: (r) => r.margin_pct, unit: '%' },
    { id: 'share', label: 'Winner’s vote share', ramp: 'seq', domain: [30, 40, 50, 60, 70], get: (r) => r.share, unit: '%' },
    { id: 'pshare', label: 'Vote share of a party…', ramp: 'heat', domain: [0, 15, 30, 45, 60], get: (r) => pshare(r, P.party), unit: '%', party: true },
    { id: 'nota', label: 'NOTA (% of votes)', ramp: 'heat', domain: [0, 0.5, 1, 2, 3], get: (r) => (r.total ? (r.nota / r.total) * 100 : null), unit: '%' },
    { id: 'cat', label: 'Reserved seats (SC / ST)', cat: true, get: (r) => r.cat || '—', color: (v) => CAT[v] || NODATA },
    { id: 'n', label: 'Number of candidates', ramp: 'seq', domain: [3, 8, 13, 20, 30], get: (r) => r.n },
    { id: 'seglead', label: 'Party leading most assembly segments', cat: true, get: (r) => segmentLead(r.k)?.party || null },
    { id: 'agree', label: 'Lok Sabha winner vs assembly-segment leader', cat: true, get: (r) => { const s = segmentLead(r.k); return s ? (s.party === r.party ? 'Same party' : allianceOf(s.party) === r.alliance && r.alliance !== 'Other' ? 'Same alliance' : 'Different') : null; }, color: (v) => ({ 'Same party': '#2f9a4a', 'Same alliance': '#9ad07a', Different: '#e0562f' })[v] },
  ],
  ac: [
    { id: 'mla', label: 'Sitting MLA’s party (incl. bye-elections)', cat: true, get: (r) => r.mla_party },
    { id: 'party', label: 'Winning party at the last general election', cat: true, get: (r) => r.party },
    { id: 'alliance', label: 'Alliance (2024 national alignment)', cat: true, get: (r) => allianceOf(r.mla_party), color: (v) => ALLIANCE[v] },
    { id: 'margin_pct', label: 'Victory margin (% of votes)', ramp: 'close', domain: [0, 5, 10, 20, 35], get: (r) => r.margin_pct, unit: '%' },
    { id: 'turnout', label: 'Turnout', ramp: 'green', domain: [50, 60, 70, 80, 90], get: (r) => r.turnout, unit: '%' },
    { id: 'share', label: 'Winner’s vote share', ramp: 'seq', domain: [30, 40, 50, 60, 70], get: (r) => r.share, unit: '%' },
    { id: 'pshare', label: 'Vote share of a party…', ramp: 'heat', domain: [0, 15, 30, 45, 60], get: (r) => pshare(r, P.party), unit: '%', party: true },
    { id: 'year', label: 'Year of the last assembly election', cat: true, get: (r) => String(r.year), color: (v) => ({ 2022: '#c7d7ea', 2023: '#8fb5dd', 2024: '#4f8fd0', 2025: '#1f63b5', 2026: '#0b3d84' })[v] || '#9aa' },
    { id: 'cat', label: 'Reserved seats (SC / ST)', cat: true, get: (r) => r.cat, color: (v) => CAT[v] },
    { id: 'gender', label: 'Women MLAs', cat: true, get: (r) => (r.gender === 'F' ? 'Woman' : r.gender === 'M' ? 'Man' : null), color: (v) => (v === 'Woman' ? '#d6336c' : '#c6d3e0') },
    { id: 'age', label: 'Age of the winner', ramp: 'seq', domain: [30, 40, 50, 60, 70], get: (r) => r.age },
    { id: 'nota', label: 'NOTA (% of votes)', ramp: 'heat', domain: [0, 0.5, 1, 2, 3], get: (r) => (r.total ? (r.nota / r.total) * 100 : null), unit: '%' },
  ],
  state: [
    { id: 'ls_alliance', label: 'Alliance with most Lok Sabha seats', cat: true, get: (s) => s.lsAll[0]?.[0], color: (v) => ALLIANCE[v] },
    { id: 'ls_party', label: 'Party with most Lok Sabha seats', cat: true, get: (s) => s.lsParty[0]?.[0] },
    { id: 'vs_party', label: 'Largest party in the assembly', cat: true, get: (s) => s.mlaParty[0]?.[0] },
    { id: 'ls_seats', label: 'Lok Sabha seats (delimitation)', ramp: 'seq', domain: [1, 5, 15, 30, 60], get: (s) => s.ls_seats },
    { id: 'vs_seats', label: 'Assembly seats', ramp: 'seq', domain: [30, 60, 120, 200, 300], get: (s) => s.vs_seats || null },
    { id: 'turnout', label: 'Assembly turnout (last election)', ramp: 'green', domain: [55, 62, 70, 77, 85], get: (s) => s.turnout, unit: '%' },
    { id: 'women', label: 'Women MLAs (%)', ramp: 'heat', domain: [3, 6, 9, 12, 16], get: (s) => (s.acs.length ? (s.women / s.acs.length) * 100 : null), unit: '%' },
  ],
  district: [{ id: 'state', label: 'Districts (Census 2011 boundaries)', cat: true, get: (d) => d.st, color: (v) => hashColor(v) }],
};
const LEVELS = [['state', 'States & UTs'], ['pc', 'Lok Sabha (MP)'], ['ac', 'Assembly (MLA)'], ['district', 'Districts']];
const metricDef = (lvl = P.level) => M[lvl].find((m) => m.id === P.metric[lvl]) || M[lvl][0];
function hashColor(s) { let x = 0; for (const c of String(s)) x = (x * 31 + c.charCodeAt(0)) >>> 0; return `hsl(${x % 360} 45% 62%)`; }
function rampColor(def, v) {
  if (v == null || Number.isNaN(v)) return NODATA;
  const cols = RAMPS[def.ramp], d = def.domain;
  let i = 0; while (i < d.length - 1 && v >= d[i + 1]) i++;
  return cols[i];
}
const colorOf = (def, v) => (v == null ? NODATA : def.cat ? (def.color ? def.color(v) : partyColor(v)) || NODATA : rampColor(def, v));
const recOf = (lvl, key) => (lvl === 'pc' ? P.pc.get(key) : lvl === 'ac' ? P.ac.get(key) : lvl === 'state' ? P.states.get(key) : null);
const stOf = (lvl, f) => (lvl === 'state' ? f.properties.key : lvl === 'pc' ? String(f.properties.key).split('|')[0] : f.properties.st || P.ac.get(f.properties.key)?.st);

function areaFC(lvl = P.level, def = metricDef(lvl)) {
  const feats = [];
  for (const f of P.feats[lvl]) {
    const st = stOf(lvl, f);
    if (P.st && st !== P.st && lvl !== 'state') continue;
    const r = lvl === 'district' ? f.properties : recOf(lvl, f.properties.key);
    const v = r ? def.get(r) : null;
    const name = lvl === 'district' ? f.properties.name : r?.name || r?.st || f.properties.name || '';
    const dim = P.focus != null && String(v) !== String(P.focus);
    feats.push({ type: 'Feature', id: f.id, properties: { fid: f.id, key: f.properties.key, name, v: v == null ? '' : typeof v === 'number' ? +v.toFixed(2) : v, c: colorOf(def, v), o: dim ? 0.12 : r || lvl === 'district' ? 1 : 0.5, nd: r || lvl === 'district' ? 0 : 1 }, geometry: f.geometry });
  }
  return { type: 'FeatureCollection', features: feats };
}

// ------------------------------------------------------------------ map layers
const fc = (features) => ({ type: 'FeatureCollection', features });
function addLayers() {
  if (map.getSource(IDS.area)) return;
  map.addSource(IDS.area, { type: 'geojson', data: areaFC(), promoteId: 'fid' });
  map.addLayer({ id: `${IDS.area}-fill`, type: 'fill', source: IDS.area, paint: {
    'fill-color': ['get', 'c'],
    'fill-opacity': ['*', ['get', 'o'], ['case', ['boolean', ['feature-state', 'hover'], false], Math.min(1, P.opacity + 0.15), P.opacity]] } });
  map.addLayer({ id: `${IDS.area}-line`, type: 'line', source: IDS.area, paint: { 'line-color': '#ffffff', 'line-opacity': 0.75, 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.15, 7, 0.6, 11, 1.4] } });
  map.addLayer({ id: `${IDS.area}-sel`, type: 'line', source: IDS.area, paint: { 'line-color': '#071528', 'line-width': ['case', ['boolean', ['feature-state', 'sel'], false], 3.2, ['boolean', ['feature-state', 'hover'], false], 1.6, 0], 'line-opacity': 0.95 } });
  map.addSource(IDS.pcl, { type: 'geojson', data: fc(P.feats.pc) });
  map.addLayer({ id: `${IDS.pcl}-line`, type: 'line', source: IDS.pcl, paint: { 'line-color': '#0b2340', 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.5, 9, 1.8], 'line-opacity': 0.75 } });
  map.addSource(IDS.dist, { type: 'geojson', data: fc(P.feats.district) });
  map.addLayer({ id: `${IDS.dist}-line`, type: 'line', source: IDS.dist, paint: { 'line-color': '#5b4636', 'line-width': 0.7, 'line-dasharray': [3, 2], 'line-opacity': 0.7 } });
  map.addSource(IDS.st, { type: 'geojson', data: fc(P.feats.state) });
  map.addLayer({ id: `${IDS.st}-line`, type: 'line', source: IDS.st, paint: { 'line-color': '#071528', 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.8, 8, 2.4], 'line-opacity': 0.85 } });
  map.addSource(IDS.ind, { type: 'geojson', data: fc(P.feats.india) });
  map.addLayer({ id: `${IDS.ind}-line`, type: 'line', source: IDS.ind, paint: { 'line-color': '#b3261e', 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 1.4, 8, 3], 'line-opacity': 0.9 } });
  map.addLayer({ id: `${IDS.area}-lbl`, type: 'symbol', source: IDS.area, minzoom: 0, layout: {
    'text-field': ['get', 'name'], 'text-size': ['interpolate', ['linear'], ['zoom'], 4, 10, 10, 13], 'text-font': ['Open Sans Semibold'],
    'text-max-width': 8, 'text-optional': true, 'text-padding': 3 },
  paint: { 'text-color': '#0b1f33', 'text-halo-color': 'rgba(255,255,255,0.9)', 'text-halo-width': 1.4 } });
  map.on('mousemove', `${IDS.area}-fill`, onHover);
  map.on('mouseleave', `${IDS.area}-fill`, onLeave);
  map.on('click', `${IDS.area}-fill`, (e) => { const f = e.features?.[0]; if (f) select(P.level, f.properties.key, { fly: false }); });
  applyVisibility();
}
function removeLayers() {
  const style = map.getStyle?.();
  if (!style) return;
  for (const l of [...style.layers]) if (l.id.startsWith('ov-pol-')) map.removeLayer(l.id);
  for (const s of Object.values(IDS)) if (map.getSource(s)) map.removeSource(s);
  P.popup?.remove(); P.popup = null;
}
function applyVisibility() {
  const vis = (id, on) => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  vis(`${IDS.ind}-line`, P.showIndia);
  vis(`${IDS.dist}-line`, P.showDist || P.level === 'district');
  vis(`${IDS.pcl}-line`, P.showPcLines && P.level === 'ac');
  vis(`${IDS.area}-lbl`, P.showLabels);
  if (map.getLayer(`${IDS.area}-lbl`)) map.setLayerZoomRange(`${IDS.area}-lbl`, { state: 3.5, pc: 6.2, ac: 7.6, district: 6.6 }[P.level], 24);
  if (map.getLayer(`${IDS.area}-fill`)) map.setPaintProperty(`${IDS.area}-fill`, 'fill-opacity', ['*', ['get', 'o'], ['case', ['boolean', ['feature-state', 'hover'], false], Math.min(1, P.opacity + 0.15), P.opacity]]);
}
function repaint() {
  if (!P.on || !P.ready) return;
  if (!map.getSource(IDS.area)) addLayers();
  map.getSource(IDS.area).setData(areaFC());
  P.hoverId = null;
  if (P.sel?.lvl === P.level) { const f = P.feats[P.level].find((x) => x.properties.key === P.sel.key); if (f) map.setFeatureState({ source: IDS.area, id: f.id }, { sel: true }); }
  applyVisibility();
}
function onHover(e) {
  const f = e.features?.[0]; if (!f) return;
  map.getCanvas().style.cursor = 'pointer';
  if (P.hoverId !== f.id) {
    if (P.hoverId != null) map.setFeatureState({ source: IDS.area, id: P.hoverId }, { hover: false });
    P.hoverId = f.id; map.setFeatureState({ source: IDS.area, id: f.id }, { hover: true });
  }
  const html = tipHTML(P.level, f.properties.key, f.properties);
  if (!P.popup) P.popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, className: 'rail-popup pol-popup', offset: 12, maxWidth: '300px' });
  P.popup.setLngLat(e.lngLat).setHTML(html).addTo(map);
}
function onLeave() {
  map.getCanvas().style.cursor = '';
  if (P.hoverId != null) map.setFeatureState({ source: IDS.area, id: P.hoverId }, { hover: false });
  P.hoverId = null; P.popup?.remove(); P.popup = null;
}
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const dot = (c) => `<i style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${c};margin-right:5px;box-shadow:0 0 0 1px rgba(0,0,0,.3)"></i>`;
function tipHTML(lvl, key, props) {
  const def = metricDef(lvl), r = recOf(lvl, key);
  const val = props.v !== '' && !def.cat ? `<div style="color:#a9bed6;margin-top:3px">${esc(def.label)}: <b style="color:#fff">${fmt(+props.v, 3)}${def.unit || ''}</b></div>` : '';
  if (lvl === 'pc' && r) return `<b>${esc(r.name)}</b> <small style="color:#8fa6c2">${esc(r.st)}${r.cat && r.cat !== 'GEN' ? ` · ${r.cat}` : ''}</small><div>${dot(partyColor(r.party))}${esc(r.winner)} · <b>${esc(r.party)}</b></div><div style="color:#a9bed6">${r.uncontested ? 'elected unopposed' : `margin ${fmt(r.margin, 0)} (${r.margin_pct}%)`}</div>${val}`;
  if (lvl === 'ac' && r) return `<b>${esc(r.name)}</b> <small style="color:#8fa6c2">${esc(r.st)} · ${r.year}</small><div>${dot(partyColor(r.mla_party))}${esc(r.mla)} · <b>${esc(r.mla_party)}</b>${r.bye ? ' <small>(bye-election)</small>' : ''}</div><div style="color:#a9bed6">margin ${fmt(r.margin, 0)} · turnout ${r.turnout ?? '–'}%</div>${val}`;
  if (lvl === 'state' && r) return `<b>${esc(r.st)}</b><div style="color:#a9bed6">Lok Sabha ${r.ls_seats} seats · Assembly ${r.vs_seats || '—'} seats</div><div>${r.lsAll.map(([a, n]) => `${dot(ALLIANCE[a])}${a} ${n}`).join(' &nbsp;')}</div>${val}`;
  if (lvl === 'district') return `<b>${esc(props.name)}</b><div style="color:#a9bed6">${esc(P.feats.district[props.fid]?.properties.st)} · Census 2011 district</div>`;
  const raw = P.feats.ac[props.fid]?.properties || {};
  return `<b>${esc(raw.name || props.name || 'Unknown')}</b><div style="color:#a9bed6">${raw.gap ? 'Assembly boundaries for this area are missing in the source map.' : raw.old ? 'Assam was re-delimited in 2023 — this is the old seat; current results cannot be mapped on it.' : 'No result in the source data for this seat.'}</div>`;
}

// ------------------------------------------------------------------ selection & search
function select(lvl, key, { fly = true } = {}) {
  if (lvl !== P.level) { P.level = lvl; repaint(); }
  if (P.sel) { const f0 = P.feats[P.sel.lvl]?.find((x) => x.properties.key === P.sel.key); if (f0 && map.getSource(IDS.area) && P.sel.lvl === P.level) map.setFeatureState({ source: IDS.area, id: f0.id }, { sel: false }); }
  P.sel = { lvl, key };
  const f = P.feats[lvl].find((x) => x.properties.key === key);
  if (f && map.getSource(IDS.area)) { map.setFeatureState({ source: IDS.area, id: f.id }, { sel: true }); if (fly) fitBBox(f.bbox, { padding: 60, maxZoom: lvl === 'ac' ? 10.5 : 9 }); }
  drawPanel();
  requestAnimationFrame(() => P.root?.querySelector('.pol-profile')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
}
function search(q) {
  q = q.trim().toLowerCase();
  if (q.length < 2) return [];
  const out = [];
  const push = (o) => { if (out.length < 14) out.push(o); };
  for (const s of P.states.keys()) if (s.toLowerCase().includes(q)) push({ lvl: 'state', key: s, t: s, sub: 'State / UT', c: '#0b3d84' });
  for (const r of P.ls.pcs) if (r.name.toLowerCase().includes(q) || r.winner.toLowerCase().includes(q)) push({ lvl: 'pc', key: r.k, t: r.name, sub: `Lok Sabha · ${r.st} · MP ${r.winner} (${r.party})`, c: partyColor(r.party) });
  for (const a of P.vs.acs) if (a.name.toLowerCase().includes(q) || a.mla.toLowerCase().includes(q)) push({ lvl: 'ac', key: a.id, t: a.name, sub: `Assembly · ${a.st} · MLA ${a.mla} (${a.mla_party})`, c: partyColor(a.mla_party) });
  return out;
}

// ------------------------------------------------------------------ panel
const kpi = (v, l) => h('div', null, h('b', null, v), h('small', null, l));
const chip = (party, extra = '') => h('span', { class: 'rail-type', style: { '--c': partyColor(party) }, title: partyName(party) }, `${party}${extra}`);
function candTable(cands, total) {
  const max = Math.max(...cands.map((c) => c[2] || 0), 1);
  return h('div', { class: 'rail-tt-wrap pol-cands' }, h('table', { class: 'rail-tt' },
    h('thead', null, h('tr', null, h('th', null, 'Candidate'), h('th', null, 'Party'), h('th', { class: 'num' }, 'Votes'), h('th', { class: 'num' }, '%'))),
    h('tbody', null, cands.map((c, i) => h('tr', { class: i === 0 ? 'now' : '' },
      h('td', null, c[0], h('span', { class: 'pol-bar', style: { width: `${((c[2] || 0) / max) * 100}%`, background: partyColor(c[1]) } })),
      h('td', null, h('i', { class: 'pol-dot', style: { background: partyColor(c[1]) } }), c[1]), h('td', { class: 'num' }, c[2] == null ? '—' : fmt(c[2], 0)), h('td', { class: 'num' }, c[3] == null ? '—' : c[3].toFixed(1))))),
    total ? h('tfoot', null, h('tr', null, h('td', { colspan: 2 }, 'Total valid votes'), h('td', { class: 'num' }, fmt(total, 0)), h('td'))) : null));
}
function pcCard(r) {
  const segs = P.acByPc.get(r.k) || [], lead = segmentLead(r.k);
  return h('div', { class: 'rail-card rail-train pol-profile', style: { '--c': partyColor(r.party) } },
    h('div', { class: 'rail-train-head' }, h('span', { class: 'rail-type' }, `Lok Sabha · ${r.st}`), h('button', { type: 'button', class: 'icon-btn small', 'aria-label': 'Close', onclick: () => { P.sel = null; repaint(); drawPanel(); } }, '✕')),
    h('h3', null, `${r.no}. ${r.name}`, r.cat && r.cat !== 'GEN' ? h('small', { class: 'pol-res' }, ` (${r.cat})`) : null),
    h('div', { class: 'pol-who' }, h('small', null, 'Member of Parliament (2024)'), h('b', null, r.winner), h('div', { class: 'row wrap' }, chip(r.party), h('span', { class: 'rail-type', style: { '--c': ALLIANCE[r.alliance] } }, r.alliance), h('small', { class: 'muted' }, partyName(r.party)))),
    h('div', { class: 'rail-kpis' }, kpi(r.votes == null ? '—' : fmt(r.votes, 0), 'votes'), kpi(r.share == null ? '—' : `${r.share.toFixed(1)}%`, 'vote share'), kpi(r.uncontested ? '—' : fmt(r.margin, 0), 'margin'), kpi(r.uncontested ? 'unopposed' : `${r.margin_pct}%`, 'margin %')),
    r.note ? h('p', { class: 'hint warn' }, r.note) : null,
    r.uncontested ? h('p', { class: 'hint' }, 'Elected unopposed — no poll was held.') : candTable(r.cands, r.total),
    !r.uncontested ? h('p', { class: 'tiny muted' }, `${r.n} candidates · NOTA ${fmt(r.nota, 0)} (${r.total ? ((r.nota / r.total) * 100).toFixed(2) : 0}%) · runner-up ${r.ru || '—'} (${r.ru_party || '—'})`) : null,
    segs.length ? h('h4', null, `Assembly segments (${segs.length}) — MLAs`) : null,
    segs.length && lead ? h('p', { class: 'tiny muted' }, `In the last assembly elections ${lead.party} led ${lead.n} of ${lead.of} segments${lead.party === r.party ? ' — the same party as the MP.' : '.'}`) : null,
    segs.length ? h('ul', { class: 'rail-list pol-segs' }, segs.map((a) => h('li', { onclick: () => select('ac', a.id) }, h('i', { class: 'pol-dot', style: { background: partyColor(a.mla_party) } }), `${a.name}`, h('small', { class: 'muted' }, ` · ${a.mla}`), h('span', null, a.mla_party)))) : null,
    h('div', { class: 'row wrap' }, btn('Zoom', () => zoomSel(), 'btn tiny'), segs.length ? btn('Show segments on map', () => { P.level = 'ac'; P.st = r.st; repaint(); zoomSel(); drawPanel(); }, 'btn tiny') : null,
      btn('Wikipedia', () => window.open(`https://en.wikipedia.org/wiki/${encodeURIComponent(`${titleCase(r.name)} Lok Sabha constituency`.replace(/ /g, '_'))}`, '_blank', 'noopener'), 'btn tiny')));
}
const titleCase = (s) => s.replace(/\w\S*/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase());
function acCard(a) {
  const pc = a.pc ? P.pc.get(a.pc) : null;
  return h('div', { class: 'rail-card rail-train pol-profile', style: { '--c': partyColor(a.mla_party) } },
    h('div', { class: 'rail-train-head' }, h('span', { class: 'rail-type' }, `Assembly · ${a.st}`), h('button', { type: 'button', class: 'icon-btn small', 'aria-label': 'Close', onclick: () => { P.sel = null; repaint(); drawPanel(); } }, '✕')),
    h('h3', null, `${a.no}. ${a.name}`),
    h('div', { class: 'pol-who' }, h('small', null, a.bye ? `MLA — won the ${a.bye.year} bye-election` : `MLA — elected ${a.year}`), h('b', null, a.mla),
      h('div', { class: 'row wrap' }, chip(a.mla_party), h('small', { class: 'muted' }, partyName(a.mla_party)), a.gender ? h('small', { class: 'muted' }, `${a.gender === 'F' ? 'woman' : 'man'}${a.age ? `, ${a.age}` : ''}`) : null)),
    a.bye ? h('p', { class: 'hint' }, `At the ${a.year} general election the seat was won by ${a.winner} (${a.party}).`) : null,
    h('div', { class: 'rail-kpis' }, kpi(a.turnout == null ? '—' : `${a.turnout}%`, 'turnout'), kpi(fmt(a.electors, 0), 'electors'), kpi(a.margin == null ? '—' : fmt(a.margin, 0), 'margin'), kpi(a.share == null ? '—' : `${a.share}%`, 'vote share')),
    h('p', { class: 'tiny muted' }, `${a.year} general election · ${a.n} candidates · NOTA ${fmt(a.nota, 0)}`),
    candTable(a.cands, a.total),
    pc ? h('h4', null, 'Parliamentary constituency') : null,
    pc ? h('ul', { class: 'rail-list' }, h('li', { onclick: () => select('pc', pc.k) }, h('i', { class: 'pol-dot', style: { background: partyColor(pc.party) } }), pc.name, h('small', { class: 'muted' }, ` · MP ${pc.winner}`), h('span', null, pc.party))) : null,
    h('div', { class: 'row wrap' }, btn('Zoom', () => zoomSel(), 'btn tiny'), a.wiki ? btn('Wikipedia', () => window.open(`https://en.wikipedia.org/wiki${a.wiki}`, '_blank', 'noopener'), 'btn tiny') : null));
}
function stateCard(s) {
  const bars = (list, colorFn, total) => h('div', { class: 'pol-stack' }, list.map(([k, n]) => h('span', { style: { flex: n, background: colorFn(k) }, title: `${k}: ${n}` })), total ? null : null);
  const legend = (list, colorFn) => h('div', { class: 'rail-chips' }, list.slice(0, 8).map(([k, n]) => h('span', { class: 'rail-chip on', style: { '--c': colorFn(k) } }, h('i'), `${k} `, h('small', null, n))));
  return h('div', { class: 'rail-card pol-profile' },
    h('div', { class: 'rail-train-head' }, h('span', { class: 'rail-type' }, UT_LIST.has(s.st) ? 'Union territory' : 'State'), h('button', { type: 'button', class: 'icon-btn small', 'aria-label': 'Close', onclick: () => { P.sel = null; repaint(); drawPanel(); } }, '✕')),
    h('h3', null, s.st),
    h('div', { class: 'rail-kpis' }, kpi(s.ls_seats, 'Lok Sabha'), kpi(s.vs_seats || '—', 'Assembly'), kpi(s.year || '—', 'last assembly'), kpi(s.turnout ? `${s.turnout.toFixed(1)}%` : '—', 'turnout')),
    h('h4', null, 'Lok Sabha 2024'), bars(s.lsParty, partyColor), legend(s.lsParty, partyColor), legend(s.lsAll, (a) => ALLIANCE[a]),
    s.acs.length ? h('h4', null, `Assembly (sitting MLAs, election ${s.year})`) : null,
    s.acs.length ? bars(s.mlaParty, partyColor) : null, s.acs.length ? legend(s.mlaParty, partyColor) : h('p', { class: 'hint' }, 'No legislative assembly (Union territory administered by the Centre).'),
    h('p', { class: 'tiny muted' }, `Reserved: Lok Sabha ${s.ls_sc} SC · ${s.ls_st} ST${s.acs.length ? ` · Assembly ${s.vs_sc} SC · ${s.vs_st} ST` : ''}${s.acs.length ? ` · women MLAs ${s.women}` : ''}`),
    h('div', { class: 'row wrap' }, btn('Filter map to this state', () => { P.st = s.st; if (P.level === 'state') P.level = 'pc'; repaint(); zoomState(s.st); drawPanel(); }, 'btn tiny primary'), btn('Dashboard', () => openPoliticsDashboard(s.st), 'btn tiny')));
}
const UT_LIST = new Set(['Andaman & Nicobar Islands', 'Chandigarh', 'Dadra & Nagar Haveli and Daman & Diu', 'Delhi', 'Jammu & Kashmir', 'Ladakh', 'Lakshadweep', 'Puducherry']);
function zoomSel() { if (!P.sel) return; const f = P.feats[P.sel.lvl].find((x) => x.properties.key === P.sel.key); if (f) fitBBox(f.bbox, { padding: 60, maxZoom: P.sel.lvl === 'ac' ? 10.5 : 9 }); }
function zoomState(st) { const f = P.feats.state.find((x) => x.properties.key === st); if (f) fitBBox(f.bbox, { padding: 30, maxZoom: 9 }); else fitBBox([68, 6.5, 97.5, 37], { padding: 10 }); }

function legendCard() {
  const def = metricDef();
  const fcol = areaFC();
  let items;
  if (def.cat) {
    const c = count(fcol.features.filter((f) => f.properties.v !== ''), (f) => f.properties.v);
    items = h('div', { class: 'rail-chips pol-legend' }, c.slice(0, 24).map(([v, n]) => h('button', { type: 'button', class: `rail-chip ${P.focus == null || String(P.focus) === String(v) ? 'on' : ''}`, style: { '--c': colorOf(def, v) }, title: P.parties[v] ? partyName(v) : v,
      onclick: () => { P.focus = String(P.focus) === String(v) ? null : v; repaint(); drawPanel(); } }, h('i'), `${v} `, h('small', null, n))),
    c.length > 24 ? h('small', { class: 'muted' }, `+${c.length - 24} more`) : null);
  } else {
    const d = def.domain, cols = RAMPS[def.ramp];
    items = h('div', { class: 'pol-ramp' }, cols.map((c, i) => h('div', null, h('i', { style: { background: c } }), h('small', null, i < d.length - 1 ? `${d[i]}–${d[i + 1]}${def.unit || ''}` : `≥ ${d[i]}${def.unit || ''}`))), h('div', null, h('i', { style: { background: NODATA } }), h('small', null, 'no data')));
  }
  return h('div', { class: 'rail-card' }, h('h4', null, def.label), items, P.focus != null ? btn('Show all', () => { P.focus = null; repaint(); drawPanel(); }, 'btn tiny') : null,
    def.cat ? h('p', { class: 'hint' }, 'Click a legend item to highlight it on the map.') : null);
}
function statsLine() {
  const s = P.st ? P.states.get(P.st) : null;
  const pcs = s ? s.pcs : P.ls.pcs, acs = s ? s.acs : P.vs.acs;
  const al = count(pcs, (p) => p.alliance);
  return h('div', { class: 'rail-stats-row' },
    h('div', null, h('b', null, pcs.length), h('small', null, 'Lok Sabha seats')),
    h('div', null, h('b', null, fmt(acs.length, 0)), h('small', null, 'assembly seats*')),
    h('div', { class: 'pol-al' }, h('b', null, al.map(([a, n]) => h('span', { style: { color: ALLIANCE[a] } }, `${n} `))), h('small', null, al.map(([a]) => a).join(' · '))));
}
export function drawPanel() {
  const root = P.root;
  if (!root) return;
  if (!P.ready) {
    setKids(root, h('div', { class: 'rail-hero' }, h('h3', null, 'Political map of India'), h('p', null, 'Lok Sabha & assembly constituencies, MPs and MLAs, election results, compare maps and dashboards.')),
      h('div', { class: 'pad' }, h('p', { class: 'small muted' }, P.error || 'Loading boundaries and results (≈ 1.5 MB compressed)…'), P.error ? btn('Try again', () => startPolitics(), 'btn small primary') : h('div', { class: 'rail-loading' })));
    return;
  }
  const def = metricDef();
  const res = search(P.q);
  const q = h('input', { type: 'search', class: 'rail-search', placeholder: 'Constituency, MP, MLA or state…', value: P.q, 'aria-label': 'Search constituencies, MPs and MLAs',
    oninput: (e) => { P.q = e.target.value; clearTimeout(P.qt); P.qt = setTimeout(() => { drawPanel(); const el = P.root.querySelector('.rail-search'); el?.focus(); el?.setSelectionRange(el.value.length, el.value.length); }, 180); } });
  const stSel = h('select', { 'aria-label': 'State filter', onchange: (e) => { P.st = e.target.value; P.focus = null; repaint(); if (P.st) zoomState(P.st); else fitBBox([68, 6.5, 97.5, 37], { padding: 10 }); drawPanel(); } },
    h('option', { value: '' }, 'All India'), [...P.states.keys()].sort().map((s) => h('option', { value: s, selected: s === P.st }, s)));
  const metSel = h('select', { 'aria-label': 'Map theme', onchange: (e) => { P.metric[P.level] = e.target.value; P.focus = null; repaint(); drawPanel(); } }, M[P.level].map((m) => h('option', { value: m.id, selected: m.id === def.id }, m.label)));
  const parties = [...new Set([...P.ls.pcs.flatMap((r) => r.cands.map((c) => c[1])), ...P.vs.acs.map((a) => a.party)])].filter((p) => p !== 'IND').sort();
  const partySel = def.party ? h('select', { 'aria-label': 'Party', onchange: (e) => { P.party = e.target.value; repaint(); drawPanel(); } }, parties.map((p) => h('option', { value: p, selected: p === P.party }, `${p} — ${partyName(p)}`))) : null;
  const sel = P.sel ? recOf(P.sel.lvl, P.sel.key) : null;
  setKids(root,
    h('div', { class: 'rail-hero pol-hero' },
      h('div', { class: 'rail-hero-top' }, h('h3', null, 'Political map of India'), h('button', { type: 'button', class: 'icon-btn small hdr', title: 'Hide political layers', 'aria-label': 'Hide political layers', onclick: stopPolitics }, '✕')),
      h('p', null, P.st ? P.st : 'Lok Sabha 2024 · latest assembly elections'),
      statsLine(),
      h('div', { class: 'pol-levels', role: 'tablist' }, LEVELS.map(([id, l]) => h('button', { type: 'button', role: 'tab', 'aria-selected': P.level === id, class: P.level === id ? 'on' : '', onclick: () => { P.level = id; P.focus = null; repaint(); drawPanel(); } }, l)))),
    h('div', { class: 'rail-body' },
      q,
      res.length ? h('ul', { class: 'rail-results' }, res.map((o) => h('li', { onclick: () => { P.q = ''; if (P.st && o.lvl !== 'state' && !String(o.key).startsWith(P.st) && recOf(o.lvl, o.key)?.st !== P.st) P.st = ''; select(o.lvl, o.key); } }, h('i', { style: { background: o.c } }), h('b', null, o.t), h('span', null, ''), h('small', null, o.sub)))) : null,
      sel ? (P.sel.lvl === 'pc' ? pcCard(sel) : P.sel.lvl === 'ac' ? acCard(sel) : stateCard(sel)) : null,
      h('div', { class: 'rail-card' },
        h('h4', null, 'Map'),
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Theme'), metSel),
        partySel ? h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Party'), partySel) : null,
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Area'), stSel),
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, `Fill opacity ${Math.round(P.opacity * 100)}%`), h('input', { type: 'range', min: 0.2, max: 1, step: 0.05, value: P.opacity, oninput: (e) => { P.opacity = +e.target.value; applyVisibility(); } })),
        ...[['showIndia', 'Official India boundary (Survey of India)'], ['showPcLines', 'Lok Sabha boundaries over assembly seats'], ['showDist', 'District boundaries (Census 2011)'], ['showLabels', 'Names']].map(([k, l]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: P[k], onchange: (e) => { P[k] = e.target.checked; applyVisibility(); } }), l))),
      legendCard(),
      h('div', { class: 'rail-card' },
        h('h4', null, 'Analyse'),
        h('div', { class: 'row wrap' },
          btn('Dashboard & charts', () => openPoliticsDashboard(P.st), 'btn tiny primary'),
          btn('Compare maps', () => compareDialog(), 'btn tiny'),
          btn('Delimitation table', () => delimitationTable(), 'btn tiny'),
          btn('Local bodies (panchayat / ward)…', () => localBodiesDialog(), 'btn tiny')),
        h('h4', null, 'Use in GeoVision'),
        h('div', { class: 'row wrap' },
          btn('This map → layer', () => exportLayer(), 'btn tiny'),
          btn('Download CSV', () => exportCSV(), 'btn tiny'),
          btn('Light basemap', () => import('./map.js').then((m) => m.setBasemap('carto-light')), 'btn tiny')),
        h('p', { class: 'hint' }, 'Exported layers keep all result fields and work with styling, labels, attribute table, analysis, layouts and story maps.')),
      notesCard()));
}
function notesCard() {
  return h('details', { class: 'rail-card rail-stats pol-notes' }, h('summary', null, 'Data, sources & limitations'),
    h('ul', { class: 'small' },
      h('li', null, 'Lok Sabha 2024: all candidates and votes as declared by the Election Commission of India (CSV compiled by ', h('a', { href: 'https://github.com/arjunswaj/elections', target: '_blank', rel: 'noopener' }, 'arjunswaj/elections'), '). Alliances = NDA / INDIA partners as contested in 2024.'),
      h('li', null, 'Assembly: latest general election in every state plus later bye-elections (sitting MLA), from the ', h('a', { href: 'https://garudadevdataservices.github.io/indian_mlas/', target: '_blank', rel: 'noopener' }, 'Indian Assembly Election Map'), ' dataset (ECI results). *Seats count = seats with results.'),
      h('li', null, 'Boundaries: assembly seats from the same project; Lok Sabha seats dissolved from them, with UTs and gap-filled seats from ', h('a', { href: 'https://github.com/datameet/maps', target: '_blank', rel: 'noopener' }, 'DataMeet'), ' (CC0 / CC BY); India outline: Survey of India (DataMeet, CC BY 4.0); districts: Census 2011.'),
      h('li', null, 'Assam was re-delimited in 2023: its Lok Sabha seats are drawn on the predecessor shapes, and its 2026 assembly results cannot be placed on the old assembly map (grey; results are in profiles, search, tables and the dashboard). About 40 urban areas lack assembly polygons in the source (shown as “not available”).'),
      h('li', null, 'Panchayat and municipal ward boundaries differ by state and are not bundled — load your own with “Local bodies…”. External boundaries follow the Survey of India; basemap tiles from other providers may differ.')));
}

// ------------------------------------------------------------------ export
function viewRows(lvl = P.level) {
  const rows = [];
  for (const f of P.feats[lvl]) {
    const r = lvl === 'district' ? f.properties : recOf(lvl, f.properties.key);
    if (!r) continue;
    if (P.st && (lvl === 'state' ? r.st : r.st) !== P.st && lvl !== 'state') continue;
    let p;
    if (lvl === 'pc') { const s = segmentLead(r.k); p = { state: r.st, pc_no: r.no, constituency: r.name, reserved: r.cat || '', mp: r.winner, party: r.party, party_name: partyName(r.party), alliance: r.alliance, votes: r.votes, vote_share: r.share, runner_up: r.ru, runner_up_party: r.ru_party, margin: r.margin, margin_pct: r.margin_pct, valid_votes: r.total, nota: r.nota, candidates: r.n, segment_lead_party: s?.party || '', note: r.note || '' }; }
    else if (lvl === 'ac') p = { state: r.st, ac_no: r.no, constituency: r.name, reserved: r.cat, mla: r.mla, mla_party: r.mla_party, bye_election: r.bye ? r.bye.year : '', election_year: r.year, winner_ge: r.winner, party_ge: r.party, gender: r.gender, age: r.age, votes: r.votes, vote_share: r.share, runner_up: r.ru, runner_up_party: r.ru_party, margin: r.margin, margin_pct: r.margin_pct, turnout: r.turnout, electors: r.electors, valid_votes: r.total, nota: r.nota, candidates: r.n, pc: r.pc ? P.pc.get(r.pc)?.name : '' };
    else if (lvl === 'state') p = { state: r.st, ls_seats: r.ls_seats, ls_sc: r.ls_sc, ls_st: r.ls_st, vs_seats: r.vs_seats, vs_sc: r.vs_sc, vs_st: r.vs_st, ls_top_party: r.lsParty[0]?.[0], ls_nda: r.lsAll.find((x) => x[0] === 'NDA')?.[1] || 0, ls_india: r.lsAll.find((x) => x[0] === 'INDIA')?.[1] || 0, ls_other: r.lsAll.find((x) => x[0] === 'Other')?.[1] || 0, assembly_year: r.year || '', assembly_largest_party: r.mlaParty[0]?.[0] || '', assembly_largest_seats: r.mlaParty[0]?.[1] || '', turnout: r.turnout ? +r.turnout.toFixed(2) : '', women_mlas: r.women };
    else p = { district: r.name, state: r.st, census_code: r.code };
    rows.push({ f, p });
  }
  return rows;
}
function exportLayer() {
  const lvl = P.level, def = metricDef(), rows = viewRows(lvl);
  const feats = rows.map(({ f, p }) => { const r = lvl === 'district' ? f.properties : recOf(lvl, f.properties.key); const v = def.get(r); return { type: 'Feature', properties: { ...p, theme: v == null ? null : typeof v === 'number' ? +v.toFixed(2) : v }, geometry: f.geometry }; });
  const name = `${{ pc: 'Lok Sabha 2024', ac: 'Assembly seats', state: 'States', district: 'Districts' }[lvl]} — ${def.label}${P.st ? ` (${P.st})` : ''}`;
  const lyr = addVectorLayer({ type: 'FeatureCollection', features: feats }, name, { source: 'Political map' });
  styleLayer(lyr, def);
  addHistory('Political map → layer', name, { level: lvl, theme: def.id, state: P.st || 'All India' }, `${feats.length} features`, lyr.id);
  toast(`Added “${name}” to Layers.`, 'success');
  return lyr;
}
function styleLayer(lyr, def) {
  const vals = lyr.geojson.features.map((f) => f.properties.theme).filter((v) => v != null && v !== '');
  if (def.cat) {
    const uniq = count(vals, (v) => v).map(([v]) => v).slice(0, 40);
    Object.assign(lyr.style, { mode: 'categorized', field: 'theme', classes: uniq.map((v) => ({ value: v, label: P.parties[v] ? `${v} — ${partyName(v)}` : String(v), color: colorOf(def, v) })), otherColor: NODATA });
  } else {
    const d = def.domain, cols = RAMPS[def.ramp];
    Object.assign(lyr.style, { mode: 'graduated', field: 'theme', classes: d.map((b, i) => ({ min: i === 0 ? -1e9 : b, max: d[i + 1] ?? 1e9, label: i < d.length - 1 ? `${b} – ${d[i + 1]}` : `≥ ${b}`, color: cols[i] })), otherColor: NODATA });
  }
  Object.assign(lyr.style, { fillOpacity: 0.8, stroke: '#ffffff', width: 0.4 });
  try { applyStyle(lyr); } catch { /* style applied on next render */ }
  bus.emit('layers');
}
function exportCSV() {
  const rows = viewRows();
  if (!rows.length) return toast('Nothing to export.', 'warn');
  const cols = Object.keys(rows[0].p);
  download(`geovision_${P.level}${P.st ? `_${P.st.replace(/\W+/g, '_')}` : ''}.csv`, toCSV([cols, ...rows.map(({ p }) => cols.map((c) => p[c] ?? ''))]), 'text/csv');
}

// ------------------------------------------------------------------ compare maps
const VIEWS = [
  ['ls_party', 'Lok Sabha 2024 — winning party', 'pc', 'party'],
  ['ls_alliance', 'Lok Sabha 2024 — alliance', 'pc', 'alliance'],
  ['ls_margin', 'Lok Sabha 2024 — victory margin', 'pc', 'margin_pct'],
  ['ls_seglead', 'Assembly — party leading most segments of each Lok Sabha seat', 'pc', 'seglead'],
  ['vs_party', 'Assembly — sitting MLA’s party', 'ac', 'mla'],
  ['vs_alliance', 'Assembly — alliance (2024 alignment)', 'ac', 'alliance'],
  ['vs_turnout', 'Assembly — turnout', 'ac', 'turnout'],
  ['vs_margin', 'Assembly — victory margin', 'ac', 'margin_pct'],
  ['st_ls', 'States — alliance with most Lok Sabha seats', 'state', 'ls_alliance'],
  ['st_vs', 'States — largest party in the assembly', 'state', 'vs_party'],
];
function compareDialog() {
  const sel = (val, on) => h('select', { onchange: (e) => on(e.target.value) }, VIEWS.map(([id, l]) => h('option', { value: id, selected: id === val }, l)));
  const body = h('div', { class: 'pol-cmp' },
    h('p', { class: 'small' }, 'Show two political maps with a swipe bar (or side by side). Typical questions: did the Lok Sabha vote follow the assembly result? Where did alliances win? The two maps are added as normal layers.'),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Left'), sel(P.cmpLeft, (v) => { P.cmpLeft = v; })),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Right'), sel(P.cmpRight, (v) => { P.cmpRight = v; })),
    h('p', { class: 'hint' }, P.st ? `Limited to ${P.st} (change “Area” in the panel for all India).` : 'All India — choose a state in the panel to compare one state.'));
  openModal('Compare political maps', body, { actions: [{ label: 'Cancel', run: (c) => c() }, { label: 'Start compare', primary: true, run: (c) => { c(); startCompare(); } }] });
}
async function startCompare() {
  const mk = (id) => { const [, , lvl, met] = VIEWS.find((v) => v[0] === id); const keepL = P.level, keepM = P.metric[lvl]; P.level = lvl; P.metric[lvl] = met; const lyr = exportLayer(); P.level = keepL; P.metric[lvl] = keepM; return lyr; };
  const a = mk(P.cmpLeft), b = mk(P.cmpRight);
  // hide the live political overlay while comparing, restore afterwards
  setOverlayVisible(false);
  const cmp = await import('./compare.js');
  cmp.compareLayers([a.id], [b.id], 'swipe');
  clearInterval(P.cmpWatch);
  P.cmpWatch = setInterval(() => { if (!cmp.compareActive()) { clearInterval(P.cmpWatch); setOverlayVisible(true); } }, 800);
}
function setOverlayVisible(on) {
  const style = map.getStyle?.(); if (!style) return;
  for (const l of style.layers) if (l.id.startsWith('ov-pol-')) map.setLayoutProperty(l.id, 'visibility', on ? 'visible' : 'none');
  if (on) applyVisibility();
}

// ------------------------------------------------------------------ delimitation
function delimitationTable() {
  const rows = [...P.states.values()].sort((a, b) => b.ls_seats - a.ls_seats);
  const tot = rows.reduce((s, r) => ({ ls: s.ls + r.ls_seats, lsc: s.lsc + r.ls_sc, lst: s.lst + r.ls_st, vs: s.vs + (r.vs_seats || 0), vsc: s.vsc + r.vs_sc, vst: s.vst + r.vs_st }), { ls: 0, lsc: 0, lst: 0, vs: 0, vsc: 0, vst: 0 });
  const body = h('div', { class: 'pol-delim' },
    h('p', { class: 'small' }, 'Seats per state as used in the 2024 Lok Sabha and the latest assembly elections. Constituency boundaries come from the 2008 delimitation (2001 census) — Jammu & Kashmir (2022) and Assam (2023) were re-delimited since. The number of seats per state is frozen until the first census after 2026 (Articles 82 and 170, as amended in 2001).'),
    h('div', { class: 'rail-tt-wrap', style: { maxHeight: '60vh' } }, h('table', { class: 'rail-tt' },
      h('thead', null, h('tr', null, ['State / UT', 'Lok Sabha', 'SC', 'ST', 'Assembly', 'SC', 'ST', 'Last assembly', 'Largest party'].map((t, i) => h('th', { class: i ? 'num' : '' }, t)))),
      h('tbody', null, rows.map((r) => h('tr', { onclick: () => { select('state', r.st); } }, h('td', null, r.st), h('td', { class: 'num' }, r.ls_seats), h('td', { class: 'num' }, r.ls_sc || ''), h('td', { class: 'num' }, r.ls_st || ''),
        h('td', { class: 'num' }, r.vs_seats || '—'), h('td', { class: 'num' }, r.vs_sc || ''), h('td', { class: 'num' }, r.vs_st || ''), h('td', { class: 'num' }, r.year || '—'), h('td', { class: 'num' }, r.mlaParty[0] ? `${r.mlaParty[0][0]} (${r.mlaParty[0][1]})` : '—')))),
      h('tfoot', null, h('tr', null, h('td', null, 'India'), h('td', { class: 'num' }, tot.ls), h('td', { class: 'num' }, tot.lsc), h('td', { class: 'num' }, tot.lst), h('td', { class: 'num' }, tot.vs), h('td', { class: 'num' }, tot.vsc), h('td', { class: 'num' }, tot.vst), h('td'), h('td'))))),
    h('p', { class: 'hint' }, 'Reserved-seat counts for Lok Sabha come from the 2019 seat list (not available for re-delimited Assam); assembly counts come from the “(SC)” / “(ST)” suffix of seat names. Assembly totals count seats with results or boundaries.'));
  openModal('Delimitation — seats by state', body, { wide: true, actions: [{ label: 'Download CSV', run: () => download('geovision_delimitation.csv', toCSV([['state', 'lok_sabha', 'ls_sc', 'ls_st', 'assembly', 'vs_sc', 'vs_st', 'last_assembly'], ...rows.map((r) => [r.st, r.ls_seats, r.ls_sc, r.ls_st, r.vs_seats, r.vs_sc, r.vs_st, r.year || ''])]), 'text/csv') }, { label: 'Close', primary: true, run: (c) => c() }] });
}

// ------------------------------------------------------------------ local bodies (panchayat / municipal wards)
async function localBodiesDialog() {
  const { state } = await import('./map.js');
  const { parseCSV, pickFile, readFileAs } = await import('./util.js');
  const polys = state.layers.filter((l) => l.kind === 'vector' && l.meta?.geometryTypes?.some((t) => t.includes('Polygon')));
  const L = { layer: polys[0]?.id || '', key: '', csv: null, cols: [], unit: '', cand: '', party: '', votes: '', electors: '' };
  const body = h('div', { class: 'pol-local' });
  const fieldsOf = (id) => { const l = state.layers.find((x) => x.id === id); return l ? Object.keys(l.geojson.features[0]?.properties || {}) : []; };
  const guess = (cols, re) => cols.find((c) => re.test(c)) || '';
  const draw = () => setKids(body,
    h('p', { class: 'small' }, 'Map Gram Panchayat, Panchayat Samiti, Zila Parishad or municipal ward elections: add the boundaries as a layer first (+ Add data: GeoJSON, Shapefile, KML — e.g. from your State Election Commission, LGD / Bharat Maps or eGramSwaraj), then load a results CSV with one row per candidate.'),
    !polys.length ? h('p', { class: 'hint warn' }, 'No polygon layer loaded yet — add the ward / panchayat boundaries first.') : null,
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Boundary layer'), h('select', { onchange: (e) => { L.layer = e.target.value; L.key = ''; draw(); } }, polys.map((l) => h('option', { value: l.id, selected: l.id === L.layer }, l.name)))),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Unit name / code field'), h('select', { onchange: (e) => { L.key = e.target.value; } }, h('option', { value: '' }, '—'), fieldsOf(L.layer).map((f) => h('option', { value: f, selected: f === L.key }, f)))),
    h('div', { class: 'row' }, btn(L.csv ? `Results: ${L.csv.length - 1} rows ✓` : 'Load results CSV…', async () => {
      const [file] = await pickFile('.csv,text/csv'); if (!file) return;
      L.csv = parseCSV(await readFileAs(file, 'text')); L.cols = L.csv[0].map(String);
      L.unit = guess(L.cols, /ward|panchayat|unit|gp|village|constituency|name|code/i); L.cand = guess(L.cols, /cand/i); L.party = guess(L.cols, /party|affil/i); L.votes = guess(L.cols, /votes|total/i); L.electors = guess(L.cols, /elector|voters/i);
      draw();
    }, 'btn small')),
    L.csv ? h('div', { class: 'pol-map-cols' }, ...[['unit', 'Unit (matches the boundary field)'], ['cand', 'Candidate'], ['party', 'Party / panel (blank = Independent)'], ['votes', 'Votes'], ['electors', 'Electors (optional, for turnout)']].map(([k, l]) =>
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, l), h('select', { onchange: (e) => { L[k] = e.target.value; } }, h('option', { value: '' }, '—'), L.cols.map((c) => h('option', { value: c, selected: c === L[k] }, c)))))) : null,
    h('p', { class: 'hint' }, 'GeoVision computes the winner, party, votes, vote share, runner-up, margin and turnout of every unit, joins them to the boundaries (case- and space-insensitive) and styles the new layer by winning party.'));
  draw();
  openModal('Local bodies — panchayat / ward results', body, { wide: true, actions: [{ label: 'Cancel', run: (c) => c() }, { label: 'Build map', primary: true, run: (c) => { if (buildLocal(L, state)) c(); } }] });
}
function buildLocal(L, state) {
  const lyr = state.layers.find((x) => x.id === L.layer);
  if (!lyr || !L.key || !L.csv || !L.unit || !L.votes) { toast('Choose the layer, its unit field, a results CSV and the unit / votes columns.', 'warn'); return false; }
  const ix = (c) => L.cols.indexOf(c), norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const by = new Map();
  for (const r of L.csv.slice(1)) {
    const u = norm(r[ix(L.unit)]); if (!u) continue;
    if (!by.has(u)) by.set(u, { c: [], electors: 0 });
    const e = by.get(u);
    e.c.push({ cand: L.cand ? r[ix(L.cand)] : '', party: (L.party ? r[ix(L.party)] : '') || 'IND', votes: +String(r[ix(L.votes)]).replace(/,/g, '') || 0 });
    if (L.electors) e.electors = Math.max(e.electors, +String(r[ix(L.electors)]).replace(/,/g, '') || 0);
  }
  let hit = 0;
  const feats = lyr.geojson.features.map((f) => {
    const e = by.get(norm(f.properties[L.key]));
    if (!e) return { ...f, properties: { ...f.properties, winner_party: null } };
    hit++;
    const c = e.c.sort((a, b) => b.votes - a.votes), tot = c.reduce((s, x) => s + x.votes, 0);
    return { ...f, properties: { ...f.properties, winner: c[0].cand, winner_party: c[0].party, votes: c[0].votes, vote_share: tot ? +((c[0].votes / tot) * 100).toFixed(2) : null, runner_up: c[1]?.cand || '', runner_up_party: c[1]?.party || '', margin: c[1] ? c[0].votes - c[1].votes : null, margin_pct: c[1] && tot ? +(((c[0].votes - c[1].votes) / tot) * 100).toFixed(2) : null, valid_votes: tot, candidates: c.length, turnout: e.electors ? +((tot / e.electors) * 100).toFixed(2) : null } };
  });
  const out = addVectorLayer({ type: 'FeatureCollection', features: feats }, `${lyr.name} — results`, { source: 'Political map · local bodies' });
  const def = { cat: true, get: (r) => r.winner_party };
  out.geojson.features.forEach((f) => { f.properties.theme = f.properties.winner_party; });
  styleLayer(out, def);
  toast(`${hit} of ${feats.length} units matched to results.`, hit ? 'success' : 'warn');
  return true;
}

// ------------------------------------------------------------------ dashboard
export async function openPoliticsDashboard(scope = '') {
  await loadPolitics();
  const { makeChart } = await import('./charts.js');
  const D = { scope, tab: 'ls' };
  const shell = h('div', { class: 'pol-dash', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Political dashboard' });
  const close = () => { shell.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  document.body.append(shell);
  const card = (title, el, cls = '') => h('section', { class: `pol-dcard ${cls}` }, h('h4', null, title), el);
  const box = (hgt = 260) => h('div', { class: 'pol-chart', style: { height: `${hgt}px` } });
  const tiles = (list) => h('div', { class: 'pol-tiles' }, list.map(([v, l, c]) => h('div', { style: c ? { '--c': c } : null }, h('b', null, v), h('small', null, l))));
  const top = (list, n = 14) => { const t = list.slice(0, n); const rest = list.slice(n).reduce((s, x) => s + x[1], 0); if (rest) t.push(['Others', rest]); return t; };
  const barOpt = (list, colorFn, unit = '') => ({ grid: { left: 90, right: 30, top: 10, bottom: 24 }, tooltip: { trigger: 'item', formatter: (p) => `${p.name}: ${p.value}${unit}` }, xAxis: { type: 'value' }, yAxis: { type: 'category', inverse: true, data: list.map((x) => x[0]), axisLabel: { fontSize: 11 } },
    series: [{ type: 'bar', data: list.map((x) => ({ value: +(+x[1]).toFixed(2), itemStyle: { color: colorFn(x[0]), borderRadius: [0, 4, 4, 0] } })), label: { show: true, position: 'right', fontSize: 11, formatter: (p) => `${p.value}${unit}` } }] });
  function hemicycle(el, seats) { // seats: [[party, n]] in display order
    const total = seats.reduce((s, x) => s + x[1], 0); const pts = [];
    const rows = Math.max(4, Math.round(Math.sqrt(total / 2.2)));
    const radii = Array.from({ length: rows }, (_, i) => 1 + i * (1.2 / rows));
    const per = radii.map((r) => r); const sum = per.reduce((s, x) => s + x, 0);
    const counts = per.map((r) => Math.round((r / sum) * total)); counts[counts.length - 1] += total - counts.reduce((s, x) => s + x, 0);
    for (let i = 0; i < rows; i++) for (let j = 0; j < counts[i]; j++) { const a = Math.PI - (counts[i] === 1 ? Math.PI / 2 : (j / (counts[i] - 1)) * Math.PI); pts.push({ a, x: radii[i] * Math.cos(a), y: radii[i] * Math.sin(a) }); }
    pts.sort((p, q) => q.a - p.a || q.x - p.x);
    const flat = seats.flatMap(([p, n]) => Array(n).fill(p));
    const data = pts.map((p, i) => ({ value: [p.x, p.y], name: flat[i], itemStyle: { color: partyColor(flat[i]) } }));
    const size = Math.max(3, Math.min(14, 330 / Math.sqrt(total) / 1.6));
    makeChart(el, { grid: { left: 4, right: 4, top: 4, bottom: 4 }, xAxis: { show: false, min: -2.3, max: 2.3 }, yAxis: { show: false, min: -0.05, max: 2.3 }, tooltip: { trigger: 'item', formatter: (p) => `${p.name} — ${partyName(p.name)}` },
      series: [{ type: 'scatter', symbolSize: size, data }], graphic: [{ type: 'text', left: 'center', bottom: 8, style: { text: `${total} seats · majority ${Math.floor(total / 2) + 1}`, fontSize: 13, fontWeight: 600, fill: getComputedStyle(document.body).getPropertyValue('--ink') || '#222' } }] });
  }
  const draw = () => {
    const s = D.scope ? P.states.get(D.scope) : null;
    const pcs = s ? s.pcs : P.ls.pcs, acs = s ? s.acs : P.vs.acs;
    const head = h('header', { class: 'pol-dhead' },
      h('div', null, h('b', null, 'Political dashboard'), h('small', null, D.scope || 'All India')),
      h('div', { class: 'pol-dtabs' }, [['ls', 'Lok Sabha 2024'], ['vs', 'Assemblies'], ['cmp', 'Lok Sabha vs assembly']].map(([id, l]) => h('button', { type: 'button', class: D.tab === id ? 'on' : '', onclick: () => { D.tab = id; draw(); } }, l))),
      h('select', { 'aria-label': 'Scope', onchange: (e) => { D.scope = e.target.value; draw(); } }, h('option', { value: '' }, 'All India'), [...P.states.keys()].sort().map((x) => h('option', { value: x, selected: x === D.scope }, x))),
      btn('Show on map', () => { close(); P.st = D.scope; openPolitics(null, !D.scope); if (D.scope) setTimeout(() => zoomState(D.scope), 600); }, 'btn small primary'),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close dashboard', onclick: close }, '✕'));
    const grid = h('div', { class: 'pol-dgrid' });
    setKids(shell, head, grid);
    const charts = [];
    const add = (title, el, cls, fn) => { grid.append(card(title, el, cls)); charts.push(() => fn(el)); };
    if (D.tab === 'ls') {
      const party = count(pcs, (p) => p.party), al = count(pcs, (p) => p.alliance);
      const votes = new Map(); let tv = 0;
      for (const p of pcs) { tv += p.total; for (const c of p.cands) votes.set(c[1], (votes.get(c[1]) || 0) + (c[2] || 0)); }
      const vshare = [...votes.entries()].map(([k, v]) => [k, (v / tv) * 100]).sort((a, b) => b[1] - a[1]);
      grid.append(tiles([[pcs.length, 'seats'], ...al.map(([a, n]) => [n, a, ALLIANCE[a]]), [party[0] ? `${party[0][0]} ${party[0][1]}` : '—', 'largest party', partyColor(party[0]?.[0])], [fmt(tv, 0), 'valid votes'], [`${((pcs.reduce((s, p) => s + p.nota, 0) / tv) * 100).toFixed(2)}%`, 'NOTA']]));
      const order = [...al.map(([a]) => a)].flatMap((a) => party.filter(([p]) => (P.parties[p]?.alliance || 'Other') === a));
      add('Seats in the House', box(300), 'wide', (el) => hemicycle(el, order));
      add('Seats by alliance', box(300), '', (el) => makeChart(el, { tooltip: { trigger: 'item' }, xAxis: { show: false }, yAxis: { show: false }, series: [{ type: 'pie', radius: ['45%', '75%'], label: { formatter: '{b}\n{c}' }, data: al.map(([a, n]) => ({ name: a, value: n, itemStyle: { color: ALLIANCE[a] } })) }] }));
      add('Seats by party', box(Math.max(220, Math.min(party.length, 15) * 22 + 30)), '', (el) => makeChart(el, barOpt(top(party), partyColor)));
      add('Vote share by party (% of valid votes)', box(Math.max(220, 15 * 22 + 30)), '', (el) => makeChart(el, barOpt(top(vshare, 14).map(([k, v]) => [k, +v.toFixed(2)]), partyColor, '%')));
      const bins = [0, 1, 2, 5, 10, 15, 20, 30, 40, 100], hist = bins.slice(0, -1).map((b, i) => pcs.filter((p) => p.margin_pct != null && p.margin_pct >= b && p.margin_pct < bins[i + 1]).length);
      add('Victory margins (number of seats)', box(240), '', (el) => makeChart(el, { tooltip: { trigger: 'axis' }, xAxis: { type: 'category', data: bins.slice(0, -1).map((b, i) => `${b}–${bins[i + 1]}%`), axisLabel: { fontSize: 10 } }, yAxis: { type: 'value' }, series: [{ type: 'bar', data: hist.map((v, i) => ({ value: v, itemStyle: { color: RAMPS.close[Math.min(4, Math.floor(i / 2))] } })) }] }));
      if (!s) {
        const sts = [...P.states.values()].filter((x) => x.ls_seats > 2).sort((a, b) => b.ls_seats - a.ls_seats);
        add('Seats by state and alliance', box(Math.max(300, sts.length * 20)), 'wide', (el) => makeChart(el, { grid: { left: 130, right: 20, top: 30, bottom: 20 }, legend: { top: 0 }, tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } }, xAxis: { type: 'value' }, yAxis: { type: 'category', inverse: true, data: sts.map((x) => x.st), axisLabel: { fontSize: 11 } },
          series: ['NDA', 'INDIA', 'Other'].map((a) => ({ name: a, type: 'bar', stack: 's', itemStyle: { color: ALLIANCE[a] }, data: sts.map((x) => x.lsAll.find((y) => y[0] === a)?.[1] || 0) })) }));
      }
      const close5 = pcs.filter((p) => p.margin != null).sort((a, b) => a.margin - b.margin).slice(0, 10), big = pcs.filter((p) => p.margin != null).sort((a, b) => b.margin - a.margin).slice(0, 10);
      const list = (arr) => h('table', { class: 'rail-tt' }, h('tbody', null, arr.map((p) => h('tr', { onclick: () => { close(); openPolitics(null, false); startPolitics().then(() => select('pc', p.k)); } }, h('td', null, h('b', null, p.name), h('small', null, p.st)), h('td', null, h('i', { class: 'pol-dot', style: { background: partyColor(p.party) } }), p.party, h('small', null, `vs ${p.ru_party}`)), h('td', { class: 'num' }, fmt(p.margin, 0), h('small', null, `${p.margin_pct}%`))))));
      grid.append(card('Closest contests', list(close5)), card('Biggest victories', list(big)));
    } else if (D.tab === 'vs') {
      const party = count(acs, (a) => a.mla_party);
      const women = acs.filter((a) => a.gender === 'F').length, te = acs.reduce((x, a) => x + (a.electors || 0), 0), tv = acs.reduce((x, a) => x + (a.total || 0), 0);
      const ages = acs.map((a) => a.age).filter(Boolean);
      grid.append(tiles([[fmt(acs.length, 0), 'assembly seats with results'], [party[0] ? `${party[0][0]} ${party[0][1]}` : '—', 'largest party', partyColor(party[0]?.[0])], [`${te ? ((tv / te) * 100).toFixed(1) : '—'}%`, 'turnout'], [`${women} (${((women / Math.max(1, acs.length)) * 100).toFixed(1)}%)`, 'women MLAs'], [ages.length ? (ages.reduce((x, y) => x + y, 0) / ages.length).toFixed(1) : '—', 'average age']]));
      if (s) add('Assembly seats (sitting MLAs)', box(300), 'wide', (el) => hemicycle(el, party));
      add(s ? 'Seats by party' : 'MLAs by party — all states together', box(Math.max(240, 15 * 22 + 30)), '', (el) => makeChart(el, barOpt(top(party), partyColor)));
      if (!s) {
        const sts = [...P.states.values()].filter((x) => x.acs.length).sort((a, b) => b.acs.length - a.acs.length);
        grid.append(card('Largest party in each assembly', h('div', { class: 'rail-tt-wrap', style: { maxHeight: '420px' } }, h('table', { class: 'rail-tt' }, h('thead', null, h('tr', null, h('th', null, 'State'), h('th', null, 'Election'), h('th', null, 'Largest party'), h('th', { class: 'num' }, 'Seats'))),
          h('tbody', null, sts.map((x) => h('tr', { onclick: () => { D.scope = x.st; draw(); } }, h('td', null, x.st), h('td', null, x.year), h('td', null, h('i', { class: 'pol-dot', style: { background: partyColor(x.mlaParty[0][0]) } }), `${x.mlaParty[0][0]}`, h('small', null, partyName(x.mlaParty[0][0]))), h('td', { class: 'num' }, `${x.mlaParty[0][1]} / ${x.vs_seats}`)))))), ''));
        add('Turnout by state (last assembly election)', box(Math.max(300, sts.length * 18)), '', (el) => makeChart(el, barOpt(sts.map((x) => [x.st, +(x.turnout || 0).toFixed(1)]).sort((a, b) => b[1] - a[1]), () => '#2f9a4a', '%')));
        add('Women MLAs by state (%)', box(Math.max(300, sts.length * 18)), '', (el) => makeChart(el, barOpt(sts.map((x) => [x.st, +((x.women / x.acs.length) * 100).toFixed(1)]).sort((a, b) => b[1] - a[1]), () => '#d6336c', '%')));
      } else {
        const bins = [40, 50, 55, 60, 65, 70, 75, 80, 85, 90, 100], hist = bins.slice(0, -1).map((b, i) => acs.filter((a) => a.turnout >= b && a.turnout < bins[i + 1]).length);
        add('Turnout distribution (seats)', box(240), '', (el) => makeChart(el, { xAxis: { type: 'category', data: bins.slice(0, -1).map((b, i) => `${b}–${bins[i + 1]}`) }, yAxis: { type: 'value' }, series: [{ type: 'bar', data: hist, itemStyle: { color: '#2f9a4a' } }] }));
        const close5 = acs.filter((a) => a.margin != null).sort((a, b) => a.margin - b.margin).slice(0, 12);
        grid.append(card('Closest assembly contests', h('table', { class: 'rail-tt' }, h('tbody', null, close5.map((a) => h('tr', { onclick: () => { close(); openPolitics(null, false); startPolitics().then(() => select('ac', a.id)); } }, h('td', null, h('b', null, a.name), h('small', null, a.mla)), h('td', null, h('i', { class: 'pol-dot', style: { background: partyColor(a.party) } }), a.party, h('small', null, `vs ${a.ru_party}`)), h('td', { class: 'num' }, fmt(a.margin, 0))))))));
      }
    } else {
      // Lok Sabha vs assembly: flows from assembly-segment winner → Lok Sabha winner, and agreement by state
      const segs = acs.filter((a) => a.pc && P.pc.get(a.pc));
      const majorA = new Set(count(segs, (a) => a.party).slice(0, 9).map((x) => x[0])), majorL = new Set(count(segs, (a) => P.pc.get(a.pc).party).slice(0, 9).map((x) => x[0]));
      const flows = new Map();
      for (const a of segs) { const f = `${majorA.has(a.party) ? a.party : 'Others'} (assembly)`, t = `${majorL.has(P.pc.get(a.pc).party) ? P.pc.get(a.pc).party : 'Others'} (Lok Sabha)`; flows.set(`${f}|${t}`, (flows.get(`${f}|${t}`) || 0) + 1); }
      const nodes = [...new Set([...flows.keys()].flatMap((k) => k.split('|')))].map((n) => ({ name: n, itemStyle: { color: partyColor(n.split(' (')[0]) } }));
      const same = segs.filter((a) => a.party === P.pc.get(a.pc).party).length;
      grid.append(tiles([[fmt(segs.length, 0), 'assembly segments'], [`${((same / Math.max(1, segs.length)) * 100).toFixed(1)}%`, 'same party won both', '#2f9a4a'], [fmt(segs.length - same, 0), 'segments that split', '#e0562f']]));
      add('Assembly winner → Lok Sabha 2024 winner (each assembly segment counts once)', box(460), 'wide', (el) => makeChart(el, { xAxis: { show: false }, yAxis: { show: false }, tooltip: { trigger: 'item' }, series: [{ type: 'sankey', left: 10, right: 150, top: 10, bottom: 10, nodeGap: 8, emphasis: { focus: 'adjacency' }, lineStyle: { color: 'gradient', opacity: 0.35 }, label: { fontSize: 11 }, data: nodes, links: [...flows.entries()].map(([k, v]) => ({ source: k.split('|')[0], target: k.split('|')[1], value: v })) }] }));
      if (!s) {
        const sts = [...P.states.values()].filter((x) => x.acs.some((a) => a.pc)).map((x) => { const sg = x.acs.filter((a) => a.pc && P.pc.get(a.pc)); return [x.st, sg.length ? +((sg.filter((a) => a.party === P.pc.get(a.pc).party).length / sg.length) * 100).toFixed(1) : 0]; }).sort((a, b) => b[1] - a[1]);
        add('Segments where the same party won the assembly seat and the Lok Sabha seat (%)', box(Math.max(300, sts.length * 18)), 'wide', (el) => makeChart(el, barOpt(sts, (k) => '#1f7ae0', '%')));
      }
      grid.append(h('p', { class: 'hint pol-dnote' }, 'Assembly elections took place in different years (2022–2026) from the 2024 Lok Sabha election; a “split” can mean voters choosing differently for the two houses, or a change of mood over time. Assembly segments are matched to their Lok Sabha seat through the official AC → PC mapping.'));
    }
    grid.append(h('p', { class: 'hint pol-dnote' }, 'Sources: Election Commission of India results (Lok Sabha 2024 CSV by arjunswaj/elections; assemblies via the Indian Assembly Election Map dataset). GeoVision — created by Rahul Gawai, Geospatial Analyst.'));
    requestAnimationFrame(() => charts.forEach((fn) => { try { fn(); } catch (e) { console.warn(e); } }));
  };
  draw();
}

// ------------------------------------------------------------------ lifecycle
export async function startPolitics() {
  P.on = true;
  drawPanel();
  try { await loadPolitics(); } catch { return; }
  if (!P.on) return;
  addLayers(); repaint();
  drawPanel();
}
export function stopPolitics() {
  P.on = false; removeLayers(); clearInterval(P.cmpWatch);
  if (P.root) setKids(P.root, h('div', { class: 'rail-hero' }, h('h3', null, 'Political map of India'), h('p', null, 'Parliamentary & assembly constituencies with MPs and MLAs, all-India election results, compare maps and dashboards.')),
    h('div', { class: 'rail-body' }, btn('Show the political map', () => startPolitics(), 'btn primary'), btn('Open the dashboard', () => openPoliticsDashboard(), 'btn'), notesCard()));
}
export function politicsTab() {
  if (!P.root) P.root = h('div', { class: 'rail pol' });
  if (P.on) drawPanel(); else stopPolitics();
  return P.root;
}
export function openPolitics(level, fit = true) {
  import('./ui.js').then((u) => {
    document.body.classList.add('left-open'); u.showTab('politics');
    if (level) P.level = level;
    startPolitics().then(() => { if (fit && P.ready && !P.st) fitBBox([68, 6.5, 97.5, 37], { padding: 10 }); });
  });
}
bus.on('basemap', () => { if (P.on && P.ready && !map.getSource(IDS.area)) { addLayers(); repaint(); } });
export const politicsState = () => P;
export { select as selectPolitical, search as searchPolitical, metricDef as politicalMetric };
