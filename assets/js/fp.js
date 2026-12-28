// Footprints of the entries (bounding boxes and points: the boxes of the geospatial entries and the points and boxes
// of the DataCite records of biodiversity entries) in a spatial index, the square grid that the map counts them in,
// and the pairs of entries listed in both catalogues. Files: data/map/fp.bin.gz, twins.bin.gz and fp_meta.json,
// written by scripts/build_footprints.py. An entry can have several footprints (consecutive rows).
import { getGz, getJSON } from './core.js?v=c99f260c44';

export const GEO_N = 300000;          // geospatial entries have indices below this; biodiversity entries start here

// Square size in degrees for each zoom level of the map (EPSG:4326, 256-pixel tiles): squares of about 6 to 19 pixels.
const BINS = [5, 2.5, 2, 1, 0.5, 0.25, 0.1, 0.05, 0.025, 0.01, 0.005, 0.0025, 0.0025, 0.001, 0.0005, 0.00025, 0.0001, 0.0001];
export const binSize = z => BINS[Math.max(0, Math.min(BINS.length - 1, z))];
// Squares count the footprints that are at most 16 squares and at most 10 degrees wide and tall (unless the reader
// asks for all), so that continent-wide boxes do not fill every square; larger footprints are listed in the panel.
export const capSide = z => Math.min(10, 16 * binSize(z));
// From zoom 6, the footprints counted in the squares are also drawn one by one.
export const FP_ZOOM = 6;
export const drawSide = capSide;
// Pixels per degree at a zoom level (Leaflet's EPSG:4326: 256 pixels span 180 degrees at zoom 0).
export const pxPerDeg = z => (256 * 2 ** z) / 180;

let loading = null;

export function loadFootprints() {
  if (!loading) loading = (async () => {
    const [buf, tw, meta] = await Promise.all([getGz('data/map/fp.bin.gz'), getGz('data/map/twins.bin.gz'), getJSON('data/map/fp_meta.json')]);
    const n = buf.byteLength / 20, dv = new DataView(buf);
    let parts = n, maxId = GEO_N;
    for (let k = 0; k < n; k++) {
      if (dv.getInt32(20 * k, true) > dv.getInt32(20 * k + 8, true)) parts++;
      maxId = Math.max(maxId, dv.getUint32(20 * k + 16, true));
    }
    // Coordinates in units of 1e-5 degree (as stored) for exact square tests, and in degrees for drawing.
    const X0 = new Int32Array(parts), Y0 = new Int32Array(parts), X1 = new Int32Array(parts), Y1 = new Int32Array(parts);
    const x0 = new Float64Array(parts), y0 = new Float64Array(parts), x1 = new Float64Array(parts), y1 = new Float64Array(parts);
    const ent = new Uint32Array(parts), side = new Float64Array(parts), area = new Float64Array(parts), cont = new Uint8Array(parts);
    const N0 = maxId + 1, first = new Int32Array(N0).fill(-1), multi = new Uint8Array(N0);
    const index = new globalThis.Flatbush(parts);
    let p = 0, prevId = -1;
    for (let k = 0; k < n; k++) {
      const o = 20 * k, W = dv.getInt32(o, true), S = dv.getInt32(o + 4, true), E = dv.getInt32(o + 8, true), N = dv.getInt32(o + 12, true);
      const id = dv.getUint32(o + 16, true), width = (W > E ? E + 36e6 - W : E - W) / 1e5, height = (N - S) / 1e5;
      const sd = Math.max(width, height), ar = width * height;
      if (first[id] < 0) first[id] = p;
      if (id === prevId) multi[id] = 1;
      prevId = id;
      // A box that crosses the antimeridian becomes two parts, one on each side; cont marks the second.
      for (const [h, [a, b]] of (W > E ? [[W, 18e6], [-18e6, E]] : [[W, E]]).entries()) {
        X0[p] = a; Y0[p] = S; X1[p] = b; Y1[p] = N; cont[p] = h;
        x0[p] = a / 1e5; y0[p] = S / 1e5; x1[p] = b / 1e5; y1[p] = N / 1e5;
        ent[p] = id; side[p] = sd; area[p] = ar;
        index.add(x0[p], y0[p], x1[p], y1[p]);
        p++;
      }
    }
    index.finish();
    const t = new Uint32Array(tw), bio2geo = new Map(), geo2bio = new Map();
    const push = (m, k, v) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };
    for (let k = 0; k < t.length; k += 2) { push(bio2geo, t[k], t[k + 1]); push(geo2bio, t[k + 1], t[k]); }
    return { n, N: N0, parts, X0, Y0, X1, Y1, x0, y0, x1, y1, ent, side, area, cont, first, multi, index, bio2geo, geo2bio, meta };
  })();
  return loading;
}

