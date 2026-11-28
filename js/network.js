// Network Analysis: build a routable network from a line layer, then shortest
// route (multi-stop), service areas, closest facility and OD cost matrix.
import { map, state, overlaySource, raiseOverlays } from './map.js';
import { h, toast, runTask, fmt, download, toCSV, setStatus, setKids } from './util.js';
import { openPanel, field, select, btn, row, num, text, table, helpBlock, section, setToolActive } from './ui.js';
import { getLayer, vectorLayers, fieldsOf, addVectorLayer, applyStyle, updateVector } from './layers.js';
import { startSketch, cancelSketch } from './draw.js';
import { buildGraph, graphStats, route, directions, serviceArea, dijkstra, tracePath, odMatrix, addVirtualNode } from './netcore.js';
import { addHistory } from './project.js';
import { pushResult } from './rs.js';

const net = { layer: '', tolerance: 2, split: true, costMode: 'len', speedField: '', defaultSpeed: 40, onewayField: '', nameField: '', G: null, stats: null, key: '' };
const ui = { tab: 'network', stops: [], saOrigin: null, breaks: '1, 2, 4', incident: null, facilities: '', k: 3, origins: '', dests: '', maxSnap: 500 };
const lineLayers = () => vectorLayers().filter((l) => l.meta.geometryTypes.some((t) => /LineString/.test(t)));
const pointLayers = () => vectorLayers().filter((l) => l.meta.geometryTypes.some((t) => /Point/.test(t)));
const costLabel = () => (net.costMode === 'time' ? 'minutes' : 'km');
const toCost = (v) => (net.costMode === 'time' ? v * 60 : v * 1000); // user units → graph units
const fromCost = (v) => (net.costMode === 'time' ? v / 60 : v / 1000);

// ------------------------------------------------------------------ overlay (stops, origin, incident)
const OV = 'ov-network';
function drawOverlay() {
  overlaySource(OV);
  if (!map.getLayer(`${OV}-pt`)) {
    map.addLayer({ id: `${OV}-pt`, type: 'circle', source: OV, paint: { 'circle-radius': 9, 'circle-color': ['match', ['get', 'kind'], 'stop', '#1d5fa8', 'origin', '#2e7d32', 'incident', '#b3261e', '#555'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5 } });
    map.addLayer({ id: `${OV}-lbl`, type: 'symbol', source: OV, layout: { 'text-field': ['get', 'label'], 'text-size': 11, 'text-font': ['Open Sans Bold'], 'text-allow-overlap': true }, paint: { 'text-color': '#fff' } });
  }
  const f = [
    ...ui.stops.map((c, i) => ({ type: 'Feature', properties: { kind: 'stop', label: String(i + 1) }, geometry: { type: 'Point', coordinates: c } })),
    ui.saOrigin ? { type: 'Feature', properties: { kind: 'origin', label: 'O' }, geometry: { type: 'Point', coordinates: ui.saOrigin } } : null,
    ui.incident ? { type: 'Feature', properties: { kind: 'incident', label: '!' }, geometry: { type: 'Point', coordinates: ui.incident } } : null,
  ].filter(Boolean);
  map.getSource(OV).setData({ type: 'FeatureCollection', features: f });
  raiseOverlays();
}

// ------------------------------------------------------------------ graph management
function ensureGraph() {
  const l = getLayer(net.layer);
  if (!l) throw new Error('Choose a line layer and build the network first (Network tab).');
  const key = JSON.stringify([l.id, l.meta.featureCount, net.tolerance, net.split, net.speedField, net.defaultSpeed, net.onewayField]);
  if (net.G && net.key === key) return net.G;
  const t = performance.now();
  net.G = buildGraph(l.geojson.features, { tolerance: net.tolerance, split: net.split, speedField: net.speedField, defaultSpeed: net.defaultSpeed, onewayField: net.onewayField });
  net.stats = graphStats(net.G);
  net.stats.ms = performance.now() - t;
  net.key = key;
  return net.G;
}
/** Snap points onto the network (temporary nodes on the nearest edges), run fn, always clean up. */
function withSnapped(G, pts, fn, limit = ui.maxSnap) {
  const vs = [];
  try {
    for (const [i, pt] of pts.entries()) {
      const v = addVirtualNode(G, pt);
      vs.push(v);
      if (limit && v.dist > limit) throw new Error(`Point ${i + 1} is ${fmt(v.dist, 0)} m from the nearest road (limit ${limit} m). Click closer to the network.`);
    }
    return fn(vs.map((v) => v.id), vs);
  } finally {
    for (const v of vs.reverse()) v.cleanup();
  }
}
const lineFeature = (coords, props) => ({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: coords } });
function styleLayer(l, color, width = 4, fillOpacity = 0.35) {
  Object.assign(l.style, { color, stroke: color, width, fillOpacity });
  applyStyle(l);
}

