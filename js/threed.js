// 3D tab: camera, terrain, OpenStreetMap 3D buildings and extrusion of any
// vector layer (polygons by value, points as columns, lines as walls).
import { modelsCard } from './models3d.js';
import { BUILDINGS, RAMPS } from './config.js';
import { map, state } from './map.js';
import { h, bus, toast, fmt, runTask } from './util.js';
import { field, select, btn, row, num, refreshTab } from './ui.js';
import { getLayer, vectorLayers, fieldsOf, colorExpr, syncOrder, zoomToLayer } from './layers.js';
import { rampLUT, rampCSS } from './raster.js';
import { toggle3D, is3D, getExaggeration, setExaggeration } from './terrain.js';
import { addHistory } from './project.js';

const POLY = ['match', ['geometry-type'], ['Polygon', 'MultiPolygon'], true, false];
const bld = { on: false, color: 'height', single: '#c9c2b8', opacity: 0.9 };
const form = { layer: '', mode: 'field', field: '', height: 100, scale: 1, base: '', size: 250, color: 'ramp', single: '#1d5fa8', ramp: 'viridis', opacity: 0.85 };
let orbit = null;

const geomKind = (l) => (l.meta.geometryTypes.some((t) => /Polygon/.test(t)) ? 'polygon' : l.meta.geometryTypes.some((t) => /Line/.test(t)) ? 'line' : 'point');
const numericFields = (l) => fieldsOf(l).filter((f) => l.geojson.features.some((x) => typeof x.properties[f] === 'number'));
const hex = (lut, i) => `#${[0, 1, 2].map((c) => Math.round(lut[i * 3 + c]).toString(16).padStart(2, '0')).join('')}`;

// ------------------------------------------------------------------ camera
function stopOrbit() { if (orbit) { cancelAnimationFrame(orbit); orbit = null; refreshTab('3d'); } }
function startOrbit() {
  if (orbit) return stopOrbit();
  if (map.getPitch() < 30) map.easeTo({ pitch: 60, duration: 600 });
  let last = performance.now();
  const step = (t) => {
    map.setBearing((map.getBearing() + (t - last) * 0.012) % 360);
    last = t;
    orbit = requestAnimationFrame(step);
  };
  orbit = requestAnimationFrame(step);
  const stop = () => stopOrbit();
  map.once('mousedown', stop); map.once('touchstart', stop); map.once('wheel', stop);
  refreshTab('3d');
}

// ------------------------------------------------------------------ buildings
function buildingColor() {
  if (bld.color === 'single') return bld.single;
  const stops = [[0, '#eeeae3'], [10, '#ddd3c4'], [25, '#c6b49c'], [50, '#a88e76'], [100, '#7f6453'], [200, '#4f3d36']];
  return ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 8], ...stops.flat()];
}
export function setBuildings(on) {
  bld.on = on;
  if (on) {
    if (!map.getSource('gv-buildings')) map.addSource('gv-buildings', { type: 'vector', url: BUILDINGS.tilejson, attribution: BUILDINGS.attribution });
    if (!map.getLayer('gv-buildings-3d')) {
      map.addLayer({
        id: 'gv-buildings-3d', type: 'fill-extrusion', source: 'gv-buildings', 'source-layer': BUILDINGS.sourceLayer, minzoom: BUILDINGS.minzoom,
        paint: {
          'fill-extrusion-color': buildingColor(),
          'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], BUILDINGS.minzoom, 0, BUILDINGS.minzoom + 0.5, ['coalesce', ['get', 'render_height'], 8]],
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
          'fill-extrusion-opacity': bld.opacity,
        },
      });
      syncOrder();
    }
    map.setLayoutProperty('gv-buildings-3d', 'visibility', 'visible');
    if (map.getZoom() < BUILDINGS.minzoom) toast(`3D buildings appear from zoom ${BUILDINGS.minzoom}. Zoom into a city.`, 'info');
    if (map.getPitch() < 30) map.easeTo({ pitch: 55, duration: 700 });
  } else if (map.getLayer('gv-buildings-3d')) map.setLayoutProperty('gv-buildings-3d', 'visibility', 'none');
}
function restyleBuildings() {
  if (!map.getLayer('gv-buildings-3d')) return;
  map.setPaintProperty('gv-buildings-3d', 'fill-extrusion-color', buildingColor());
  map.setPaintProperty('gv-buildings-3d', 'fill-extrusion-opacity', bld.opacity);
}