// Longitude range [w, e] as one or two ranges inside -180..180 (a view can extend past the antimeridian).
export function lonRanges(w, e) {
  if (e - w >= 360) return [[-180, 180]];
  const a = ((((w + 180) % 360) + 360) % 360) - 180, b = a + (e - w);
  return b <= 180 ? [[a, b]] : [[a, 180], [-180, b - 360]];
}

// Whether footprint part p overlaps the box W, S, E, N (units of 1e-5 degree). A box overlaps when the overlap has a
// positive length both ways; a point or line counts when it lies inside, with west and north edges included and,
// at the edge of the map, longitude 180 and latitude -90 as well. The squares of the map follow the same rule.
function overlaps(fp, p, W, S, E, N) {
  const a = fp.X0[p], b = fp.X1[p], c = fp.Y0[p], d = fp.Y1[p];
  const hx = b > a ? a < E && b > W : a >= W && (a < E || (E === 18e6 && a === E));
  const hy = d > c ? c < N && d > S : (c > S || (S === -9e6 && c === S)) && c <= N;
  return hx && hy;
}

// Entries whose footprint overlaps a box (degrees), as a Set of entry indices. mask (Uint8Array over geospatial
// entries) keeps only the entries of a search; minSide and maxSide select footprints by their largest side in degrees.
export function entriesIn(fp, w, s, e, n, { mask = null, minSide = -1, maxSide = Infinity } = {}) {
  const out = new Set(), S = Math.round(Math.max(-90, s) * 1e5), N = Math.round(Math.min(90, n) * 1e5);
  for (const [a, b] of lonRanges(w, e)) {
    const W = Math.round(a * 1e5), E = Math.round(b * 1e5);
    for (const p of fp.index.search(a - 1e-5, S / 1e5 - 1e-5, b + 1e-5, N / 1e5 + 1e-5)) {
      const id = fp.ent[p], sd = fp.side[p];
      if ((mask && !mask[id]) || sd > maxSide || sd <= minSide || !overlaps(fp, p, W, S, E, N)) continue;
      out.add(id);
    }
  }
  return out;
}

// Smallest footprints first: points, then boxes by area, then by entry index.
export function bySize(fp, ids) {
  return [...ids].sort((a, b) => (fp.area[fp.first[a]] - fp.area[fp.first[b]]) || (fp.side[fp.first[a]] - fp.side[fp.first[b]]) || a - b);
}

// All footprints of an entry as [west, south, east, north] (the two parts of a box across the antimeridian joined).
export function partsOf(fp, id) {
  const out = [];
  if (id < 0 || id >= fp.N || fp.first[id] < 0) return out;
  for (let p = fp.first[id]; p < fp.parts && fp.ent[p] === id; p++) {
    if (p + 1 < fp.parts && fp.cont[p + 1]) {
      out.push([fp.x0[p], fp.y0[p], fp.x1[p + 1], fp.y1[p]]); p++;
    } else out.push([fp.x0[p], fp.y0[p], fp.x1[p], fp.y1[p]]);
  }
  return out;
}

// Whether an entry is on the map: it has a footprint, or a geospatial entry with the same DOI has one.
export const onMap = (fp, id) => (id < fp.N && fp.first[id] >= 0) || (fp.bio2geo.get(id) || []).some(g => fp.first[g] >= 0);

// The first footprint of an entry as [west, south, east, north]; west > east when it crosses the antimeridian.
export function footprint(fp, id) {
  return id >= 0 && id < fp.N && fp.first[id] >= 0 ? partsOf(fp, id)[0] : null;
}

// Entries drawn for a search result: its entries, and for biodiversity entries without footprints of their own the
// geospatial entries with the same DOI.
export function geoMask(fp, ids) {
  const m = new Uint8Array(fp.N);
  for (const i of ids) {
    if (i < fp.N && fp.first[i] >= 0) m[i] = 1;
    else for (const g of fp.bio2geo.get(i) || []) m[g] = 1;
  }
  return m;
}

// Square (i, j) of size b: column i from -180 eastwards, row j from 90 southwards.
const units = b => Math.round(b * 1e5);
export const binAt = (lon, lat, b) => {
  const B = units(b), x = Math.round(lon * 1e5), y = Math.round(lat * 1e5);
  return { i: Math.max(0, Math.min(Math.round(36e6 / B) - 1, Math.floor((x + 18e6) / B))), j: Math.max(0, Math.min(Math.round(18e6 / B) - 1, Math.floor((9e6 - y) / B))) };
};
export const binBox = (i, j, b) => { const B = units(b); return [(-18e6 + i * B) / 1e5, (9e6 - (j + 1) * B) / 1e5, (-18e6 + (i + 1) * B) / 1e5, (9e6 - j * B) / 1e5]; };