// ------------------------------------------------------------------ panel
let body = null;
export function openNetwork(tab) {
  if (tab) ui.tab = tab;
  body = h('div', { class: 'net' });
  const mine = body;
  render();
  openPanel('Network Analysis', body, { wide: true, onClose: () => { if (body !== mine) return; cancelSketch(true); body = null; } });
  drawOverlay();
}
function render() {
  if (!body) return;
  const ll = lineLayers();
  if (!getLayer(net.layer)) net.layer = (ll.find((l) => /road|street|network|line/i.test(l.name)) || ll[0])?.id || '';
  const tabs = [['network', 'Network'], ['route', 'Route'], ['service', 'Service area'], ['closest', 'Closest facility'], ['od', 'OD matrix']];
  setKids(body, 
    h('div', { class: 'seg net-tabs' }, tabs.map(([id, lab]) => h('button', { type: 'button', class: ui.tab === id ? 'active' : '', onclick: () => { ui.tab = id; render(); } }, lab))),
    { network: networkTab, route: routeTab, service: serviceTab, closest: closestTab, od: odTab }[ui.tab](),
    h('div', { class: 'results', id: 'net-results' }));
}

function networkTab() {
  const ll = lineLayers();
  const l = getLayer(net.layer);
  const fields = l ? fieldsOf(l) : [];
  if (l && !net.nameField) net.nameField = fields.find((f) => /name/i.test(f)) || fields.find((f) => /street|road/i.test(f) && !/id$/i.test(f)) || '';
  if (l && !net.speedField) net.speedField = fields.find((f) => /speed|maxspeed|kmh/i.test(f)) || '';
  if (l && !net.onewayField) net.onewayField = fields.find((f) => /oneway|one_way|direction/i.test(f)) || '';
  const s = net.stats;
  return h('div', null,
    helpBlock({
      description: 'Turns a line layer (roads, paths, pipes, rivers) into a routable graph. Line ends and shared vertices within the snapping tolerance become nodes; crossings without a shared vertex can be split automatically.',
      formula: 'edge length = geodesic (haversine) metres · travel time = length ÷ speed',
      input: 'Line layer; optional speed (km/h), one-way (yes / -1) and street-name fields.',
      limits: 'Turn restrictions, elevation and traffic are not modelled. Bridges/tunnels that cross without connecting should have “split at crossings” turned off.',
    }),
    !ll.length ? h('div', { class: 'callout' }, h('p', null, 'No line layer loaded. Add the bundled demo road network from the Catalog tab (Demo: road network) or import your own roads.')) : [
      field('Network (line layer)', select(ll.map((x) => ({ value: x.id, label: `${x.name} (${x.meta.featureCount})` })), net.layer, (v) => { net.layer = v; net.G = null; net.stats = null; net.nameField = ''; net.speedField = ''; net.onewayField = ''; render(); })),
      row(field('Snapping tolerance (m)', num(net.tolerance, { min: 0.1, max: 100, step: 0.5, onchange: (e) => { net.tolerance = +e.target.value; } })),
        field('Default speed (km/h)', num(net.defaultSpeed, { min: 1, max: 200, onchange: (e) => { net.defaultSpeed = +e.target.value; } }))),
      row(field('Speed field', select([{ value: '', label: '(none)' }, ...fields], net.speedField, (v) => { net.speedField = v; })),
        field('One-way field', select([{ value: '', label: '(none — two-way)' }, ...fields], net.onewayField, (v) => { net.onewayField = v; }))),
      row(field('Street name field', select([{ value: '', label: '(none)' }, ...fields], net.nameField, (v) => { net.nameField = v; })),
        field('Max snap distance (m)', num(ui.maxSnap, { min: 10, max: 20000, onchange: (e) => { ui.maxSnap = +e.target.value || 500; } }))),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: net.split, onchange: (e) => { net.split = e.target.checked; } }), 'Split lines where they cross (planar network)'),
      field('Cost', h('div', { class: 'seg' }, [['len', 'Distance'], ['time', 'Travel time']].map(([v, lab]) => h('button', { type: 'button', class: net.costMode === v ? 'active' : '', onclick: () => { net.costMode = v; render(); } }, lab)))),
      row(btn('Build network', () => runTask('Build network', async () => { net.G = null; ensureGraph(); addHistory('Build network', l.name, { tolerance: net.tolerance, split: net.split, speed: net.speedField || `${net.defaultSpeed} km/h`, oneway: net.onewayField || 'none' }, `${net.stats.nodes} nodes, ${net.stats.edges} edges`); render(); }), 'btn primary'),
        s ? btn('Show dangles & islands', showProblems, 'btn') : null),
      s ? h('div', { class: 'net-stats' },
        [['Nodes', fmt(s.nodes, 0)], ['Edges', fmt(s.edges, 0)], ['Length', `${fmt(s.lengthKm, 1)} km`], ['Components', fmt(s.components, 0)], ['Largest component', `${fmt(s.largestPct, 1)} %`], ['Dead ends', fmt(s.dangles, 0)]]
          .map(([k, v]) => h('div', null, h('small', null, k), h('b', null, v)))) : null,
      s && s.components > 1 ? h('p', { class: 'callout small' }, `The network has ${s.components} disconnected parts. Routes cannot cross between them — raise the snapping tolerance or fix the geometry.`) : null,
      s ? h('p', { class: 'hint' }, `Built in ${fmt(s.ms, 0)} ms. Next: open the Route, Service area, Closest facility or OD matrix tab.`) : null,
    ]);
}
function showProblems() {
  const G = ensureGraph(), s = net.stats;
  const big = s.comp[s.degree.indexOf(Math.max(...s.degree))];
  const feats = [];
  G.nodes.forEach((c, i) => {
    const island = s.comp[i] !== big && s.components > 1;
    if (s.degree[i] === 1 || island) feats.push({ type: 'Feature', properties: { node: i, issue: island ? 'disconnected' : 'dead end', degree: s.degree[i] }, geometry: { type: 'Point', coordinates: c } });
  });
  if (!feats.length) return toast('No dead ends or disconnected parts found.', 'ok');
  const l = addVectorLayer({ type: 'FeatureCollection', features: feats }, 'Network issues', { source: 'Network topology check' });
  l.style = { ...l.style, mode: 'categorized', field: 'issue', classes: [{ value: 'dead end', label: 'Dead end', color: '#eda100' }, { value: 'disconnected', label: 'Disconnected part', color: '#e34948' }] };
  applyStyle(l);
}

