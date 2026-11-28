// Map interaction modes: identify (default), sketch (draw/AOI/measure/select),
// with vertex snapping, undo of last vertex and live measurement.
import { map, state, overlaySource, raiseOverlays } from './map.js';
import { $, h, fmt, escapeHtml, toast, setKids } from './util.js';
import { getLayer, vectorLayers, rasterLayers, setSelection, clearSelection, snapshot, updateVector, addVectorLayer, nextFid } from './layers.js';
import { lonLatToPixel } from './raster.js';
import { setToolActive } from './ui.js';

const SK = 'ov-sketch';
let sketch = null;      // active sketch session
let popup = null;
export const drawOpts = { snap: true, target: null, captureClick: null }; // captureClick: tools (e.g. georeferencer) can take map clicks

export function initDraw() {
  overlaySource(SK);
  overlaySource('ov-measure');
  overlaySource('ov-aoi');
  const add = (id, type, src, paint, filter) => map.addLayer({ id, type, source: src, paint, ...(filter ? { filter } : {}) });
  add('ov-aoi-fill', 'fill', 'ov-aoi', { 'fill-color': '#1d5fa8', 'fill-opacity': 0.08 });
  add('ov-aoi-line', 'line', 'ov-aoi', { 'line-color': '#1d5fa8', 'line-width': 2, 'line-dasharray': [3, 2] });
  add('ov-measure-fill', 'fill', 'ov-measure', { 'fill-color': '#e8590c', 'fill-opacity': 0.12 }, ['==', ['geometry-type'], 'Polygon']);
  add('ov-measure-line', 'line', 'ov-measure', { 'line-color': '#e8590c', 'line-width': 2.5 });
  add(`${SK}-fill`, 'fill', SK, { 'fill-color': '#e8590c', 'fill-opacity': 0.15 }, ['==', ['geometry-type'], 'Polygon']);
  add(`${SK}-line`, 'line', SK, { 'line-color': '#e8590c', 'line-width': 2, 'line-dasharray': [2, 1] });
  add(`${SK}-pt`, 'circle', SK, { 'circle-radius': 4, 'circle-color': '#fff', 'circle-stroke-color': '#e8590c', 'circle-stroke-width': 2 }, ['==', ['geometry-type'], 'Point']);

  map.on('click', onClick);
  map.on('dblclick', onDblClick);
  map.on('mousemove', onMove);
  map.on('mousedown', onDown);
  map.on('mouseup', onUp);
  document.addEventListener('keydown', onKey);
}

// ------------------------------------------------------------------ sketch sessions
/**
 * kind: point | line | polygon | rectangle | circle | freehand
 * opts: { label, onDone(feature), onUpdate(geometry|null), keep }
 */
export function startSketch(kind, opts = {}) {
  cancelSketch(true);
  sketch = { kind, pts: [], cursor: null, opts };
  map.doubleClickZoom.disable();
  map.getCanvas().style.cursor = 'crosshair';
  const hints = {
    point: 'Click to place a point.',
    line: 'Click to add vertices. Double-click or Enter to finish. Backspace removes the last vertex. Esc cancels.',
    polygon: 'Click to add vertices. Double-click or Enter to finish. Backspace removes the last vertex. Esc cancels.',
    rectangle: 'Click two opposite corners.',
    circle: 'Click the centre, then click a point on the edge.',
    freehand: 'Press and drag to draw. Release to finish.',
  };
  hint(`${opts.label ? `${opts.label}: ` : ''}${hints[kind]}`);
}
export function cancelSketch(silent) {
  if (!sketch) return;
  sketch = null;
  map.getSource(SK)?.setData({ type: 'FeatureCollection', features: [] });
  map.getCanvas().style.cursor = '';
  map.dragPan.enable();
  setTimeout(() => map.doubleClickZoom.enable(), 350);
  hint(null);
  if (!silent) { setToolActive('identify'); $('#measure-box').hidden = true; }
}
export const sketchActive = () => !!sketch;

