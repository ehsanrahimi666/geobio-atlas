// Analysis tools for a clicked point or a drawn area: the satellite scenes that exist there, MODIS time series,
// NASA POWER climate, SoilGrids soil, and the climate niche of two areas. All run in the browser on public services
// that answer browsers without a key: the STAC API of Earth Search (Element 84), NASA's Common Metadata Repository
// (CMR), the ORNL DAAC MODIS web service, NASA POWER and ISRIC SoilGrids. Each tool gives a download, a methods
// paragraph with references, and R and Python code that repeats the request.
import { fmt, esc, VERSION } from './core.js?v=ba8c7c8315';
import { downloadBox } from './export.js?v=ba8c7c8315';
import { lineChart, climateChart, densityImage } from './chart.js?v=ba8c7c8315';
import { bioclim, compareNichesAsync, BIO_VARS } from './niche.js?v=ba8c7c8315';
import { loadGeoTIFF } from './gtiff.js?v=ba8c7c8315';

const ES = 'https://earth-search.aws.element84.com/v1';
const CMR = 'https://cmr.earthdata.nasa.gov/search';
const ORNL = 'https://modis.ornl.gov/rst/api/v1';
const POWER = 'https://power.larc.nasa.gov/api/temporal/climatology';
const WCS = 'https://maps.isric.org/mapserv';

// ------------------------------------------------------------------ areas
// { kind: 'point', lon, lat, name } | { kind: 'polygon', ring: [[lon, lat], ...] (closed), name }
// | { kind: 'ecoregion', id, index, name, box } (index: row of the ecoregion table, as in the place grid)
export const pointArea = (lon, lat, name = '') => ({ kind: 'point', lon, lat, name });
export function polygonArea(ring, name = 'Drawn area') {
  const r = ring.map(([x, y]) => [+x, +y]);
  if (r.length && (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1])) r.push(r[0].slice());
  return { kind: 'polygon', ring: r, name };
}
export function areaBox(a) {
  if (a.kind === 'point') return [a.lon, a.lat, a.lon, a.lat];
  if (a.kind === 'ecoregion') return a.box;
  const xs = a.ring.map(p => p[0]), ys = a.ring.map(p => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
export function areaCentre(a) {
  if (a.kind === 'point') return [a.lon, a.lat];
  const [w, s, e, n] = areaBox(a);
  return [(w + e) / 2, (s + n) / 2];
}
// Point in polygon (even-odd rule) for rings of [lon, lat].
export function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
// Area of a ring in km² (spherical excess approximation on a sphere of radius 6371 km).
export function ringKm2(ring) {
  const R = 6371, rad = Math.PI / 180;
  let s = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x1, y1] = ring[i], [x2, y2] = ring[i + 1];
    s += (x2 - x1) * rad * (2 + Math.sin(y1 * rad) + Math.sin(y2 * rad));
  }
  return Math.abs((s * R * R) / 2);
}
// Counter-clockwise ring for NASA CMR (it rejects clockwise polygons).
const ccw = ring => {
  let s = 0;
  for (let i = 0; i < ring.length - 1; i++) s += (ring[i + 1][0] - ring[i][0]) * (ring[i + 1][1] + ring[i][1]);
  return s > 0 ? ring.slice().reverse() : ring;
};
const r5 = v => +(+v).toFixed(5);
// Latitude and longitude with their hemispheres, e.g. 33.45° S, 70.65° W.
const latLon = (lat, lon) => `${Math.abs(r5(lat))}° ${lat < 0 ? 'S' : 'N'}, ${Math.abs(r5(lon))}° ${lon < 0 ? 'W' : 'E'}`;
const areaText = a => (a.kind === 'point' ? `the point ${latLon(a.lat, a.lon)}`
  : a.kind === 'ecoregion' ? `the ecoregion ${a.name} (RESOLVE Ecoregions 2017)` : `a drawn polygon of ${fmt(Math.round(ringKm2(a.ring)))} km² (bounding box ${areaBox(a).map(r5).join(', ')})`);

// ------------------------------------------------------------------ helpers
async function getJson(url, { timeout = 60000, signal } = {}) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), timeout);
  signal?.addEventListener('abort', () => c.abort());
  try {
    const r = await fetch(url, { signal: c.signal, headers: { Accept: 'application/json' } });
    const text = await r.text();
    let j = null;
    try { j = JSON.parse(text); } catch { /* not JSON */ }
    if (!r.ok) throw new Error(j?.messages?.[0] || j?.description || j?.errors?.[0] || (typeof j === 'string' ? j : `${r.status} ${r.statusText}`));
    if (j === null) throw new Error(text.slice(0, 160) || 'empty answer');
    return { json: j, headers: r.headers };
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? 'no answer in time' : e.message);
  } finally { clearTimeout(t); }
}
// Run async tasks with at most n at a time; onDone(count) after each.
async function pool(tasks, n, onDone = () => {}) {
  const out = new Array(tasks.length);
  let next = 0, done = 0;
  const worker = async () => { while (next < tasks.length) { const i = next++; out[i] = await tasks[i](); onDone(++done); } };
  await Promise.all(Array.from({ length: Math.min(n, tasks.length) }, worker));
  return out;
}
let refsP = null;
const refs = () => (refsP ||= fetch(`data/references.json?v=${VERSION}`).then(r => r.json()).catch(() => ({})));
const isoDay = d => d.toISOString().slice(0, 10);
const median = a => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN; };

