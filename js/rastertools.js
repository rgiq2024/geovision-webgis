// Raster toolbox: raster calculator, reclassify / threshold, focal statistics,
// zonal statistics and land-cover classification (k-means, random forest,
// minimum distance) with accuracy assessment.
import { CATEGORY_COLORS, ROLE_LABEL } from './config.js';
import { state } from './map.js';
import { h, runTask, fmt, toast, download, setStatus, setKids } from './util.js';
import { openPanel, field, select, btn, row, section, num, text, table, helpBlock } from './ui.js';
import { compile } from './expr.js';
import { computeStats, classAreas, sampledPercentiles, pixelAreaM2 } from './raster.js';
import { addRasterLayer, getLayer, rasterLayers, vectorLayers, snapshot, updateVector, applyStyle, buildClasses, fieldsOf } from './layers.js';
import { addHistory } from './project.js';
import { chartBox, makeChart, chartExport } from './charts.js';
import { resultBlock, whenAttached, pushResult, areaTable, pxLabel, loadBands } from './rs.js';
import { kmeans, trainRandomForest, trainMinDistance, predict, accuracy, rng, shuffle } from './ml.js';

const noRaster = () => h('div', { class: 'callout' }, h('p', null, 'Add a raster layer first (import a GeoTIFF, open a COG, or add a satellite scene from Earth Observation search).'));
const bandOf = (l, key) => l.bands[key] || l.bands[Object.keys(l.bands)[0]];
const sameGrid = (a, b) => a.crs === b.crs && a.width === b.width && a.height === b.height && a.bbox.every((v, i) => Math.abs(v - b.bbox[i]) < 1e-6 * Math.max(1, Math.abs(v)));
const yieldUI = () => new Promise((r) => setTimeout(r, 0));

// ================================================================== Raster calculator
const calc = { ref: '', expr: '', name: 'Calculation' };
export function openRasterCalculator() {
  const body = h('div');
  const out = h('div', { class: 'results' });
  const draw = () => {
    const rl = rasterLayers();
    if (!rl.length) return setKids(body, noRaster());
    if (!getLayer(calc.ref)) calc.ref = rl[0].id;
    const ref = getLayer(calc.ref);
    const peers = rl.filter((l) => l !== ref && sameGrid(l.grid, ref.grid));
    if (!calc.expr) calc.expr = ref.bands.nir && ref.bands.red ? '(nir - red) / (nir + red)' : `${Object.keys(ref.bands)[0]} * 1`;
    const ta = h('textarea', { rows: 3, class: 'mono', spellcheck: 'false', 'aria-label': 'Expression', oninput: (e) => { calc.expr = e.target.value; } });
    ta.value = calc.expr;
    const ins = (s) => { const p = ta.selectionStart ?? ta.value.length; ta.value = ta.value.slice(0, p) + s + ta.value.slice(ta.selectionEnd ?? p); calc.expr = ta.value; ta.focus(); ta.selectionStart = ta.selectionEnd = p + s.length; };
    setKids(body, 
      helpBlock({
        description: 'Evaluates an expression pixel by pixel. Band names of the reference layer are variables; other layers on the identical grid are available as L2.band, L3.band …',
        formula: 'Examples: (nir - red) / (nir + red)   ·   if(NDVI > 0.3, 1, 0)   ·   L2.NDVI - NDVI',
        input: 'A reference raster layer (+ optional layers with the same grid).',
        output: 'Float32 raster layer. A pixel is NoData when any referenced band is NoData, or on division by zero.',
        limits: 'Layers must share CRS, extent and size. Comparisons return 1/0.',
      }),
      field('Reference layer', select(rl.map((l) => ({ value: l.id, label: l.name })), calc.ref, (v) => { calc.ref = v; calc.expr = ''; draw(); })),
      section('Bands (click to insert)',
        h('div', { class: 'chips' }, Object.keys(ref.bands).map((b) => btn(b, () => ins(b), 'chip', { title: ROLE_LABEL[b] || b }))),
        peers.map((l, i) => h('div', null, h('small', { class: 'muted' }, `L${i + 2} = ${l.name}`),
          h('div', { class: 'chips' }, Object.keys(l.bands).map((b) => btn(`L${i + 2}.${b}`, () => ins(`L${i + 2}.${b}`), 'chip'))))),
        h('div', { class: 'chips' }, ['+', '−', '×', '÷', '(', ')', '^', '>', '<', 'and', 'or', 'if(,,)', 'abs()', 'sqrt()', 'log()', 'min(,)', 'max(,)']
          .map((o) => btn(o, () => ins({ '−': ' - ', '×': ' * ', '÷': ' / ', and: ' and ', or: ' or ', '>': ' > ', '<': ' < ' }[o] || o), 'chip op')))),
      field('Expression', ta),
      field('Output name', text(calc.name, { oninput: (e) => { calc.name = e.target.value; } })),
      row(btn('Calculate', () => runCalc(out, peers), 'btn primary wide')),
      out);
  };
  draw();
  openPanel('Raster Calculator', body);
}

