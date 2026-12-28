// Checks that the browser code (assets/js/core.js) reads the data as the build scripts wrote it, that map cells,
// cell searches and cell labels agree, and that the numbers typed into index.html and README.md match site.json.
// Expected values were computed with the build scripts on releases geo 1.0.0 and bio 1.0.1.
// Run from the repository root: node tests/test_search.mjs
import fs from 'fs';
import { fileURLToPath } from 'url';

const realFetch = globalThis.fetch;
globalThis.fetch = async url => (String(url).startsWith('file:')
  ? new Response(fs.readFileSync(fileURLToPath(String(url).split('?')[0])))
  : realFetch(url));
const { Index, tokens, fnv, fmt } = await import('../assets/js/core.js');
const read = p => JSON.parse(fs.readFileSync(new URL(p, import.meta.url)));
const grid = read('../data/map/grid_base.json'), site = read('../data/map/site.json');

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

// ---------------------------------------------------------------- cell labels
const cellOf = (lon, lat) => Math.floor((90 - lat) / 2) * 180 + Math.floor((lon + 180) / 2);
const label = cell => ({ country: grid.cc[cell] >= 0 ? grid.names[grid.cc[cell]] : '', continent: grid.ct[cell] >= 0 ? grid.continents[grid.ct[cell]] : '',
  regions: grid.key[cell] >= 0 ? grid.keys[grid.key[cell]] : [] });
check('South Pole is Antarctica', label(16110).country, 'Antarctica');
check('Vostok is Antarctica', label(15263).country, 'Antarctica');
check('(-151, 71), north of Alaska, is not Russia', label(cellOf(-151, 71)).country === 'Russia', false);
check('(1, 71), Norwegian Sea, is not Russia', label(cellOf(1, 71)).country === 'Russia', false);
check('Yakutsk is in Asia', [label(cellOf(129.7, 62)).country, label(cellOf(129.7, 62)).continent], ['Russia', 'Asia']);
check('Moscow is in Europe', label(cellOf(37.6, 55.8)).continent, 'Europe');
check('French Guiana is in South America', label(cellOf(-53, 5)).continent, 'South America');
check('Baltic Sea at (21, 57)', label(cellOf(21, 57)).regions, ['Baltic Sea', 'Atlantic']);
check('Bay of Biscay is Atlantic', [label(4047).regions, label(4048).regions], [['Atlantic'], ['Atlantic']]);
check('Great Australian Bight is Indian Ocean', label(cellOf(131, -35)).regions, ['Indian Ocean']);
check('Pacific west of Panama', label(cellOf(-80, 6)).regions, ['Pacific']);
check('South China Sea', label(cellOf(113, 13)).regions, ['South China Sea', 'Pacific']);
check('Southern Ocean cells include "Antarctic Ocean"', label(cellOf(0, -65)).regions, ['Southern Ocean', 'Antarctic Ocean']);
check('every cell is labelled', grid.cc.every((c, i) => c >= 0 || grid.wa[i] >= 0), true);

// ---------------------------------------------------------------- cell searches agree with the map counts
// columns 0 and 179 (antimeridian), polar rows, cells of boxes that cross the antimeridian in one column, and a
// fixed pseudo-random sample
const cellsToCheck = [4834, 3513, 0, 179, 180, 359, 16110, 16199, 8190, 9883, 7499, 2980];
let seed = 20261228;
for (let k = 0; k < 40; k++) { seed = (seed * 1103515245 + 12345) % 2147483648; cellsToCheck.push(seed % 16200); }
const mismatches = [];
for (const cell of cellsToCheck) {
  const regions = grid.key[cell] >= 0 ? grid.keys[grid.key[cell]] : [];
  const want = grid.total[cell] + (grid.key[cell] >= 0 ? site.bio_keys[grid.key[cell]].n : 0);
  const got = (await ix.run({ cell, regions })).total;
  if (got !== want) mismatches.push([cell, got, want]);
}
check(`cell searches equal map counts in ${cellsToCheck.length} cells`, mismatches, []);

// ---------------------------------------------------------------- numbers typed into the pages
const total = site.stats.geo.entries + site.stats.bio.entries;
const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');
check('index.html states the number of entries', html.includes(fmt(total) + ' entries'), true);
check('README states the entries of each release', [fmt(site.stats.geo.entries), fmt(site.stats.bio.entries), fmt(total), fmt(site.series_items),
  fmt(site.stats.geo.record_class.series)].every(n => readme.includes(n)), true);
const stamps = ['../index.html', '../assets/js/app.js', '../assets/js/map.js', '../assets/js/core.js']
  .flatMap(p => [...fs.readFileSync(new URL(p, import.meta.url), 'utf8').matchAll(/(?:\?v=|VERSION = ')([0-9a-f]{10})/g)].map(m => m[1]));
check('one build stamp in all script, style and data URLs', [stamps.length, new Set(stamps).size], [7, 1]);
process.exit(failed ? 1 : 0);
