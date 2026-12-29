// Checks the computations of the analysis tools (assets/js/niche.js, tools.js, s2.js and places.js) against
// independent values: the bioclimatic variables of a test climate worked out by hand from the dismo::biovars
// formulas; eigenvalues of a known matrix; niche overlap of identical, similar and separated point clouds; the UTM and
// sinusoidal coordinates that PROJ 9 (pyproj) gives for the same points; the area of a cell between two parallels;
// the box of an ecoregion that crosses the antimeridian; the nearest town to Andong and to Nice in
// data/places/towns.json.gz; the Sentinel-2 reflectance parameters and the pixel under each grid cell; the GeoTIFF
// written for downloads, read back with geotiff.js; the names of two drawn areas in the niche comparison; and the
// reference keys that the code of the tools cites.
// Run from the repository root: node tests/test_tools.mjs
import fs from 'fs';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const realFetch = globalThis.fetch;
globalThis.fetch = async url => (String(url).startsWith('file:')
  ? new Response(fs.readFileSync(fileURLToPath(String(url).split('?')[0])))
  : realFetch(url));
const N = await import('../assets/js/niche.js');
const T = await import('../assets/js/tools.js');
const S = await import('../assets/js/s2.js');
const P = await import('../assets/js/places.js');

let failed = 0;
const near = (name, got, want, tol) => {
  const g = [].concat(got), w = [].concat(want), ok = g.length === w.length && g.every((v, i) => Math.abs(v - w[i]) <= tol);
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${JSON.stringify(g.map(v => +(+v).toFixed(6)))}${ok ? '' : ` (expected ${JSON.stringify(w)} within ${tol})`}`);
};
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${JSON.stringify(got)}${ok ? '' : ` (expected ${JSON.stringify(want)})`}`);
};

// ---- eigen decomposition and bioclimatic variables
const e = N.eigenSym([[2, 1], [1, 2]]);
near('eigenvalues of [[2,1],[1,2]]', e.values, [3, 1], 1e-9);
// Test climate: mean temperature rising by 2.5 °C a month from -2.5 °C, maximum = mean + 5, minimum = mean - 5,
// precipitation of 1 mm/day except 4 mm/day in July and August. Expected values follow the dismo::biovars formulas,
// worked out here month by month: quarters are three consecutive months (wrapping round the year); the wettest quarter
// is July-September (or June-August: both hold July and August; the first in calendar order of start month wins),
// the warmest is October-December, the coldest January-March.
const tmean = Array.from({ length: 12 }, (_, i) => -2.5 + 2.5 * i);
const prec = tmean.map((_, i) => (i === 6 || i === 7 ? 4 : 1));
const b = N.bioclim({ tmean, tmax: tmean.map(v => v + 5), tmin: tmean.map(v => v - 5), prec });
const days = [31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31], ptot = prec.map((v, i) => v * days[i]);
const sdt = Math.sqrt(tmean.reduce((s, v) => s + (v - 11.25) ** 2, 0) / 11);
const p1 = ptot.map(v => v + 1), m1 = p1.reduce((s, v) => s + v, 0) / 12, sd1 = Math.sqrt(p1.reduce((s, v) => s + (v - m1) ** 2, 0) / 11);
const q = i => ptot[i % 12] + ptot[(i + 1) % 12] + ptot[(i + 2) % 12], tq = i => (tmean[i % 12] + tmean[(i + 1) % 12] + tmean[(i + 2) % 12]) / 3;
// wettest quarter: June-August (start 5) = 30 + 124 + 124 = 278 and July-September (start 6) = 124 + 124 + 30 = 278; the
// first maximum (start 5, June-August) is taken, as which.max() in R; driest: the first quarter of three 1 mm/day
// months with the fewest days, February-April (start 1: 28.25 + 31 + 30)
near('bio1 to bio7', [b.bio1, b.bio2, b.bio3, b.bio4, b.bio5, b.bio6, b.bio7], [11.25, 10, (100 * 10) / 37.5, 100 * sdt, 30, -7.5, 37.5], 1e-9);
near('bio8 to bio11 (quarters)', [b.bio8, b.bio9, b.bio10, b.bio11], [tq(5), tq(1), tq(9), tq(0)], 1e-9);
near('bio12 to bio15', [b.bio12, b.bio13, b.bio14, b.bio15], [ptot.reduce((s, v) => s + v, 0), 124, 28.25, (100 * sd1) / m1], 1e-9);
near('bio16 to bio19 (quarters)', [b.bio16, b.bio17, b.bio18, b.bio19], [q(5), q(1), q(9), q(0)], 1e-9);