function runCalc(out, peers) {
  return runTask('Raster calculator', async () => {
    const ref = getLayer(calc.ref);
    const arrays = [];
    const { fn, vars } = compile(calc.expr, (name) => {
      let arr;
      const m = /^L(\d+)\.(.+)$/.exec(name);
      if (m) {
        const l = +m[1] === 1 ? ref : peers[+m[1] - 2];
        if (!l) throw new Error(`Layer alias L${m[1]} does not exist.`);
        arr = l.bands[m[2]];
        if (!arr) throw new Error(`Band '${m[2]}' not found in ${l.name}. Available: ${Object.keys(l.bands).join(', ')}`);
      } else {
        arr = ref.bands[name];
        if (!arr) throw new Error(`Band '${name}' not found. Available: ${Object.keys(ref.bands).join(', ')}`);
      }
      arrays.push(arr);
      return (i) => arr[i];
    });
    if (!vars.length) throw new Error('The expression does not reference any band.');
    const n = ref.grid.width * ref.grid.height;
    const res = new Float32Array(n);
    outer: for (let i = 0; i < n; i++) {
      for (let k = 0; k < arrays.length; k++) if (arrays[k][i] !== arrays[k][i]) { res[i] = NaN; continue outer; }
      const v = fn(i);
      res[i] = typeof v === 'boolean' ? +v : Number.isFinite(v) ? v : NaN;
    }
    const st = computeStats(res, ref.grid);
    if (!st.count) throw new Error('The result contains only NoData.');
    const band = (calc.name || 'result').replace(/[^\w]/g, '_');
    const binary = st.min === 0 && st.max === 1 && st.median % 1 === 0;
    const layer = addRasterLayer({
      name: calc.name || 'Calculation', grid: ref.grid, bands: { [band]: res },
      render: binary ? { mode: 'classes', band, classes: [[-0.5, 0.5, 'False (0)', '#d9d9d9'], [0.5, 1.5, 'True (1)', '#1d5fa8']] } : { mode: 'single', band, ramp: 'viridis', min: st.p2, max: st.p98 },
      meta: { kind: 'Analysis product (raster calculator)', expression: calc.expr, reference: ref.name, pixelSize: pxLabel(ref.grid) },
    });
    out.prepend(resultBlock({ title: `${layer.name} = ${calc.expr}`, layer, arr: res, stats: st, areas: binary ? classAreas(res, layer.render.classes, ref.grid) : null }));
    addHistory('Raster calculator', ref.name, { expression: calc.expr }, layer.name, layer.id);
  });
}

