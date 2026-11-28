// Vector analysis toolbox (Turf.js v7, geodesic where applicable) and the
// visual query builder. Every tool is declared once in TOOLS; the form UI,
// command palette entries and help text are generated from the declaration.
import { state, viewBBox } from './map.js';
import { h, runTask, fmt, toast, download, toCSV, setKids } from './util.js';
import { openPanel, field, select, btn, row, section, num, text, table, helpBlock } from './ui.js';
import { getLayer, vectorLayers, rasterLayers, addVectorLayer, addRasterLayer, setSelection, fieldsOf, zoomToLayer, snapshot, updateVector, applyStyle, buildClasses } from './layers.js';
import { GP_TOOLS } from './geoprocess.js';
import { compileFeatureExpr, truthy } from './expr.js';
import { addHistory } from './project.js';
import { commandIcon } from './icons.js';

const fc = (features) => ({ type: 'FeatureCollection', features });
const clean = (p) => { const o = { ...(p || {}) }; delete o._fid; return o; };
const isPoly = (f) => /Polygon/.test(f.geometry?.type);
const isLine = (f) => /LineString/.test(f.geometry?.type);
const isPoint = (f) => /Point/.test(f.geometry?.type);
const hasType = (l, re) => l.meta.geometryTypes.some((t) => re.test(t));
const polysOf = (l) => l.geojson.features.filter(isPoly);
const flattenPolys = (feats) => feats.flatMap((f) => turf.flatten(f).features.map((p) => ({ ...p, properties: clean(f.properties) })));
const UNITS = [{ value: 'meters', label: 'meters' }, { value: 'kilometers', label: 'kilometers' }, { value: 'miles', label: 'miles' }, { value: 'feet', label: 'feet' }];
const toKm = { meters: 1e-3, kilometers: 1, miles: 1.609344, feet: 0.0003048 };

function unionAll(feats) {
  const polys = flattenPolys(feats);
  if (!polys.length) return null;
  if (polys.length === 1) return polys[0];
  return turf.union(fc(polys));
}
function safe(fn, fallback = null) { try { return fn(); } catch { return fallback; } }
function bboxHit(a, b) { return !(a[2] < b[0] || b[2] < a[0] || a[3] < b[1] || b[3] < a[1]); }
function withBBoxes(feats) { return feats.map((f) => ({ f, b: turf.bbox(f) })); }

