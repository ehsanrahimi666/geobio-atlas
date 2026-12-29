// Places that the catalogue entries name, and what lies at any point of the map: country, state or province,
// landform, sea, ecoregion and botanical area. Files under data/places, written by scripts/build_places.py.
import { getGz, getJSON } from './core.js?v=ba8c7c8315';

const KIND_LABEL = { country: 'Country', state: 'State or province', physical: 'Landform or region', marine: 'Sea or bay', ecoregion: 'Ecoregion' };
export const kindLabel = k => KIND_LABEL[k] || k;
// Flags of a place membership (data/places/places.json, "flags")
export const F = { title: 1, description: 2, datacite: 4, coords: 8, named: 7 };

let placesP = null, membersP = null, outlinesP = null, ecoGridP = null, townsP = null;
const tiles = new Map(), tileDone = new Map();

// Biomes of RESOLVE Ecoregions 2017 (BIOME_NUM, BIOME_NAME and COLOR_BIO of Ecoregions2017.shp).
export const BIOMES = [
  [1, 'Tropical and subtropical moist broadleaf forests', '#38A700'], [2, 'Tropical and subtropical dry broadleaf forests', '#CCCD65'],
  [3, 'Tropical and subtropical coniferous forests', '#88CE66'], [4, 'Temperate broadleaf and mixed forests', '#00734C'],
  [5, 'Temperate conifer forests', '#458970'], [6, 'Boreal forests and taiga', '#7AB6F5'],
  [7, 'Tropical and subtropical grasslands, savannas and shrublands', '#FEAA01'], [8, 'Temperate grasslands, savannas and shrublands', '#FEFF73'],
  [9, 'Flooded grasslands and savannas', '#BEE7FF'], [10, 'Montane grasslands and shrublands', '#D6C39D'], [11, 'Tundra', '#9ED7C2'],
  [12, 'Mediterranean forests, woodlands and scrub', '#FE0000'], [13, 'Deserts and xeric shrublands', '#CC6767'], [14, 'Mangroves', '#FE01C4'],
];

export function loadPlaces() {
  if (!placesP) placesP = getJSON('data/places/places.json').then(j => {
    const f = Object.fromEntries(j.fields.map((k, i) => [k, i]));
    const rows = j.places.map((r, i) => ({ i, key: r[f.key], name: r[f.name], kind: r[f.kind], country: r[f.country], lon: r[f.label_lon], lat: r[f.label_lat],
      bbox: [r[f.west], r[f.south], r[f.east], r[f.north]], parents: r[f.parents], named: r[f.named], located: r[f.located], eco: r[f.eco_ids] }));
    const byKey = new Map(rows.map(r => [r.key, r]));
    const byA3 = new Map(rows.filter(r => r.kind === 'country').map(r => [r.country, r]));
    return { rows, byKey, byA3, eco: j.eco, tdwg: j.tdwg, tileSet: new Set(j.tiles), res: j.res, tile: j.tile, layers: j.layers };
  });
  return placesP;
}

// Members of all places: off[p] .. off[p + 1] index vals, each value entry * 16 + flags (sorted by entry).
export function loadMembers() {
  if (!membersP) membersP = Promise.all([loadPlaces(), getGz('data/places/members.bin.gz')]).then(([P, buf]) => {
    const b = new Uint8Array(buf), n = P.rows.length, off = new Uint32Array(n + 1), out = [];
    let pos = 0;
    for (let p = 0; p < n; p++) {
      const cnt = b[pos] | (b[pos + 1] << 8) | (b[pos + 2] << 16) | (b[pos + 3] << 24);
      pos += 4;
      off[p] = out.length;
      let prev = 0;
      for (let k = 0; k < cnt; k++) {
        let v = 0, shift = 0, c;
        do { c = b[pos++]; v += (c & 0x7f) * 2 ** shift; shift += 7; } while (c & 0x80);
        prev += v;
        out.push(prev);
      }
    }
    off[n] = out.length;
    return { off, vals: Uint32Array.from(out) };
  });
  return membersP;
}

