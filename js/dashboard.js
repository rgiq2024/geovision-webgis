// Dashboard builder: a 12-column grid of widgets (KPI, chart, live map,
// table, text) computed from layer attributes. Widgets are dragged and
// resized in edit mode, filter together by All / Map extent / Selection, and
// clicking a chart mark, table row or map feature selects features everywhere.
import { installImageProvider } from './symbols.js';
import { APP } from './config.js';
import { map, state } from './map.js';
import { h, bus, toast, fmt, uid, download, slug, debounce, escapeHtml, setKids } from './util.js';
import { openModal, field, select, btn, row, num, text, confirmBox } from './ui.js';
import { getLayer, vectorLayers, fieldsOf, setSelection } from './layers.js';
import { CHART_TYPES, AGGS, stat, chartData, buildOption, bestCategoryField } from './chartkit.js';
import { selectFromMark, TYPE_ICON } from './graphs.js';
import { svg, P } from './icons.js';
import { ensureQR, qrDataURL, mapViewURL, publicBase } from './qr.js';

const COLS = 12, ROW_H = 78, GAP = 12;
const D = { title: 'GeoVision Dashboard', filter: 'all', edit: false, widgets: null };
export const dashboardState = () => (D.widgets ? { title: D.title, filter: D.filter, widgets: D.widgets } : null);
export function restoreDashboard(s) { if (s?.widgets) Object.assign(D, { title: s.title, filter: s.filter || 'all', widgets: s.widgets }); }

const WTYPES = {
  kpi: { label: 'KPI card', icon: 'kpi', size: [3, 2] },
  chart: { label: 'Chart', icon: 'chart', size: [6, 4] },
  map: { label: 'Map', icon: 'mapIcon', size: [6, 5] },
  table: { label: 'Table', icon: 'table', size: [6, 4] },
  text: { label: 'Text', icon: 'text', size: [4, 2] },
  qr: { label: 'QR code', icon: 'qr', size: [2, 4] },
};
const numericFields = (l) => (l ? fieldsOf(l).filter((f) => l.geojson.features.some((x) => typeof x.properties[f] === 'number')) : []);
const catFields = (l) => (l ? fieldsOf(l).filter((f) => !numericFields(l).includes(f)) : []);

function defaultWidgets() {
  const vl = vectorLayers();
  const l = vl.find((x) => x.id === state.activeLayerId) || vl.find((x) => numericFields(x).length) || vl[0];
  const nums = numericFields(l), c1 = l ? bestCategoryField(l) : '', c2 = l ? bestCategoryField(l, [c1]) : '';
  const cats = [c1, c2].filter(Boolean);
  const w = [];
  const add = (type, x, y, ww, hh, cfg) => w.push({ id: uid('w'), type, x, y, w: ww, h: hh, cfg });
  add('text', 0, 0, 12, 1, { text: `# ${l ? l.name : 'Dashboard'}\nLive statistics — use the filter above to follow the map extent or selection.`, size: 13 });
  if (l) {
    add('kpi', 0, 1, 3, 2, { layer: l.id, stat: 'count', field: '', label: 'Features', decimals: 0 });
    if (nums[0]) add('kpi', 3, 1, 3, 2, { layer: l.id, stat: 'sum', field: nums[0], label: `Total ${nums[0]}`, decimals: 0 });
    if (nums[0]) add('kpi', 0, 3, 3, 2, { layer: l.id, stat: 'mean', field: nums[0], label: `Average ${nums[0]}`, decimals: 1 });
    if (nums[0]) add('kpi', 3, 3, 3, 2, { layer: l.id, stat: 'max', field: nums[0], label: `Largest ${nums[0]}`, decimals: 0 });
    add('map', 6, 1, 6, 6, {});
    add('chart', 0, 5, 6, 4, { layer: l.id, type: cats[0] ? 'bar' : 'histogram', x: cats[0] || nums[0], y: nums[0] || '', agg: cats[0] && nums[0] ? 'sum' : 'count', topN: 8, sort: 'value-desc', labels: true, title: '' });
    add('table', 6, 7, 6, 4, { layer: l.id, fields: fieldsOf(l).slice(0, 4), sort: nums[0] || '', desc: true, limit: 10 });
    if (cats[1] || cats[0]) add('chart', 0, 9, 6, 4, { layer: l.id, type: 'donut', x: cats[1] || cats[0], y: '', agg: 'count', topN: 6, title: '' });
  }
  return w;
}

