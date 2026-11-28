// Chart kit shared by the Chart builder, Dashboard and Report builder:
// attribute aggregation (pure) + ECharts option factory that applies one
// consistent visual system (fixed categorical order, thin marks, recessive
// grid, legend only for ≥ 2 series, "Other" fold instead of extra hues).
import { map, state } from './map.js';

// Categorical slots in fixed order (validated palette), light and dark steps.
export const SERIES = {
  light: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#4a3aa7', '#e34948'],
  dark: ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767'],
};
export const OTHER = '#9a9893';
let forceLight = false;
const isDark = () => !forceLight && document.documentElement.dataset.theme === 'dark';
/** Run fn with the light chart theme (for printed reports / exports). */
export function lightTheme(fn) { forceLight = true; try { return fn(); } finally { forceLight = false; } }
export const palette = () => (isDark() ? SERIES.dark : SERIES.light);
const ink = () => (isDark() ? { t1: '#e3eaec', t2: '#c3c2b7', muted: '#898781', grid: '#2c2c2a', axis: '#383835' } : { t1: '#13222b', t2: '#52514e', muted: '#898781', grid: '#e1e0d9', axis: '#c3c2b7' });

export const CHART_TYPES = [
  { value: 'bar', label: 'Bar (horizontal)', needs: 'category' },
  { value: 'column', label: 'Column (vertical bars)', needs: 'category' },
  { value: 'pie', label: 'Pie', needs: 'category' },
  { value: 'donut', label: 'Donut', needs: 'category' },
  { value: 'line', label: 'Line', needs: 'category' },
  { value: 'area', label: 'Area', needs: 'category' },
  { value: 'scatter', label: 'Scatter (x–y)', needs: 'xy' },
  { value: 'histogram', label: 'Histogram', needs: 'numeric' },
  { value: 'box', label: 'Box plot', needs: 'numeric' },
];
export const AGGS = [
  { value: 'count', label: 'Count of features' }, { value: 'sum', label: 'Sum' }, { value: 'mean', label: 'Mean' },
  { value: 'median', label: 'Median' }, { value: 'min', label: 'Minimum' }, { value: 'max', label: 'Maximum' },
];

// ------------------------------------------------------------------ pure statistics
const num = (v) => (typeof v === 'number' ? v : v == null || v === '' ? NaN : Number(v));
export function stat(values, agg) {
  const v = values.filter(Number.isFinite);
  if (agg === 'count') return values.length;
  if (!v.length) return NaN;
  if (agg === 'sum') return v.reduce((a, b) => a + b, 0);
  if (agg === 'mean') return v.reduce((a, b) => a + b, 0) / v.length;
  if (agg === 'min') return Math.min(...v);
  if (agg === 'max') return Math.max(...v);
  if (agg === 'median') { const s = v.slice().sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
  return NaN;
}
export function quantiles(values) {
  const s = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return null;
  const q = (p) => { const i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); };
  const q1 = q(0.25), q3 = q(0.75), iqr = q3 - q1;
  const lw = s.find((x) => x >= q1 - 1.5 * iqr), uw = [...s].reverse().find((x) => x <= q3 + 1.5 * iqr);
  return { min: s[0], q1, median: q(0.5), q3, max: s[s.length - 1], lw, uw, outliers: s.filter((x) => x < lw || x > uw), n: s.length };
}
const natural = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });

/**
 * Aggregate features: group by x (category), optional series field.
 * Returns { categories, series:[{name,data}], table:{headers,rows}, keysByCategory }.
 */
