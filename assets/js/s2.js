// Spectral indices of an area from one Sentinel-2 Level-2A scene, computed in the browser. Scenes are listed with the
// STAC API of Earth Search (Element 84); their bands are cloud-optimised GeoTIFFs on Amazon Web Services, of which
// geotiff.js reads only the parts that cover the area. Pixels flagged by the scene classification (SCL) as no data,
// saturated, cloud shadow, cloud or cirrus are left out.
import { fmt, esc, VERSION } from './core.js?v=ba8c7c8315';
import { downloadBox } from './export.js?v=ba8c7c8315';
import { histChart } from './chart.js?v=ba8c7c8315';
import { inRing, ringKm2 } from './tools.js?v=ba8c7c8315';
import { loadGeoTIFF } from './gtiff.js?v=ba8c7c8315';

const ES = 'https://earth-search.aws.element84.com/v1';
const MAX_PX = 1000;           // longest side of the output grid, in pixels
const MASK = new Set([0, 1, 3, 8, 9, 10]);
const SCL_NAMES = ['no data', 'saturated or defective', 'dark area', 'cloud shadow', 'vegetation', 'not vegetated', 'water', 'unclassified',
  'cloud, medium probability', 'cloud, high probability', 'thin cirrus', 'snow or ice'];

// Indices: bands are Earth Search asset keys; f takes surface reflectances.
export const INDICES = [
  { key: 'ndvi', label: 'NDVI, normalised difference vegetation index', bands: ['red', 'nir'], f: (r, n) => (n - r) / (n + r), expr: '(nir - red) / (nir + red)', refKey: 'tucker1979', cite: 'Tucker, 1979', formula: '(B08 − B04) / (B08 + B04)' },
  { key: 'evi', label: 'EVI, enhanced vegetation index', bands: ['blue', 'red', 'nir'], f: (b, r, n) => (2.5 * (n - r)) / (n + 6 * r - 7.5 * b + 1), expr: '2.5 * (nir - red) / (nir + 6 * red - 7.5 * blue + 1)', refKey: 'huete2002', cite: 'Huete et al., 2002', formula: '2.5 (B08 − B04) / (B08 + 6 B04 − 7.5 B02 + 1)' },
  { key: 'savi', label: 'SAVI, soil-adjusted vegetation index (L = 0.5)', bands: ['red', 'nir'], f: (r, n) => (1.5 * (n - r)) / (n + r + 0.5), expr: '1.5 * (nir - red) / (nir + red + 0.5)', refKey: 'huete1988', cite: 'Huete, 1988', formula: '1.5 (B08 − B04) / (B08 + B04 + 0.5)' },
  { key: 'ndre', label: 'NDRE, red-edge normalised difference index (705 and 740 nm)', bands: ['rededge1', 'rededge2'], f: (e1, e2) => (e2 - e1) / (e2 + e1), expr: '(rededge2 - rededge1) / (rededge2 + rededge1)', refKey: 'gitelson1994', cite: 'Gitelson & Merzlyak, 1994', formula: '(B06 − B05) / (B06 + B05)' },
  { key: 'ndwi', label: 'NDWI, normalised difference water index', bands: ['green', 'nir'], f: (g, n) => (g - n) / (g + n), expr: '(green - nir) / (green + nir)', refKey: 'mcfeeters1996', cite: 'McFeeters, 1996', formula: '(B03 − B08) / (B03 + B08)' },
  { key: 'ndmi', label: 'NDMI, normalised difference moisture index', bands: ['nir', 'swir16'], f: (n, s) => (n - s) / (n + s), expr: '(nir - swir16) / (nir + swir16)', refKey: 'wilson2002', cite: 'Wilson & Sader, 2002', formula: '(B08 − B11) / (B08 + B11)' },
  { key: 'nbr', label: 'NBR, normalised burn ratio', bands: ['nir', 'swir22'], f: (n, s) => (n - s) / (n + s), expr: '(nir - swir22) / (nir + swir22)', refKey: 'garcia1991', cite: 'García & Caselles, 1991', formula: '(B08 − B12) / (B08 + B12)' },
  { key: 'ndbi', label: 'NDBI, normalised difference built-up index', bands: ['nir', 'swir16'], f: (n, s) => (s - n) / (s + n), expr: '(swir16 - nir) / (swir16 + nir)', refKey: 'zha2003', cite: 'Zha et al., 2003', formula: '(B11 − B08) / (B11 + B08)' },
];
const BAND_NAME = { blue: 'B02', green: 'B03', red: 'B04', rededge1: 'B05', rededge2: 'B06', nir: 'B08', nir08: 'B8A', swir16: 'B11', swir22: 'B12' };

// ---------------------------------------------------------------- UTM on WGS 84 (Snyder 1987, Map projections: a
// working manual, USGS Professional Paper 1395, pp. 61-64), accurate to well under a metre within a zone.
const A = 6378137, F = 1 / 298.257223563, E2 = F * (2 - F), EP2 = E2 / (1 - E2), K0 = 0.9996, D2R = Math.PI / 180;
const M1 = 1 - E2 / 4 - (3 * E2 ** 2) / 64 - (5 * E2 ** 3) / 256, M2 = (3 * E2) / 8 + (3 * E2 ** 2) / 32 + (45 * E2 ** 3) / 1024,
  M3 = (15 * E2 ** 2) / 256 + (45 * E2 ** 3) / 1024, M4 = (35 * E2 ** 3) / 3072;
