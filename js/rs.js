// Remote sensing labs: Spectral Index Lab, Change Detection, Time Series,
// Land Surface Temperature and Vegetation Condition (VCI / TCI / VHI).
// All computations run on reflectance / Kelvin values read from COGs, on the
// image's native projected grid (never on rendered colours).
import { INDICES, INDEX_BY_ID, ROLE_LABEL } from './config.js';
import { state } from './map.js';
import { h, bus, runTask, fmt, slug, setStatus, setKids } from './util.js';
import { openPanel, field, select, btn, row, section, num, table, helpBlock } from './ui.js';
import {
  computeIndex, computeStats, classAreas, histogram, applyMask, polygonMask, resolveAsset,
  itemEPSG, pixelSize, encodeGeoTIFF, resolutionNote, maxMegapixels,
} from './raster.js';
import { addRasterLayer, getLayer, rasterLayers } from './layers.js';
import { readSceneFor, sceneLabel, extentForAnalysis } from './stac.js';
import { addHistory } from './project.js';
import { chartBox, makeChart, histogramChart, chartExport } from './charts.js';
import { download } from './util.js';

// ================================================================== shared helpers
export const analysableScenes = (role = 'red') => state.stac.results.filter((e) => resolveAsset(e.item, role));

/** Source options: STAC search results + raster layers. value = 'stac:<i>' | 'lyr:<id>' */
export function sourceOptions({ scenes = true, layers = true, role = 'red' } = {}) {
  const opts = [];
  if (scenes) {
    state.stac.results.forEach((e, i) => {
      if (!resolveAsset(e.item, role)) return;
      const cc = e.item.properties['eo:cloud_cover'];
      opts.push({ value: `stac:${i}`, label: `${sceneLabel(e.item)}${cc != null ? ` · ☁ ${fmt(cc, 0)}%` : ''}`, group: 'STAC search results' });
    });
  }
  if (layers) rasterLayers().forEach((l) => opts.push({ value: `lyr:${l.id}`, label: l.name, group: 'Raster layers' }));
  return opts;
}
export function resolveSource(v) {
  if (!v) return null;
  if (v.startsWith('stac:')) { const entry = state.stac.results[+v.slice(5)]; return entry ? { type: 'stac', entry } : null; }
  const layer = getLayer(v.slice(4));
  return layer ? { type: 'layer', layer } : null;
}
export const needsMapping = (src) => src?.type === 'layer' && src.layer.source?.type !== 'stac';

/** Load spectral roles for a source on a single grid. */
export async function loadBands(src, roles, { mapping = {}, cloudMask = true, maxSize = Infinity, grid = null } = {}) {
  if (!src) throw new Error('Choose an input image first.');
  if (src.type === 'stac') {
    const it = src.entry.item;
    const r = await readSceneFor(src.entry, roles, extentForAnalysis(), { maxSize, cloudMask, grid });
    return {
      ...r, label: sceneLabel(it), date: it.properties.datetime,
      meta: { provider: src.entry.catalog.name, collection: it.collection, stacItemId: it.id, acquisition: it.properties.datetime, cloudCover: it.properties['eo:cloud_cover'], platform: it.properties.platform },
    };
  }
  const l = src.layer;
  const bands = {}, missing = [];
  for (const r of roles) {
    const k = mapping[r] || (l.bands[r] ? r : null);
    if (k && l.bands[k]) bands[r] = l.bands[k]; else missing.push(r);
  }
  if (missing.length && l.source?.type === 'stac') {
    const rd = await readSceneFor(l.source.entry, missing, null, { grid: l.grid, cloudMask: false });
    for (const m of missing) { l.bands[m] = rd.bands[m]; bands[m] = rd.bands[m]; }
    l.meta.bands = Object.keys(l.bands);
  } else if (missing.length) {
    throw new Error(`Selected raster does not contain the required ${missing.map((m) => ROLE_LABEL[m] || m).join(', ')} band. Assign the bands under “Band mapping”.`);
  }
  return { grid: l.grid, bands, maskedFraction: 0, label: l.name, date: l.meta.acquisition, meta: { source: l.meta.stacItemId || l.meta.source || l.name, acquisition: l.meta.acquisition } };
}

/** Mask of the current AOI on a grid; throws if the AOI misses the grid. */
export function aoiMask(grid) {
  if (!state.aoi) return null;
  const m = polygonMask(state.aoi.geometry, grid);
  let any = 0;
  for (let i = 0; i < m.length; i++) if (m[i]) { any = 1; break; }
  if (!any) throw new Error('The area of interest is outside the image extent.');
  return m;
}

/** Raster layers on the map that show the same STAC scene as `src`. */
const twinsOf = (src) => (src?.type === 'stac' ? rasterLayers().filter((l) => l.source?.entry?.item?.id === src.entry.item.id && l.grid) : []);
/**
 * Output-resolution choice shared by the labs (v2.8). o.res: 'native' | 'match' | 'custom'.
 * Default: match the image of the same scene already on the map, else native pixels.
 */
export function resolutionUI(o, src, redraw) {
  if (src?.type === 'layer') {
    const g = src.layer.grid;
    return section('Output resolution',
      h('p', { class: 'small' }, `Same grid as the image layer — ${g.width} × ${g.height} px, pixel ${pxLabel(g)}.`),
      g.nativeRes ? h('p', { class: 'hint' }, resolutionNote(g)) : null);
  }
  const tw = twinsOf(src);
  if (!o.resTouched) o.res = tw.length ? 'match' : 'native';
  if (o.res === 'match' && !tw.length) o.res = 'native';
  const opts = [
    ...(tw.length ? [{ value: 'match', label: `Same pixels as “${tw[0].name}” on the map` }] : []),
    { value: 'native', label: 'Original resolution (native sensor pixels)' },
    { value: 'custom', label: 'Custom maximum size (faster preview)' },
  ];
  return section('Output resolution',
    field('Resolution', select(opts, o.res, (v) => { o.res = v; o.resTouched = true; redraw?.(); })),
    o.res === 'custom' ? field('Max size (pixels per side)', num(o.maxSize, { min: 128, max: 8192, onchange: (e) => { o.maxSize = +e.target.value || 1400; } }))
      : h('p', { class: 'hint' }, o.res === 'match' ? 'The result lines up pixel-for-pixel with the image on the map (same grid and resolution).'
        : `Every native pixel is kept (10 m for Sentinel-2, 30 m for Landsat) up to ${maxMegapixels()} megapixels per band; larger areas are reduced and the result tells you. Change the limit in Tools → Appearance & performance.`));
}
/** loadBands options for the chosen resolution. */
export function resolutionOpts(o, src) {
  if (o.res === 'match') { const t = twinsOf(src)[0]; if (t) return { grid: t.grid }; }
  return { maxSize: o.res === 'custom' ? o.maxSize : Infinity };
}
export const pxLabel = (g) => { const [x, y] = pixelSize(g); return `${fmt(Math.abs(x), 1)} × ${fmt(Math.abs(y), 1)} ${g.crs === 'EPSG:4326' ? '°' : 'm'}`; };
const safeClasses = (cls) => cls.map((c) => [Math.max(c[0], -1e12), Math.min(c[1], 1e12), c[2], c[3]]);