function hint(t) {
  let el = $('#map-hint');
  if (!t) { el?.remove(); return; }
  if (!el) { el = h('div', { id: 'map-hint', class: 'map-hint', role: 'status' }); $('.map-col').append(el); }
  el.textContent = t;
}

function snapPoint(e) {
  if (!drawOpts.snap) return e.lngLat.toArray();
  const ids = vectorLayers().filter((l) => l.visible).flatMap((l) => [`${l.id}-icon`, `${l.id}-circle`, `${l.id}-line`, `${l.id}-fill`]).filter((id) => map.getLayer(id));
  const p = e.point, r = 10;
  const feats = map.queryRenderedFeatures([[p.x - r, p.y - r], [p.x + r, p.y + r]], { layers: ids.filter((id) => map.getLayer(id)) });
  let best = null, bd = r * r;
  for (const f of feats) {
    turf.coordEach(f, (c) => {
      const q = map.project(c);
      const d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
      if (d < bd) { bd = d; best = c; }
    });
  }
  return best ? [...best] : e.lngLat.toArray();
}

function geometryFor(s, cursor) {
  const pts = cursor ? [...s.pts, cursor] : s.pts;
  switch (s.kind) {
    case 'point': return pts[0] ? { type: 'Point', coordinates: pts[0] } : null;
    case 'line': case 'freehand-line':
      return pts.length >= 2 ? { type: 'LineString', coordinates: pts } : null;
    case 'polygon': case 'freehand':
      if (pts.length < 3) return pts.length === 2 ? { type: 'LineString', coordinates: pts } : null;
      return { type: 'Polygon', coordinates: [[...pts, pts[0]]] };
    case 'rectangle': {
      if (pts.length < 2) return null;
      const [a, b] = pts;
      const [x0, x1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])], [y0, y1] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
      return { type: 'Polygon', coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]] };
    }
    case 'circle': {
      if (pts.length < 2) return null;
      const rad = turf.distance(pts[0], pts[1], { units: 'meters' });
      if (!rad) return null;
      return turf.circle(pts[0], rad, { units: 'meters', steps: 72 }).geometry;
    }
    default: return null;
  }
}

function drawSketch() {
  const g = geometryFor(sketch, sketch.cursor);
  const feats = sketch.pts.map((c) => turf.point(c));
  if (g) feats.unshift({ type: 'Feature', properties: {}, geometry: g });
  map.getSource(SK).setData({ type: 'FeatureCollection', features: feats });
  sketch.opts.onUpdate?.(g);
}

function finishSketch() {
  const s = sketch;
  const g = geometryFor(s, null);
  if (!g || (s.kind === 'polygon' && g.type !== 'Polygon')) {
    toast(s.kind === 'polygon' ? 'A polygon needs at least 3 vertices.' : 'Not enough vertices.', 'warn');
    return;
  }
  cancelSketch(true);
  let feat = { type: 'Feature', properties: {}, geometry: g };
  if (g.type === 'Polygon') {
    const k = turf.kinks(feat);
    if (k.features.length) toast('Warning: the polygon is self-intersecting (invalid geometry). Analysis results may be unreliable.', 'warn');
  }
  s.opts.onDone?.(feat);
  if (!sketch) setToolActive('identify');
}

