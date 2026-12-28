// GeoBio Atlas core: data loading, the static search index, record decoding and the live services
// (GBIF, iNaturalist and DataCite APIs, called from the browser).

export const ROOT = new URL('../../', import.meta.url).href;
// Build stamp (scripts/stamp_version.py): data and code URLs carry it, so a browser never mixes files of two builds.
export const VERSION = '31c82d1269';
const cache = new Map();

export const fmt = n => Number(n || 0).toLocaleString('en-US');
export const cap = s => (s ? s[0].toUpperCase() + s.slice(1) : '');
// Links from the catalogues are used only when they are web addresses.
export const safeUrl = u => (/^https?:\/\//i.test(String(u || '')) ? String(u) : 'about:blank');
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function fetchOk(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url.replace(ROOT, '').replace(/\?v=\w+$/, '')}: HTTP ${r.status}`);
  return r;
}

export function getText(path) {
  const key = 'txt:' + path;
  if (!cache.has(key)) cache.set(key, fetchOk(`${ROOT}${path}?v=${VERSION}`).then(r => r.text()));
  return cache.get(key);
}

export function getJSON(path) {
  if (!cache.has(path)) cache.set(path, fetchOk(`${ROOT}${path}?v=${VERSION}`).then(r => r.json()));
  return cache.get(path);
}

// Files ending .gz are stored compressed; a server may already have decompressed them in transit,
// so the gzip signature decides whether to inflate.
export function getGz(path, asJson = false) {
  const key = 'gz:' + path;
  if (!cache.has(key)) {
    cache.set(key, fetchOk(`${ROOT}${path}?v=${VERSION}`).then(r => r.arrayBuffer()).then(async buf => {
      const b = new Uint8Array(buf);
      if (b[0] === 0x1f && b[1] === 0x8b) {
        buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
      }
      return asJson ? JSON.parse(new TextDecoder().decode(buf)) : buf;
    }));
  }
  return cache.get(key);
}

// Tokenizer, plural folding and hash: these mirror tokens(), stem() and fnv() in scripts/build_search_index.py.
export function stem(t) {
  if (t.length > 4 && t.endsWith('ies')) return t.slice(0, -3) + 'y';
  if (t.length > 4 && (t.endsWith('ches') || t.endsWith('shes') || t.endsWith('sses') || t.endsWith('xes'))) return t.slice(0, -2);
  if (t.length > 3 && t.endsWith('s') && !(t.endsWith('ss') || t.endsWith('us') || t.endsWith('is'))) return t.slice(0, -1);
  return t;
}

export function tokens(text, stop) {
  const s = String(text).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  const out = [];
  for (const t of s.match(/[a-z0-9]+/g) || []) {
    if (t.length < 2 || stop.has(t) || (/^\d+$/.test(t) && t.length !== 4)) continue;
    out.push(stem(t));
  }
  return out;
}

export function fnv(t) {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(t)) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return h >>> 0;
}

function decode(b64) {
  if (!b64) return [];
  const bin = atob(b64), out = [];
  let v = 0, shift = 0, prev = 0;
  for (let i = 0; i < bin.length; i++) {
    const c = bin.charCodeAt(i);
    v |= (c & 0x7f) << shift;
    if (c & 0x80) shift += 7;
    else { prev += v; out.push(prev); v = 0; shift = 0; }
  }
  return out;
}

const bits = (mask, names) => names.filter((_, k) => mask & (1 << k));
export const DECADES = ['before 1990', '1990–1999', '2000–2009', '2010–2019', '2020 onwards', 'year not given or implausible'];
function decade(code) {
  if (!code) return 5;
  const y = code + 1899;
  return y < 1990 ? 0 : y < 2000 ? 1 : y < 2010 ? 2 : y < 2020 ? 3 : 4;
}

export class Index {
  async init() {
    if (this.ready) return this.ready;
    this.ready = (async () => {
      const m = this.meta = await getJSON('data/search/meta.json');
      this.stop = new Set(m.stop);
      const [a, t, y, r] = await Promise.all(['attr', 'tags', 'types', 'regions'].map(n => getGz(`data/search/${n}.bin.gz`)));
      this.attr = new Uint8Array(a);
      this.tags = new Uint32Array(t);
      this.types = new Uint16Array(y);
      this.regs = new Uint32Array(r);
    })();
    return this.ready;
  }

  // q: free text (all words must match); f: one value per facet group; inBox: a Set of entries whose footprint
  // overlaps a box (made by the caller from data/map/fp.bin.gz); regions: entries that are not global and name any of
  // these continents, seas or oceans (the region facet counts by the same rule).
  async run({ q = '', f = {}, inBox = null, regions = [] }) {
    await this.init();
    const m = this.meta, A = this.attr, toks = [...new Set(tokens(q, this.stop))], global = m.extents.indexOf('global');
    if (q.trim() && !toks.length) return { total: 0, ids: [], toks, empty: true, facets: {} };
    let base, inTitle = null;
    if (toks.length) {
      const hit = new Uint8Array(m.n);
      inTitle = new Uint8Array(m.n);
      let last = [];
      for (let k = 0; k < toks.length; k++) {
        const b = await getJSON(`data/search/tok/${String(fnv(toks[k]) % m.buckets).padStart(3, '0')}.json`);
        if (!b[toks[k]]) return { total: 0, ids: [], toks, missing: toks[k], facets: {} };
        const [ti, ex] = b[toks[k]].split('|').map(decode);
        for (const i of ti) if (hit[i] === k) { hit[i] = k + 1; inTitle[i]++; }
        for (const i of ex) if (hit[i] === k) hit[i] = k + 1;
        last = ti.concat(ex);
      }
      base = last.filter(i => hit[i] === toks.length);
    } else {
      base = [];
      for (let i = 1; i < m.n; i++) if (A[4 * i] & 3) base.push(i);
    }
    if (inBox) base = base.filter(i => inBox.has(i));
    if (regions.length) {
      let mask = 0;
      for (const name of regions) { const k = m.regions.indexOf(name); if (k >= 0) mask |= 1 << k; }
      base = base.filter(i => (this.regs[i] & mask) && ((A[4 * i] >> 3) & 7) !== global);
    }
    const groups = {
      cat: i => [A[4 * i] & 3],
      theme: i => ((A[4 * i] & 3) === 1 ? bitIdx(this.tags[i]) : []),
      group: i => ((A[4 * i] & 3) === 2 ? bitIdx(this.tags[i]) : []),
      gtype: i => ((A[4 * i] & 3) === 1 ? bitIdx(this.types[i]) : []),
      btype: i => ((A[4 * i] & 3) === 2 ? bitIdx(this.types[i]) : []),
      lic: i => [A[4 * i + 2] & 15],
      acc: i => [A[4 * i + 2] >> 4],
      decade: i => [decade(A[4 * i + 1])],
      region: i => (((A[4 * i] >> 3) & 7) === global ? [] : bitIdx(this.regs[i])),
    };
    const active = Object.keys(groups).filter(g => f[g] !== undefined && f[g] !== null && f[g] !== '');
    const facets = Object.fromEntries(Object.keys(groups).map(g => [g, new Map()]));
    const kept = [];
    for (const i of base) {
      let failed = null, fails = 0;
      for (const g of active) if (!groups[g](i).includes(+f[g])) { fails++; failed = g; if (fails > 1) break; }
      if (fails > 1) continue;
      for (const g of fails ? [failed] : Object.keys(groups)) for (const v of groups[g](i)) facets[g].set(v, (facets[g].get(v) || 0) + 1);
      if (!fails) kept.push(i);
    }
    const key = new Int32Array(kept.length);
    kept.forEach((i, j) => { key[j] = (A[4 * i + 3] + (inTitle ? 40 * inTitle[i] : 0)) * 1048576 + (1048575 - i); });
    key.sort();
    const ids = new Array(key.length);
    for (let j = 0; j < key.length; j++) ids[j] = 1048575 - (key[key.length - 1 - j] % 1048576);
    return { total: ids.length, ids, toks, facets };
  }

  // Entries per publication year (codes in attr: year - 1899; 0 when missing or implausible).
  years(ids) {
    const out = new Map(), A = this.attr;
    for (const i of ids) { const c = A[4 * i + 1]; out.set(c, (out.get(c) || 0) + 1); }
    return out;
  }

  async records(ids) {
    const m = this.meta || await getJSON('data/search/meta.json');
    const shards = [...new Set(ids.map(i => Math.floor(i / m.shard)))];
    const got = await Promise.all(shards.map(s => getGz(`data/rec/${String(s).padStart(4, '0')}.json.gz`, true)));
    const by = Object.fromEntries(shards.map((s, k) => [s, got[k]]));
    return ids.map(i => {
      const r = by[Math.floor(i / m.shard)][String(i % m.shard)];
      return r ? this.unpack(i, r, m) : null;
    }).filter(Boolean);
  }

  unpack(i, r, m = this.meta) {
    const url = r[11].startsWith('d:') ? 'https://doi.org/' + r[11].slice(2) : r[11];
    const doi = r[11].startsWith('d:') ? r[11].slice(2) : '';
    if (i < m.bio_offset) {
      const [title, creators, year, host, cls, th, ty, res, period, lic, acc, , bbox, core, cit, ext, rg, odd, issue, placeholder] = r;
      return { i, id: 'GDC' + String(i).padStart(7, '0'), cat: 1, title, creators, year, odd: !!odd, issue: issue || '', placeholder: !!placeholder,
        host: m.hosts[host], cls: m.geo_classes[cls], tags: bits(th, m.themes), types: bits(ty, m.geo_types), res: m.resolution[res], period,
        lic: m.licences[lic], acc: m.access[acc], url, doi, bbox, core, cit, citSource: 'DataCite', ext: m.extents[ext], regions: bits(rg, m.regions) };
    }
    const [title, creators, year, repo, cls, gr, ty, realm, rg, lic, acc, , core, cit, ext, odd, issue, tier] = r;
    return { i, id: 'BDC-' + String(i - m.bio_offset).padStart(6, '0'), cat: 2, title, creators, year, odd: !!odd, issue: issue || '', host: m.repos[repo],
      cls: m.bio_classes[cls], tags: bits(gr, m.groups), types: bits(ty, m.bio_types), realms: bits(realm, m.realms),
      regions: bits(rg, m.regions), lic: m.licences[lic], acc: m.access[acc], url, doi, core, cit,
      citSource: tier === 'A_repository' ? 'DataCite' : 'DataCite or the source', ext: m.extents[ext] };
  }

  static indexOf(id, bioOffset = 300000) {
    const g = /^GDC(\d{7})$/.exec(id), b = /^BDC-(\d{6})$/.exec(id);
    return g ? +g[1] : b ? bioOffset + +b[1] : null;
  }
}

function bitIdx(mask) {
  const out = [];
  for (let k = 0; mask; k++, mask >>>= 1) if (mask & 1) out.push(k);
  return out;
}

// Live services. iNaturalist asks API clients to keep to about one request per second.
const memo = new Map();
let inatNext = 0;
async function inat(path) {
  const now = Date.now(), wait = Math.max(0, inatNext - now);
  inatNext = Math.max(now, inatNext) + 1100;
  if (wait) await new Promise(res => setTimeout(res, wait));
  return (await fetchOk('https://api.inaturalist.org/v1/' + path)).json();
}
const gbif = async path => (await fetchOk('https://api.gbif.org/v1/' + path)).json();
const once = (key, fn) => { if (!memo.has(key)) memo.set(key, fn().catch(e => { memo.delete(key); throw e; })); return memo.get(key); };

export const live = {
  // Counts in a box; a service that does not answer gives null, and the others are kept.
  cell: (lon0, lat0, lon1, lat1) => once(`cell:${lon0},${lat0},${lon1},${lat1}`, async () => {
    const wkt = `POLYGON((${lon0} ${lat0},${lon1} ${lat0},${lon1} ${lat1},${lon0} ${lat1},${lon0} ${lat0}))`;
    const box = `swlat=${lat0}&swlng=${lon0}&nelat=${lat1}&nelng=${lon1}`;
    const [g, sp, ob] = await Promise.allSettled([
      gbif(`occurrence/search?geometry=${encodeURIComponent(wkt)}&limit=0`),
      inat(`observations/species_counts?${box}&quality_grade=research&per_page=6`),
      inat(`observations?${box}&per_page=0`)]);
    if (g.status === 'rejected' && sp.status === 'rejected' && ob.status === 'rejected') throw g.reason;
    const ok = r => r.status === 'fulfilled';
    return { gbif: ok(g) ? g.value.count : null, species: ok(sp) ? sp.value.total_results : null, obs: ok(ob) ? ob.value.total_results : null,
      top: ok(sp) ? sp.value.results.map(x => ({ name: x.taxon.name, common: x.taxon.preferred_common_name || '', count: x.count })) : [] };
  }),
  taxon: name => once(`taxon:${name}`, async () => {
    const m = await gbif(`species/match?name=${encodeURIComponent(name)}&strict=true`);
    if (!m.usageKey || m.matchType !== 'EXACT') return null;
    const occ = await gbif(`occurrence/search?taxonKey=${m.usageKey}&limit=0`);
    let t = null, rg = null;
    try {
      const res = (await inat(`taxa?q=${encodeURIComponent(name)}&per_page=5`)).results || [];
      t = res.find(x => x.name.toLowerCase() === name.toLowerCase()) || null;
      if (t) rg = (await inat(`observations?taxon_id=${t.id}&quality_grade=research&per_page=0`)).total_results;
    } catch (e) { t = null; }
    return { key: Number(m.usageKey), name: m.scientificName, rank: m.rank, gbif: occ.count, inat: t && { id: Number(t.id), common: t.preferred_common_name || '', rg } };
  }),
  datacite: doi => once(`dc:${doi}`, async () => (await fetchOk('https://api.datacite.org/dois/' + encodeURIComponent(doi))).json().then(j => j.data.attributes)),
};
