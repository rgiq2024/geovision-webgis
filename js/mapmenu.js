// Right-click (context) menu on the map: copy the clicked coordinate in many
// formats (DD, DMS, DDM, UTM, MGRS, Web Mercator, GeoJSON / WKT), centre or
// zoom here, drop a marker, open the place in other web maps.
import { map, state } from './map.js';
import { h, toast, formatDMS } from './util.js';
import { addVectorLayer, getLayer, updateVector, nextFid } from './layers.js';

// ------------------------------------------------------------------ formats
const hemi = (v, lat) => (lat ? (v >= 0 ? 'N' : 'S') : v >= 0 ? 'E' : 'W');
export function toDDM(v, lat) {
  const a = Math.abs(v), d = Math.floor(a);
  let m = (a - d) * 60;
  let dd = d;
  if (+m.toFixed(4) >= 60) { m = 0; dd += 1; }
  return `${dd}°${m.toFixed(4).padStart(7, '0')}′${hemi(v, lat)}`;
}
export function utmZone(lng, lat) {
  let z = Math.floor((lng + 180) / 6) + 1;
  if (lat >= 56 && lat < 64 && lng >= 3 && lng < 12) z = 32;
  if (lat >= 72 && lat < 84) { if (lng >= 0 && lng < 9) z = 31; else if (lng >= 9 && lng < 21) z = 33; else if (lng >= 21 && lng < 33) z = 35; else if (lng >= 33 && lng < 42) z = 37; }
  return Math.min(60, Math.max(1, z));
}
export function toUTM(lng, lat) {
  const z = utmZone(lng, lat), south = lat < 0;
  const [e, n] = proj4('EPSG:4326', `+proj=utm +zone=${z}${south ? ' +south' : ''} +datum=WGS84 +units=m +no_defs`, [lng, lat]);
  return { zone: z, south, e, n, band: 'CDEFGHJKLMNPQRSTUVWXX'[Math.max(0, Math.min(20, Math.floor((lat + 80) / 8)))] };
}
export function toMGRS(lng, lat, digits = 5) {
  if (lat < -80 || lat > 84) return null; // polar areas use UPS
  const u = toUTM(lng, lat);
  const set = u.zone % 6 || 6;
  const colLetters = ['ABCDEFGH', 'JKLMNPQR', 'STUVWXYZ'][(set - 1) % 3];
  const rowLetters = set % 2 === 0 ? 'FGHJKLMNPQRSTUVABCDE' : 'ABCDEFGHJKLMNPQRSTUV';
  const col = colLetters[Math.floor(u.e / 100000) - 1] || '?';
  const row = rowLetters[Math.floor(u.n / 100000) % 20];
  const p = 10 ** (5 - digits);
  const e = String(Math.floor((u.e % 100000) / p)).padStart(digits, '0'), n = String(Math.floor((u.n % 100000) / p)).padStart(digits, '0');
  return `${u.zone}${u.band} ${col}${row} ${e} ${n}`;
}
export function coordFormats(lng, lat) {
  const u = toUTM(lng, lat);
  const R = 6378137, x = (lng * Math.PI / 180) * R, y = Math.log(Math.tan(Math.PI / 4 + (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 360)) * R;
  return [
    ['dd', 'Decimal degrees (lat, lon)', `${lat.toFixed(6)}, ${lng.toFixed(6)}`],
    ['ddlon', 'Decimal degrees (lon, lat)', `${lng.toFixed(6)}, ${lat.toFixed(6)}`],
    ['dms', 'Degrees minutes seconds (DMS)', `${formatDMS(lat, true)} ${formatDMS(lng, false)}`],
    ['ddm', 'Degrees decimal minutes (DDM)', `${toDDM(lat, true)} ${toDDM(lng, false)}`],
    ['utm', `UTM (WGS 84 / zone ${u.zone}${u.south ? 'S' : 'N'})`, `${u.zone}${u.band} ${Math.round(u.e)}mE ${Math.round(u.n)}mN`],
    ['mgrs', 'MGRS / USNG', toMGRS(lng, lat) || 'n/a (polar area)'],
    ['merc', 'Web Mercator EPSG:3857 (x, y m)', `${x.toFixed(2)}, ${y.toFixed(2)}`],
    ['geojson', 'GeoJSON point', JSON.stringify({ type: 'Point', coordinates: [+lng.toFixed(7), +lat.toFixed(7)] })],
    ['wkt', 'WKT', `POINT (${lng.toFixed(7)} ${lat.toFixed(7)})`],
  ];
}

// ------------------------------------------------------------------ menu
let menu = null;
function closeMenu() { menu?.remove(); menu = null; }
async function copy(textV, label) {
  try { await navigator.clipboard.writeText(textV); toast(`${label} copied: ${textV}`, 'ok', { timeout: 2500 }); }
  catch {
    const ta = h('textarea', { style: { position: 'fixed', left: '-999px' } }); ta.value = textV; document.body.append(ta); ta.select();
    try { document.execCommand('copy'); toast(`${label} copied.`, 'ok'); } catch { toast(textV, 'info', { timeout: 10000 }); }
    ta.remove();
  }
}
function dropMarker(lng, lat) {
  let l = state.layers.find((x) => x.kind === 'vector' && x.meta?.markers);
  if (l && getLayer(l.id)) {
    l.geojson.features.push({ type: 'Feature', properties: { _fid: nextFid(l), name: `Marker ${l.geojson.features.length + 1}`, lat: +lat.toFixed(6), lon: +lng.toFixed(6) }, geometry: { type: 'Point', coordinates: [lng, lat] } });
    updateVector(l);
  } else {
    l = addVectorLayer({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name: 'Marker 1', lat: +lat.toFixed(6), lon: +lng.toFixed(6) }, geometry: { type: 'Point', coordinates: [lng, lat] } }] }, 'Markers', { markers: true, source: 'Dropped on the map' });
    Object.assign(l.style, { symbol: 'pin', symbolSize: 26, color: '#e8590c' });
    import('./layers.js').then((m) => m.applyStyle(l));
  }
  toast('Marker added to the “Markers” layer.', 'ok');
}

