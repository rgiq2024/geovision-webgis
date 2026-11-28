// Chart builder (graph tools): bar, column, pie, donut, line, area, scatter,
// histogram and box plot from layer attributes, linked to the map selection.
import { state, map } from './map.js';
import { h, bus, toast, fmt, debounce, setKids } from './util.js';
import { openPanel, field, select, btn, row, num, text, helpBlock } from './ui.js';
import { getLayer, vectorLayers, fieldsOf, setSelection, zoomToLayer } from './layers.js';
import { CHART_TYPES, AGGS, chartData, buildOption, scopedFeatures, lightTheme, bestCategoryField } from './chartkit.js';
import { chartBox, chartExport } from './charts.js';
import { whenAttached, pushResult } from './rs.js';
import { addHistory } from './project.js';

const spec = { layer: '', type: 'column', x: '', y: '', agg: 'count', groupBy: '', topN: 12, sort: 'value-desc', bins: 0, scope: 'all', title: '', labels: false, trend: true, labelField: '' };
const numericFields = (l) => fieldsOf(l).filter((f) => l.geojson.features.some((x) => typeof x.properties[f] === 'number'));

/** Select the features behind a clicked mark. */
export function selectFromMark(layer, s, data, params) {
  const feats = scopedFeatures(layer, s.scope);
  let ids = [];
  if (s.type === 'scatter') ids = params.data?.fid != null ? [params.data.fid] : [];
  else if (['bar', 'column', 'pie', 'donut', 'line', 'area'].includes(s.type)) {
    const cat = params.name;
    const inCat = cat === 'Other' ? new Set(data.folded || []) : new Set([cat]);
    const lab = (v) => (v == null || v === '' ? '(empty)' : String(v));
    ids = feats.filter((f) => inCat.has(lab(f.properties[s.x])) && (!s.groupBy || !params.seriesName || params.seriesName === 'Other' || lab(f.properties[s.groupBy]) === params.seriesName)).map((f) => f.properties._fid);
  } else if (s.type === 'histogram') {
    const [a, b] = data.edges[params.dataIndex];
    const last = params.dataIndex === data.edges.length - 1;
    ids = feats.filter((f) => { const v = +f.properties[s.x]; return v >= a && (last ? v <= b : v < b); }).map((f) => f.properties._fid);
  }
  if (!ids.length) return;
  setSelection(layer.id, ids);
  toast(`${ids.length} feature(s) selected from the chart.`, 'ok', { timeout: 2500 });
}

const live = new Set();
let hooked = false;
const refresh = debounce(() => { for (const f of [...live]) { if (f.el.isConnected) f(); else live.delete(f); } }, 250);
function hook() {
  if (hooked) return;
  hooked = true;
  bus.on('selection', refresh);
  bus.on('data', refresh);
  bus.on('theme', () => { for (const f of [...live]) if (f.el.isConnected) f(); });
  map.on('moveend', refresh);
}