// ================================================================== Reclassify / threshold
const rc = { layer: '', band: '', rows: [], n: 5, method: 'equal' };
export function openReclassify(mode = 'reclass') {
  const body = h('div');
  const out = h('div', { class: 'results' });
  const draw = () => {
    const rl = rasterLayers();
    if (!rl.length) return setKids(body, noRaster());
    if (!getLayer(rc.layer)) { rc.layer = rl[0].id; rc.band = ''; rc.rows = []; }
    const l = getLayer(rc.layer);
    if (!l.bands[rc.band]) rc.band = l.render.band || Object.keys(l.bands)[0];
    const st = computeStats(l.bands[rc.band], l.grid);
    if (!rc.rows.length) generate(st, mode === 'threshold' ? 2 : rc.n, l);
    const tbody = h('tbody', null, rc.rows.map((r, i) => h('tr', null,
      h('td', null, num(r.min, { class: 'mini', onchange: (e) => { r.min = +e.target.value; } })),
      h('td', null, num(r.max, { class: 'mini', onchange: (e) => { r.max = +e.target.value; } })),
      h('td', null, num(r.value, { class: 'mini', onchange: (e) => { r.value = +e.target.value; } })),
      h('td', null, text(r.label, { class: 'mini', oninput: (e) => { r.label = e.target.value; } })),
      h('td', null, h('input', { type: 'color', value: r.color, oninput: (e) => { r.color = e.target.value; } })),
      h('td', null, btn('✕', () => { rc.rows.splice(i, 1); draw(); }, 'icon-btn', { 'aria-label': 'Remove class' })))));
    setKids(body, 
      helpBlock({
        description: mode === 'threshold' ? 'Splits values into two classes at a threshold (e.g. NDVI ≥ 0.3 = vegetation).' : 'Maps value ranges to new class values (min ≤ v < max). Values outside every range become NoData.',
        input: 'Raster layer and band.', output: 'Class raster, class areas (km², %), GeoTIFF.',
      }),
      field('Raster layer', select(rl.map((x) => ({ value: x.id, label: x.name })), rc.layer, (v) => { rc.layer = v; rc.rows = []; draw(); })),
      field('Band', select(Object.keys(l.bands), rc.band, (v) => { rc.band = v; rc.rows = []; draw(); })),
      h('p', { class: 'small muted' }, `Band range ${fmt(st.min, 4)} … ${fmt(st.max, 4)}, mean ${fmt(st.mean, 4)}`),
      mode === 'threshold'
        ? field('Threshold', num(rc.rows[1]?.min ?? st.median, { onchange: (e) => { const t = +e.target.value; rc.rows[0].max = t; rc.rows[1].min = t; draw(); } }))
        : row(field('Classes', num(rc.n, { min: 2, max: 12, onchange: (e) => { rc.n = +e.target.value; } })),
          field('Method', select([{ value: 'equal', label: 'Equal interval' }, { value: 'quantile', label: 'Quantile' }], rc.method, (v) => { rc.method = v; })),
          btn('Generate', () => { generate(st, rc.n, l); draw(); }, 'btn small')),
      h('div', { class: 'table-wrap' }, h('table', { class: 'data-table compact' }, h('thead', null, h('tr', null, ['Min ≥', 'Max <', 'Value', 'Label', 'Colour', ''].map((x) => h('th', null, x)))), tbody)),
      mode === 'threshold' ? null : btn('+ Add class', () => { const last = rc.rows.at(-1); rc.rows.push({ min: last?.max ?? 0, max: (last?.max ?? 0) + 1, value: rc.rows.length + 1, label: `Class ${rc.rows.length + 1}`, color: CATEGORY_COLORS[rc.rows.length % 20] }); draw(); }, 'btn small'),
      row(btn(mode === 'threshold' ? 'Apply threshold' : 'Reclassify', () => runReclass(out), 'btn primary wide')),
      out);
  };
  function generate(st, n, l) {
    const arr = l.bands[rc.band];
    let br;
    if (n === 2) br = [st.min, st.median, st.max];
    else if (rc.method === 'quantile') {
      const s = []; const step = Math.max(1, Math.floor(arr.length / 100000));
      for (let i = 0; i < arr.length; i += step) if (arr[i] === arr[i]) s.push(arr[i]);
      s.sort((a, b) => a - b);
      br = Array.from({ length: n + 1 }, (_, k) => s[Math.min(s.length - 1, Math.floor((k / n) * (s.length - 1)))]);
    } else br = Array.from({ length: n + 1 }, (_, k) => st.min + ((st.max - st.min) * k) / n);
    rc.rows = Array.from({ length: n }, (_, k) => ({
      min: +br[k].toPrecision(6), max: k === n - 1 ? +(br[k + 1] + Math.abs(br[k + 1]) * 1e-6 + 1e-9).toPrecision(8) : +br[k + 1].toPrecision(6),
      value: k + 1, label: n === 2 ? (k ? 'Above threshold' : 'Below threshold') : `Class ${k + 1}`, color: n === 2 ? (k ? '#1d5fa8' : '#d9d9d9') : CATEGORY_COLORS[k % 20],
    }));
  }
  draw();
  openPanel(mode === 'threshold' ? 'Threshold Classification' : 'Reclassify', body);
}

function runReclass(out) {
  return runTask('Reclassify', async () => {
    const l = getLayer(rc.layer);
    const src = l.bands[rc.band];
    if (!rc.rows.length) throw new Error('Define at least one class.');
    const res = new Float32Array(src.length);
    for (let i = 0; i < src.length; i++) {
      const v = src[i];
      res[i] = NaN;
      if (v !== v) continue;
      for (const r of rc.rows) if (v >= r.min && v < r.max) { res[i] = r.value; break; }
    }
    const classes = rc.rows.map((r) => [r.value - 0.5, r.value + 0.5, r.label, r.color]);
    const layer = addRasterLayer({
      name: `${l.name} · reclassified`, grid: l.grid, bands: { class: res }, render: { mode: 'classes', band: 'class', classes },
      meta: { kind: 'Analysis product (classes)', source: l.name, band: rc.band, rules: rc.rows.map((r) => `[${r.min}, ${r.max}) → ${r.value} ${r.label}`).join('; ') },
    });
    const areas = classAreas(res, classes, l.grid);
    out.prepend(resultBlock({ title: layer.name, layer, arr: res, stats: computeStats(res, l.grid), areas, histRange: [Math.min(...rc.rows.map((r) => r.value)) - 0.5, Math.max(...rc.rows.map((r) => r.value)) + 0.5] }));
    addHistory('Reclassify', l.name, { band: rc.band, classes: rc.rows.length }, layer.name, layer.id);
  });
}