export function openMapMenu(e) {
  closeMenu();
  const { lng, lat } = e.lngLat.wrap();
  const fm = coordFormats(lng, lat);
  const z = map.getZoom();
  const item = (label, fn, extra) => h('button', { type: 'button', class: 'menu-item', role: 'menuitem', onclick: () => { closeMenu(); fn(); } }, h('span', { class: 'mi-label' }, label), extra || null);
  menu = h('div', { class: 'ctx-menu map-ctx', role: 'menu', 'aria-label': 'Map menu' },
    h('div', { class: 'mc-head' }, h('b', { class: 'mono' }, fm[0][2]), h('small', { class: 'mono muted' }, fm[2][2])),
    h('div', { class: 'menu-head' }, 'Copy coordinates'),
    fm.map(([id, label, v]) => h('button', { type: 'button', class: 'menu-item mc-copy', role: 'menuitem', 'data-fmt': id, title: v, onclick: () => { closeMenu(); copy(v, label); } },
      h('span', { class: 'mc-l' }, h('span', null, label), h('small', { class: 'mono' }, v.length > 46 ? `${v.slice(0, 44)}…` : v)), h('span', { class: 'mc-ic', 'aria-hidden': 'true' }, '⧉'))),
    h('div', { class: 'menu-sep' }),
    item('Centre map here', () => map.easeTo({ center: [lng, lat] })),
    item('Zoom in here', () => map.easeTo({ center: [lng, lat], zoom: Math.min(20, z + 2) })),
    item('Drop a marker here', () => dropMarker(lng, lat)),
    item('Open in Google Maps ↗', () => window.open(`https://www.google.com/maps/@${lat.toFixed(6)},${lng.toFixed(6)},${Math.round(z)}z`, '_blank', 'noopener')),
    item('Open in OpenStreetMap ↗', () => window.open(`https://www.openstreetmap.org/#map=${Math.round(z)}/${lat.toFixed(5)}/${lng.toFixed(5)}`, '_blank', 'noopener')));
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  const x = Math.min(e.originalEvent.clientX, innerWidth - r.width - 6), y = Math.min(e.originalEvent.clientY, innerHeight - r.height - 6);
  Object.assign(menu.style, { left: `${Math.max(4, x)}px`, top: `${Math.max(4, y)}px` });
  menu.querySelector('button')?.focus();
}
export function initMapMenu() {
  map.on('contextmenu', (e) => { e.preventDefault(); openMapMenu(e); });
  map.getCanvasContainer().addEventListener('contextmenu', (ev) => ev.preventDefault());
  document.addEventListener('pointerdown', (ev) => { if (menu && !menu.contains(ev.target)) closeMenu(); }, true);
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') closeMenu(); });
  map.on('movestart', closeMenu);
}
