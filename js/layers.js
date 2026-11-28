// Layer engine: vector / raster / tile layers, styling expressions,
// ordering, selection highlighting, undo/redo, and the layer list UI.
import { map, state, fitBBox, raiseOverlays } from './map.js';
import { CATEGORY_COLORS, RAMPS, TERRAIN } from './config.js';
import { h, uid, bus, toast } from './util.js';
import { renderToCanvas, gridCorners, gridBBoxLL, rampCSS, rampLUT } from './raster.js';
import { iconName, patternName, addIconImage, customStore, symbolDataURL, patternDataURL, isMilitary, ensureMil, preloadCustom } from './symbols.js';
import { syncAnim } from './animate.js';

const POLY = ['match', ['geometry-type'], ['Polygon', 'MultiPolygon'], true, false];
const LINE = ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false];
const POINT = ['match', ['geometry-type'], ['Point', 'MultiPoint'], true, false];
const SUBS = {
  vector: ['fill', 'line', 'flow', 'anim', 'circle', 'icon', 'extrude', 'label', 'hl-fill', 'hl-line', 'hl-circle'],
  raster: ['raster'], tiles: ['raster'], hillshade: ['hillshade'],
};
let colorIdx = 0;

export const getLayer = (id) => state.layers.find((l) => l.id === id);
export const vectorLayers = () => state.layers.filter((l) => l.kind === 'vector');
export const rasterLayers = () => state.layers.filter((l) => l.kind === 'raster');
export const subIds = (l) => SUBS[l.kind].map((s) => `${l.id}-${s}`).filter((id) => map.getLayer(id));
export const fieldsOf = (l) => l.meta?.fields || [];
const NEVER = ['boolean', false];
export const DASHES = { solid: null, dash: [3, 2.2], longdash: [7, 3], dot: [0.01, 2], dashdot: [3, 2, 0.01, 2] };
export const LABEL_FONTS = {
  'Open Sans': { weights: ['Light', 'Regular', 'Semibold', 'Bold', 'Extra Bold'], name: (w, it) => `Open Sans ${w === 'Regular' && it ? 'Italic' : `${w}${it ? ' Italic' : ''}`}` },
  Metropolis: { weights: ['Thin', 'Extra Light', 'Light', 'Regular', 'Medium', 'Semi Bold', 'Bold', 'Extra Bold', 'Black'], name: (w, it) => `Metropolis ${w}${it ? ' Italic' : ''}` },
  'Noto Sans': { weights: ['Regular', 'Bold'], name: (w, it) => `Klokantech Noto Sans ${it && w === 'Regular' ? 'Italic' : w}` },
};
export function labelFont(lb) {
  const f = LABEL_FONTS[lb.font] || LABEL_FONTS['Open Sans'];
  const w = f.weights.includes(lb.weight) ? lb.weight : (lb.bold ? 'Bold' : 'Regular');
  return f.name(w, !!lb.italic);
}

// ------------------------------------------------------------------ metadata
export function vectorMeta(gj) {
  const types = new Set(), fields = new Map();
  for (const f of gj.features) {
    if (f.geometry) types.add(f.geometry.type);
    for (const [k, v] of Object.entries(f.properties || {})) {
      if (k === '_fid') continue;
      if (!fields.has(k)) fields.set(k, typeof v);
      else if (v != null && fields.get(k) === 'object') fields.set(k, typeof v);
    }
  }
  let bbox = null;
  try { if (gj.features.length) bbox = turf.bbox(gj); } catch { bbox = null; }
  return { featureCount: gj.features.length, geometryTypes: [...types], fields: [...fields.keys()], fieldTypes: Object.fromEntries(fields), bbox };
}