// ================================================================== Focal statistics
const fc = { layer: '', band: '', size: 3, stat: 'mean' };
export function openFocal() {
  const body = h('div');
  const out = h('div', { class: 'results' });
  const draw = () => {
    const rl = rasterLayers();
    if (!rl.length) return setKids(body, noRaster());
    if (!getLayer(fc.layer)) fc.layer = rl[0].id;
    const l = getLayer(fc.layer);
    if (!l.bands[fc.band]) fc.band = l.render.band || Object.keys(l.bands)[0];
    setKids(body, 
      helpBlock({ description: 'Moving-window (neighbourhood) statistics. NoData pixels in the window are ignored; the centre stays NoData if it is NoData.', input: 'Raster layer, band, square window size.', output: 'Filtered raster.' }),
      field('Raster layer', select(rl.map((x) => ({ value: x.id, label: x.name })), fc.layer, (v) => { fc.layer = v; draw(); })),
      field('Band', select(Object.keys(l.bands), fc.band, (v) => { fc.band = v; })),
      field('Window', select([3, 5, 7, 9, 11].map((s) => ({ value: s, label: `${s} × ${s} pixels` })), fc.size, (v) => { fc.size = +v; })),
      field('Statistic', select(['mean', 'min', 'max', 'range', 'std', 'sum'], fc.stat, (v) => { fc.stat = v; })),
      row(btn('Run focal statistics', () => runTask('Focal statistics', async () => {
        const src = l.bands[fc.band], g = l.grid, W = g.width, H = g.height, r = (fc.size - 1) / 2;
        const res = new Float32Array(W * H);
        for (let y = 0; y < H; y++) {
          if (y % 200 === 0) await yieldUI();
          for (let x = 0; x < W; x++) {
            const i = y * W + x;
            if (src[i] !== src[i]) { res[i] = NaN; continue; }
            let n = 0, s = 0, s2 = 0, mn = Infinity, mx = -Infinity;
            for (let dy = -r; dy <= r; dy++) {
              const yy = y + dy; if (yy < 0 || yy >= H) continue;
              for (let dx = -r; dx <= r; dx++) {
                const xx = x + dx; if (xx < 0 || xx >= W) continue;
                const v = src[yy * W + xx]; if (v !== v) continue;
                n++; s += v; s2 += v * v; if (v < mn) mn = v; if (v > mx) mx = v;
              }
            }
            const m = s / n;
            res[i] = { mean: m, min: mn, max: mx, range: mx - mn, sum: s, std: Math.sqrt(Math.max(0, s2 / n - m * m)) }[fc.stat];
          }
        }
        const st = computeStats(res, g);
        const layer = addRasterLayer({ name: `${l.name} · focal ${fc.stat} ${fc.size}×${fc.size}`, grid: g, bands: { [`focal_${fc.stat}`]: res }, render: { mode: 'single', band: `focal_${fc.stat}`, ramp: l.render.ramp || 'viridis', min: st.p2, max: st.p98 }, meta: { kind: 'Analysis product (focal statistics)', source: l.name, window: fc.size, statistic: fc.stat } });
        out.prepend(resultBlock({ title: layer.name, layer, arr: res, stats: st }));
        addHistory('Focal statistics', l.name, { band: fc.band, window: fc.size, stat: fc.stat }, layer.name, layer.id);
      }), 'btn primary wide')),
      out);
  };
  draw();
  openPanel('Focal Statistics', body);
}

// ================================================================== Zonal statistics
/** Rasterize a polygon into the pixel window it covers → {x0, y0, w, h, m}. */
export function windowMask(geometry, g) {
  const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
  if (!polys.length) return null;
  const sx = g.width / (g.bbox[2] - g.bbox[0]), sy = g.height / (g.bbox[3] - g.bbox[1]);
  const px = polys.map((p) => p.map((ring) => ring.map((c) => { const [x, y] = proj4('EPSG:4326', g.crs, c); return [(x - g.bbox[0]) * sx, (g.bbox[3] - y) * sy]; })));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of px) for (const [x, y] of p[0]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0));
  x1 = Math.min(g.width, Math.ceil(x1)); y1 = Math.min(g.height, Math.ceil(y1));
  if (x1 <= x0 || y1 <= y0) return null;
  const w = x1 - x0, hh = y1 - y0;
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = hh;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.beginPath();
  for (const p of px) for (const ring of p) { ring.forEach(([x, y], k) => (k ? ctx.lineTo(x - x0, y - y0) : ctx.moveTo(x - x0, y - y0))); ctx.closePath(); }
  ctx.fill('evenodd');
  const d = ctx.getImageData(0, 0, w, hh).data;
  const m = new Uint8Array(w * hh);
  for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3] > 127 ? 1 : 0;
  return { x0, y0, w, h: hh, m };
}
export function pixelsInPolygon(geometry, g) {
  const wm = windowMask(geometry, g);
  if (!wm) return [];
  const out = [];
  for (let y = 0; y < wm.h; y++) for (let x = 0; x < wm.w; x++) if (wm.m[y * wm.w + x]) out.push((wm.y0 + y) * g.width + wm.x0 + x);
  return out;
}