function pickPoint(label, done) {
  setToolActive(null);
  startSketch('point', { label, onDone: (f) => { done(f.geometry.coordinates); drawOverlay(); render(); } });
}

// ------------------------------------------------------------------ route
function routeTab() {
  return h('div', null,
    helpBlock({ description: 'Shortest or fastest route visiting the stops in order. Click the map to add stops; each stop snaps to the nearest network node.', output: 'Route line layer (length, time) and turn-by-turn steps.' }),
    netLine(),
    section('Stops',
      ui.stops.length ? h('ol', { class: 'net-stops' }, ui.stops.map((c, i) => h('li', null, h('span', { class: 'mono small' }, `${c[1].toFixed(5)}, ${c[0].toFixed(5)}`),
        btn('▲', () => { if (i) { [ui.stops[i - 1], ui.stops[i]] = [ui.stops[i], ui.stops[i - 1]]; drawOverlay(); render(); } }, 'icon-btn small', { 'aria-label': 'Move stop up' }),
        btn('✕', () => { ui.stops.splice(i, 1); drawOverlay(); render(); }, 'icon-btn small', { 'aria-label': 'Remove stop' })))) : h('p', { class: 'hint' }, 'No stops yet.'),
      h('div', { class: 'row wrap' },
        btn('+ Add stop on map', () => pickPoint('Click the map to add a stop', (c) => ui.stops.push(c)), 'btn small primary'),
        btn('Use selected points', () => { const l = getLayer(state.selection.layerId); const f = l?.geojson.features.filter((x) => state.selection.ids.has(x.properties._fid) && x.geometry.type === 'Point'); if (!f?.length) return toast('Select point features on the map first.', 'warn'); ui.stops.push(...f.map((x) => x.geometry.coordinates)); drawOverlay(); render(); }, 'btn small'),
        btn('Clear stops', () => { ui.stops = []; drawOverlay(); render(); }, 'btn small'))),
    row(btn(`Find ${net.costMode === 'time' ? 'fastest' : 'shortest'} route`, runRoute, 'btn primary wide', { disabled: ui.stops.length < 2 })));
}
function netLine() {
  const l = getLayer(net.layer);
  return h('p', { class: 'net-line small' }, l ? `Network: ${l.name} · cost: ${net.costMode === 'time' ? 'travel time' : 'distance'}` : 'No network — build one in the Network tab.', ' ', btn('Change', () => { ui.tab = 'network'; render(); }, 'link-btn'));
}
function runRoute() {
  return runTask('Route', async () => {
    const G = ensureGraph();
    const { coords, len, time, steps, nEdges } = withSnapped(G, ui.stops, (nodes) => {
      const legs = route(G, nodes, net.costMode);
      return {
        coords: legs.flatMap((lg, i) => (i ? lg.coords.slice(1) : lg.coords)).map((c) => c.slice()),
        len: legs.reduce((s, x) => s + x.len, 0), time: legs.reduce((s, x) => s + x.time, 0),
        steps: directions(G, legs.flatMap((x) => x.edges), net.nameField), nEdges: legs.reduce((s, x) => s + x.edges.length, 0),
      };
    });
    const l = addVectorLayer({ type: 'FeatureCollection', features: [lineFeature(coords, { stops: ui.stops.length, length_km: +(len / 1000).toFixed(3), time_min: +(time / 60).toFixed(2), cost: net.costMode === 'time' ? 'fastest' : 'shortest' })] }, `Route (${fmt(len / 1000, 2)} km)`, { source: 'Network analysis — route', kind: 'Analysis product (network)' });
    styleLayer(l, '#1d5fa8', 5);
    const rows = steps.map((s, i) => [i + 1, s.name, fmt(s.len / 1000, 2), fmt(s.time / 60, 1)]);
    document.getElementById('net-results')?.prepend(h('div', { class: 'result' },
      h('h4', null, `Route · ${fmt(len / 1000, 2)} km · ${fmt(time / 60, 1)} min`),
      h('p', { class: 'small muted' }, `${ui.stops.length} stops · ${nEdges} network edges · time at segment speeds`),
      table(['#', 'Road', 'km', 'min'], rows)));
    pushResult({ kind: 'network', title: `Route ${fmt(len / 1000, 2)} km / ${fmt(time / 60, 1)} min`, summary: [['Length (km)', +(len / 1000).toFixed(3)], ['Travel time (min)', +(time / 60).toFixed(2)], ['Stops', ui.stops.length]], table: { headers: ['#', 'Road', 'km', 'min'], rows } });
    addHistory('Network route', getLayer(net.layer).name, { stops: ui.stops.length, cost: net.costMode }, l.name, l.id);
  });
}