export const utmZone = epsg => ({ zone: epsg % 100, south: Math.floor(epsg / 100) === 327 });
export function toUtm(lon, lat, { zone, south }) {
  const p = lat * D2R, l0 = ((zone - 1) * 6 - 180 + 3) * D2R, sp = Math.sin(p), cp = Math.cos(p), tp = Math.tan(p);
  const N = A / Math.sqrt(1 - E2 * sp * sp), T = tp * tp, C = EP2 * cp * cp, Aa = (lon * D2R - l0) * cp;
  const M = A * (M1 * p - M2 * Math.sin(2 * p) + M3 * Math.sin(4 * p) - M4 * Math.sin(6 * p));
  const x = K0 * N * (Aa + ((1 - T + C) * Aa ** 3) / 6 + ((5 - 18 * T + T * T + 72 * C - 58 * EP2) * Aa ** 5) / 120) + 500000;
  let y = K0 * (M + N * tp * (Aa * Aa / 2 + ((5 - T + 9 * C + 4 * C * C) * Aa ** 4) / 24 + ((61 - 58 * T + T * T + 600 * C - 330 * EP2) * Aa ** 6) / 720));
  if (south) y += 10000000;
  return [x, y];
}
export function fromUtm(x, y, { zone, south }) {
  const e1 = (1 - Math.sqrt(1 - E2)) / (1 + Math.sqrt(1 - E2)), M = (south ? y - 10000000 : y) / K0, mu = M / (A * M1);
  const p1 = mu + ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu) + ((21 * e1 ** 2) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu)
    + ((151 * e1 ** 3) / 96) * Math.sin(6 * mu) + ((1097 * e1 ** 4) / 512) * Math.sin(8 * mu);
  const s1 = Math.sin(p1), c1 = Math.cos(p1), t1 = Math.tan(p1), C1 = EP2 * c1 * c1, T1 = t1 * t1;
  const N1 = A / Math.sqrt(1 - E2 * s1 * s1), R1 = (A * (1 - E2)) / (1 - E2 * s1 * s1) ** 1.5, D = (x - 500000) / (N1 * K0);
  const lat = p1 - ((N1 * t1) / R1) * (D * D / 2 - ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * EP2) * D ** 4) / 24 + ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * EP2 - 3 * C1 * C1) * D ** 6) / 720);
  const lon = ((zone - 1) * 6 - 180 + 3) * D2R + (D - ((1 + 2 * T1 + C1) * D ** 3) / 6 + ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * EP2 + 24 * T1 * T1) * D ** 5) / 120) / c1;
  return [lon / D2R, lat / D2R];
}

// Surface reflectance = DN x scale + offset. Since processing baseline 04.00 (January 2022) ESA adds 1000 to the
// digital numbers (BOA_ADD_OFFSET); Earth Search removes it from its cloud-optimised GeoTIFFs and then sets
// earthsearch:boa_offset_applied, while the raster:bands metadata still give the offset of -0.1. The digital numbers of
// those files over water are below 1000 (a few tens), so the offset is not applied again when the flag is set.
export function reflParams(item, band) {
  const rb = (item.assets[band]['raster:bands'] || [{}])[0], pr = item.properties || {};
  const scale = rb.scale ?? 1e-4, baseline = parseFloat(pr['s2:processing_baseline'] || '0');
  const offset = pr['earthsearch:boa_offset_applied'] === true ? 0 : (rb.offset ?? (baseline >= 4 ? -0.1 : 0));
  return [scale, offset];
}

// ---------------------------------------------------------------- helpers
const r5 = v => +(+v).toFixed(5);
const isoDay = d => d.toISOString().slice(0, 10);
// Points of a ring inside a polygon or multipolygon geometry (GeoJSON, lon/lat).
function covers(geom, ring) {
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];
  return ring.every(([x, y]) => polys.some(p => inRing(x, y, p[0]) && !p.slice(1).some(h => inRing(x, y, h))));
}
// Sequential green ramp, light to dark, stretched between the 2nd and 98th percentiles of the area's values.
const RAMP = ['#f7fcf5', '#e5f5e0', '#c7e9c0', '#a1d99b', '#74c476', '#41ab5d', '#238b45', '#006d2c', '#00441b'].map(h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)));
function colourOf(v, lo, hi) {
  if (!Number.isFinite(v)) return null;
  const t = Math.max(0, Math.min(1, (v - lo) / (hi - lo || 1))) * (RAMP.length - 1), i = Math.min(RAMP.length - 2, Math.floor(t)), f = t - i;
  return RAMP[i].map((c, k) => Math.round(c + (RAMP[i + 1][k] - c) * f));
}
const quant = (s, q) => { if (!s.length) return NaN; const i = (s.length - 1) * q, a = Math.floor(i), b = Math.ceil(i); return s[a] + (s[b] - s[a]) * (i - a); };