// ------------------------------------------------------------------ tool declarations
// param types: layer(filter), layer2, num, units, field(of: paramKey), select(options), check
export const TOOLS = [
  { id: 'buffer', name: 'Buffer', group: 'Vector analysis', keywords: 'offset distance zone',
    help: { description: 'Creates geodesic buffer polygons at a distance around each feature.', output: 'Polygon layer.', limits: 'Very large distances (> ~1000 km) distort near the poles.' },
    params: [{ key: 'a', label: 'Input layer', type: 'layer' }, { key: 'dist', label: 'Distance', type: 'num', def: 500 }, { key: 'units', label: 'Units', type: 'select', options: UNITS, def: 'meters' },
      { key: 'dissolve', label: 'Dissolve overlapping buffers', type: 'check', def: false }],
    run: ({ a, dist, units, dissolve }) => {
      if (!(dist > 0)) throw new Error('Distance must be greater than zero.');
      let out = a.geojson.features.map((f) => safe(() => ({ ...turf.buffer(f, dist, { units, steps: 16 }), properties: clean(f.properties) }))).filter((f) => f?.geometry);
      if (dissolve) { const u = unionAll(out); out = u ? [{ ...u, properties: { buffer: `${dist} ${units}` } }] : []; }
      return { features: out, name: `${a.name} buffer ${dist} ${units}` };
    } },
  { id: 'clip', name: 'Clip', group: 'Vector analysis', keywords: 'cut extract',
    help: { description: 'Keeps the parts of the input features that fall inside the clip polygons. Points are filtered, lines are split at the boundary, polygons are intersected.', output: 'Same geometry type as input.' },
    params: [{ key: 'a', label: 'Input layer', type: 'layer' }, { key: 'b', label: 'Clip polygons', type: 'layer', filter: (l) => hasType(l, /Polygon/) }],
    run: ({ a, b }) => {
      const clip = unionAll(polysOf(b));
      if (!clip) throw new Error('The clip layer has no polygons.');
      const cb = turf.bbox(clip);
      const boundary = turf.flatten(turf.polygonToLine(clip)).features;
      const out = [];
      for (const f of a.geojson.features) {
        if (!bboxHit(turf.bbox(f), cb)) continue;
        if (isPoint(f)) { const pts = turf.flatten(f).features.filter((p) => turf.booleanPointInPolygon(p, clip)); if (pts.length) out.push({ type: 'Feature', properties: clean(f.properties), geometry: pts.length === 1 ? pts[0].geometry : { type: 'MultiPoint', coordinates: pts.map((p) => p.geometry.coordinates) } }); }
        else if (isLine(f)) {
          for (const part of turf.flatten(f).features) {
            let segs = [part];
            for (const bl of boundary) segs = segs.flatMap((sg) => { const r = safe(() => turf.lineSplit(sg, bl).features, []); return r.length ? r : [sg]; });
            segs.filter((sg) => turf.booleanPointInPolygon(turf.along(sg, turf.length(sg) / 2), clip)).forEach((sg) => out.push({ ...sg, properties: clean(f.properties) }));
          }
        } else if (isPoly(f)) { const r = safe(() => turf.intersect(fc([f, clip]))); if (r) out.push({ ...r, properties: clean(f.properties) }); }
      }
      return { features: out, name: `${a.name} clipped` };
    } },
  { id: 'intersect', name: 'Intersect', group: 'Vector analysis', keywords: 'overlay overlap',
    help: { description: 'Polygon overlay: returns the overlapping area of every pair of polygons, with attributes of both (B fields prefixed “b_”).', output: 'Polygon layer.' },
    params: [{ key: 'a', label: 'Layer A (polygons)', type: 'layer', filter: (l) => hasType(l, /Polygon/) }, { key: 'b', label: 'Layer B (polygons)', type: 'layer', filter: (l) => hasType(l, /Polygon/) }],
    run: ({ a, b }) => {
      const B = withBBoxes(polysOf(b));
      const out = [];
      for (const f of polysOf(a)) {
        const fb = turf.bbox(f);
        for (const { f: g, b: gb } of B) {
          if (!bboxHit(fb, gb)) continue;
          const r = safe(() => turf.intersect(fc([f, g])));
          if (r) out.push({ ...r, properties: { ...clean(f.properties), ...Object.fromEntries(Object.entries(clean(g.properties)).map(([k, v]) => [`b_${k}`, v])) } });
        }
      }
      return { features: out, name: `${a.name} ∩ ${b.name}` };
    } },
  { id: 'union', name: 'Union (merge geometries)', group: 'Vector analysis', keywords: 'combine merge',
    help: { description: 'Unions all polygons of one or two layers into a single (multi)polygon.', output: 'Polygon layer with one feature.' },
    params: [{ key: 'a', label: 'Layer A (polygons)', type: 'layer', filter: (l) => hasType(l, /Polygon/) }, { key: 'b', label: 'Layer B (optional)', type: 'layer', optional: true, filter: (l) => hasType(l, /Polygon/) }],
    run: ({ a, b }) => {
      const u = unionAll([...polysOf(a), ...(b && b !== a ? polysOf(b) : [])]);
      if (!u) throw new Error('No polygons to union.');
      return { features: [{ ...u, properties: { source: b && b !== a ? `${a.name} ∪ ${b.name}` : a.name } }], name: `${a.name} union` };
    } },
  { id: 'difference', name: 'Difference (erase)', group: 'Vector analysis', keywords: 'erase subtract minus',
    help: { description: 'Removes from each polygon of A the area covered by polygons of B.', output: 'Polygon layer.' },
    params: [{ key: 'a', label: 'Input (polygons)', type: 'layer', filter: (l) => hasType(l, /Polygon/) }, { key: 'b', label: 'Erase polygons', type: 'layer', filter: (l) => hasType(l, /Polygon/) }],
    run: ({ a, b }) => {
      const B = withBBoxes(polysOf(b));
      const out = [];
      for (const f of polysOf(a)) {
        const fb = turf.bbox(f);
        const hits = B.filter((x) => bboxHit(fb, x.b)).map((x) => x.f);
        let r = f;
        if (hits.length) { const u = unionAll(hits); r = safe(() => turf.difference(fc([f, u]))); }
        if (r) out.push({ ...r, properties: clean(f.properties) });
      }
      return { features: out, name: `${a.name} − ${b.name}` };
    } },
  { id: 'dissolve', name: 'Dissolve', group: 'Vector analysis', keywords: 'aggregate merge by field',
    help: { description: 'Merges adjacent/overlapping polygons, optionally only those sharing the same value of a field.', output: 'Polygon layer.' },
    params: [{ key: 'a', label: 'Input (polygons)', type: 'layer', filter: (l) => hasType(l, /Polygon/) }, { key: 'field', label: 'Dissolve field', type: 'field', of: 'a', optional: true }],
    run: ({ a, field: fld }) => {
      const groups = new Map();
      for (const f of polysOf(a)) { const k = fld ? String(f.properties[fld] ?? '') : '*'; (groups.get(k) || groups.set(k, []).get(k)).push(f); }
      const out = [];
      for (const [k, feats] of groups) { const u = unionAll(feats); if (u) out.push({ ...u, properties: fld ? { [fld]: feats[0].properties[fld], count: feats.length } : { count: feats.length } }); }
      return { features: out, name: `${a.name} dissolved${fld ? ` by ${fld}` : ''}` };
    } },
  { id: 'merge', name: 'Merge layers', group: 'Data management', keywords: 'append combine',
    help: { description: 'Appends the features of two layers into a new layer (fields are combined).', output: 'New layer.' },
    params: [{ key: 'a', label: 'Layer A', type: 'layer' }, { key: 'b', label: 'Layer B', type: 'layer' }],
    run: ({ a, b }) => ({ features: [...a.geojson.features.map((f) => ({ ...f, properties: { ...clean(f.properties), source_layer: a.name } })), ...b.geojson.features.map((f) => ({ ...f, properties: { ...clean(f.properties), source_layer: b.name } }))], name: `${a.name} + ${b.name}` }) },
  { id: 'centroid', name: 'Centroids', group: 'Vector analysis', keywords: 'center point',
    help: { description: 'Mean-vertex centroid (or point on surface) of each feature.', output: 'Point layer.' },
    params: [{ key: 'a', label: 'Input layer', type: 'layer' }, { key: 'inside', label: 'Force point inside polygon (point on surface)', type: 'check', def: false }],
    run: ({ a, inside }) => ({ features: a.geojson.features.map((f) => ({ ...(inside && isPoly(f) ? turf.pointOnFeature(f) : turf.centroid(f)), properties: clean(f.properties) })), name: `${a.name} centroids` }) },
  { id: 'hull', name: 'Convex hull', group: 'Vector analysis', keywords: 'minimum bounding',
    help: { description: 'Smallest convex polygon enclosing all features (or each group of a field).', output: 'Polygon layer.' },
    params: [{ key: 'a', label: 'Input layer', type: 'layer' }, { key: 'field', label: 'Group by field', type: 'field', of: 'a', optional: true }],
    run: ({ a, field: fld }) => {
      const groups = new Map();
      for (const f of a.geojson.features) { const k = fld ? String(f.properties[fld] ?? '') : '*'; (groups.get(k) || groups.set(k, []).get(k)).push(f); }
      const out = [];
      for (const [k, feats] of groups) { const hh = safe(() => turf.convex(fc(feats))); if (hh) out.push({ ...hh, properties: fld ? { [fld]: k, count: feats.length } : { count: feats.length } }); }
      if (!out.length) throw new Error('A convex hull needs at least three distinct points.');
      return { features: out, name: `${a.name} convex hull` };
    } },
  { id: 'envelope', name: 'Bounding boxes', group: 'Vector analysis', keywords: 'bbox envelope extent',
    help: { description: 'Axis-aligned bounding rectangle per feature, or of the whole layer.', output: 'Polygon layer.' },
    params: [{ key: 'a', label: 'Input layer', type: 'layer' }, { key: 'whole', label: 'One box for the whole layer', type: 'check', def: false }],
    run: ({ a, whole }) => ({ features: whole ? [turf.bboxPolygon(turf.bbox(a.geojson), { properties: { name: a.name } })] : a.geojson.features.map((f) => ({ ...turf.bboxPolygon(turf.bbox(f)), properties: clean(f.properties) })), name: `${a.name} bbox` }) },
  { id: 'simplify', name: 'Simplify', group: 'Vector analysis', keywords: 'generalize douglas peucker',
    help: { description: 'Douglas–Peucker simplification. Tolerance in metres (converted to degrees at the layer latitude).', output: 'Same geometry type.' },
    params: [{ key: 'a', label: 'Input layer', type: 'layer', filter: (l) => hasType(l, /Line|Polygon/) }, { key: 'tol', label: 'Tolerance (m)', type: 'num', def: 100 }],
    run: ({ a, tol }) => {
      const lat = (a.meta.bbox[1] + a.meta.bbox[3]) / 2;
      const deg = tol / (111320 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
      const before = a.geojson.features.reduce((s, f) => s + turf.coordAll(f).length, 0);
      const out = a.geojson.features.map((f) => ({ ...turf.simplify(f, { tolerance: deg, highQuality: true }), properties: clean(f.properties) }));
      const after = out.reduce((s, f) => s + turf.coordAll(f).length, 0);
      toast(`Vertices: ${fmt(before, 0)} → ${fmt(after, 0)}`, 'info');
      return { features: out, name: `${a.name} simplified ${tol} m` };
    } },
  { id: 'voronoi', name: 'Voronoi / Thiessen polygons', group: 'Vector analysis', keywords: 'thiessen proximity',
    help: { description: 'Thiessen polygons around points, clipped to the layer extent plus a margin. Each polygon keeps its point\'s attributes.', output: 'Polygon layer.' },
    params: [{ key: 'a', label: 'Points', type: 'layer', filter: (l) => hasType(l, /Point/) }],
    run: ({ a }) => {
      const pts = a.geojson.features.flatMap((f) => turf.flatten(f).features.map((p) => ({ ...p, properties: clean(f.properties) })));
      if (pts.length < 2) throw new Error('At least two points are needed.');
      const b = turf.bbox(fc(pts)), dx = (b[2] - b[0]) * 0.1 || 0.01, dy = (b[3] - b[1]) * 0.1 || 0.01;
      const v = turf.voronoi(fc(pts), { bbox: [b[0] - dx, b[1] - dy, b[2] + dx, b[3] + dy] });
      return { features: v.features.map((f, i) => (f ? { ...f, properties: pts[i].properties } : null)).filter(Boolean), name: `${a.name} Thiessen` };
    } },
  { id: 'spatial-join', name: 'Spatial join', group: 'Vector analysis', keywords: 'join by location attributes',
    help: { description: 'Adds to each target feature the attributes of the first join polygon it intersects (fields prefixed “j_”).', output: 'Copy of the target layer with joined fields.' },
    params: [{ key: 'a', label: 'Target layer', type: 'layer' }, { key: 'b', label: 'Join polygons', type: 'layer', filter: (l) => hasType(l, /Polygon/) }],
    run: ({ a, b }) => {
      const B = withBBoxes(polysOf(b));
      let hits = 0;
      const out = a.geojson.features.map((f) => {
        const probe = isPoint(f) ? f : turf.pointOnFeature(f);
        const pb = turf.bbox(probe);
        const m = B.find((x) => bboxHit(pb, x.b) && safe(() => turf.booleanIntersects(probe, x.f), false));
        if (m) hits++;
        return { ...f, properties: { ...clean(f.properties), ...Object.fromEntries(Object.entries(clean(m?.f.properties)).map(([k, v]) => [`j_${k}`, v])) } };
      });
      toast(`${hits} of ${out.length} features matched a join polygon.`, 'info');
      return { features: out, name: `${a.name} joined ${b.name}` };
    } },
  { id: 'count-points', name: 'Count points in polygons', group: 'Vector analysis', keywords: 'aggregate sum points',
    help: { description: 'Counts points falling in each polygon and optionally sums / averages a numeric field.', output: 'Copy of the polygon layer with pt_count (+ pt_sum, pt_mean).' },
    params: [{ key: 'b', label: 'Polygons', type: 'layer', filter: (l) => hasType(l, /Polygon/) }, { key: 'a', label: 'Points', type: 'layer', filter: (l) => hasType(l, /Point/) }, { key: 'field', label: 'Sum field (optional)', type: 'field', of: 'a', optional: true }],
    run: ({ a, b, field: fld }) => {
      const pts = a.geojson.features.flatMap((f) => turf.flatten(f).features.map((p) => ({ ...p, properties: f.properties })));
      const out = polysOf(b).map((poly) => {
        const pb = turf.bbox(poly);
        const inside = pts.filter((p) => { const [x, y] = p.geometry.coordinates; return x >= pb[0] && x <= pb[2] && y >= pb[1] && y <= pb[3] && turf.booleanPointInPolygon(p, poly); });
        const vals = fld ? inside.map((p) => +p.properties[fld]).filter(Number.isFinite) : [];
        const sum = vals.reduce((s, v) => s + v, 0);
        return { ...poly, properties: { ...clean(poly.properties), pt_count: inside.length, ...(fld ? { pt_sum: sum, pt_mean: vals.length ? sum / vals.length : null } : {}) } };
      });
      return { features: out, name: `${b.name} point counts` };
    } },
  { id: 'nearest', name: 'Nearest feature', group: 'Vector analysis', keywords: 'closest proximity near distance',
    help: { description: 'For each feature of A, finds the nearest feature of B (geodesic distance from A\'s centroid to B\'s geometry).', output: 'Copy of A with near_fid, near_dist_m and the nearest feature\'s label field.' },
    params: [{ key: 'a', label: 'From layer', type: 'layer' }, { key: 'b', label: 'Near layer', type: 'layer' }, { key: 'field', label: 'Label field of near layer', type: 'field', of: 'b', optional: true }],
    run: ({ a, b, field: fld }) => {
      if (a.geojson.features.length * b.geojson.features.length > 4e6) throw new Error('Too many feature pairs for in-browser processing (limit 4 million).');
      const dist = (p, g) => {
        if (isPoint(g)) return Math.min(...turf.flatten(g).features.map((q) => turf.distance(p, q, { units: 'meters' })));
        if (isLine(g)) return Math.min(...turf.flatten(g).features.map((l) => turf.pointToLineDistance(p, l, { units: 'meters' })));
        if (isPoly(g)) return turf.booleanPointInPolygon(p, g) ? 0 : Math.min(...turf.flatten(turf.polygonToLine(g)).features.map((l) => turf.pointToLineDistance(p, l, { units: 'meters' })));
        return Infinity;
      };
      const out = a.geojson.features.map((f) => {
        const p = turf.centroid(f);
        let best = null, bd = Infinity;
        for (const g of b.geojson.features) { if (g === f) continue; const d = safe(() => dist(p, g), Infinity); if (d < bd) { bd = d; best = g; } }
        return { ...f, properties: { ...clean(f.properties), near_fid: best?.properties._fid ?? null, near_dist_m: Number.isFinite(bd) ? +bd.toFixed(2) : null, ...(fld ? { near_label: best?.properties[fld] ?? null } : {}) } };
      });
      return { features: out, name: `${a.name} nearest ${b.name}` };
    } },
  { id: 'line-intersections', name: 'Line intersections', group: 'Vector analysis', keywords: 'crossing points',
    help: { description: 'Points where lines (or polygon boundaries) of A cross those of B.', output: 'Point layer.' },
    params: [{ key: 'a', label: 'Layer A', type: 'layer', filter: (l) => hasType(l, /Line|Polygon/) }, { key: 'b', label: 'Layer B', type: 'layer', filter: (l) => hasType(l, /Line|Polygon/) }],
    run: ({ a, b }) => {
      const B = withBBoxes(b.geojson.features);
      const out = [];
      for (const f of a.geojson.features) {
        const fb = turf.bbox(f);
        for (const { f: g, b: gb } of B) {
          if (f === g || !bboxHit(fb, gb)) continue;
          for (const p of safe(() => turf.lineIntersect(f, g).features, [])) out.push({ ...p, properties: { a_fid: f.properties._fid, b_fid: g.properties._fid } });
        }
      }
      return { features: out, name: `${a.name} × ${b.name} intersections` };
    } },
  { id: 'grid', name: 'Hexagon / square grid', group: 'Data management', keywords: 'tessellation fishnet hex',
    help: { description: 'Creates a regular grid over a layer extent (or the current view). Useful for aggregation with Count points / Zonal statistics.', output: 'Polygon layer.' },
    params: [{ key: 'a', label: 'Extent of layer', type: 'layer', optional: true }, { key: 'shape', label: 'Shape', type: 'select', options: [{ value: 'hex', label: 'Hexagons' }, { value: 'square', label: 'Squares' }], def: 'hex' }, { key: 'size', label: 'Cell size (km)', type: 'num', def: 5 }],
    run: ({ a, shape, size }) => {
      const b = a ? a.meta.bbox : viewBBox();
      if (!b) throw new Error('Choose a layer for the extent.');
      const area = turf.area(turf.bboxPolygon(b)) / 1e6;
      if (area / (size * size) > 20000) throw new Error('Grid would have more than 20 000 cells. Increase the cell size.');
      const g = shape === 'hex' ? turf.hexGrid(b, size, { units: 'kilometers' }) : turf.squareGrid(b, size, { units: 'kilometers' });
      g.features.forEach((f, i) => { f.properties = { cell_id: i + 1 }; });
      return { features: g.features, name: `${shape === 'hex' ? 'Hex' : 'Square'} grid ${size} km` };
    } },
  { id: 'geom-fields', name: 'Add geometry attributes', group: 'Data management', keywords: 'area length perimeter coordinates',
    help: { description: 'Adds geodesic area (m², ha), perimeter / length (m) and centroid coordinates to the layer\'s attributes (edits the layer in place; Ctrl+Z to undo).', output: 'Same layer with new fields.' },
    params: [{ key: 'a', label: 'Layer', type: 'layer' }],
    inPlace: true,
    run: ({ a }) => {
      snapshot(a);
      for (const f of a.geojson.features) {
        const c = turf.centroid(f).geometry.coordinates;
        const p = f.properties;
        if (isPoly(f)) { p.area_m2 = +turf.area(f).toFixed(2); p.area_ha = +(p.area_m2 / 1e4).toFixed(4); p.perim_m = +turf.length(turf.polygonToLine(f), { units: 'meters' }).toFixed(2); }
        if (isLine(f)) p.length_m = +turf.length(f, { units: 'meters' }).toFixed(2);
        p.cx = +c[0].toFixed(6); p.cy = +c[1].toFixed(6);
      }
      updateVector(a);
      return { message: `Geometry attributes added to “${a.name}”.` };
    } },
  { id: 'distance-matrix', name: 'Distance matrix', group: 'Vector analysis', keywords: 'od matrix pairwise',
    help: { description: 'Geodesic distances (km) between the centroids of every feature in A and every feature in B.', output: 'Table and CSV (max 250 × 250).' },
    params: [{ key: 'a', label: 'From', type: 'layer' }, { key: 'b', label: 'To', type: 'layer' }, { key: 'field', label: 'Label field (From)', type: 'field', of: 'a', optional: true }, { key: 'field2', label: 'Label field (To)', type: 'field', of: 'b', optional: true }],
    run: ({ a, b, field: fa, field2: fb }) => {
      const A = a.geojson.features.slice(0, 250), B = b.geojson.features.slice(0, 250);
      const ca = A.map((f) => turf.centroid(f)), cbb = B.map((f) => turf.centroid(f));
      const la = A.map((f) => String(fa ? f.properties[fa] : `#${f.properties._fid}`)), lb = B.map((f) => String(fb ? f.properties[fb] : `#${f.properties._fid}`));
      const rows = [['from \\ to', ...lb], ...ca.map((p, i) => [la[i], ...cbb.map((q) => +turf.distance(p, q, { units: 'kilometers' }).toFixed(3))])];
      download('distance_matrix_km.csv', toCSV(rows), 'text/csv');
      return { message: `Distance matrix ${A.length} × ${B.length} downloaded (distance_matrix_km.csv).`, table: rows.slice(0, 21).map((r) => r.slice(0, 9)) };
    } },
];
TOOLS.push(...GP_TOOLS);
export const TOOL_BY_ID = Object.fromEntries(TOOLS.map((t) => [t.id, t]));

// ------------------------------------------------------------------ generic tool form
export function openTool(id) {
  const tool = TOOL_BY_ID[id];
  const vals = {};
  const body = h('div');
  const out = h('div', { class: 'results' });
  const draw = () => {
    const vl = vectorLayers(), rl = rasterLayers().filter((l) => l.bands && Object.keys(l.bands).length);
    const needsVec = tool.params.some((p) => p.type === 'layer' && !p.optional), needsRas = tool.params.some((p) => p.type === 'raster');
    if (needsVec && !vl.length) return setKids(body, h('div', { class: 'callout' }, h('p', null, 'Add or import a vector layer first (Catalog tab → Demo data, or Data → Import).')));
    if (needsRas && !rl.length) return setKids(body, h('div', { class: 'callout' }, h('p', null, 'Add a raster with pixel values first (GeoTIFF import, Spectral Index Lab, Terrain analysis, KDE / IDW…).')));
    setKids(body, helpBlock(tool.help), ...tool.params.map((p) => {
      if (p.type === 'raster') {
        if (!rl.some((l) => l.id === vals[p.key])) vals[p.key] = (rl.find((l) => l.id === state.activeLayerId) || rl[0])?.id || '';
        return field(p.label, select(rl.map((l) => ({ value: l.id, label: l.name })), vals[p.key], (v) => { vals[p.key] = v; draw(); }));
      }
      if (p.type === 'band') {
        const l = getLayer(vals[p.of]);
        const bs = l?.bands ? Object.keys(l.bands) : [];
        if (!bs.includes(vals[p.key])) vals[p.key] = (l?.render?.band && bs.includes(l.render.band)) ? l.render.band : bs[0] || '';
        return field(p.label, select(bs, vals[p.key], (v) => { vals[p.key] = v; }));
      }
      if (p.type === 'text') { if (vals[p.key] === undefined) vals[p.key] = p.def; return field(p.label, text(vals[p.key], { onchange: (e) => { vals[p.key] = e.target.value; } })); }
      if (p.type === 'layer') {
        const opts = vl.filter(p.filter || (() => true));
        if (vals[p.key] === undefined) vals[p.key] = p.optional ? '' : (opts.find((l) => l.id === state.activeLayerId) || opts[0])?.id || '';
        return field(p.label, select([...(p.optional ? [{ value: '', label: '(none)' }] : []), ...opts.map((l) => ({ value: l.id, label: `${l.name} (${l.meta.featureCount})` }))], vals[p.key], (v) => { vals[p.key] = v; draw(); }));
      }
      if (p.type === 'field') {
        const l = getLayer(vals[p.of]);
        const fs = l ? fieldsOf(l) : [];
        if (!fs.includes(vals[p.key])) vals[p.key] = p.optional ? '' : fs[0] || '';
        return field(p.label, select([...(p.optional ? [{ value: '', label: '(none)' }] : []), ...fs], vals[p.key], (v) => { vals[p.key] = v; }));
      }
      if (vals[p.key] === undefined) vals[p.key] = p.def;
      if (p.type === 'num') return field(p.label, num(vals[p.key], { onchange: (e) => { vals[p.key] = +e.target.value; } }));
      if (p.type === 'select') return field(p.label, select(p.options, vals[p.key], (v) => { vals[p.key] = v; }));
      if (p.type === 'check') return h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!vals[p.key], onchange: (e) => { vals[p.key] = e.target.checked; } }), p.label);
      return null;
    }), row(btn(`Run ${tool.name}`, run, 'btn primary wide')), out);
  };
  const run = () => runTask(tool.name, async () => {
    const args = {};
    for (const p of tool.params) {
      if (p.type === 'layer' || p.type === 'raster') { args[p.key] = getLayer(vals[p.key]) || null; if (!args[p.key] && !p.optional) throw new Error(`Choose “${p.label}”.`); }
      else args[p.key] = vals[p.key];
    }
    const r = await tool.run(args);
    if (r.raster) {
      const l = addRasterLayer({ ...r.raster, meta: { ...(r.raster.meta || {}), source: r.raster.meta?.source || args.a?.name || args.r?.name } });
      out.prepend(h('div', { class: 'result' }, h('p', null, `Created raster “${l.name}” (${l.grid.width}×${l.grid.height} px).`), row(btn('Zoom', () => zoomToLayer(l), 'btn small'))));
      addHistory(tool.name, args.a?.name || args.r?.name, paramSummary(tool, vals), l.name, l.id);
      return;
    }
    if (r.message) {
      toast(r.message, 'ok');
      out.prepend(h('div', { class: 'result' }, h('p', null, r.message), r.table ? table(r.table[0], r.table.slice(1).map((x) => x.map((v) => (typeof v === 'number' ? fmt(v, 3) : v)))) : null));
      addHistory(tool.name, args.a?.name, paramSummary(tool, vals), r.message, args.a?.id);
      return;
    }
    if (r.layers) {
      const made = [];
      for (const part of r.layers) {
        if (!part.features.length) continue;
        const l = addVectorLayer(fc(part.features), part.name, { source: `${tool.name} of ${args.a?.name || ''}`, kind: 'Analysis product (vector)' });
        if (part.style) { try { Object.assign(l.style, part.style); applyStyle(l); } catch (e) { console.warn(e); } }
        made.push(l);
      }
      out.prepend(h('div', { class: 'result' }, h('p', null, `Created ${made.length} layer(s): ${made.slice(0, 6).map((l) => l.name).join(', ')}${made.length > 6 ? '…' : ''}`)));
      addHistory(tool.name, args.a?.name, paramSummary(tool, vals), `${made.length} layers`, made[0]?.id);
      return;
    }
    if (!r.features.length) throw new Error(`${tool.name} produced no features. Check that the inputs overlap.`);
    const l = addVectorLayer(fc(r.features), r.name, { source: `${tool.name} of ${args.a?.name || args.r?.name || ''}`, kind: 'Analysis product (vector)' });
    if (r.style) { try { Object.assign(l.style, r.style); if (!r.style.classes && l.style.mode !== 'single') buildClasses(l); applyStyle(l); } catch (e) { console.warn(e); } }
    out.prepend(h('div', { class: 'result' }, h('p', null, `Created “${l.name}” with ${fmt(l.meta.featureCount, 0)} feature(s).`), row(btn('Zoom', () => zoomToLayer(l), 'btn small'))));
    addHistory(tool.name, [args.a?.name || args.r?.name, args.b?.name].filter(Boolean).join(' + '), paramSummary(tool, vals), l.name, l.id);
  });
  draw();
  openPanel(tool.name, body);
}
function paramSummary(tool, vals) {
  return Object.fromEntries(tool.params.filter((p) => p.type !== 'layer').map((p) => [p.key, vals[p.key]]).filter(([, v]) => v !== '' && v != null));
}