// ------------------------------------------------------------------ service area
function serviceTab() {
  return h('div', null,
    helpBlock({ description: 'Everything reachable from an origin within network cost breaks (e.g. 1, 2, 4 km or 5, 10, 15 minutes). Produces reachable road segments and catchment polygons (concave hull of reached network).', output: 'Two layers: service-area lines and service-area polygons with a “break” field.' }),
    netLine(),
    section('Origin',
      h('p', { class: 'small' }, ui.saOrigin ? `Origin: ${ui.saOrigin[1].toFixed(5)}, ${ui.saOrigin[0].toFixed(5)}` : 'No origin set.'),
      h('div', { class: 'row wrap' }, btn('Pick origin on map', () => pickPoint('Click the service-area origin', (c) => { ui.saOrigin = c; }), 'btn small primary'),
        btn('Use selected point', () => { const l = getLayer(state.selection.layerId); const f = l?.geojson.features.find((x) => state.selection.ids.has(x.properties._fid) && x.geometry.type === 'Point'); if (!f) return toast('Select a point on the map first.', 'warn'); ui.saOrigin = f.geometry.coordinates; drawOverlay(); render(); }, 'btn small'))),
    field(`Breaks (${costLabel()}, comma separated)`, text(ui.breaks, { oninput: (e) => { ui.breaks = e.target.value; } })),
    row(btn('Generate service area', runService, 'btn primary wide', { disabled: !ui.saOrigin })));
}
function runService() {
  return runTask('Service area', async () => {
    const G = ensureGraph();
    const breaks = ui.breaks.split(/[,;\s]+/).map(Number).filter((v) => v > 0);
    if (!breaks.length) throw new Error('Enter at least one positive break value.');
    const areas = withSnapped(G, [ui.saOrigin], ([o]) => serviceArea(G, [o], breaks.map(toCost), net.costMode).areas.map((a) => ({ ...a, lines: a.lines.map((l) => l.map((c) => c.slice())) })));
    const lineFeats = [], polyFeats = [];
    for (const a of areas.slice().reverse()) {
      const b = +fromCost(a.break).toFixed(3);
      for (const seg of a.lines) lineFeats.push(lineFeature(seg, { break: b }));
      const pts = turf.featureCollection(a.points.map((p) => turf.point(p)));
      let poly = null;
      if (a.points.length >= 4) {
        try { poly = turf.concave(pts, { maxEdge: Math.max(0.3, (net.costMode === 'time' ? b * (net.defaultSpeed / 60) : b) / 3), units: 'kilometers' }); } catch { poly = null; }
        if (!poly) try { poly = turf.convex(pts); } catch { poly = null; }
      }
      if (poly) polyFeats.push({ ...poly, properties: { break: b, unit: costLabel(), area_km2: +(turf.area(poly) / 1e6).toFixed(3) } });
    }
    if (!lineFeats.length) throw new Error('Nothing reachable — increase the breaks.');
    const colors = ['#1a9850', '#91cf60', '#fee08b', '#fc8d59', '#d73027'];
    const cls = breaks.slice().sort((x, y) => x - y).map((b, i) => ({ value: String(+b.toFixed(3)), label: `≤ ${b} ${costLabel()}`, color: colors[Math.min(colors.length - 1, Math.round((i / Math.max(1, breaks.length - 1)) * (colors.length - 1)))] }));
    if (polyFeats.length) {
      const lp = addVectorLayer({ type: 'FeatureCollection', features: polyFeats }, `Service area polygons (${breaks.join(', ')} ${costLabel()})`, { source: 'Network analysis — service area' });
      lp.style = { ...lp.style, mode: 'categorized', field: 'break', classes: cls, fillOpacity: 0.28, stroke: '#333', width: 1 };
      applyStyle(lp);
    }
    const ll = addVectorLayer({ type: 'FeatureCollection', features: lineFeats }, `Service area lines (${breaks.join(', ')} ${costLabel()})`, { source: 'Network analysis — service area' });
    ll.style = { ...ll.style, mode: 'categorized', field: 'break', classes: cls, width: 3 };
    applyStyle(ll);
    const rows = polyFeats.slice().reverse().map((p) => [`≤ ${p.properties.break} ${costLabel()}`, fmt(p.properties.area_km2, 2)]);
    document.getElementById('net-results')?.prepend(h('div', { class: 'result' }, h('h4', null, 'Service area'), table(['Break', 'Area (km²)'], rows)));
    pushResult({ kind: 'network', title: `Service area (${breaks.join(', ')} ${costLabel()})`, table: { headers: ['Break', 'Area (km²)'], rows } });
    addHistory('Service area', getLayer(net.layer).name, { breaks: breaks.join(','), unit: costLabel() }, ll.name, ll.id);
  });
}

