// Left sidebar: Layers (with legend + basemap gallery), Catalog, Bookmarks, History.
import { map, state, setBasemap } from './map.js';
import { DATA_CATALOG } from './config.js';
import { h, bus, toast, runTask, fmt } from './util.js';
import { btn, registerTab, refreshTab, prompt, confirmBox } from './ui.js';
import { openClipImagery } from './clipimg.js';
import {
  getLayer, setVisible, applyOpacity, moveLayer, removeLayer, zoomToLayer, duplicateLayer, legendItems, swatch, addTileLayer, addHillshadeLayer, syncOrder,
} from './layers.js';
import { loadGeoJSONUrl, exportDialog, importDialog, addServiceDialog } from './io.js';
import { renderBookmarks, renderHistory } from './project.js';
import { render3DTab } from './threed.js';
import { railTab } from './railway.js';
import { politicsTab } from './politics.js';
import { aisTab } from './ais.js';
import { openProperties } from './props.js';
import { openAttributeTable } from './attr.js';

// Data-type badges: a small drawing of the geometry / data model + a label.
const TYPE_GLYPH = {
  point: '<circle cx="6" cy="14" r="2.6"/><circle cx="13" cy="7" r="2.6"/><circle cx="17.5" cy="16" r="2.6"/>',
  line: '<path d="M3 17l5-8 5 5 8-9" fill="none"/>',
  polygon: '<path d="M4 8l7-4 9 5-3 11H6z"/>',
  mixed: '<circle cx="6" cy="6" r="2.4"/><path d="M3 20l5-6 4 3 4-6" fill="none"/><path d="M14 4h7v6h-7z"/>',
  raster: '<rect x="3" y="3" width="6" height="6"/><rect x="9" y="3" width="6" height="6" opacity=".55"/><rect x="15" y="3" width="6" height="6" opacity=".3"/><rect x="3" y="9" width="6" height="6" opacity=".55"/><rect x="9" y="9" width="6" height="6" opacity=".3"/><rect x="15" y="9" width="6" height="6" opacity=".75"/><rect x="3" y="15" width="6" height="6" opacity=".3"/><rect x="9" y="15" width="6" height="6" opacity=".75"/><rect x="15" y="15" width="6" height="6"/>',
  tiles: '<rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="3" width="8" height="8" rx="1" opacity=".6"/><rect x="3" y="13" width="8" height="8" rx="1" opacity=".6"/><rect x="13" y="13" width="8" height="8" rx="1"/>',
  terrain: '<path d="M2 20l7-11 4 6 3-4 6 9z"/>',
};
export function dataType(l) {
  if (l.kind === 'raster') { const nb = Object.keys(l.bands || {}).length || l.meta?.bands?.length || 0; return { key: 'raster', label: nb ? `Raster · ${nb} band${nb > 1 ? 's' : ''}` : (l.render?.mode === 'image' ? 'Raster · image' : 'Raster') }; }
  if (l.kind === 'tiles') return { key: 'tiles', label: l.meta?.kind?.includes('Wayback') ? 'Imagery tiles' : 'Web tiles' };
  if (l.kind === 'hillshade') return { key: 'terrain', label: 'Terrain' };
  const t = (l.meta?.geometryTypes || []).map((g) => (/Point/.test(g) ? 'point' : /Line/.test(g) ? 'line' : 'polygon'));
  const u = [...new Set(t)];
  const key = u.length === 1 ? u[0] : u.length ? 'mixed' : 'point';
  return { key, label: { point: 'Point', line: 'Line', polygon: 'Polygon', mixed: 'Mixed' }[key] };
}
function typeBadge(l) {
  const t = dataType(l);
  const n = l.kind === 'vector' ? ` · ${fmt(l.meta?.featureCount ?? 0, 0)}` : '';
  return h('span', { class: `type-badge t-${t.key}`, title: `${t.label}${n ? ` — ${l.meta?.featureCount} features` : ''}` },
    h('span', { class: 'tb-glyph', html: `<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">${TYPE_GLYPH[t.key]}</svg>` }));
}
function typeLine(l) {
  const t = dataType(l);
  return h('div', { class: `type-line t-${t.key}` }, h('span', { class: 'tl-chip' }, t.label), l.kind === 'vector' ? h('span', { class: 'muted' }, `${fmt(l.meta?.featureCount ?? 0, 0)} features`) : l.kind === 'raster' && l.grid ? h('span', { class: 'muted' }, `${l.grid.width}×${l.grid.height} px`) : null, l.meta?.acquisition ? h('span', { class: 'muted' }, String(l.meta.acquisition).slice(0, 10)) : null);
}
let dragId = null;
const LP = { select: false, sel: new Set(), filter: '', compact: false };