// ------------------------------------------------------------------ select by location
const RELS = [
  { value: 'intersects', label: 'intersect' }, { value: 'within', label: 'are completely within' }, { value: 'contains', label: 'completely contain' },
  { value: 'touches', label: 'touch the boundary of' }, { value: 'disjoint', label: 'are disjoint from' }, { value: 'distance', label: 'are within a distance of' },
];
export function openSelectByLocation() {
  const s = { a: state.activeLayerId, b: '', rel: 'intersects', dist: 1, units: 'kilometers', add: false };
  const body = h('div');
  const draw = () => {
    const vl = vectorLayers();
    if (vl.length < 1) return setKids(body, h('p', { class: 'callout' }, 'Add vector layers first.'));
    if (!getLayer(s.a) || getLayer(s.a).kind !== 'vector') s.a = vl[0].id;
    if (!getLayer(s.b)) s.b = (vl.find((l) => l.id !== s.a) || vl[0]).id;
    setKids(body, 
      helpBlock({ description: 'Selects features of the target layer by their spatial relationship with features of the selecting layer (or the selected features only, when the selecting layer has a selection).' }),
      field('Select features from', select(vl.map((l) => ({ value: l.id, label: l.name })), s.a, (v) => { s.a = v; })),
      field('that', select(RELS, s.rel, (v) => { s.rel = v; draw(); })),
      s.rel === 'distance' ? row(num(s.dist, { onchange: (e) => { s.dist = +e.target.value; } }), select(UNITS, s.units, (v) => { s.units = v; })) : null,
      field('features of', select(vl.map((l) => ({ value: l.id, label: l.name })), s.b, (v) => { s.b = v; })),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', onchange: (e) => { s.add = e.target.checked; } }), 'Add to current selection'),
      row(btn('Select', () => runTask('Select by location', async () => {
        const A = getLayer(s.a), B = getLayer(s.b);
        let src = B.geojson.features;
        if (state.selection.layerId === B.id && state.selection.ids.size) src = src.filter((f) => state.selection.ids.has(f.properties._fid));
        let targets = src;
        if (s.rel === 'distance') targets = src.map((f) => safe(() => turf.buffer(f, s.dist, { units: s.units }))).filter(Boolean);
        const TB = withBBoxes(targets);
        const test = {
          intersects: (f, g) => turf.booleanIntersects(f, g), distance: (f, g) => turf.booleanIntersects(f, g),
          within: (f, g) => turf.booleanWithin(f, g), contains: (f, g) => turf.booleanContains(f, g), touches: (f, g) => turf.booleanTouches(f, g),
        };
        const ids = [];
        for (const f of A.geojson.features) {
          const fb = turf.bbox(f);
          const near = TB.filter((x) => bboxHit(fb, x.b) && x.f !== f);
          const hit = s.rel === 'disjoint' ? near.every((x) => safe(() => !turf.booleanIntersects(f, x.f), true)) : near.some((x) => safe(() => test[s.rel](f, x.f), false));
          if (hit) ids.push(f.properties._fid);
        }
        const prev = s.add && state.selection.layerId === A.id ? [...state.selection.ids] : [];
        setSelection(A.id, [...new Set([...prev, ...ids])]);
        toast(`${ids.length} feature(s) of “${A.name}” selected.`, 'ok');
        addHistory('Select by location', A.name, { relation: s.rel, of: B.name, ...(s.rel === 'distance' ? { distance: `${s.dist} ${s.units}` } : {}) }, `${ids.length} selected`, A.id);
      }), 'btn primary wide')));
  };
  draw();
  openPanel('Select by Location', body);
}

