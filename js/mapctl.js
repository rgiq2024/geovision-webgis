// On-map controls: Home / Basemap switcher / 2D-3D button (grouped under
// the zoom buttons) and a collapsible overview (locator) map.
import { APP } from './config.js';
import { map, state, setBasemap, getBasemaps, basemapById, setBasemapOpacity } from './map.js';
import { h, bus } from './util.js';
import { toggle3D, is3D } from './terrain.js';

const I = (d, s = 18) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  home: I('<path d="M4 11l8-7 8 7"/><path d="M6 9.5V20h12V9.5"/><path d="M10 20v-5h4v5"/>'),
  layers: I('<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/><path d="M3 17.5l9 5 9-5" opacity=".55"/>'),
  cube: I('<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/>'),
  overview: I('<rect x="3" y="3" width="18" height="18" rx="2"/><rect x="11" y="11" width="7" height="7" rx="1"/>'),
  close: I('<path d="M6 6l12 12M18 6L6 18"/>', 14),
};

// ------------------------------------------------------------------ helpers
function tileAt(template, lng, lat, z) {
  const n = 2 ** z;
  const x = Math.floor(((lng + 180) / 360) * n);
  const r = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  return template.replace('{z}', z).replace('{x}', ((x % n) + n) % n).replace('{y}', Math.max(0, Math.min(n - 1, y)));
}
function thumbURL(bm) {
  if (!bm.tiles) return null;
  const c = map.getCenter();
  const z = Math.max(2, Math.min(bm.maxzoom || 12, Math.round(map.getZoom()) - 2, 12));
  return tileAt(bm.tiles[0], c.lng, c.lat, z);
}

// ------------------------------------------------------------------ basemap popover
let pop = null;
function closePopover() { pop?.remove(); pop = null; document.removeEventListener('pointerdown', outside, true); }
function outside(e) { if (pop && !pop.contains(e.target) && !e.target.closest('.gv-bm-btn')) closePopover(); }

export function openBasemapPicker(anchor) {
  if (pop) return closePopover();
  const groups = {};
  for (const b of getBasemaps()) (groups[b.group] ??= []).push(b);
  const opacity = map.getLayer('basemap') ? map.getPaintProperty('basemap', 'raster-opacity') ?? 1 : 1;
  pop = h('div', { class: 'gv-bm-pop', role: 'dialog', 'aria-label': 'Choose basemap' },
    h('div', { class: 'gv-bm-head' }, h('b', null, 'Basemap'),
      h('button', { type: 'button', class: 'icon-btn small', 'aria-label': 'Close', html: ICON.close, onclick: closePopover })),
    h('div', { class: 'gv-bm-scroll' }, Object.entries(groups).map(([g, list]) => h('div', { class: 'gv-bm-group' },
      h('div', { class: 'gv-bm-glabel' }, g),
      h('div', { class: 'gv-bm-grid' }, list.map((b) => {
        const url = thumbURL(b);
        return h('button', {
          type: 'button', class: `gv-bm-tile ${state.basemap === b.id ? 'active' : ''}`, 'aria-pressed': String(state.basemap === b.id), title: b.attribution || b.name,
          onclick: () => { setBasemap(b.id); closePopover(); },
        },
        h('span', { class: `gv-bm-img ${url || b.background ? '' : 'none'}`, style: url ? { backgroundImage: `url("${url}")` } : b.background ? { background: b.background } : null }),
        h('span', { class: 'gv-bm-name' }, b.name));
      }))))),
    h('label', { class: 'gv-bm-opacity' }, h('span', null, 'Opacity'),
      h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: opacity, 'aria-label': 'Basemap opacity',
        oninput: (e) => setBasemapOpacity(+e.target.value) })),
    h('label', { class: 'gv-bm-opacity' }, h('span', null, 'Overview map'),
      h('input', { type: 'checkbox', checked: overview.visible, onchange: (e) => setOverview(e.target.checked) })),
    h('div', { class: 'gv-bm-foot' },
      h('button', { type: 'button', class: 'btn small', onclick: () => { closePopover(); bus.emit('open-tool', 'basemap-manager'); } }, '+ Mapbox / custom basemaps…'),
      h('button', { type: 'button', class: 'link-btn', title: 'Use this basemap whenever GeoVision opens', onclick: () => { try { localStorage.setItem('gv-default-basemap', state.basemap); } catch { /* */ } closePopover(); bus.emit('toast', `Default basemap set to “${basemapById(state.basemap)?.name}”.`); } }, 'Set current as default')));
  map.getContainer().append(pop);
  const r = anchor.getBoundingClientRect(), mr = map.getContainer().getBoundingClientRect();
  pop.style.top = `${Math.max(8, r.top - mr.top)}px`;
  pop.style.right = `${mr.right - r.left + 8}px`;
  setTimeout(() => document.addEventListener('pointerdown', outside, true), 0);
}