function onClick(e) {
  if (!sketch) return drawOpts.captureClick ? drawOpts.captureClick(e) : identify(e);
  const c = snapPoint(e);
  const k = sketch.kind;
  if (k === 'freehand') return;
  sketch.pts.push(c);
  if (k === 'point' || ((k === 'rectangle' || k === 'circle') && sketch.pts.length === 2)) { drawSketch(); finishSketch(); return; }
  drawSketch();
}
function onDblClick(e) {
  if (!sketch || !['line', 'polygon'].includes(sketch.kind)) return;
  e.preventDefault();
  // the two clicks of a dblclick added two vertices at the same spot: drop one
  const p = sketch.pts;
  if (p.length >= 2) {
    const a = map.project(p[p.length - 1]), b = map.project(p[p.length - 2]);
    if (Math.hypot(a.x - b.x, a.y - b.y) < 4) p.pop();
  }
  finishSketch();
}
function onMove(e) {
  if (!sketch) return;
  if (sketch.kind === 'freehand' && sketch.drawing) {
    const last = sketch.pts[sketch.pts.length - 1];
    const q = map.project(last), p = e.point;
    if (!last || Math.hypot(q.x - p.x, q.y - p.y) > 3) sketch.pts.push(e.lngLat.toArray());
    drawSketch();
    return;
  }
  if (!sketch.pts.length) return;
  sketch.cursor = snapPoint(e);
  drawSketch();
}
function onDown(e) {
  if (sketch?.kind !== 'freehand') return;
  e.preventDefault();
  map.dragPan.disable();
  sketch.drawing = true;
  sketch.pts = [e.lngLat.toArray()];
}
function onUp() {
  if (sketch?.kind !== 'freehand' || !sketch.drawing) return;
  sketch.drawing = false;
  map.dragPan.enable();
  if (sketch.pts.length > 2) {
    const g = turf.simplify(turf.polygon([[...sketch.pts, sketch.pts[0]]]), { tolerance: 0.2 * metersToDeg(), highQuality: true });
    sketch.pts = g.geometry.coordinates[0].slice(0, -1);
    finishSketch();
  }
}
const metersToDeg = () => 1 / (2 ** map.getZoom());
function onKey(e) {
  if (!sketch || /input|textarea|select/i.test(document.activeElement?.tagName)) return;
  if (e.key === 'Escape') { cancelSketch(); }
  else if (e.key === 'Enter') finishSketch();
  else if (e.key === 'Backspace') { e.preventDefault(); sketch.pts.pop(); drawSketch(); }
}

// ------------------------------------------------------------------ drawing into layers
export function drawFeature(kind) {
  setToolActive(`draw-${kind}`);
  startSketch(kind, {
    label: `Draw ${kind}`,
    onDone: (feat) => {
      let l = getLayer(drawOpts.target);
      if (!l || l.kind !== 'vector') {
        l = state.layers.find((x) => x.kind === 'vector' && x.meta.isSketch);
        if (!l) {
          l = addVectorLayer({ type: 'FeatureCollection', features: [] }, 'Sketches', { source: 'Drawn by user', isSketch: true });
          l.style.color = '#e8590c';
        }
      }
      snapshot(l);
      const props = Object.fromEntries(l.meta.fields.map((f) => [f, null]));
      feat.properties = { ...props, _fid: nextFid(l) };
      l.geojson.features.push(feat);
      updateVector(l);
      toast(`Feature added to "${l.name}". Ctrl+Z to undo.`, 'ok');
      drawFeature(kind); // stay in drawing mode
    },
  });
}

// ------------------------------------------------------------------ measurement
const DIST_UNITS = { m: ['meters', 1], km: ['kilometers', 1e-3], ft: ['feet', 3.28084], mi: ['miles', 1 / 1609.344], nmi: ['nautical miles', 1 / 1852] };
const AREA_UNITS = { 'm²': 1, 'km²': 1e-6, ha: 1e-4, ac: 1 / 4046.8564224, 'ft²': 10.7639104, 'mi²': 1 / 2589988.110336 };
let mUnits = { d: 'km', a: 'ha' };

