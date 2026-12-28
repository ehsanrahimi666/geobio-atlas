// Checks that the browser code (assets/js/core.js and fp.js) reads the data as the build scripts wrote it: search
// results, records, cell labels, region counts, footprints, square counts and the pairs of shared entries, and that
// the numbers typed into index.html and README.md match site.json.
// Expected values were computed on releases geo 1.0.0 and bio 1.0.1; the square counts were computed from the
// release CSV by a separate Python routine (scripts/check_squares.py).
// Run from the repository root: node tests/test_search.mjs
import fs from 'fs';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const realFetch = globalThis.fetch;
globalThis.fetch = async url => (String(url).startsWith('file:')
  ? new Response(fs.readFileSync(fileURLToPath(String(url).split('?')[0])))
  : realFetch(url));
globalThis.Flatbush = createRequire(import.meta.url)('../assets/vendor/flatbush.js');
const { Index, tokens, fnv, fmt } = await import('../assets/js/core.js');
const F = await import('../assets/js/fp.js');
const read = p => JSON.parse(fs.readFileSync(new URL(p, import.meta.url)));
const labels = read('../data/map/labels.json'), site = read('../data/map/site.json'), meta = read('../data/map/fp_meta.json');
const expected = read('./expected_squares.json');

let failed = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${JSON.stringify(got)}${ok ? '' : ' (expected ' + JSON.stringify(want) + ')'}`);
};

// ---------------------------------------------------------------- search index and records
const ix = new Index();
await ix.init();
check('tokens', tokens('Abundance of Birds in the Lena Delta Region, 2007 – Species séries', ix.stop),
  ['abundance', 'bird', 'lena', 'delta', 'region', '2007', 'specy', 'sery']);
check('fnv("bird")', fnv('bird'), 2540775602);
check('entries matching "birds"', (await ix.run({ q: 'birds' })).total, 16304);
check('biodiversity entries matching "birds"', (await ix.run({ q: 'birds', f: { cat: 2 } })).total, 15622);
check('entries matching "soil moisture"', (await ix.run({ q: 'soil moisture' })).total, 3379);
const [rec] = await ix.records([33109]);
check('record GDC0033109', [rec.id, rec.title], ['GDC0033109', 'Radar and ground-level measurements of precipitation during the ICE-POP 2018 campaign in South-Korea']);
const [bio] = await ix.records([300000 + 4231]);
check('record BDC-004231', [bio.id, bio.host, bio.tags], ['BDC-004231', 'PANGAEA', ['birds']]);
const [ph] = await ix.records([187028]);
check('placeholder box GDC0187028', [ph.placeholder, /placeholder/.test(ph.issue)], [true, true]);
const [oos] = await ix.records([300000 + 240082]);
check('out-of-scope entry BDC-240082 is flagged', /chatbot/.test(oos.issue), true);
const top = (await ix.records((await ix.run({ q: 'birds' })).ids.slice(0, 50))).map(r => r.id);
check('BDC-240082 is not among the first 50 results for "birds"', top.includes('BDC-240082'), false);
const [nohost] = await ix.records([210760]);
check('entry without a host shows none (GDC0210760)', nohost.host, '');
const [lib] = await ix.records([300000 + 372505]);
check('library entry without a repository shows none (BDC-372505)', lib.host, '');

// ---------------------------------------------------------------- cell labels and region counts
const cellOf = (lon, lat) => Math.floor((90 - lat) / 2) * 180 + Math.floor((lon + 180) / 2);
const label = cell => ({ country: labels.cc[cell] >= 0 ? labels.names[labels.cc[cell]] : '', continent: labels.ct[cell] >= 0 ? labels.continents[labels.ct[cell]] : '',
  regions: labels.key[cell] >= 0 ? labels.keys[labels.key[cell]] : [] });
check('South Pole is Antarctica', label(16110).country, 'Antarctica');
check('Vostok is Antarctica', label(15263).country, 'Antarctica');
check('(-151, 71), north of Alaska, is not Russia', label(cellOf(-151, 71)).country === 'Russia', false);
check('(1, 71), Norwegian Sea, is not Russia', label(cellOf(1, 71)).country === 'Russia', false);
check('Yakutsk is in Asia', [label(cellOf(129.7, 62)).country, label(cellOf(129.7, 62)).continent], ['Russia', 'Asia']);
check('Moscow is in Europe', label(cellOf(37.6, 55.8)).continent, 'Europe');
check('French Guiana is in South America', label(cellOf(-53, 5)).continent, 'South America');
check('Baltic Sea at (21, 57)', label(cellOf(21, 57)).regions, ['Baltic Sea', 'Atlantic']);
check('Great Australian Bight is Indian Ocean', label(cellOf(131, -35)).regions, ['Indian Ocean']);
check('Pacific west of Panama', label(cellOf(-80, 6)).regions, ['Pacific']);
check('South China Sea', label(cellOf(113, 13)).regions, ['South China Sea', 'Pacific']);
check('Southern Ocean cells include "Antarctic Ocean"', label(cellOf(0, -65)).regions, ['Southern Ocean', 'Antarctic Ocean']);
check('every cell is labelled', labels.cc.every((c, i) => c >= 0 || labels.wa[i] >= 0), true);
check('region keys in labels.json and site.json agree', labels.keys, site.bio_keys.map(b => b.regions));
check('theme and taxon group codes of site.json and the search index agree (the browse links use them)', [site.themes, site.bio_groups], [ix.meta.themes, ix.meta.groups]);
const facetVsFilter = [];
for (const [q, name] of [['soil', 'Europe'], ['soil', 'oceans'], ['', 'Africa'], ['birds', 'Pacific']]) {
  const k = ix.meta.regions.indexOf(name), facet = (await ix.run({ q })).facets.region.get(k) || 0, filtered = (await ix.run({ q, regions: [name] })).total;
  if (facet !== filtered) facetVsFilter.push([q, name, facet, filtered]);
}
check('region facet counts equal the totals of the region filter', facetVsFilter, []);
check('a query of stop words only is reported as empty', (await ix.run({ q: 'of the' })).empty, true);
const regionMismatch = [];
for (const b of site.bio_keys) {
  const got = (await ix.run({ f: { cat: 2 }, regions: b.regions })).total;
  if (got !== b.n) regionMismatch.push([b.regions, got, b.n]);
}
check(`region searches equal the region counts of site.json (${site.bio_keys.length} regions)`, regionMismatch, []);

// ---------------------------------------------------------------- footprints, twins and squares
const fp = await F.loadFootprints();
check('footprints read', [fp.n, fp.parts - fp.n], [meta.footprints, meta.crossing_antimeridian]);
check('points', fp.side.filter(v => v === 0).length, meta.points);
check('shared entries', [fp.bio2geo.size, fp.geo2bio.size], [meta.bio_with_twin, meta.geo_with_twin]);
check('shared entries match the in_biodiversity_catalogue count', fp.geo2bio.size, site.stats.geo.in_bio);
check('known wrong, placeholder, corner and antimeridian-line boxes are not drawn', [86700, 179079, 187028, 179001, 86656, 47903, 278908, 46737, 39339].map(i => fp.first[i]), Array(9).fill(-1));
check('a box written west 180, east -180 covers all longitudes (GDC0004213)', [F.footprint(fp, 4213)[0], F.footprint(fp, 4213)[2]], [-180, 180]);
check('entry indices of footprints stay below the biodiversity offset', Math.max(...fp.ent) < F.GEO_N, true);
const [tw] = await ix.records([146142]);
check('a note of a biodiversity entry is shown on the geospatial entry with the same DOI (GDC0146142)', /EuPPollNet/.test(tw.issue), true);
const mailed = (await ix.records([300000 + 111679, 300000 + 124538, 300000 + 270826])).filter(r => /@/.test(r.creators + r.title)).map(r => r.id);
check('records carry no e-mail addresses (BDC-111679, BDC-124538, BDC-270826)', mailed, []);
check('footprint of GDC0033109 matches the box of its record', F.footprint(fp, 33109).every((v, k) => Math.abs(v - rec.bbox[k]) <= 0.006), true);
// square counts against an independent recount from the release CSV
const sq = [];
for (const e of expected.squares) {
  const got = F.countBins(fp, e.i, e.i, e.j, e.j, e.b, null, e.cap ?? Infinity)[0];
  if (got !== e.n) sq.push([e, got]);
}
check(`square counts equal the recount from the release CSV (${expected.squares.length} squares)`, sq, []);
// countBins over a block equals one call per square, also across the antimeridian columns
const blockMismatch = [];
for (const [b, i0, j0] of [[2, 0, 30], [2, 170, 40], [0.5, 700, 100], [0.1, 1790, 600], [0.025, 14390, 2400]]) {
  const ni = 10, nj = 8, ncol = Math.round(360 / b), i1 = Math.min(ncol - 1, i0 + ni - 1), all = F.countBins(fp, i0, i1, j0, j0 + nj - 1, b, null, Infinity);
  for (let r = 0; r < nj; r++) for (let c = 0; c <= i1 - i0; c++) {
    const one = F.countBins(fp, i0 + c, i0 + c, j0 + r, j0 + r, b, null, Infinity)[0];
    if (one !== all[r * (i1 - i0 + 1) + c]) blockMismatch.push([b, i0 + c, j0 + r]);
  }
}
check('block and single-square counts agree', blockMismatch, []);
// the list of a square (entriesIn over its box) holds as many entries as the square counts
const listMismatch = [];
for (const e of expected.squares) {
  const listed = F.entriesIn(fp, ...F.binBox(e.i, e.j, e.b), { maxSide: e.cap ?? Infinity }).size;
  if (listed !== e.n) listMismatch.push([e, listed]);
}
check('square lists hold the counted entries', listMismatch, []);
check('square of a point on a boundary (151.1, -33.9) at 0.1 degree', F.binAt(151.1, -33.9, 0.1), { i: 3311, j: 1239 });
// a view that crosses the antimeridian finds the same entries as its two halves
const across = F.entriesIn(fp, 170, -30, 190, 10), halves = new Set([...F.entriesIn(fp, 170, -30, 180, 10), ...F.entriesIn(fp, -180, -30, -170, 10)]);
check('view across the antimeridian', [across.size, halves.size, across.size > 0], [halves.size, across.size, true]);
// search by area: entries whose footprint overlaps a box, with their shared biodiversity entries
const box = [126, 33, 130, 39], inBox = new Set();
for (const id of F.entriesIn(fp, ...box)) { inBox.add(id); for (const b of fp.geo2bio.get(id) || []) inBox.add(b); }
check('search by area returns the entries of the area', (await ix.run({ inBox })).total, inBox.size);

// ---------------------------------------------------------------- numbers typed into the pages and the build stamp
const total = site.stats.geo.entries + site.stats.bio.entries;
const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');
check('index.html states the number of entries', html.includes(fmt(total) + ' entries'), true);
check('README states the entries of each release', [fmt(site.stats.geo.entries), fmt(site.stats.bio.entries), fmt(total), fmt(site.series_items),
  fmt(site.stats.geo.record_class.series), fmt(site.stats.bio.with_region)].every(n => readme.includes(n)), true);
check('biodiversity entries with and without a region add up', site.stats.bio.with_region + site.stats.bio.no_region, site.stats.bio.entries);
const about = fs.readFileSync(new URL('../content/about.html', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../assets/js/app.js', import.meta.url), 'utf8');
const filled = new Set([...app.slice(app.indexOf('const values = {')).matchAll(/(\w+):/g)].map(m => m[1]));
check('every number of the about page is filled in by the site', [...about.matchAll(/data-stat="(\w+)"/g)].map(m => m[1]).filter(k => !filled.has(k)), []);
const js = fs.readdirSync(new URL('../assets/js/', import.meta.url)).filter(f => f.endsWith('.js')).map(f => '../assets/js/' + f);
const stamps = ['../index.html', ...js].flatMap(p => [...fs.readFileSync(new URL(p, import.meta.url), 'utf8').matchAll(/(?:\?v=|VERSION = ')([0-9a-f]{10})/g)].map(m => m[1]));
check('one build stamp in all script, style and data URLs', [stamps.length > 8, new Set(stamps).size], [true, 1]);
process.exit(failed ? 1 : 0);