// Index of the source pixel under the centre of output cell i (cells of res metres from edge e0, source pixels of
// rk metres from origin o; sign -1 for rows, which count down from the top).
export const centreIndex = (i, e0, res, o, rk, sign = 1) => Math.floor((sign * (e0 + sign * (i + 0.5) * res - o)) / rk);

// One band on the output grid { bx0, by1, res, W, H }: read from the image of the file whose pixels are the coarsest
// that are not coarser than the grid (the full image, or an overview; finest: always the full image), and each output
// cell takes the pixel under its centre. Returns { data, res: the pixel size read }.
async function readGrid(GT, href, g, { finest = false, signal } = {}) {
  const t = await GT.fromUrl(href), first = await t.getImage(0), n = await t.getImageCount();
  const [ox, oy] = first.getOrigin(), r0 = Math.abs(first.getResolution()[0]);
  let img = first, rk = r0;
  if (!finest) for (let k = 1; k < n; k++) {
    const im = await t.getImage(k), rr = Math.abs(im.getResolution(first)[0]);
    if (rr <= g.res + 0.5 && rr > rk) { img = im; rk = rr; }
  }
  const by0 = g.by1 - g.H * g.res, bx1 = g.bx0 + g.W * g.res;
  const c0 = Math.max(0, Math.floor((g.bx0 - ox) / rk + 1e-6)), c1 = Math.min(img.getWidth(), Math.ceil((bx1 - ox) / rk - 1e-6));
  const q0 = Math.max(0, Math.floor((oy - g.by1) / rk + 1e-6)), q1 = Math.min(img.getHeight(), Math.ceil((oy - by0) / rk - 1e-6));
  if (c1 <= c0 || q1 <= q0) return { data: new Uint16Array(g.W * g.H), res: rk };
  const [band] = await img.readRasters({ window: [c0, q0, c1, q1], signal });
  const wd = c1 - c0, ht = q1 - q0, out = new band.constructor(g.W * g.H);
  const cols = Array.from({ length: g.W }, (_, i) => centreIndex(i, g.bx0, g.res, ox, rk) - c0);
  for (let j = 0; j < g.H; j++) {
    const row = centreIndex(j, g.by1, g.res, oy, rk, -1) - q0;
    if (row < 0 || row >= ht) continue;
    for (let i = 0; i < g.W; i++) { const col = cols[i]; if (col >= 0 && col < wd) out[j * g.W + i] = band[row * wd + col]; }
  }
  return { data: out, res: rk };
}

// A single-band Float32 GeoTIFF (little-endian, one uncompressed strip) on a projected grid: upper-left corner (x0, y1),
// square pixels of res metres, EPSG code epsg; NaN marks no data (GDAL_NODATA "nan"); description (ASCII) goes into
// the ImageDescription tag.
export function float32GeoTiff(values, W, H, { x0, y1, res, epsg, description = '' }) {
  const geoKeys = [1, 1, 0, 4, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, epsg, 3076, 0, 1, 9001];
  const nodata = 'nan\0', desc = description.replace(/[^\x20-\x7e]/g, '?');
  // tag, type (3 SHORT, 4 LONG, 2 ASCII, 12 DOUBLE), values; tags in ascending order
  const tags = [[256, 4, [W]], [257, 4, [H]], [258, 3, [32]], [259, 3, [1]], [262, 3, [1]], ...(desc ? [[270, 2, `${desc}\0`]] : []), [273, 4, [0]], [277, 3, [1]], [278, 4, [H]],
    [279, 4, [W * H * 4]], [284, 3, [1]], [339, 3, [3]], [33550, 12, [res, res, 0]], [33922, 12, [0, 0, 0, x0, y1, 0]], [34735, 3, geoKeys], [42113, 2, nodata]];
  const size = (type, v) => (type === 2 ? v.length : v.length * { 3: 2, 4: 4, 12: 8 }[type]);
  const ifdBytes = 2 + tags.length * 12 + 4;
  let extra = 8 + ifdBytes;
  const placed = tags.map(([tag, type, v]) => { const n = size(type, v), off = n > 4 ? extra : null; if (n > 4) extra += n + (n % 2); return { tag, type, v, n, off }; });
  const dataOff = extra + (extra % 4 ? 4 - (extra % 4) : 0), buf = new ArrayBuffer(dataOff + W * H * 4), dv = new DataView(buf);
  placed.find(t => t.tag === 273).v = [dataOff];
  dv.setUint16(0, 0x4949, true); dv.setUint16(2, 42, true); dv.setUint32(4, 8, true); dv.setUint16(8, tags.length, true);
  const put = (pos, type, v) => {
    if (type === 2) { for (let k = 0; k < v.length; k++) dv.setUint8(pos + k, v.charCodeAt(k)); return; }
    v.forEach((x, k) => { if (type === 3) dv.setUint16(pos + 2 * k, x, true); else if (type === 4) dv.setUint32(pos + 4 * k, x, true); else dv.setFloat64(pos + 8 * k, x, true); });
  };
  placed.forEach((t, k) => {
    const e = 10 + 12 * k;
    dv.setUint16(e, t.tag, true); dv.setUint16(e + 2, t.type, true); dv.setUint32(e + 4, t.type === 2 ? t.n : t.v.length, true);
    if (t.off === null) put(e + 8, t.type, t.v); else { dv.setUint32(e + 8, t.off, true); put(t.off, t.type, t.v); }
  });
  dv.setUint32(10 + 12 * tags.length, 0, true);
  for (let k = 0; k < W * H; k++) dv.setFloat32(dataOff + 4 * k, values[k], true);
  return buf;
}