export function statsRows(st, unit = '') {
  const u = unit ? ` ${unit}` : '';
  return [
    ['Valid pixels', fmt(st.count, 0)], ['NoData / masked', fmt(st.nodataCount ?? 0, 0)],
    ['Minimum', fmt(st.min, 4) + u], ['Maximum', fmt(st.max, 4) + u], ['Mean', fmt(st.mean, 4) + u],
    ['Median', fmt(st.median, 4) + u], ['Std. deviation', fmt(st.std, 4)], ['Range', fmt(st.range, 4)],
    ['2nd / 98th pct.', `${fmt(st.p2, 3)} / ${fmt(st.p98, 3)}`], ['Valid area', `${fmt(st.areaKm2, 3)} km²`],
  ];
}
const kv = (rows) => h('dl', { class: 'kv' }, rows.flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)]));

export function areaTable(areas, unitLabel = 'Class') {
  return table([unitLabel, 'Pixels', 'Area (km²)', '%'], areas.map((a) => [
    h('span', null, h('span', { class: 'sw sw-poly', style: { '--c': a.color, '--s': 'transparent' } }), ' ', a.label),
    fmt(a.count, 0), fmt(a.areaKm2, 3), `${fmt(a.pct, 1)}%`]));
}
const areaCSV = (areas) => [['class', 'min', 'max', 'pixels', 'area_km2', 'percent'], ...areas.map((a) => [a.label, a.min, a.max, a.count, +a.areaKm2.toFixed(5), +a.pct.toFixed(3)])];
const statsCSV = (st) => [['statistic', 'value'], ...Object.entries(st).map(([k, v]) => [k, v])];

/** Attach a chart once the element is in the DOM (ECharts needs a size). */
export function whenAttached(el, fn) {
  const tick = () => (el.isConnected ? fn() : requestAnimationFrame(tick));
  requestAnimationFrame(tick);
}

/** Store a result for the report generator and results panel. */
export function pushResult(r) {
  state.results.push({ id: Date.now() + Math.random(), date: new Date().toISOString(), ...r });
  bus.emit('results');
}

/** Standard result block: stats, optional class table, histogram, exports. */
export function resultBlock({ title, layer, arr, stats, unit = '', areas = null, histRange, color = '#1d5fa8', notes = [] }) {
  const hr = histRange || [stats.p2, stats.p98];
  const lo = Math.min(hr[0], hr[1]), hi = Math.max(hr[0], hr[1]) || lo + 1;
  const hist = histogram(arr, lo, hi === lo ? lo + 1e-6 : hi, 40);
  const cb = chartBox(200);
  const exp = h('div');
  const el = h('div', { class: 'result' },
    h('h4', null, title),
    notes.length ? h('ul', { class: 'notes small' }, notes.map((n) => h('li', null, n))) : null,
    kv(statsRows(stats, unit)),
    areas ? areaTable(areas) : null,
    cb, exp,
    row(
      btn('Export GeoTIFF', () => {
        const band = Object.keys(layer.bands)[0];
        download(`${slug(layer.name)}.tif`, new Blob([encodeGeoTIFF(layer.bands[band], layer.grid, -9999)], { type: 'image/tiff' }));
      }, 'btn small primary'),
      btn('Stats CSV', () => download(`${slug(title)}_stats.csv`, [...statsCSV(stats), ...(areas ? [[], ...areaCSV(areas)] : [])].map((r) => r.join(',')).join('\n'), 'text/csv'), 'btn small')));
  whenAttached(cb, () => {
    el.scrollIntoView({ block: 'start', behavior: 'smooth' });
    const c = histogramChart(cb, hist, { title: 'Histogram', color, xName: unit || 'Value' });
    setKids(exp, chartExport(c, `${title} histogram`, [['bin_center', 'pixels'], ...hist.counts.map((v, k) => [+(hist.edges[k] + hist.width / 2).toPrecision(5), v])]));
  });
  pushResult({ kind: 'raster-stats', title, layerId: layer.id, unit, stats, areas, hist, notes });
  return el;
}

function noScenesHelp(what = 'an image') {
  return h('div', { class: 'callout' },
    h('p', null, `No input available. Search satellite imagery first, or add a GeoTIFF / COG, then choose ${what} here.`),
    row(btn('Open Earth Observation Explorer', () => bus.emit('open-tool', 'stac-search'), 'btn primary')));
}

function mappingUI(src, roles, mapping) {
  if (!needsMapping(src)) return null;
  const keys = Object.keys(src.layer.bands);
  const rgb = !src.layer.bands.nir && (keys.length === 3 || (keys.length === 4 && +src.layer.meta?.bitsPerSample === 8)); // RGB(A) photo / drone image: band 1 = red
  const guess = rgb ? { red: 0, green: 1, blue: 2, nir: 3 } : { blue: 0, green: 1, red: 2, nir: 3, swir1: 4, swir2: 5 };
  return section('Band mapping', h('p', { class: 'hint' }, 'Assign the layer bands to spectral roles. Values must be surface reflectance (0–1) for published index thresholds to apply.'),
    roles.map((r) => {
      if (!mapping[r]) mapping[r] = src.layer.bands[r] ? r : keys[guess[r]] || keys[0];
      return field(ROLE_LABEL[r] || r, select(keys, mapping[r], (v) => { mapping[r] = v; }));
    }));
}