function layerRow(l) {
  const active = l.id === state.activeLayerId;
  const opacity = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: l.opacity, 'aria-label': `Opacity of ${l.name}`, oninput: (e) => { l.opacity = +e.target.value; applyOpacity(l); } });
  const legend = legendItems(l);
  const el = h('li', {
    class: `layer-item ${active ? 'active' : ''} ${l.visible ? '' : 'off'} ${LP.sel.has(l.id) ? 'picked' : ''}`, draggable: 'true',
    ondragstart: (e) => { dragId = l.id; e.dataTransfer.effectAllowed = 'move'; el.classList.add('dragging'); },
    ondragend: () => { dragId = null; el.classList.remove('dragging'); },
    ondragover: (e) => { e.preventDefault(); el.classList.add('drop'); },
    ondragleave: () => el.classList.remove('drop'),
    ondrop: (e) => {
      e.preventDefault(); el.classList.remove('drop');
      const src = getLayer(dragId); if (!src || src === l) return;
      state.layers.splice(state.layers.indexOf(src), 1);
      state.layers.splice(state.layers.indexOf(l), 0, src);
      syncOrder(); bus.emit('layers');
    },
  },
  h('div', { class: 'layer-main' },
    LP.select ? h('input', { type: 'checkbox', class: 'sel-box', checked: LP.sel.has(l.id), title: 'Select for bulk actions', 'aria-label': `Select ${l.name}`, onchange: (e) => { if (e.target.checked) LP.sel.add(l.id); else LP.sel.delete(l.id); refreshTab('layers'); } }) : null,
    h('label', { class: 'vis-toggle', title: l.visible ? 'Hide layer' : 'Show layer' }, h('input', { type: 'checkbox', checked: l.visible, 'aria-label': `Show ${l.name}`, onchange: (e) => setVisible(l, e.target.checked) }), h('span', { class: 'vis-eye', 'aria-hidden': 'true' })),
    typeBadge(l),
    h('button', { class: 'layer-name', type: 'button', title: `${l.name} — click to select, double-click for properties`,
      onclick: () => { state.activeLayerId = l.id; bus.emit('layers'); }, ondblclick: () => openProperties(l.id) }, h('span', { class: 'ln-name' }, l.name), typeLine(l)),
    h('button', { class: 'icon-btn small', type: 'button', 'aria-label': 'Layer menu', onclick: (e) => layerMenu(e, l) }, '⋯')),
  active ? h('div', { class: 'layer-extra' },
    h('label', { class: 'small muted row' }, 'Opacity', opacity),
    h('div', { class: 'row wrap' },
      btn('Zoom', () => zoomToLayer(l), 'btn tiny'),
      btn('Style', () => openProperties(l.id, 'style'), 'btn tiny'),
      l.kind === 'vector' ? btn('Table', () => openAttributeTable(l.id), 'btn tiny') : null,
      btn('▲', () => moveLayer(l, -1), 'btn tiny', { 'aria-label': 'Move up' }),
      btn('▼', () => moveLayer(l, 1), 'btn tiny', { 'aria-label': 'Move down' }))) : null,
  legend.length && l.visible && !LP.compact ? h('ul', { class: 'legend compact' }, legend.slice(0, 12).map((it) => h('li', null, swatch(it),
    it.ramp ? h('span', { class: 'mono tiny' }, `${fmt(it.min, 2)} … ${fmt(it.max, 2)} ${it.unit || ''}`) : h('span', { class: 'small' }, it.label))),
  legend.length > 12 ? h('li', { class: 'tiny muted' }, `+${legend.length - 12} more`) : null) : null);
  return el;
}