export function aggregate(features, { x, y, agg = 'count', groupBy = '', topN = 12, sort = 'value-desc', maxSeries = 7 }) {
  const label = (v) => (v == null || v === '' ? '(empty)' : String(v));
  const groups = new Map();
  for (const f of features) {
    const c = label(f.properties[x]);
    const s = groupBy ? label(f.properties[groupBy]) : '__all';
    if (!groups.has(c)) groups.set(c, new Map());
    const g = groups.get(c);
    if (!g.has(s)) g.set(s, []);
    g.get(s).push(agg === 'count' ? 1 : num(f.properties[y]));
  }
  // series: largest totals first, cap then fold into Other
  let seriesNames = ['__all'];
  if (groupBy) {
    const tot = new Map();
    for (const g of groups.values()) for (const [s, vals] of g) tot.set(s, (tot.get(s) || 0) + vals.length);
    seriesNames = [...tot.keys()].sort((a, b) => tot.get(b) - tot.get(a));
    if (seriesNames.length > maxSeries) {
      const keep = new Set(seriesNames.slice(0, maxSeries));
      for (const g of groups.values()) {
        const other = [];
        for (const [s, vals] of [...g]) if (!keep.has(s)) { other.push(...vals); g.delete(s); }
        if (other.length) g.set('Other', other);
      }
      seriesNames = [...keep, 'Other'];
    }
  }
  const valueOf = (g, s) => (g.has(s) ? stat(g.get(s), agg) : 0);
  const totalOf = (g) => (groupBy ? seriesNames.reduce((a, s) => a + (valueOf(g, s) || 0), 0) : valueOf(g, '__all'));
  let cats = [...groups.keys()];
  if (sort === 'value-desc') cats.sort((a, b) => totalOf(groups.get(b)) - totalOf(groups.get(a)));
  else if (sort === 'value-asc') cats.sort((a, b) => totalOf(groups.get(a)) - totalOf(groups.get(b)));
  else cats.sort(natural);
  const folded = [];
  if (topN && cats.length > topN) {
    const keep = cats.slice(0, topN), rest = cats.slice(topN);
    const other = new Map();
    for (const c of rest) for (const [s, vals] of groups.get(c)) { if (!other.has(s)) other.set(s, []); other.get(s).push(...vals); }
    groups.set('Other', other);
    folded.push(...rest);
    cats = [...keep, 'Other'];
  }
  const series = seriesNames.map((s) => ({ name: s === '__all' ? (agg === 'count' ? 'Count' : `${agg} of ${y}`) : s, key: s, data: cats.map((c) => { const v = valueOf(groups.get(c), s); return Number.isFinite(v) ? +v.toPrecision(8) : null; }) }));
  const headers = [x, ...series.map((s) => s.name)];
  return { categories: cats, series, folded, table: { headers, rows: cats.map((c, i) => [c, ...series.map((s) => s.data[i])]) } };
}

export function histogramData(features, field, bins = 0) {
  const v = features.map((f) => num(f.properties[field])).filter(Number.isFinite);
  if (!v.length) return null;
  const min = Math.min(...v), max = Math.max(...v);
  const n = bins || Math.max(5, Math.min(40, Math.ceil(Math.log2(v.length) + 1)));
  const w = (max - min) / n || 1;
  const counts = new Array(n).fill(0);
  for (const x of v) counts[Math.min(n - 1, Math.floor((x - min) / w))]++;
  const edges = counts.map((_, i) => [min + i * w, min + (i + 1) * w]);
  return { counts, edges, n: v.length, table: { headers: ['from', 'to', 'count'], rows: edges.map((e, i) => [+e[0].toPrecision(6), +e[1].toPrecision(6), counts[i]]) } };
}

/** Best text field for grouping: 2–12 distinct values preferred (continent over name). */
export function bestCategoryField(layer, exclude = []) {
  const feats = layer.geojson.features;
  const fields = (layer.meta.fields || []).filter((f) => !exclude.includes(f) && !/(^|_)id$|^fid$/i.test(f) && !feats.some((x) => typeof x.properties[f] === 'number'));
  let best = null, bs = Infinity;
  for (const f of fields) {
    const u = new Set(feats.map((x) => x.properties[f])).size;
    const score = u < 2 ? 1000 : u <= 12 ? Math.abs(u - 6) : 100 + u;
    if (score < bs) { bs = score; best = f; }
  }
  return best || fields[0] || (layer.meta.fields || [])[0] || '';
}

// ------------------------------------------------------------------ feature scope
export function scopedFeatures(layer, scope = 'all') {
  let feats = layer.geojson.features;
  if (scope === 'selection') {
    const sel = state.selection.layerId === layer.id ? state.selection.ids : null;
    feats = sel && sel.size ? feats.filter((f) => sel.has(f.properties._fid)) : [];
  } else if (scope === 'extent') {
    const b = map.getBounds();
    const bb = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
    feats = feats.filter((f) => {
      try { const fb = turf.bbox(f); return !(fb[2] < bb[0] || fb[0] > bb[2] || fb[3] < bb[1] || fb[1] > bb[3]); } catch { return false; }
    });
  }
  return feats;
}

