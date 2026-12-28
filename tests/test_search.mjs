// Checks that the browser code (assets/js/core.js, fp.js, places.js, suggest.js and plants.js) reads the data as the
// build scripts wrote it: search results, records, cell labels, region counts, footprints, square counts, the pairs
// of shared entries, places named by entries, places at a point, suggestions and plant lists, and that the numbers
// typed into index.html and README.md match site.json.
// Expected values were computed on releases geo 1.0.0 and bio 1.0.1; the square counts were computed from the
// release CSV and the DataCite points by a separate Python routine (scripts/check_squares.py), and the plant lists
// from the WCVP files by another (scripts/check_plants.py). Places at a point are checked against known geography.
// Run from the repository root: node tests/test_search.mjs
import fs from 'fs';
import zlib from 'zlib';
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
check('footprints read', [fp.n, fp.parts - fp.n, new Set(fp.ent).size], [meta.footprint_parts, meta.crossing_antimeridian, meta.footprints]);
check('entries with footprints from each catalogue', [new Set([...fp.ent].filter(i => i < F.GEO_N)).size, new Set([...fp.ent].filter(i => i >= F.GEO_N)).size], [meta.geo_footprints, meta.bio_footprints]);
check('points', fp.side.filter(v => v === 0).length, meta.points);
check('shared entries', [fp.bio2geo.size, fp.geo2bio.size], [meta.bio_with_twin, meta.geo_with_twin]);
check('shared entries match the in_biodiversity_catalogue count', fp.geo2bio.size, site.stats.geo.in_bio);
check('known wrong, placeholder, corner and antimeridian-line boxes are not drawn', [86700, 179079, 187028, 179001, 86656, 47903, 278908, 46737, 39339].map(i => fp.first[i]), Array(9).fill(-1));
check('a box written west 180, east -180 covers all longitudes (GDC0004213)', [F.footprint(fp, 4213)[0], F.footprint(fp, 4213)[2]], [-180, 180]);
const fpSample = [...new Set(fp.ent)].filter((_, k) => k % 9973 === 0);
check(`footprints link to their catalogue records (${fpSample.length} entries)`, (await ix.records(fpSample)).map(r => r.id),
  fpSample.map(i => (i < F.GEO_N ? 'GDC' + String(i).padStart(7, '0') : 'BDC-' + String(i - F.GEO_N).padStart(6, '0'))));
const [tw] = await ix.records([146142]);
check('a note of a biodiversity entry is shown on the geospatial entry with the same DOI (GDC0146142)', /EuPPollNet/.test(tw.issue), true);
const mailed = (await ix.records([300000 + 111679, 300000 + 124538, 300000 + 270826])).filter(r => /@/.test(r.creators + r.title)).map(r => r.id);
// biodiversity entries that share the DOI of a geospatial entry with a known wrong box, and DataCite placeholders
const twinsOfWrong = [24054, 138221, 92945, 187475].map(n => 300000 + n);
check('entries sharing the DOI of a known wrong box are not drawn and carry its note', [twinsOfWrong.map(i => F.onMap(fp, i)),
  (await ix.records(twinsOfWrong)).every(r => /not drawn/.test(r.issue))], [[false, false, false, false], true]);
