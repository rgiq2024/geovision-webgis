// Project management, bookmarks and processing history.
import { map, state, setBasemap } from './map.js';
import { h, bus, toast, download, slug, readFileAs, pickFile, runTask, fmt } from './util.js';
import { openModal, field, text, btn, prompt, confirmBox, refreshTab } from './ui.js';
import { addVectorLayer, addRasterLayer, addTileLayer, addHillshadeLayer, removeLayer, getLayer, applyStyle, setVisible, applyOpacity, zoomToLayer } from './layers.js';
import { setAOI } from './draw.js';
import { APP } from './config.js';
import { layoutState, restoreLayout } from './layout.js';
import { dashboardState, restoreDashboard } from './dashboard.js';
import { geofenceState, restoreGeofences } from './geofence.js';
import { storyState, restoreStory } from './story.js';
import { timelineState, restoreTimeline } from './timeline.js';
import { modelsState, restoreModels } from './models3d.js';

// ------------------------------------------------------------------ history
export function addHistory(tool, input, params, output, layerId = null) {
  state.history.unshift({ id: Date.now() + Math.random(), date: new Date().toISOString(), tool, input, params, output, layerId });
  bus.emit('history');
}

export function renderHistory() {
  if (!state.history.length) return h('div', { class: 'empty pad' }, 'No processing yet. Every analysis you run is recorded here with its inputs and parameters.');
  return h('div', { class: 'history' },
    h('div', { class: 'row pad-x' }, btn('Export log (JSON)', () => download('processing_history.json', JSON.stringify(state.history, null, 2), 'application/json'), 'btn small'),
      btn('Clear', () => { state.history = []; bus.emit('history'); }, 'btn small')),
    state.history.map((r) => h('div', { class: 'hist-item' },
      h('div', { class: 'hist-head' }, h('b', null, r.tool), h('small', { class: 'mono' }, new Date(r.date).toLocaleString())),
      h('div', { class: 'small' }, h('span', { class: 'muted' }, 'Input: '), String(r.input ?? '—')),
      r.params && Object.keys(r.params).length ? h('div', { class: 'small mono muted' }, Object.entries(r.params).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`).join('  ')) : null,
      h('div', { class: 'small' }, h('span', { class: 'muted' }, 'Output: '), String(r.output ?? '—')),
      h('div', { class: 'row' },
        r.layerId && getLayer(r.layerId) ? btn('View result', () => zoomToLayer(getLayer(r.layerId)), 'link-btn') : null,
        btn('Delete', () => { state.history = state.history.filter((x) => x !== r); bus.emit('history'); }, 'link-btn')))));
}

// ------------------------------------------------------------------ bookmarks
export async function addBookmark() {
  const name = await prompt('New bookmark', 'Name', `View ${state.bookmarks.length + 1}`);
  if (!name) return;
  const c = map.getCenter();
  state.bookmarks.push({ id: Date.now(), name, lng: c.lng, lat: c.lat, zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() });
  bus.emit('bookmarks');
  toast(`Bookmark "${name}" saved.`, 'ok');
}
export function renderBookmarks() {
  return h('div', null,
    h('div', { class: 'row pad-x' }, btn('+ Bookmark current view', addBookmark, 'btn small primary')),
    state.bookmarks.length ? h('ul', { class: 'bm-list' }, state.bookmarks.map((b) => h('li', null,
      h('button', { class: 'bm-go', type: 'button', onclick: () => map.flyTo({ center: [b.lng, b.lat], zoom: b.zoom, bearing: b.bearing, pitch: b.pitch }) },
        h('b', null, b.name), h('small', { class: 'mono' }, `${b.lat.toFixed(4)}, ${b.lng.toFixed(4)} · z${b.zoom.toFixed(1)}`)),
      btn('Rename', async () => { const n = await prompt('Rename bookmark', 'Name', b.name); if (n) { b.name = n; bus.emit('bookmarks'); } }, 'link-btn'),
      btn('Delete', () => { state.bookmarks = state.bookmarks.filter((x) => x !== b); bus.emit('bookmarks'); }, 'link-btn'))))
      : h('p', { class: 'empty pad' }, 'Save views you return to often. Bookmarks store centre, zoom, bearing and pitch.'));
}

// ------------------------------------------------------------------ serialization
function f32ToB64(arr) {
  const u8 = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
function b64ToF32(b64) {
  const bin = atob(b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new Float32Array(u8.buffer);
}

export function serializeProject({ includeRasterValues = false } = {}) {
  const c = map.getCenter();
  return {
    format: 'geovision-project', version: 1, app: APP.version, saved: new Date().toISOString(),
    project: state.project,
    view: { center: [c.lng, c.lat], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() },
    basemap: state.basemap, bookmarks: state.bookmarks, history: state.history, aoi: state.aoi, layout: layoutState(), dashboard: dashboardState(), geofences: geofenceState(), story: storyState(), timeline: timelineState(), models: modelsState(),
    layers: state.layers.slice().reverse().map((l) => {
      const base = { id: l.id, kind: l.kind, name: l.name, visible: l.visible, opacity: l.opacity, meta: l.meta };
      if (l.kind === 'vector') return { ...base, geojson: l.geojson, style: l.style, label: l.label, extrude: l.extrude || null };
      if (l.kind === 'tiles') return { ...base, tiles: l.tiles };
      if (l.kind === 'hillshade') return base;
      const r = { ...base, grid: l.grid, render: l.render.mode === 'image' ? l.render : { ...l.render }, image: l.url };
      if (includeRasterValues) r.bands = Object.fromEntries(Object.entries(l.bands).map(([k, v]) => [k, f32ToB64(v)]));
      if (l.source?.type === 'stac') r.stac = { item: l.source.entry.item, catalog: l.source.entry.catalog };
      return r;
    }),
  };
}

export async function saveProjectDialog() {
  const nm = text(state.project.name);
  const au = text(state.project.author || '');
  let withValues = false;
  openModal('Save project', h('div', null, field('Project name', nm), field('Author', au),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', onchange: (e) => { withValues = e.target.checked; } }), 'Include raster pixel values (larger file; keeps rasters analysable after reopening)'),
    h('p', { class: 'hint' }, 'Saves layers, styles, labels, extent, basemap, bookmarks, AOI and processing history as a .gvproj.json file.')), {
    actions: [{ label: 'Cancel', run: (c) => c() }, {
      label: 'Save', primary: true, run: (c) => {
        c();
        state.project.name = nm.value.trim() || 'Untitled project';
        state.project.author = au.value.trim();
        const json = JSON.stringify(serializeProject({ includeRasterValues: withValues }));
        download(`${slug(state.project.name)}.gvproj.json`, json, 'application/json');
        try { localStorage.setItem('gv-last-project', json); } catch { /* quota: fine, file download succeeded */ }
        toast(`Project saved (${fmt(json.length / 1024 / 1024, 1)} MB).`, 'ok');
      },
    }],
  });
}

export async function openProjectFile() {
  const [file] = await pickFile('.json,.gvproj,.gvproj.json');
  if (!file) return;
  await runTask('Open project', async () => loadProject(JSON.parse(await readFileAs(file))));
}

export async function newProject() {
  if (state.layers.length && !(await confirmBox('New project', 'Remove all layers, bookmarks, AOI and history from the current session?'))) return;
  clearProject();
  state.project = { name: 'Untitled project', author: '', created: new Date().toISOString() };
  toast('New project started.', 'ok');
}

export function clearProject() {
  for (const l of [...state.layers]) removeLayer(l);
  state.bookmarks = [];
  state.history = [];
  state.results = [];
  setAOI(null);
  bus.emit('bookmarks');
  bus.emit('history');
}

export async function loadProject(p) {
  if (p?.format !== 'geovision-project') throw new Error('This file is not a GeoVision project.');
  clearProject();
  state.project = p.project || state.project;
  setBasemap(p.basemap || 'esri-imagery');
  const idMap = new Map();
  for (const l of p.layers || []) {
    let nl;
    if (l.kind === 'vector') {
      nl = addVectorLayer(l.geojson, l.name, l.meta);
      nl.style = l.style; nl.label = l.label;
      applyStyle(nl);
    } else if (l.kind === 'tiles') nl = addTileLayer({ name: l.name, tiles: l.tiles, meta: l.meta, maxzoom: l.meta?.maxzoom || 19, minzoom: l.meta?.minzoom || 0, bounds: l.meta?.bounds || null });
    else if (l.kind === 'hillshade') nl = addHillshadeLayer(l.name);
    else if (l.kind === 'raster') {
      const hasValues = !!l.bands;
      const bands = hasValues ? Object.fromEntries(Object.entries(l.bands).map(([k, v]) => [k, b64ToF32(v)])) : {};
      const render = hasValues ? l.render : { mode: 'image', url: l.image, prev: l.render };
      nl = addRasterLayer({ name: l.name, grid: l.grid, bands, render, meta: { ...l.meta, valuesLoaded: hasValues }, source: l.stac ? { type: 'stac', entry: l.stac } : null });
    }
    if (nl) { if (l.id) idMap.set(l.id, nl.id); nl.opacity = l.opacity ?? 1; applyOpacity(nl); if (l.visible === false) setVisible(nl, false); bus.emit('layer-restored', nl, l); }
  }
  state.bookmarks = p.bookmarks || [];
  state.history = p.history || [];
  if (p.aoi) setAOI(p.aoi);
  if (p.layout) restoreLayout(p.layout);
  if (p.dashboard) restoreDashboard(p.dashboard);
  if (p.geofences) restoreGeofences(p.geofences);
  if (p.story) restoreStory(p.story, idMap);
  if (p.timeline) restoreTimeline(p.timeline);
  if (p.models?.length) restoreModels(p.models);
  if (p.view) map.jumpTo(p.view);
  bus.emit('bookmarks');
  bus.emit('history');
  refreshTab();
  toast(`Opened project "${state.project.name}".`, 'ok');
}

export function projectProperties() {
  const nm = text(state.project.name);
  const au = text(state.project.author || '');
  openModal('Project properties', h('div', null, field('Name', nm), field('Author', au),
    h('p', { class: 'hint' }, `Created ${new Date(state.project.created).toLocaleString()} · ${state.layers.length} layer(s)`)), {
    actions: [{ label: 'Save', primary: true, run: (c) => { state.project.name = nm.value.trim() || state.project.name; state.project.author = au.value.trim(); c(); } }],
  });
}