function utmPlanarArea(geom) {
  const c = turf.centroid(geom).geometry.coordinates;
  const zone = Math.floor((c[0] + 180) / 6) + 1;
  const def = `+proj=utm +zone=${zone} ${c[1] < 0 ? '+south ' : ''}+datum=WGS84 +units=m +no_defs`;
  let a = 0;
  const rings = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  for (const poly of rings) poly.forEach((ring, k) => {
    const p = ring.map((q) => proj4('EPSG:4326', def, q));
    let s = 0;
    for (let i = 0; i < p.length - 1; i++) s += p[i][0] * p[i + 1][1] - p[i + 1][0] * p[i][1];
    a += (k === 0 ? 1 : -1) * Math.abs(s / 2);
  });
  return { a, zone: `${zone}${c[1] < 0 ? 'S' : 'N'}` };
}

export function measureReport(g) {
  if (!g) return null;
  const out = [];
  if (g.type === 'LineString') {
    const m = turf.length(g, { units: 'meters' });
    out.push(['Great-circle distance', `${fmt(m * DIST_UNITS[mUnits.d][1], 3)} ${mUnits.d}`]);
    out.push(['Segments', g.coordinates.length - 1]);
    const n = g.coordinates.length;
    if (n >= 2) {
      const last = [g.coordinates[n - 2], g.coordinates[n - 1]];
      const seg = turf.distance(last[0], last[1], { units: 'meters' });
      out.push(['Last segment', `${fmt(seg * DIST_UNITS[mUnits.d][1], 3)} ${mUnits.d}`]);
      out.push(['Azimuth (last segment)', `${fmt((turf.bearing(last[0], last[1]) + 360) % 360, 2)}°`]);
    }
  } else if (g.type === 'Polygon') {
    const a = turf.area(g);
    const u = AREA_UNITS[mUnits.a];
    out.push(['Geodesic area', `${fmt(a * u, 3)} ${mUnits.a}`]);
    const pl = utmPlanarArea(g);
    out.push([`Planar area (UTM ${pl.zone})`, `${fmt(pl.a * u, 3)} ${mUnits.a}`]);
    const per = turf.length(turf.polygonToLine(turf.polygon(g.coordinates)), { units: 'meters' });
    out.push(['Perimeter', `${fmt(per * DIST_UNITS[mUnits.d][1], 3)} ${mUnits.d}`]);
  } else if (g.type === 'Point') {
    out.push(['Coordinates', `${g.coordinates[1].toFixed(6)}, ${g.coordinates[0].toFixed(6)}`]);
  }
  return out;
}

function showMeasure(g, kind) {
  const box = $('#measure-box');
  const rep = measureReport(g);
  const unitSel = (list, cur, key) => h('select', { 'aria-label': 'Units', onchange: (e) => { mUnits[key] = e.target.value; showMeasure(g, kind); } },
    Object.keys(list).map((u) => h('option', { value: u, selected: u === cur }, u)));
  setKids(box, 
    h('div', { class: 'fb-head' }, h('b', null, kind === 'area' ? 'Measure area' : 'Measure distance'),
      h('button', { class: 'icon-btn', 'aria-label': 'Close measurement', onclick: () => { box.hidden = true; clearMeasure(); cancelSketch(true); } }, '✕')),
    h('div', { class: 'row' }, unitSel(DIST_UNITS, mUnits.d, 'd'), kind === 'area' ? unitSel(AREA_UNITS, mUnits.a, 'a') : null),
    rep ? h('dl', { class: 'kv' }, rep.flatMap(([k, v]) => [h('dt', null, k), h('dd', { class: 'mono' }, v)])) : h('p', { class: 'muted' }, 'Click on the map to start.'),
  );
  box.hidden = false;
}
export function clearMeasure() { map.getSource('ov-measure')?.setData({ type: 'FeatureCollection', features: [] }); }

export function measure(kind) {
  setToolActive(kind === 'area' ? 'measure-area' : 'measure-line');
  clearMeasure();
  showMeasure(null, kind);
  startSketch(kind === 'area' ? 'polygon' : 'line', {
    label: kind === 'area' ? 'Measure area' : 'Measure distance',
    onUpdate: (g) => showMeasure(g, kind),
    onDone: (f) => {
      map.getSource('ov-measure').setData({ type: 'FeatureCollection', features: [f] });
      showMeasure(f.geometry, kind);
      toast('Measurement complete. Start a new one from the toolbar.', 'ok');
    },
  });
}