function indexInfo(def) {
  return h('div', { class: 'index-card' },
    h('div', { class: 'formula' }, def.formula),
    h('p', { class: 'small' }, h('b', null, 'Required bands: '), def.bands.map((b) => ROLE_LABEL[b] || b).join(', ')),
    h('p', { class: 'small' }, def.desc),
    h('p', { class: 'small' }, h('b', null, 'Interpretation: '), def.interp));
}

const indexOptions = (filter = () => true) => INDICES.filter(filter).map((i) => ({ value: i.id, label: `${i.id} — ${i.name}`, group: i.group }));
const checkbox = (label, checked, on, attrs = {}) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked, onchange: (e) => on(e.target.checked), ...attrs }), label);

// ================================================================== Spectral Index Lab
const lab = { src: '', index: 'NDVI', cloud: true, clip: true, maxSize: 1400, res: 'native', classify: false, mapping: {} };

export function openIndexLab(opts = {}) {
  if (opts.index) lab.index = opts.index;
  if (opts.src) lab.src = opts.src;
  const out = h('div', { class: 'results' });
  const body = h('div');
  const draw = () => {
    const opts2 = sourceOptions();
    if (!opts2.find((o) => o.value === lab.src)) lab.src = opts2[0]?.value || '';
    let def = INDEX_BY_ID[lab.index];
    const src = resolveSource(lab.src);
    const rgbOnly = src?.type === 'layer' && src.layer.bands.red && src.layer.bands.green && !src.layer.bands.nir && !src.layer.bands.swir1;
    if (rgbOnly && def.bands.some((b) => !src.layer.bands[b]) && lab.autoRGB !== src.layer.id) { lab.autoRGB = src.layer.id; lab.index = 'GLI'; def = INDEX_BY_ID.GLI; }
    setKids(body, 
      helpBlock({
        description: 'Computes a spectral index from surface-reflectance bands of a satellite scene or raster layer, on the image\'s own projected grid.',
        input: 'A STAC scene (Sentinel-2 L2A, Landsat C2 L2…) or a multiband raster layer; optional AOI.',
        output: 'Float32 index raster (map layer), statistics, histogram, class areas, GeoTIFF/CSV export.',
        limits: 'Scenes are read over the AOI (or current view) at their original pixel size by default (or on the same grid as the image on the map); very large areas are reduced to the pixel limit and the result reports the pixel size.',
      }),
      section('1 · Image',
        opts2.length ? field('Input image', select(opts2, lab.src, (v) => { lab.src = v; lab.mapping = {}; draw(); })) : noScenesHelp()),
      section('2 · Index',
        rgbOnly ? h('p', { class: 'callout small' }, 'RGB image (no near-infrared band): use the RGB / drone indices — GLI, VARI, NGRDI, ExG or RGBVI. NDVI needs a NIR band.') : null,
        field('Index', select(indexOptions(), lab.index, (v) => { lab.index = v; draw(); })),
        indexInfo(def)),
      mappingUI(src, def.bands, lab.mapping),
      section('3 · Area & options',
        h('p', { class: 'small' }, state.aoi ? 'An AOI is set.' : 'No AOI set — the current map view is used.'),
        state.aoi ? checkbox('Clip result to AOI polygon', lab.clip, (v) => { lab.clip = v; }) : null,
        src?.type === 'stac' ? checkbox('Mask clouds, shadows & NoData (SCL / QA_PIXEL)', lab.cloud, (v) => { lab.cloud = v; }) : null,
        def.classes ? checkbox('Render as interpretation classes', lab.classify, (v) => { lab.classify = v; }) : null),
      resolutionUI(lab, src, draw),
      row(btn(`Calculate ${def.id}`, () => runIndex(out), 'btn primary wide', { disabled: !src })),
      out);
  };
  draw();
  openPanel('Spectral Index Lab', body);
}

function runIndex(out) {
  return runTask(`Calculate ${lab.index}`, async () => {
    const def = INDEX_BY_ID[lab.index];
    const src = resolveSource(lab.src);
    const r = await loadBands(src, def.bands, { mapping: lab.mapping, cloudMask: lab.cloud, ...resolutionOpts(lab, src) });
    const n = r.grid.width * r.grid.height;
    let arr = computeIndex(def, r.bands, n);
    const mask = lab.clip ? aoiMask(r.grid) : null;
    if (mask) arr = applyMask(arr, mask);
    const st = computeStats(arr, r.grid);
    if (!st.count) throw new Error('No valid pixels: the area is fully clouded, NoData or outside the AOI.');
    const render = lab.classify && def.classes
      ? { mode: 'classes', band: def.id, classes: safeClasses(def.classes) }
      : { mode: 'single', band: def.id, ramp: def.ramp, min: def.range[0], max: def.range[1] };
    const layer = addRasterLayer({
      name: `${def.id} · ${r.label}`, grid: r.grid, bands: { [def.id]: arr }, render,
      meta: {
        kind: 'Analysis product (index values)', index: def.id, formula: def.formula, units: 'dimensionless', ...r.meta,
        pixelSize: pxLabel(r.grid), resolution: resolutionNote(r.grid) || 'same grid as the source layer', cloudMasking: src.type === 'stac' ? (lab.cloud ? `${fmt(r.maskedFraction * 100, 1)}% of pixels masked` : 'off') : 'n/a',
        clippedToAOI: mask ? 'yes' : 'no',
      },
    });
    const areas = def.classes ? classAreas(arr, def.classes, r.grid) : null;
    const notes = [`Grid ${r.grid.width} × ${r.grid.height} px, ${r.grid.crs}, pixel ${pxLabel(r.grid)}.`, ...(resolutionNote(r.grid) ? [resolutionNote(r.grid)] : [])];
    if (r.maskedFraction > 0.3) notes.push(`${fmt(r.maskedFraction * 100, 0)}% of pixels were masked as cloud/shadow/NoData — statistics describe the clear pixels only.`);
    out.prepend(resultBlock({ title: `${def.id} — ${r.label}`, layer, arr, stats: st, areas, histRange: def.range, color: '#2e7d32', notes }));
    addHistory(`Spectral index ${def.id}`, r.label, { formula: def.formula, cloudMask: lab.cloud, aoi: !!mask, resolution: lab.res, pixel: pxLabel(r.grid) }, layer.name, layer.id);
  });
}

