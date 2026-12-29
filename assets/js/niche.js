// Climate niche of two areas: bioclimatic variables from monthly climate, a principal component analysis of the pooled
// cells, densities of each area on a 100 x 100 grid of the first two components, Schoener's D and Hellinger's I
// (Warren et al. 2008) and an equivalency test by permutation of the area labels (Broennimann et al. 2011).
// No browser APIs: also used by the tests in Node.

export const BIO_VARS = [
  ['bio1', 'Annual mean temperature', '°C'],
  ['bio2', 'Mean diurnal range (mean of monthly maximum − minimum)', '°C'],
  ['bio3', 'Isothermality (bio2 / bio7 × 100)', '%'],
  ['bio4', 'Temperature seasonality (standard deviation × 100)', '°C × 100'],
  ['bio5', 'Maximum temperature of the warmest month', '°C'],
  ['bio6', 'Minimum temperature of the coldest month', '°C'],
  ['bio7', 'Temperature annual range (bio5 − bio6)', '°C'],
  ['bio8', 'Mean temperature of the wettest quarter', '°C'],
  ['bio9', 'Mean temperature of the driest quarter', '°C'],
  ['bio10', 'Mean temperature of the warmest quarter', '°C'],
  ['bio11', 'Mean temperature of the coldest quarter', '°C'],
  ['bio12', 'Annual precipitation', 'mm'],
  ['bio13', 'Precipitation of the wettest month', 'mm'],
  ['bio14', 'Precipitation of the driest month', 'mm'],
  ['bio15', 'Precipitation seasonality (coefficient of variation)', '%'],
  ['bio16', 'Precipitation of the wettest quarter', 'mm'],
  ['bio17', 'Precipitation of the driest quarter', 'mm'],
  ['bio18', 'Precipitation of the warmest quarter', 'mm'],
  ['bio19', 'Precipitation of the coldest quarter', 'mm'],
];
const DAYS = [31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
// sample standard deviation (n − 1), as R's sd()
const sd = a => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
// sums of three consecutive months, starting at each month and wrapping round the year (dismo's window())
const quarters = a => a.map((_, i) => a[i] + a[(i + 1) % 12] + a[(i + 2) % 12]);
const argmax = a => a.indexOf(Math.max(...a)), argmin = a => a.indexOf(Math.min(...a));

// Monthly climatology (12 values each: mean temperature, mean daily maximum and mean daily minimum in °C, precipitation
// in mm per day) to the 19 variables of BIO_VARS, with the formulas of R's dismo::biovars. dismo takes the mean
// temperature as (maximum + minimum) / 2; here the mean of the source (NASA POWER T2M) is used. bio15 is the
// coefficient of variation of the monthly totals plus one, as in dismo.
export function bioclim({ tmean, tmax, tmin, prec }) {
  const p = prec.map((v, i) => v * DAYS[i]), p1 = p.map(v => v + 1);
  const bio5 = Math.max(...tmax), bio6 = Math.min(...tmin), bio2 = mean(tmax.map((v, i) => v - tmin[i]));
  const pq = quarters(p), tq = quarters(tmean).map(v => v / 3);
  return { bio1: mean(tmean), bio2, bio3: (100 * bio2) / (bio5 - bio6), bio4: 100 * sd(tmean), bio5, bio6, bio7: bio5 - bio6,
    bio8: tq[argmax(pq)], bio9: tq[argmin(pq)], bio10: Math.max(...tq), bio11: Math.min(...tq),
    bio12: p.reduce((s, v) => s + v, 0), bio13: Math.max(...p), bio14: Math.min(...p), bio15: (100 * sd(p1)) / mean(p1),
    bio16: Math.max(...pq), bio17: Math.min(...pq), bio18: pq[argmax(tq)], bio19: pq[argmin(tq)] };
}

// Eigen decomposition of a symmetric matrix by the cyclic Jacobi method: { values, vectors (columns) }, largest first.
export function eigenSym(A) {
  const n = A.length, a = A.map(r => r.slice()), v = A.map((_, i) => A.map((__, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += a[i][j] ** 2;
    if (off < 1e-22) break;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      if (Math.abs(a[p][q]) < 1e-300) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < n; k++) { const akp = a[k][p], akq = a[k][q]; a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq; }
      for (let k = 0; k < n; k++) { const apk = a[p][k], aqk = a[q][k]; a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk; }
      for (let k = 0; k < n; k++) { const vkp = v[k][p], vkq = v[k][q]; v[k][p] = c * vkp - s * vkq; v[k][q] = s * vkp + c * vkq; }
    }
  }
  const order = a.map((r, i) => i).sort((i, j) => a[j][j] - a[i][i]);
  return { values: order.map(i => a[i][i]), vectors: v.map(r => order.map(i => r[i])) };
}

// PCA of rows (arrays of equal length) on the correlation matrix: standardized by the pooled mean and standard
// deviation. Variables without variation are left out. Returns { scores, values, explained, loadings, keep }.
// Each component's sign is fixed so that its largest loading is positive.
export function pca(rows) {
  const m = rows[0].length, cols = [...Array(m).keys()];
  const mu = cols.map(j => mean(rows.map(r => r[j]))), sg = cols.map(j => sd(rows.map(r => r[j])));
  const keep = cols.filter(j => sg[j] > 1e-12);
  const Z = rows.map(r => keep.map(j => (r[j] - mu[j]) / sg[j])), k = keep.length, n = Z.length;
  const C = keep.map((_, a) => keep.map((__, b) => Z.reduce((s, z) => s + z[a] * z[b], 0) / (n - 1)));
  const { values, vectors } = eigenSym(C);
  for (let c = 0; c < k; c++) {
    let big = 0;
    for (let r = 0; r < k; r++) if (Math.abs(vectors[r][c]) > Math.abs(vectors[big][c])) big = r;
    if (vectors[big][c] < 0) for (let r = 0; r < k; r++) vectors[r][c] = -vectors[r][c];
  }
  const total = values.reduce((s, x) => s + Math.max(0, x), 0);
  const scores = Z.map(z => [0, 1].map(c => z.reduce((s, x, r) => s + x * vectors[r][c], 0)));
  // loadings as correlations of each variable with the component
  const loadings = keep.map((j, r) => [0, 1].map(c => vectors[r][c] * Math.sqrt(Math.max(0, values[c]))));
  return { scores, values, explained: values.map(x => Math.max(0, x) / total), loadings, keep };
}

// Gaussian kernel density of points on an R x R grid over [x0, x1] x [y0, y1]: points are binned, then smoothed by two
// one-dimensional convolutions; bandwidths follow Scott's rule for two dimensions (standard deviation × n^(−1/6)).
// The density sums to 1 over the grid.
export function density(points, ext, R = 100, bw = null) {
  const [x0, x1, y0, y1] = ext, dx = (x1 - x0) / R, dy = (y1 - y0) / R, n = points.length;
  const g = new Float64Array(R * R);
  for (const [x, y] of points) {
    const i = Math.min(R - 1, Math.max(0, Math.floor((x - x0) / dx))), j = Math.min(R - 1, Math.max(0, Math.floor((y - y0) / dy)));
    g[j * R + i] += 1;
  }
  const h = bw || [0, 1].map(c => {
    const s = sd(points.map(p => p[c]));
    return Math.max(s > 0 ? s : (c ? y1 - y0 : x1 - x0) / 20, 1e-9) * n ** (-1 / 6);
  });
  const kern = (hh, step) => {
    const w = Math.max(1, Math.ceil((4 * hh) / step)), k = [];
    for (let t = -w; t <= w; t++) k.push(Math.exp(-0.5 * ((t * step) / hh) ** 2));
    return k;
  };
  const kx = kern(h[0], dx), ky = kern(h[1], dy), wx = (kx.length - 1) / 2, wy = (ky.length - 1) / 2;
  const tmp = new Float64Array(R * R), out = new Float64Array(R * R);
  for (let j = 0; j < R; j++) for (let i = 0; i < R; i++) {
    let s = 0;
    for (let t = -wx; t <= wx; t++) { const ii = i + t; if (ii >= 0 && ii < R) s += g[j * R + ii] * kx[t + wx]; }
    tmp[j * R + i] = s;
  }
  let total = 0;
  for (let j = 0; j < R; j++) for (let i = 0; i < R; i++) {
    let s = 0;
    for (let t = -wy; t <= wy; t++) { const jj = j + t; if (jj >= 0 && jj < R) s += tmp[jj * R + i] * ky[t + wy]; }
    out[j * R + i] = s; total += s;
  }
  if (total > 0) for (let q = 0; q < out.length; q++) out[q] /= total;
  return { z: out, R, ext, h };
}

// Schoener's D and Hellinger's I of two densities on the same grid (Warren et al. 2008).
export function overlap(z1, z2) {
  let d = 0, h = 0;
  for (let q = 0; q < z1.length; q++) { d += Math.abs(z1[q] - z2[q]); h += (Math.sqrt(z1[q]) - Math.sqrt(z2[q])) ** 2; }
  return { D: 1 - d / 2, I: 1 - h / 2 };
}

// Small seeded random number generator (mulberry32), so that a permutation test gives the same result each time.
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// The whole comparison. a, b: arrays of variable rows (one row per climate cell of each area, in BIO_VARS order).
// Returns the PCA, the grid extent, both densities, D, I, the equivalency test and the centroids in PCA space.
// The comparison as a generator: it yields after every `chunk` permutations (with the number done), so that a caller
// can update the page between chunks; compareNiches() runs it to the end at once, compareNichesAsync() yields to
// the browser.
function* nicheSteps(a, b, { R = 100, reps = 100, seed = 20261229, chunk = 25 } = {}) {
  const all = [...a, ...b], P = pca(all), sA = P.scores.slice(0, a.length), sB = P.scores.slice(a.length);
  const xs = P.scores.map(s => s[0]), ys = P.scores.map(s => s[1]);
  const padx = (Math.max(...xs) - Math.min(...xs)) * 0.05 || 1, pady = (Math.max(...ys) - Math.min(...ys)) * 0.05 || 1;
  const ext = [Math.min(...xs) - padx, Math.max(...xs) + padx, Math.min(...ys) - pady, Math.max(...ys) + pady];
  const dA = density(sA, ext, R), dB = density(sB, ext, R), obs = overlap(dA.z, dB.z);
  // equivalency test: the pooled cells are shared out at random between the two areas, with their sizes kept
  const rand = rng(seed), idx = P.scores.map((_, i) => i), perm = [];
  for (let r = 0; r < reps; r++) {
    for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
    const pa = idx.slice(0, a.length).map(i => P.scores[i]), pb = idx.slice(a.length).map(i => P.scores[i]);
    perm.push(overlap(density(pa, ext, R).z, density(pb, ext, R).z).D);
    if ((r + 1) % chunk === 0) yield r + 1;
  }
  const lower = (perm.filter(d => d <= obs.D).length + 1) / (reps + 1);
  const centroid = s => [mean(s.map(p => p[0])), mean(s.map(p => p[1]))];
  return { pca: P, ext, R, dA, dB, D: obs.D, I: obs.I, perm, pLower: lower, centroids: [centroid(sA), centroid(sB)], n: [a.length, b.length] };
}
export function compareNiches(a, b, opts) {
  const it = nicheSteps(a, b, opts);
  for (;;) { const s = it.next(); if (s.done) return s.value; }
}
// onProgress(done) after each chunk; signal (AbortSignal) stops the test between chunks.
export async function compareNichesAsync(a, b, { onProgress = () => {}, signal, ...opts } = {}) {
  const it = nicheSteps(a, b, opts);
  for (;;) {
    const s = it.next();
    if (s.done) return s.value;
    onProgress(s.value);
    await new Promise(r => setTimeout(r, 0));
    if (signal?.aborted) throw new DOMException('stopped', 'AbortError');
  }
}