export function openChartBuilder(preset = {}) {
  Object.assign(spec, preset);
  hook();
  const body = h('div');
  const out = h('div', { class: 'results' });
  live.clear();
  const draw = () => {
    const vl = vectorLayers();
    if (!vl.length) return setKids(body, h('div', { class: 'callout' }, h('p', null, 'Add a vector layer with attributes first (Catalog → Demo data).')));
    if (!getLayer(spec.layer) || getLayer(spec.layer).kind !== 'vector') spec.layer = (vl.find((l) => l.id === state.activeLayerId) || vl[0]).id;
    const l = getLayer(spec.layer);
    const fields = fieldsOf(l), nums = numericFields(l);
    const needs = CHART_TYPES.find((t) => t.value === spec.type).needs;
    if (needs === 'category' && !fields.includes(spec.x)) spec.x = bestCategoryField(l);
    if ((needs === 'numeric' || needs === 'xy') && !nums.includes(spec.x)) spec.x = nums[0] || '';
    if (spec.agg !== 'count' && !nums.includes(spec.y)) spec.y = nums.find((f) => f !== spec.x) || nums[0] || '';
    if (needs === 'xy' && !nums.includes(spec.y)) spec.y = nums.find((f) => f !== spec.x) || nums[0] || '';
    const typeBtns = h('div', { class: 'chart-types' }, CHART_TYPES.map((t) => h('button', {
      type: 'button', class: `chart-type ${spec.type === t.value ? 'active' : ''}`, title: t.label, onclick: () => { spec.type = t.value; draw(); },
    }, h('span', { html: TYPE_ICON[t.value] }), h('small', null, t.label.replace(/ \(.+\)/, '')))));
    setKids(body, 
      helpBlock({ description: 'Builds a chart from the attributes of a vector layer. Click a bar, slice or point to select those features on the map. Scope “Map extent” or “Selection” makes the chart follow the map.', output: 'Interactive chart with PNG / SVG / CSV / Excel export; can be added to a dashboard or the report.' }),
      field('Layer', select(vl.map((x) => ({ value: x.id, label: `${x.name} (${x.meta.featureCount})` })), spec.layer, (v) => { spec.layer = v; spec.x = ''; spec.y = ''; spec.groupBy = ''; draw(); })),
      field('Chart type', typeBtns),
      needs === 'category' ? [
        field('Category (x)', select(fields, spec.x, (v) => { spec.x = v; })),
        row(field('Value', select(AGGS, spec.agg, (v) => { spec.agg = v; draw(); })),
          spec.agg !== 'count' ? field('of field', select(nums, spec.y, (v) => { spec.y = v; })) : null),
        row(field('Series (group by)', select([{ value: '', label: '(none)' }, ...fields.filter((f) => f !== spec.x)], spec.groupBy, (v) => { spec.groupBy = v; })),
          field('Top N', num(spec.topN, { min: 2, max: 50, onchange: (e) => { spec.topN = +e.target.value || 12; } }))),
        field('Sort', select([{ value: 'value-desc', label: 'Largest first' }, { value: 'value-asc', label: 'Smallest first' }, { value: 'label', label: 'By category (A–Z / date)' }], spec.sort, (v) => { spec.sort = v; })),
      ] : null,
      needs === 'numeric' ? [
        field('Numeric field', select(nums, spec.x, (v) => { spec.x = v; })),
        spec.type === 'histogram' ? field('Bins (0 = automatic)', num(spec.bins, { min: 0, max: 60, onchange: (e) => { spec.bins = +e.target.value; } }))
          : field('Group by (optional)', select([{ value: '', label: '(none)' }, ...fields.filter((f) => f !== spec.x)], spec.groupBy, (v) => { spec.groupBy = v; })),
      ] : null,
      needs === 'xy' ? [
        row(field('X field', select(nums, spec.x, (v) => { spec.x = v; })), field('Y field', select(nums, spec.y, (v) => { spec.y = v; }))),
        row(field('Colour by (≤ 3 groups)', select([{ value: '', label: '(none)' }, ...fields], spec.groupBy, (v) => { spec.groupBy = v; })),
          field('Label field', select([{ value: '', label: '(feature id)' }, ...fields], spec.labelField, (v) => { spec.labelField = v; }))),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: spec.trend, onchange: (e) => { spec.trend = e.target.checked; } }), 'Show linear trend line'),
      ] : null,
      field('Features', h('div', { class: 'seg' }, [['all', 'All'], ['extent', 'Map extent'], ['selection', 'Selection']].map(([v, lab]) => h('button', { type: 'button', class: spec.scope === v ? 'active' : '', onclick: () => { spec.scope = v; draw(); } }, lab)))),
      field('Title', text(spec.title, { placeholder: 'Automatic', oninput: (e) => { spec.title = e.target.value; } })),
      needs === 'category' ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: spec.labels, onchange: (e) => { spec.labels = e.target.checked; } }), 'Show value labels') : null,
      row(btn('Create chart', () => make(), 'btn primary wide')),
      out);
  };
  const autoTitle = (s) => s.title || ({
    histogram: `Distribution of ${s.x}`, box: `${s.x}${s.groupBy ? ` by ${s.groupBy}` : ''}`, scatter: `${s.y} vs ${s.x}`,
  }[s.type] || `${s.agg === 'count' ? 'Features' : `${AGGS.find((a) => a.value === s.agg).label} of ${s.y}`} by ${s.x}`);

  function make() {
    const l = getLayer(spec.layer);
    const s = { ...spec, title: autoTitle(spec) };
    const cb = chartBox(s.type === 'bar' ? 320 : 280), exp = h('div');
    const info = h('p', { class: 'tiny muted' });
    const block = h('div', { class: 'result' }, cb, info, exp,
      h('div', { class: 'row wrap' },
        btn('+ Dashboard', () => { bus.emit('dashboard-add', { type: 'chart', cfg: { ...s } }); toast('Chart added to the dashboard.', 'ok'); }, 'btn small'),
        btn('+ Report', () => { const d = chartData(s, scopedFeatures(l, s.scope)); if (!d) return; pushResult({ kind: 'chart', title: s.title, chart: lightTheme(() => buildOption({ ...s, title: '' }, d)), table: d.table }); toast('Chart added to the report.', 'ok'); }, 'btn small'),
        btn('Zoom to layer', () => zoomToLayer(l), 'btn small'),
        btn('Remove', () => { block.remove(); live.delete(render); }, 'btn small')));
    let chart = null, data = null;
    const render = () => {
      const feats = scopedFeatures(l, s.scope);
      data = feats.length ? chartData(s, feats) : null;
      info.textContent = `${fmt(feats.length, 0)} feature(s) · ${l.name}${s.scope === 'all' ? '' : s.scope === 'extent' ? ' · in map extent' : ' · selected'} · click a mark to select features`;
      if (!data) { chart?.clear(); setKids(cb, h('p', { class: 'muted small pad' }, s.scope === 'selection' ? 'Select features on the map to fill this chart.' : 'No data for these fields.')); chart = null; return; }
      if (!chart || chart.isDisposed()) { setKids(cb); chart = echarts.init(cb, null, { renderer: 'canvas' }); new ResizeObserver(() => chart && !chart.isDisposed() && chart.resize()).observe(cb); chart.on('click', (p) => selectFromMark(l, s, data, p)); }
      chart.setOption(buildOption(s, data), true);
      setKids(exp, chartExport(chart, s.title, [data.table.headers, ...data.table.rows]));
    };
    out.prepend(block);
    whenAttached(cb, render);
    render.el = block;
    if (s.scope !== 'all') live.add(render);
    addHistory('Chart builder', l.name, { type: s.type, x: s.x, y: s.y, agg: s.agg, scope: s.scope }, s.title, l.id);
  }
  draw();
  openPanel('Chart Builder', body, { wide: true, onClose: () => live.clear() });
}

