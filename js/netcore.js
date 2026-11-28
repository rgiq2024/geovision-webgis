// Network analysis core (pure, DOM-free, unit-testable): graph building from
// line features, Dijkstra with a binary heap, shortest paths, service areas,
// closest facility and OD cost matrix. Coordinates are WGS84 lon/lat; lengths
// are geodesic metres (haversine), times are seconds.

const R = 6371008.8;
const rad = Math.PI / 180;
export function haversine(a, b) {
  const dLat = (b[1] - a[1]) * rad, dLon = (b[0] - a[0]) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

// ------------------------------------------------------------------ min-heap
class Heap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(key, val) {
    const k = this.k, v = this.v;
    let i = k.length; k.push(key); v.push(val);
    while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= k[i]) break; [k[p], k[i]] = [k[i], k[p]]; [v[p], v[i]] = [v[i], v[p]]; i = p; }
  }
  pop() {
    const k = this.k, v = this.v;
    const topK = k[0], topV = v[0];
    const lk = k.pop(), lv = v.pop();
    if (k.length) {
      k[0] = lk; v[0] = lv;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < k.length && k[l] < k[m]) m = l;
        if (r < k.length && k[r] < k[m]) m = r;
        if (m === i) break;
        [k[m], k[i]] = [k[i], k[m]]; [v[m], v[i]] = [v[i], v[m]]; i = m;
      }
    }
    return [topK, topV];
  }
}