const zs = { raster: '', band: '', zones: '', labelField: '', write: true };
export function openZonalStats() {
  const body = h('div');
  const out = h('div', { class: 'results' });
  const draw = () => {
    const rl = rasterLayers();
    const pl = vectorLayers().filter((l) => l.meta.geometryTypes.some((t) => t.includes('Polygon')));
    if (!rl.length || !pl.length) return setKids(body, h('div', { class: 'callout' }, h('p', null, 'Zonal statistics needs a raster layer and a polygon layer. Try the bundled “Demo: analysis zones” from the Catalog tab together with an index result.')));
    if (!getLayer(zs.raster)) zs.raster = rl[0].id;
    if (!getLayer(zs.zones)) zs.zones = pl[0].id;
    const r = getLayer(zs.raster), z = getLayer(zs.zones);
    if (!r.bands[zs.band]) zs.band = r.render.band || Object.keys(r.bands)[0];
    if (!fieldsOf(z).includes(zs.labelField)) zs.labelField = fieldsOf(z).find((f) => /name/i.test(f)) || fieldsOf(z)[0] || '';
    setKids(body, 
      helpBlock({ description: 'Summarises raster values inside each polygon (pixel centres inside the polygon).', input: 'Raster layer + band, polygon layer.', output: 'Table (count, min, max, mean, median, sum, std, range, area), chart, CSV, optional zs_* attribute fields and a graduated map.', limits: 'Polygons are rasterized on the raster grid; zones smaller than a pixel may get no value.' }),
      field('Raster', select(rl.map((x) => ({ value: x.id, label: x.name })), zs.raster, (v) => { zs.raster = v; draw(); })),
      field('Band', select(Object.keys(r.bands), zs.band, (v) => { zs.band = v; })),
      field('Zones (polygons)', select(pl.map((x) => ({ value: x.id, label: x.name })), zs.zones, (v) => { zs.zones = v; draw(); })),
      field('Zone label field', select(['', ...fieldsOf(z)].map((f) => ({ value: f, label: f || '(feature id)' })), zs.labelField, (v) => { zs.labelField = v; })),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: zs.write, onchange: (e) => { zs.write = e.target.checked; } }), 'Write zs_* fields to the polygon layer and map zs_mean'),
      row(btn('Calculate zonal statistics', () => runZonal(out), 'btn primary wide')),
      out);
  };
  draw();
  openPanel('Zonal Statistics', body);
}