// ------------------------------------------------------------------ ECharts option factory
const fmtNum = (v) => (v == null || !Number.isFinite(v) ? '—' : Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(2)} M` : Math.abs(v) >= 1e4 ? `${(v / 1e3).toFixed(1)} k` : +v.toPrecision(4));
function base(spec) {
  const k = ink();
  return {
    animation: false,
    backgroundColor: 'transparent',
    textStyle: { fontFamily: '"Source Sans 3", system-ui, sans-serif', color: k.t2 },
    title: spec.title ? { text: spec.title, left: 0, top: 0, textStyle: { fontSize: 13, fontWeight: 600, color: k.t1 } } : undefined,
    tooltip: { trigger: 'item', confine: true, valueFormatter: fmtNum },
    grid: { left: 8, right: 16, top: spec.title ? 34 : 14, bottom: 8, containLabel: true },
  };
}
const axis = (k, extra = {}) => ({ axisLine: { lineStyle: { color: k.axis } }, axisTick: { show: false }, axisLabel: { color: k.muted, fontSize: 11, hideOverlap: true }, splitLine: { show: false }, ...extra });
const valAxis = (k, extra = {}) => ({ type: 'value', axisLine: { show: false }, axisTick: { show: false }, axisLabel: { color: k.muted, fontSize: 11, formatter: fmtNum }, splitLine: { lineStyle: { color: k.grid, width: 1 } }, ...extra });

/** spec: {type, title, x, y, agg, color?, labels?}; data: aggregate()/histogramData()/points. */
export function buildOption(spec, data) {
  const k = ink(), pal = palette(), o = base(spec);
  const col = (i, name) => (name === 'Other' ? OTHER : pal[i % pal.length]);
  const multi = data.series?.length > 1;
  if (multi) {
    o.legend = { top: spec.title ? 22 : 0, right: 0, icon: 'roundRect', itemWidth: 10, itemHeight: 10, textStyle: { color: k.t2, fontSize: 11 } };
    o.grid.top += 22;
  }
  const t = spec.type;
  if (t === 'pie' || t === 'donut') {
    let items = data.categories.map((c, i) => ({ name: c, value: data.series[0].data[i] || 0 }));
    // ≤ 6 slices + Other keeps part-to-whole readable.
    if (items.length > 7) {
      const top = items.filter((x) => x.name !== 'Other').sort((a, b) => b.value - a.value);
      const other = top.slice(6).reduce((s, x) => s + x.value, 0) + (items.find((x) => x.name === 'Other')?.value || 0);
      items = [...top.slice(0, 6), { name: 'Other', value: other }];
    }
    o.tooltip = { trigger: 'item', confine: true, formatter: (p) => `${p.name}<br><b>${fmtNum(p.value)}</b> (${p.percent}%)` };
    o.legend = { type: 'scroll', orient: 'vertical', right: 0, top: 'middle', icon: 'roundRect', itemWidth: 10, itemHeight: 10, textStyle: { color: k.t2, fontSize: 11 } };
    o.series = [{
      type: 'pie', radius: t === 'donut' ? ['48%', '72%'] : ['0%', '72%'], center: ['38%', '55%'], avoidLabelOverlap: true,
      itemStyle: { borderColor: isDark() ? '#121c21' : '#ffffff', borderWidth: 2, borderRadius: t === 'donut' ? 4 : 0 },
      label: { show: spec.labels !== false, formatter: '{d}%', color: k.t2, fontSize: 11 }, labelLine: { length: 6, length2: 6 },
      data: items.map((it, i) => ({ ...it, itemStyle: { color: col(i, it.name) } })),
    }];
    return o;
  }
  if (t === 'histogram') {
    o.tooltip = { trigger: 'axis', confine: true, axisPointer: { type: 'shadow' }, formatter: (p) => { const e = data.edges[p[0].dataIndex]; return `${fmtNum(e[0])} – ${fmtNum(e[1])}<br><b>${p[0].value}</b> features`; } };
    o.xAxis = axis(k, { type: 'category', data: data.edges.map((e) => fmtNum((e[0] + e[1]) / 2)), name: spec.x, nameLocation: 'middle', nameGap: 24, nameTextStyle: { color: k.muted } });
    o.yAxis = valAxis(k, { name: 'Features', nameTextStyle: { color: k.muted } });
    o.grid.bottom = 22;
    o.series = [{ type: 'bar', data: data.counts, barCategoryGap: '8%', itemStyle: { color: spec.color || pal[0], borderRadius: [4, 4, 0, 0] } }];
    return o;
  }
  if (t === 'box') {
    const names = data.groups.map((g) => g.name);
    o.tooltip = { trigger: 'item', confine: true, formatter: (p) => (p.seriesType === 'boxplot'
      ? `${p.name}<br>max ${fmtNum(p.data[5])}<br>Q3 ${fmtNum(p.data[4])}<br>median <b>${fmtNum(p.data[3])}</b><br>Q1 ${fmtNum(p.data[2])}<br>min ${fmtNum(p.data[1])}` : `${p.name}: ${fmtNum(p.data[1])} (outlier)`) };
    o.xAxis = axis(k, { type: 'category', data: names });
    o.yAxis = valAxis(k, { name: spec.x, nameTextStyle: { color: k.muted }, scale: true });
    o.series = [
      { type: 'boxplot', data: data.groups.map((g) => [g.q.lw, g.q.q1, g.q.median, g.q.q3, g.q.uw]), itemStyle: { color: isDark() ? '#1c2b33' : '#e8f1fb', borderColor: spec.color || pal[0], borderWidth: 1.5 }, boxWidth: [10, 40] },
      { type: 'scatter', data: data.groups.flatMap((g, i) => g.q.outliers.map((v) => [i, v])), symbolSize: 7, itemStyle: { color: OTHER } },
    ];
    return o;
  }
  if (t === 'scatter') {
    o.tooltip = { trigger: 'item', confine: true, formatter: (p) => `${p.data.name ?? ''}<br>${spec.x}: <b>${fmtNum(p.data.value[0])}</b><br>${spec.y}: <b>${fmtNum(p.data.value[1])}</b>` };
    o.xAxis = valAxis(k, { name: spec.x, nameLocation: 'middle', nameGap: 26, nameTextStyle: { color: k.muted }, scale: true, splitLine: { show: false }, axisLine: { show: true, lineStyle: { color: k.axis } } });
    o.yAxis = valAxis(k, { name: spec.y, nameTextStyle: { color: k.muted }, scale: true });
    o.grid.bottom = 26;
    const groups = data.groups;
    o.series = groups.map((g, i) => ({
      type: 'scatter', name: g.name, symbolSize: 9, data: g.points,
      itemStyle: { color: col(i, g.name), borderColor: isDark() ? '#121c21' : '#ffffff', borderWidth: 1.5, opacity: 0.9 },
    }));
    if (groups.length > 1) { o.legend = { top: spec.title ? 22 : 0, right: 0, icon: 'circle', itemWidth: 9, textStyle: { color: k.t2, fontSize: 11 } }; o.grid.top += 22; }
    if (data.trend) o.series.push({ type: 'line', name: 'Linear trend', data: data.trend, symbol: 'none', lineStyle: { type: 'dashed', width: 2, color: k.t2 }, tooltip: { show: false } });
    return o;
  }
  // bar / column / line / area
  const horizontal = t === 'bar';
  const catAxis = axis(k, { type: 'category', data: data.categories, inverse: horizontal, axisLabel: { color: k.muted, fontSize: 11, width: 110, overflow: 'truncate', hideOverlap: true } });
  const vAxis = valAxis(k);
  o.xAxis = horizontal ? vAxis : catAxis;
  o.yAxis = horizontal ? catAxis : vAxis;
  o.tooltip = { trigger: 'axis', confine: true, axisPointer: { type: t === 'line' || t === 'area' ? 'line' : 'shadow' }, valueFormatter: fmtNum };
  o.series = data.series.map((s, i) => {
    const c = multi ? col(i, s.name) : (spec.color || pal[0]);
    if (t === 'line' || t === 'area') {
      return { type: 'line', name: s.name, data: s.data, symbol: 'circle', symbolSize: 7, showSymbol: data.categories.length <= 40, lineStyle: { width: 2, color: c }, itemStyle: { color: c, borderColor: isDark() ? '#121c21' : '#fff', borderWidth: 2 }, areaStyle: t === 'area' ? { color: c, opacity: multi ? 0.12 : 0.18 } : undefined, stack: t === 'area' && multi ? 'total' : undefined };
    }
    return {
      type: 'bar', name: s.name, data: s.data.map((v, j) => ({ value: v, itemStyle: { color: !multi && data.categories[j] === 'Other' ? OTHER : c } })),
      barMaxWidth: 28, barGap: '8%', barCategoryGap: '30%', itemStyle: { borderRadius: horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0] },
      label: { show: spec.labels && !multi, position: horizontal ? 'right' : 'top', color: k.t2, fontSize: 11, formatter: (p) => fmtNum(p.value) },
    };
  });
  return o;
}

/** Compute the data object for a spec over a set of features. */
export function chartData(spec, feats) {
  if (spec.type === 'histogram') return histogramData(feats, spec.x, spec.bins || 0);
  if (spec.type === 'box') {
    const groups = [];
    if (spec.groupBy) {
      const by = new Map();
      for (const f of feats) { const g = f.properties[spec.groupBy] ?? '(empty)'; if (!by.has(g)) by.set(g, []); by.get(g).push(num(f.properties[spec.x])); }
      const names = [...by.keys()].sort((a, b) => by.get(b).length - by.get(a).length).slice(0, 8);
      for (const n of names) { const q = quantiles(by.get(n)); if (q) groups.push({ name: String(n), q }); }
    } else { const q = quantiles(feats.map((f) => num(f.properties[spec.x]))); if (q) groups.push({ name: spec.x, q }); }
    return groups.length ? { groups, table: { headers: ['group', 'n', 'min', 'Q1', 'median', 'Q3', 'max'], rows: groups.map((g) => [g.name, g.q.n, g.q.min, g.q.q1, g.q.median, g.q.q3, g.q.max].map((v) => (typeof v === 'number' ? +v.toPrecision(6) : v))) } } : null;
  }
  if (spec.type === 'scatter') {
    const by = new Map();
    const pts = [];
    for (const f of feats) {
      const xv = num(f.properties[spec.x]), yv = num(f.properties[spec.y]);
      if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
      const g = spec.groupBy ? String(f.properties[spec.groupBy] ?? '(empty)') : 'Features';
      if (!by.has(g)) by.set(g, []);
      const p = { value: [xv, yv], name: spec.labelField ? f.properties[spec.labelField] : `#${f.properties._fid}`, fid: f.properties._fid };
      by.get(g).push(p); pts.push(p);
    }
    if (!pts.length) return null;
    let names = [...by.keys()].sort((a, b) => by.get(b).length - by.get(a).length);
    if (names.length > 3) { // scatter reads all pairs: cap at 3 hues, fold the rest
      const other = names.slice(3).flatMap((n) => by.get(n));
      names = names.slice(0, 3);
      by.set('Other', other); names.push('Other');
    }
    let trend = null;
    if (spec.trend && pts.length > 2) {
      const xs = pts.map((p) => p.value[0]), ys = pts.map((p) => p.value[1]);
      const mx = xs.reduce((a, b) => a + b) / xs.length, my = ys.reduce((a, b) => a + b) / ys.length;
      let sxy = 0, sxx = 0;
      xs.forEach((x, i) => { sxy += (x - mx) * (ys[i] - my); sxx += (x - mx) ** 2; });
      const b = sxx ? sxy / sxx : 0, a = my - b * mx, x0 = Math.min(...xs), x1 = Math.max(...xs);
      trend = [[x0, a + b * x0], [x1, a + b * x1]];
    }
    return { groups: names.map((n) => ({ name: n, points: by.get(n) })), trend, table: { headers: ['feature', spec.x, spec.y], rows: pts.map((p) => [p.name, p.value[0], p.value[1]]) } };
  }
  const d = aggregate(feats, { x: spec.x, y: spec.y, agg: spec.agg || 'count', groupBy: spec.groupBy || '', topN: spec.topN ?? 12, sort: spec.sort || (spec.type === 'line' || spec.type === 'area' ? 'label' : 'value-desc') });
  return d.categories.length ? d : null;
}
