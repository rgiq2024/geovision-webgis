// Stand-alone Railway app: tiny replacement for GeoVision's js/map.js.
/* global maplibregl */
const BASEMAPS = {
  dark: { tiles: ['https://a.basemaps.cartocdn.com/dark_nolabels/{z}/{x}/{y}.png', 'https://b.basemaps.cartocdn.com/dark_nolabels/{z}/{x}/{y}.png'], attribution: '© OpenStreetMap contributors © CARTO', bg: '#050e1b' },
  light: { tiles: ['https://a.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png', 'https://b.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png'], attribution: '© OpenStreetMap contributors © CARTO', bg: '#eef3f8' },
  satellite: { tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], attribution: 'Imagery © Esri, Maxar, Earthstar Geographics', bg: '#050e1b' },
};
export const state = { layers: [], basemap: 'dark' };
export const map = new maplibregl.Map({
  container: 'map', attributionControl: { compact: true }, center: [80.5, 22.5], zoom: 4.2, minZoom: 2, maxZoom: 16, preserveDrawingBuffer: true,
  style: { version: 8, glyphs: 'https://fonts.openmaptiles.org/{fontstack}/{range}.pbf', sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': BASEMAPS.dark.bg } }] },
});
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
map.addControl(new maplibregl.FullscreenControl(), 'top-right');
map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right');
map.on('error', (e) => console.warn(e?.error?.message || e));
export function setBasemap(id) {
  const bm = BASEMAPS[id] || (id.includes('dark') ? BASEMAPS.dark : BASEMAPS.light);
  state.basemap = id;
  if (map.getLayer('basemap')) map.removeLayer('basemap');
  if (map.getSource('basemap')) map.removeSource('basemap');
  map.setPaintProperty('background', 'background-color', bm.bg);
  map.addSource('basemap', { type: 'raster', tiles: bm.tiles, tileSize: 256, maxzoom: 19, attribution: bm.attribution });
  const first = map.getStyle().layers.find((l) => l.id !== 'background')?.id;
  map.addLayer({ id: 'basemap', type: 'raster', source: 'basemap' }, first);
}
export function fitBBox(b, opts = {}) {
  if (!b || b.some((v) => !Number.isFinite(v))) return;
  map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 60, maxZoom: 17, duration: 800, ...opts });
}
export const BASEMAP_IDS = Object.keys(BASEMAPS);