// ================================================================== Change Detection
const cd = { before: '', after: '', index: 'NDVI', threshold: 0.1, cloud: true, clip: true, maxSize: 1200, res: 'native' };
const DNBR_CLASSES = [
  [-1e12, -0.25, 'Enhanced regrowth (high)', '#1a9850'], [-0.25, -0.1, 'Enhanced regrowth (low)', '#91cf60'],
  [-0.1, 0.1, 'Unburned', '#e0e0e0'], [0.1, 0.27, 'Low severity', '#fee08b'], [0.27, 0.44, 'Moderate-low severity', '#fc8d59'],
  [0.44, 0.66, 'Moderate-high severity', '#d73027'], [0.66, 1e12, 'High severity', '#67001f'],
];

export function openChangeLab() {
  const out = h('div', { class: 'results' });
  const body = h('div');
  const draw = () => {
    const opts = sourceOptions();
    if (!opts.find((o) => o.value === cd.before)) cd.before = opts[1]?.value || opts[0]?.value || '';
    if (!opts.find((o) => o.value === cd.after)) cd.after = opts[0]?.value || '';
    const isNBR = cd.index === 'NBR';
    setKids(body, 
      helpBlock({
        description: 'Image differencing of a spectral index between two dates. For NBR the burn-severity convention dNBR = NBR(before) − NBR(after) is used with USGS FIREMON classes.',
        formula: isNBR ? 'dNBR = NBR_before − NBR_after' : `Δ${cd.index} = ${cd.index}_after − ${cd.index}_before`,
        input: 'Two STAC scenes from the same tile / path-row (same CRS), or two single-band raster layers on an identical grid.',
        output: 'Change raster, change classes, changed area and percentage, chart.',
        limits: 'Different sensors, seasons or illumination produce apparent change. Use cloud-free, same-season scenes.',
      }),
      opts.length < 2 ? noScenesHelp('two dates') : [
        section('Dates',
          field('Before', select(opts, cd.before, (v) => { cd.before = v; draw(); })),
          field('After', select(opts, cd.after, (v) => { cd.after = v; }))),
        section('Method',
          field('Index', select(indexOptions((i) => ['NDVI', 'NDWI', 'MNDWI', 'NDBI', 'NBR', 'NDMI', 'EVI', 'SAVI', 'BSI', 'NDSI'].includes(i.id)), cd.index, (v) => { cd.index = v; draw(); }), 'Ignored when both inputs are single-band layers (their values are differenced directly).'),
          isNBR ? h('p', { class: 'hint' }, 'dNBR classes: USGS FIREMON (Key & Benson 2006).')
            : field('Change threshold (|Δ| ≥)', num(cd.threshold, { min: 0, step: 0.01, onchange: (e) => { cd.threshold = +e.target.value; } })),
          state.aoi ? checkbox('Clip to AOI polygon', cd.clip, (v) => { cd.clip = v; }) : null,
          checkbox('Mask clouds (STAC scenes)', cd.cloud, (v) => { cd.cloud = v; })),
        resolutionUI(cd, resolveSource(cd.before), draw),
        row(btn('Run change detection', () => runChange(out), 'btn primary wide')),
      ],
      out);
  };
  draw();
  openPanel('Change Detection Lab', body);
}

function singleBand(l) { const k = l.render.band || Object.keys(l.bands)[0]; return l.bands[k]; }