function layerMenu(e, l) {
  e.stopPropagation();
  document.querySelector('.ctx-menu')?.remove();
  const r = e.currentTarget.getBoundingClientRect();
  const close = () => { m.remove(); document.removeEventListener('click', close); };
  const item = (label, fn, cls = 'menu-item') => btn(label, () => { close(); fn(); }, cls);
  const m = h('div', { class: 'ctx-menu', role: 'menu', style: { left: `${Math.min(r.left, innerWidth - 200)}px`, top: `${r.bottom + 2}px` } },
    item('Zoom to layer', () => zoomToLayer(l)),
    item('Properties / style…', () => openProperties(l.id)),
    l.kind === 'vector' ? item('Attribute table', () => openAttributeTable(l.id)) : null,
    item('Rename…', async () => { const n = await prompt('Rename layer', 'Name', l.name); if (n) { l.name = n.trim() || l.name; bus.emit('layers'); } }),
    l.kind === 'vector' || l.kind === 'raster' ? item('Duplicate', () => duplicateLayer(l)) : null,
    l.kind === 'vector' || l.kind === 'raster' ? item('Export…', () => exportDialog(l.id)) : null,
    l.kind === 'tiles' || l.kind === 'raster' ? item('Clip / mask to AOI or features…', () => openClipImagery({ src: `ly:${l.id}` })) : null,
    item('Move to top', () => moveLayer(l, -state.layers.indexOf(l))),
    item('Remove', () => removeLayer(l), 'menu-item danger'));
  document.body.append(m);
  setTimeout(() => document.addEventListener('click', close), 0);
}


