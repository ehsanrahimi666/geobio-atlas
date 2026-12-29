// Live services called from the browser: GBIF (occurrences, species, datasets), iNaturalist, OBIS, Crossref and
// DataCite. Answers are kept for the visit, so going back and forth does not ask twice.
const memo = new Map();
const once = (key, fn) => { if (!memo.has(key)) memo.set(key, fn().catch(e => { memo.delete(key); throw e; })); return memo.get(key); };

async function getJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${new URL(url).host} answered HTTP ${r.status}`);
  return r.json();
}
const gbif = path => getJson('https://api.gbif.org/v1/' + path);

// iNaturalist asks API clients to keep to about one request per second.
let inatNext = 0;
async function inat(path) {
  const now = Date.now(), wait = Math.max(0, inatNext - now);
  inatNext = Math.max(now, inatNext) + 1100;
  if (wait) await new Promise(res => setTimeout(res, wait));
  return getJson('https://api.inaturalist.org/v1/' + path);
}

const r6 = v => +(+v).toFixed(6);
// A box as GBIF range parameters (west, south, east, north in degrees; the box does not cross the antimeridian).
export const gbifBox = ([w, s, e, n]) => `decimalLatitude=${r6(s)},${r6(n)}&decimalLongitude=${r6(w)},${r6(e)}`;
export const wkt = g => {
  if (typeof g[0] !== 'number') {
    // a ring of [lon, lat]: GBIF wants the outer ring counter-clockwise
    let a = 0;
    for (let i = 0; i + 1 < g.length; i++) a += (g[i + 1][0] - g[i][0]) * (g[i + 1][1] + g[i][1]);
    const r = a > 0 ? g.slice().reverse() : g;
    return `POLYGON((${r.map(([x, y]) => `${r6(x)} ${r6(y)}`).join(',')}))`;
  }
  const [w, s, e, n] = g;
  return `POLYGON((${r6(w)} ${r6(s)},${r6(e)} ${r6(s)},${r6(e)} ${r6(n)},${r6(w)} ${r6(n)},${r6(w)} ${r6(s)}))`;
};
// Where to search: a box [w, s, e, n] as ranges, or a ring of [lon, lat] as a WKT polygon.
const where = g => (typeof g[0] === 'number' ? gbifBox(g) : `geometry=${encodeURIComponent(wkt(g))}`);
const facets = (j, field) => (j.facets || []).find(f => f.field === field)?.counts || [];
// One taxon key, or several (a group such as the bee families), as GBIF search parameters.
export const tkParam = (tk, name = 'taxonKey') => (tk ? [].concat(tk).map(k => `&${name}=${k}`).join('') : '');

export const THREAT = ['CR', 'EN', 'VU'];
export const IUCN_NAMES = { EX: 'Extinct', EW: 'Extinct in the wild', CR: 'Critically endangered', EN: 'Endangered', VU: 'Vulnerable', NT: 'Near threatened', LC: 'Least concern', DD: 'Data deficient', NE: 'Not evaluated' };

export const occ = {
  // Counts in a box: records, species, datasets, years, kinds of record and IUCN Red List categories.
  summary: (box, taxonKey = null) => once(`os:${box}:${taxonKey}`, async () => {
    const tk = tkParam(taxonKey);
    const j = await gbif(`occurrence/search?${where(box)}${tk}&limit=0&facet=speciesKey&speciesKey.facetLimit=50&facet=datasetKey&datasetKey.facetLimit=50&facet=year&year.facetLimit=400&facet=basisOfRecord&facet=iucnRedListCategory&facet=kingdomKey`);
    const kv = f => facets(j, f).map(x => ({ key: x.name, n: x.count }));
    return { count: j.count, species: kv('SPECIES_KEY'), datasets: kv('DATASET_KEY'), years: kv('YEAR'), basis: kv('BASIS_OF_RECORD'),
      iucn: kv('IUCN_RED_LIST_CATEGORY'), kingdoms: kv('KINGDOM_KEY') };
  }),
  // Threatened species (IUCN CR, EN or VU, through GBIF's copy of the Red List checklist) recorded in a box.
  threatened: (box, taxonKey = null) => once(`ot:${box}:${taxonKey}`, async () => {
    const tk = tkParam(taxonKey);
    const j = await gbif(`occurrence/search?${where(box)}${tk}&limit=0&iucnRedListCategory=CR&iucnRedListCategory=EN&iucnRedListCategory=VU&facet=speciesKey&speciesKey.facetLimit=100`);
    return { count: j.count, species: facets(j, 'SPECIES_KEY').map(x => ({ key: x.name, n: x.count })) };
  }),
  records: (box, offset = 0, taxonKey = null, limit = 20) => once(`or:${box}:${offset}:${taxonKey}:${limit}`, async () => {
    const tk = tkParam(taxonKey);
    const j = await gbif(`occurrence/search?${where(box)}${tk}&limit=${limit}&offset=${offset}`);
    return { count: j.count, end: j.endOfRecords, results: j.results.map(o => ({ key: o.key, species: o.species || o.scientificName || '', name: o.scientificName || '',
      kingdom: o.kingdom || '', family: o.family || '', date: o.eventDate ? String(o.eventDate).slice(0, 10) : (o.year || ''), year: o.year || '',
      country: o.country || '', locality: o.locality || '', basis: o.basisOfRecord || '', recordedBy: o.recordedBy || '', dataset: o.datasetName || '',
      datasetKey: o.datasetKey || '', lat: o.decimalLatitude, lon: o.decimalLongitude, uncertainty: o.coordinateUncertaintyInMeters ?? '',
      iucn: o.iucnRedListCategory || '', institution: o.institutionCode || '', license: o.license || '' })) };
  }),
};

// Datasets that hold GBIF records of a taxon, with their numbers of records (up to 1,000 datasets).
export const taxonDatasets = taxonKey => once(`td:${taxonKey}`, async () => {
  const j = await gbif(`occurrence/search?limit=0${tkParam(taxonKey)}&facet=datasetKey&datasetKey.facetLimit=1000`);
  return { count: j.count, datasets: facets(j, 'DATASET_KEY').map(x => ({ key: x.name, n: x.count })) };
});

export const species = {
  byKey: key => once(`sp:${key}`, () => gbif(`species/${key}`)),
  names: keys => Promise.all(keys.map(k => species.byKey(k).catch(() => null))),
  match: name => once(`sm:${name}`, () => gbif(`species/match?name=${encodeURIComponent(name)}`)),
  suggest: q => once(`ss:${q}`, () => gbif(`species/suggest?q=${encodeURIComponent(q)}&limit=6`)),
  iucn: key => once(`si:${key}`, () => gbif(`species/${key}/iucnRedListCategory`).catch(() => null)),
  vernacular: key => once(`sv:${key}`, () => gbif(`species/${key}/vernacularNames?limit=50`).then(j => (j.results || []).find(v => v.language === 'eng')?.vernacularName || '').catch(() => '')),
  occurrences: key => once(`sc:${key}`, () => gbif(`occurrence/search?limit=0${tkParam(key)}`).then(j => j.count)),
};

export const datasets = {
  byKey: key => once(`ds:${key}`, () => gbif(`dataset/${key}`)),
  titles: keys => Promise.all(keys.map(k => datasets.byKey(k).catch(() => null))),
};

export const inaturalist = {
  // Research-grade species and all observations in a box.
  box: ([w, s, e, n]) => once(`in:${w},${s},${e},${n}`, async () => {
    const q = `swlat=${r6(s)}&swlng=${r6(w)}&nelat=${r6(n)}&nelng=${r6(e)}`;
    const [sp, ob] = await Promise.allSettled([inat(`observations/species_counts?${q}&quality_grade=research&per_page=30`), inat(`observations?${q}&per_page=0`)]);
    if (sp.status === 'rejected' && ob.status === 'rejected') throw sp.reason;
    return { species: sp.status === 'fulfilled' ? sp.value.total_results : null, obs: ob.status === 'fulfilled' ? ob.value.total_results : null,
      top: sp.status === 'fulfilled' ? sp.value.results.map(x => ({ id: x.taxon.id, name: x.taxon.name, common: x.taxon.preferred_common_name || '', rank: x.taxon.rank, n: x.count })) : [] };
  }),
  taxon: name => once(`it:${name}`, async () => {
    const res = (await inat(`taxa?q=${encodeURIComponent(name)}&per_page=5`)).results || [];
    const t = res.find(x => x.name.toLowerCase() === name.toLowerCase());
    if (!t) return null;
    const rg = (await inat(`observations?taxon_id=${t.id}&quality_grade=research&per_page=0`)).total_results;
    return { id: t.id, common: t.preferred_common_name || '', rg };
  }),
};

export const obis = {
  // Marine species with records in a box (OBIS checklist).
  box: box => once(`ob:${box}`, async () => {
    const j = await getJson(`https://api.obis.org/v3/checklist?geometry=${encodeURIComponent(wkt(box))}&size=30`);
    return { total: j.total, results: (j.results || []).map(x => ({ name: x.scientificName, rank: x.taxonRank, n: x.records, group: x.class || x.phylum || '', iucn: x.category || '' })) };
  }),
};