function runChange(out) {
  return runTask('Change detection', async () => {
    const A = resolveSource(cd.before), B = resolveSource(cd.after);
    if (!A || !B) throw new Error('Choose both a before and an after image.');
    if (cd.before === cd.after) throw new Error('Before and after are the same image.');
    const def = INDEX_BY_ID[cd.index];
    let grid, va, vb, la, lb, label;
    const direct = A.type === 'layer' && B.type === 'layer' && Object.keys(A.layer.bands).length === 1 && Object.keys(B.layer.bands).length === 1;
    if (direct) {
      if (!sameGridSafe(A.layer.grid, B.layer.grid)) throw new Error('The two layers are not on the same grid (CRS, extent and size must match). Compute both from scenes of the same tile over the same AOI.');
      grid = A.layer.grid; va = singleBand(A.layer); vb = singleBand(B.layer); la = A.layer.name; lb = B.layer.name; label = 'Δ value';
    } else {
      const ra = await loadBands(A, def.bands, { cloudMask: cd.cloud, ...resolutionOpts(cd, A) });
      grid = ra.grid;
      let rb;
      if (B.type === 'stac') rb = await loadBands(B, def.bands, { cloudMask: cd.cloud, grid });
      else {
        rb = await loadBands(B, def.bands);
        if (!sameGridSafe(rb.grid, grid)) throw new Error('The after layer is not on the same grid as the before image. Use two STAC scenes of the same tile, or two layers read over the same AOI.');
      }
      const n = grid.width * grid.height;
      va = computeIndex(def, ra.bands, n); vb = computeIndex(def, rb.bands, n);
      la = ra.label; lb = rb.label; label = cd.index === 'NBR' ? 'dNBR' : `Δ${cd.index}`;
    }
    const n = grid.width * grid.height;
    const nbr = !direct && cd.index === 'NBR';
    let diff = new Float32Array(n);
    for (let i = 0; i < n; i++) diff[i] = nbr ? va[i] - vb[i] : vb[i] - va[i];
    const mask = cd.clip ? aoiMask(grid) : null;
    if (mask) diff = applyMask(diff, mask);
    const st = computeStats(diff, grid);
    if (!st.count) throw new Error('No overlapping valid pixels between the two dates (clouds or NoData).');
    const t = Math.abs(cd.threshold);
    const classes = nbr ? DNBR_CLASSES : [[-1e12, -t, 'Decrease', '#d73027'], [-t, t, 'No significant change', '#e0e0e0'], [t, 1e12, 'Increase', '#1a9850']];
    const areas = classAreas(diff, classes, grid);
    const m = Math.max(Math.abs(st.p2), Math.abs(st.p98), 0.05);
    const layer = addRasterLayer({
      name: `${label} ${la} → ${lb}`, grid, bands: { [label]: diff },
      render: nbr ? { mode: 'classes', band: label, classes: DNBR_CLASSES } : { mode: 'single', band: label, ramp: 'diverging', min: -m, max: m, invert: false },
      meta: { kind: 'Analysis product (change)', method: nbr ? 'dNBR = NBR_before − NBR_after' : `${label} = after − before`, before: la, after: lb, threshold: nbr ? 'USGS FIREMON classes' : t, pixelSize: pxLabel(grid) },
    });
    const block = resultBlock({ title: `${label}: ${la} → ${lb}`, layer, arr: diff, stats: st, areas, histRange: [-m, m], color: '#1d5fa8',
      notes: [`Changed area (|Δ| ≥ ${nbr ? '0.1' : t}): ${fmt(areas.filter((a) => a.label !== 'No significant change' && a.label !== 'Unburned').reduce((s, a) => s + a.areaKm2, 0), 3)} km² (${fmt(areas.filter((a) => a.label !== 'No significant change' && a.label !== 'Unburned').reduce((s, a) => s + a.pct, 0), 1)}%).`] });
    const cb = chartBox(180);
    block.append(cb);
    whenAttached(cb, () => {
      const c = makeChart(cb, { title: { text: 'Area by change class (km²)', textStyle: { fontSize: 12 } }, xAxis: { type: 'category', data: areas.map((a) => a.label), axisLabel: { rotate: 20, fontSize: 10 } }, yAxis: { type: 'value' },
        series: [{ type: 'bar', data: areas.map((a) => ({ value: +a.areaKm2.toFixed(4), itemStyle: { color: a.color } })) }], grid: { bottom: 60, left: 52, right: 12, top: 30 } });
      block.append(chartExport(c, `${label} change areas`, areaCSV(areas)));
    });
    out.prepend(block);
    addHistory('Change detection', `${la} → ${lb}`, { method: label, threshold: nbr ? 'FIREMON' : t, aoi: !!mask }, layer.name, layer.id);
  });
}
function sameGridSafe(a, b) {
  return a.crs === b.crs && a.width === b.width && a.height === b.height && a.bbox.every((v, i) => Math.abs(v - b.bbox[i]) < 1e-6 * Math.max(1, Math.abs(v)));
}

// ================================================================== Time Series Explorer
const ts = { index: 'NDVI', max: 12, size: 256, cloud: true, minValid: 20 };

export function openTimeSeries() {
  const out = h('div', { class: 'results' });
  const body = h('div');
  const draw = () => {
    const scenes = analysableScenes();
    setKids(body, 
      helpBlock({
        description: 'Reads every scene of the current STAC search over the AOI (or view), computes the index per scene and summarises it through time.',
        input: 'STAC search results (search a date range first), an index, the AOI or current view.',
        output: 'Line chart (mean, median, ±1σ), linear trend, monthly & annual means, table, PNG/SVG/CSV/Excel export.',
        limits: 'Each scene is read at reduced resolution (“sample size”) for speed; means are area-weighted over clear pixels. Scenes with too few clear pixels are skipped.',
      }),
      scenes.length < 2 ? noScenesHelp('a date range with several scenes') : [
        section('Series',
          h('p', { class: 'small' }, `${scenes.length} scene(s) available from the last search · area: ${state.aoi ? 'AOI polygon' : 'current map view'}.`),
          field('Index', select(indexOptions(), ts.index, (v) => { ts.index = v; })),
          field('Maximum scenes', num(ts.max, { min: 2, max: 60, onchange: (e) => { ts.max = +e.target.value || 12; } }), 'The newest scenes are used first.'),
          field('Sample size (pixels per side)', num(ts.size, { min: 64, max: 1024, onchange: (e) => { ts.size = +e.target.value || 256; } })),
          field('Minimum clear pixels (%)', num(ts.minValid, { min: 0, max: 100, onchange: (e) => { ts.minValid = +e.target.value; } })),
          checkbox('Mask clouds (SCL / QA_PIXEL)', ts.cloud, (v) => { ts.cloud = v; })),
        row(btn('Build time series', () => runTimeSeries(out), 'btn primary wide')),
      ],
      out);
  };
  draw();
  openPanel('Time Series Explorer', body);
}

export function linearTrend(xs, ys) {
  const n = xs.length;
  if (n < 2) return { slope: NaN, intercept: NaN, r2: NaN };
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
  const slope = sxx ? sxy / sxx : NaN;
  return { slope, intercept: my - slope * mx, r2: sxx && syy ? (sxy * sxy) / (sxx * syy) : NaN };
}