// ------------------------------------------------------------------ control group
class MapToolsControl {
  onAdd() {
    const b = (cls, title, icon, onclick) => h('button', { type: 'button', class: cls, title, 'aria-label': title, html: icon, onclick });
    this.btn3d = b('gv-3d-btn', 'Toggle 2D / 3D terrain (3)', `<span class="gv-3d-txt">3D</span>`, () => toggle3D());
    this.el = h('div', { class: 'maplibregl-ctrl maplibregl-ctrl-group gv-maptools' },
      b('gv-home-btn', 'Full extent (home)', ICON.home, () => map.flyTo({ center: APP.initialView.center, zoom: APP.initialView.zoom, bearing: 0, pitch: 0 })),
      b('gv-bm-btn', 'Basemap gallery', ICON.layers, (e) => openBasemapPicker(e.currentTarget)),
      this.btn3d);
    bus.on('terrain', (on) => { this.btn3d.classList.toggle('on', on); this.btn3d.querySelector('.gv-3d-txt').textContent = on ? '2D' : '3D'; });
    return this.el;
  }
  onRemove() { this.el.remove(); }
}

// ------------------------------------------------------------------ overview map
const overview = { visible: true, map: null, el: null };
function mainExtentPolygon() {
  const c = map.getContainer();
  const w = c.clientWidth, hh = c.clientHeight;
  const pts = [[0, 0], [w, 0], [w, hh], [0, hh]].map(([x, y]) => {
    // In a strongly pitched view the top corners may be above the horizon.
    const yy = map.getPitch() > 50 ? Math.max(y, hh * 0.35) : y;
    const ll = map.unproject([x, yy]);
    return [ll.lng, Math.max(-85, Math.min(85, ll.lat))];
  });
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...pts, pts[0]]] } };
}
function overviewStyle() {
  const cur = basemapById(state.basemap);
  const bm = cur?.tiles ? cur : basemapById('carto-light');
  return {
    version: 8,
    sources: { bm: { type: 'raster', tiles: bm.tiles, tileSize: 256, maxzoom: bm.maxzoom || 19 }, ext: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } } },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#dde5e8' } },
      { id: 'bm', type: 'raster', source: 'bm' },
      { id: 'ext-fill', type: 'fill', source: 'ext', paint: { 'fill-color': '#e8590c', 'fill-opacity': 0.18 } },
      { id: 'ext-line', type: 'line', source: 'ext', paint: { 'line-color': '#e8590c', 'line-width': 2 } },
    ],
  };
}
function syncOverview() {
  const o = overview.map;
  if (!o || !overview.visible || !o.isStyleLoaded()) return;
  const z = Math.max(0, map.getZoom() - 4.5);
  o.jumpTo({ center: map.getCenter(), zoom: z });
  o.getSource('ext')?.setData(mainExtentPolygon());
}
export function setOverview(v) {
  overview.visible = v;
  overview.el?.classList.toggle('collapsed', !v);
  try { localStorage.setItem('gv-overview', v ? '1' : '0'); } catch { /* private mode */ }
  if (v) { overview.map?.resize(); syncOverview(); }
}
class OverviewControl {
  onAdd() {
    const box = h('div', { class: 'gv-ov-map', 'aria-label': 'Overview map' });
    this.el = h('div', { class: 'maplibregl-ctrl gv-overview' },
      box,
      h('button', { type: 'button', class: 'gv-ov-toggle', title: 'Show / hide overview map', 'aria-label': 'Toggle overview map', html: ICON.overview, onclick: () => setOverview(!overview.visible) }));
    overview.el = this.el;
    requestAnimationFrame(() => {
      const o = new maplibregl.Map({ container: box, style: overviewStyle(), interactive: false, attributionControl: false, center: map.getCenter(), zoom: Math.max(0, map.getZoom() - 4.5), fadeDuration: 0 });
      overview.map = o;
      o.on('load', syncOverview);
      box.addEventListener('click', (e) => {
        const r = box.getBoundingClientRect();
        const ll = o.unproject([e.clientX - r.left, e.clientY - r.top]);
        map.flyTo({ center: ll });
      });
    });
    let saved = null;
    try { saved = localStorage.getItem('gv-overview'); } catch { saved = null; }
    setOverview(saved ? saved === '1' : window.innerWidth > 860);
    return this.el;
  }
  onRemove() { overview.map?.remove(); this.el.remove(); }
}

export function initMapControls() {
  const tools = new MapToolsControl();
  map.addControl(tools, 'top-right');
  // Place the group directly under the zoom / compass buttons.
  const nav = map.getContainer().querySelector('.maplibregl-ctrl-top-right .maplibregl-ctrl-group');
  if (nav && tools.el !== nav) nav.after(tools.el);
  map.addControl(new OverviewControl(), 'bottom-right');
  map.on('move', syncOverview);
  map.on('resize', () => { overview.map?.resize(); syncOverview(); });
  bus.on('basemap', () => {
    const o = overview.map;
    if (!o || !o.isStyleLoaded()) return;
    const s = overviewStyle();
    if (o.getSource('bm')) { o.removeLayer('bm'); o.removeSource('bm'); }
    o.addSource('bm', s.sources.bm);
    o.addLayer(s.layers[1], 'ext-fill');
  });
  bus.on('terrain', () => setTimeout(syncOverview, 900));
  if (is3D()) bus.emit('terrain', true);
}
