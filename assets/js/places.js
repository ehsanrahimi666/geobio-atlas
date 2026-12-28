// Places that the catalogue entries name, and what lies at any point of the map: country, state or province,
// landform, sea, ecoregion and botanical area. Files under data/places, written by scripts/build_places.py.
import { getGz, getJSON } from './core.js?v=c99f260c44';

const KIND_LABEL = { country: 'Country', state: 'State or province', physical: 'Landform or region', marine: 'Sea or bay', ecoregion: 'Ecoregion' };
export const kindLabel = k => KIND_LABEL[k] || k;
// Flags of a place membership (data/places/places.json, "flags")
export const F = { title: 1, description: 2, datacite: 4, coords: 8, named: 7 };

let placesP = null, membersP = null, outlinesP = null;
const tiles = new Map();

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

// What lies at a point: { country, state, physical: [...], marine: [...] } as place rows, and the ecoregion and
// botanical area as table rows, read from the 0.05-degree grid (one tile of 10 degrees per request).
export async function placesAt(lon, lat) {
  const P = await loadPlaces(), T = P.tile, R = P.res, n = Math.round(T / R);
  const x = Math.min(359.999999, Math.max(0, lon + 180)), y = Math.min(179.999999, Math.max(0, 90 - lat));
  const tx = Math.floor(x / T), ty = Math.floor(y / T), key = `${tx}_${ty}`;
  const empty = { country: null, state: null, physical: [], marine: [], eco: null, botanical: null };
  if (!P.tileSet.has(key)) return empty;
  if (!tiles.has(key)) tiles.set(key, getGz(`data/places/tiles/${key}.bin.gz`).then(b => new Uint16Array(b)));
  const g = await tiles.get(key), c = Math.min(n - 1, Math.floor((x - tx * T) / R + 1e-9)), r = Math.min(n - 1, Math.floor((y - ty * T) / R + 1e-9));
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
    eco: e ? { id: P.eco[e - 1][0], name: P.eco[e - 1][1], biome: P.eco[e - 1][2], realm: P.eco[e - 1][3], nnh: P.eco[e - 1][4] } : null,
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