// ------------------------------------------------------------------ layer extrusion
const derivedId = (l) => `${l.id}-x3d`;
function derivedData(l, x) {
  const feats = [];
  for (const f of l.geojson.features) {
    if (!f.geometry) continue;
    try {
      if (/Point/.test(f.geometry.type)) {
        for (const p of turf.flatten(f).features) feats.push({ ...turf.circle(p, x.size / 2, { units: 'meters', steps: 16 }), properties: f.properties });
      } else if (/LineString/.test(f.geometry.type)) {
        const b = turf.buffer(f, x.size / 2, { units: 'meters', steps: 4 });
        if (b) feats.push({ ...b, properties: f.properties });
      }
    } catch { /* skip invalid geometry */ }
  }
  return { type: 'FeatureCollection', features: feats };
}
function heightExpr(x) {
  if (x.mode === 'constant') return +x.height;
  return ['*', ['to-number', ['get', x.field], 0], +x.scale];
}
function colorFor(l, x) {
  if (x.color === 'style') return colorExpr(l);
  if (x.color === 'single') return x.single;
  const vals = x.mode === 'field' ? l.geojson.features.map((f) => +f.properties[x.field]).filter(Number.isFinite) : [];
  if (vals.length < 2) return hex(rampLUT(x.ramp, 2), 1);
  let lo = Math.min(...vals) * x.scale, hi = Math.max(...vals) * x.scale;
  if (hi <= lo) hi = lo + 1;
  const n = 6, lut = rampLUT(x.ramp, n);
  return ['interpolate', ['linear'], heightExpr(x), ...Array.from({ length: n }, (_, i) => [lo + ((hi - lo) * i) / (n - 1), hex(lut, i)]).flat()];
}
export function applyExtrusion(l) {
  const x = l.extrude;
  if (!x) return;
  const kind = geomKind(l);
  const lid = `${l.id}-extrude`;
  let source = l.id, filter = POLY;
  if (kind !== 'polygon') {
    source = derivedId(l);
    const data = derivedData(l, x);
    if (map.getSource(source)) map.getSource(source).setData(data); else map.addSource(source, { type: 'geojson', data });
    filter = null;
  }
  if (map.getLayer(lid) && map.getLayer(lid).source !== source) map.removeLayer(lid);
  if (!map.getLayer(lid)) map.addLayer({ id: lid, type: 'fill-extrusion', source, ...(filter ? { filter } : {}), paint: {} });
  map.setPaintProperty(lid, 'fill-extrusion-height', ['+', heightExpr(x), x.base ? ['*', ['to-number', ['get', x.base], 0], +x.scale] : 0]);
  map.setPaintProperty(lid, 'fill-extrusion-base', x.base ? ['*', ['to-number', ['get', x.base], 0], +x.scale] : 0);
  map.setPaintProperty(lid, 'fill-extrusion-color', colorFor(l, x));
  map.setPaintProperty(lid, 'fill-extrusion-opacity', x.opacity * (l.opacity ?? 1));
  map.setPaintProperty(lid, 'fill-extrusion-vertical-gradient', true);
  map.setLayoutProperty(lid, 'visibility', l.visible ? 'visible' : 'none');
  if (kind === 'polygon' && map.getLayer(`${l.id}-fill`)) map.setLayoutProperty(`${l.id}-fill`, 'visibility', 'none');
  syncOrder();
}
export function removeExtrusion(l) {
  const lid = `${l.id}-extrude`;
  if (map.getLayer(lid)) map.removeLayer(lid);
  if (map.getSource(derivedId(l))) map.removeSource(derivedId(l));
  if (map.getLayer(`${l.id}-fill`)) map.setLayoutProperty(`${l.id}-fill`, 'visibility', l.visible ? 'visible' : 'none');
  delete l.extrude;
  refreshTab('3d');
}

bus.on('data', (l) => { if (l?.extrude) applyExtrusion(l); });
bus.on('style', (l) => { if (l?.extrude && l.extrude.color === 'style') applyExtrusion(l); });
bus.on('removed', (l) => { if (map.getSource(derivedId(l))) map.removeSource(derivedId(l)); });
bus.on('layer-restored', (nl, saved) => { if (saved?.extrude) { nl.extrude = saved.extrude; applyExtrusion(nl); } });

