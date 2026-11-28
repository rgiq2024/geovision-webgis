// Pure (DOM-free, testable) machine-learning helpers for image classification.
// Feature matrices are flat Float32Arrays: X[i * nf + f].

/** Deterministic PRNG so classifications are reproducible. */
export function rng(seed = 42) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(arr, rand) {
  for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
  return arr;
}

/** Per-feature mean / std for standardisation. */
export function featureScale(X, nf) {
  const n = X.length / nf, mean = new Float64Array(nf), sd = new Float64Array(nf);
  for (let i = 0; i < n; i++) for (let f = 0; f < nf; f++) mean[f] += X[i * nf + f];
  for (let f = 0; f < nf; f++) mean[f] /= n || 1;
  for (let i = 0; i < n; i++) for (let f = 0; f < nf; f++) sd[f] += (X[i * nf + f] - mean[f]) ** 2;
  for (let f = 0; f < nf; f++) sd[f] = Math.sqrt(sd[f] / (n || 1)) || 1;
  return { mean, sd };
}

// ------------------------------------------------------------------ k-means
/** k-means++ with standardised features. Returns centroids in standardised space + scale. */
export function kmeans(X, nf, k, { iterations = 20, seed = 42 } = {}) {
  const n = X.length / nf;
  if (n < k) throw new Error(`Not enough valid pixels (${n}) for ${k} clusters.`);
  const rand = rng(seed);
  const sc = featureScale(X, nf);
  const Z = new Float32Array(X.length);
  for (let i = 0; i < n; i++) for (let f = 0; f < nf; f++) Z[i * nf + f] = (X[i * nf + f] - sc.mean[f]) / sc.sd[f];
  const C = new Float64Array(k * nf);
  const d2 = new Float64Array(n).fill(Infinity);
  let first = Math.floor(rand() * n);
  for (let f = 0; f < nf; f++) C[f] = Z[first * nf + f];
  for (let c = 1; c < k; c++) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      let d = 0;
      for (let f = 0; f < nf; f++) d += (Z[i * nf + f] - C[(c - 1) * nf + f]) ** 2;
      if (d < d2[i]) d2[i] = d;
      sum += d2[i];
    }
    let r = rand() * sum, pick = n - 1;
    for (let i = 0; i < n; i++) { r -= d2[i]; if (r <= 0) { pick = i; break; } }
    for (let f = 0; f < nf; f++) C[c * nf + f] = Z[pick * nf + f];
  }
  const lab = new Int32Array(n);
  let it = 0, changed = true;
  for (; it < iterations && changed; it++) {
    changed = false;
    for (let i = 0; i < n; i++) {
      const b = nearest(Z, i, nf, C, k);
      if (b !== lab[i] || it === 0) { if (b !== lab[i]) changed = true; lab[i] = b; }
    }
    const S = new Float64Array(k * nf), cnt = new Float64Array(k);
    for (let i = 0; i < n; i++) { cnt[lab[i]]++; for (let f = 0; f < nf; f++) S[lab[i] * nf + f] += Z[i * nf + f]; }
    for (let c = 0; c < k; c++) if (cnt[c]) for (let f = 0; f < nf; f++) C[c * nf + f] = S[c * nf + f] / cnt[c];
  }
  return { centroids: C, scale: sc, k, nf, iterations: it };
}
function nearest(Z, i, nf, C, k) {
  let best = 0, bd = Infinity;
  for (let c = 0; c < k; c++) {
    let d = 0;
    for (let f = 0; f < nf; f++) d += (Z[i * nf + f] - C[c * nf + f]) ** 2;
    if (d < bd) { bd = d; best = c; }
  }
  return best;
}
/** Classify a raw feature vector (array of nf values) with a k-means / min-distance model. */
export function predictCentroid(model, v) {
  const { centroids: C, scale: sc, k, nf } = model;
  let best = 0, bd = Infinity;
  for (let c = 0; c < k; c++) {
    let d = 0;
    for (let f = 0; f < nf; f++) d += ((v[f] - sc.mean[f]) / sc.sd[f] - C[c * nf + f]) ** 2;
    if (d < bd) { bd = d; best = c; }
  }
  return best;
}

// ------------------------------------------------------------------ minimum distance
export function trainMinDistance(X, y, nf, nClass) {
  const sc = featureScale(X, nf);
  const C = new Float64Array(nClass * nf), cnt = new Float64Array(nClass);
  for (let i = 0; i < y.length; i++) { cnt[y[i]]++; for (let f = 0; f < nf; f++) C[y[i] * nf + f] += (X[i * nf + f] - sc.mean[f]) / sc.sd[f]; }
  for (let c = 0; c < nClass; c++) for (let f = 0; f < nf; f++) C[c * nf + f] /= cnt[c] || 1;
  return { type: 'mindist', centroids: C, scale: sc, k: nClass, nf };
}