function runTimeSeries(out) {
  return runTask('Time series', async () => {
    const def = INDEX_BY_ID[ts.index];
    const scenes = analysableScenes().slice().sort((a, b) => Date.parse(b.item.properties.datetime) - Date.parse(a.item.properties.datetime)).slice(0, ts.max);
    const rows = [], skipped = [];
    let k = 0;
    for (const entry of scenes) {
      k++;
      const lbl = sceneLabel(entry.item);
      setStatus(`Time series: scene ${k}/${scenes.length} (${lbl})…`);
      try {
        const r = await loadBands({ type: 'stac', entry }, def.bands, { cloudMask: ts.cloud, maxSize: ts.size });
        let arr = computeIndex(def, r.bands, r.grid.width * r.grid.height);
        const mask = aoiMask(r.grid);
        if (mask) arr = applyMask(arr, mask);
        const total = mask ? mask.reduce((a, b) => a + b, 0) : arr.length;
        const st = computeStats(arr, r.grid);
        const valid = total ? (100 * st.count) / total : 0;
        if (valid < ts.minValid) { skipped.push(`${lbl}: only ${fmt(valid, 0)}% clear pixels`); continue; }
        rows.push({ date: entry.item.properties.datetime, label: lbl, mean: st.mean, median: st.median, std: st.std, min: st.min, max: st.max, valid });
      } catch (e) { skipped.push(`${lbl}: ${e.message}`); }
    }
    if (rows.length < 2) throw new Error(`Fewer than two usable scenes. ${skipped.join(' · ')}`);
    rows.sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
    const t0 = Date.parse(rows[0].date);
    const xs = rows.map((r) => (Date.parse(r.date) - t0) / (365.25 * 864e5));
    const tr = linearTrend(xs, rows.map((r) => r.mean));
    const means = rows.map((r) => r.mean);
    const all = computeStats(Float32Array.from(means));
    const byMonth = {}, byYear = {}, bySeason = {};
    const season = (m) => ['DJF', 'DJF', 'MAM', 'MAM', 'MAM', 'JJA', 'JJA', 'JJA', 'SON', 'SON', 'SON', 'DJF'][m];
    for (const r of rows) {
      const d = new Date(r.date);
      (byMonth[d.getUTCMonth()] ??= []).push(r.mean);
      (byYear[d.getUTCFullYear()] ??= []).push(r.mean);
      (bySeason[season(d.getUTCMonth())] ??= []).push(r.mean);
    }
    const avg = (a) => a.reduce((s, v) => s + v, 0) / a.length;
    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    const cb = chartBox(260);
    const exp = h('div');
    const csv = [['date', 'scene', 'mean', 'median', 'std', 'min', 'max', 'clear_pct'], ...rows.map((r) => [r.date, r.label, +r.mean.toFixed(5), +r.median.toFixed(5), +r.std.toFixed(5), +r.min.toFixed(5), +r.max.toFixed(5), +r.valid.toFixed(1)])];
    const title = `${def.id} time series (${state.aoi ? 'AOI' : 'map view'})`;
    const block = h('div', { class: 'result' }, h('h4', null, title),
      skipped.length ? h('details', { class: 'small' }, h('summary', null, `${skipped.length} scene(s) skipped`), h('ul', null, skipped.map((s) => h('li', null, s)))) : null,
      cb, exp,
      kv([['Scenes used', rows.length], ['Period', `${rows[0].date.slice(0, 10)} → ${rows.at(-1).date.slice(0, 10)}`], ['Mean of means', fmt(all.mean, 4)], ['Minimum', fmt(all.min, 4)], ['Maximum', fmt(all.max, 4)], ['Std. deviation', fmt(all.std, 4)],
        ['Linear trend', `${tr.slope >= 0 ? '+' : ''}${fmt(tr.slope, 4)} per year (R² ${fmt(tr.r2, 2)})`]]),
      h('h5', null, 'Monthly mean (all years)'),
      table(['Month', 'Mean', 'Scenes'], Object.entries(byMonth).sort((a, b) => a[0] - b[0]).map(([m, v]) => [MONTHS[m], fmt(avg(v), 4), v.length])),
      h('h5', null, 'Seasonal mean'),
      table(['Season', 'Mean', 'Scenes'], ['DJF', 'MAM', 'JJA', 'SON'].filter((s) => bySeason[s]).map((s) => [s, fmt(avg(bySeason[s]), 4), bySeason[s].length])),
      h('h5', null, 'Annual mean'),
      table(['Year', 'Mean', 'Scenes'], Object.entries(byYear).map(([y, v]) => [y, fmt(avg(v), 4), v.length])));
    const option = {
      title: { text: title, textStyle: { fontSize: 12 } }, legend: { top: 0, right: 0, textStyle: { fontSize: 10 } },
      xAxis: { type: 'time' }, yAxis: { type: 'value', name: def.id, scale: true },
      series: [
        { name: 'Mean', type: 'line', symbolSize: 6, data: rows.map((r) => [r.date, +r.mean.toFixed(4)]), itemStyle: { color: '#2e7d32' } },
        { name: 'Median', type: 'line', symbolSize: 4, lineStyle: { type: 'dashed' }, data: rows.map((r) => [r.date, +r.median.toFixed(4)]), itemStyle: { color: '#1d5fa8' } },
        { name: '+1σ', type: 'line', symbol: 'none', lineStyle: { opacity: 0.35 }, data: rows.map((r) => [r.date, +(r.mean + r.std).toFixed(4)]), itemStyle: { color: '#999' } },
        { name: '−1σ', type: 'line', symbol: 'none', lineStyle: { opacity: 0.35 }, data: rows.map((r) => [r.date, +(r.mean - r.std).toFixed(4)]), itemStyle: { color: '#999' } },
        { name: 'Trend', type: 'line', symbol: 'none', lineStyle: { type: 'dotted', width: 2 }, itemStyle: { color: '#e8590c' },
          data: [rows[0], rows.at(-1)].map((r, i) => [r.date, +(tr.intercept + tr.slope * xs[i === 0 ? 0 : xs.length - 1]).toFixed(4)]) },
      ],
    };
    whenAttached(cb, () => { const c = makeChart(cb, option); setKids(exp, chartExport(c, title, csv)); });
    out.prepend(block);
    pushResult({ kind: 'timeseries', title, chart: option, table: { headers: csv[0], rows: csv.slice(1) }, summary: [['Trend per year', fmt(tr.slope, 4)], ['R²', fmt(tr.r2, 2)], ['Scenes', rows.length]] });
    addHistory('Time series', `${rows.length} scenes`, { index: def.id, area: state.aoi ? 'AOI' : 'view', sample: ts.size }, title);
  });
}

// ================================================================== Land Surface Temperature
const lst = { src: '', unit: 'C', clip: true, cloud: true, maxSize: 1200, res: 'native', mapping: {} };
const conv = { C: (k) => k - 273.15, K: (k) => k, F: (k) => ((k - 273.15) * 9) / 5 + 32 };
const uName = { C: '°C', K: 'K', F: '°F' };