// Entries of place p whose flags match (any of the bits in flags), in a mask if given, leaving out those that skip()
// rejects (for example entries already placed on the map by their coordinates).
export function entriesOf(M, p, { flags = F.named, mask = null, skip = null } = {}) {
  const out = [];
  for (let k = M.off[p]; k < M.off[p + 1]; k++) {
    const v = M.vals[k], e = Math.floor(v / 16);
    if (!(v & flags) || (mask && !mask[e]) || (skip && skip(e))) continue;
    out.push(e);
  }
  return out;
}

export function countOf(M, p, opts) { return entriesOf(M, p, opts).length; }

// Places named by one entry: [{p, flags}] (an inverse index, made once).
let inverse = null;
export function placesOfEntry(M, e) {
  if (!inverse) {
    inverse = new Map();
    for (let p = 0; p + 1 < M.off.length; p++) for (let k = M.off[p]; k < M.off[p + 1]; k++) {
      const v = M.vals[k], id = Math.floor(v / 16), a = inverse.get(id);
      if (a) a.push([p, v & 15]); else inverse.set(id, [[p, v & 15]]);
    }
  }
  return (inverse.get(e) || []).map(([p, flags]) => ({ p, flags }));
}

// The place tile of 10 degrees (all six layers of 200 x 200 cells). With peek, returns the tile if loaded, 'pending'
// while it loads (and starts loading it), or null where no tile exists (open sea); otherwise a promise.
export function placeTile(key, peek = false) {
  const load = () => {
    if (!tiles.has(key)) tiles.set(key, getGz(`data/places/tiles/${key}.bin.gz`).then(b => { const t = new Uint16Array(b); tileDone.set(key, t); return t; }));
    return tiles.get(key);
  };
  if (!placesP) return peek ? 'pending' : loadPlaces().then(() => placeTile(key));
  if (!peek) return loadPlaces().then(P => (P.tileSet.has(key) ? load() : null));
  if (tileDone.has(key)) return tileDone.get(key);
  loadPlaces().then(P => { if (P.tileSet.has(key)) load(); else tileDone.set(key, null); });
  return 'pending';
}

// Ecoregion of every 0.1-degree cell (1800 rows from the north, 3600 columns from 180 W): index + 1 into P.eco, 0 none.
export function loadEcoGrid() {
  if (!ecoGridP) ecoGridP = getGz('data/places/eco01.bin.gz').then(b => new Uint16Array(b));
  return ecoGridP;
}
export const ecoAt = (grid, lon, lat) => {
  const x = lon + 180, y = 90 - lat;
  return x < 0 || x >= 360 || y < 0 || y >= 180 ? 0 : grid[Math.floor(y * 10) * 3600 + Math.floor(x * 10)];
};
export function ecoInfo(P, v) {
  const r = v ? P.eco[v - 1] : null;
  return r ? { index: v - 1, id: r[0], name: r[1], biome: r[2], realm: r[3], nnh: r[4], color: r[5] } : null;
}
// Bounding box of an ecoregion on the 0.1-degree grid, [w, s, e, n] with w > e when it crosses the antimeridian, and
// its number of cells; null if it has no cell.
const ecoBoxes = new Map();
export function ecoBox(grid, index) {
  if (ecoBoxes.has(index)) return ecoBoxes.get(index);
  const v = index + 1, cols = new Uint8Array(3600);
  let s = 1800, n = -1, cells = 0;
  for (let r = 0; r < 1800; r++) {
    const o = r * 3600;
    for (let c = 0; c < 3600; c++) if (grid[o + c] === v) { cols[c] = 1; cells++; if (r < s) s = r; if (r > n) n = r; }
  }
  if (!cells) { ecoBoxes.set(index, null); return null; }
  // the widest run of empty columns, taken round the world, lies outside the box
  let best = 0, bestEnd = -1, run = 0;
  for (let k = 0; k < 7200; k++) { if (!cols[k % 3600]) { run++; if (run > best) { best = Math.min(run, 3600); bestEnd = k; } } else run = 0; }
  const east = ((bestEnd - best + 1) % 3600 + 3600) % 3600, west = (bestEnd + 1) % 3600;   // first empty column, column after the run
  const box = [-180 + west / 10, 90 - (n + 1) / 10, -180 + east / 10, 90 - s / 10, cells];
  if (box[2] === -180) box[2] = 180;
  ecoBoxes.set(index, box);
  return box;
}