// ------------------------------------------------------------------ feature scope (dashboard-wide)
let dmap = null;
function inScope(l) {
  let feats = l.geojson.features;
  if (D.filter === 'selection') {
    const sel = state.selection.layerId === l.id ? state.selection.ids : null;
    feats = sel && sel.size ? feats.filter((f) => sel.has(f.properties._fid)) : feats;
  } else if (D.filter === 'extent') {
    const b = (dmap || map).getBounds();
    const bb = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
    feats = feats.filter((f) => { try { const fb = turf.bbox(f); return !(fb[2] < bb[0] || fb[0] > bb[2] || fb[3] < bb[1] || fb[1] > bb[3]); } catch { return false; } });
  }
  return feats;
}
const scopeNote = (l, feats) => `${fmt(feats.length, 0)} of ${fmt(l.geojson.features.length, 0)} · ${D.filter === 'all' ? 'all features' : D.filter === 'extent' ? 'in map extent' : state.selection.layerId === l.id && state.selection.ids.size ? 'selected' : 'no selection → all'}`;

// ------------------------------------------------------------------ widget renderers
const charts = new Map();
function kpiValue(w) {
  const l = getLayer(w.cfg.layer);
  if (!l) return { v: NaN, note: 'Layer removed' };
  const feats = inScope(l);
  const v = w.cfg.stat === 'count' ? feats.length : stat(feats.map((f) => (typeof f.properties[w.cfg.field] === 'number' ? f.properties[w.cfg.field] : Number(f.properties[w.cfg.field]))), w.cfg.stat);
  return { v, note: scopeNote(l, feats) };
}
function renderKPI(w, body) {
  const { v, note } = kpiValue(w);
  const c = w.cfg;
  const pct = c.target ? Math.max(0, Math.min(100, (v / c.target) * 100)) : null;
  setKids(body, h('div', { class: 'db-kpi' },
    h('div', { class: 'db-kpi-label' }, c.label || AGGS.find((a) => a.value === c.stat)?.label),
    h('div', { class: 'db-kpi-value' }, `${c.prefix || ''}${Number.isFinite(v) ? v.toLocaleString(undefined, { maximumFractionDigits: c.decimals ?? 1, minimumFractionDigits: c.decimals ?? 0 }) : '—'}${c.suffix || ''}`),
    pct != null ? h('div', { class: 'db-kpi-bar', title: `${fmt(pct, 0)}% of target ${fmt(c.target)}` }, h('span', { style: { width: `${pct}%` } })) : null,
    h('div', { class: 'db-kpi-note' }, pct != null ? `${fmt(pct, 0)}% of target ${fmt(c.target)} · ${note}` : note)));
}
function renderChart(w, body) {
  const l = getLayer(w.cfg.layer);
  if (!l) return setKids(body, h('p', { class: 'muted pad' }, 'Layer removed — configure this widget.'));
  const s = { ...w.cfg, title: '' };
  const feats = inScope(l);
  const data = feats.length ? chartData(s, feats) : null;
  let c = charts.get(w.id);
  if (!data) { c?.dispose(); charts.delete(w.id); setKids(body, h('p', { class: 'muted pad small' }, 'No data for this chart.')); return; }
  if (!c || c.isDisposed() || !body.contains(c.getDom())) {
    setKids(body);
    const el = h('div', { class: 'db-chart' });
    body.append(el);
    c = echarts.init(el, null, { renderer: 'canvas' });
    new ResizeObserver(() => !c.isDisposed() && c.resize()).observe(el);
    charts.set(w.id, c);
    c.on('click', (p) => selectFromMark(l, { ...s, scope: D.filter === 'selection' ? 'all' : D.filter }, c._gvData, p));
  }
  c._gvData = data;
  c.setOption(buildOption(s, data), true);
}
function renderTable(w, body) {
  const l = getLayer(w.cfg.layer);
  if (!l) return setKids(body, h('p', { class: 'muted pad' }, 'Layer removed — configure this widget.'));
  const c = w.cfg;
  let feats = inScope(l).slice();
  if (c.sort) feats.sort((a, b) => { const x = a.properties[c.sort], y = b.properties[c.sort]; const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''), undefined, { numeric: true }); return c.desc ? -r : r; });
  feats = feats.slice(0, c.limit || 10);
  const fields = (c.fields || []).filter((f) => fieldsOf(l).includes(f));
  const sel = state.selection.layerId === l.id ? state.selection.ids : new Set();
  setKids(body, h('div', { class: 'db-table-wrap' }, h('table', { class: 'data-table db-table' },
    h('thead', null, h('tr', null, fields.map((f) => h('th', null, f)))),
    h('tbody', null, feats.map((f) => h('tr', { class: sel.has(f.properties._fid) ? 'sel' : '', onclick: () => { setSelection(l.id, [f.properties._fid]); try { (dmap || map).fitBounds(turf.bbox(f), { padding: 60, maxZoom: 14, duration: 500 }); } catch { /* */ } } },
      fields.map((k) => { const v = f.properties[k]; return h('td', { class: typeof v === 'number' ? 'num' : '' }, v == null ? '—' : typeof v === 'number' ? fmt(v, 2) : String(v)); })))))));
}
function renderText(w, body) {
  const lines = String(w.cfg.text || '').split('\n');
  setKids(body, h('div', { class: 'db-text', style: { fontSize: `${w.cfg.size || 13}px`, textAlign: w.cfg.align || 'left' } }, lines.map((ln) => {
    const m = /^(#{1,3})\s+(.*)$/.exec(ln);
    const inline = (t) => escapeHtml(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\{(\w+)\}/g, (m0, k) => ({ date: new Date().toLocaleDateString(), creator: `${APP.creator}, ${APP.creatorTitle}` }[k] ?? m0));
    return m ? h(`h${m[1].length + 1}`, { html: inline(m[2]) }) : h('p', { html: inline(ln) || '&nbsp;' });
  })));
}
function renderMap(w, body) {
  if (dmap && body.contains(dmap.getContainer())) { dmap.resize(); return; }
  dmap?.remove();
  const el = h('div', { class: 'db-map' });
  setKids(body, el);
  const style = map.getStyle();
  style.layers = style.layers.filter((l) => !/^ov-(sketch|measure)/.test(l.id));
  dmap = new maplibregl.Map({ container: el, style, center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch(), attributionControl: { compact: true }, preserveDrawingBuffer: true });
  installImageProvider(dmap);
  dmap.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
  dmap.on('moveend', () => { if (D.filter === 'extent') refreshData(); });
  dmap.on('click', (e) => {
    const ids = vectorLayers().filter((l) => l.visible).flatMap((l) => [`${l.id}-icon`, `${l.id}-circle`, `${l.id}-fill`, `${l.id}-line`]).filter((id) => dmap.getLayer(id));
    const hits = ids.length ? dmap.queryRenderedFeatures([[e.point.x - 4, e.point.y - 4], [e.point.x + 4, e.point.y + 4]], { layers: ids }) : [];
    if (!hits.length) return;
    const lid = hits[0].layer.id.replace(/-(circle|line|fill)$/, '');
    setSelection(lid, [hits[0].properties._fid], e.originalEvent.shiftKey);
  });
  dmap.on('load', syncMapSelection);
}
function syncMapSelection() {
  if (!dmap?.isStyleLoaded()) return;
  for (const l of vectorLayers()) for (const s of ['hl-fill', 'hl-line', 'hl-circle']) {
    const id = `${l.id}-${s}`;
    if (dmap.getLayer(id) && map.getLayer(id)) dmap.setFilter(id, map.getFilter(id));
  }
}
function renderQR(w, body) {
  const c = w.cfg, url = c.url || mapViewURL(publicBase());
  ensureQR().then(() => setKids(body, h('div', { class: 'db-qr' }, h('img', { src: qrDataURL(url, { size: 480, logo: true }), alt: 'QR code' }), c.caption ? h('small', null, c.caption) : null))).catch((e) => setKids(body, h('p', { class: 'muted small' }, `QR code unavailable: ${e.message}`)));
}
const RENDER = { kpi: renderKPI, chart: renderChart, table: renderTable, text: renderText, map: renderMap, qr: renderQR };

// ------------------------------------------------------------------ layout helpers
const overlaps = (a, b) => a !== b && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export function resolveLayout(widgets, moved) {
  // push anything overlapping the moved widget downwards, then float everything up
  const order = [moved, ...widgets.filter((w) => w !== moved).sort((a, b) => a.y - b.y || a.x - b.x)];
  const placed = [];
  for (const w of order) {
    if (w !== moved) { w.y = 0; while (placed.some((p) => overlaps(w, p))) w.y++; }
    placed.push(w);
  }
  return widgets;
}

// ------------------------------------------------------------------ shell
let shell = null, grid = null;
const refreshData = debounce(() => { if (!shell) return; for (const w of D.widgets) if (w.type !== 'map' && w.type !== 'text') paintWidget(w); syncMapSelection(); }, 150);
bus.on('selection', () => { if (shell) refreshData(); });
bus.on('data', () => { if (shell) refreshData(); });
bus.on('theme', () => { if (shell) refreshData(); });
bus.on('dashboard-add', ({ type, cfg }) => {
  if (!D.widgets) D.widgets = defaultWidgets();
  const [w, hh] = WTYPES[type].size;
  const maxY = D.widgets.reduce((m, x) => Math.max(m, x.y + x.h), 0);
  D.widgets.push({ id: uid('w'), type, x: 0, y: maxY, w, h: hh, cfg: { ...cfg, title: '' } });
  if (shell) layoutGrid();
});

function paintWidget(w) {
  const el = grid?.querySelector(`[data-wid="${w.id}"] .db-w-body`);
  if (!el) return;
  try { RENDER[w.type](w, el); } catch (e) { setKids(el, h('p', { class: 'muted pad small' }, `Widget error: ${e.message}`)); }
}
function widgetTitle(w) {
  const c = w.cfg, l = getLayer(c.layer);
  if (w.type === 'chart') return c.title || `${CHART_TYPES.find((t) => t.value === c.type)?.label.replace(/ \(.+\)/, '')} · ${c.agg && c.agg !== 'count' && c.type !== 'histogram' ? `${c.agg} of ${c.y} by ` : ''}${c.x}${l ? ` — ${l.name}` : ''}`;
  if (w.type === 'table') return c.title || `Top ${c.limit || 10}${c.sort ? ` by ${c.sort}` : ''}${l ? ` — ${l.name}` : ''}`;
  if (w.type === 'map') return c.title || 'Map';
  return c.title || '';
}
function layoutGrid() {
  const rows = D.widgets.reduce((m, w) => Math.max(m, w.y + w.h), 1);
  grid.style.gridTemplateRows = `repeat(${rows + (D.edit ? 2 : 0)}, ${ROW_H}px)`;
  const existing = new Map([...grid.children].map((c) => [c.dataset.wid, c]));
  for (const w of D.widgets) {
    let el = existing.get(w.id);
    existing.delete(w.id);
    if (!el) { el = buildWidget(w); grid.append(el); requestAnimationFrame(() => paintWidget(w)); }
    el.style.gridColumn = `${w.x + 1} / span ${w.w}`;
    el.style.gridRow = `${w.y + 1} / span ${w.h}`;
    const t = el.querySelector('.db-w-title');
    if (t) t.textContent = widgetTitle(w);
  }
  for (const [id, el] of existing) { charts.get(id)?.dispose(); charts.delete(id); if (el.contains(dmap?.getContainer())) { dmap.remove(); dmap = null; } el.remove(); }
  grid.classList.toggle('editing', D.edit);
  setTimeout(() => { for (const c of charts.values()) if (!c.isDisposed()) c.resize(); dmap?.resize(); }, 30);
}
function buildWidget(w) {
  const el = h('section', { class: `db-w db-${w.type}-w`, 'data-wid': w.id },
    h('header', { class: 'db-w-head', onpointerdown: (e) => startDrag(e, w, 'move') },
      h('span', { class: 'db-w-title' }, widgetTitle(w)),
      h('span', { class: 'db-w-tools' },
        btn(h('span', { html: svg(P.settings, 14) }), () => configure(w), 'icon-btn small', { 'aria-label': 'Configure widget', title: 'Configure' }),
        btn(h('span', { html: svg(P.plus, 14) }), () => { const c = { ...JSON.parse(JSON.stringify(w)), id: uid('w'), y: w.y + w.h }; if (c.type === 'map' && D.widgets.some((x) => x.type === 'map')) return toast('One map widget per dashboard.', 'info'); D.widgets.push(c); resolveLayout(D.widgets, c); layoutGrid(); }, 'icon-btn small', { 'aria-label': 'Duplicate widget', title: 'Duplicate' }),
        btn('✕', () => { D.widgets = D.widgets.filter((x) => x !== w); layoutGrid(); }, 'icon-btn small', { 'aria-label': 'Remove widget', title: 'Remove' }))),
    h('div', { class: 'db-w-body' }),
    h('span', { class: 'db-resize', title: 'Resize', onpointerdown: (e) => startDrag(e, w, 'resize') }));
  return el;
}
function startDrag(e, w, mode) {
  if (!D.edit || e.button !== 0 || e.target.closest('button')) return;
  e.preventDefault();
  const r = grid.getBoundingClientRect();
  const colW = (r.width - GAP * (COLS - 1)) / COLS;
  const start = { x: e.clientX, y: e.clientY, w: { ...w } };
  const el = grid.querySelector(`[data-wid="${w.id}"]`);
  el.classList.add('dragging');
  const move = (m) => {
    const dc = Math.round((m.clientX - start.x) / (colW + GAP)), dr = Math.round((m.clientY - start.y) / (ROW_H + GAP));
    if (mode === 'move') { w.x = Math.max(0, Math.min(COLS - w.w, start.w.x + dc)); w.y = Math.max(0, start.w.y + dr); }
    else { w.w = Math.max(2, Math.min(COLS - w.x, start.w.w + dc)); w.h = Math.max(1, start.w.h + dr); }
    el.style.gridColumn = `${w.x + 1} / span ${w.w}`;
    el.style.gridRow = `${w.y + 1} / span ${w.h}`;
    const rows = Math.max(...D.widgets.map((x) => x.y + x.h)) + 2;
    grid.style.gridTemplateRows = `repeat(${rows}, ${ROW_H}px)`;
  };
  const up = () => {
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
    el.classList.remove('dragging');
    resolveLayout(D.widgets, w);
    layoutGrid();
    if (mode === 'resize') setTimeout(() => paintWidget(w), 60);
  };
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
}

// ------------------------------------------------------------------ widget configuration
function configure(w, isNew = false) {
  const c = JSON.parse(JSON.stringify(w.cfg));
  const vl = vectorLayers();
  const body = h('div');
  const draw = () => {
    if (w.type !== 'text' && w.type !== 'map' && w.type !== 'qr' && !getLayer(c.layer)) c.layer = (vl.find((l) => l.id === state.activeLayerId) || vl[0])?.id;
    const l = getLayer(c.layer), nums = numericFields(l), fields = l ? fieldsOf(l) : [];
    const layerSel = field('Layer', select(vl.map((x) => ({ value: x.id, label: x.name })), c.layer, (v) => { c.layer = v; draw(); }));
    const title = field('Widget title', text(c.title || '', { placeholder: 'Automatic', oninput: (e) => { c.title = e.target.value; } }));
    let f = [];
    if (w.type === 'kpi') {
      f = [layerSel,
        row(field('Statistic', select(AGGS, c.stat, (v) => { c.stat = v; draw(); })), c.stat !== 'count' ? field('Field', select(nums, c.field, (v) => { c.field = v; })) : null),
        field('Label', text(c.label || '', { oninput: (e) => { c.label = e.target.value; } })),
        row(field('Prefix', text(c.prefix || '', { oninput: (e) => { c.prefix = e.target.value; } })), field('Suffix', text(c.suffix || '', { oninput: (e) => { c.suffix = e.target.value; } })), field('Decimals', num(c.decimals ?? 0, { min: 0, max: 6, onchange: (e) => { c.decimals = +e.target.value; } }))),
        field('Target (optional)', num(c.target ?? '', { placeholder: 'e.g. 1000000', onchange: (e) => { c.target = e.target.value === '' ? null : +e.target.value; } }), 'Shows a progress bar towards the target.')];
      if (c.stat !== 'count' && !nums.includes(c.field)) c.field = nums[0] || '';
    } else if (w.type === 'chart') {
      const needs = CHART_TYPES.find((t) => t.value === c.type)?.needs || 'category';
      if (needs === 'category' && !fields.includes(c.x)) c.x = fields.find((x) => !nums.includes(x)) || fields[0];
      if (needs !== 'category' && !nums.includes(c.x)) c.x = nums[0];
      if ((needs === 'xy' || c.agg !== 'count') && !nums.includes(c.y)) c.y = nums.find((x) => x !== c.x) || nums[0];
      f = [title, layerSel,
        field('Chart type', h('div', { class: 'chart-types' }, CHART_TYPES.map((t) => h('button', { type: 'button', class: `chart-type ${c.type === t.value ? 'active' : ''}`, title: t.label, onclick: () => { c.type = t.value; draw(); } }, h('span', { html: TYPE_ICON[t.value] }), h('small', null, t.label.replace(/ \(.+\)/, '')))))),
        needs === 'category' ? [field('Category', select(fields, c.x, (v) => { c.x = v; })),
          row(field('Value', select(AGGS, c.agg || 'count', (v) => { c.agg = v; draw(); })), c.agg && c.agg !== 'count' ? field('of field', select(nums, c.y, (v) => { c.y = v; })) : null),
          row(field('Series', select([{ value: '', label: '(none)' }, ...fields.filter((x) => x !== c.x)], c.groupBy || '', (v) => { c.groupBy = v; })), field('Top N', num(c.topN || 10, { min: 2, max: 40, onchange: (e) => { c.topN = +e.target.value; } })))] : null,
        needs === 'numeric' ? field('Numeric field', select(nums, c.x, (v) => { c.x = v; })) : null,
        needs === 'xy' ? row(field('X', select(nums, c.x, (v) => { c.x = v; })), field('Y', select(nums, c.y, (v) => { c.y = v; }))) : null,
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!c.labels, onchange: (e) => { c.labels = e.target.checked; } }), 'Value labels')];
    } else if (w.type === 'table') {
      c.fields = (c.fields || []).filter((x) => fields.includes(x));
      f = [title, layerSel,
        field('Columns', h('div', { class: 'db-fieldpick' }, fields.map((x) => h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: c.fields.includes(x), onchange: (e) => { c.fields = e.target.checked ? [...c.fields, x] : c.fields.filter((y) => y !== x); } }), x)))),
        row(field('Sort by', select([{ value: '', label: '(none)' }, ...fields], c.sort || '', (v) => { c.sort = v; })), field('Order', select([{ value: '1', label: 'Descending' }, { value: '', label: 'Ascending' }], c.desc ? '1' : '', (v) => { c.desc = !!v; })), field('Rows', num(c.limit || 10, { min: 1, max: 100, onchange: (e) => { c.limit = +e.target.value; } })))];
    } else if (w.type === 'text') {
      const ta = h('textarea', { rows: 6, oninput: (e) => { c.text = e.target.value; } });
      ta.value = c.text || '';
      f = [field('Text', ta, '# Heading, ## Sub-heading, **bold**. Tokens: {date} {creator}'),
        row(field('Size (px)', num(c.size || 13, { min: 9, max: 40, onchange: (e) => { c.size = +e.target.value; } })), field('Align', select(['left', 'center', 'right'], c.align || 'left', (v) => { c.align = v; })))];
    } else if (w.type === 'qr') {
      const u = text(c.url || '', { placeholder: 'https://… (empty = link to the current map view)', oninput: (e) => { c.url = e.target.value.trim(); } });
      f = [title, field('Link or text', u), h('div', { class: 'row wrap' }, btn('Use map view link', () => { c.url = mapViewURL(publicBase()); u.value = c.url; }, 'btn tiny'), btn('Use dashboard.html on my site', () => { c.url = `${publicBase()}dashboard.html`; u.value = c.url; }, 'btn tiny')), h('p', { class: 'hint' }, 'For the dashboard link: “Export HTML”, then upload the file to your GitHub site as dashboard.html.'),
        field('Caption', text(c.caption || '', { placeholder: 'Scan for the live map', oninput: (e) => { c.caption = e.target.value; } }))];
    } else if (w.type === 'map') {
      f = [title, h('p', { class: 'hint' }, 'The map widget shows all visible layers. Pan and zoom it freely; with the “Map extent” filter every other widget follows this map. Click a feature to select it everywhere.')];
    }
    setKids(body, ...[f].flat(3).filter(Boolean));
  };
  draw();
  openModal(`${isNew ? 'Add' : 'Configure'} ${WTYPES[w.type].label}`, body, {
    wide: w.type === 'chart',
    actions: [
      { label: 'Cancel', run: (close) => { close(); if (isNew) { D.widgets = D.widgets.filter((x) => x !== w); layoutGrid(); } } },
      { label: isNew ? 'Add widget' : 'Apply', primary: true, run: (close) => { w.cfg = c; charts.get(w.id)?.dispose(); charts.delete(w.id); close(); layoutGrid(); paintWidget(w); } },
    ],
  });
}
function addWidget(type) {
  if (type === 'map' && D.widgets.some((x) => x.type === 'map')) return toast('One map widget per dashboard.', 'info');
  const vl = vectorLayers();
  const l = vl.find((x) => x.id === state.activeLayerId) || vl[0];
  if (!l && type !== 'text' && type !== 'map' && type !== 'qr') return toast('Add a vector layer first.', 'warn');
  const nums = numericFields(l), cats = catFields(l);
  const cfg = {
    kpi: { layer: l?.id, stat: 'count', field: nums[0] || '', label: 'Features', decimals: 0 },
    chart: { layer: l?.id, type: 'column', x: l ? bestCategoryField(l) : '', y: nums[0] || '', agg: 'count', topN: 10, sort: 'value-desc' },
    table: { layer: l?.id, fields: fieldsOf(l || { meta: {} }).slice(0, 4), sort: nums[0] || '', desc: true, limit: 10 },
    text: { text: '## New text\nWrite a note, a finding or a heading.', size: 13 },
    map: {},
    qr: { url: '', caption: 'Scan to open the map', title: 'Open on your phone' },
  }[type];
  const [w, hh] = WTYPES[type].size;
  const maxY = D.widgets.reduce((m, x) => Math.max(m, x.y + x.h), 0);
  const wd = { id: uid('w'), type, x: 0, y: maxY, w, h: hh, cfg };
  D.widgets.push(wd);
  resolveLayout(D.widgets, wd);
  layoutGrid();
  setTimeout(() => grid.querySelector(`[data-wid="${wd.id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
  if (type !== 'map') configure(wd, true);
}

// ------------------------------------------------------------------ export
function exportHTML(print = false) {
  const cells = D.widgets.map((w) => {
    let inner = '';
    if (w.type === 'kpi') { const el = grid.querySelector(`[data-wid="${w.id}"] .db-w-body`); inner = el?.innerHTML || ''; }
    else if (w.type === 'chart') { const c = charts.get(w.id); inner = c && !c.isDisposed() ? `<img src="${c.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: '#ffffff' })}" alt="Chart">` : ''; }
    else if (w.type === 'map') { try { inner = dmap ? `<img src="${dmap.getCanvas().toDataURL('image/jpeg', 0.9)}" alt="Map" class="map">` : ''; } catch { inner = '<p>Map image unavailable (cross-origin tiles).</p>'; } }
    else inner = grid.querySelector(`[data-wid="${w.id}"] .db-w-body`)?.innerHTML || '';
    const t = widgetTitle(w);
    return `<section style="grid-column:${w.x + 1} / span ${w.w};grid-row:${w.y + 1} / span ${w.h}" class="w ${w.type}">${t ? `<h3>${escapeHtml(t)}</h3>` : ''}<div class="b">${inner}</div></section>`;
  }).join('\n');
  const rows = D.widgets.reduce((m, w) => Math.max(m, w.y + w.h), 1);
  const css = `body{font:13px/1.45 Arial,Helvetica,sans-serif;color:#13222b;background:#eef2f4;margin:0;padding:20px}header{display:flex;justify-content:space-between;align-items:baseline;margin:0 0 14px}h1{font-size:22px;margin:0}
.meta{color:#5b6b74;font-size:12px}.g{display:grid;grid-template-columns:repeat(12,1fr);grid-template-rows:repeat(${rows},${ROW_H}px);gap:${GAP}px}
.w{background:#fff;border:1px solid #dde4e7;border-radius:10px;padding:10px 12px;overflow:hidden;display:flex;flex-direction:column}.w h3{margin:0 0 6px;font-size:12.5px;color:#13222b}.b{flex:1;min-height:0;overflow:hidden}
.b img{width:100%;height:100%;object-fit:contain}.b img.map{object-fit:cover;border-radius:6px}.db-kpi-label{font-size:12px;color:#5b6b74;font-weight:600}.db-kpi-value{font-size:30px;font-weight:700;margin:4px 0}.db-kpi-note{font-size:11px;color:#5b6b74}
.db-kpi-bar{height:6px;background:#e9eef0;border-radius:4px;overflow:hidden;margin:4px 0}.db-kpi-bar span{display:block;height:100%;background:#2a78d6}
table{border-collapse:collapse;width:100%;font-size:11.5px}th,td{border-bottom:1px solid #dde4e7;padding:3px 5px;text-align:left}td.num{text-align:right}th{background:#f3f6f7}
.db-qr{height:100%;display:flex;flex-direction:column;align-items:center;gap:4px}.db-qr img{min-height:0;flex:1}.db-qr small{color:#5b6b74;font-weight:600}.db-text h2{margin:0 0 4px;font-size:1.5em}.db-text h3{margin:0 0 4px}.db-text p{margin:2px 0}footer{margin-top:16px;font-size:11px;color:#5b6b74;display:flex;justify-content:space-between}
@media print{body{background:#fff;padding:0}.w{break-inside:avoid}}`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(D.title)}</title><style>${css}</style></head><body>
<header><h1>${escapeHtml(D.title)}</h1><span class="meta">Filter: ${D.filter} · ${new Date().toLocaleString()}</span></header><div class="g">${cells}</div>
<footer><span>Generated with ${escapeHtml(APP.name)}</span><span>${escapeHtml(APP.name)} created by ${escapeHtml(APP.creator)}, ${escapeHtml(APP.creatorTitle)}</span></footer></body></html>`;
  if (print) {
    const w = window.open('', '_blank');
    if (!w) return toast('Pop-up blocked. Allow pop-ups or use Export HTML.', 'error');
    w.document.write(html); w.document.close(); setTimeout(() => w.print(), 600);
  } else download(`${slug(D.title)}.html`, html, 'text/html');
}

// ------------------------------------------------------------------ open
export function openDashboard() {
  if (!D.widgets) D.widgets = defaultWidgets();
  shell?.remove();
  grid = h('div', { class: 'db-grid' });
  const filterSeg = h('div', { class: 'seg db-filter', role: 'radiogroup', 'aria-label': 'Filter widgets' }, [['all', 'All features'], ['extent', 'Map extent'], ['selection', 'Selection']].map(([v, lab]) => h('button', {
    type: 'button', class: D.filter === v ? 'active' : '', role: 'radio', 'aria-checked': String(D.filter === v),
    onclick: (e) => { D.filter = v; [...filterSeg.children].forEach((b) => { b.classList.toggle('active', b === e.currentTarget); b.setAttribute('aria-checked', String(b === e.currentTarget)); }); refreshData(); },
  }, lab)));
  const editBtn = btn('Edit layout', () => { D.edit = !D.edit; editBtn.textContent = D.edit ? 'Done editing' : 'Edit layout'; editBtn.classList.toggle('primary', D.edit); addBar.hidden = !D.edit; layoutGrid(); }, 'btn small');
  const addBar = h('div', { class: 'db-addbar', hidden: !D.edit }, h('span', { class: 'small muted' }, 'Add widget:'),
    Object.entries(WTYPES).map(([t, m]) => h('button', { type: 'button', class: 'btn small', onclick: () => addWidget(t), html: `${svg(P[m.icon], 15)}<span>${m.label}</span>` })),
    h('span', { class: 'grow' }),
    btn('Reset to template', async () => { if (await confirmBox('Reset dashboard', 'Replace all widgets with an automatic template for the active layer?')) { D.widgets = defaultWidgets(); for (const c of charts.values()) c.dispose(); charts.clear(); dmap?.remove(); dmap = null; setKids(grid); layoutGrid(); } }, 'btn small'));
  const close = () => { for (const c of charts.values()) c.dispose(); charts.clear(); dmap?.remove(); dmap = null; shell.remove(); shell = null; grid = null; document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.modal-wrap')) close(); };
  const title = h('input', { type: 'text', class: 'db-title', value: D.title, 'aria-label': 'Dashboard title', oninput: (e) => { D.title = e.target.value; } });
  shell = h('div', { class: 'db-shell', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Dashboard' },
    h('header', { class: 'lay-head' },
      h('span', { class: 'db-logo', html: svg(P.dashboard, 20) }), title,
      h('span', { class: 'grow' }),
      filterSeg,
      editBtn,
      btn('Export HTML', () => exportHTML(false), 'btn small'),
      btn('Print / PDF', () => exportHTML(true), 'btn small'),
      h('button', { class: 'icon-btn', 'aria-label': 'Close dashboard', onclick: close }, '✕')),
    addBar,
    h('div', { class: 'db-scroll' }, grid),
    h('footer', { class: 'db-foot' }, h('span', null, 'Click chart marks, table rows or map features to select features — every widget updates.'), h('span', null, `${APP.name} · created by ${APP.creator}, ${APP.creatorTitle}`)));
  document.body.append(shell);
  document.addEventListener('keydown', onKey);
  layoutGrid();
}