// ------------------------------------------------------------------ random forest (CART, Gini)
export function trainRandomForest(X, y, nf, nClass, { trees = 25, maxDepth = 12, minLeaf = 2, seed = 7, candidates = 16 } = {}) {
  const rand = rng(seed);
  const n = y.length;
  const mtry = Math.max(1, Math.round(Math.sqrt(nf)));
  const forest = [];
  for (let t = 0; t < trees; t++) {
    const idx = new Int32Array(n);
    for (let i = 0; i < n; i++) idx[i] = Math.floor(rand() * n); // bootstrap
    forest.push(grow(X, y, nf, nClass, idx, 0, { maxDepth, minLeaf, mtry, rand, candidates }));
  }
  return { type: 'rf', forest, nf, k: nClass };
}
function grow(X, y, nf, nClass, idx, depth, o) {
  const counts = new Float64Array(nClass);
  for (let j = 0; j < idx.length; j++) counts[y[idx[j]]]++;
  let major = 0;
  for (let c = 1; c < nClass; c++) if (counts[c] > counts[major]) major = c;
  if (depth >= o.maxDepth || idx.length <= o.minLeaf * 2 || counts[major] === idx.length) return { leaf: major };
  const feats = shuffle([...Array(nf).keys()], o.rand).slice(0, o.mtry);
  let best = null;
  const giniOf = (cnt, tot) => { if (!tot) return 0; let s = 1; for (let c = 0; c < nClass; c++) s -= (cnt[c] / tot) ** 2; return s; };
  for (const f of feats) {
    const vals = Array.from(idx, (i) => X[i * nf + f]).sort((a, b) => a - b);
    const cands = new Set();
    for (let q = 1; q < o.candidates; q++) cands.add(vals[Math.floor((q / o.candidates) * (vals.length - 1))]);
    for (const t of cands) {
      const L = new Float64Array(nClass), R = new Float64Array(nClass);
      let nl = 0;
      for (let j = 0; j < idx.length; j++) { const i = idx[j]; if (X[i * nf + f] <= t) { L[y[i]]++; nl++; } else R[y[i]]++; }
      const nr = idx.length - nl;
      if (nl < o.minLeaf || nr < o.minLeaf) continue;
      const g = (nl * giniOf(L, nl) + nr * giniOf(R, nr)) / idx.length;
      if (!best || g < best.g) best = { g, f, t };
    }
  }
  if (!best) return { leaf: major };
  const li = [], ri = [];
  for (let j = 0; j < idx.length; j++) { const i = idx[j]; (X[i * nf + best.f] <= best.t ? li : ri).push(i); }
  return { f: best.f, t: best.t, l: grow(X, y, nf, nClass, Int32Array.from(li), depth + 1, o), r: grow(X, y, nf, nClass, Int32Array.from(ri), depth + 1, o) };
}
const votes = new Float64Array(64);
export function predict(model, v) {
  if (model.type !== 'rf') return predictCentroid(model, v);
  votes.fill(0, 0, model.k);
  for (const t of model.forest) {
    let node = t;
    while (node.leaf === undefined) node = v[node.f] <= node.t ? node.l : node.r;
    votes[node.leaf]++;
  }
  let best = 0;
  for (let c = 1; c < model.k; c++) if (votes[c] > votes[best]) best = c;
  return best;
}

// ------------------------------------------------------------------ accuracy assessment
/** Confusion matrix (rows = reference, cols = predicted) with OA, kappa, PA, UA. */
export function accuracy(ref, pred, nClass) {
  const M = Array.from({ length: nClass }, () => new Array(nClass).fill(0));
  for (let i = 0; i < ref.length; i++) M[ref[i]][pred[i]]++;
  const n = ref.length;
  let diag = 0, pe = 0;
  const rowS = M.map((r) => r.reduce((a, b) => a + b, 0));
  const colS = M[0].map((_, j) => M.reduce((a, r) => a + r[j], 0));
  for (let c = 0; c < nClass; c++) { diag += M[c][c]; pe += rowS[c] * colS[c]; }
  const oa = n ? diag / n : NaN;
  pe = n ? pe / (n * n) : NaN;
  return {
    matrix: M, n, oa, kappa: pe < 1 ? (oa - pe) / (1 - pe) : NaN,
    producers: M.map((r, c) => (rowS[c] ? r[c] / rowS[c] : NaN)),
    users: M.map((r, c) => (colS[c] ? M[c][c] / colS[c] : NaN)),
  };
}