export function openLST() {
  const out = h('div', { class: 'results' });
  const body = h('div');
  const draw = () => {
    const opts = sourceOptions({ role: 'lwir' });
    if (!opts.find((o) => o.value === lst.src)) lst.src = opts[0]?.value || '';
    const src = resolveSource(lst.src);
    setKids(body, 
      helpBlock({
        description: 'Uses the Landsat Collection 2 Level-2 Surface Temperature band (ST_B10 / lwir11), which is already atmospherically corrected and emissivity-adjusted by USGS, and converts it to the chosen unit.',
        formula: 'LST[K] = DN × 0.00341802 + 149.0   ·   °C = K − 273.15   ·   °F = (K − 273.15) × 9/5 + 32',
        input: 'A Landsat 8/9 C2 L2 scene (search collection “landsat-c2-l2”), or a raster layer holding LST in Kelvin.',
        output: 'LST raster, statistics, histogram, urban-heat-island classes (mean ± σ), GeoTIFF.',
        limits: 'Sentinel-2 has no thermal band. Thermal resolution is 100 m (resampled to 30 m by USGS). For district statistics run Zonal Statistics on the result.',
      }),
      opts.length ? section('Input', field('Thermal image', select(opts, lst.src, (v) => { lst.src = v; lst.mapping = {}; draw(); })),
        mappingUI(src, ['lwir'], lst.mapping)) : noScenesHelp('a Landsat C2 L2 scene'),
      section('Options',
        field('Unit', select([{ value: 'C', label: 'Celsius (°C)' }, { value: 'K', label: 'Kelvin (K)' }, { value: 'F', label: 'Fahrenheit (°F)' }], lst.unit, (v) => { lst.unit = v; })),
        state.aoi ? checkbox('Clip to AOI polygon', lst.clip, (v) => { lst.clip = v; }) : null,
        checkbox('Mask clouds (QA_PIXEL)', lst.cloud, (v) => { lst.cloud = v; })),
      resolutionUI(lst, src, draw),
      row(btn('Calculate LST', () => runLST(out), 'btn primary wide', { disabled: !src })),
      out);
  };
  draw();
  openPanel('Land Surface Temperature', body);
}

function runLST(out) {
  return runTask('Land surface temperature', async () => {
    const src = resolveSource(lst.src);
    const r = await loadBands(src, ['lwir'], { mapping: lst.mapping, cloudMask: lst.cloud, ...resolutionOpts(lst, src) });
    const k = r.bands.lwir, n = k.length, f = conv[lst.unit];
    let arr = new Float32Array(n);
    let implausible = 0;
    for (let i = 0; i < n; i++) {
      const v = k[i];
      if (v !== v || v < 180 || v > 360) { if (v === v) implausible++; arr[i] = NaN; } else arr[i] = f(v);
    }
    if (implausible > n * 0.5) throw new Error('Most pixels are outside 180–360 K. The input does not look like surface temperature in Kelvin.');
    const mask = lst.clip ? aoiMask(r.grid) : null;
    if (mask) arr = applyMask(arr, mask);
    const st = computeStats(arr, r.grid);
    if (!st.count) throw new Error('No valid thermal pixels (cloud or NoData).');
    const u = uName[lst.unit];
    const m = st.mean, s = st.std;
    const classes = [
      [-1e12, m - 1.5 * s, 'Very low', '#2c7bb6'], [m - 1.5 * s, m - 0.5 * s, 'Low', '#abd9e9'], [m - 0.5 * s, m + 0.5 * s, 'Medium', '#ffffbf'],
      [m + 0.5 * s, m + 1.5 * s, 'High', '#fdae61'], [m + 1.5 * s, 1e12, 'Very high (hot spot)', '#d7191c'],
    ];
    const areas = classAreas(arr, classes, r.grid);
    const layer = addRasterLayer({
      name: `LST (${u}) · ${r.label}`, grid: r.grid, bands: { LST: arr },
      render: { mode: 'single', band: 'LST', ramp: 'heat', min: st.p2, max: st.p98 },
      meta: { kind: 'Analysis product (LST)', product: 'Landsat C2 L2 Surface Temperature', units: u, ...r.meta, pixelSize: pxLabel(r.grid), uhiClasses: 'mean ± 0.5σ / 1.5σ' },
      unit: u,
    });
    layer.meta.unit = u;
    out.prepend(resultBlock({ title: `LST (${u}) — ${r.label}`, layer, arr, stats: st, unit: u, areas, histRange: [st.min, st.max], color: '#e8590c',
      notes: [`Urban heat island classes are relative to the scene mean (${fmt(m, 2)} ${u}) and σ (${fmt(s, 2)}).`, `Hot-spot area: ${fmt(areas[4].areaKm2, 3)} km² (${fmt(areas[4].pct, 1)}%).`] }));
    addHistory('Land surface temperature', r.label, { unit: u, cloudMask: lst.cloud, aoi: !!mask }, layer.name, layer.id);
  });
}

// ================================================================== VCI / TCI / VHI
const vc = { target: '', alpha: 0.5, max: 8, size: 600, clip: true };
export const VHI_CLASSES = [
  [-1e12, 10, 'Extreme drought', '#7f0000'], [10, 20, 'Severe drought', '#d7301f'], [20, 30, 'Moderate drought', '#fc8d59'],
  [30, 40, 'Mild drought', '#fdd49e'], [40, 1e12, 'No drought', '#1a9850'],
];