// ------------------------------------------------------------------ query builder
const OPS = ['=', '!=', '>', '>=', '<', '<=', 'contains', 'starts with', 'is empty', 'is not empty'];
export function openQueryBuilder(layerId) {
  const q = { layer: layerId || state.activeLayerId, rows: [], free: '', add: false };
  const body = h('div');
  const buildExpr = (l) => q.rows.map((r, i) => {
    const f = `"${r.field}"`;
    const lit = typeof r.value === 'number' || (r.value !== '' && !Number.isNaN(+r.value) && l.meta.fieldTypes?.[r.field] === 'number') ? +r.value : `'${String(r.value).replace(/'/g, '')}'`;
    let e;
    if (r.op === 'contains') e = `contains(${f}, ${typeof lit === 'number' ? `'${lit}'` : lit})`;
    else if (r.op === 'starts with') e = `startswith(${f}, ${typeof lit === 'number' ? `'${lit}'` : lit})`;
    else if (r.op === 'is empty') e = `(${f} == null or ${f} == '')`;
    else if (r.op === 'is not empty') e = `not (${f} == null or ${f} == '')`;
    else e = `${f} ${r.op} ${lit}`;
    if (r.not) e = `not (${e})`;
    return (i ? ` ${r.join} ` : '') + e;
  }).join('');
  const draw = () => {
    const vl = vectorLayers();
    if (!vl.length) return setKids(body, h('p', { class: 'callout' }, 'Add a vector layer first.'));
    if (!getLayer(q.layer) || getLayer(q.layer).kind !== 'vector') q.layer = vl[0].id;
    const l = getLayer(q.layer);
    const fs = fieldsOf(l);
    if (!q.rows.length && fs.length) q.rows.push({ field: fs[0], op: '>', value: '', join: 'and', not: false });
    const preview = h('code', { class: 'mono small block' }, q.free || buildExpr(l) || '—');
    const upd = () => { preview.textContent = q.free || buildExpr(l) || '—'; };
    setKids(body, 
      helpBlock({ description: 'Build conditions visually (AND / OR / NOT) or type an expression, e.g. population > 100000 and continent = \'Asia\'. Functions: abs, round, upper, lower, len, if… Special: $area (m²), $length, $perimeter.' }),
      field('Layer', select(vl.map((x) => ({ value: x.id, label: x.name })), q.layer, (v) => { q.layer = v; q.rows = []; q.free = ''; draw(); })),
      h('div', { class: 'qb-rows' }, q.rows.map((r, i) => h('div', { class: 'qb-row' },
        i ? select(['and', 'or'], r.join, (v) => { r.join = v; upd(); }, { class: 'mini', 'aria-label': 'Join' }) : h('span', { class: 'qb-where' }, 'where'),
        h('label', { class: 'check mini', title: 'Negate (NOT)' }, h('input', { type: 'checkbox', checked: r.not, onchange: (e) => { r.not = e.target.checked; upd(); } }), 'not'),
        select(fs, r.field, (v) => { r.field = v; upd(); }, { 'aria-label': 'Field' }),
        select(OPS, r.op, (v) => { r.op = v; draw(); }, { class: 'mini', 'aria-label': 'Operator' }),
        /empty/.test(r.op) ? null : valueInput(l, r, upd),
        btn('✕', () => { q.rows.splice(i, 1); draw(); }, 'icon-btn', { 'aria-label': 'Remove condition' })))),
      row(btn('+ Condition', () => { q.rows.push({ field: fs[0], op: '=', value: '', join: 'and', not: false }); draw(); }, 'btn small'),
        btn('Edit as expression', () => { q.free = buildExpr(l); draw(); }, 'btn small')),
      q.free !== '' ? field('Expression', h('textarea', { rows: 3, class: 'mono', oninput: (e) => { q.free = e.target.value; upd(); } }, q.free)) : null,
      h('div', null, h('small', { class: 'muted' }, 'Expression: '), preview),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', onchange: (e) => { q.add = e.target.checked; } }), 'Add to current selection'),
      row(btn('Select', () => runQuery(false), 'btn primary'), btn('Create layer from result', () => runQuery(true), 'btn')));
  };
  const runQuery = (asLayer) => runTask('Query', async () => {
    const l = getLayer(q.layer);
    const expr = q.free || buildExpr(l);
    if (!expr) throw new Error('Add at least one condition.');
    const { fn } = compileFeatureExprExt(expr, fieldsOf(l));
    const hits = l.geojson.features.filter((f) => { try { return truthy(fn(f)); } catch { return false; } });
    if (asLayer) {
      if (!hits.length) throw new Error('No features match the query.');
      const nl = addVectorLayer(fc(JSON.parse(JSON.stringify(hits))), `${l.name} [${expr.slice(0, 40)}]`, { source: `Query on ${l.name}`, query: expr });
      addHistory('Query → new layer', l.name, { expression: expr }, nl.name, nl.id);
    } else {
      const prev = q.add && state.selection.layerId === l.id ? [...state.selection.ids] : [];
      setSelection(l.id, [...new Set([...prev, ...hits.map((f) => f.properties._fid)])]);
      addHistory('Select by attribute', l.name, { expression: expr }, `${hits.length} selected`, l.id);
    }
    toast(`${hits.length} of ${l.geojson.features.length} features match.`, 'ok');
  });
  draw();
  openPanel('Query Builder', body);
}
function valueInput(l, r, upd) {
  const vals = [...new Set(l.geojson.features.map((f) => f.properties[r.field]).filter((v) => v != null && v !== ''))];
  const id = `dl-${Math.random().toString(36).slice(2, 8)}`;
  return h('span', { class: 'qb-val' },
    h('input', { type: 'text', value: r.value, list: id, 'aria-label': 'Value', oninput: (e) => { r.value = e.target.value; upd(); } }),
    h('datalist', { id }, vals.slice(0, 200).map((v) => h('option', { value: String(v) }))));
}
/** Feature expressions + string helpers used by the query builder. */
export function compileFeatureExprExt(src, fields) {
  const extra = { contains: (a, b) => String(a ?? '').toLowerCase().includes(String(b ?? '').toLowerCase()), startswith: (a, b) => String(a ?? '').toLowerCase().startsWith(String(b ?? '').toLowerCase()) };
  return compileFeatureExpr(src, fields, extra);
}

