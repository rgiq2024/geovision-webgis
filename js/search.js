// Global search: coordinates (DD, DMS, UTM), features in loaded layers, and
// place names (OpenStreetMap Nominatim). Also the CRS / coordinate converter.
import { map, state, fitBBox } from './map.js';
import { $, h, debounce, toast, fmt, formatDMS, runTask, setKids } from './util.js';
import { openPanel, field, text, btn, row, section, helpBlock } from './ui.js';
import { vectorLayers, setSelection } from './layers.js';
import { ensureProj } from './raster.js';

let marker = null;
function goTo(lng, lat, zoom = 14, bbox) {
  if (bbox) fitBBox(bbox); else map.flyTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), zoom) });
  marker?.remove();
  marker = new maplibregl.Marker({ color: '#e8590c' }).setLngLat([lng, lat]).addTo(map);
}

/** Parse "lat, lon", "lon lat" hints, DMS, or UTM "40N 350000 2780000". */
export function parseCoordinates(q) {
  const s = q.trim();
  const utm = /^(?:utm\s*)?(\d{1,2})\s*([NS])\s+(-?\d+(?:\.\d+)?)\s*[ ,]\s*(-?\d+(?:\.\d+)?)$/i.exec(s);
  if (utm) {
    const zone = +utm[1], south = utm[2].toUpperCase() === 'S';
    if (zone < 1 || zone > 60) return null;
    const def = `+proj=utm +zone=${zone}${south ? ' +south' : ''} +datum=WGS84 +units=m +no_defs`;
    const [lng, lat] = proj4(def, 'EPSG:4326', [+utm[3], +utm[4]]);
    return Number.isFinite(lat) && Math.abs(lat) <= 90 ? { lng, lat, label: `UTM ${zone}${south ? 'S' : 'N'} ${utm[3]} ${utm[4]}` } : null;
  }
  const dms = /(\d+(?:\.\d+)?)\s*[°d:\s]\s*(\d+(?:\.\d+)?)?\s*['′m:\s]?\s*(\d+(?:\.\d+)?)?\s*["″s]?\s*([NSEW])/gi;
  const parts = [...s.matchAll(dms)];
  if (parts.length === 2) {
    const val = (m) => (+m[1] + (+m[2] || 0) / 60 + (+m[3] || 0) / 3600) * (/[SW]/i.test(m[4]) ? -1 : 1);
    let lat, lng;
    for (const m of parts) { if (/[NS]/i.test(m[4])) lat = val(m); else lng = val(m); }
    if (lat != null && lng != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lng, lat, label: `${formatDMS(lat, true)} ${formatDMS(lng, false)}` };
  }
  const dd = /^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/.exec(s);
  if (dd) {
    let a = +dd[1], b = +dd[2];
    if (Math.abs(a) > 90 && Math.abs(b) <= 90) [a, b] = [b, a]; // "lon, lat" entered
    if (Math.abs(a) <= 90 && Math.abs(b) <= 180) return { lat: a, lng: b, label: `${a.toFixed(6)}, ${b.toFixed(6)} (lat, lon)` };
  }
  return null;
}

function featureMatches(q) {
  const out = [];
  const ql = q.toLowerCase();
  for (const l of vectorLayers()) {
    for (const f of l.geojson.features) {
      const hit = Object.entries(f.properties).find(([k, v]) => k !== '_fid' && v != null && String(v).toLowerCase().includes(ql));
      if (hit) { out.push({ l, f, text: String(hit[1]) }); if (out.length >= 8) return out; }
    }
  }
  return out;
}

export function initSearch() {
  const inp = $('#global-search'), box = $('#search-results');
  let items = [], sel = -1;
  const show = (list) => {
    items = list; sel = -1;
    setKids(box, ...list.map((it, i) => h('button', { type: 'button', role: 'option', class: 'sr-item', onclick: () => pick(i) }, h('span', null, it.label), h('small', null, it.kind))));
    box.hidden = !list.length;
  };
  const pick = (i) => { const it = items[i]; if (!it) return; box.hidden = true; it.go(); };
  const local = () => {
    const q = inp.value.trim();
    if (!q) return show([]);
    const list = [];
    const c = parseCoordinates(q);
    if (c) list.push({ label: c.label, kind: 'Coordinate', go: () => goTo(c.lng, c.lat) });
    if (q.length >= 2) for (const m of featureMatches(q)) list.push({ label: `${m.text}`, kind: m.l.name, go: () => { fitBBox(turf.bbox(m.f), { maxZoom: 15 }); setSelection(m.l.id, [m.f.properties._fid]); } });
    if (q.length >= 3 && !c) list.push({ label: `Search places for “${q}”`, kind: 'Press Enter', go: () => geocode(q) });
    show(list);
  };
  const geocode = (q) => runTask('Place search', async () => {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=8&q=${encodeURIComponent(q)}`, { headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error(`Geocoding service unavailable (HTTP ${r.status}).`);
    const j = await r.json();
    if (!j.length) { toast(`No places found for “${q}”.`, 'info'); return; }
    show(j.map((p) => ({ label: p.display_name, kind: p.type, go: () => { const bb = p.boundingbox?.map(Number); goTo(+p.lon, +p.lat, 12, bb ? [bb[2], bb[0], bb[3], bb[1]] : null); } })));
  });
  inp.addEventListener('input', debounce(local, 150));
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      sel = Math.max(0, Math.min(items.length - 1, sel + (e.key === 'ArrowDown' ? 1 : -1)));
      [...box.children].forEach((b, i) => b.classList.toggle('sel', i === sel));
    } else if (e.key === 'Enter') {
      if (sel >= 0) pick(sel);
      else { const c = parseCoordinates(inp.value); if (c) { box.hidden = true; goTo(c.lng, c.lat); } else if (inp.value.trim().length >= 3) geocode(inp.value.trim()); }
    } else if (e.key === 'Escape') { box.hidden = true; inp.blur(); }
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('.search-wrap')) box.hidden = true; });
}

// ------------------------------------------------------------------ CRS converter
export function openCRSTool() {
  const from = text('EPSG:4326'), to = text('EPSG:32640');
  const x = text(''), y = text('');
  const out = h('div', { class: 'result mono' });
  const c = map.getCenter();
  x.value = c.lng.toFixed(6); y.value = c.lat.toFixed(6);
  const run = () => runTask('Transform coordinates', async () => {
    const norm = (v) => { const m = /(\d{4,6})/.exec(v); if (!m) throw new Error(`“${v}” is not an EPSG code.`); return +m[1]; };
    const a = await ensureProj(norm(from.value)), b = await ensureProj(norm(to.value));
    const [X, Y] = proj4(a, b, [+x.value, +y.value]);
    if (!Number.isFinite(X) || !Number.isFinite(Y)) throw new Error('Point is outside the valid area of the target CRS.');
    setKids(out, h('div', null, `${b}: `, h('b', null, `${X.toFixed(b === 'EPSG:4326' ? 7 : 3)}, ${Y.toFixed(b === 'EPSG:4326' ? 7 : 3)}`)));
  });
  openPanel('CRS & Coordinate Converter', h('div', null,
    helpBlock({ description: 'Transforms a coordinate between any EPSG coordinate reference systems (definitions from epsg.io; UTM zones built in). Order is x/easting/longitude, then y/northing/latitude.', limits: 'The map is displayed in Web Mercator (EPSG:3857). Rasters are analysed in their native CRS; vectors are stored in WGS84 (EPSG:4326).' }),
    row(field('From CRS', from), field('To CRS', to)),
    row(field('X / Easting / Lon', x), field('Y / Northing / Lat', y)),
    row(btn('Transform', run, 'btn primary'), btn('Use map centre', () => { const cc = map.getCenter(); from.value = 'EPSG:4326'; x.value = cc.lng.toFixed(6); y.value = cc.lat.toFixed(6); }, 'btn'), btn('Swap', () => { [from.value, to.value] = [to.value, from.value]; }, 'btn')),
    out,
    section('UTM zone at map centre', h('p', { class: 'mono' }, (() => { const z = Math.floor((c.lng + 180) / 6) + 1; return `Zone ${z}${c.lat >= 0 ? 'N' : 'S'} → EPSG:${(c.lat >= 0 ? 32600 : 32700) + z}`; })()))));
}
export { fmt, state };