// Methods paragraph, references and code; the code blocks have a copy button.
async function methods(el, { text, keys = [], r = '', py = '' }) {
  const R = await refs();
  // APA order: alphabetical by the reference text
  const list = keys.map(k => R[k]?.apa).filter(Boolean).sort((x, y) => x.localeCompare(y, 'en', { sensitivity: 'base' }));
  el.insertAdjacentHTML('beforeend', `<details class="meth"><summary>Methods for a paper</summary><p>${text}</p>${list.length ? `<p class="small"><b>References</b></p><ul class="refs">${list.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}</details>
    ${r ? `<details class="meth"><summary>R code</summary><button type="button" class="pill copy">Copy</button><pre><code>${esc(r)}</code></pre></details>` : ''}
    ${py ? `<details class="meth"><summary>Python code</summary><button type="button" class="pill copy">Copy</button><pre><code>${esc(py)}</code></pre></details>` : ''}`);
  el.querySelectorAll('button.copy').forEach(b => b.onclick = () => {
    navigator.clipboard?.writeText(b.parentElement.querySelector('code').textContent).then(() => { b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy'; }, 1500); });
  });
}

// ------------------------------------------------------------------ satellite scenes
// Earth Search STAC collections (scene counts and metadata) and NASA CMR collections (granule counts and metadata).
export const SAT = [
  { key: 's2', label: 'Sentinel-2 L2A', what: 'optical, 13 bands, 10–60 m, every 5 days', src: 'es', coll: 'sentinel-2-l2a', cloud: true },
  { key: 'ls', label: 'Landsat Collection 2 Level-2', what: 'optical and thermal, 30 m; Landsat 4 to 9 (8 and 9 since 2021: a scene every 8 days)', src: 'es', coll: 'landsat-c2-l2', cloud: true },
  { key: 's1', label: 'Sentinel-1 GRD', what: 'C-band radar (SAR), 10 m, day and night, through clouds', src: 'es', coll: 'sentinel-1-grd' },
  { key: 'hlsl', label: 'Harmonized Landsat Sentinel-2, L30', what: 'surface reflectance, 30 m', src: 'cmr', short: 'HLSL30', version: '2.0', cloud: true },
  { key: 'hlss', label: 'Harmonized Landsat Sentinel-2, S30', what: 'surface reflectance, 30 m', src: 'cmr', short: 'HLSS30', version: '2.0', cloud: true },
  { key: 'mod13', label: 'MODIS Terra vegetation indices (MOD13Q1)', what: 'NDVI and EVI, 250 m, 16-day composites', src: 'cmr', short: 'MOD13Q1', version: '061' },
  { key: 'mod11', label: 'MODIS Terra land surface temperature (MOD11A2)', what: 'day and night LST, 1 km, 8-day composites', src: 'cmr', short: 'MOD11A2', version: '061' },
  { key: 'vnp13', label: 'VIIRS vegetation indices (VNP13A1)', what: 'NDVI and EVI, 500 m, 16-day composites', src: 'cmr', short: 'VNP13A1', version: '002' },
  { key: 'eco', label: 'ECOSTRESS land surface temperature (ECO_L2T_LSTE)', what: 'LST, 70 m, varying times of day', src: 'cmr', short: 'ECO_L2T_LSTE', version: '002' },
  { key: 'gedi2', label: 'GEDI L2A canopy height and elevation', what: 'lidar footprints of 25 m along orbits (51.6° S–51.6° N)', src: 'cmr', short: 'GEDI02_A', version: '003' },
  { key: 'gedi4', label: 'GEDI L4A aboveground biomass density', what: 'lidar footprints of 25 m (51.6° S–51.6° N)', src: 'cmr', short: 'GEDI_L4A_AGB_Density_V2_1_2056', version: '2.1' },
  { key: 'atl08', label: 'ICESat-2 ATL08 land and vegetation height', what: 'photon lidar along tracks, 100 m segments', src: 'cmr', short: 'ATL08', version: '007' },
  { key: 'smap', label: 'SMAP soil moisture (SPL3SMP_E)', what: 'surface soil moisture, 9 km, daily', src: 'cmr', short: 'SPL3SMP_E', version: '006' },
];

function esQuery(c, a, start, end, maxCloud, limit) {
  const p = new URLSearchParams({ collections: c.coll, datetime: `${start}T00:00:00Z/${end}T23:59:59Z`, limit: String(limit), sortby: '-properties.datetime' });
  if (a.kind === 'point') p.set('bbox', [a.lon - 1e-4, a.lat - 1e-4, a.lon + 1e-4, a.lat + 1e-4].map(r5).join(','));
  else if (a.kind === 'polygon') p.set('intersects', JSON.stringify({ type: 'Polygon', coordinates: [a.ring.map(([x, y]) => [r5(x), r5(y)])] }));
  else p.set('bbox', areaBox(a).map(r5).join(','));
  if (c.cloud && maxCloud < 100) p.set('query', JSON.stringify({ 'eo:cloud_cover': { lte: maxCloud } }));
  return `${ES}/search?${p}`;
}
function cmrQuery(c, a, start, end, maxCloud, size) {
  const p = new URLSearchParams({ short_name: c.short, version: c.version, temporal: `${start}T00:00:00Z,${end}T23:59:59Z`, page_size: String(size), sort_key: '-start_date' });
  if (a.kind === 'point') p.set('point', `${r5(a.lon)},${r5(a.lat)}`);
  else if (a.kind === 'polygon') p.set('polygon', ccw(a.ring).flat().map(r5).join(','));
  else p.set('bounding_box', areaBox(a).map(r5).join(','));
  if (c.cloud && maxCloud < 100) p.set('cloud_cover', `0,${maxCloud}`);
  return `${CMR}/granules.umm_json?${p}`;
}
const esRow = f => {
  const p = f.properties || {}, A = f.assets || {}, th = A.thumbnail?.href || '';
  return { date: (p.datetime || '').slice(0, 19).replace('T', ' '), id: f.id, cloud: p['eo:cloud_cover'] ?? '', platform: p.platform || p.constellation || '',
    tile: p['grid:code'] || (p['landsat:wrs_path'] ? `WRS ${p['landsat:wrs_path']}/${p['landsat:wrs_row']}` : '') || p['sar:instrument_mode'] || '',
    sun: p['view:sun_elevation'] !== undefined ? +(+p['view:sun_elevation']).toFixed(1) : '', mode: [p['sar:instrument_mode'], (p['sar:polarizations'] || []).join('+'), p['sat:orbit_state']].filter(Boolean).join(' '),
    preview: th.startsWith('https://') ? th : '', metadata: (f.links || []).find(l => l.rel === 'self')?.href || '' };
};
const cmrRow = it => {
  const u = it.umm || {}, t = u.TemporalExtent?.RangeDateTime?.BeginningDateTime || u.TemporalExtent?.SingleDateTime || '';
  const urls = u.RelatedUrls || [], aa = Object.fromEntries((u.AdditionalAttributes || []).map(x => [x.Name, x.Values?.[0]]));
  const prev = urls.find(x => /VISUALIZATION/.test(x.Type || '') && /^https:/.test(x.URL) && /\.(png|jpe?g)$/i.test(x.URL))?.URL || '';
  const data = urls.find(x => x.Type === 'GET DATA' && /^https:/.test(x.URL))?.URL || '';
  return { date: t.slice(0, 19).replace('T', ' '), id: u.GranuleUR || it.meta?.['native-id'] || '', cloud: u.CloudCover ?? aa.CLOUD_COVERAGE ?? '', platform: (u.Platforms || []).map(x => x.ShortName).join(', '),
    tile: aa.MGRS_TILE_ID || aa.HORIZONTALTILENUMBER ? `${aa.MGRS_TILE_ID || `h${aa.HORIZONTALTILENUMBER}v${aa.VERTICALTILENUMBER}`}` : '', sun: '', mode: '', preview: prev, metadata: `${CMR}/concepts/${it.meta?.['concept-id']}.umm_json`, data };
};
const collDoi = new Map();
async function cmrDoi(c) {
  if (!collDoi.has(c.short)) collDoi.set(c.short, getJson(`${CMR}/collections.umm_json?short_name=${c.short}&version=${c.version}`).then(r => r.json.items?.[0]?.umm || {}).catch(() => ({})));
  return collDoi.get(c.short);
}

export function satelliteTool(body, area) {
  const now = new Date(), from = new Date(Date.UTC(now.getUTCFullYear() - 1, now.getUTCMonth(), now.getUTCDate()));
  body.innerHTML = `<p class="small muted">Scenes and products whose footprints intersect ${esc(areaText(area))}, listed live from Earth Search (Sentinel and Landsat) and NASA's CMR (NASA missions). The atlas lists them; downloads are made at the providers (NASA data need a free Earthdata login).</p>
    <form class="tform"><label>From <input type="date" name="from" value="${isoDay(from)}"></label><label>To <input type="date" name="to" value="${isoDay(now)}"></label>
    <label>Cloud cover at most <select name="cloud"><option value="100">any</option><option value="50">50%</option><option value="20">20%</option><option value="10">10%</option></select></label>
    <button class="btn sm" type="submit">List scenes</button></form><div class="tout"></div>`;
  const form = body.querySelector('form'), out = body.querySelector('.tout');
  form.addEventListener('submit', e => { e.preventDefault(); run(); });
  let ctl = null;
  const run = async () => {
    ctl?.abort(); ctl = new AbortController();
    const start = form.from.value, end = form.to.value, maxCloud = +form.cloud.value;
    if (!start || !end || start > end) { out.innerHTML = '<p class="issue">Choose a start date before the end date.</p>'; return; }
    out.innerHTML = `<table class="ttab"><thead><tr><th>Collection</th><th>Scenes</th><th>Latest</th><th>Cloud cover (median of the latest 100)</th></tr></thead><tbody>${SAT.map(c => `<tr data-k="${c.key}"><td><b>${esc(c.label)}</b><br><span class="small muted">${esc(c.what)}</span></td><td class="num">…</td><td>…</td><td>…</td></tr>`).join('')}</tbody></table>
      <div class="scenes"></div><div class="tdl"></div>`;
    const results = {};
    await pool(SAT.map(c => async () => {
      const tr = out.querySelector(`tr[data-k=${c.key}]`);
      try {
        let n, rows;
        if (c.src === 'es') {
          const { json } = await getJson(esQuery(c, area, start, end, maxCloud, 100), { signal: ctl.signal });
          n = json.numberMatched ?? json.context?.matched ?? (json.features || []).length; rows = (json.features || []).map(esRow);
        } else {
          const { json } = await getJson(cmrQuery(c, area, start, end, maxCloud, 100), { signal: ctl.signal });
          n = json.hits ?? 0; rows = (json.items || []).map(cmrRow);
        }
        results[c.key] = { c, n, rows };
        const cl = c.cloud ? rows.filter(r => r.cloud !== '' && r.cloud !== null && r.cloud !== undefined).map(r => +r.cloud).filter(Number.isFinite) : [];
        tr.children[1].innerHTML = n ? `<button type="button" class="linkish" data-show="${c.key}">${fmt(n)}</button>` : '0';
        tr.children[2].textContent = rows[0]?.date.slice(0, 10) || '–';
        tr.children[3].textContent = cl.length ? `${median(cl).toFixed(0)}%; ${Math.round((100 * cl.filter(v => v <= 20).length) / cl.length)}% of scenes at most 20%` : c.cloud ? '–' : 'not reported';
      } catch (err) {
        results[c.key] = { c, n: null, rows: [], error: err.message };
        tr.children[1].textContent = '?'; tr.children[2].innerHTML = `<span class="small muted">${esc(err.message).slice(0, 90)}</span>`; tr.children[3].textContent = '';
      }
    }), 4);
    out.querySelectorAll('[data-show]').forEach(b => b.addEventListener('click', () => showScenes(results[b.dataset.show])));
    const cols = [['collection', 'Collection'], ['date', 'Date (UTC)'], ['id', 'Scene or granule'], ['cloud', 'Cloud cover (%)'], ['platform', 'Platform'], ['tile', 'Tile or path/row'],
      ['sun', 'Sun elevation (°)'], ['mode', 'Radar mode'], ['preview', 'Preview image'], ['metadata', 'Metadata'], ['data', 'Data file']];
    downloadBox(out.querySelector('.tdl'), { title: `satellite scenes ${start} to ${end}`, note: 'Counts per collection and the latest 100 scenes of each.', get: async () => [
      { title: 'Counts', columns: [['collection', 'Collection'], ['scenes', 'Scenes'], ['from', 'From'], ['to', 'To'], ['source', 'Source']], rows: SAT.map(c => ({ collection: c.label, scenes: results[c.key]?.n ?? 'no answer', from: start, to: end, source: c.src === 'es' ? `Earth Search STAC ${c.coll}` : `NASA CMR ${c.short} v${c.version}` })) },
      ...SAT.filter(c => results[c.key]?.rows.length).map(c => ({ title: c.label, columns: cols, rows: results[c.key].rows.map(r => ({ collection: c.label, ...r })) }))] });
    // a point is searched as a box of about 20 m, as above (STAC services reject boxes of zero size)
    const [w, s, e, n] = area.kind === 'point' ? [area.lon - 1e-4, area.lat - 1e-4, area.lon + 1e-4, area.lat + 1e-4] : areaBox(area);
    const poly = area.kind === 'polygon' ? JSON.stringify(area.ring.map(q => q.map(r5))) : null, box = [w, s, e, n].map(r5);
    const cloudQ = maxCloud < 100 ? `, "query": {"eo:cloud_cover": {"lte": ${maxCloud}}}` : '';
    const nasa = await Promise.all(SAT.filter(c => c.src === 'cmr').map(async c => { const u = await cmrDoi(c); return u.DOI?.DOI ? `${c.label}, ${u.EntryTitle || c.short} (https://doi.org/${u.DOI.DOI})` : `${c.label} (${c.short} version ${c.version})`; }));
    methods(out, {
      text: `Satellite scenes and products whose footprints intersect ${esc(areaText(area))} between ${start} and ${end}${maxCloud < 100 ? `, with cloud cover of at most ${maxCloud}% where the collection reports it,` : ''} were listed on ${isoDay(new Date())} with the STAC API of Earth Search (Element 84) for Sentinel-2 Level-2A (Drusch et al., 2012), Landsat Collection 2 Level-2 (for Landsat 8 and 9: Earth Resources Observation and Science (EROS) Center, 2013) and Sentinel-1 GRD (Torres et al., 2012), and with NASA's Common Metadata Repository (CMR) search API for ${esc(nasa.join('; '))}.`,
      keys: ['drusch2012', 'landsat_c2l2', 'torres2012'],
      r: `# Scenes over the area, as listed by GeoBio Atlas
library(httr2)
# Earth Search (STAC): number of Sentinel-2 L2A scenes; the same request with "landsat-c2-l2" or "sentinel-1-grd"
body <- jsonlite::fromJSON('{"collections": ["sentinel-2-l2a"], ${poly ? `"intersects": {"type": "Polygon", "coordinates": [${poly}]}` : `"bbox": [${box.join(', ')}]`},
  "datetime": "${start}T00:00:00Z/${end}T23:59:59Z", "limit": 100${cloudQ}}', simplifyVector = FALSE)
s2 <- request("${ES}/search") |> req_body_json(body) |> req_perform() |> resp_body_json()
s2$numberMatched                                   # scenes
sapply(s2$features, function(f) f$properties[["eo:cloud_cover"]])   # cloud cover of the latest 100
# NASA CMR: number of granules (GEDI L2A as an example; HLS collections also take cloud_cover = "0,${Math.min(maxCloud, 100)}")
cmr <- request("${CMR}/granules.umm_json") |>
  req_url_query(short_name = "GEDI02_A", version = "003", ${area.kind === 'point' ? `point = "${r5(area.lon)},${r5(area.lat)}"` : poly ? `polygon = "${ccw(area.ring).flat().map(r5).join(',')}"` : `bounding_box = "${box.join(',')}"`},
                temporal = "${start}T00:00:00Z,${end}T23:59:59Z", page_size = 100) |>
  req_perform() |> resp_body_json()
cmr$hits`,
      py: `# Scenes over the area, as listed by GeoBio Atlas
import requests
from pystac_client import Client

es = Client.open("${ES}")
search = es.search(collections=["sentinel-2-l2a"], ${poly ? `intersects={"type": "Polygon", "coordinates": [${poly}]}` : `bbox=[${box.join(', ')}]`},
                   datetime="${start}T00:00:00Z/${end}T23:59:59Z", max_items=100${maxCloud < 100 ? `, query={"eo:cloud_cover": {"lte": ${maxCloud}}}` : ''})
items = list(search.items())
print(search.matched(), "Sentinel-2 scenes")
print([it.properties.get("eo:cloud_cover") for it in items][:10])

# NASA CMR: number of granules (GEDI L2A as an example; HLS collections also take "cloud_cover": "0,${Math.min(maxCloud, 100)}")
r = requests.get("${CMR}/granules.umm_json", params={"short_name": "GEDI02_A", "version": "003",
    ${area.kind === 'point' ? `"point": "${r5(area.lon)},${r5(area.lat)}"` : poly ? `"polygon": "${ccw(area.ring).flat().map(r5).join(',')}"` : `"bounding_box": "${box.join(',')}"`}, "temporal": "${start}T00:00:00Z,${end}T23:59:59Z", "page_size": 100}, timeout=60)
print(r.json()["hits"], "GEDI L2A granules")`,
    });
  };
  const showScenes = res => {
    const box = out.querySelector('.scenes');
    box.innerHTML = `<h4>${esc(res.c.label)}: the latest ${fmt(res.rows.length)} of ${fmt(res.n)}</h4><div class="tscroll"><table class="ttab sm"><thead><tr><th>Date (UTC)</th><th>Cloud</th><th>Platform</th><th>Tile</th><th>Sun</th><th></th></tr></thead><tbody>
      ${res.rows.map(r => `<tr><td>${esc(r.date)}</td><td class="num">${r.cloud === '' ? '–' : `${(+r.cloud).toFixed(0)}%`}</td><td>${esc(r.platform)}</td><td>${esc(r.tile || r.mode)}</td><td class="num">${r.sun === '' ? '–' : `${r.sun}°`}</td>
        <td>${r.preview ? `<a href="${esc(r.preview)}" target="_blank" rel="noopener">preview</a> ` : ''}${r.metadata ? `<a href="${esc(r.metadata)}" target="_blank" rel="noopener">metadata</a> ` : ''}${r.data ? `<a href="${esc(r.data)}" target="_blank" rel="noopener">data</a>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
    box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  run();
}

// ------------------------------------------------------------------ MODIS time series (ORNL DAAC web service)
export const MODIS = [
  { key: 'ndvi', label: 'NDVI (MOD13Q1, 250 m, 16-day)', product: 'MOD13Q1', band: '250m_16_days_NDVI', qa: '250m_16_days_pixel_reliability', ref: 'mod13q1', cite: 'Didan, 2021', unit: 'NDVI' },
  { key: 'evi', label: 'EVI (MOD13Q1, 250 m, 16-day)', product: 'MOD13Q1', band: '250m_16_days_EVI', qa: '250m_16_days_pixel_reliability', ref: 'mod13q1', cite: 'Didan, 2021', unit: 'EVI' },
  { key: 'lstd', label: 'Land surface temperature by day (MOD11A2, 1 km, 8-day)', product: 'MOD11A2', band: 'LST_Day_1km', ref: 'mod11a2', cite: 'Wan et al., 2021', unit: '°C', kelvin: true },
  { key: 'lstn', label: 'Land surface temperature at night (MOD11A2, 1 km, 8-day)', product: 'MOD11A2', band: 'LST_Night_1km', ref: 'mod11a2', cite: 'Wan et al., 2021', unit: '°C', kelvin: true },
  { key: 'lai', label: 'Leaf area index (MCD15A2H, 500 m, 8-day)', product: 'MCD15A2H', band: 'Lai_500m', ref: 'mcd15a2h', cite: 'Myneni et al., 2021', unit: 'm²/m²' },
  { key: 'gpp', label: 'Gross primary productivity (MOD17A2HGF, 500 m, 8-day)', product: 'MOD17A2HGF', band: 'Gpp_500m', ref: 'mod17a2hgf', cite: 'Running & Zhao, 2021', unit: 'kg C/m² per 8 days' },
  { key: 'et', label: 'Evapotranspiration (MOD16A2GF, 500 m, 8-day)', product: 'MOD16A2GF', band: 'ET_500m', ref: 'mod16a2gf', cite: 'Running et al., 2021', unit: 'kg/m² per 8 days' },
];
const SIN_R = 6371007.181;
const bandInfo = new Map();
async function bands(product) {
  if (!bandInfo.has(product)) bandInfo.set(product, getJson(`${ORNL}/${product}/bands`).then(r => Object.fromEntries((r.json.bands || []).map(b => [b.band, b]))));
  return bandInfo.get(product);
}
// Pixel centres of an ORNL subset (sinusoidal grid, rows from the north) as [lon, lat].
export function pixelCentres(sub) {
  const out = [], cs = +sub.cellsize, x0 = +sub.xllcorner, y0 = +sub.yllcorner, nr = +sub.nrows, nc = +sub.ncols;
  for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) {
    const x = x0 + (c + 0.5) * cs, y = y0 + (nr - r - 0.5) * cs, lat = y / SIN_R;
    out.push([((x / (SIN_R * Math.cos(lat))) * 180) / Math.PI, (lat * 180) / Math.PI]);
  }
  return out;
}

export function modisTool(body, area) {
  const y = new Date().getUTCFullYear();
  body.innerHTML = `<p class="small muted">MODIS products at ${esc(areaText(area))}, read from the ORNL DAAC MODIS web service. ${area.kind === 'point' ? 'The value of the pixel under the point.' : 'The mean of the pixels whose centre lies in the area (within 20 km of its centre).'} The service returns ten dates per request, so a long series takes a minute or more.</p>
    <form class="tform"><label>Product <select name="p">${MODIS.map(m => `<option value="${m.key}">${esc(m.label)}</option>`).join('')}</select></label>
    <label>From year <select name="y0">${Array.from({ length: y - 1999 }, (_, i) => 2000 + i).map(v => `<option${v === y - 3 ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
    <button class="btn sm" type="submit">Get the series</button></form><div class="tout"></div>`;
  const form = body.querySelector('form'), out = body.querySelector('.tout');
  let ctl = null;
  form.addEventListener('submit', async e => {
    e.preventDefault();
    ctl?.abort(); ctl = new AbortController();
    const m = MODIS.find(x => x.key === form.p.value), y0 = +form.y0.value, signal = ctl.signal;
    const [lon, lat] = areaCentre(area);
    let km = [0, 0];
    if (area.kind !== 'point') {
      const [w, s, e2, n] = areaBox(area);
      km = [Math.min(20, Math.ceil(((n - s) / 2) * 111.32)), Math.min(20, Math.ceil(((e2 - w) / 2) * 111.32 * Math.cos((lat * Math.PI) / 180)))];
    }
    out.innerHTML = '<p class="small muted">Asking for the dates…</p>';
    try {
      const [binfo, dl] = await Promise.all([bands(m.product), getJson(`${ORNL}/${m.product}/dates?latitude=${r5(lat)}&longitude=${r5(lon)}`, { signal })]);
      const dates = (dl.json.dates || []).filter(d => +d.calendar_date.slice(0, 4) >= y0);
      if (!dates.length) { out.innerHTML = '<p class="issue">No dates for this product here.</p>'; return; }
      const chunks = [];
      for (let i = 0; i < dates.length; i += 10) chunks.push(dates.slice(i, i + 10));
      const b = binfo[m.band] || {}, scale = +(b.scale_factor || 1), [lo, hi] = String(b.valid_range || '').split(/\s+to\s+/).map(Number), fill = +b.fill_value;
      const series = new Map(), q = (sub, band) => getJson(`${ORNL}/${m.product}/subset?latitude=${r5(lat)}&longitude=${r5(lon)}&band=${band}&startDate=${sub[0].modis_date}&endDate=${sub[sub.length - 1].modis_date}&kmAboveBelow=${km[0]}&kmLeftRight=${km[1]}`, { signal, timeout: 120000 });
      let keep = null, total = 0, cell = 0, dims = [1, 1];
      const prog = done => { out.innerHTML = `<p class="small muted">Reading ${esc(m.label)}: ${done} of ${chunks.length} parts…</p><div class="tchart"></div>`; draw(); };
      const draw = () => {
        const pts = [...series.entries()].sort((a, c) => a[0] - c[0]).map(([t, v]) => [new Date(t), v.mean]);
        if (pts.length > 1) lineChart(out.querySelector('.tchart'), [{ name: m.label, color: '#2d6a2e', points: pts }], { yLabel: m.unit });
      };
      await pool(chunks.map(ch => async () => {
        const [main, qa] = await Promise.all([q(ch, m.band), m.qa ? q(ch, m.qa) : Promise.resolve(null)]);
        const sub = main.json;
        if (!keep) {
          const cen = pixelCentres(sub);
          cell = +sub.cellsize; dims = [+sub.ncols, +sub.nrows];
          keep = cen.map(([x, yy]) => area.kind !== 'polygon' || inRing(x, yy, area.ring));
          if (!keep.some(Boolean)) keep = cen.map((_, i) => i === Math.floor(cen.length / 2));
          total = keep.filter(Boolean).length;
        }
        const qaBy = new Map((qa?.json.subset || []).map(s => [s.calendar_date, s.data]));
        for (const s of sub.subset || []) {
          const qd = qaBy.get(s.calendar_date), vals = [];
          s.data.forEach((v, i) => {
            if (!keep[i] || v === fill || (Number.isFinite(lo) && (v < lo || v > hi))) return;
            if (qd && !(qd[i] === 0 || qd[i] === 1)) return;   // MOD13Q1 pixel reliability: 0 good, 1 marginal
            const x = v * scale;
            vals.push(m.kelvin ? x - 273.15 : x);
          });
          if (vals.length) series.set(Date.parse(s.calendar_date), { mean: vals.reduce((a, c) => a + c, 0) / vals.length, n: vals.length });
        }
      }), 3, prog);
      const rows = [...series.entries()].sort((a, c) => a[0] - c[0]).map(([t, v]) => ({ date: new Date(t).toISOString().slice(0, 10), value: +v.mean.toFixed(4), pixels: v.n, of: total }));
      out.innerHTML = `<p class="small">${fmt(rows.length)} dates with valid values from ${esc(rows[0]?.date || '')} to ${esc(rows[rows.length - 1]?.date || '')}${m.qa ? '; pixels of good or marginal reliability only' : ''}; ${fmt(total)} pixel${total === 1 ? '' : 's'} in the area.</p><div class="tchart"></div><div class="tyear"></div><div class="tdl"></div>`;
      draw();
      const byYear = new Map();
      for (const r of rows) { const k = r.date.slice(0, 4); (byYear.get(k) || byYear.set(k, []).get(k)).push(r.value); }
      out.querySelector('.tyear').innerHTML = `<table class="ttab sm"><thead><tr><th>Year</th><th>Mean</th><th>Minimum</th><th>Maximum</th><th>Dates</th></tr></thead><tbody>${[...byYear.entries()].map(([k, v]) => `<tr><td>${k}</td><td class="num">${(v.reduce((a, c) => a + c, 0) / v.length).toFixed(3)}</td><td class="num">${Math.min(...v).toFixed(3)}</td><td class="num">${Math.max(...v).toFixed(3)}</td><td class="num">${v.length}</td></tr>`).join('')}</tbody></table>`;
      downloadBox(out.querySelector('.tdl'), { title: `${m.product} ${m.band}`, note: '', get: async () => [{ title: m.label, columns: [['date', 'Date'], ['value', `${m.band} (${m.unit})`], ['pixels', 'Pixels used'], ['of', 'Pixels in the area']], rows }] });
      methods(out, {
        text: `${esc(m.label.split(' (')[0])} was taken from ${m.product} version 6.1 (band ${m.band}; ${esc(m.cite)}) at ${esc(areaText(area))} for ${y0}–${esc(rows[rows.length - 1]?.date.slice(0, 4) || '')}, using the MODIS web service of the ORNL DAAC (ORNL DAAC, 2018): ${area.kind === 'point' ? `the pixel of ${Math.round(cell)} m containing ${latLon(lat, lon)}` : `subsets of ${dims[0]} × ${dims[1]} pixels of ${Math.round(cell)} m (west–east × north–south) around ${latLon(lat, lon)}`}. Values were multiplied by the scale factor ${scale}${m.kelvin ? ' and converted from kelvin to °C' : ''}; fill values and values outside the valid range ${esc(b.valid_range || '')} were removed${m.qa ? ', and only pixels of good or marginal reliability (pixel reliability 0 or 1) were kept' : ''}.${area.kind === 'polygon' ? ` For each date, the values of the ${fmt(total)} pixels whose centre lies in the area were averaged.` : ''} The same subsets can be read in R with the MODISTools package (Tuck et al., 2014).`,
        keys: [m.ref, 'ornl_subset', 'tuck2014'],
        r: `# ${m.label} at the ${area.kind === 'point' ? 'point' : 'area'}, as in GeoBio Atlas
library(MODISTools)
x <- mt_subset(product = "${m.product}", band = "${m.band}", lat = ${r5(lat)}, lon = ${r5(lon)},
               start = "${y0}-01-01", end = "${new Date().toISOString().slice(0, 10)}",
               km_lr = ${km[1]}, km_ab = ${km[0]}, site_name = "site", progress = TRUE)
x$value[x$value == ${fill}] <- NA
${Number.isFinite(lo) ? `x$value[x$value < ${lo} | x$value > ${hi}] <- NA\n` : ''}x$value <- x$value * ${scale}${m.kelvin ? ' - 273.15' : ''}
${m.qa ? `qa <- mt_subset(product = "${m.product}", band = "${m.qa}", lat = ${r5(lat)}, lon = ${r5(lon)},
                start = "${y0}-01-01", end = "${new Date().toISOString().slice(0, 10)}", km_lr = ${km[1]}, km_ab = ${km[0]})
x <- merge(x, qa[, c("calendar_date", "pixel", "value")], by = c("calendar_date", "pixel"), all.x = TRUE, suffixes = c("", ".qa"))
x$value[!is.na(x$value.qa) & !(x$value.qa %in% c(0, 1))] <- NA   # reliability: 0 good, 1 marginal\n` : ''}${area.kind === 'polygon' ? `# pixels whose centre lies in the area (sinusoidal grid of radius 6371007.181 m, pixels numbered by rows from the north-west)
area <- matrix(c(${area.ring.map(q => `${r5(q[0])}, ${r5(q[1])}`).join(', ')}), ncol = 2, byrow = TRUE)
inside <- function(px, py, ring) {                 # even-odd rule
  res <- logical(length(px)); j <- nrow(ring)
  for (i in seq_len(nrow(ring))) {
    hit <- ((ring[i, 2] > py) != (ring[j, 2] > py)) &
      (px < (ring[j, 1] - ring[i, 1]) * (py - ring[i, 2]) / (ring[j, 2] - ring[i, 2]) + ring[i, 1])
    res <- xor(res, hit); j <- i
  }
  res
}
k <- x$pixel - 1; nc <- as.numeric(x$ncols[1]); nr <- as.numeric(x$nrows[1]); cs <- as.numeric(x$cellsize[1])
phi <- (as.numeric(x$yllcorner[1]) + (nr - k %/% nc - 0.5) * cs) / 6371007.181
lam <- (as.numeric(x$xllcorner[1]) + (k %% nc + 0.5) * cs) / (6371007.181 * cos(phi))
ok <- inside(lam * 180 / pi, phi * 180 / pi, area)
if (!any(ok)) ok <- k == (nr * nc) %/% 2             # no centre inside: the middle pixel
x <- x[ok, ]
` : ''}series <- aggregate(value ~ calendar_date, data = x, FUN = mean)
plot(as.Date(series$calendar_date), series$value, type = "l", xlab = "", ylab = "${m.unit}")`,
        py: `# ${m.label} at the ${area.kind === 'point' ? 'point' : 'area'}, as in GeoBio Atlas
import math
import requests
base = "${ORNL}/${m.product}"
loc = {"latitude": ${r5(lat)}, "longitude": ${r5(lon)}}${area.kind === 'polygon' ? `
area = ${JSON.stringify(area.ring.map(q => q.map(r5)))}

def inside(x, y, ring):                                 # even-odd rule
    hit, j = False, len(ring) - 1
    for i in range(len(ring)):
        if (ring[i][1] > y) != (ring[j][1] > y) and x < (ring[j][0] - ring[i][0]) * (y - ring[i][1]) / (ring[j][1] - ring[i][1]) + ring[i][0]:
            hit = not hit
        j = i
    return hit

def centres(sub):                                       # pixel centres, rows from the north (sinusoidal grid)
    R, cs, nr, nc = 6371007.181, float(sub["cellsize"]), int(sub["nrows"]), int(sub["ncols"])
    out = []
    for r in range(nr):
        for c in range(nc):
            phi = (float(sub["yllcorner"]) + (nr - r - 0.5) * cs) / R
            lam = (float(sub["xllcorner"]) + (c + 0.5) * cs) / (R * math.cos(phi))
            out.append((math.degrees(lam), math.degrees(phi)))
    return out
keep = None` : ''}
dates = [d for d in requests.get(f"{base}/dates", params=loc, timeout=60).json()["dates"] if d["calendar_date"] >= "${y0}"]
series = {}
for i in range(0, len(dates), 10):                      # the service returns ten dates per request
    part = dates[i:i + 10]
    get = lambda band: requests.get(f"{base}/subset", params={**loc, "band": band, "startDate": part[0]["modis_date"],
                                    "endDate": part[-1]["modis_date"], "kmAboveBelow": ${km[0]}, "kmLeftRight": ${km[1]}},
                                    headers={"Accept": "application/json"}, timeout=180).json()
    whole = get("${m.band}")
    main = whole["subset"]${area.kind === 'polygon' ? `
    if keep is None:
        keep = [inside(x, y, area) for x, y in centres(whole)]
        if not any(keep):                               # no centre inside: the middle pixel
            keep = [k == len(keep) // 2 for k in range(len(keep))]` : ''}${m.qa ? `
    qa = {s["calendar_date"]: s["data"] for s in get("${m.qa}")["subset"]}   # pixel reliability: 0 good, 1 marginal` : ''}
    for s in main:${m.qa ? `
        rel = qa.get(s["calendar_date"]) or [0] * len(s["data"])         # a date without an answer keeps its pixels` : ''}
        vals = [v * ${scale}${m.kelvin ? ' - 273.15' : ''} for ${m.qa ? 'k, (v, q) in enumerate(zip(s["data"], rel))' : 'k, v in enumerate(s["data"])'} if v != ${fill}${Number.isFinite(lo) ? ` and ${lo} <= v <= ${hi}` : ''}${m.qa ? ' and q in (0, 1)' : ''}${area.kind === 'polygon' ? ' and keep[k]' : ''}]
        if vals:
            series[s["calendar_date"]] = sum(vals) / len(vals)
print(len(series), "dates")`,
      });
    } catch (err) { out.innerHTML = `<p class="issue">The MODIS service did not answer (${esc(err.message)}). Try again later or choose a shorter period.</p>`; }
  });
}

// ------------------------------------------------------------------ climate (NASA POWER)
// T2M_MAX and T2M_MIN of the POWER climatology are the extreme hourly values of the period; the averages of the daily
// maximum and minimum are T2M_MAX_AVG and T2M_MIN_AVG.
const POWER_PARS = ['T2M', 'T2M_MAX_AVG', 'T2M_MIN_AVG', 'PRECTOTCORR', 'RH2M', 'WS2M', 'ALLSKY_SFC_SW_DWN'];
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DAYS = [31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

// Units as POWER gives them (they depend on the community: solar irradiance is in MJ/m²/day for AG).
const unitOf = u => String(u || '').replace('^2', '²').replace('kW-hr', 'kWh').replace(/^C$/, '°C');

export function climateTool(body, area) {
  const [lon, lat] = areaCentre(area);
  body.innerHTML = `<p class="small muted">Long-term monthly climate ${area.kind === 'point' ? 'at the point' : 'at the centre of the area'} (${latLon(lat, lon)}) from NASA POWER: meteorology from the MERRA-2 reanalysis on a grid of 0.5° × 0.625°. A reanalysis cell of about 50 km can differ from the normals of a nearby weather station, most in mountains and on coasts.</p><div class="tout"><p class="small muted">Asking NASA POWER…</p></div>`;
  const out = body.querySelector('.tout');
  getJson(`${POWER}/point?parameters=${POWER_PARS.join(',')}&community=AG&longitude=${r5(lon)}&latitude=${r5(lat)}&format=JSON`).then(({ json }) => {
    const P = json.properties?.parameter || {}, H = json.header || {}, U = json.parameters || {}, fillv = H.fill_value ?? -999;
    const get = k => MONTHS.map(mo => { const v = P[k]?.[mo]; return v === undefined || v === fillv ? NaN : v; });
    const T = get('T2M'), TX = get('T2M_MAX_AVG'), TN = get('T2M_MIN_AVG'), PR = get('PRECTOTCORR'), RH = get('RH2M'), WS = get('WS2M'), SW = get('ALLSKY_SFC_SW_DWN');
    if (T.some(v => !Number.isFinite(v))) throw new Error('no climate values for this place');
    const u = k => unitOf(U[k]?.units), pmm = PR.map((v, i) => v * DAYS[i]), bio = bioclim({ tmean: T, tmax: TX, tmin: TN, prec: PR });
    const period = String(H.range || '').match(/\(([^)]+)\)/)?.[1] || String(H.range || '');
    const rowsT = [[`Mean temperature (${u('T2M')})`, T], [`Mean daily maximum (${u('T2M_MAX_AVG')})`, TX], [`Mean daily minimum (${u('T2M_MIN_AVG')})`, TN], ['Precipitation (mm)', pmm],
      [`Relative humidity (${u('RH2M')})`, RH], [`Wind speed at 2 m (${u('WS2M')})`, WS], [`Solar irradiance (${u('ALLSKY_SFC_SW_DWN')})`, SW]];
    out.innerHTML = `<p class="small">Climatology of ${esc(period)} at the nearest POWER cell (sources named by POWER: ${esc((H.sources || []).join(', '))}).</p><div class="tchart"></div>
      <table class="ttab sm"><thead><tr><th>Variable</th>${['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'].map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>
      ${rowsT.map(([l, a]) => `<tr><td>${esc(l)}</td>${a.map(v => `<td class="num">${Number.isFinite(v) ? v.toFixed(v >= 100 ? 0 : 1) : '–'}</td>`).join('')}</tr>`).join('')}</tbody></table>
      <h4>Bioclimatic variables</h4><table class="ttab sm"><tbody>${BIO_VARS.map(([k, l, un]) => `<tr><td>${k}</td><td>${l}</td><td class="num">${bio[k].toFixed(1)} ${un}</td></tr>`).join('')}</tbody></table><div class="tdl"></div>`;
    climateChart(out.querySelector('.tchart'), { tmean: T, tmax: TX, tmin: TN, precMm: pmm });
    downloadBox(out.querySelector('.tdl'), { title: 'NASA POWER climatology', note: '', get: async () => [
      { title: 'Monthly climatology', columns: [['month', 'Month'], ['t2m', `T2M (${u('T2M')})`], ['t2m_max', `T2M_MAX_AVG (${u('T2M_MAX_AVG')})`], ['t2m_min', `T2M_MIN_AVG (${u('T2M_MIN_AVG')})`], ['prec', 'Precipitation (mm)'],
        ['rh2m', `RH2M (${u('RH2M')})`], ['ws2m', `WS2M (${u('WS2M')})`], ['sw', `ALLSKY_SFC_SW_DWN (${u('ALLSKY_SFC_SW_DWN')})`]],
        rows: MONTHS.map((mo, i) => ({ month: mo, t2m: T[i], t2m_max: TX[i], t2m_min: TN[i], prec: +pmm[i].toFixed(2), rh2m: RH[i], ws2m: WS[i], sw: SW[i] })) },
      { title: 'Bioclimatic variables', columns: [['var', 'Variable'], ['label', 'Meaning'], ['value', 'Value'], ['unit', 'Unit']], rows: BIO_VARS.map(([k, l, un]) => ({ var: k, label: l, value: +bio[k].toFixed(3), unit: un })) }] });
    methods(out, {
      text: `Monthly climate normals for ${esc(period)} at ${latLon(lat, lon)} were taken from the NASA POWER climatology API (version ${esc(H.api?.version || '')}, community AG; parameters ${POWER_PARS.join(', ')}), whose meteorology comes from the MERRA-2 reanalysis (Gelaro et al., 2017). Monthly precipitation totals are mean daily precipitation (PRECTOTCORR) times the number of days in the month. The 19 bioclimatic variables were computed from monthly mean temperature (T2M), the means of the daily maximum and minimum (T2M_MAX_AVG, T2M_MIN_AVG) and precipitation with the formulas of the biovars function of the R package dismo (Hijmans et al., 2010), taking T2M as the mean temperature. The data were obtained from the POWER project of NASA Langley Research Center.`,
      keys: ['gelaro2017', 'dismo'],
      r: `# NASA POWER climatology at the point and the 19 bioclimatic variables, as in GeoBio Atlas
library(httr2)
library(dismo)
r <- request("${POWER}/point") |>
  req_url_query(parameters = "${POWER_PARS.join(',')}", community = "AG",
                longitude = ${r5(lon)}, latitude = ${r5(lat)}, format = "JSON") |>
  req_perform() |> resp_body_json()
clim <- as.data.frame(lapply(r$properties$parameter, unlist))[1:12, ]   # rows JAN ... DEC
clim$PREC_MM <- clim$PRECTOTCORR * c(31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)
clim
# dismo takes the mean temperature as (maximum + minimum) / 2; the atlas uses T2M for bio1, bio4 and the quarters
bio <- biovars(clim$PREC_MM, clim$T2M_MIN_AVG, clim$T2M_MAX_AVG)
bio`,
      py: `# NASA POWER climatology at the point and the 19 bioclimatic variables, as in GeoBio Atlas
import statistics as st
import requests

r = requests.get("${POWER}/point", params={"parameters": "${POWER_PARS.join(',')}", "community": "AG",
                 "longitude": ${r5(lon)}, "latitude": ${r5(lat)}, "format": "JSON"}, timeout=60).json()
months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"]
days = [31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
par = r["properties"]["parameter"]
t, tx, tn = ([par[k][m] for m in months] for k in ("T2M", "T2M_MAX_AVG", "T2M_MIN_AVG"))
p = [par["PRECTOTCORR"][m] * d for m, d in zip(months, days)]    # monthly totals, mm
q = lambda a: [a[i] + a[(i + 1) % 12] + a[(i + 2) % 12] for i in range(12)]   # three-month sums
pq, tq = q(p), [v / 3 for v in q(t)]
b2 = st.mean(x - y for x, y in zip(tx, tn)); b5, b6 = max(tx), min(tn); p1 = [v + 1 for v in p]
bio = {"bio1": st.mean(t), "bio2": b2, "bio3": 100 * b2 / (b5 - b6), "bio4": 100 * st.stdev(t), "bio5": b5, "bio6": b6,
       "bio7": b5 - b6, "bio8": tq[pq.index(max(pq))], "bio9": tq[pq.index(min(pq))], "bio10": max(tq), "bio11": min(tq),
       "bio12": sum(p), "bio13": max(p), "bio14": min(p), "bio15": 100 * st.stdev(p1) / st.mean(p1), "bio16": max(pq),
       "bio17": min(pq), "bio18": pq[tq.index(max(tq))], "bio19": pq[tq.index(min(tq))]}
print({k: round(v, 2) for k, v in bio.items()})`,
    });
  }).catch(err => { out.innerHTML = `<p class="issue">NASA POWER did not answer (${esc(err.message)}).</p>`; });
}

// ------------------------------------------------------------------ soil (ISRIC SoilGrids 2.0)
// Mean predictions read from ISRIC's Web Coverage Service, which returns small GeoTIFFs in EPSG:4326 within a second
// (the REST point service often takes minutes). Values are stored as integers; dividing by the conversion factor
// gives the conventional unit (ISRIC, SoilGrids FAQ: bdod 100, nitrogen 100, the others 10). Urban areas, water and
// rock have no prediction and come as 0; since every property shares that mask, a pixel counts only where pH > 0.
export const SOIL_PROPS = [['phh2o', 'pH in water', 10, 'pH'], ['soc', 'Soil organic carbon', 10, 'g/kg'], ['nitrogen', 'Total nitrogen', 100, 'g/kg'],
  ['clay', 'Clay', 10, '%'], ['sand', 'Sand', 10, '%'], ['silt', 'Silt', 10, '%'], ['bdod', 'Bulk density of the fine earth', 100, 'kg/dm³'],
  ['cec', 'Cation exchange capacity at pH 7', 10, 'cmol(c)/kg'], ['cfvo', 'Coarse fragments', 10, 'vol %'], ['ocd', 'Organic carbon density', 10, 'kg/m³']];
const DEPTHS = ['0-5cm', '5-15cm', '15-30cm', '30-60cm', '60-100cm', '100-200cm'];
// the grid of the request: one pixel of 0.0025 degrees (about 250 m) for a point; for an area, its bounding box in
// cells of 0.0025 degrees or more, at most 120 across
export function soilGrid(area) {
  if (area.kind === 'point') { const h = 0.00125; return { box: [area.lon - h, area.lat - h, area.lon + h, area.lat + h], nx: 1, ny: 1 }; }
  const [w, s, e, n] = areaBox(area), cell = Math.max(0.0025, Math.max(e - w, n - s) / 120);
  return { box: [w, s, e, n], nx: Math.max(1, Math.round((e - w) / cell)), ny: Math.max(1, Math.round((n - s) / cell)) };
}
export const wcsUrl = (prop, depth, { box: [w, s, e, n], nx, ny }) => `${WCS}?map=/map/${prop}.map&SERVICE=WCS&VERSION=2.0.1&REQUEST=GetCoverage&COVERAGEID=${prop}_${depth}_mean`
  + `&FORMAT=image/tiff&SUBSET=long(${r5(w)},${r5(e)})&SUBSET=lat(${r5(s)},${r5(n)})&SCALESIZE=long(${nx}),lat(${ny})`
  + '&SUBSETTINGCRS=http://www.opengis.net/def/crs/EPSG/0/4326&OUTPUTCRS=http://www.opengis.net/def/crs/EPSG/0/4326';

export function soilTool(body, area) {
  const g = soilGrid(area), [w, s, e, n] = g.box, cell = ((e - w) / g.nx).toFixed(4);
  body.innerHTML = `<p class="small muted">Predicted soil properties ${area.kind === 'point' ? 'at the point (the 250 m cell under it)' : `averaged over the drawn area (cells of ${cell}°)`} from SoilGrids 2.0, read from ISRIC's map service.</p><div class="tout"><p class="small muted">Reading 60 layers of SoilGrids…</p></div>`;
  const out = body.querySelector('.tout');
  (async () => {
    const GT = await loadGeoTIFF(), inside = new Uint8Array(g.nx * g.ny);
    for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
      const x = w + ((i + 0.5) * (e - w)) / g.nx, y = n - ((j + 0.5) * (n - s)) / g.ny;
      inside[j * g.nx + i] = area.kind !== 'polygon' || inRing(x, y, area.ring) ? 1 : 0;
    }
    const read = async (prop, depth) => {
      const r = await fetch(wcsUrl(prop, depth, g));
      if (!r.ok || !/tiff/.test(r.headers.get('content-type') || '')) throw new Error(`SoilGrids answered ${r.status}`);
      const img = await (await GT.fromArrayBuffer(await r.arrayBuffer())).getImage();
      // the mask of the area is laid out on the requested grid, so a raster of another size cannot be used
      if (img.getWidth() !== g.nx || img.getHeight() !== g.ny) throw new Error(`SoilGrids returned ${img.getWidth()} × ${img.getHeight()} cells instead of ${g.nx} × ${g.ny}`);
      const [band] = await img.readRasters();
      return band;
    };
    let done = 0;
    const grids = {};
    await pool(SOIL_PROPS.flatMap(([prop]) => DEPTHS.map(d => async () => {
      grids[`${prop}_${d}`] = await read(prop, d).catch(() => null);
      if (++done % 6 === 0) out.innerHTML = `<p class="small muted">Read ${done} of 60 layers…</p>`;
    })), 6);
    const rows = [];
    let cellsUsed = 0;
    for (const [prop, label, factor, unit] of SOIL_PROPS) for (const d of DEPTHS) {
      const v = grids[`${prop}_${d}`], ph = grids[`phh2o_${d}`];
      if (!v || !ph) { rows.push({ prop, label, depth: d, mean: NaN, cells: 0, unit }); continue; }
      let sum = 0, k = 0;
      for (let q = 0; q < v.length; q++) if (inside[q] && ph[q] > 0) { sum += v[q] / factor; k++; }
      if (prop === 'phh2o' && d === '0-5cm') cellsUsed = k;
      rows.push({ prop, label, depth: d, mean: k ? sum / k : NaN, cells: k, unit });
    }
    if (!rows.some(r => Number.isFinite(r.mean))) { out.innerHTML = '<p class="issue">SoilGrids has no prediction here (towns, water, ice or rock), or the service did not answer.</p>'; return; }
    const cellOf = (p, d) => rows.find(r => r.prop === p && r.depth === d);
    out.innerHTML = `<div class="tscroll"><table class="ttab sm"><thead><tr><th>Property</th>${DEPTHS.map(d => `<th class="num">${d.replace('cm', ' cm')}</th>`).join('')}</tr></thead><tbody>
      ${SOIL_PROPS.map(([p, label, , unit]) => `<tr><td>${esc(label)}<br><span class="small muted">${esc(unit)}</span></td>${DEPTHS.map(d => { const m = cellOf(p, d).mean; return `<td class="num">${Number.isFinite(m) ? m.toFixed(m >= 100 ? 0 : m >= 10 ? 1 : 2) : '–'}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>
      <p class="small muted">${area.kind === 'point' ? 'Mean prediction of the cell.' : `Mean over ${fmt(cellsUsed)} cells of the area with a prediction.`} The 5% and 95% quantiles of the predictions are layers of the same service (see the code).</p><div class="tdl"></div>`;
    downloadBox(out.querySelector('.tdl'), { title: 'SoilGrids', note: '', get: async () => [{ title: 'SoilGrids 2.0', columns: [['prop', 'Property'], ['label', 'Name'], ['depth', 'Depth'], ['mean', 'Mean'], ['unit', 'Unit'], ['cells', 'Cells']], rows: rows.map(r => ({ ...r, mean: Number.isFinite(r.mean) ? +r.mean.toFixed(4) : '' })) }] });
    const ring = area.kind === 'polygon' ? area.ring : null;
    methods(out, {
      text: `Soil properties (${SOIL_PROPS.map(p => p[1].toLowerCase()).join(', ')}) for six depth intervals from 0 to 200 cm were taken from SoilGrids 2.0 (Poggio et al., 2021) through ISRIC's Web Coverage Service, as mean predictions in EPSG:4326 ${area.kind === 'point' ? `for the cell of 0.0025° centred on ${latLon(area.lat, area.lon)}` : `on a grid of ${g.nx} × ${g.ny} cells of ${cell}° over the area, averaged over the ${fmt(cellsUsed)} cells whose centres lie in it`}. Integer values were divided by ISRIC's conversion factors (100 for bulk density and nitrogen, 10 for the other properties); cells without a prediction (towns, water and rock) were left out.`,
      keys: ['poggio2021'],
      r: `# SoilGrids 2.0 ${area.kind === 'point' ? 'at the point' : 'over the area'}, as in GeoBio Atlas
library(terra)
wcs <- function(prop, depth, stat = "mean")    # stat: "mean", "Q0.05", "Q0.5" or "Q0.95"
  paste0("${WCS}?map=/map/", prop, ".map&SERVICE=WCS&VERSION=2.0.1&REQUEST=GetCoverage",
         "&COVERAGEID=", prop, "_", depth, "_", stat, "&FORMAT=image/tiff",
         "&SUBSET=long(${r5(w)},${r5(e)})&SUBSET=lat(${r5(s)},${r5(n)})&SCALESIZE=long(${g.nx}),lat(${g.ny})",
         "&SUBSETTINGCRS=http://www.opengis.net/def/crs/EPSG/0/4326&OUTPUTCRS=http://www.opengis.net/def/crs/EPSG/0/4326")
props <- c(${SOIL_PROPS.map(p => `${p[0]} = ${p[2]}`).join(', ')})   # conversion factors
depths <- c(${DEPTHS.map(d => `"${d}"`).join(', ')})
${ring ? `area <- vect(matrix(c(${ring.map(q => `${r5(q[0])}, ${r5(q[1])}`).join(', ')}), ncol = 2, byrow = TRUE), type = "polygons", crs = "EPSG:4326")
` : ''}get <- function(url) { f <- tempfile(fileext = ".tif"); download.file(url, f, mode = "wb", quiet = TRUE); rast(f) }
res <- expand.grid(property = names(props), depth = depths, stringsAsFactors = FALSE)
res$mean <- NA
for (d in depths) {
  ph <- get(wcs("phh2o", d))                    # cells without a prediction (towns, water, rock) are 0 in every layer
  for (p in names(props)) {
    v <- get(wcs(p, d))
    v[ph <= 0] <- NA
${ring ? '    v <- mask(v, area, touches = FALSE)              # cells whose centre lies in the area\n' : ''}    res$mean[res$property == p & res$depth == d] <- global(v, "mean", na.rm = TRUE)[1, 1] / props[[p]]
  }
}
res`,
      py: `# SoilGrids 2.0 ${area.kind === 'point' ? 'at the point' : 'over the area'}, as in GeoBio Atlas
import numpy as np
import requests
from rasterio.io import MemoryFile
${ring ? 'from rasterio.features import geometry_mask\n' : ''}
def wcs(prop, depth, stat="mean"):                # stat: "mean", "Q0.05", "Q0.5" or "Q0.95"
    return ("${WCS}?map=/map/" + prop + ".map&SERVICE=WCS&VERSION=2.0.1&REQUEST=GetCoverage"
            "&COVERAGEID=" + prop + "_" + depth + "_" + stat + "&FORMAT=image/tiff"
            "&SUBSET=long(${r5(w)},${r5(e)})&SUBSET=lat(${r5(s)},${r5(n)})&SCALESIZE=long(${g.nx}),lat(${g.ny})"
            "&SUBSETTINGCRS=http://www.opengis.net/def/crs/EPSG/0/4326&OUTPUTCRS=http://www.opengis.net/def/crs/EPSG/0/4326")

def read(url):                                     # the GeoTIFF of one layer: values and grid
    with MemoryFile(requests.get(url, timeout=120).content) as mem, mem.open() as src:
        return src.read(1).astype(float), src.transform

props = {${SOIL_PROPS.map(p => `"${p[0]}": ${p[2]}`).join(', ')}}   # conversion factors
depths = [${DEPTHS.map(d => `"${d}"`).join(', ')}]
${ring ? `area = {"type": "Polygon", "coordinates": [${JSON.stringify(ring.map(q => q.map(r5)))}]}
` : ''}for depth in depths:
    ph, transform = read(wcs("phh2o", depth))
    ok = ph > 0                                    # cells with a prediction
${ring ? '    ok &= geometry_mask([area], out_shape=ok.shape, transform=transform, invert=True)\n' : ''}    for prop, factor in props.items():
        v, _ = read(wcs(prop, depth))
        print(depth, prop, round(float(v[ok].mean() / factor), 3) if ok.any() else None)`,
    });
  })().catch(err => { out.innerHTML = `<p class="issue">SoilGrids could not be read (${esc(err.message)}).</p>`; });
}

// ------------------------------------------------------------------ niche comparison
// Two areas: ecoregions (from the place grid) or drawn polygons. Climate cells: NASA POWER climatology on its grid of
// 0.5° latitude × 0.625° longitude, requested in boxes of 2–10 degrees, one parameter per request (four in all).
export const nicheState = { A: null, B: null, listeners: new Set() };
export function setNicheArea(slot, area) {
  // drawn areas are named by their slot, so that two of them can be told apart
  nicheState[slot] = area && area.kind === 'polygon' ? { ...area, name: `Drawn area ${slot}` } : area;
  nicheState.listeners.forEach(f => f());
}

// Boxes of 2–10 degrees that cover [w, s, e, n] (no crossing of the antimeridian).
function powerBoxes([w, s, e, n]) {
  const out = [], span = (a, b, lim) => { if (b - a < 2) { const c = (a + b) / 2; a = Math.max(-lim, c - 1); b = Math.min(lim, a + 2); a = b - 2; } return [a, b]; };
  [w, e] = span(w, e, 180); [s, n] = span(s, n, 90);
  const nx = Math.ceil((e - w) / 10), ny = Math.ceil((n - s) / 10), dx = (e - w) / nx, dy = (n - s) / ny;
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const [a, b] = span(w + i * dx, w + (i + 1) * dx, 180), [c, d] = span(s + j * dy, s + (j + 1) * dy, 90);
    out.push([a, c, b, d]);
  }
  return out;
}
// eco: { grid (Uint16Array 1800 x 3600 at 0.1°, value = ecoregion index + 1) } for ecoregion areas.
async function areaCells(area, eco, signal, onProgress) {
  const box = areaBox(area);
  const boxes = box[0] > box[2] ? [...powerBoxes([box[0], box[1], 180, box[3]]), ...powerBoxes([-180, box[1], box[2], box[3]])] : powerBoxes(box);
  if (boxes.length > 40) throw new Error(`${area.name} is too large for this tool (it needs more than 40 boxes of 10 × 10 degrees of NASA POWER); choose or draw a smaller area`);
  const cells = new Map(), pars = ['T2M', 'T2M_MAX_AVG', 'T2M_MIN_AVG', 'PRECTOTCORR'];
  const tasks = boxes.flatMap(b => pars.map(p => async () => {
    const { json } = await getJson(`${POWER}/regional?latitude-min=${b[1]}&latitude-max=${b[3]}&longitude-min=${b[0]}&longitude-max=${b[2]}&parameters=${p}&community=AG&format=JSON`, { signal, timeout: 120000 });
    for (const f of json.features || []) {
      const [x, y] = f.geometry.coordinates, k = `${x},${y}`;
      const inside = area.kind === 'polygon' ? inRing(x, y, area.ring) : area.kind === 'ecoregion' ? eco.at(x, y) === area.index + 1 : true;
      if (!inside) continue;
      const c = cells.get(k) || cells.set(k, { lon: x, lat: y }).get(k);
      c[p] = MONTHS.map(mo => f.properties.parameter[p][mo]);
    }
  }));
  await pool(tasks, 3, onProgress);
  const rows = [];
  for (const c of cells.values()) {
    if (!pars.every(p => c[p] && c[p].every(v => Number.isFinite(v) && v > -998))) continue;
    const b = bioclim({ tmean: c.T2M, tmax: c.T2M_MAX_AVG, tmin: c.T2M_MIN_AVG, prec: c.PRECTOTCORR });
    rows.push({ lon: c.lon, lat: c.lat, ...b });
  }
  return { rows, requests: tasks.length };
}

export async function nicheReport(el, { A: A0, B: B0, eco, back }) {
  const same = A0.name === B0.name, A = same ? { ...A0, name: `${A0.name} (A)` } : A0, B = same ? { ...B0, name: `${B0.name} (B)` } : B0;
  el.innerHTML = `${back ? '<button class="back" type="button">← Back</button>' : ''}<p class="eyebrow">Climatic niche of two areas</p><h2 class="ph">${esc(A.name)} and ${esc(B.name)}</h2>
    <p class="small muted">Climate cells of NASA POWER (0.5° × 0.625°) in each area, 19 bioclimatic variables, a principal component analysis of both areas together, and the overlap of their densities in the plane of the first two components.</p><div class="tout"><p class="small muted">Asking NASA POWER for the climate of both areas…</p></div>`;
  const out = el.querySelector('.tout'), ctl = new AbortController();
  el.querySelector('.back')?.addEventListener('click', () => { ctl.abort(); back?.(); });
  let doneA = 0, doneB = 0;
  // the panel shows something else once this output has been replaced: then stop asking the service
  const gone = () => !out.isConnected;
  const prog = () => {
    if (gone()) { ctl.abort(); return; }
    out.innerHTML = `<p class="small muted">Climate requests: ${doneA + doneB} done…</p>`;
  };
  try {
    const [ca, cb] = await Promise.all([areaCells(A, eco, ctl.signal, n => { doneA = n; prog(); }), areaCells(B, eco, ctl.signal, n => { doneB = n; prog(); })]);
    if (gone()) return () => {};
    for (const [ar, c] of [[A, ca], [B, cb]]) if (c.rows.length < 10) throw new Error(`${ar.name} holds only ${c.rows.length} climate cells of NASA POWER; choose or draw a larger area (at least 10 cells, about 30,000 km²)`);
    const vars = BIO_VARS.map(v => v[0]), toRow = r => vars.map(k => r[k]);
    out.innerHTML = '<p class="small muted">Computing the PCA, densities and permutation test…</p>';
    const REPS = 999, res = await compareNichesAsync(ca.rows.map(toRow), cb.rows.map(toRow), { R: 100, reps: REPS, signal: ctl.signal,
      onProgress: k => { if (gone()) ctl.abort(); else out.innerHTML = `<p class="small muted">Permutation test: ${fmt(k)} of ${fmt(REPS)}…</p>`; } });
    if (gone()) return () => {};
    const P = res.pca, ex = P.explained, keptVars = P.keep.map(j => BIO_VARS[j]);
    const meanOf = (rows, k) => rows.reduce((s, r) => s + r[k], 0) / rows.length;
    out.innerHTML = `<div class="tiles"><div class="tile"><b>${res.D.toFixed(3)}</b><span>Schoener's D (0 no overlap, 1 identical)</span></div><div class="tile"><b>${res.I.toFixed(3)}</b><span>Hellinger's I</span></div></div>
      <p class="small">Equivalency test, ${fmt(REPS)} permutations of the cells between the areas: the observed D is ${res.pLower <= 0.05 ? '<b>lower</b>' : 'not lower'} than expected if both areas drew from one climate (p = ${res.pLower.toFixed(3)}; mean permuted D ${(res.perm.reduce((s, x) => s + x, 0) / res.perm.length).toFixed(3)}). Cells: ${fmt(res.n[0])} in ${esc(A.name)}, ${fmt(res.n[1])} in ${esc(B.name)}.</p>
      <figure class="nfig"><div class="nplot"><canvas class="nimg" width="100" height="100" aria-label="Densities of the two areas in climate space"></canvas><span class="nax x">PC1 (${(100 * ex[0]).toFixed(1)}%)</span><span class="nax y">PC2 (${(100 * ex[1]).toFixed(1)}%)</span></div>
      <figcaption class="lleg"><span><i style="background:#2d8a3e"></i>${esc(A.name)}</span><span><i style="background:#e07404"></i>${esc(B.name)}</span><span>darker where both</span></figcaption></figure>
      <table class="ttab sm"><thead><tr><th>Variable</th><th>PC1</th><th>PC2</th><th>${esc(A.name)}</th><th>${esc(B.name)}</th></tr></thead><tbody>
      ${keptVars.map(([k, l, u], r) => `<tr><td>${k} <span class="small muted">${esc(l)}</span></td><td class="num">${P.loadings[r][0].toFixed(2)}</td><td class="num">${P.loadings[r][1].toFixed(2)}</td><td class="num">${meanOf(ca.rows, k).toFixed(1)}</td><td class="num">${meanOf(cb.rows, k).toFixed(1)}</td></tr>`).join('')}</tbody></table>
      <p class="small muted">PC columns: correlation of each variable with the component; area columns: mean over the cells (${keptVars.map(v => v[2]).filter((u, i, a) => a.indexOf(u) === i).join(', ')}).</p><div class="tdl"></div>`;
    densityImage(out.querySelector('.nimg'), res.dA, res.dB);
    const cols = [['slot', 'Slot'], ['area', 'Area'], ['lon', 'Longitude'], ['lat', 'Latitude'], ...BIO_VARS.map(([k, l, u]) => [k, `${k} (${u})`]), ['pc1', 'PC1'], ['pc2', 'PC2']];
    const withPc = (rows, off, slot, name) => rows.map((r, i) => ({ slot, area: name, ...Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(4) : v])), pc1: +P.scores[off + i][0].toFixed(4), pc2: +P.scores[off + i][1].toFixed(4) }));
    const cellRows = [...withPc(ca.rows, 0, 'A', A.name), ...withPc(cb.rows, ca.rows.length, 'B', B.name)];
    downloadBox(out.querySelector('.tdl'), { title: `climate niche ${A.name} and ${B.name}`, note: 'The climate cells of both areas with their variables and PC scores; the R and Python code below read this file (save it as CSV).', get: async () => [
      { title: 'Climate cells', columns: cols, rows: cellRows },
      { title: 'Results', columns: [['measure', 'Measure'], ['value', 'Value']], rows: [{ measure: "Schoener's D", value: +res.D.toFixed(4) }, { measure: "Hellinger's I", value: +res.I.toFixed(4) }, { measure: 'Equivalency test p (D lower than permuted)', value: +res.pLower.toFixed(4) }, { measure: 'PC1 variance explained', value: +ex[0].toFixed(4) }, { measure: 'PC2 variance explained', value: +ex[1].toFixed(4) }] }] });
    methods(out, {
      text: `The climatic niches of ${esc(areaText(A))} and ${esc(areaText(B))} were compared in environmental space following Broennimann et al. (2011). Long-term monthly mean temperature, means of the daily maximum and minimum temperature, and precipitation (NASA POWER climatology, parameters T2M, T2M_MAX_AVG, T2M_MIN_AVG and PRECTOTCORR, grid of 0.5° × 0.625°) were taken for the grid cells whose centres lie in each area (${fmt(res.n[0])} and ${fmt(res.n[1])} cells), and the 19 bioclimatic variables were computed from them with the formulas of the biovars function of the R package dismo (Hijmans et al., 2010); ${keptVars.length === BIO_VARS.length ? 'all 19 vary among the cells and entered' : `the ${keptVars.length} that vary among the cells (${keptVars.map(v => v[0]).join(', ')}) entered`} a principal component analysis of the correlation matrix of all cells together, whose first two axes explain ${(100 * ex[0]).toFixed(1)}% and ${(100 * ex[1]).toFixed(1)}% of the variance. The scores of each area were binned on a 100 × 100 grid over the range of the scores of both areas, extended by 5% on each side, and smoothed with a Gaussian kernel (bandwidth by Scott's rule), and overlap was measured with Schoener's D (Schoener, 1968) and Hellinger's I (Warren et al., 2008). Niche equivalency was tested by reallocating the cells between the two areas at random 999 times, keeping their sizes (one-sided test that the observed D is lower than the permuted values). The R package ecospat implements this framework with its own density estimation (Di Cola et al., 2017).`,
      keys: ['broennimann2011', 'dismo', 'warren2008', 'schoener1968', 'dicola2017'],
      r: `# Climate niche of two areas: the computation of GeoBio Atlas in base R, from the CSV file downloaded above
# (saved as climate_cells.csv); then, if installed, the same comparison with ecospat.
cells <- read.csv("climate_cells.csv", check.names = FALSE)
names(cells)[1] <- "list"                          # the file begins with a byte-order mark
cells <- cells[cells$list == "Climate cells", ]
X <- as.matrix(cells[, grep("^bio", names(cells))])
X <- X[, apply(X, 2, sd) > 1e-12, drop = FALSE]    # variables that vary
e <- eigen(cor(X), symmetric = TRUE)               # correlation PCA
V <- e$vectors[, 1:2]
V <- sweep(V, 2, sign(V[cbind(apply(abs(V), 2, which.max), 1:2)]), "*")   # largest loading positive
S <- scale(X) %*% V
a <- cells$Slot == "A"
pad <- 0.05 * (apply(S, 2, max) - apply(S, 2, min))
lo <- apply(S, 2, min) - pad; hi <- apply(S, 2, max) + pad
dens <- function(P, R = 100) {                     # binned Gaussian kernel density on an R x R grid
  d <- (hi - lo) / R
  i <- pmin(pmax(floor((P[, 1] - lo[1]) / d[1]), 0), R - 1) + 1
  j <- pmin(pmax(floor((P[, 2] - lo[2]) / d[2]), 0), R - 1) + 1
  g <- matrix(0, R, R)                             # rows: PC2, columns: PC1
  for (k in seq_along(i)) g[j[k], i[k]] <- g[j[k], i[k]] + 1
  h <- apply(P, 2, sd) * nrow(P)^(-1 / 6)          # Scott's rule
  smooth <- function(v, hh, step) {                # kernel cut at four bandwidths, zero outside the grid
    w <- max(1, ceiling(4 * hh / step)); k <- exp(-0.5 * ((-w:w) * step / hh)^2)
    c(stats::filter(c(rep(0, w), v, rep(0, w)), k, sides = 2))[(w + 1):(w + length(v))]
  }
  g <- t(apply(g, 1, smooth, h[1], d[1]))
  g <- apply(g, 2, smooth, h[2], d[2])
  g / sum(g)
}
overlap <- function(z1, z2) c(D = 1 - 0.5 * sum(abs(z1 - z2)), I = 1 - 0.5 * sum((sqrt(z1) - sqrt(z2))^2))
obs <- overlap(dens(S[a, ]), dens(S[!a, ]))
obs
# equivalency test: cells shared out at random, sizes kept (999 times, about a minute); R draws other random
# numbers than the browser, so p can differ from the atlas by one or two hundredths
set.seed(20261229)
Dperm <- replicate(999, { s <- sample(nrow(S), sum(a)); overlap(dens(S[s, ]), dens(S[-s, ]))[["D"]] })
(sum(Dperm <= obs[["D"]]) + 1) / 1000              # p that D is lower than by chance
if (requireNamespace("ecospat", quietly = TRUE)) {
  # ecospat estimates the densities with its own kernel and keeps each area's cells as its background in the
  # test, so its D, I and p can differ from those above
  z1 <- ecospat::ecospat.grid.clim.dyn(glob = S, glob1 = S[a, ], sp = S[a, ], R = 100)
  z2 <- ecospat::ecospat.grid.clim.dyn(glob = S, glob1 = S[!a, ], sp = S[!a, ], R = 100)
  print(ecospat::ecospat.niche.overlap(z1, z2, cor = FALSE))
}`,
      py: `# Climate niche of two areas: the computation of GeoBio Atlas in NumPy, from the CSV file downloaded above
# (saved as climate_cells.csv). Reproduces D and I; the permutation test is left out.
import numpy as np
import pandas as pd

cells = pd.read_csv("climate_cells.csv", encoding="utf-8-sig")
cells = cells[cells["list"] == "Climate cells"]
X = cells[[c for c in cells.columns if c.startswith("bio")]].to_numpy(float)
X = X[:, X.std(0, ddof=1) > 1e-12]
Z = (X - X.mean(0)) / X.std(0, ddof=1)
vals, vecs = np.linalg.eigh(np.cov(Z, rowvar=False))      # correlation PCA
order = np.argsort(vals)[::-1]
vecs = vecs[:, order[:2]]
vecs *= np.sign(vecs[np.abs(vecs).argmax(0), [0, 1]])      # largest loading positive
S = Z @ vecs
a = (cells["Slot"] == "A").to_numpy()
pad = 0.05 * (S.max(0) - S.min(0))
lo, hi = S.min(0) - pad, S.max(0) + pad

def density(P, R=100):
    d = (hi - lo) / R
    ij = np.clip(np.floor((P - lo) / d).astype(int), 0, R - 1)
    g = np.zeros((R, R))
    np.add.at(g, (ij[:, 1], ij[:, 0]), 1)
    h = P.std(0, ddof=1) * len(P) ** (-1 / 6)                # Scott's rule
    for axis, (hh, step) in ((1, (h[0], d[0])), (0, (h[1], d[1]))):
        w = max(1, int(np.ceil(4 * hh / step)))               # kernel cut at four bandwidths
        k = np.exp(-0.5 * (np.arange(-w, w + 1) * step / hh) ** 2)
        g = np.apply_along_axis(lambda v: np.convolve(v, k)[w:w + R], axis, g)   # zero outside the grid
    return g / g.sum()

z1, z2 = density(S[a]), density(S[~a])
D = 1 - 0.5 * np.abs(z1 - z2).sum()
I = 1 - 0.5 * ((np.sqrt(z1) - np.sqrt(z2)) ** 2).sum()
print("D", round(D, 4), "I", round(I, 4))`,
    });
  } catch (err) { if (!gone()) out.innerHTML = `<p class="issue">${esc(err.message)}</p>`; }
  return () => ctl.abort();
}