// ------------------------------------------------------------------ toolbox (all tools, grouped, searchable)
export function openToolbox() {
  const body = h('div', { class: 'tbx' });
  const q = h('input', { type: 'search', placeholder: 'Search tools — buffer, hot spot, IDW, contour…', 'aria-label': 'Search tools', class: 'tbx-search' });
  const list = h('div');
  const draw = () => {
    const s = q.value.trim().toLowerCase();
    const groups = new Map();
    for (const t of TOOLS) {
      if (s && !`${t.name} ${t.keywords} ${t.group}`.toLowerCase().includes(s)) continue;
      if (!groups.has(t.group)) groups.set(t.group, []);
      groups.get(t.group).push(t);
    }
    setKids(list, groups.size ? [...groups].map(([g, ts]) => h('details', { class: 'tbx-group', open: true },
      h('summary', null, g, h('small', null, ` ${ts.length}`)),
      ts.map((t) => h('button', { type: 'button', class: 'tbx-item', title: t.help?.description || '', onclick: () => openTool(t.id) },
        h('span', { class: 'mi-icon', html: commandIcon({ id: `tool-${t.id}` }) }), h('span', null, h('b', null, t.name), h('small', null, t.help?.description?.split('. ')[0] || '')))))) : h('p', { class: 'hint' }, 'No tool matches.'));
  };
  q.addEventListener('input', draw);
  draw();
  setKids(body, q, list);
  openPanel('Geoprocessing toolbox', body);
  setTimeout(() => q.focus(), 50);
}