function normalize(gj) {
  let feats = gj.type === 'FeatureCollection' ? gj.features : gj.type === 'Feature' ? [gj] : gj.type ? [{ type: 'Feature', properties: {}, geometry: gj }] : [];
  // Explode GeometryCollections so each part can be styled.
  feats = feats.flatMap((f) => (f?.geometry?.type === 'GeometryCollection'
    ? f.geometry.geometries.map((g) => ({ type: 'Feature', properties: { ...f.properties }, geometry: g }))
    : [f]));
  const valid = feats.filter((f) => f && f.geometry && f.geometry.coordinates);
  let fid = 1;
  for (const f of valid) {
    f.type = 'Feature';
    f.properties = { ...(f.properties || {}) };
    f.properties._fid = fid++;
    delete f.id;
  }
  return { gj: { type: 'FeatureCollection', features: valid }, dropped: feats.length - valid.length };
}

// ------------------------------------------------------------------ add layers
export function addVectorLayer(input, name, meta = {}) {
  const { gj, dropped } = normalize(input);
  if (dropped) toast(`${dropped} feature(s) without geometry were skipped.`, 'warn');
  const color = CATEGORY_COLORS[colorIdx++ % 10];
  const layer = {
    id: uid('lyr'), kind: 'vector', name: name || 'Layer', visible: true, opacity: 1,
    geojson: gj,
    style: { mode: 'single', color, stroke: '#1b2830', width: 1.2, radius: 5, fillOpacity: 0.45, field: '', ramp: 'viridis', method: 'quantile', nClasses: 5, classes: [], otherColor: '#bbbbbb' },
    label: { field: '', size: 12, color: '#1b2830', halo: '#ffffff' },
    meta: { crs: 'EPSG:4326 (WGS84)', ...meta, ...vectorMeta(gj) },
    added: new Date().toISOString(),
  };
  if (layer.meta.geometryTypes.every((t) => t.includes('Line'))) layer.style.width = 2.2;
  state.layers.unshift(layer);
  mountVector(layer);
  afterAdd(layer);
  return layer;
}

export function addRasterLayer({ name, grid, bands, render, meta = {}, source = null }) {
  const layer = {
    id: uid('ras'), kind: 'raster', name, visible: true, opacity: 1, grid, bands, render, source,
    meta: { crs: grid.crs, width: grid.width, height: grid.height, bands: Object.keys(bands), ...meta },
    added: new Date().toISOString(),
  };
  paintRaster(layer);
  map.addSource(layer.id, { type: 'image', url: layer.url, coordinates: layer.coords });
  map.addLayer({ id: `${layer.id}-raster`, type: 'raster', source: layer.id, paint: { 'raster-resampling': 'nearest', 'raster-fade-duration': 0 } });
  state.layers.unshift(layer);
  afterAdd(layer);
  return layer;
}

export function addTileLayer({ name, tiles, attribution = '', maxzoom = 19, minzoom = 0, tileSize = 256, bounds = null, meta = {} }) {
  const layer = { id: uid('tile'), kind: 'tiles', name, visible: true, opacity: 1, tiles, meta: { source: attribution, url: tiles[0], maxzoom, ...(minzoom ? { minzoom } : {}), ...(bounds ? { bounds } : {}), ...meta } };
  map.addSource(layer.id, { type: 'raster', tiles, tileSize, maxzoom, minzoom, attribution, ...(bounds ? { bounds } : {}) });
  map.addLayer({ id: `${layer.id}-raster`, type: 'raster', source: layer.id });
  state.layers.unshift(layer);
  afterAdd(layer, false);
  return layer;
}

export function addHillshadeLayer(name = 'Hillshade') {
  const layer = { id: uid('hs'), kind: 'hillshade', name, visible: true, opacity: 1, meta: { source: TERRAIN.attribution } };
  map.addSource(layer.id, { type: 'raster-dem', tiles: TERRAIN.tiles, encoding: TERRAIN.encoding, tileSize: 256, maxzoom: TERRAIN.maxzoom, attribution: TERRAIN.attribution });
  map.addLayer({ id: `${layer.id}-hillshade`, type: 'hillshade', source: layer.id, paint: { 'hillshade-exaggeration': 0.6 } });
  state.layers.unshift(layer);
  afterAdd(layer, false);
  return layer;
}

function afterAdd(layer, zoom = true) {
  state.activeLayerId = layer.id;
  syncOrder();
  applyOpacity(layer);
  if (zoom) zoomToLayer(layer);
  bus.emit('layers');
}