// Counts per square for columns i0-i1 and rows j0-j1 of size b: each entry adds one to every square that one of its
// footprints overlaps. Single footprints go through a two-dimensional difference array, so the cost grows with the
// number of footprints, not with their size; entries with several footprints are counted once per square.
// Columns and rows are found in whole units of 1e-5 degree, so edges on square boundaries are placed exactly.
export function countBins(fp, i0, i1, j0, j1, b, mask, maxSide) {
  const ni = i1 - i0 + 1, nj = j1 - j0 + 1, W = ni + 1, D = new Int32Array(W * (nj + 1)), several = new Map();
  const B = units(b), ncol = Math.round(36e6 / B), nrow = Math.round(18e6 / B);
  const clampC = v => Math.max(0, Math.min(ncol - 1, v)), clampR = v => Math.max(0, Math.min(nrow - 1, v));
  for (const p of fp.index.search((-18e6 + i0 * B) / 1e5 - 1e-5, (9e6 - (j1 + 1) * B) / 1e5 - 1e-5, (-18e6 + (i1 + 1) * B) / 1e5 + 1e-5, (9e6 - j0 * B) / 1e5 + 1e-5)) {
    if ((mask && !mask[fp.ent[p]]) || fp.side[p] > maxSide) continue;
    const X0 = fp.X0[p], X1 = fp.X1[p], Y0 = fp.Y0[p], Y1 = fp.Y1[p];
    const a0 = clampC(Math.floor((X0 + 18e6) / B)), a1 = X1 > X0 ? clampC(Math.floor((X1 + 18e6 - 1) / B)) : a0;
    const r0 = clampR(Math.floor((9e6 - Y1) / B)), r1 = Y1 > Y0 ? clampR(Math.floor((9e6 - Y0 - 1) / B)) : r0;
    const A = Math.max(a0, i0) - i0, C = Math.min(a1, i1) - i0 + 1, R0 = Math.max(r0, j0) - j0, R1 = Math.min(r1, j1) - j0 + 1;
    if (A >= C || R0 >= R1) continue;
    const id = fp.ent[p];
    if (fp.multi[id]) {
      let set = several.get(id);
      if (!set) several.set(id, set = new Set());
      for (let r = R0; r < R1; r++) for (let c = A; c < C; c++) set.add(r * ni + c);
      continue;
    }
    D[R0 * W + A]++; D[R0 * W + C]--; D[R1 * W + A]--; D[R1 * W + C]++;
  }
  const out = new Int32Array(ni * nj);
  for (let r = 0; r < nj; r++) {
    let run = 0;
    for (let c = 0; c < ni; c++) {
      run += D[r * W + c];
      out[r * ni + c] = run + (r ? out[(r - 1) * ni + c] : 0);
    }
  }
  for (const set of several.values()) for (const cell of set) out[cell]++;
  return out;
}

// A live DataCite point or box as [w, s, e, n], read by the rules of datacite_parts in scripts/build_footprints.py,
// with the values of scripts/config.py that fp_meta.json carries (key screen); null if the build would not use it.
export function dcUsable(x, scr) {
  if (!scr) return null;
  let [w, s, e, n] = x.map(v => Math.round(v * 1e5) / 1e5);
  const ph = scr.placeholder_values;
  if (w === e && s === n) {
    if (w > 180 && w <= 360) w = e = Math.round((w - 360) * 1e5) / 1e5;
    if (Math.abs(s) > 90 || Math.abs(w) > 180 || (Math.abs(w) === 180 && Math.abs(s) === 90)) return null;
    return ph.includes(w) && ph.includes(s) ? null : [w, s, e, n];
  }
  if (Math.abs(e - w) >= 360 || (w <= -scr.full_width_lon && e >= scr.full_width_lon)) {
    if (Math.min(s, n) <= -scr.global_box_lat && Math.max(s, n) >= scr.global_box_lat) return null;
    w = -180; e = 180;
  }
  if (w > 180) w = Math.round((w - 360) * 1e5) / 1e5;
  if (e > 180) e = Math.round((e - 360) * 1e5) / 1e5;
  [s, n] = [Math.min(s, n), Math.max(s, n)];
  if ([s, n].some(v => Math.abs(v) > 90) || [w, e].some(v => Math.abs(v) > 180) || (w === e && Math.abs(w) === 180 && n > s)) return null;
  if ([w, s, e, n].every(v => ph.includes(v))) return null;
  if (w > e && e + 360 - w >= scr.wide_crossing) return null;
  if (w <= e && e - w >= scr.near_full_width && w <= -scr.antimeridian_edge && e >= scr.antimeridian_edge && 360 - (e - w) >= scr.antimeridian_gap) return null;
  return [w, s, e, n];
}
