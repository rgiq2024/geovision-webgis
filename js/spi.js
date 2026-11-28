// Standardized Precipitation Index (McKee et al. 1993) — pure functions.
// Gamma distribution fitted per calendar month (Thom 1958 MLE approximation),
// mixed distribution for zero precipitation, equiprobability transform to N(0,1).

export function lnGamma(z) {
  const g = 7, c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lnGamma(1 - z);
  z -= 1;
  let x = c[0];
  for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}

/** Regularized lower incomplete gamma P(a, x). */
export function gammaP(a, x) {
  if (x <= 0) return 0;
  if (x < a + 1) {
    let sum = 1 / a, del = sum, ap = a;
    for (let n = 0; n < 500; n++) { ap++; del *= x / ap; sum += del; if (Math.abs(del) < Math.abs(sum) * 1e-14) break; }
    return sum * Math.exp(-x + a * Math.log(x) - lnGamma(a));
  }
  let b = x + 1 - a, c = 1 / 1e-300, d = 1 / b, hh = d;
  for (let i = 1; i < 500; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300;
    c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d;
    const del = d * c;
    hh *= del;
    if (Math.abs(del - 1) < 1e-14) break;
  }
  return 1 - Math.exp(-x + a * Math.log(x) - lnGamma(a)) * hh;
}

/** Inverse standard normal CDF (Acklam). */
export function normInv(p) {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  if (p < pl) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p > 1 - pl) { const q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  const q = p - 0.5, r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/** Fit gamma (shape α, scale β) to positive values with Thom's estimator. */
export function fitGamma(xs) {
  const pos = xs.filter((v) => v > 0);
  if (pos.length < 3) return null;
  const mean = pos.reduce((a, b) => a + b, 0) / pos.length;
  const A = Math.log(mean) - pos.reduce((a, b) => a + Math.log(b), 0) / pos.length;
  if (!(A > 0)) return null;
  const alpha = (1 + Math.sqrt(1 + (4 * A) / 3)) / (4 * A);
  return { alpha, beta: mean / alpha, q: (xs.length - pos.length) / xs.length };
}

/**
 * SPI for a monthly series.
 * @param {{date:string, value:number}[]} series sorted monthly precipitation
 * @param {number} scale accumulation period in months (1, 3, 6, 9, 12, …)
 * @returns {{date, accum, spi}[]}
 */
export function computeSPI(series, scale = 3, { perMonth = true } = {}) {
  const acc = series.map((s, i) => {
    if (i < scale - 1) return null;
    let sum = 0;
    for (let k = i - scale + 1; k <= i; k++) { const v = series[k].value; if (v == null || !Number.isFinite(v)) return null; sum += v; }
    return sum;
  });
  const month = series.map((s) => new Date(s.date).getUTCMonth());
  const fits = {};
  const groups = perMonth ? [...Array(12).keys()] : ['all'];
  for (const g of groups) {
    const xs = acc.filter((v, i) => v != null && (g === 'all' || month[i] === g));
    fits[g] = fitGamma(xs);
  }
  return series.map((s, i) => {
    const x = acc[i];
    const f = fits[perMonth ? month[i] : 'all'];
    if (x == null || !f) return { date: s.date, accum: x, spi: null };
    const H = f.q + (1 - f.q) * gammaP(f.alpha, x / f.beta);
    const spi = normInv(Math.min(1 - 1e-9, Math.max(1e-9, H)));
    return { date: s.date, accum: x, spi: Math.max(-3.5, Math.min(3.5, spi)) };
  });
}

export const SPI_CLASSES = [
  { min: 2, max: Infinity, label: 'Extreme wet', color: '#08306b' },
  { min: 1.5, max: 2, label: 'Very wet', color: '#2171b5' },
  { min: 1, max: 1.5, label: 'Moderate wet', color: '#6baed6' },
  { min: -1, max: 1, label: 'Near normal', color: '#d9d9d9' },
  { min: -1.5, max: -1, label: 'Moderate drought', color: '#fdae61' },
  { min: -2, max: -1.5, label: 'Severe drought', color: '#f46d43' },
  { min: -Infinity, max: -2, label: 'Extreme drought', color: '#a50026' },
];
export const classifySPI = (v, classes = SPI_CLASSES) => (v == null ? null : classes.find((c) => v >= c.min && v < c.max) || null);