// ---------------------------------------------------------------- the tool
// area: a polygon area of tools.js ({ kind: 'polygon', ring }) or a point (a square of 1 km around it).
// onImage(url, [[s, w], [n, e]]) shows an image on the map; onImage(null) removes it.
export function sentinelTool(body, area, { onImage = () => {} } = {}) {
  let ring = area.ring;
  if (area.kind === 'point') {
    const dy = 0.5 / 111.32, dx = dy / Math.cos(area.lat * D2R);
    ring = [[area.lon - dx, area.lat - dy], [area.lon + dx, area.lat - dy], [area.lon + dx, area.lat + dy], [area.lon - dx, area.lat + dy], [area.lon - dx, area.lat - dy]];
  }
  const km2 = ringKm2(ring), now = new Date(), from = new Date(now.getTime() - 120 * 864e5);
  body.innerHTML = `<p class="small muted">Spectral indices of ${area.kind === 'point' ? 'a square of 1 km² around the point' : `the drawn area (${fmt(Math.round(km2 * 10) / 10)} km²)`} from one Sentinel-2 Level-2A scene, computed in your browser from the scene's files on Amazon Web Services: on a grid of 10 m for areas up to 10 km across, and of 20 m or more (from the overviews of the files) for larger ones. Clouds and shadows flagged by the scene are left out.</p>
    ${km2 > 2500 ? '<p class="issue">The area is larger than 2,500 km²: draw a smaller area for this tool.</p>' : ''}
    <form class="tform"><label>Index <select name="ix">${INDICES.map(x => `<option value="${x.key}">${esc(x.label)}</option>`).join('')}</select></label>
    <label>From <input type="date" name="from" value="${isoDay(from)}"></label><label>To <input type="date" name="to" value="${isoDay(now)}"></label>
    <label>Cloud cover of the scene at most <select name="cloud"><option value="10">10%</option><option value="20" selected>20%</option><option value="50">50%</option><option value="100">any</option></select></label>
    <button class="btn sm" type="submit">Find scenes</button></form><div class="tscenes"></div><div class="tout"></div>`;
  if (km2 > 2500) return;
  const form = body.querySelector('form'), list = body.querySelector('.tscenes'), out = body.querySelector('.tout');
  let ctl = null;
  form.addEventListener('submit', e => { e.preventDefault(); search(); });
  const search = async () => {
    ctl?.abort(); ctl = new AbortController();
    list.innerHTML = '<p class="small muted">Asking Earth Search…</p>'; out.innerHTML = '';
    const p = new URLSearchParams({ collections: 'sentinel-2-l2a', datetime: `${form.from.value}T00:00:00Z/${form.to.value}T23:59:59Z`, limit: '60', sortby: '-properties.datetime',
      intersects: JSON.stringify({ type: 'Polygon', coordinates: [ring.map(([x, y]) => [r5(x), r5(y)])] }) });
    if (+form.cloud.value < 100) p.set('query', JSON.stringify({ 'eo:cloud_cover': { lte: +form.cloud.value } }));
    try {
      const r = await fetch(`${ES}/search?${p}`, { signal: ctl.signal }), j = await r.json();
      if (!r.ok) throw new Error(j.description || r.statusText);
      const items = (j.features || []).map(f => ({ f, full: covers(f.geometry, ring) }));
      if (!items.length) { list.innerHTML = '<p class="issue">No scene in this period and cloud limit; widen the dates or the cloud limit.</p>'; return; }
      list.innerHTML = `<p class="small">${fmt(j.numberMatched ?? items.length)} scenes; the latest ${items.length} are listed. Choose one (scenes that cover the whole area are marked ●).</p>
        <div class="tscroll short"><table class="ttab sm"><thead><tr><th></th><th>Date (UTC)</th><th>Cloud</th><th>Tile</th><th>Satellite</th><th></th></tr></thead><tbody>
        ${items.map(({ f, full }, i) => `<tr><td>${full ? '●' : '○'}</td><td>${esc(f.properties.datetime.slice(0, 16).replace('T', ' '))}</td><td class="num">${(+f.properties['eo:cloud_cover']).toFixed(0)}%</td><td>${esc(f.properties['grid:code'] || '')}</td><td>${esc(f.properties.platform || '')}</td>
          <td><button type="button" class="pill" data-i="${i}">Compute</button>${f.assets.thumbnail?.href?.startsWith('https://') ? ` <a href="${esc(f.assets.thumbnail.href)}" target="_blank" rel="noopener">preview</a>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
      list.querySelectorAll('button[data-i]').forEach(b => b.addEventListener('click', () => compute(items[+b.dataset.i].f, INDICES.find(x => x.key === form.ix.value))));
      const first = items.find(x => x.full);
      if (first) compute(first.f, INDICES.find(x => x.key === form.ix.value));
    } catch (err) { if (err.name !== 'AbortError') list.innerHTML = `<p class="issue">Earth Search did not answer (${esc(err.message)}).</p>`; }
  };
  form.ix.addEventListener('change', () => { if (last) compute(last, INDICES.find(x => x.key === form.ix.value)); });
  let last = null;

  setTimeout(search, 0);
  const compute = async (item, ix) => {
    last = item;
    out.innerHTML = `<p class="small muted">Reading ${ix.bands.map(b => BAND_NAME[b]).join(', ')} and the scene classification of ${esc(item.id)}…</p>`;
    try {
      const GT = await loadGeoTIFF(), epsg = item.properties['proj:epsg'] || +String(item.properties['proj:code'] || '').split(':')[1], Z = utmZone(epsg);
      const U = ring.map(([x, y]) => toUtm(x, y, Z));
      const xs = U.map(q => q[0]), ys = U.map(q => q[1]), span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
      // the output grid: 10 m, or a multiple of 20 m for larger areas, with edges on multiples of 20 m from the scene's
      // origin, so that pixels of the 10 and 20 m bands fall on whole cells
      const res = span / MAX_PX <= 10 ? 10 : Math.ceil(span / MAX_PX / 20) * 20, st = res === 10 ? 20 : res;
      const tr = item.assets.red['proj:transform'] || item.assets.scl['proj:transform'], x0 = +tr[2], y0 = +tr[5];
      const bx0 = x0 + Math.floor((Math.min(...xs) - x0) / st) * st, bx1 = x0 + Math.ceil((Math.max(...xs) - x0) / st) * st;
      const by0 = y0 - Math.ceil((y0 - Math.min(...ys)) / st) * st, by1 = y0 - Math.floor((y0 - Math.max(...ys)) / st) * st;
      const W = Math.round((bx1 - bx0) / res), H = Math.round((by1 - by0) / res), bbox = [bx0, by0, bx1, by1];
      const grid = { bx0, by1, res, W, H }, levels = {};
      const read = async key => {
        const r = await readGrid(GT, item.assets[key].href, grid, { finest: key === 'scl', signal: ctl.signal });
        levels[key] = r.res;
        return r.data;
      };
      const t0 = performance.now();
      const [scl, ...bands] = await Promise.all(['scl', ...ix.bands].map(read));
      const sc = ix.bands.map(b => reflParams(item, b)), val = new Float32Array(W * H).fill(NaN);
      const sclCount = new Array(12).fill(0), inside = new Uint8Array(W * H);
      let nIn = 0, nMask = 0, nBad = 0;
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        const k = j * W + i, x = bx0 + (i + 0.5) * res, y = by1 - (j + 0.5) * res;
        if (!inRing(x, y, U)) continue;
        inside[k] = 1; nIn++;
        const c = scl[k]; sclCount[c]++;
        if (MASK.has(c) || bands.some(b => !b[k])) { nMask++; continue; }
        const refl = bands.map((b, q) => b[k] * sc[q][0] + sc[q][1]);
        // a reflectance of zero or less (dark targets after atmospheric correction) makes ratios meaningless
        if (refl.some(r => !(r > 0))) { nBad++; continue; }
        const v = ix.f(...refl);
        if (!Number.isFinite(v) || v < -1 || v > 1) { nBad++; continue; }
        val[k] = v;
      }
      const vals = Array.from(val).filter(Number.isFinite).sort((a, b) => a - b);
      if (!vals.length) { out.innerHTML = `<p class="issue">No clear pixel in the area in this scene (${fmt(nMask)} of ${fmt(nIn)} pixels masked); choose another date.</p>`; onImage(null); return; }
      const mean = vals.reduce((s, v) => s + v, 0) / vals.length, sd = Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, vals.length - 1));
      const stats = { n: vals.length, inside: nIn, masked: nMask, bad: nBad, mean, sd, min: vals[0], p10: quant(vals, 0.1), median: quant(vals, 0.5), p90: quant(vals, 0.9), max: vals[vals.length - 1] };
      // the map image on a latitude-longitude grid (each display pixel takes the nearest pixel of the UTM grid)
      const ll = [[bx0, by0], [bx1, by0], [bx1, by1], [bx0, by1]].map(([x, y]) => fromUtm(x, y, Z));
      const w = Math.min(...ll.map(q => q[0])), e2 = Math.max(...ll.map(q => q[0])), s = Math.min(...ll.map(q => q[1])), n = Math.max(...ll.map(q => q[1]));
      const DW = Math.min(900, Math.max(W, Math.round(W * 1.05))), DH = Math.max(1, Math.round(DW * ((n - s) / ((e2 - w) * Math.cos(((n + s) / 2) * D2R))) || H));
      const cv = document.createElement('canvas'); cv.width = DW; cv.height = DH;
      const g = cv.getContext('2d'), img = g.createImageData(DW, DH), lo = quant(vals, 0.02), hi = Math.max(quant(vals, 0.98), lo + 1e-6);
      for (let j = 0; j < DH; j++) for (let i = 0; i < DW; i++) {
        const [x, y] = toUtm(w + ((i + 0.5) / DW) * (e2 - w), n - ((j + 0.5) / DH) * (n - s), Z);
        const ci = Math.floor((x - bx0) / res), cj = Math.floor((by1 - y) / res);
        if (ci < 0 || cj < 0 || ci >= W || cj >= H) continue;
        const k = cj * W + ci;
        if (!inside[k]) continue;
        const o = (j * DW + i) * 4, col = colourOf(val[k], lo, hi);
        if (!col) { img.data[o] = 255; img.data[o + 1] = 255; img.data[o + 2] = 255; img.data[o + 3] = 140; continue; }
        img.data[o] = col[0]; img.data[o + 1] = col[1]; img.data[o + 2] = col[2]; img.data[o + 3] = 235;
      }
      g.putImageData(img, 0, 0);
      const credit = `Contains modified Copernicus Sentinel data ${item.properties.datetime.slice(0, 4)}`;
      onImage(cv.toDataURL('image/png'), [[s, w], [n, e2]], `${esc(ix.key.toUpperCase())}: ${esc(credit)}`);
      const secs = ((performance.now() - t0) / 1000).toFixed(1), date = item.properties.datetime.slice(0, 10);
      const bins = 20, h = new Array(bins).fill(0), hl = stats.min, hh = stats.max === stats.min ? stats.min + 1e-6 : stats.max;
      for (const v of vals) h[Math.min(bins - 1, Math.floor(((v - hl) / (hh - hl)) * bins))]++;
      out.innerHTML = `<h4>${esc(ix.label.split(',')[0])} on ${esc(date)} (${esc(item.properties.platform || '')}, tile ${esc(item.properties['grid:code'] || '')})</h4>
        <div class="tiles"><div class="tile"><b>${stats.mean.toFixed(3)}</b><span>mean</span></div><div class="tile"><b>${stats.median.toFixed(3)}</b><span>median</span></div><div class="tile"><b>${stats.sd.toFixed(3)}</b><span>standard deviation</span></div><div class="tile"><b>${fmt(stats.n)}</b><span>clear pixels of ${res} m</span></div></div>
        <p class="small">10th–90th percentile ${stats.p10.toFixed(3)} to ${stats.p90.toFixed(3)}; range ${stats.min.toFixed(3)} to ${stats.max.toFixed(3)}. ${fmt(stats.masked)} of ${fmt(stats.inside)} pixels in the area (${((100 * stats.masked) / stats.inside).toFixed(1)}%) were masked as cloud, shadow or no data${stats.bad ? `, and ${fmt(stats.bad)} were left out because a band had a reflectance of zero or less or the index fell outside −1 to 1` : ''}. Read in ${secs} s.</p>
        <div class="lleg"><span>On the map (2nd to 98th percentile):</span>${[0, 0.25, 0.5, 0.75, 1].map(v => { const c = colourOf(lo + v * (hi - lo), lo, hi); return `<span><i style="background:rgb(${c.join(',')})"></i>${(lo + v * (hi - lo)).toFixed(2)}</span>`; }).join('')}<span><i style="background:#ffffff;border:1px solid #9aa"></i>masked</span></div>
        <div class="thist"></div>
        <details class="meth"><summary>Scene classification of the pixels in the area</summary><table class="ttab sm"><tbody>${sclCount.map((c, k) => (c ? `<tr><td>${k}</td><td>${SCL_NAMES[k]}${MASK.has(k) ? ' (masked)' : ''}</td><td class="num">${fmt(c)}</td><td class="num">${((100 * c) / nIn).toFixed(1)}%</td></tr>` : '')).join('')}</tbody></table></details>
        <div class="tdl"></div>`;
      histChart(out.querySelector('.thist'), h.map((c, i) => ({ x0: hl + (i * (hh - hl)) / bins, x1: hl + ((i + 1) * (hh - hl)) / bins, n: c })), { xLabel: ix.key.toUpperCase(), yLabel: 'pixels' });
      downloadBox(out.querySelector('.tdl'), { title: `${ix.key} ${item.id}`, note: `The summary, and every clear pixel with its coordinates; the GeoTIFF below keeps the raster. ${credit}.`, get: async () => {
        const rows = [];
        for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
          const k = j * W + i;
          if (!Number.isFinite(val[k])) continue;
          const x = bx0 + (i + 0.5) * res, y = by1 - (j + 0.5) * res, [lo2, la2] = fromUtm(x, y, Z);
          rows.push({ x: +x.toFixed(1), y: +y.toFixed(1), lon: +lo2.toFixed(6), lat: +la2.toFixed(6), v: +val[k].toFixed(4), scl: scl[k] });
        }
        return [{ title: 'Summary', columns: [['m', 'Measure'], ['v', 'Value']], rows: [['Index', ix.label], ['Formula', ix.formula], ['Scene', item.id], ['Date (UTC)', item.properties.datetime], ['Cloud cover of the scene (%)', item.properties['eo:cloud_cover']],
          ['Processing baseline', item.properties['s2:processing_baseline'] || ''], ['CRS', `EPSG:${epsg}`], ['Pixel size (m)', res], ['Pixels in the area', stats.inside], ['Masked pixels', stats.masked], ['Clear pixels', stats.n],
          ['Mean', stats.mean], ['Standard deviation', stats.sd], ['Minimum', stats.min], ['10th percentile', stats.p10], ['Median', stats.median], ['90th percentile', stats.p90], ['Maximum', stats.max], ['Credit', credit]].map(([m, v]) => ({ m, v: typeof v === 'number' ? +v.toFixed(6) : v })) },
          { title: 'Pixels', columns: [['x', `Easting (m, EPSG:${epsg})`], ['y', 'Northing (m)'], ['lon', 'Longitude'], ['lat', 'Latitude'], ['v', ix.key.toUpperCase()], ['scl', 'Scene class']], rows }];
      } });
      const tifBtn = document.createElement('button');
      tifBtn.type = 'button'; tifBtn.className = 'btn sm'; tifBtn.textContent = 'Download the raster (GeoTIFF)';
      tifBtn.addEventListener('click', () => {
        const buf = float32GeoTiff(val, W, H, { x0: bx0, y1: by1, res, epsg, description: `${ix.key.toUpperCase()} from Sentinel-2 L2A scene ${item.id}. ${credit}` });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([buf], { type: 'image/tiff' })); a.download = `${ix.key}_${item.id}.tif`; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      });
      out.querySelector('.tdl').appendChild(tifBtn);
      methodsS2(out, { ix, item, epsg, res, ring, stats, levels });
    } catch (err) { if (err.name !== 'AbortError') out.innerHTML = `<p class="issue">The scene could not be read (${esc(err.message)}).</p>`; }
  };
}

async function methodsS2(el, { ix, item, epsg, res, ring, stats, levels }) {
  const R = await fetch(`data/references.json?v=${VERSION}`).then(r => r.json()).catch(() => ({}));
  const refs = [ix.refKey, 'drusch2012'].map(k => R[k]?.apa).filter(Boolean).sort((x, y) => x.localeCompare(y, 'en', { sensitivity: 'base' }));
  const text = `${esc(ix.label.split(',')[0])} (${esc(ix.formula)}; ${esc(ix.cite)}) was computed for the area from the Sentinel-2 Level-2A scene ${esc(item.id)} (${esc(item.properties.datetime.slice(0, 10))}, processing baseline ${esc(item.properties['s2:processing_baseline'] || '')}), read from the cloud-optimised GeoTIFFs listed by the Earth Search STAC API of Element 84 (Sentinel-2 mission: Drusch et al., 2012). Digital numbers were converted to surface reflectance as DN × ${reflParams(item, ix.bands[0])[0]}${reflParams(item, ix.bands[0])[1] ? ` + (${reflParams(item, ix.bands[0])[1]})` : ''}${item.properties['earthsearch:boa_offset_applied'] === true ? ' (the files have the offset of processing baseline 04.00 and later removed, as their earthsearch:boa_offset_applied property states)' : ''}, on a grid of ${res} m in EPSG:${epsg}; each grid cell took the pixel under its centre from ${Object.entries(levels).filter(([k]) => k !== 'scl').map(([k, r]) => `${BAND_NAME[k]} at ${r} m`).join(', ')}${Object.entries(levels).some(([k, r]) => k !== 'scl' && r > (TWENTY.has(k) ? 20 : 10)) ? ' (overviews of the files, made by the data provider)' : ''}, and the scene classification at its native 20 m. Pixels classified by the scene classification layer as no data, saturated or defective, cloud shadow, cloud (medium or high probability) or thin cirrus were excluded (${fmt(stats.masked)} of ${fmt(stats.inside)} pixels), as were pixels with a reflectance of zero or less in any band or an index value outside −1 to 1 (${fmt(stats.bad)}); ${fmt(stats.n)} pixels remained.`;
  el.insertAdjacentHTML('beforeend', `<details class="meth"><summary>Methods for a paper</summary><p>${text}</p>${refs.length ? `<p class="small"><b>References</b></p><ul class="refs">${refs.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}</details>
  <details class="meth"><summary>R code</summary><button type="button" class="pill copy">Copy</button><pre><code>${esc(rCode({ ix, item, epsg, ring, res }))}</code></pre></details>
  <details class="meth"><summary>Python code</summary><button type="button" class="pill copy">Copy</button><pre><code>${esc(pyCode({ ix, item, epsg, ring, res }))}</code></pre></details>`);
  el.querySelectorAll('button.copy').forEach(b => b.onclick = () => navigator.clipboard?.writeText(b.parentElement.querySelector('code').textContent).then(() => { b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy'; }, 1500); }));
}

const TWENTY = new Set(['rededge1', 'rededge2', 'nir08', 'swir16', 'swir22']);
const sco = (item, b) => reflParams(item, b);
// R (terra): crop each band to the area, convert to reflectance, resample 20 m bands to the grid of the first band.
// A note for the code when the atlas worked on a coarser grid than the native pixels that the code reads.
const gridNote = (ix, res) => { const ref = ix.bands.some(b => !TWENTY.has(b)) ? 10 : 20; return res > ref ? `# The atlas used a grid of ${res} m for this area; this code reads the native ${ref} m pixels, so its values differ slightly.\n` : ''; };
export function rCode({ ix, item, epsg, ring, res = 10 }) {
  const ref = ix.bands.find(b => !TWENTY.has(b)) || ix.bands[0];
  return `# ${ix.label.split(',')[0]} of the area from one Sentinel-2 L2A scene, as in GeoBio Atlas
${gridNote(ix, res)}library(terra)
area <- vect(matrix(c(${ring.map(p => `${r5(p[0])}, ${r5(p[1])}`).join(',\n                      ')}), ncol = 2, byrow = TRUE),
             type = "polygons", crs = "EPSG:4326")
area <- project(area, "EPSG:${epsg}")
band <- function(url) crop(rast(paste0("/vsicurl/", url)), area, snap = "out")
${ix.bands.map(b => `${b} <- band("${item.assets[b].href}") * ${sco(item, b)[0]}${sco(item, b)[1] ? ` + (${sco(item, b)[1]})` : ''}`).join('\n')}
scl <- band("${item.assets.scl.href}")
${ix.bands.filter(b => b !== ref && TWENTY.has(b) !== TWENTY.has(ref)).map(b => `${b} <- resample(${b}, ${ref}, method = "near")`).concat(TWENTY.has(ref) ? [] : [`scl <- resample(scl, ${ref}, method = "near")`]).join('\n')}
${ix.bands.map(b => `${b}[${b} <= 0] <- NA`).join('\n')}
idx <- ${ix.expr}
idx[scl %in% c(${[...MASK].join(', ')}) | idx < -1 | idx > 1] <- NA
idx <- mask(idx, area)
names(idx) <- "${ix.key}"
global(idx, c("mean", "sd"), na.rm = TRUE)
writeRaster(idx, "${ix.key}_${item.id}.tif", overwrite = TRUE)`;
}
// Python (rasterio): read each band in the window of the first band's grid that covers the area.
export function pyCode({ ix, item, epsg, ring, res = 10 }) {
  const ref = ix.bands.find(b => !TWENTY.has(b)) || ix.bands[0];
  return `# ${ix.label.split(',')[0]} of the area from one Sentinel-2 L2A scene, as in GeoBio Atlas
${gridNote(ix, res)}import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.features import geometry_mask
from rasterio.warp import transform_geom
from rasterio.windows import Window, bounds as window_bounds, from_bounds

area = {"type": "Polygon", "coordinates": [${JSON.stringify(ring.map(([x, y]) => [r5(x), r5(y)]))}]}
area_utm = transform_geom("EPSG:4326", "EPSG:${epsg}", area)
xs, ys = zip(*area_utm["coordinates"][0])
assets = {
${[...ix.bands, 'scl'].map(b => `    "${b}": "${item.assets[b].href}",`).join('\n')}
}
scale = {${ix.bands.map(b => `"${b}": (${sco(item, b).join(', ')})`).join(', ')}}

with rasterio.open(assets["${ref}"]) as src:                    # the output grid: whole pixels of this band
    t = src.transform
    col0, col1 = int(np.floor((min(xs) - t.c) / t.a)), int(np.ceil((max(xs) - t.c) / t.a))
    row0, row1 = int(np.floor((max(ys) - t.f) / t.e)), int(np.ceil((min(ys) - t.f) / t.e))
    win = Window(col0, row0, col1 - col0, row1 - row0)
    shape, transform = (row1 - row0, col1 - col0), src.window_transform(win)
    box = window_bounds(win, t)

def read(key):
    with rasterio.open(assets[key]) as src:
        return src.read(1, window=from_bounds(*box, transform=src.transform), out_shape=shape, resampling=Resampling.nearest).astype("float64")

${ix.bands.map(b => `${b} = read("${b}") * scale["${b}"][0] + scale["${b}"][1]`).join('\n')}
${ix.bands.map(b => `${b}[${b} <= 0] = np.nan`).join('\n')}
scl = read("scl")
with np.errstate(divide="ignore", invalid="ignore"):
    idx = ${ix.expr}
inside = geometry_mask([area_utm], out_shape=shape, transform=transform, invert=True)
idx[~inside | np.isin(scl, [${[...MASK].join(', ')}]) | (idx < -1) | (idx > 1)] = np.nan
print(round(float(np.nanmean(idx)), 4), round(float(np.nanstd(idx, ddof=1)), 4), int(np.isfinite(idx).sum()))`;
}