// ------------------------------------------------------------------ closest facility
function closestTab() {
  const pl = pointLayers();
  if (!getLayer(ui.facilities)) ui.facilities = (pl.find((l) => /facilit|hospital|station|school/i.test(l.name)) || pl[0])?.id || '';
  return h('div', null,
    helpBlock({ description: 'Finds the nearest facilities to an incident by network cost (not straight-line distance) and draws the routes.', output: 'Route layer with rank, facility name, length and time; ranking table.' }),
    netLine(),
    pl.length ? field('Facilities (point layer)', select(pl.map((x) => ({ value: x.id, label: x.name })), ui.facilities, (v) => { ui.facilities = v; })) : h('p', { class: 'callout small' }, 'Add a point layer of facilities (Catalog → Demo: facilities).'),
    field('Number of facilities to find', num(ui.k, { min: 1, max: 20, onchange: (e) => { ui.k = +e.target.value || 1; } })),
    section('Incident',
      h('p', { class: 'small' }, ui.incident ? `Incident: ${ui.incident[1].toFixed(5)}, ${ui.incident[0].toFixed(5)}` : 'No incident set.'),
      btn('Pick incident on map', () => pickPoint('Click the incident location', (c) => { ui.incident = c; }), 'btn small primary')),
    row(btn('Find closest facilities', runClosest, 'btn primary wide', { disabled: !ui.incident || !pl.length })));
}
function runClosest() {
  return runTask('Closest facility', async () => {
    const G = ensureGraph();
    const fl = getLayer(ui.facilities);
    const facs = fl.geojson.features.filter((f) => f.geometry?.type === 'Point');
    if (!facs.length) throw new Error('The facility layer has no points.');
    const nameField = fieldsOf(fl).find((f) => /name/i.test(f));
    const feats = withSnapped(G, [ui.incident, ...facs.map((f) => f.geometry.coordinates)], ([inc, ...fnodes], vs) => {
      if (vs[0].dist > ui.maxSnap) throw new Error(`The incident is ${fmt(vs[0].dist, 0)} m from the nearest road. Click closer to the network.`);
      const tree = dijkstra(G, inc, { cost: net.costMode });
      const ranked = facs.map((f, i) => ({ f, node: fnodes[i], cost: tree.dist[fnodes[i]] }))
        .filter((x) => Number.isFinite(x.cost)).sort((a, b) => a.cost - b.cost).slice(0, ui.k);
      if (!ranked.length) throw new Error('No facility is reachable from the incident on this network.');
      return ranked.map((r, i) => {
        const p = tracePath(G, tree, r.node);
        const cs = p.coords.map((c) => c.slice());
        return lineFeature(cs.length > 1 ? cs : [cs[0], cs[0]], { rank: i + 1, facility: nameField ? r.f.properties[nameField] : `#${r.f.properties._fid}`, length_km: +(p.len / 1000).toFixed(3), time_min: +(p.time / 60).toFixed(2) });
      });
    }, 0);
    const l = addVectorLayer({ type: 'FeatureCollection', features: feats }, `Closest facilities (${feats.length})`, { source: 'Network analysis — closest facility' });
    l.style = { ...l.style, mode: 'categorized', field: 'rank', width: 4.5, classes: feats.map((f, i) => ({ value: String(i + 1), label: `${i + 1}. ${f.properties.facility}`, color: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#4a3aa7', '#e34948'][i % 8] })) };
    applyStyle(l);
    const rows = feats.map((f) => [f.properties.rank, f.properties.facility, fmt(f.properties.length_km, 2), fmt(f.properties.time_min, 1)]);
    document.getElementById('net-results')?.prepend(h('div', { class: 'result' }, h('h4', null, 'Closest facilities'), table(['Rank', 'Facility', 'km', 'min'], rows)));
    pushResult({ kind: 'network', title: `Closest facilities to incident`, table: { headers: ['Rank', 'Facility', 'km', 'min'], rows } });
    addHistory('Closest facility', fl.name, { k: ui.k, cost: net.costMode }, l.name, l.id);
  });
}

// ------------------------------------------------------------------ OD matrix
function odTab() {
  const pl = pointLayers();
  if (!getLayer(ui.origins)) ui.origins = pl[0]?.id || '';
  if (!getLayer(ui.dests)) ui.dests = (pl[1] || pl[0])?.id || '';
  return h('div', null,
    helpBlock({ description: 'Network cost from every origin to every destination (up to 200 × 500).', output: 'Matrix table, CSV download, and nearest-destination fields (od_nearest, od_cost) written to the origin layer.' }),
    netLine(),
    pl.length ? [field('Origins (points)', select(pl.map((x) => ({ value: x.id, label: `${x.name} (${x.meta.featureCount})` })), ui.origins, (v) => { ui.origins = v; })),
      field('Destinations (points)', select(pl.map((x) => ({ value: x.id, label: `${x.name} (${x.meta.featureCount})` })), ui.dests, (v) => { ui.dests = v; })),
      row(btn('Compute OD matrix', runOD, 'btn primary wide'))] : h('p', { class: 'callout small' }, 'Add point layers for origins and destinations.'));
}
function runOD() {
  return runTask('OD cost matrix', async () => {
    const G = ensureGraph();
    const ol = getLayer(ui.origins), dl = getLayer(ui.dests);
    const O = ol.geojson.features.filter((f) => f.geometry?.type === 'Point').slice(0, 200), Dd = dl.geojson.features.filter((f) => f.geometry?.type === 'Point').slice(0, 500);
    const lab = (l, f) => { const nf = fieldsOf(l).find((x) => /name/i.test(x)); return nf ? String(f.properties[nf]) : `#${f.properties._fid}`; };
    setStatus('Snapping points to the network…');
    const M = withSnapped(G, [...O, ...Dd].map((f) => f.geometry.coordinates), (ids) => odMatrix(G, ids.slice(0, O.length), ids.slice(O.length), net.costMode), 0);
    const rows = [['origin \\ destination', ...Dd.map((f) => lab(dl, f))], ...M.map((r, i) => [lab(ol, O[i]), ...r.map((v) => (Number.isFinite(v) ? +fromCost(v).toFixed(3) : ''))])];
    O.forEach((f, i) => { let b = -1, bv = Infinity; M[i].forEach((v, j) => { if (v < bv && !(ol === dl && i === j)) { bv = v; b = j; } }); f.properties.od_nearest = b >= 0 ? lab(dl, Dd[b]) : null; f.properties.od_cost = Number.isFinite(bv) ? +fromCost(bv).toFixed(3) : null; });
    updateVector(ol);
    document.getElementById('net-results')?.prepend(h('div', { class: 'result' },
      h('h4', null, `OD matrix ${O.length} × ${Dd.length} (${costLabel()})`),
      h('div', { class: 'table-wrap tall' }, table(rows[0], rows.slice(1, 31).map((r) => r.slice(0, 9)))),
      row(btn('Download CSV', () => download('od_matrix.csv', toCSV(rows), 'text/csv'), 'btn small primary')),
      h('p', { class: 'hint' }, `Fields od_nearest and od_cost were added to “${ol.name}”.`)));
    pushResult({ kind: 'network', title: `OD matrix ${O.length}×${Dd.length} (${costLabel()})`, table: { headers: rows[0].slice(0, 9), rows: rows.slice(1, 61).map((r) => r.slice(0, 9)) } });
    addHistory('OD cost matrix', `${ol.name} → ${dl.name}`, { cost: net.costMode }, `${O.length}×${Dd.length}`, ol.id);
  });
}