export function openVHI() {
  const out = h('div', { class: 'results' });
  const body = h('div');
  const draw = () => {
    const opts = sourceOptions({ role: 'lwir', layers: false });
    if (!opts.find((o) => o.value === vc.target)) vc.target = opts[0]?.value || '';
    setKids(body, 
      helpBlock({
        description: 'Kogan\'s vegetation condition indices from a stack of Landsat C2 L2 scenes of the same path/row. Per-pixel NDVI and LST minima/maxima are taken over the stack.',
        formula: 'VCI = 100·(NDVI − NDVImin)/(NDVImax − NDVImin)   TCI = 100·(LSTmax − LST)/(LSTmax − LSTmin)   VHI = α·VCI + (1 − α)·TCI',
        input: 'STAC search results from “landsat-c2-l2” (several dates of one path/row). The target date is the scene evaluated.',
        output: 'VCI, TCI and VHI rasters (0–100), VHI drought classes and areas.',
        limits: 'Operational VCI uses a multi-year climatology for the same period of year. With a short stack the indices are relative to the searched period only — widen the date range (several years, same season) for meaningful results.',
      }),
      opts.length < 3 ? noScenesHelp('at least three Landsat C2 L2 scenes') : [
        section('Stack',
          field('Target scene', select(opts, vc.target, (v) => { vc.target = v; })),
          field('Maximum scenes in stack', num(vc.max, { min: 3, max: 30, onchange: (e) => { vc.max = +e.target.value || 8; } }), 'Only scenes with the same CRS (UTM zone) as the target are used.'),
          field('α (weight of VCI)', num(vc.alpha, { min: 0, max: 1, step: 0.05, onchange: (e) => { vc.alpha = Math.min(1, Math.max(0, +e.target.value)); } }), 'VHI = α·VCI + (1 − α)·TCI. Default 0.5.'),
          field('Max size (pixels per side)', num(vc.size, { min: 128, max: 2000, onchange: (e) => { vc.size = +e.target.value || 600; } })),
          state.aoi ? checkbox('Clip to AOI polygon', vc.clip, (v) => { vc.clip = v; }) : null),
        row(btn('Compute VCI / TCI / VHI', () => runVHI(out), 'btn primary wide')),
      ],
      out);
  };
  draw();
  openPanel('Vegetation Condition (VCI · TCI · VHI)', body);
}

function runVHI(out) {
  return runTask('VCI / TCI / VHI', async () => {
    const target = resolveSource(vc.target);
    if (!target) throw new Error('Choose a target scene.');
    const epsg = itemEPSG(target.entry.item);
    const others = analysableScenes('lwir').filter((e) => e !== target.entry && (!epsg || itemEPSG(e.item) === epsg)).slice(0, vc.max - 1);
    if (others.length < 2) throw new Error('At least three scenes of the same path/row (same CRS) are needed. Widen the search date range.');
    const roles = ['red', 'nir', 'lwir'];
    const t = await loadBands(target, roles, { cloudMask: true, maxSize: vc.size });
    const g = t.grid, n = g.width * g.height;
    const ndviOf = (b) => { const o = new Float32Array(n); for (let i = 0; i < n; i++) { const v = (b.nir[i] - b.red[i]) / (b.nir[i] + b.red[i]); o[i] = Number.isFinite(v) ? v : NaN; } return o; };
    const tNDVI = ndviOf(t.bands), tLST = t.bands.lwir;
    const nMin = Float32Array.from(tNDVI), nMax = Float32Array.from(tNDVI), lMin = Float32Array.from(tLST), lMax = Float32Array.from(tLST);
    const upd = (arr, mn, mx) => { for (let i = 0; i < n; i++) { const v = arr[i]; if (v !== v) continue; if (!(mn[i] <= v)) mn[i] = v; if (!(mx[i] >= v)) mx[i] = v; } };
    let used = 1;
    const skipped = [];
    for (const e of others) {
      try {
        const r = await loadBands({ type: 'stac', entry: e }, roles, { cloudMask: true, grid: g });
        upd(ndviOf(r.bands), nMin, nMax); upd(r.bands.lwir, lMin, lMax); used++;
      } catch (err) { skipped.push(`${sceneLabel(e.item)}: ${err.message}`); }
    }
    if (used < 3) throw new Error(`Only ${used} usable scene(s). ${skipped.join(' · ')}`);
    const VCI = new Float32Array(n), TCI = new Float32Array(n), VHI = new Float32Array(n);
    const a = vc.alpha;
    for (let i = 0; i < n; i++) {
      const dn = nMax[i] - nMin[i], dl = lMax[i] - lMin[i];
      VCI[i] = dn > 1e-6 ? (100 * (tNDVI[i] - nMin[i])) / dn : NaN;
      TCI[i] = dl > 1e-3 ? (100 * (lMax[i] - tLST[i])) / dl : NaN;
      VHI[i] = a * VCI[i] + (1 - a) * TCI[i];
    }
    const mask = vc.clip ? aoiMask(g) : null;
    const [V, T, H] = [VCI, TCI, VHI].map((x) => (mask ? applyMask(x, mask) : x));
    const meta = { kind: 'Analysis product (drought index, relative to stack)', stack: `${used} scenes`, alpha: a, target: t.label, pixelSize: pxLabel(g) };
    const lv = addRasterLayer({ name: `VCI · ${t.label}`, grid: g, bands: { VCI: V }, render: { mode: 'single', band: 'VCI', ramp: 'ndvi', min: 0, max: 100 }, meta: { ...meta, formula: 'VCI = 100·(NDVI − min)/(max − min)' } });
    const lt = addRasterLayer({ name: `TCI · ${t.label}`, grid: g, bands: { TCI: T }, render: { mode: 'single', band: 'TCI', ramp: 'heat', min: 0, max: 100, invert: true }, meta: { ...meta, formula: 'TCI = 100·(max − LST)/(max − min)' } });
    const lh = addRasterLayer({ name: `VHI (α=${a}) · ${t.label}`, grid: g, bands: { VHI: H }, render: { mode: 'classes', band: 'VHI', classes: VHI_CLASSES }, meta: { ...meta, formula: `VHI = ${a}·VCI + ${+(1 - a).toFixed(2)}·TCI`, classes: 'Kogan (1995)' } });
    const notes = [`Stack: ${used} scenes (target + ${used - 1}).`, 'Values are relative to the stack period; see limitations.'];
    if (skipped.length) notes.push(`Skipped: ${skipped.join('; ')}`);
    out.prepend(
      resultBlock({ title: `VHI (α=${a}) — ${t.label}`, layer: lh, arr: H, stats: computeStats(H, g), areas: classAreas(H, VHI_CLASSES, g), histRange: [0, 100], color: '#d7301f', notes }),
      resultBlock({ title: `VCI — ${t.label}`, layer: lv, arr: V, stats: computeStats(V, g), histRange: [0, 100], color: '#2e7d32' }),
      resultBlock({ title: `TCI — ${t.label}`, layer: lt, arr: T, stats: computeStats(T, g), histRange: [0, 100], color: '#e8590c' }));
    addHistory('VCI / TCI / VHI', t.label, { alpha: a, stack: used, aoi: !!mask }, lh.name, lh.id);
  });
}