function runZonal(out) {
  return runTask('Zonal statistics', async () => {
    const r = getLayer(zs.raster), z = getLayer(zs.zones);
    const arr = r.bands[zs.band], g = r.grid;
    const feats = z.geojson.features.filter((f) => /Polygon/.test(f.geometry?.type));
    if (feats.length > 2000) throw new Error('More than 2000 zones — filter or dissolve the polygon layer first.');
    const pa = pixelAreaM2(g);
    const rows = [];
    for (let k = 0; k < feats.length; k++) {
      if (k % 25 === 0) { setStatus(`Zonal statistics ${k}/${feats.length}…`); await yieldUI(); }
      const f = feats[k];
      const idx = pixelsInPolygon(f.geometry, g);
      const vals = new Float32Array(idx.length);
      idx.forEach((i, j) => { vals[j] = arr[i]; });
      const st = computeStats(vals);
      rows.push({ f, label: zs.labelField ? f.properties[zs.labelField] : `#${f.properties._fid}`, st, areaKm2: (st.count * pa) / 1e6 });
    }
    const hit = rows.filter((x) => x.st.count);
    if (!hit.length) throw new Error('No zone overlaps the raster. Check that both layers cover the same area.');
    const r4 = (v) => (Number.isFinite(v) ? +v.toPrecision(6) : null);
    if (zs.write) {
      snapshot(z);
      for (const x of rows) Object.assign(x.f.properties, { zs_count: x.st.count, zs_min: r4(x.st.min), zs_max: r4(x.st.max), zs_mean: r4(x.st.mean), zs_median: r4(x.st.median), zs_sum: r4(x.st.sum), zs_std: r4(x.st.std), zs_range: r4(x.st.range) });
      updateVector(z);
      z.style.mode = 'graduated'; z.style.field = 'zs_mean'; z.style.ramp = r.render.ramp || 'viridis'; z.style.method = 'quantile'; z.style.nClasses = Math.min(5, hit.length);
      try { buildClasses(z); applyStyle(z); } catch (e) { toast(e.message, 'warn'); }
    }
    const headers = ['zone', 'count', 'min', 'max', 'mean', 'median', 'sum', 'std', 'range', 'area_km2'];
    const csv = [headers, ...rows.map((x) => [x.label, x.st.count, r4(x.st.min), r4(x.st.max), r4(x.st.mean), r4(x.st.median), r4(x.st.sum), r4(x.st.std), r4(x.st.range), r4(x.areaKm2)])];
    const title = `Zonal statistics: ${r.name} (${zs.band}) by ${z.name}`;
    const cb = chartBox(Math.max(200, Math.min(500, hit.length * 18 + 60)));
    const exp = h('div');
    const top = hit.slice().sort((a, b) => b.st.mean - a.st.mean).slice(0, 25);
    const option = { title: { text: `Mean ${zs.band} by zone${hit.length > 25 ? ' (top 25)' : ''}`, textStyle: { fontSize: 12 } }, tooltip: { trigger: 'axis' },
      grid: { left: 110, right: 16, top: 28, bottom: 30 }, xAxis: { type: 'value' }, yAxis: { type: 'category', data: top.map((x) => String(x.label)).reverse(), axisLabel: { fontSize: 10, width: 100, overflow: 'truncate' } },
      series: [{ type: 'bar', data: top.map((x) => +x.st.mean.toFixed(4)).reverse(), itemStyle: { color: '#1d5fa8' } }] };
    const block = h('div', { class: 'result' }, h('h4', null, title),
      h('p', { class: 'small muted' }, `${hit.length} of ${rows.length} zones overlap the raster · pixel ${pxLabel(g)}`),
      h('div', { class: 'table-wrap tall' }, table(headers, csv.slice(1).map((c) => c.map((v) => (typeof v === 'number' ? fmt(v, 4) : v ?? '—'))))),
      cb, exp,
      row(btn('Download CSV', () => download('zonal_statistics.csv', csv.map((c) => c.join(',')).join('\n'), 'text/csv'), 'btn small primary')));
    whenAttached(cb, () => { const c = makeChart(cb, option); setKids(exp, chartExport(c, title, csv)); });
    out.prepend(block);
    pushResult({ kind: 'zonal', title, table: { headers, rows: csv.slice(1) }, chart: option });
    addHistory('Zonal statistics', `${r.name} × ${z.name}`, { band: zs.band, zones: rows.length, writeFields: zs.write }, title, z.id);
  });
}

// ================================================================== Classification
const cl = { src: '', roles: ['blue', 'green', 'red', 'nir', 'swir1', 'swir2'], k: 6, method: 'rf', training: '', classField: '', holdout: 30, trees: 25 };
export function openClassification(defaultMethod) {
  if (defaultMethod) cl.method = defaultMethod;
  const body = h('div');
  const out = h('div', { class: 'results' });
  const draw = () => {
    const rl = rasterLayers();
    if (!rl.length) return setKids(body, noRaster());
    if (!getLayer(cl.src)) cl.src = (rl.find((l) => l.source?.type === 'stac') || rl[0]).id;
    const l = getLayer(cl.src);
    const isStac = l.source?.type === 'stac';
    const bandChoices = isStac ? ['blue', 'green', 'red', 'nir', 'swir1', 'swir2'] : Object.keys(l.bands);
    cl.roles = cl.roles.filter((r) => bandChoices.includes(r));
    if (!cl.roles.length) cl.roles = bandChoices.slice();
    const pl = vectorLayers().filter((v) => v.meta.geometryTypes.some((t) => t.includes('Polygon')));
    if (!getLayer(cl.training)) cl.training = pl[0]?.id || '';
    const tl = getLayer(cl.training);
    if (tl && !fieldsOf(tl).includes(cl.classField)) cl.classField = ([/class/i, /lulc|landuse|land_use|cover/i, /type/i, /name/i].map((re) => fieldsOf(tl).find((f) => re.test(f))).find(Boolean)) || fieldsOf(tl)[0] || '';
    const supervised = cl.method !== 'kmeans';
    setKids(body, 
      helpBlock({
        description: 'Land-use / land-cover classification of a multiband image. Unsupervised: k-means clusters. Supervised: Random Forest (CART trees, Gini) or minimum distance to class means, trained on your polygons.',
        input: 'Multiband raster (satellite scene layer); for supervised methods a polygon layer with a class field (draw polygons, then fill the field in the attribute table).',
        output: 'Class raster, class areas, and — supervised — a confusion matrix with overall accuracy, kappa, producer\'s and user\'s accuracy from a random hold-out of training pixels.',
        limits: 'Hold-out pixels come from the same polygons as training pixels (spatially autocorrelated), so accuracy is optimistic; digitise separate validation polygons for a rigorous assessment. SVM is not implemented in the browser build.',
      }),
      field('Image', select(rl.map((x) => ({ value: x.id, label: x.name })), cl.src, (v) => { cl.src = v; draw(); })),
      section('Bands used',
        h('div', { class: 'chips' }, bandChoices.map((b) => h('label', { class: 'chip check' },
          h('input', { type: 'checkbox', checked: cl.roles.includes(b), onchange: (e) => { cl.roles = e.target.checked ? [...cl.roles, b] : cl.roles.filter((x) => x !== b); } }), ROLE_LABEL[b] || b))),
        isStac ? h('p', { class: 'hint' }, 'Missing bands are read from the source scene on the same grid.') : null),
      field('Method', select([{ value: 'rf', label: 'Random Forest (supervised)' }, { value: 'mindist', label: 'Minimum distance (supervised)' }, { value: 'kmeans', label: 'K-means (unsupervised)' }], cl.method, (v) => { cl.method = v; draw(); })),
      supervised ? section('Training data',
        pl.length ? [
          field('Training polygons', select(pl.map((x) => ({ value: x.id, label: x.name })), cl.training, (v) => { cl.training = v; draw(); })),
          tl ? field('Class field', select(fieldsOf(tl), cl.classField, (v) => { cl.classField = v; })) : null,
          field('Hold-out for validation (%)', num(cl.holdout, { min: 0, max: 60, onchange: (e) => { cl.holdout = +e.target.value; } })),
          cl.method === 'rf' ? field('Trees', num(cl.trees, { min: 5, max: 100, onchange: (e) => { cl.trees = +e.target.value; } })) : null,
        ] : h('p', { class: 'callout small' }, 'Draw training polygons (Draw → Polygon), add a text field such as “class” in the attribute table and enter class names (Water, Built-up, Vegetation…).'))
        : field('Number of clusters (k)', num(cl.k, { min: 2, max: 20, onchange: (e) => { cl.k = +e.target.value; } })),
      row(btn('Run classification', () => runClassification(out), 'btn primary wide')),
      out);
  };
  draw();
  openPanel('LULC Classification Lab', body);
}