// Towns of Natural Earth (populated places, 1:10 million): [name, ascii, division, country, population, lon, lat].
export function loadTowns() {
  if (!townsP) townsP = getGz('data/places/towns.json.gz', true).then(j => j.towns);
  return townsP;
}
// Nearest town within maxKm (great-circle distance), or null.
export async function nearestTown(lon, lat, maxKm = 60) {
  const T = await loadTowns(), rad = Math.PI / 180;
  let best = null, bd = Infinity;
  for (const t of T) {
    const dl = (t[5] - lon) * rad, p1 = lat * rad, p2 = t[6] * rad;
    const a = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2, d = 12742 * Math.asin(Math.min(1, Math.sqrt(a)));
    if (d < bd) { bd = d; best = t; }
  }
  return best && bd <= maxKm ? { name: best[0], ascii: best[1], division: best[2], country: best[3], population: best[4], lon: best[5], lat: best[6], common: best[7] === 1, km: bd } : null;
}

// What lies at a point: { country, state, physical: [...], marine: [...] } as place rows, and the ecoregion and
// botanical area as table rows, read from the 0.05-degree grid (one tile of 10 degrees per request).
export async function placesAt(lon, lat) {
  const P = await loadPlaces(), T = P.tile, R = P.res, n = Math.round(T / R);
  const x = Math.min(359.999999, Math.max(0, lon + 180)), y = Math.min(179.999999, Math.max(0, 90 - lat));
  const tx = Math.floor(x / T), ty = Math.floor(y / T), key = `${tx}_${ty}`;
  const empty = { country: null, state: null, physical: [], marine: [], eco: null, botanical: null };
  if (!P.tileSet.has(key)) return empty;
  const g = await placeTile(key), c = Math.min(n - 1, Math.floor((x - tx * T) / R + 1e-9)), r = Math.min(n - 1, Math.floor((y - ty * T) / R + 1e-9));
  const at = layer => g[layer * n * n + r * n + c];
  const row = v => (v ? P.rows[v - 1] : null);
  const withParents = v => {
    if (!v) return [];
    const p = P.rows[v - 1], out = [p];
    for (const q of p.parents || []) out.push(P.rows[q]);
    return out;
  };
  const e = at(4), b = at(5);
  return { country: row(at(0)), state: row(at(1)), physical: withParents(at(2)), marine: withParents(at(3)),
    eco: ecoInfo(P, e),
    botanical: b ? { code: P.tdwg[b - 1][0], name: P.tdwg[b - 1][1] } : null };
}

// Simplified outlines (data/places/outlines.json.gz): rings as [lat, lon] pairs, for highlighting a place.
export function outlineOf(key) {
  if (!outlinesP) outlinesP = getGz('data/places/outlines.json.gz', true);
  return outlinesP.then(o => (o[key] || []).map(ring => {
    const out = [];
    let x = 0, y = 0;
    for (let k = 0; k < ring.length; k += 2) { x += ring[k]; y += ring[k + 1]; out.push([y / 100, x / 100]); }
    return out;
  }));
}

// Places whose ecoregion group or single ecoregion holds a given ecoregion id (named by entries).
export function ecoPlaces(P, ecoId) {
  return P.rows.filter(r => r.kind === 'ecoregion' && (r.eco || []).includes(ecoId));
}