// ------------------------------------------------------------------ segment intersections (split at crossings)
function segIntersect(p1, p2, p3, p4) {
  const d = (p2[0] - p1[0]) * (p4[1] - p3[1]) - (p2[1] - p1[1]) * (p4[0] - p3[0]);
  if (Math.abs(d) < 1e-15) return null;
  const t = ((p3[0] - p1[0]) * (p4[1] - p3[1]) - (p3[1] - p1[1]) * (p4[0] - p3[0])) / d;
  const u = ((p3[0] - p1[0]) * (p2[1] - p1[1]) - (p3[1] - p1[1]) * (p2[0] - p1[0])) / d;
  const eps = 1e-9;
  if (t <= eps || t >= 1 - eps || u <= eps || u >= 1 - eps) return null; // endpoints already handled by snapping
  return { t, u, p: [p1[0] + t * (p2[0] - p1[0]), p1[1] + t * (p2[1] - p1[1])] };
}
function splitAtCrossings(lines) {
  const segs = [];
  lines.forEach((ln, li) => { for (let i = 0; i < ln.coords.length - 1; i++) segs.push({ li, i, a: ln.coords[i], b: ln.coords[i + 1], cuts: [] }); });
  if (segs.length < 2) return lines;
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  for (const s of segs) { minx = Math.min(minx, s.a[0], s.b[0]); maxx = Math.max(maxx, s.a[0], s.b[0]); miny = Math.min(miny, s.a[1], s.b[1]); maxy = Math.max(maxy, s.a[1], s.b[1]); }
  const n = Math.max(1, Math.round(Math.sqrt(segs.length)));
  const cw = (maxx - minx) / n || 1e-6, ch = (maxy - miny) / n || 1e-6;
  const cell = new Map();
  segs.forEach((s, idx) => {
    const x0 = Math.floor((Math.min(s.a[0], s.b[0]) - minx) / cw), x1 = Math.floor((Math.max(s.a[0], s.b[0]) - minx) / cw);
    const y0 = Math.floor((Math.min(s.a[1], s.b[1]) - miny) / ch), y1 = Math.floor((Math.max(s.a[1], s.b[1]) - miny) / ch);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) { const k = x * 100003 + y; if (!cell.has(k)) cell.set(k, []); cell.get(k).push(idx); }
  });
  const seen = new Set();
  for (const list of cell.values()) {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const A = segs[list[i]], B = segs[list[j]];
      if (A.li === B.li && Math.abs(A.i - B.i) <= 1) continue;
      const key = list[i] < list[j] ? `${list[i]}_${list[j]}` : `${list[j]}_${list[i]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const r = segIntersect(A.a, A.b, B.a, B.b);
      if (r) { A.cuts.push([r.t, r.p]); B.cuts.push([r.u, r.p]); }
    }
  }
  const byLine = lines.map((ln) => ({ ...ln, coords: [] }));
  for (const s of segs) {
    const out = byLine[s.li].coords;
    if (s.i === 0) out.push(s.a);
    s.cuts.sort((x, y) => x[0] - y[0]).forEach(([, p]) => out.push(p));
    out.push(s.b);
  }
  return byLine;
}

// ------------------------------------------------------------------ graph
const ONEWAY_FWD = new Set(['yes', 'true', '1', 'ft', 'forward']);
const ONEWAY_REV = new Set(['-1', 'tf', 'reverse', 'backward']);

/**
 * Build a routable graph.
 * @param {object[]} features GeoJSON LineString / MultiLineString features
 * @param {object} o {tolerance (m), split (bool), onewayField, speedField, defaultSpeed (km/h), speedByClass:{field, map}}
 */
export function buildGraph(features, o = {}) {
  const tol = o.tolerance ?? 1;
  let lines = [];
  features.forEach((f, fi) => {
    const g = f.geometry;
    if (!g) return;
    const parts = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
    for (const p of parts) if (p.length >= 2) lines.push({ coords: p.map((c) => [c[0], c[1]]), props: f.properties || {}, fi });
  });
  if (!lines.length) throw new Error('The layer has no line geometries to build a network from.');
  if (o.split !== false) lines = splitAtCrossings(lines);

  const lat0 = lines[0].coords[0][1];
  const degY = tol / 111320, degX = tol / (111320 * Math.max(0.1, Math.cos(lat0 * rad)));
  const nodes = [], cells = new Map();
  const nodeFor = (c) => {
    const cx = Math.floor(c[0] / degX), cy = Math.floor(c[1] / degY);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const list = cells.get(`${cx + dx}_${cy + dy}`);
      if (list) for (const id of list) if (haversine(nodes[id], c) <= tol) return id;
    }
    const id = nodes.length;
    nodes.push(c);
    const k = `${cx}_${cy}`;
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(id);
    return id;
  };
  const edges = [], adj = [];
  const link = (from, to, e) => { (adj[from] ??= []).push({ to, e }); };
  for (const ln of lines) {
    const p = ln.props;
    const ow = String(p[o.onewayField] ?? '').toLowerCase();
    const fwdOnly = o.onewayField && ONEWAY_FWD.has(ow), revOnly = o.onewayField && ONEWAY_REV.has(ow);
    let speed = +p[o.speedField];
    if (!(speed > 0) && o.speedByClass) speed = o.speedByClass.map[String(p[o.speedByClass.field])] || 0;
    if (!(speed > 0)) speed = o.defaultSpeed || 40;
    const mps = (speed * 1000) / 3600;
    for (let i = 0; i < ln.coords.length - 1; i++) {
      const a = nodeFor(ln.coords[i]), b = nodeFor(ln.coords[i + 1]);
      if (a === b) continue;
      const len = haversine(nodes[a], nodes[b]);
      const e = edges.length;
      edges.push({ a, b, len, time: len / mps, fi: ln.fi, props: p, speed });
      if (!revOnly) link(a, b, e);
      if (!fwdOnly) link(b, a, e);
    }
  }
  for (let i = 0; i < nodes.length; i++) adj[i] ??= [];
  return { nodes, edges, adj, options: o };
}

export function graphStats(G) {
  const n = G.nodes.length;
  const comp = new Int32Array(n).fill(-1);
  const sizes = [];
  // components on the undirected view
  const und = Array.from({ length: n }, () => []);
  for (const e of G.edges) { und[e.a].push(e.b); und[e.b].push(e.a); }
  for (let s = 0; s < n; s++) {
    if (comp[s] >= 0) continue;
    const id = sizes.length; let cnt = 0;
    const st = [s]; comp[s] = id;
    while (st.length) { const u = st.pop(); cnt++; for (const v of und[u]) if (comp[v] < 0) { comp[v] = id; st.push(v); } }
    sizes.push(cnt);
  }
  const degree = und.map((l) => l.length);
  const dangles = degree.reduce((c, d) => c + (d === 1 ? 1 : 0), 0);
  const length = G.edges.reduce((s, e) => s + e.len, 0);
  return { nodes: n, edges: G.edges.length, lengthKm: length / 1000, components: sizes.length, largest: Math.max(...sizes), largestPct: (100 * Math.max(...sizes)) / n, dangles, comp, degree };
}

export function nearestNode(G, pt, comp = null, preferComp = -1) {
  let best = -1, bd = Infinity;
  for (let i = 0; i < G.nodes.length; i++) {
    if (comp && preferComp >= 0 && comp[i] !== preferComp) continue;
    const d = haversine(G.nodes[i], pt);
    if (d < bd) { bd = d; best = i; }
  }
  return { id: best, dist: bd };
}

/** Nearest location on any edge: {edge, t (0..1 along a→b), dist (m), point}. */
export function nearestOnEdge(G, pt) {
  const kx = 111320 * Math.cos(pt[1] * rad), ky = 110540;
  let best = null;
  G.edges.forEach((e, i) => {
    const A = G.nodes[e.a], B = G.nodes[e.b];
    const ax = (A[0] - pt[0]) * kx, ay = (A[1] - pt[1]) * ky, bx = (B[0] - pt[0]) * kx, by = (B[1] - pt[1]) * ky;
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    const t = L2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0;
    const d = Math.hypot(ax + t * dx, ay + t * dy);
    if (!best || d < best.dist) best = { edge: i, t, dist: d, point: [A[0] + t * (B[0] - A[0]), A[1] + t * (B[1] - A[1])] };
  });
  return best;
}
/**
 * Insert a temporary node on the nearest edge (keeps one-way rules) so that
 * points between intersections route correctly. Returns {id, dist, cleanup}.
 * Always call cleanup() (in reverse order of insertion) when done.
 */
export function addVirtualNode(G, pt) {
  const s = nearestOnEdge(G, pt);
  if (!s) throw new Error('The network is empty.');
  const e = G.edges[s.edge];
  if (s.t < 1e-6) return { id: e.a, dist: s.dist, cleanup() {} };
  if (s.t > 1 - 1e-6) return { id: e.b, dist: s.dist, cleanup() {} };
  const n = G.nodes.length;
  G.nodes.push(s.point);
  G.adj[n] = [];
  const e1 = G.edges.length, e2 = e1 + 1;
  G.edges.push({ ...e, a: e.a, b: n, len: e.len * s.t, time: e.time * s.t, virtual: true }, { ...e, a: n, b: e.b, len: e.len * (1 - s.t), time: e.time * (1 - s.t), virtual: true });
  const fwd = G.adj[e.a].some((x) => x.e === s.edge && x.to === e.b), rev = G.adj[e.b].some((x) => x.e === s.edge && x.to === e.a);
  const added = [];
  const link = (from, to, id) => { G.adj[from].push({ to, e: id }); added.push(from); };
  if (fwd) { link(e.a, n, e1); link(n, e.b, e2); }
  if (rev) { link(e.b, n, e2); link(n, e.a, e1); }
  return {
    id: n, dist: s.dist,
    cleanup() {
      for (const from of added) G.adj[from] = G.adj[from].filter((x) => x.e !== e1 && x.e !== e2);
      G.edges.length = e1; G.nodes.length = n; G.adj.length = n;
    },
  };
}

/** Dijkstra from one or more sources. cost: 'len' | 'time'. */
export function dijkstra(G, sources, { cost = 'len', maxCost = Infinity, targets = null } = {}) {
  const n = G.nodes.length;
  const dist = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1), prevEdge = new Int32Array(n).fill(-1);
  const heap = new Heap();
  for (const s of [].concat(sources)) { dist[s] = 0; heap.push(0, s); }
  let remaining = targets ? new Set(targets) : null;
  while (heap.size) {
    const [d, u] = heap.pop();
    if (d > dist[u]) continue;
    if (d > maxCost) break;
    if (remaining) { remaining.delete(u); if (!remaining.size) break; }
    for (const { to, e } of G.adj[u]) {
      const nd = d + G.edges[e][cost];
      if (nd < dist[to]) { dist[to] = nd; prev[to] = u; prevEdge[to] = e; heap.push(nd, to); }
    }
  }
  return { dist, prev, prevEdge };
}

/** Node path + coordinates + totals from a Dijkstra tree to target. */
export function tracePath(G, tree, target) {
  if (!Number.isFinite(tree.dist[target])) return null;
  const nodes = [], edges = [];
  for (let v = target; v !== -1; v = tree.prev[v]) { nodes.push(v); if (tree.prevEdge[v] >= 0) edges.push(tree.prevEdge[v]); }
  nodes.reverse(); edges.reverse();
  let len = 0, time = 0;
  for (const e of edges) { len += G.edges[e].len; time += G.edges[e].time; }
  return { nodes, edges, coords: nodes.map((i) => G.nodes[i]), len, time };
}

/** Multi-stop route (stops visited in the given order). */
export function route(G, stopNodes, cost = 'len') {
  const legs = [];
  for (let i = 0; i < stopNodes.length - 1; i++) {
    const tree = dijkstra(G, stopNodes[i], { cost, targets: [stopNodes[i + 1]] });
    const p = tracePath(G, tree, stopNodes[i + 1]);
    if (!p) throw new Error(`No path between stop ${i + 1} and stop ${i + 2}. The network may be disconnected there (check components / snapping tolerance).`);
    legs.push(p);
  }
  return legs;
}

/** Group consecutive edges with the same name into turn-by-turn steps. */
export function directions(G, edgeIds, nameField) {
  const steps = [];
  for (const e of edgeIds) {
    const ed = G.edges[e];
    const name = (nameField && ed.props[nameField]) || '(unnamed road)';
    const last = steps[steps.length - 1];
    if (last && last.name === name) { last.len += ed.len; last.time += ed.time; } else steps.push({ name, len: ed.len, time: ed.time });
  }
  return steps;
}

/** Service area: reachable (partial) edges for each break (same units as cost). */
export function serviceArea(G, sources, breaks, cost = 'len') {
  const maxB = Math.max(...breaks);
  const tree = dijkstra(G, sources, { cost, maxCost: maxB });
  const sorted = breaks.slice().sort((a, b) => a - b);
  const out = sorted.map((b) => ({ break: b, lines: [], points: [] }));
  G.edges.forEach((ed) => {
    for (const [u, v] of [[ed.a, ed.b], [ed.b, ed.a]]) {
      const du = tree.dist[u];
      if (!Number.isFinite(du)) continue;
      if (!G.adj[u].some((x) => x.to === v && G.edges[x.e] === ed)) continue; // respect one-way
      const c = ed[cost];
      for (const o of out) {
        if (du >= o.break) continue;
        const f = Math.min(1, (o.break - du) / c);
        const a = G.nodes[u], b = G.nodes[v];
        const end = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
        o.lines.push([a, end]);
        o.points.push(a, end);
      }
    }
  });
  return { tree, areas: out };
}

/** Network cost from each origin node to every destination node. */
export function odMatrix(G, originNodes, destNodes, cost = 'len') {
  return originNodes.map((o) => {
    const tree = dijkstra(G, o, { cost, targets: destNodes });
    return destNodes.map((d) => tree.dist[d]);
  });
}