function bulkBar() {
  const all = state.layers;
  const nVis = all.filter((l) => l.visible).length;
  const master = h('input', { type: 'checkbox', 'aria-label': 'Show / hide all layers', title: nVis === all.length ? 'Hide all layers' : 'Show all layers', checked: nVis === all.length && all.length > 0 });
  master.indeterminate = nVis > 0 && nVis < all.length;
  master.addEventListener('change', () => { const on = master.checked; for (const l of all) if (l.visible !== on) setVisible(l, on); });
  const sel = [...LP.sel].map(getLayer).filter(Boolean);
  const bulk = (fn) => { sel.forEach(fn); bus.emit('layers'); };
  const more = (e) => {
    e.stopPropagation();
    document.querySelector('.ctx-menu')?.remove();
    const r = e.currentTarget.getBoundingClientRect();
    const close = () => { m.remove(); document.removeEventListener('click', close); };
    const it = (label, fn, cls = 'menu-item') => btn(label, () => { close(); fn(); }, cls);
    const m = h('div', { class: 'ctx-menu', role: 'menu', style: { left: `${Math.min(r.left, innerWidth - 240)}px`, top: `${r.bottom + 2}px` } },
      it('Show all layers', () => all.forEach((l) => setVisible(l, true))),
      it('Hide all layers', () => all.forEach((l) => setVisible(l, false))),
      it('Invert visibility', () => all.forEach((l) => setVisible(l, !l.visible))),
      it(LP.compact ? 'Show legends' : 'Hide legends (compact list)', () => { LP.compact = !LP.compact; refreshTab('layers'); }),
      h('div', { class: 'menu-sep' }),
      it('Remove unchecked (hidden) layers…', async () => { const v = all.filter((l) => !l.visible); if (!v.length) return toast('No hidden layers.', 'info'); if (await confirmBox('Remove layers', `Remove ${v.length} hidden layer(s)?`)) v.forEach(removeLayer); }, 'menu-item danger'),
      it('Remove checked (visible) layers…', async () => { const v = all.filter((l) => l.visible); if (!v.length) return toast('No visible layers.', 'info'); if (await confirmBox('Remove layers', `Remove ${v.length} visible layer(s)?`)) v.forEach(removeLayer); }, 'menu-item danger'),
      it('Remove all layers…', async () => { if (await confirmBox('Remove all layers', `Remove all ${all.length} layers from the map?`)) [...all].forEach(removeLayer); }, 'menu-item danger'));
    document.body.append(m);
    setTimeout(() => document.addEventListener('click', close), 0);
  };
  return h('div', { class: 'layer-bulk' },
    h('div', { class: 'lb-row' },
      h('label', { class: 'lb-master', title: 'Show / hide all' }, master, h('span', { class: 'small' }, `${nVis}/${all.length} visible`)),
      h('span', { class: 'grow' }),
      all.length > 4 ? h('input', { type: 'search', class: 'lb-filter', placeholder: 'Filter layers…', value: LP.filter, 'aria-label': 'Filter layers', oninput: (e) => { LP.filter = e.target.value; const q = LP.filter.toLowerCase(); document.querySelectorAll('.layer-list .layer-item').forEach((li) => { li.hidden = q && !li.dataset.name.toLowerCase().includes(q); }); } }) : null,
      btn(LP.select ? 'Done' : 'Select', () => { LP.select = !LP.select; if (!LP.select) LP.sel.clear(); refreshTab('layers'); }, `btn tiny ${LP.select ? 'primary' : ''}`, { title: 'Select several layers for bulk actions' }),
      h('button', { type: 'button', class: 'icon-btn small', 'aria-label': 'More layer actions', title: 'More layer actions', onclick: more }, '⋯')),
    LP.select ? h('div', { class: 'lb-row lb-actions' },
      h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: sel.length === all.length && all.length > 0, onchange: (e) => { LP.sel = new Set(e.target.checked ? all.map((l) => l.id) : []); refreshTab('layers'); } }), `${sel.length} selected`),
      btn('Show', () => bulk((l) => setVisible(l, true)), 'btn tiny', { disabled: !sel.length }),
      btn('Hide', () => bulk((l) => setVisible(l, false)), 'btn tiny', { disabled: !sel.length }),
      btn('Zoom', () => { const bb = sel.map((l) => (l.kind === 'vector' ? l.meta.bbox : null)).filter(Boolean); if (bb.length) zoomToLayer({ kind: 'vector', meta: { bbox: [Math.min(...bb.map((b) => b[0])), Math.min(...bb.map((b) => b[1])), Math.max(...bb.map((b) => b[2])), Math.max(...bb.map((b) => b[3]))] } }); else if (sel[0]) zoomToLayer(sel[0]); }, 'btn tiny', { disabled: !sel.length }),
      btn('Remove', async () => { if (!sel.length) return; if (await confirmBox('Remove layers', `Remove ${sel.length} selected layer(s)?`)) { sel.forEach(removeLayer); LP.sel.clear(); refreshTab('layers'); } }, 'btn tiny danger', { disabled: !sel.length })) : null);
}

function layersTab() {
  for (const id of LP.sel) if (!getLayer(id)) LP.sel.delete(id);
  const q = LP.filter.toLowerCase();
  return h('div', null,
    h('div', { class: 'row pad-x wrap' },
      btn('+ Add data', importDialog, 'btn small primary'),
      btn('Add service', addServiceDialog, 'btn small')),
    state.layers.length ? bulkBar() : null,
    state.layers.length
      ? h('ul', { class: `layer-list ${LP.select ? 'selecting' : ''}`, 'aria-label': 'Layers (top is drawn above)' }, state.layers.map((l) => { const li = layerRow(l); li.dataset.name = l.name; if (q && !l.name.toLowerCase().includes(q)) li.hidden = true; return li; }))
      : h('div', { class: 'empty pad' }, h('p', null, 'No layers yet.'), h('p', { class: 'small' }, 'Drag & drop GeoJSON, Shapefile (.zip), KML, GPX, CSV or GeoTIFF onto the map, or open the Catalog tab for ready-to-use data.')));
}