// ---- niche overlap
const rnd = N.rng(7), cloud = (n, dx) => Array.from({ length: n }, () => [rnd() + dx, rnd(), rnd() * 2, rnd() - dx, rnd()]);
const A = cloud(150, 0);
const same = N.compareNiches(A, A.map(r => r.slice()), { reps: 20 });
near('identical sets: D, I', [same.D, same.I], [1, 1], 1e-9);
const sim = N.compareNiches(A, cloud(150, 0), { reps: 50 });
check('similar sets: D above 0.7 and not lower than permuted (p > 0.05)', sim.D > 0.7 && sim.pLower > 0.05, true);
const far = N.compareNiches(A, cloud(150, 3), { reps: 50 });
check('separated sets: D below 0.05 and lower than permuted (p < 0.05)', far.D < 0.05 && far.pLower < 0.05, true);
const shifted = A.map(r => r.map(v => v + 0.01)), steps = [];
const asy = await N.compareNichesAsync(A, shifted, { reps: 50, chunk: 25, onProgress: k => steps.push(k) });
const syn = N.compareNiches(A, shifted, { reps: 50 });
check('the chunked test reports progress and gives the same result as the direct one', [steps, asy.D === syn.D, asy.pLower === syn.pLower], [[25, 50], true, true]);

// ---- UTM (PROJ 9.x through pyproj, EPSG:4326 to the zone)
const ref = { 32652: [[128.725, 36.566, 475393.192, 4046764.281], [126.0, 33.5, 221293.734, 3710748.658], [131.9, 40.1, 747199.823, 4442887.826]],
  32719: [[-70.65, -33.45, 346642.695, 6297606.832], [-72.9, -41.5, 174464.188, 5398388.376]], 32633: [[15.0, 0.001, 500000.0, 110.53], [12.1, 61.3, 344668.235, 6799652.619]] };
for (const [epsg, pts] of Object.entries(ref)) for (const [lon, lat, x, y] of pts) {
  const Z = S.utmZone(+epsg), u = S.toUtm(lon, lat, Z), back = S.fromUtm(x, y, Z);
  near(`UTM EPSG:${epsg} of ${lon}, ${lat} (m)`, u, [x, y], 0.05);
  near(`inverse UTM EPSG:${epsg} (degrees)`, back, [lon, lat], 1e-6);
}

// ---- pixel centres of an ORNL MODIS subset (sinusoidal, R = 6371007.181 m), against PROJ
const sub = { xllcorner: 11495909.355018785, yllcorner: 4065610.786040873, cellsize: 231.656358263889, nrows: 3, ncols: 3 };
const want = [[128.725878, 36.5680833], [128.728472, 36.5680833], [128.7310659, 36.5680833], [128.7224061, 36.566], [128.725, 36.566], [128.7275939, 36.566],
  [128.7189346, 36.5639167], [128.7215284, 36.5639167], [128.7241222, 36.5639167]];
near('MODIS pixel centres, rows from the north', T.pixelCentres(sub).flat(), want.flat(), 2e-6);