// ------------------------------------------------------------------ tab UI
const switchEl = (checked, onchange, label) => h('label', { class: 'switch' },
  h('input', { type: 'checkbox', role: 'switch', checked, onchange: (e) => onchange(e.target.checked), 'aria-label': label }), h('span', { class: 'switch-track' }), h('span', null, label));
const card = (title, sub, ...kids) => h('section', { class: 'card3d' }, h('div', { class: 'card3d-head' }, h('b', null, title), sub ? h('small', { class: 'muted' }, sub) : null), ...kids);
const range = (value, min, max, step, on, fmtv = (v) => v) => {
  const out = h('output', { class: 'mono tiny' }, fmtv(value));
  return h('span', { class: 'slider' }, h('input', { type: 'range', min, max, step, value, oninput: (e) => { out.textContent = fmtv(+e.target.value); on(+e.target.value); } }), out);
};

export function render3DTab() {
  const vl = vectorLayers();
  if (!getLayer(form.layer) || getLayer(form.layer)?.kind !== 'vector') form.layer = (vl.find((l) => l.id === state.activeLayerId) || vl.find((l) => geomKind(l) === 'polygon') || vl[0])?.id || '';
  const l = getLayer(form.layer);
  const kind = l ? geomKind(l) : null;
  const nf = l ? numericFields(l) : [];
  if (l && form.mode === 'field' && !nf.includes(form.field)) form.field = nf.find((f) => /pop|height|value|zs_mean|area/i.test(f)) || nf[0] || '';
  if (l && !nf.length) form.mode = 'constant';
  const extruded = vl.filter((x) => x.extrude);

  return h('div', { class: 'tab3d' },
    card('View', is3D() ? '3D terrain on' : '2D',
      h('div', { class: 'seg' },
        h('button', { type: 'button', class: !is3D() ? 'active' : '', onclick: () => { if (is3D()) toggle3D(false); map.easeTo({ pitch: 0, bearing: 0 }); setTimeout(() => refreshTab('3d'), 50); } }, '2D'),
        h('button', { type: 'button', class: is3D() ? 'active' : '', onclick: () => { if (!is3D()) toggle3D(true); setTimeout(() => refreshTab('3d'), 50); } }, '3D')),
      field('Tilt (pitch)', range(Math.round(map.getPitch()), 0, 85, 1, (v) => map.setPitch(v), (v) => `${v}°`)),
      field('Rotation (bearing)', range(Math.round(map.getBearing()), -180, 180, 1, (v) => map.setBearing(v), (v) => `${v}°`)),
      h('div', { class: 'row wrap' },
        btn('Tilt 60°', () => map.easeTo({ pitch: 60 }), 'btn small'),
        btn('Reset north', () => map.easeTo({ pitch: 0, bearing: 0 }), 'btn small'),
        btn(orbit ? '■ Stop orbit' : '▶ Orbit', startOrbit, `btn small ${orbit ? 'primary' : ''}`))),
    card('Terrain', 'AWS Terrain Tiles',
      switchEl(is3D(), (v) => { toggle3D(v); setTimeout(() => refreshTab('3d'), 50); }, '3D terrain'),
      field('Vertical exaggeration', range(getExaggeration(), 0.5, 5, 0.1, setExaggeration, (v) => `×${(+v).toFixed(1)}`))),
    card('3D buildings', `OpenStreetMap · zoom ≥ ${BUILDINGS.minzoom}`,
      switchEl(bld.on, (v) => { setBuildings(v); refreshTab('3d'); }, 'Show 3D buildings'),
      bld.on ? [
        field('Colour', select([{ value: 'height', label: 'By height' }, { value: 'single', label: 'Single colour' }], bld.color, (v) => { bld.color = v; restyleBuildings(); refreshTab('3d'); })),
        bld.color === 'single' ? field('Building colour', h('input', { type: 'color', value: bld.single, oninput: (e) => { bld.single = e.target.value; restyleBuildings(); } })) : null,
        field('Opacity', range(bld.opacity, 0.2, 1, 0.05, (v) => { bld.opacity = v; restyleBuildings(); })),
      ] : null,
      h('p', { class: 'hint' }, 'Heights come from OpenStreetMap tags; missing heights default to ~8 m.')),
    card('Extrude a layer', 'Polygons · points as columns · lines as walls',
      !vl.length ? h('p', { class: 'hint' }, 'Add a vector layer first (Catalog → Demo data).') : [
        field('Layer', select(vl.map((x) => ({ value: x.id, label: `${x.name} (${geomKind(x)})` })), form.layer, (v) => { form.layer = v; refreshTab('3d'); })),
        field('Height', h('div', { class: 'seg' },
          h('button', { type: 'button', class: form.mode === 'field' ? 'active' : '', disabled: !nf.length, onclick: () => { form.mode = 'field'; refreshTab('3d'); } }, 'From field'),
          h('button', { type: 'button', class: form.mode === 'constant' ? 'active' : '', onclick: () => { form.mode = 'constant'; refreshTab('3d'); } }, 'Constant'))),
        form.mode === 'field'
          ? row(field('Field', select(nf, form.field, (v) => { form.field = v; })), field('× multiplier', num(form.scale, { min: 0, onchange: (e) => { form.scale = +e.target.value || 1; } })))
          : field('Height (m)', num(form.height, { min: 0, onchange: (e) => { form.height = +e.target.value; } })),
        nf.length ? field('Base height field (optional)', select([{ value: '', label: '(ground)' }, ...nf], form.base, (v) => { form.base = v; })) : null,
        kind !== 'polygon' ? field(kind === 'point' ? 'Column diameter (m)' : 'Wall thickness (m)', num(form.size, { min: 1, onchange: (e) => { form.size = +e.target.value || 100; } })) : null,
        field('Colour', select([{ value: 'ramp', label: 'Ramp by height' }, { value: 'style', label: 'Layer symbology' }, { value: 'single', label: 'Single colour' }], form.color, (v) => { form.color = v; refreshTab('3d'); })),
        form.color === 'ramp' ? field('Ramp', h('div', null, select(Object.keys(RAMPS), form.ramp, (v) => { form.ramp = v; refreshTab('3d'); }), h('span', { class: 'ramp-swatch wide', style: { background: rampCSS(form.ramp) } }))) : null,
        form.color === 'single' ? field('Extrusion colour', h('input', { type: 'color', value: form.single, oninput: (e) => { form.single = e.target.value; } })) : null,
        field('Opacity', range(form.opacity, 0.2, 1, 0.05, (v) => { form.opacity = v; })),
        h('div', { class: 'row wrap' },
          btn(l?.extrude ? 'Update extrusion' : 'Extrude layer', () => runTask('Extrude layer', async () => {
            if (!l) throw new Error('Choose a layer.');
            if (form.mode === 'field' && !form.field) throw new Error('This layer has no numeric field; use a constant height.');
            if (kind !== 'polygon' && l.geojson.features.length > 20000) throw new Error('Too many features to convert to 3D columns/walls (limit 20 000).');
            l.extrude = { ...form };
            applyExtrusion(l);
            if (map.getPitch() < 30) map.easeTo({ pitch: 55, bearing: map.getBearing() || -20, duration: 700 });
            addHistory('3D extrusion', l.name, { height: form.mode === 'field' ? `${form.field} × ${form.scale}` : `${form.height} m`, color: form.color }, `${l.name} (3D)`, l.id);
            refreshTab('3d');
          }), 'btn primary'),
          l?.extrude ? btn('Remove 3D', () => removeExtrusion(l), 'btn') : null,
          l ? btn('Zoom', () => zoomToLayer(l), 'btn') : null),
        form.mode === 'field' && l && form.field ? h('p', { class: 'hint' }, (() => {
          const v = l.geojson.features.map((f) => +f.properties[form.field]).filter(Number.isFinite);
          return v.length ? `“${form.field}” ranges ${fmt(Math.min(...v), 2)} … ${fmt(Math.max(...v), 2)} → heights up to ${fmt(Math.max(...v) * form.scale, 0)} m. Adjust the multiplier for a readable scene.` : '';
        })()) : null,
      ]),
    modelsCard(card, () => refreshTab('3d')),
    extruded.length ? card('Extruded layers', null, h('ul', { class: 'list3d' }, extruded.map((x) => h('li', null,
      h('span', { class: 'ellipsis' }, x.name),
      h('small', { class: 'muted' }, x.extrude.mode === 'field' ? `${x.extrude.field} ×${x.extrude.scale}` : `${x.extrude.height} m`),
      btn('Edit', () => { Object.assign(form, x.extrude, { layer: x.id }); refreshTab('3d'); }, 'link-btn'),
      btn('Remove', () => removeExtrusion(x), 'link-btn'))))) : null);
}