// ------------------------------------------------------------------ AOI
export function setAOI(feat) {
  state.aoi = feat ? { type: 'Feature', properties: { name: 'AOI' }, geometry: feat.geometry } : null;
  map.getSource('ov-aoi')?.setData({ type: 'FeatureCollection', features: state.aoi ? [state.aoi] : [] });
  raiseOverlays();
}
export function drawAOI(kind = 'rectangle', then) {
  startSketch(kind, { label: 'Area of interest', onDone: (f) => { setAOI(f); toast('Area of interest set.', 'ok'); then?.(f); } });
}

// ------------------------------------------------------------------ selection by rectangle
export function selectByRectangle() {
  const l = getLayer(state.activeLayerId);
  if (!l || l.kind !== 'vector') return toast('Select a vector layer in the Layers panel first.', 'warn');
  setToolActive('select-rect');
  startSketch('rectangle', {
    label: `Select features in "${l.name}"`,
    onDone: (f) => {
      const ids = l.geojson.features.filter((x) => { try { return turf.booleanIntersects(x, f); } catch { return false; } }).map((x) => x.properties._fid);
      setSelection(l.id, ids);
      toast(`${ids.length} feature(s) selected in "${l.name}".`, 'ok');
    },
  });
}

// ------------------------------------------------------------------ identify
function identify(e) {
  popup?.remove();
  const vis = vectorLayers().filter((l) => l.visible);
  const ids = vis.flatMap((l) => [`${l.id}-icon`, `${l.id}-circle`, `${l.id}-line`, `${l.id}-fill`]).filter((id) => map.getLayer(id));
  const p = e.point;
  const hits = ids.length ? map.queryRenderedFeatures([[p.x - 4, p.y - 4], [p.x + 4, p.y + 4]], { layers: ids }) : [];
  const parts = [];
  if (hits.length) {
    const hit = hits[0];
    const lid = hit.layer.id.replace(/-(circle|line|fill)$/, '');
    const l = getLayer(lid);
    const fid = hit.properties._fid;
    const feat = l.geojson.features.find((f) => f.properties._fid === fid);
    setSelection(l.id, [fid], e.originalEvent.shiftKey);
    state.activeLayerId = l.id;
    const props = Object.entries(feat?.properties || {}).filter(([k]) => k !== '_fid').slice(0, 40);
    parts.push(`<div class="pp-title">${escapeHtml(l.name)}</div>`);
    parts.push(`<table class="pp-table">${props.map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(typeof v === 'object' ? JSON.stringify(v) : v)}</td></tr>`).join('') || '<tr><td>No attributes</td></tr>'}</table>`);
  } else if (!e.originalEvent.shiftKey) clearSelection();

  for (const l of rasterLayers().filter((x) => x.visible)) {
    const px = lonLatToPixel(l.grid, e.lngLat.lng, e.lngLat.lat);
    if (!px) continue;
    const vals = Object.entries(l.bands).slice(0, 8).map(([b, arr]) => `<tr><th>${escapeHtml(b)}</th><td>${Number.isNaN(arr[px.i]) ? 'NoData' : fmt(arr[px.i], 4)}</td></tr>`);
    parts.push(`<div class="pp-title">${escapeHtml(l.name)} <small>pixel ${px.col}, ${px.row}</small></div><table class="pp-table">${vals.join('')}</table>`);
  }
  if (!parts.length) return;
  parts.push(`<div class="pp-foot mono">${e.lngLat.lat.toFixed(6)}, ${e.lngLat.lng.toFixed(6)}</div>`);
  popup = new maplibregl.Popup({ maxWidth: '320px', className: 'gv-popup' }).setLngLat(e.lngLat).setHTML(parts.join('')).addTo(map);
}