// ---- areas and point in polygon
const R = 6371, rad = Math.PI / 180;
near('area of the cell 0-1 E, 0-1 N (km2)', T.ringKm2([[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]), R * R * rad * Math.sin(rad), 1e-6);
near('area of the cell 10-12 E, 50-51 N (km2)', T.ringKm2([[10, 50], [12, 50], [12, 51], [10, 51], [10, 50]]), R * R * 2 * rad * (Math.sin(51 * rad) - Math.sin(50 * rad)), 1e-6);
check('point in polygon (inside, outside, concave notch)', [T.inRing(0.5, 0.5, [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]), T.inRing(1.5, 0.5, [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]),
  T.inRing(0.5, 0.8, [[0, 0], [1, 0], [1, 1], [0.5, 0.5], [0, 1], [0, 0]])], [true, false, false]);

// ---- ecoregion boxes on the 0.1-degree grid
const grid = new Uint16Array(1800 * 3600), put = (lon, lat, v) => { grid[Math.floor((90 - lat) * 10) * 3600 + Math.floor((lon + 180) * 10)] = v; };
put(10.05, 45.05, 1); put(12.95, 46.95, 1);                      // ecoregion index 0: 10-13 E, 45-47 N
for (const lon of [178.05, 179.95, -179.95, -178.05]) put(lon, -17.05, 2);   // index 1: across the antimeridian
near('ecoregion box, ordinary', P.ecoBox(grid, 0).slice(0, 4), [10, 45, 13, 47], 1e-9);
near('ecoregion box across the antimeridian (west > east)', P.ecoBox(grid, 1).slice(0, 4), [178, -17.1, -178, -17], 1e-9);
check('ecoAt reads the grid', [P.ecoAt(grid, 10.05, 45.05), P.ecoAt(grid, 0, 0)], [1, 0]);

// ---- nearest town
const t = await P.nearestTown(128.73, 36.57, 60);
check('nearest town to 36.57 N, 128.73 E', t && [t.name, t.country], ['Andong', 'South Korea']);
check('no town within 60 km in the middle of the Pacific', await P.nearestTown(-150, -30, 60), null);

const nice = await P.nearestTown(7.27, 43.7, 60);
check('a town whose name is an English word is flagged (Nice), Andong is not', nice && [nice.name, nice.country, nice.common, t.common], ['Nice', 'France', true, false]);

// ---- Sentinel-2: reflectance parameters and the pixel under each grid cell
const item = applied => ({ properties: { 's2:processing_baseline': '05.11', 'earthsearch:boa_offset_applied': applied }, assets: { red: { 'raster:bands': [{ scale: 0.0001, offset: -0.1 }] } } });
near('reflectance of files with the offset already removed (scale, offset)', S.reflParams(item(true), 'red'), [1e-4, 0], 0);
near('reflectance of files that keep the offset (scale, offset)', S.reflParams(item(false), 'red'), [1e-4, -0.1], 0);
// a 10 m grid whose west edge lies 5 m inside an image of 20 m pixels: cell centres at 10, 20, 30 and 40 m from the
// image edge fall in pixels 0, 1, 1 and 2; the same from the north edge, rows counted southwards
check('10 m cells on 20 m pixels, west to east', [0, 1, 2, 3].map(i => S.centreIndex(i, 500005, 10, 500000, 20)), [0, 1, 1, 2]);
check('10 m cells on 20 m pixels, north to south', [0, 1, 2, 3].map(j => S.centreIndex(j, 4099995, 10, 4100000, 20, -1)), [0, 1, 1, 2]);

// ---- the GeoTIFF of a download, read back with the vendored geotiff.js (the browser build needs a Worker class)
globalThis.Worker ??= class {};
const GT = createRequire(import.meta.url)('../assets/vendor/geotiff.js');
const vals = new Float32Array([0.1, 0.2, NaN, -0.5, 0.75, 1]);
const tif = await (await GT.fromArrayBuffer(S.float32GeoTiff(vals, 3, 2, { x0: 475390, y1: 4046770, res: 10, epsg: 32652, description: 'NDVI. Contains modified Copernicus Sentinel data 2026' }))).getImage();
const [band] = await tif.readRasters();
check('GeoTIFF: size, origin, pixel size, EPSG code, no-data value, float32',
  [tif.getWidth(), tif.getHeight(), tif.getOrigin().slice(0, 2), tif.getResolution().slice(0, 2), tif.getGeoKeys().ProjectedCSTypeGeoKey, String(tif.getGDALNoData()), tif.getSampleFormat(), tif.getBitsPerSample()],
  [3, 2, [475390, 4046770], [10, -10], 32652, 'NaN', 3, 32]);
check('GeoTIFF: values', Array.from(band, v => (Number.isNaN(v) ? 'NaN' : +v.toFixed(6))), [0.1, 0.2, 'NaN', -0.5, 0.75, 1]);
check('GeoTIFF: description tag (ASCII ends with NUL)', tif.fileDirectory.ImageDescription.replace(/\0$/, ''), 'NDVI. Contains modified Copernicus Sentinel data 2026');

// ---- two drawn areas in the niche comparison are told apart by their slot
const ring = [[0, 0], [1, 0], [1, 1], [0, 0]];
T.setNicheArea('A', T.polygonArea(ring, 'Drawn area')); T.setNicheArea('B', T.polygonArea(ring, 'Drawn area'));
check('names of two drawn areas', [T.nicheState.A.name, T.nicheState.B.name], ['Drawn area A', 'Drawn area B']);
T.setNicheArea('A', null); T.setNicheArea('B', null);

// ---- references cited by the tools: every key in a keys list or ref field of the code, and every index reference
const refs = JSON.parse(fs.readFileSync(new URL('../data/references.json', import.meta.url)));
const src = ['tools.js', 's2.js'].map(f => fs.readFileSync(new URL(`../assets/js/${f}`, import.meta.url), 'utf8')).join('\n');
const cited = new Set([...S.INDICES.map(x => x.refKey)]);
for (const m of src.matchAll(/keys: \[([^\]]*)\]/g)) for (const k of m[1].matchAll(/'([a-z0-9_]+)'/g)) cited.add(k[1]);
for (const m of src.matchAll(/\bref: '([a-z0-9_]+)'/g)) cited.add(m[1]);
check('the code cites at least 20 reference keys', cited.size >= 20, true);
check('every reference key used by the tools is in data/references.json with a DOI', [...cited].filter(k => !refs[k]?.apa?.includes('doi.org/')), []);

console.log(failed ? `${failed} check(s) failed` : 'All tool checks passed');
process.exit(failed ? 1 : 0);
