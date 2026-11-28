// Map + shared application state.
import { APP, BASEMAPS, DEFAULT_BASEMAP } from './config.js';
import { $, bus, fmt, formatDMS } from './util.js';
import { installImageProvider } from './symbols.js';

export const state = {
  layers: [],          // top-most first
  bookmarks: [],
  history: [],         // processing history records
  results: [],         // analysis results collected for reports
  aoi: null,           // GeoJSON Feature (Polygon) in WGS84
  basemap: DEFAULT_BASEMAP,
  activeLayerId: null,
  selection: { layerId: null, ids: new Set() },
  stac: { results: [], catalog: null },
  project: { name: 'Untitled project', author: '', created: new Date().toISOString() },
  coordFormat: 'dd',
};

export let map;

export function initMap() {
  map = new maplibregl.Map({
    container: 'map',
    style: {
      version: 8,
      glyphs: 'https://fonts.openmaptiles.org/{fontstack}/{range}.pbf',
      sources: {},
      layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#dde5e8' } }],
    },
    center: APP.initialView.center,
    zoom: APP.initialView.zoom,
    maxPitch: 85,
    preserveDrawingBuffer: true, // needed for map export
    attributionControl: { compact: true },
  });
  installImageProvider(map);
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
  map.addControl(new maplibregl.FullscreenControl(), 'top-right');
  map.addControl(new maplibregl.GeolocateControl({
    positionOptions: { enableHighAccuracy: true }, trackUserLocation: false, showAccuracyCircle: true,
  }), 'top-right');
  map.addControl(new maplibregl.ScaleControl({ unit: 'metric', maxWidth: 120 }), 'bottom-left');

  map.on('mousemove', (e) => {
    const { lng, lat } = e.lngLat;
    $('#st-coord').textContent = state.coordFormat === 'dms'
      ? `${formatDMS(lat, true)}  ${formatDMS(lng, false)}`
      : `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
  });
  $('#st-coord').addEventListener('click', () => {
    state.coordFormat = state.coordFormat === 'dd' ? 'dms' : 'dd';
  });
  $('#st-coord').title = 'Mouse position (WGS84). Click to switch DD / DMS. Right-click the map to copy coordinates (DD, DMS, UTM, MGRS…).';
  const upd = () => {
    $('#st-zoom').textContent = `z ${map.getZoom().toFixed(2)}`;
    $('#st-scale').textContent = `1:${fmt(Math.round(mapScale()), 0)}`;
  };
  map.on('move', upd);
  map.on('load', upd);
  trackExtents();
  return map;
}

/** Metres per CSS pixel at map centre. */
export function metersPerPixel(m = map) {
  const lat = m.getCenter().lat;
  return (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** m.getZoom());
}
/** Representative scale denominator (assumes 96 dpi screen). */
export function mapScale(m = map) {
  return metersPerPixel(m) / (0.0254 / 96);
}

// ------------------------------------------------------------ basemaps
// ------------------------------------------------------------ basemaps (built-in + custom)
const CUSTOM_KEY = 'gv-custom-basemaps';
export function customBasemaps() {
  try { return JSON.parse(localStorage.getItem(CUSTOM_KEY) || '[]'); } catch { return []; }
}
export function saveCustomBasemaps(list) {
  try { localStorage.setItem(CUSTOM_KEY, JSON.stringify(list)); } catch { /* private mode */ }
  bus.emit('basemaps');
}
export const getBasemaps = () => [...BASEMAPS, ...customBasemaps().map((b) => ({ ...b, group: b.group || 'My basemaps', custom: true }))];
export const basemapById = (id) => getBasemaps().find((b) => b.id === id);

export function setBasemap(id) {
  const bm = basemapById(id) || basemapById(DEFAULT_BASEMAP);
  const prevOpacity = map.getLayer('basemap') ? map.getPaintProperty('basemap', 'raster-opacity') ?? 1 : 1;
  for (const l of ['basemap-ref', 'basemap']) if (map.getLayer(l)) map.removeLayer(l);
  for (const s of ['basemap-ref', 'basemap']) if (map.getSource(s)) map.removeSource(s);
  state.basemap = bm.id;
  map.setPaintProperty('background', 'background-color', bm.background || (bm.tiles ? '#0b1317' : '#dde5e8'));
  const firstUser = map.getStyle().layers.find((l) => l.id !== 'background')?.id;
  if (bm.tiles) {
    map.addSource('basemap', { type: 'raster', tiles: bm.tiles, tileSize: bm.tileSize || 256, maxzoom: bm.maxzoom || 19, attribution: bm.attribution });
    map.addLayer({ id: 'basemap', type: 'raster', source: 'basemap', paint: { 'raster-opacity': prevOpacity } }, firstUser);
  }
  if (bm.overlay) {
    // reference layers (labels, boundaries, roads) are composited into one raster source per URL
    map.addSource('basemap-ref', { type: 'raster', tiles: [bm.overlay[0]], tileSize: 256, maxzoom: bm.maxzoom || 19 });
    map.addLayer({ id: 'basemap-ref', type: 'raster', source: 'basemap-ref', paint: { 'raster-opacity': prevOpacity } }, firstUser);
    for (let i = 1; i < bm.overlay.length; i++) {
      const id = `basemap-ref${i}`;
      if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(id)) map.removeSource(id);
      map.addSource(id, { type: 'raster', tiles: [bm.overlay[i]], tileSize: 256, maxzoom: bm.maxzoom || 19 });
      map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-opacity': prevOpacity } }, firstUser);
    }
  }
  for (let i = 1; i < 4; i++) if (!(bm.overlay?.length > i) && map.getLayer(`basemap-ref${i}`)) { map.removeLayer(`basemap-ref${i}`); map.removeSource(`basemap-ref${i}`); }
  bus.emit('basemap', bm.id);
}
export function setBasemapOpacity(v) {
  for (const l of map.getStyle().layers) if (/^basemap(-ref\d*)?$/.test(l.id)) map.setPaintProperty(l.id, 'raster-opacity', v);
}

// ------------------------------------------------------------ extent history
const extents = { list: [], idx: -1, lock: false };
function trackExtents() {
  map.on('moveend', () => {
    if (extents.lock) { extents.lock = false; return; }
    const v = { center: map.getCenter().toArray(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
    extents.list = extents.list.slice(0, extents.idx + 1);
    extents.list.push(v);
    if (extents.list.length > 50) extents.list.shift();
    extents.idx = extents.list.length - 1;
  });
}
export function stepExtent(dir) {
  const i = extents.idx + dir;
  if (i < 0 || i >= extents.list.length) return;
  extents.idx = i;
  extents.lock = true;
  map.easeTo(extents.list[i]);
}

export function fitBBox(b, opts = {}) {
  if (!b || b.some((v) => !Number.isFinite(v))) return;
  if (b[0] === b[2] && b[1] === b[3]) { map.flyTo({ center: [b[0], b[1]], zoom: Math.max(map.getZoom(), 13) }); return; }
  map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 60, maxZoom: 17, duration: 800, ...opts });
}

export function viewBBox() {
  const b = map.getBounds();
  return [Math.max(-180, b.getWest()), Math.max(-85, b.getSouth()), Math.min(180, b.getEast()), Math.min(85, b.getNorth())];
}

/** Ensure an overlay GeoJSON source exists (used for sketches, AOI, footprints). */
export function overlaySource(id) {
  if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  return map.getSource(id);
}
export const OVERLAY_PREFIX = 'ov-';
export function raiseOverlays() {
  for (const l of map.getStyle().layers) if (l.id.startsWith(OVERLAY_PREFIX)) map.moveLayer(l.id);
}