function catalogTab() {
  const groups = {};
  for (const d of DATA_CATALOG) (groups[d.group] ??= []).push(d);
  const date = h('input', { type: 'date', value: new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10), 'aria-label': 'Imagery date' });
  const add = (d) => runTask(`Add ${d.name}`, async () => {
    if (d.type === 'geojson') return loadGeoJSONUrl(d.url, d.name, { source: d.source });
    if (d.type === 'hillshade') return addHillshadeLayer(d.name);
    const url = d.dated ? d.url.replace('{date}', date.value) : d.url;
    return addTileLayer({ name: d.dated ? `${d.name} ${date.value}` : d.name, tiles: [url], attribution: d.source, maxzoom: d.maxzoom || 19, meta: { source: d.source, kind: d.type.toUpperCase() } });
  });
  return h('div', { class: 'catalog' },
    h('p', { class: 'small muted pad-x' }, 'Open data layers. Satellite scenes for analysis: Imagery → Earth Observation search.'),
    Object.entries(groups).map(([g, items]) => h('div', null, h('h3', { class: 'side-h' }, g),
      g === 'Satellite' || g === 'Climate' ? h('label', { class: 'small row pad-x' }, 'Date', date) : null,
      h('ul', { class: 'cat-list' }, items.map((d) => h('li', null,
        h('div', null, h('b', { class: 'small' }, d.name), h('div', { class: 'tiny muted' }, d.source)),
        btn('Add', () => add(d), 'btn tiny')))))));
}

function resultsTab() {
  if (!state.results.length) return h('div', { class: 'empty pad' }, 'Analysis results (statistics, time series, zonal tables, accuracy) are collected here and in the report.');
  return h('div', null, h('ul', { class: 'hist' }, state.results.slice().reverse().map((r) => h('li', { class: 'hist-item' },
    h('b', { class: 'small' }, r.title), h('div', { class: 'tiny muted' }, `${r.kind} · ${new Date(r.date).toLocaleString()}`),
    h('div', { class: 'row' }, r.layerId && getLayer(r.layerId) ? btn('Zoom', () => zoomToLayer(getLayer(r.layerId)), 'link-btn') : null,
      btn('Remove', () => { state.results = state.results.filter((x) => x !== r); bus.emit('results'); }, 'link-btn'))))));
}

export function initPanels() {
  const I = (d) => `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  registerTab('layers', 'Layers', layersTab, I('<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>'));
  registerTab('catalog', 'Catalog', catalogTab, I('<path d="M4 5h6v14H4zM14 5h6v14h-6z"/><path d="M6 9h2M16 9h2"/>'));
  registerTab('railway', 'Rail', railTab, I('<rect x="6" y="3" width="12" height="13" rx="3"/><path d="M6 10h12M9 16l-3 5M15 16l3 5M8 19h8"/><circle cx="9" cy="13" r=".8" fill="currentColor"/><circle cx="15" cy="13" r=".8" fill="currentColor"/>'));
  registerTab('politics', 'Politics', politicsTab, I('<path d="M4 20h16"/><path d="M6 20V10h12v10"/><path d="M9 10V5.5l3-2 3 2V10"/><path d="M9 14h6M9 17h6"/>'));
  registerTab('ais', 'Ships', aisTab, I('<path d="M3 17c2 1.6 4 1.6 6 0 2 1.6 4 1.6 6 0 2 1.6 4 1.6 6 0"/><path d="M5 14l1.5-5h11L19 14"/><path d="M9 9V5h5l1 4"/><path d="M12 3v2"/>'));
  registerTab('3d', '3D', render3DTab, I('<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/>'));
  registerTab('bookmarks', 'Places', renderBookmarks, I('<path d="M6 3h12v18l-6-4-6 4z"/>'));
  registerTab('results', 'Results', resultsTab, I('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'));
  registerTab('history', 'History', renderHistory, I('<path d="M3 12a9 9 0 109-9 9.5 9.5 0 00-6.7 2.8L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>'));
  bus.on('terrain', () => refreshTab('3d'));
  bus.on('layers', () => refreshTab('layers'));
  bus.on('style', () => refreshTab('layers'));
  bus.on('basemap', () => refreshTab('layers'));
  bus.on('bookmarks', () => refreshTab('bookmarks'));
  bus.on('history', () => refreshTab('history'));
  bus.on('results', () => refreshTab('results'));
}
export { toast };