const I = (d) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const TYPE_ICON = {
  bar: I('<path d="M4 4v16"/><rect x="4" y="6" width="12" height="3" rx="1"/><rect x="4" y="11" width="16" height="3" rx="1"/><rect x="4" y="16" width="8" height="3" rx="1"/>'),
  column: I('<path d="M4 20h16"/><rect x="5.5" y="11" width="3" height="9" rx="1"/><rect x="10.5" y="5" width="3" height="15" rx="1"/><rect x="15.5" y="13" width="3" height="7" rx="1"/>'),
  pie: I('<path d="M12 3v9h9"/><path d="M21 12a9 9 0 11-9-9"/>'),
  donut: I('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4"/><path d="M12 3.5V8M20.5 12H16"/>'),
  line: I('<path d="M3 20h18"/><path d="M4 16l4-5 4 3 4-7 4 4"/>'),
  area: I('<path d="M3 20h18"/><path d="M4 16l4-5 4 3 4-7 4 4v9H4z" fill="currentColor" opacity=".25"/><path d="M4 16l4-5 4 3 4-7 4 4"/>'),
  scatter: I('<path d="M4 4v16h16"/><circle cx="9" cy="14" r="1.3"/><circle cx="12" cy="10" r="1.3"/><circle cx="16" cy="12" r="1.3"/><circle cx="17" cy="7" r="1.3"/><circle cx="8" cy="8" r="1.3"/>'),
  histogram: I('<path d="M3 20h18"/><path d="M4 20v-5h3v-6h3V5h3v7h3v4h3v4"/>'),
  box: I('<path d="M12 3v4M12 17v4M9 3h6M9 21h6"/><rect x="7" y="7" width="10" height="10" rx="1"/><path d="M7 12h10"/>'),
};