// Crossref: journal articles found by search words, and the records of known DOIs (posted content such as preprints
// is left out by the type filter).
const XR = 'https://api.crossref.org/works';
const SELECT = 'DOI,title,container-title,issued,author,is-referenced-by-count,type,volume,page,issue,publisher';
const plain = s => String(s || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, ' ').trim();
const paper = w => ({ doi: (w.DOI || '').toLowerCase(), title: plain((w.title || [''])[0]), journal: plain((w['container-title'] || [''])[0]),
  year: w.issued?.['date-parts']?.[0]?.[0] || '', authors: (w.author || []).map(a => [a.family, a.given].filter(Boolean).join(', ')).filter(Boolean),
  cited: w['is-referenced-by-count'] || 0, volume: w.volume || '', issue: w.issue || '', pages: w.page || '', publisher: w.publisher || '', type: w.type || '' });
export const crossref = {
  search: (q, offset = 0, rows = 20) => once(`xs:${q}:${offset}:${rows}`, async () => {
    const j = await getJson(`${XR}?query.bibliographic=${encodeURIComponent(q)}&filter=type:journal-article&rows=${rows}&offset=${offset}&select=${SELECT}`);
    return { total: j.message['total-results'], items: j.message.items.map(paper) };
  }),
  byDois: dois => once(`xd:${dois.join(',')}`, async () => {
    const out = [];
    for (let k = 0; k < dois.length; k += 60) {
      const part = dois.slice(k, k + 60), f = part.map(d => `doi:${d}`).join(',');
      const j = await getJson(`${XR}?filter=${encodeURIComponent(f)}&rows=${part.length}&select=${SELECT}`);
      out.push(...j.message.items.map(paper));
    }
    return out;
  }),
};

// One work by DOI, with its abstract (JATS tags removed) when Crossref has one.
crossref.work = doi => once(`xw:${doi}`, async () => {
  const w = (await getJson(`${XR}/${doi.split('/').map(encodeURIComponent).join('/')}`)).message;
  return { ...paper(w), abstract: String(w.abstract || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().replace(/^Abstract\s+/i, ''), subjects: w.subject || [] };
});

export const datacite = {
  doi: doi => once(`dc:${doi}`, async () => (await getJson('https://api.datacite.org/dois/' + encodeURIComponent(doi))).data.attributes),
};