function runClassification(out) {
  return runTask('Classification', async () => {
    const l = getLayer(cl.src);
    if (cl.roles.length < 1) throw new Error('Select at least one band.');
    const r = await loadBands({ type: 'layer', layer: l }, cl.roles, { mapping: Object.fromEntries(cl.roles.map((b) => [b, b])) });
    const g = r.grid, n = g.width * g.height, nf = cl.roles.length;
    const B = cl.roles.map((b) => r.bands[b]);
    const valid = (i) => { for (let f = 0; f < nf; f++) if (B[f][i] !== B[f][i]) return false; return true; };
    const vec = (i, v) => { for (let f = 0; f < nf; f++) v[f] = B[f][i]; return v; };
    const rand = rng(11);
    let model, names, colors, acc = null, trainInfo = '';
    if (cl.method === 'kmeans') {
      const cand = [];
      for (let i = 0; i < n; i++) if (valid(i)) cand.push(i);
      if (cand.length < cl.k) throw new Error('Not enough valid pixels.');
      const sample = shuffle(cand, rand).slice(0, 20000);
      const X = new Float32Array(sample.length * nf);
      sample.forEach((i, j) => { for (let f = 0; f < nf; f++) X[j * nf + f] = B[f][i]; });
      model = kmeans(X, nf, cl.k);
      names = Array.from({ length: cl.k }, (_, c) => `Cluster ${c + 1}`);
      colors = Array.from({ length: cl.k }, (_, c) => CATEGORY_COLORS[c % 20]);
      trainInfo = `k-means on ${sample.length} sampled pixels, ${model.iterations} iterations.`;
    } else {
      const tl = getLayer(cl.training);
      if (!tl || !cl.classField) throw new Error('Choose a training polygon layer and its class field.');
      const polys = tl.geojson.features.filter((f) => /Polygon/.test(f.geometry?.type) && f.properties[cl.classField] != null && f.properties[cl.classField] !== '');
      names = [...new Set(polys.map((f) => String(f.properties[cl.classField])))].sort();
      if (names.length < 2) throw new Error(`The field “${cl.classField}” needs at least two different class values in the training polygons.`);
      if (names.length > 60) throw new Error('Too many classes (max 60).');
      const per = names.map(() => []);
      for (const f of polys) { const c = names.indexOf(String(f.properties[cl.classField])); for (const i of pixelsInPolygon(f.geometry, g)) if (valid(i)) per[c].push(i); }
      const empty = names.filter((_, c) => !per[c].length);
      if (empty.length) {
        if (names.length - empty.length < 2) throw new Error(`Training polygons of at least two classes must overlap the image. No valid pixels for: ${empty.join(', ')}.`);
        toast(`Skipped class(es) without image pixels: ${empty.join(', ')}.`, 'warn');
        for (let c = names.length - 1; c >= 0; c--) if (!per[c].length) { names.splice(c, 1); per.splice(c, 1); }
      }
      const train = [], test = [];
      per.forEach((idx, c) => {
        const s = shuffle(idx, rand).slice(0, 3000);
        const nt = Math.round((s.length * cl.holdout) / 100);
        s.forEach((i, j) => (j < nt && s.length > 4 ? test : train).push([i, c]));
      });
      const X = new Float32Array(train.length * nf), y = new Int32Array(train.length);
      train.forEach(([i, c], j) => { y[j] = c; for (let f = 0; f < nf; f++) X[j * nf + f] = B[f][i]; });
      model = cl.method === 'rf' ? trainRandomForest(X, y, nf, names.length, { trees: cl.trees }) : trainMinDistance(X, y, nf, names.length);
      const style = tl.style.mode === 'categorized' && tl.style.field === cl.classField ? tl.style.classes : [];
      colors = names.map((nm, c) => style.find((s) => String(s.value) === nm)?.color || CATEGORY_COLORS[c % 20]);
      if (test.length) {
        const v = new Array(nf);
        acc = accuracy(test.map((t) => t[1]), test.map(([i]) => predict(model, vec(i, v))), names.length);
      }
      trainInfo = `${train.length} training / ${test.length} validation pixels from ${polys.length} polygons.`;
    }
    const res = new Float32Array(n);
    const v = new Array(nf);
    for (let i = 0; i < n; i++) {
      if (i % 200000 === 0) { setStatus(`Classifying ${Math.round((100 * i) / n)}%…`); await yieldUI(); }
      res[i] = valid(i) ? predict(model, vec(i, v)) + 1 : NaN;
    }
    const classes = names.map((nm, c) => [c + 0.5, c + 1.5, nm, colors[c]]);
    const method = { rf: `Random Forest (${cl.trees} trees)`, mindist: 'Minimum distance', kmeans: `K-means (k=${cl.k})` }[cl.method];
    const layer = addRasterLayer({
      name: `LULC ${method} · ${l.name}`, grid: g, bands: { class: res }, render: { mode: 'classes', band: 'class', classes },
      meta: { kind: 'Analysis product (classification)', method, bands: cl.roles.join(', '), source: l.name, training: trainInfo, overallAccuracy: acc ? `${fmt(acc.oa * 100, 1)}%` : 'n/a', kappa: acc ? fmt(acc.kappa, 3) : 'n/a', pixelSize: pxLabel(g) },
    });
    const areas = classAreas(res, classes, g);
    const block = h('div', { class: 'result' }, h('h4', null, layer.name), h('p', { class: 'small muted' }, trainInfo), areaTable(areas));
    if (acc) {
      const pct = (x) => (Number.isFinite(x) ? `${fmt(x * 100, 1)}%` : '—');
      block.append(
        h('h5', null, 'Accuracy assessment (hold-out pixels)'),
        h('dl', { class: 'kv' }, h('dt', null, 'Overall accuracy'), h('dd', null, pct(acc.oa)), h('dt', null, 'Kappa coefficient'), h('dd', null, fmt(acc.kappa, 3)), h('dt', null, 'Validation pixels'), h('dd', null, acc.n)),
        h('div', { class: 'table-wrap' }, table(['Reference ↓ / Predicted →', ...names, "Producer's"],
          [...acc.matrix.map((rw, c) => [h('b', null, names[c]), ...rw.map((x, j) => (j === c ? h('b', null, x) : x)), pct(acc.producers[c])]),
            [h('b', null, "User's"), ...acc.users.map(pct), '']], { cls: 'data-table compact' })));
    }
    if (cl.method === 'kmeans') block.append(h('p', { class: 'hint' }, 'Rename clusters (e.g. “Water”) in Layer properties → Classes.'));
    block.append(row(btn('Export GeoTIFF', () => {
      import('./raster.js').then(({ encodeGeoTIFF }) => download(`${layer.name.replace(/\W+/g, '_')}.tif`, new Blob([encodeGeoTIFF(res, g, -9999)], { type: 'image/tiff' })));
    }, 'btn small primary'),
    btn('Areas CSV', () => download('class_areas.csv', [['class', 'pixels', 'area_km2', 'percent'], ...areas.map((a) => [a.label, a.count, a.areaKm2.toFixed(5), a.pct.toFixed(3)])].map((x) => x.join(',')).join('\n'), 'text/csv'), 'btn small')));
    out.prepend(block);
    pushResult({ kind: 'classification', title: layer.name, layerId: layer.id, areas, accuracy: acc && { oa: acc.oa, kappa: acc.kappa, names, matrix: acc.matrix, producers: acc.producers, users: acc.users }, notes: [trainInfo] });
    addHistory('Classification', l.name, { method, bands: cl.roles.join(','), classes: names.length }, layer.name, layer.id);
  });
}