// ------------------------------------------------------------------ vector styling
export function colorExpr(l) {
  const s = l.style;
  if (s.mode === 'categorized' && s.field && s.classes.length) {
    const m = ['match', ['to-string', ['get', s.field]]];
    const seen = new Set();
    for (const c of s.classes) { const k = String(c.value); if (!seen.has(k)) { seen.add(k); m.push(k, c.color); } }
    m.push(s.otherColor);
    return m;
  }
  if (s.mode === 'graduated' && s.field && s.classes.length) {
    const cls = sortedGrad(s);
    const st = ['step', ['to-number', ['get', s.field], 0], cls[0].color];
    for (let i = 1; i < cls.length; i++) st.push(cls[i].min, cls[i].color);
    return ['case', ['==', ['typeof', ['get', s.field]], 'number'], st, s.otherColor];
  }
  return s.color;
}

function mountVector(l) {
  const id = l.id;
  map.addSource(id, { type: 'geojson', data: l.geojson, lineMetrics: true });
  const none = ['in', ['get', '_fid'], ['literal', []]];
  map.addLayer({ id: `${id}-fill`, type: 'fill', source: id, filter: POLY, paint: {} });
  map.addLayer({ id: `${id}-line`, type: 'line', source: id, filter: ['any', POLY, LINE], layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: {} });
  map.addLayer({ id: `${id}-flow`, type: 'line', source: id, filter: NEVER, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: {} });
  map.addLayer({ id: `${id}-anim`, type: 'circle', source: id, filter: NEVER, paint: { 'circle-pitch-alignment': 'map' } });
  map.addLayer({ id: `${id}-circle`, type: 'circle', source: id, filter: POINT, paint: {} });
  map.addLayer({ id: `${id}-icon`, type: 'symbol', source: id, filter: NEVER, layout: { 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-rotation-alignment': 'map' }, paint: {} });
  map.addLayer({ id: `${id}-label`, type: 'symbol', source: id, layout: { 'text-field': '', 'text-font': ['Open Sans Regular'], visibility: 'none' }, paint: {} });
  map.addLayer({ id: `${id}-hl-fill`, type: 'fill', source: id, filter: ['all', POLY, none], paint: { 'fill-color': '#ffd400', 'fill-opacity': 0.35 } });
  map.addLayer({ id: `${id}-hl-line`, type: 'line', source: id, filter: ['all', ['any', POLY, LINE], none], paint: { 'line-color': '#ffd400', 'line-width': 3.5 } });
  map.addLayer({ id: `${id}-hl-circle`, type: 'circle', source: id, filter: ['all', POINT, none], paint: { 'circle-color': '#ffd400', 'circle-radius': 8, 'circle-stroke-color': '#000', 'circle-stroke-width': 1.5 } });
  applyStyle(l);
}

/** Image name expression (per class colour / symbol) for icons and fill patterns. */
function imageExpr(l, nameOf0) {
  const s = l.style, names = new Set();
  const nameOf = (col, c) => { const n = nameOf0(col, c); names.add(n); return n; };
  let expr;
  if (s.mode === 'categorized' && s.field && s.classes.length) {
    expr = ['match', ['to-string', ['get', s.field]]];
    const seen = new Set();
    for (const c of s.classes) { const k = String(c.value); if (!seen.has(k)) { seen.add(k); expr.push(k, nameOf(c.color, c)); } }
    expr.push(nameOf(s.otherColor, null));
  } else if (s.mode === 'graduated' && s.field && s.classes.length) {
    const cls = sortedGrad(s);
    const st = ['step', ['to-number', ['get', s.field], 0], nameOf(cls[0].color, cls[0])];
    for (let i = 1; i < cls.length; i++) st.push(cls[i].min, nameOf(cls[i].color, cls[i]));
    expr = ['case', ['==', ['typeof', ['get', s.field]], 'number'], st, nameOf(s.otherColor, null)];
  } else expr = nameOf(s.color, null);
  return { expr, names: [...names] };
}
const sortedGrad = (s) => s.classes.filter((c) => Number.isFinite(+c.min)).slice().sort((a, b) => a.min - b.min).filter((c, i, arr) => i === 0 || c.min > arr[i - 1].min);
export const symbolSize = (s) => +s.symbolSize || Math.max(10, s.radius * 2 + 6);
function customKey(s) { if (!s.customIcon) return ''; const k = `c${s.customIcon.length}_${s.customIcon.slice(-24).replace(/[^a-z0-9]/gi, '')}`; customStore.set(k, s.customIcon); return k; }

export function applyStyle(l) {
  if (l.kind !== 'vector') return;
  const s = l.style, id = l.id, c = colorExpr(l);
  const hasPoly = l.meta.geometryTypes.some((t) => t.includes('Polygon'));
  // fill / pattern
  map.setPaintProperty(`${id}-fill`, 'fill-color', c);
  if (s.pattern && s.pattern !== 'solid' && hasPoly) {
    const { expr, names } = imageExpr(l, (col) => patternName(s.pattern, col, s.patternBg || 'none'));
    names.forEach((n) => addIconImage(map, n));
    map.setPaintProperty(`${id}-fill`, 'fill-pattern', expr);
  } else map.setPaintProperty(`${id}-fill`, 'fill-pattern', undefined);
  // lines / outlines
  const strokeW = s.strokeNone ? 0 : s.width;
  map.setPaintProperty(`${id}-line`, 'line-color', ['case', POLY, s.strokeNone ? 'rgba(0,0,0,0)' : s.stroke, c]);
  map.setPaintProperty(`${id}-line`, 'line-width', ['case', POLY, strokeW, s.width]);
  map.setPaintProperty(`${id}-line`, 'line-dasharray', DASHES[s.dash] || undefined);
  map.setLayoutProperty(`${id}-line`, 'line-cap', s.dash === 'dot' ? 'round' : s.dash && s.dash !== 'solid' ? 'butt' : 'round');
  // points: circle or symbol
  const useIcon = !!s.symbol;
  map.setFilter(`${id}-circle`, useIcon ? NEVER : POINT);
  map.setFilter(`${id}-icon`, useIcon ? POINT : NEVER);
  map.setPaintProperty(`${id}-circle`, 'circle-color', c);
  map.setPaintProperty(`${id}-circle`, 'circle-radius', s.radius);
  map.setPaintProperty(`${id}-circle`, 'circle-stroke-color', s.strokeNone ? 'rgba(0,0,0,0)' : s.stroke);
  map.setPaintProperty(`${id}-circle`, 'circle-stroke-width', s.strokeNone ? 0 : (s.pointStroke ?? 1));
  if (useIcon) {
    const size = symbolSize(s), ck = customKey(s);
    const nameOf = (col, cls) => iconName(cls?.symbol || s.symbol, s.fillNone ? 'none' : (isMilitary(cls?.symbol || s.symbol) && s.milColors !== false ? 'auto' : col), s.strokeNone ? 'none' : s.stroke, size, ck);
    const { expr, names } = imageExpr(l, nameOf);
    const pending = names.filter((n) => !addIconImage(map, n));
    if (pending.length) {
      const needMil = pending.some((n) => n.includes('~mil:'));
      (needMil ? ensureMil() : preloadCustom(s.customIcon)).then(() => { pending.forEach((n) => addIconImage(map, n)); map.triggerRepaint(); bus.emit('style', l); }).catch((e) => toast(`Symbols could not be loaded: ${e.message}`, 'warn'));
    }
    map.setLayoutProperty(`${id}-icon`, 'icon-image', expr);
    map.setLayoutProperty(`${id}-icon`, 'icon-size', 1);
    map.setLayoutProperty(`${id}-icon`, 'icon-rotate', s.rotField ? ['+', ['to-number', ['get', s.rotField], 0], +s.rotate || 0] : +s.rotate || 0);
    map.setLayoutProperty(`${id}-icon`, 'icon-allow-overlap', s.symbolOverlap !== false);
    map.setLayoutProperty(`${id}-icon`, 'icon-ignore-placement', s.symbolOverlap !== false);
  }
  applyLabels(l);
  applyOpacity(l);
  syncAnim(l);
  bus.emit('style', l);
}

export function applyLabels(l) {
  const id = `${l.id}-label`, lb = l.label;
  if (!map.getLayer(id)) return;
  const on = lb.field && l.visible;
  map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  if (!lb.field) return;
  const val = (f) => {
    const v = ['get', f];
    if (lb.decimals !== '' && lb.decimals != null && +lb.decimals >= 0) {
      const d = Math.min(8, +lb.decimals);
      return ['case', ['==', ['typeof', v], 'number'], ['number-format', v, { 'min-fraction-digits': d, 'max-fraction-digits': d }], ['to-string', ['coalesce', v, '']]];
    }
    return ['to-string', ['coalesce', v, '']];
  };
  const parts = [lb.prefix || '', val(lb.field)];
  if (lb.field2) parts.push(lb.sep ?? ' ', val(lb.field2));
  parts.push(lb.suffix || '');
  map.setLayoutProperty(id, 'text-field', ['concat', ...parts]);
  map.setLayoutProperty(id, 'text-font', [labelFont(lb)]);
  map.setLayoutProperty(id, 'text-size', +lb.size || 12);
  map.setLayoutProperty(id, 'text-transform', lb.transform || 'none');
  map.setLayoutProperty(id, 'text-letter-spacing', +lb.letterSpacing || 0);
  map.setLayoutProperty(id, 'text-line-height', +lb.lineHeight || 1.2);
  map.setLayoutProperty(id, 'text-max-width', +lb.maxWidth || 10);
  map.setLayoutProperty(id, 'text-justify', lb.justify || 'center');
  const line = lb.placement === 'line' || lb.placement === 'line-center';
  map.setLayoutProperty(id, 'symbol-placement', line ? lb.placement : 'point');
  map.setLayoutProperty(id, 'text-anchor', line ? 'center' : lb.anchor || 'center');
  map.setLayoutProperty(id, 'text-offset', [+lb.offsetX || 0, +(lb.offsetY ?? lb.offset) || 0]);
  map.setLayoutProperty(id, 'text-rotate', lb.rotField ? ['+', ['to-number', ['get', lb.rotField], 0], +lb.rotate || 0] : +lb.rotate || 0);
  map.setLayoutProperty(id, 'symbol-spacing', +lb.spacing || 250);
  map.setLayoutProperty(id, 'text-keep-upright', lb.keepUpright !== false);
  map.setLayoutProperty(id, 'text-max-angle', +lb.maxAngle || 45);
  map.setLayoutProperty(id, 'text-allow-overlap', !!lb.overlap);
  map.setLayoutProperty(id, 'text-ignore-placement', !!lb.ignorePlacement);
  map.setLayoutProperty(id, 'text-padding', +lb.padding || 2);
  map.setLayoutProperty(id, 'symbol-sort-key', lb.priorityField ? ['-', 0, ['to-number', ['get', lb.priorityField], 0]] : undefined);
  if (lb.bg || lb.bgBorder) {
    const n = `gvb~${lb.bg || 'none'}~${lb.bgBorder || 'none'}~${+lb.bgRadius || 4}`;
    addIconImage(map, n);
    map.setLayoutProperty(id, 'icon-image', n);
    map.setLayoutProperty(id, 'icon-text-fit', 'both');
    map.setLayoutProperty(id, 'icon-text-fit-padding', [2, 4, 1, 4]);
    map.setLayoutProperty(id, 'icon-allow-overlap', !!lb.overlap);
  } else map.setLayoutProperty(id, 'icon-image', undefined);
  map.setPaintProperty(id, 'text-color', lb.colorNone ? 'rgba(0,0,0,0)' : lb.color);
  map.setPaintProperty(id, 'text-halo-color', lb.haloNone || !lb.halo ? 'rgba(0,0,0,0)' : lb.halo);
  map.setPaintProperty(id, 'text-halo-width', lb.haloNone || !lb.halo ? 0 : +(lb.haloWidth ?? 1.4));
  map.setPaintProperty(id, 'text-halo-blur', +lb.haloBlur || 0);
  map.setPaintProperty(id, 'text-opacity', (lb.opacity ?? 1) * l.opacity);
  map.setPaintProperty(id, 'icon-opacity', (lb.opacity ?? 1) * l.opacity);
  map.setLayerZoomRange(id, +lb.minzoom || 0, +lb.maxzoom || 24);
}

export function applyOpacity(l) {
  const o = l.opacity;
  if (l.kind === 'vector') {
    map.setPaintProperty(`${l.id}-fill`, 'fill-opacity', l.style.fillNone ? 0 : l.style.fillOpacity * o);
    map.setPaintProperty(`${l.id}-line`, 'line-opacity', o);
    map.setPaintProperty(`${l.id}-circle`, 'circle-opacity', l.style.fillNone ? 0 : o);
    map.setPaintProperty(`${l.id}-icon`, 'icon-opacity', o);
    map.setPaintProperty(`${l.id}-circle`, 'circle-stroke-opacity', o);
    if (map.getLayer(`${l.id}-extrude`)) map.setPaintProperty(`${l.id}-extrude`, 'fill-extrusion-opacity', (l.extrude?.opacity ?? 0.85) * o);
  } else if (l.kind === 'hillshade') {
    map.setPaintProperty(`${l.id}-hillshade`, 'hillshade-exaggeration', 0.8 * o);
  } else {
    map.setPaintProperty(`${l.id}-raster`, 'raster-opacity', o);
  }
}

export function setVisible(l, v) {
  l.visible = v;
  for (const sid of subIds(l)) map.setLayoutProperty(sid, 'visibility', v ? 'visible' : 'none');
  if (l.kind === 'vector') applyLabels(l);
  bus.emit('layers');
}

/** Categorized / graduated class generation. */
export function buildClasses(l) {
  const s = l.style;
  const vals = l.geojson.features.map((f) => f.properties[s.field]).filter((v) => v != null && v !== '');
  if (s.mode === 'categorized') {
    const uniq = [...new Set(vals.map(String))].sort().slice(0, 40);
    s.classes = uniq.map((v, i) => ({ value: v, label: v, color: CATEGORY_COLORS[i % CATEGORY_COLORS.length] }));
    if (new Set(vals.map(String)).size > 40) toast('Only the first 40 categories are styled individually; others use the "other" colour.', 'warn');
  } else if (s.mode === 'graduated') {
    const nums = vals.map(Number).filter(Number.isFinite).sort((a, b) => a - b);
    if (!nums.length) throw new Error(`Field '${s.field}' has no numeric values.`);
    const n = Math.max(2, Math.min(9, +s.nClasses || 5));
    let breaks = [];
    if (s.method === 'equal') {
      const w = (nums[nums.length - 1] - nums[0]) / n;
      breaks = Array.from({ length: n }, (_, i) => nums[0] + i * w);
    } else {
      breaks = Array.from({ length: n }, (_, i) => nums[Math.floor((i / n) * (nums.length - 1))]);
    }
    const lut = rampLUT(s.ramp, n);
    s.classes = breaks.map((b, i) => {
      const hi = i < n - 1 ? breaks[i + 1] : nums[nums.length - 1];
      const hex = `#${[0, 1, 2].map((c) => Math.round(lut[i * 3 + c]).toString(16).padStart(2, '0')).join('')}`;
      return { min: b, max: hi, label: `${+b.toPrecision(4)} – ${+hi.toPrecision(4)}`, color: hex };
    });
  }
}

// ------------------------------------------------------------------ raster painting
export function paintRaster(l) {
  l.coords = gridCorners(l.grid);
  if (l.render.mode === 'image') { l.url = l.render.url; return; } // restored without pixel values
  const cv = renderToCanvas(l.grid, l.bands, l.render);
  l.url = cv.toDataURL('image/png');
}
export function refreshRaster(l) {
  paintRaster(l);
  map.getSource(l.id)?.updateImage({ url: l.url, coordinates: l.coords });
  bus.emit('style', l);
}

// ------------------------------------------------------------------ data updates / undo
const undoStack = [], redoStack = [];
export function snapshot(l) {
  undoStack.push({ id: l.id, data: JSON.stringify(l.geojson) });
  if (undoStack.length > 40) undoStack.shift();
  redoStack.length = 0;
}
function swap(from, to) {
  const s = from.pop();
  if (!s) return toast('Nothing to undo/redo.', 'info');
  const l = getLayer(s.id);
  if (!l) return toast('The edited layer no longer exists.', 'warn');
  to.push({ id: l.id, data: JSON.stringify(l.geojson) });
  l.geojson = JSON.parse(s.data);
  updateVector(l);
}
export const undo = () => swap(undoStack, redoStack);
export const redo = () => swap(redoStack, undoStack);

export function nextFid(l) {
  return l.geojson.features.reduce((m, f) => Math.max(m, f.properties._fid || 0), 0) + 1;
}
export function updateVector(l) {
  Object.assign(l.meta, vectorMeta(l.geojson));
  map.getSource(l.id)?.setData(l.geojson);
  bus.emit('data', l);
  bus.emit('layers');
}

// ------------------------------------------------------------------ selection
export function setSelection(layerId, ids, add = false) {
  const sel = state.selection;
  if (!add || sel.layerId !== layerId) sel.ids = new Set();
  sel.layerId = layerId;
  for (const i of ids) {
    if (add && sel.ids.has(i)) sel.ids.delete(i); else sel.ids.add(i);
  }
  refreshHighlight();
}
export function clearSelection() {
  state.selection = { layerId: null, ids: new Set() };
  refreshHighlight();
}
export function refreshHighlight() {
  const sel = state.selection;
  for (const l of vectorLayers()) {
    const ids = l.id === sel.layerId ? [...sel.ids] : [];
    const f = ['in', ['get', '_fid'], ['literal', ids]];
    map.setFilter(`${l.id}-hl-fill`, ['all', POLY, f]);
    map.setFilter(`${l.id}-hl-line`, ['all', ['any', POLY, LINE], f]);
    map.setFilter(`${l.id}-hl-circle`, ['all', POINT, f]);
  }
  bus.emit('selection');
}
export function selectedFeatures() {
  const l = getLayer(state.selection.layerId);
  if (!l) return [];
  return l.geojson.features.filter((f) => state.selection.ids.has(f.properties._fid));
}

// ------------------------------------------------------------------ order / remove / zoom
export function syncOrder() {
  for (let i = state.layers.length - 1; i >= 0; i--) {
    const l = state.layers[i];
    for (const sid of SUBS[l.kind].map((s) => `${l.id}-${s}`)) if (map.getLayer(sid)) map.moveLayer(sid);
  }
  // highlight + labels always above data
  for (const l of vectorLayers()) for (const s of ['hl-fill', 'hl-line', 'hl-circle']) map.moveLayer(`${l.id}-${s}`);
  for (const l of vectorLayers()) map.moveLayer(`${l.id}-label`);
  raiseOverlays();
}
export function moveLayer(l, delta) {
  const i = state.layers.indexOf(l), j = i + delta;
  if (j < 0 || j >= state.layers.length) return;
  state.layers.splice(i, 1);
  state.layers.splice(j, 0, l);
  syncOrder();
  bus.emit('layers');
}
export function removeLayer(l) {
  for (const sid of SUBS[l.kind].map((s) => `${l.id}-${s}`)) if (map.getLayer(sid)) map.removeLayer(sid);
  if (map.getSource(l.id)) map.removeSource(l.id);
  state.layers = state.layers.filter((x) => x !== l);
  if (state.selection.layerId === l.id) clearSelection();
  if (state.activeLayerId === l.id) state.activeLayerId = state.layers[0]?.id || null;
  bus.emit('layers');
  bus.emit('removed', l);
}
export function layerBBox(l) {
  if (l.kind === 'vector') return l.meta.bbox;
  if (l.kind === 'raster') return gridBBoxLL(l.grid);
  return null;
}
export function zoomToLayer(l) {
  const b = layerBBox(l);
  if (b) fitBBox(b);
}
export function duplicateLayer(l) {
  if (l.kind === 'vector') {
    const c = addVectorLayer(JSON.parse(JSON.stringify(l.geojson)), `${l.name} copy`, { source: l.meta.source });
    c.style = JSON.parse(JSON.stringify(l.style));
    c.label = { ...l.label };
    applyStyle(c);
  } else if (l.kind === 'raster') {
    addRasterLayer({ name: `${l.name} copy`, grid: l.grid, bands: l.bands, render: JSON.parse(JSON.stringify(l.render)), meta: { ...l.meta }, source: l.source });
  } else toast('Only vector and raster layers can be duplicated.', 'info');
}

// ------------------------------------------------------------------ legend helpers
export function legendItems(l) {
  if (l.kind === 'vector') {
    const s = l.style;
    const geom = l.meta.geometryTypes.some((t) => t.includes('Polygon')) ? 'poly' : l.meta.geometryTypes.some((t) => t.includes('Line')) ? 'line' : 'point';
    const extra = (c) => ({ sym: geom === 'point' && (c?.symbol || s.symbol) ? { id: c?.symbol || s.symbol, custom: s.customIcon, mil: s.milColors !== false } : null, pattern: geom === 'poly' && s.pattern && s.pattern !== 'solid' ? s.pattern : null, dash: s.dash, fillNone: s.fillNone, strokeNone: s.strokeNone, anim: !!(s.anim && (s.anim.point !== 'none' || s.anim.line !== 'none') && (s.anim.point || s.anim.line)) });
    if (s.mode !== 'single' && s.classes.length) return s.classes.map((c) => ({ label: c.label ?? String(c.value), color: c.color, geom, stroke: s.stroke, ...extra(c) }));
    return [{ label: l.name, color: s.color, geom, stroke: s.stroke, ...extra(null) }];
  }
  if (l.kind === 'raster') {
    const r = l.render.mode === 'image' ? (l.render.prev || {}) : l.render;
    if (r.mode === 'classes') return r.classes.map((c) => ({ label: c[2], color: c[3], geom: 'poly' }));
    if (r.mode === 'single') return [{ ramp: r.ramp, min: r.min, max: r.max, invert: r.invert, unit: l.meta.unit || '' }];
    if (r.r == null) return l.meta.legend ? [{ label: l.meta.legend, color: null }] : [];
    return [{ label: `RGB: ${r.r} / ${r.g} / ${r.b}`, color: null }];
  }
  return [];
}

export function swatch(item) {
  if (item.ramp) return h('span', { class: 'ramp-swatch', style: { background: rampCSS(item.ramp), transform: item.invert ? 'scaleX(-1)' : '' } });
  if (item.sym) {
    const u = symbolDataURL(item.sym.id, { fill: item.sym.id.startsWith('mil:') && item.sym.mil ? 'auto' : item.fillNone ? 'none' : item.color, stroke: item.strokeNone ? 'none' : item.stroke, S: 40, custom: item.sym.custom });
    if (u) return h('img', { class: `sw sw-img ${item.anim ? 'sw-anim' : ''}`, src: u, alt: '' });
    if (item.sym.id.startsWith('mil:')) ensureMil().then(() => bus.emit('style')).catch(() => {});
  }
  const cls = `sw sw-${item.geom || 'poly'} ${item.dash && item.dash !== 'solid' ? `sw-dash-${item.dash}` : ''} ${item.anim ? 'sw-anim' : ''}`;
  const st = { '--c': item.fillNone ? 'transparent' : item.color || 'transparent', '--s': item.strokeNone ? 'transparent' : item.stroke || '#333' };
  if (item.pattern) st.backgroundImage = `url(${patternDataURL(item.pattern, item.color)})`, st.backgroundSize = '8px 8px', st['--c'] = 'transparent';
  return h('span', { class: cls, style: st });
}

export { RAMPS };