// placeholders of -1, 0 and 1 values are left out; the other locations of the same records are drawn (BDC-184341,
// BDC-021178 and BDC-199272 give a placeholder next to real sites)
const isPh = v => v === 0 || v === 1e5 || v === -1e5;
check('no footprint is a placeholder of -1, 0 and 1 values', [...fp.X0.keys()].filter(p => isPh(fp.X0[p]) && isPh(fp.X1[p]) && isPh(fp.Y0[p]) && isPh(fp.Y1[p])).length, 0);
check('records with a placeholder keep their real sites', [184341, 21178, 199272].map(n => F.onMap(fp, 300000 + n)), [true, true, true]);
check('records carry no e-mail addresses (BDC-111679, BDC-124538, BDC-270826)', mailed, []);
// the screen of drawn coordinates (scripts/checks/coordinate_screen.csv): every listed footprint is read, those read as
// wrong are not drawn, and entries with one wrong part keep their other parts
const csvRows = text => {
  const rows = [];
  let row = [], cell = '', q = false;
  for (let k = 0; k < text.length; k++) {
    const c = text[k];
    if (q) { if (c === '"' && text[k + 1] === '"') { cell += '"'; k++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows;
  return body.map(r => Object.fromEntries(head.map((h, k) => [h, r[k]])));
};
const screen = csvRows(fs.readFileSync(new URL('../scripts/checks/coordinate_screen.csv', import.meta.url), 'utf8'));
const idxOf = e => (e.startsWith('GDC') ? +e.slice(3) : F.GEO_N + +e.slice(4));
check(`every footprint listed by the coordinate screen has a reading (${screen.length})`, screen.filter(r => !['wrong', 'correct', 'unclear'].includes(r.verdict)).map(r => r.entry_id), []);
const stillDrawn = screen.filter(r => r.verdict === 'wrong').filter(r => { const p = r.part.split(' ').map(Number); return F.partsOf(fp, idxOf(r.entry_id)).some(q => q.every((v, k) => Math.abs(v - p[k]) < 1e-5)); });
check('footprints read as wrong are not drawn', stillDrawn.map(r => r.entry_id), []);
const known = csvRows(fs.readFileSync(new URL('../scripts/inputs/known_issues.csv', import.meta.url), 'utf8'));
check(`entries with a known wrong box are not drawn (${known.filter(r => r.kind === 'wrong_box').length})`, known.filter(r => r.kind === 'wrong_box' && F.onMap(fp, idxOf(r.entry_id))).map(r => r.entry_id), []);
// data.gov.au points given to records whose data lie elsewhere (GDC0269786 at the default point, GDC0269729 Ipswich in
// Western Australia), boxes across the antimeridian with the edges the wrong way round (GDC0047056, BDC-141108, flagged
// one by one) and near-global boxes with a gap at the antimeridian (GDC0246214, Tarawa) are not drawn
check('wrong data.gov.au points and boxes whose edges may be reversed are not drawn', [269786, 269729, 47056, F.GEO_N + 141108, 246214].map(i => F.onMap(fp, i)), [false, false, false, false, false]);
check('a council point of data.gov.au, the Woomera and Launceston entries at listed points, a near-global box and boxes across the antimeridian under 300 degrees are drawn (GDC0269655, GDC0269795, GDC0270889, GDC0019428, GDC0007767, GDC0009009)',
  [269655, 269795, 270889, 19428, 7767, 9009].map(i => F.onMap(fp, i)), Array(6).fill(true));
check('boxes of series with a listed data.gov.au point at a corner or on an edge are not drawn (GDC0271921, GDC0269714, GDC0270104, GDC0270560, GDC0270626, GDC0270021)',
  [271921, 269714, 270104, 270560, 270626, 270021].map(i => F.onMap(fp, i)), Array(6).fill(false));
check('boxes with the edges the wrong way round, flagged one by one, are not drawn (GDC0046747 and GDC0075241 across the antimeridian, GDC0227688 and GDC0230064 leaving out the band where their data lie, BDC-214382)',
  [46747, 75241, 227688, 230064, F.GEO_N + 214382].map(i => F.onMap(fp, i)), Array(5).fill(false));
check('near-global boxes of worldwide, pantropical or circumpolar data whose edges are not both near the antimeridian are drawn (FORMA GDC0259106, BSRN GDC0229265, PAGE21 GDC0027844, MOSAiC GDC0034312, PlioVAR BDC-171568)',
  [259106, 229265, 27844, 34312, F.GEO_N + 171568].map(i => F.onMap(fp, i)), Array(5).fill(true));
check('entries with one wrong part keep the others (BDC-218666, BDC-258553, BDC-267688)', [218666, 258553, 267688].map(n => F.partsOf(fp, F.GEO_N + n).length), [1, 1, 1]);
check('screen counts in site.json', [site.located.screen.listed, site.located.screen.wrong], [screen.length, screen.filter(r => r.verdict === 'wrong').length]);
check(`live DataCite points and boxes are read as the build reads them (${expected.datacite_cases.length} cases)`,
  expected.datacite_cases.filter(c => JSON.stringify(F.dcUsable(c.in, meta.screen) ? [F.dcUsable(c.in, meta.screen)] : []) !== JSON.stringify(c.parts)).map(c => c.in), []);
check('squares of fp.js use the size cap of config.py', [0, 2, 4, 6, 8, 10, 12].map(z => F.capSide(z) === Math.min(meta.screen.square_cap[1], meta.screen.square_cap[0] * F.binSize(z))), Array(7).fill(true));
const [twinNote, ph1, ph2] = await ix.records([F.GEO_N + 187475, 267192, F.GEO_N + 100938]);
check('the note copied to a twin does not speak of regions (BDC-187475)', [/not drawn/.test(twinNote.issue), /regions/.test(twinNote.issue)], [true, false]);
check('placeholder records are flagged (GDC0267192, BDC-100938)', [ph1.issue, ph2.issue].map(Boolean), [true, true]);
check('regions derived from a wrong or placeholder box are not used (GDC0179066, GDC0086656)', [179066, 86656].map(i => ix.regs[i]), [0, 0]);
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

// ---------------------------------------------------------------- places named by entries, and what lies at a point
const PL = await import('../assets/js/places.js');
const P = await PL.loadPlaces(), M = await PL.loadMembers();
check(`member lists match the counts of places.json (${P.rows.length} places)`,
  P.rows.filter(r => PL.countOf(M, r.i, { flags: PL.F.named }) !== r.named || PL.countOf(M, r.i, { flags: 15 }) !== r.located).map(r => r.key), []);
const chile = P.byA3.get('CHL');
check('entries counted for Chile by their coordinates are on the map', PL.entriesOf(M, chile.i, { flags: PL.F.coords }).filter(e => !F.onMap(fp, e)), []);
check('BDC-166419 ("Chilean bee diversity") names Chile in its title', PL.placesOfEntry(M, 300000 + 166419).map(x => [P.rows[x.p].name, x.flags]), [['Chile', PL.F.title]]);
const at = async (lon, lat) => { const a = await PL.placesAt(lon, lat); return [a.country?.name, a.state?.name, a.eco?.name, a.botanical?.code]; };
check('Khorramabad (48.35, 33.49)', await at(48.35, 33.49), ['Iran', 'Lorestan', 'Zagros Mountains forest steppe', 'IRN']);
check('Zagros Mountains at Khorramabad', (await PL.placesAt(48.35, 33.49)).physical.map(x => x.name), ['Zagros Mountains']);
check('Santiago (-70.65, -33.45)', await at(-70.65, -33.45), ['Chile', 'Región Metropolitana de Santiago', 'Chilean Matorral', 'CLC']);
check('Valdivia (-73.24, -39.81)', await at(-73.24, -39.81), ['Chile', 'Los Ríos', 'Valdivian temperate forests', 'CLS']);
check('Mendoza (-68.84, -32.89)', await at(-68.84, -32.89), ['Argentina', 'Mendoza', 'Low Monte', 'AGW']);
check('open sea (-35, 35) has no country, state, ecoregion or botanical area', await at(-35, 35), [undefined, undefined, undefined, undefined]);

// zoom boxes: places across the antimeridian get a crossing box, so that zooming to them does not show the whole
// world, and far islands do not set the view (build_places.view_bounds)
const fji = P.byKey.get('c:FJI'), nzl = P.byKey.get('c:NZL'), usa = P.byKey.get('c:USA'), fra = P.byKey.get('c:FRA');
check('Fiji and New Zealand have zoom boxes that cross the antimeridian', [fji.bbox[0] > fji.bbox[2], nzl.bbox[0] > nzl.bbox[2]], [true, true]);
check('the zoom box of the United States reaches Alaska but not across the Pacific', [usa.bbox[0] < usa.bbox[2], usa.bbox[0] < -160, usa.bbox[3] > 70], [true, true, true]);
check('the zoom boxes of France and New Zealand leave out far islands', [fra.bbox[0] > -10 && fra.bbox[1] > 40, nzl.bbox[3] < -30], [true, true]);
// entries placed only by a region: not on the map, not global, naming no place
const RO = new Uint32Array(Uint8Array.from(zlib.gunzipSync(fs.readFileSync(new URL('../data/map/region_only.bin.gz', import.meta.url)))).buffer);
const namedSet = new Set();
for (let k = 0; k < M.vals.length; k++) if (M.vals[k] & PL.F.named) namedSet.add(Math.floor(M.vals[k] / 16));
const glIdx = ix.meta.extents.indexOf('global');
check(`entries placed only by a region (${RO.length}) match site.json and are not on the map, global or placed by a named place`,
  [RO.length, [...RO].filter(i => F.onMap(fp, i) || ((ix.attr[4 * i] >> 3) & 7) === glIdx || namedSet.has(i)).length], [site.located.region_only, 0]);
check('an entry whose only region is the general "oceans" is not placed by a region (GDC0000138)', RO.includes(138), false);
const namesOf = i => PL.placesOfEntry(M, i).filter(x => x.flags & PL.F.named).map(x => P.rows[x.p].name).sort();
check('false matches are left out: Russian River, China Lake-Ridgecrest, Niger Delta-informed, delta central du Niger, Jordan River',
  [3819, 40081, 141433, 58199, 3628].map(i => namesOf(i).filter(n => ['Russian Federation', 'China', 'Niger', 'Jordan'].includes(n))), [[], [], [], [], []]);
const falseMatch = { 8789: 'United Kingdom', 8238: 'California', 3917: 'Colorado', 31868: 'Yukon', 11428: 'Netherlands', 7894: 'Canada', 11593: 'France',
  21552: 'Wales', 7973: 'Wyoming', 39562: 'Panama', 66861: 'Mississippi', 10762: 'Virginia', 43472: 'Jamaica', 6349: 'Texas', [F.GEO_N + 35]: 'Brazil' };
check(`false matches are left out: UK'37, Gulf of California, Barro Colorado, Yukon Delta, Dutch_Harbor, Canada Glacier, French_Frigate_Shoals, Prince of Wales Island, Wyoming King Air, Panama City, Mississippi Canyon, Virginia_Key, Jamaica Bay, Texas Electronics, Brazil Basin`,
  Object.entries(falseMatch).filter(([i, n]) => namesOf(+i).includes(n)).map(([i]) => +i), []);
check('the Gulf of California is matched as the gulf (GDC0008238)', namesOf(8238).includes('Golfo de California'), true);
const falseMatch5 = { 8967: 'Jordan', 30576: 'Morelos', [F.GEO_N + 5056]: 'France', 73730: 'Nevada', [F.GEO_N + 180487]: 'Sofia',
  144611: 'Spain', 41197: 'Volta' };
check('false matches of personal, river and joined names are left out: NOAA Ship David Starr Jordan, Puerto Morelos, MeteoFrance, HighresolClimNevada, Lake Sofia, Spanish River, White Volta',
  Object.entries(falseMatch5).filter(([i, n]) => namesOf(+i).includes(n)).map(([i]) => +i), []);
check('correct places that the rules keep: Panama disease is not Panama (BDC-061863); United States before a comma (BDC-121450), Kenya before an underscore (GDC0157315), China before "Rivers" (GDC0196458), Kansas before "River" (BDC-067257)',
  [namesOf(F.GEO_N + 61863).includes('Panama'), namesOf(F.GEO_N + 121450).includes('United States'), namesOf(157315).includes('Kenya'), namesOf(196458).includes('China'), namesOf(F.GEO_N + 67257).includes('Kansas')], [false, true, true, true, true]);
check('Papua-New Guinea is Papua New Guinea, not Guinea (BDC-046512)', namesOf(F.GEO_N + 46512).filter(n => /Guinea/.test(n)), ['Papua New Guinea']);
check('the read sample of place matches is complete', [site.located.precision.read, site.located.precision.correct + site.located.precision.wrong + site.located.precision.unclear], [150, 150]);

// ---------------------------------------------------------------- suggestions while typing
const SG = await import('../assets/js/suggest.js');
const labels_ = async q => (await SG.suggestions(q)).map(x => x.label);
check('"ecor" suggests ecoregions', (await labels_('ecor')).includes('ecoregions'), true);
check('"cropp" suggests CropPol, written as in its title', (await labels_('cropp')).includes('CropPol'), true);
check('"zagr" suggests the place Zagros Mountains', (await SG.suggestions('zagr')).some(x => x.group === 'Places' && x.label === 'Zagros Mountains'), true);

// ---------------------------------------------------------------- vascular plants against a recount from the WCVP files
const PT = await import('../assets/js/plants.js');
const EP = read('./expected_plants.json'), pmeta = await PT.plantsMeta();
check('accepted species with areas', pmeta.species, EP.species_with_areas);
const rangeMismatch = [];
for (const [name, want] of Object.entries(EP.species)) {
  const r = await PT.speciesRange(name), got = r ? r.areas.map(([c, f]) => [c, f & 1]).sort() : null;
  if (JSON.stringify(got) !== JSON.stringify(want)) rangeMismatch.push(name);
}
check(`botanical areas of ${Object.keys(EP.species).length} species, a hybrid among them`, rangeMismatch, []);
const areaMismatch = [];
for (const [code, want] of Object.entries(EP.areas)) {
  const A = await PT.areaPlants(code), nat = A.species.filter(x => !(x[2] & 1)).length, row = pmeta.areas.find(a => a[0] === code);
  if (JSON.stringify([nat, A.species.length - nat]) !== JSON.stringify(want) || JSON.stringify(row.slice(2)) !== JSON.stringify(want)) areaMismatch.push(code);
}
check(`native and introduced species of ${Object.keys(EP.areas).length} botanical areas`, areaMismatch, []);

// ---------------------------------------------------------------- numbers typed into the pages and the build stamp
const total = site.stats.geo.entries + site.stats.bio.entries;
const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');
check('index.html states the number of entries', html.includes(fmt(total) + ' entries'), true);
check('README states the entries of each release', [fmt(site.stats.geo.entries), fmt(site.stats.bio.entries), fmt(total), fmt(site.series_items),
  fmt(site.stats.geo.record_class.series), fmt(site.stats.bio.with_region)].every(n => readme.includes(n)), true);
check('README gives the entries located in each way as site.json', ['coordinates', 'named_only', 'region_only', 'global', 'unplaced'].filter(k => !readme.includes('| ' + fmt(site.located[k]) + ' |')), []);
check('biodiversity entries with and without a region add up', site.stats.bio.with_region + site.stats.bio.no_region, site.stats.bio.entries);
const about = fs.readFileSync(new URL('../content/about.html', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../assets/js/app.js', import.meta.url), 'utf8');
const filled = new Set([...app.slice(app.indexOf('const values = {')).matchAll(/(\w+):/g)].map(m => m[1]));
check('every number of the about page is filled in by the site', [...about.matchAll(/data-stat="(\w+)"/g)].map(m => m[1]).filter(k => !filled.has(k)), []);
const js = fs.readdirSync(new URL('../assets/js/', import.meta.url)).filter(f => f.endsWith('.js')).map(f => '../assets/js/' + f);
const stamps = ['../index.html', ...js].flatMap(p => [...fs.readFileSync(new URL(p, import.meta.url), 'utf8').matchAll(/(?:\?v=|VERSION = ')([0-9a-f]{10})/g)].map(m => m[1]));
check('one build stamp in all script, style and data URLs', [stamps.length > 8, new Set(stamps).size], [true, 1]);
process.exit(failed ? 1 : 0);
