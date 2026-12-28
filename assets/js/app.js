// GeoBio Atlas: router and pages (explore map, search, dataset page, about).
import { Index, live, getJSON, fmt, esc, cap, DECADES, safeUrl } from './core.js?v=a72284f49e';
import { WorldMap, loadGrid, GEO_PAL, BIO_PAL } from './map.js?v=a72284f49e';

const app = document.getElementById('app');
const index = new Index();
// Each page load gets a number; work that finishes after the reader has moved to another page is dropped.
let viewToken = 0;
const stale = token => token !== viewToken;
const GL = { vascular_plants: 'Vascular plants', multi_taxon: 'Several groups', algae_protists: 'Algae and protists', other_insects: 'Other insects', fishes: 'Fishes', mammals: 'Mammals', other_invertebrates: 'Other invertebrates', birds: 'Birds', fungi_lichens: 'Fungi and lichens', cnidarians: 'Cnidarians', molluscs: 'Molluscs', reptiles: 'Reptiles', bees: 'Bees', microorganisms: 'Microorganisms', crustaceans: 'Crustaceans', amphibians: 'Amphibians', butterflies_moths: 'Butterflies and moths', beetles: 'Beetles', arachnids: 'Arachnids', pollinators: 'Pollinators', bryophytes: 'Bryophytes' };
const TL = { abundance_monitoring: 'Abundance and monitoring', physiology_behaviour: 'Physiology and behaviour', distribution_ranges: 'Distribution and ranges', unclassified: 'Not classified', interactions: 'Interactions', traits: 'Traits', movement_tracking: 'Movement and tracking', pathogens_parasites: 'Pathogens and parasites', images_sound: 'Images and sound', phylogeny: 'Phylogeny', genetic: 'Genetic', checklists_taxonomy: 'Checklists and taxonomy' };
// Scientific names used to look up a taxon group in GBIF and iNaturalist.
const TAXA = { birds: 'Aves', mammals: 'Mammalia', amphibians: 'Amphibia', reptiles: 'Reptilia', butterflies_moths: 'Lepidoptera', beetles: 'Coleoptera', other_insects: 'Insecta', arachnids: 'Arachnida', molluscs: 'Mollusca', fungi_lichens: 'Fungi', vascular_plants: 'Tracheophyta', cnidarians: 'Cnidaria', bryophytes: 'Bryophyta' };
const WORDS = { bird: 'birds', birds: 'birds', aves: 'birds', mammal: 'mammals', mammals: 'mammals', amphibian: 'amphibians', amphibians: 'amphibians', frogs: 'amphibians', reptile: 'reptiles', reptiles: 'reptiles', butterfly: 'butterflies_moths', butterflies: 'butterflies_moths', moths: 'butterflies_moths', lepidoptera: 'butterflies_moths', beetle: 'beetles', beetles: 'beetles', insect: 'other_insects', insects: 'other_insects', spiders: 'arachnids', arachnids: 'arachnids', molluscs: 'molluscs', fungi: 'fungi_lichens', plants: 'vascular_plants', plant: 'vascular_plants', cnidarians: 'cnidarians', mosses: 'bryophytes', bryophytes: 'bryophytes' };
// Example places, as the 2-degree cells that hold them.
const JUMPS = [['Andong, Korea', 4834], ['Manaus, Amazon', 8339], ['Swiss Alps', 3874], ['Serengeti–Mara', 8207], ['Great Barrier Reef', 9883]];
const NON_GLOBAL_GEO = 'c("regional", "multi-continent", "not stated")';
const NON_GLOBAL_BIO = 'c("regional", "multi-continent", "continental", "national", "not stated")';
const FACETS = ['cat', 'theme', 'group', 'gtype', 'btype', 'lic', 'acc', 'decade'];
const glabel = k => GL[k] || cap(k.replace(/_/g, ' '));
const tlabel = k => TL[k] || cap(k.replace(/_/g, ' '));
const bars = (list, cls = '') => list.map(t => `<div class="bar ${cls}"><div>${esc(t.label)}<div class="track"><i style="width:${t.w}%"></i></div></div><span>${fmt(t.n)}</span></div>`).join('');
const hash = (path, params) => { const s = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v !== null && v !== undefined)).toString(); return `#/${path}${s ? '?' + s : ''}`; };

// Seas and oceans take the article in running text; continents do not.
const theName = r => (/^(Asia|Africa|Europe|North America|South America|Oceania|Antarctica)$/.test(r) ? r : 'the ' + r);
const orList = rs => rs.map(theName).join(' or ');
const validCell = (v, g) => (/^\d+$/.test(String(v ?? '')) && +v < g.nr * g.nc ? +v : null);

function cellInfo(g, cell) {
  const r = Math.floor(cell / g.nc), c = cell % g.nc, lat1 = 90 - r * g.res, lat0 = lat1 - g.res, lon0 = -180 + c * g.res, lon1 = lon0 + g.res;
  const ns = (a, b) => `${Math.abs(Math.min(a, b))}–${Math.abs(Math.max(a, b))}°${b > 0 ? 'N' : 'S'}`;
  const ew = (a, b) => `${Math.abs(a)}–${Math.abs(b)}°${b > 0 ? 'E' : 'W'}`;
  const country = g.cc[cell] >= 0 ? g.names[g.cc[cell]] : '', water = g.wa[cell] >= 0 ? g.waters[g.wa[cell]] : '';
  const continent = g.ct[cell] >= 0 ? g.continents[g.ct[cell]] : '';
  const regions = g.key[cell] >= 0 ? g.keys[g.key[cell]] : [], shown = regions.filter(x => x !== 'Antarctic Ocean');
  return { lat0, lat1, lon0, lon1, label: `${ns(lat0, lat1)}, ${ew(lon0, lon1)}`, country, water, continent, regions, shown,
    name: country || water, sub: country ? continent : shown.length ? shown.join(' · ') : 'A sea without a region in the biodiversity catalogue' };
}

// ---------------------------------------------------------------- explore
async function exploreView(params) {
  const token = viewToken;
  const site = await getJSON('data/map/site.json').catch(() => null);
  if (stale(token)) return;
  if (!site) { app.innerHTML = '<div class="wrap section"><p>The map data did not load.</p></div>'; return; }
  const S = site.stats;
  app.innerHTML = `
  <section class="hero"><div class="wrap">
    <div style="flex:999 1 560px">
      <h1>Find the data that covers any place on Earth</h1>
      <p class="lead">One map over two open catalogues: ${fmt(S.geo.entries)} geospatial dataset entries and ${fmt(S.bio.entries)} biodiversity dataset entries, with live species records from GBIF and iNaturalist. Click a place, or search for a theme, a group of organisms or any word in a dataset title.</p>
      <form class="qform" id="hform" role="search"><label class="sr" for="hq">Search the atlas</label>
        <div class="qbox"><input id="hq" autocomplete="off" placeholder="Try birds, soil moisture, bees, glaciers, land cover">
        <button class="btn accent" type="submit">Search</button></div><div class="sug" id="sug" hidden></div></form>
    </div>
    <dl class="figs"><div><dt>Geospatial dataset entries</dt><dd>${fmt(S.geo.entries)}</dd></div><div><dt>Items inside ${fmt(S.geo.record_class.series)} geospatial series</dt><dd>${fmt(site.series_items)}</dd></div>
      <div><dt>Biodiversity dataset entries</dt><dd>${fmt(S.bio.entries)}</dd></div><div><dt>Geospatial entries with global coverage</dt><dd>${fmt(site.geo_global.n)}</dd></div></dl>
  </div></section>
  <section class="band" aria-labelledby="maph"><div class="wrap">
    <div class="tools"><h2 id="maph" style="font-size:24px">Where the data are</h2>
      <div class="seg" role="group" aria-label="Map layer"><button type="button" data-mode="geo" aria-pressed="true">Geospatial coverage</button><button type="button" class="bio" data-mode="bio" aria-pressed="false">Biodiversity by region</button></div>
      <label id="themeL">Theme <select id="theme"><option value="-1">All themes</option></select></label>
      <label id="fpL" style="color:#33454c"><input type="checkbox" id="fp" checked style="width:20px;height:20px;accent-color:#0f4c5c"> Only footprints of at most 25 cells</label>
      <label id="groupL" hidden>Taxon group <select id="group"><option value="-1">All groups</option></select></label>
      <div class="jumps"><span class="small muted">Jump to</span>${JUMPS.map(([l, c]) => `<button class="pill" type="button" data-cell="${c}">${esc(l)}</button>`).join('')}</div>
    </div>
    <div class="split"><div class="main"><div id="mapbox" class="map"><div class="veil">Loading the map and both catalogues…</div></div>
      <div class="legend" id="legend"></div><p class="small muted" id="method" style="max-width:860px"></p></div>
      <aside class="panel scroll" id="panel" aria-live="polite" aria-label="What is here"><p class="muted">Loading…</p></aside></div>
  </div></section>
  <section class="wrap section" aria-labelledby="insideh">
    <h2 id="insideh" style="max-width:900px">Climate, oceans and water lead the geospatial side; vascular plants lead the biodiversity side</h2>
    <p class="muted" style="max-width:760px;margin:12px 0 28px">Entry counts by theme and by taxon group. An entry can have several themes or groups, so the bars do not add up to the totals.</p>
    <div class="cols"><div><h3 style="font-size:19px;margin-bottom:12px;color:var(--petrol)">Geospatial entries by theme</h3><div class="bars-wide" id="tbars"></div></div>
      <div><h3 style="font-size:19px;margin-bottom:12px;color:var(--green)">Biodiversity entries by taxon group</h3><div class="bars-wide green" id="gbars"></div></div></div>
  </section>
  <section class="band" id="access"><div class="wrap section cols">
    <div><h2>Use the same catalogues in R</h2><p class="muted" style="margin:10px 0 18px;max-width:620px">Two R packages download each release, check its checksums and search, filter and cite its entries offline. They read the same release files as this site; their search rules differ from the site's, so the lists can differ a little.</p>
<pre class="code"># Geospatial catalogue (geodatacat)
library(geodatacat)
gd_download()   # once: the full release
soil   &lt;- gd_search("soil")
andong &lt;- gd_filter(gd_catalogue(), point = c(128.78, 36.55),
                    extent = c("regional", "multi-continent"))

# Biodiversity catalogue (biodatacat)
library(biodatacat)
bd_download()   # once: the full release
birds &lt;- bd_search("birds")
bd_cite(birds, format = "bibtex")</pre>
      <p class="small" style="margin-top:10px"><a href="https://github.com/ehsanrahimi666/geodatacat">geodatacat on GitHub</a> · <a href="https://github.com/ehsanrahimi666/biodatacat">biodatacat on GitHub</a></p></div>
    <div class="panel" id="cite"><h2 style="font-size:24px;margin-bottom:12px">Cite the catalogues</h2>${CITES}</div>
  </div></section>`;

  const [{ w, g }, ci] = await Promise.all([loadGrid(), getJSON('data/map/cells_index.json')])
    .catch(e => { if (!stale(token)) app.querySelector('.veil').textContent = 'The map data did not load (' + e.message + ').'; throw e; });
  const recParts = await Promise.all(g.parts.records.map(n => getJSON(`data/map/${n}.json`)));
  if (stale(token)) return;
  const cells = Object.assign(ci, { records: recParts.flat() });
  const st = { mode: 'geo', fp: true, theme: -1, group: -1, sel: validCell(params.get('cell'), g) ?? 4834 };
  const tmax = Math.max(...Object.values(site.stats.geo.themes)), gmax = Math.max(...Object.values(site.stats.bio.groups));
  app.querySelector('#tbars').innerHTML = bars(Object.entries(site.stats.geo.themes).map(([t, n]) => ({ label: cap(t), n, w: 100 * n / tmax })));
  app.querySelector('#gbars').innerHTML = bars(Object.entries(site.stats.bio.groups).map(([k, n]) => ({ label: glabel(k), n, w: 100 * n / gmax })));
  const themeSel = app.querySelector('#theme'), groupSel = app.querySelector('#group');
  themeSel.insertAdjacentHTML('beforeend', g.themes.map((t, i) => `<option value="${i}">${esc(cap(t))}</option>`).join(''));
  groupSel.insertAdjacentHTML('beforeend', site.bio_groups.map((k, i) => `<option value="${i}">${esc(glabel(k))}</option>`).join(''));

  const map = new WorldMap(app.querySelector('#mapbox'), { w, g }, { onSelect: cell => { st.sel = cell; panel(); } });
  function layer() {
    let values, legendTitle, method;
    if (st.mode === 'geo') {
      values = st.theme < 0 ? (st.fp ? g.small : g.total) : (st.fp ? g.tsmall[st.theme] : g.theme[st.theme]);
      legendTitle = (st.fp ? 'Entries with footprints of at most 25 cells, per 2° cell' : 'All geospatial entries with a box, per 2° cell') + (st.theme < 0 ? '' : ': ' + g.themes[st.theme]);
      method = (st.fp ? `Each 2° cell counts the entries whose bounding box overlaps it and covers at most 25 cells (for a square box, about 10° × 10°): ${fmt(g.n_small)} of the ${fmt(g.n_boxed)} non-global entries with a box. Untick the box to add larger footprints. ` : `Each 2° cell counts the ${fmt(g.n_boxed)} non-global entries whose bounding box overlaps it, continent-wide boxes included. `)
        + `The ${fmt(site.geo_global.n)} global entries cover every cell and are not drawn, nor are ${fmt(S.geo.placeholder_boxes)} placeholder boxes at 0°, 0°. Colour classes are quantiles of the cells with data: about equal numbers of cells per class, and fewer classes where many cells share a count.`;
    } else {
      const per = site.bio_keys.map(b => (st.group < 0 ? b.n : b.groups[st.group]));
      values = g.key.map(i => (i < 0 ? 0 : per[i]));
      legendTitle = (st.group < 0 ? 'Biodiversity entries' : glabel(site.bio_groups[st.group]) + ' entries') + ' per continent, sea or ocean';
      method = `Biodiversity entries carry continent, sea or ocean names, not coordinates, so each region gets one colour (logarithmic classes); a sea cell counts the entries that name the sea or its ocean. ${fmt(site.bio_no_region)} entries name no region and ${fmt(site.bio_global.n)} global entries are not drawn; search finds them all.`;
    }
    const leg = map.setLayer(values, st.mode === 'geo' ? GEO_PAL : BIO_PAL, st.mode === 'geo' ? 'quantile' : 'log');
    app.querySelector('#legend').innerHTML = `<strong>${esc(legendTitle)}</strong>` + leg.map(l => `<span><i style="background:${l.color}"></i>${l.text}</span>`).join('');
    app.querySelector('#method').textContent = method;
    app.querySelectorAll('.seg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === st.mode)));
    app.querySelector('#themeL').hidden = app.querySelector('#fpL').hidden = st.mode !== 'geo';
    app.querySelector('#groupL').hidden = st.mode !== 'bio';
  }
  function rec(i) {
    const r = cells.records[i], u = r[10].startsWith('d:') ? 'https://doi.org/' + r[10].slice(2) : r[10];
    const meta = [cells.hosts[r[2]], r[3] || 'year not given', r[4].slice(0, 2).map(t => cap(g.themes[t])).join(', '), cells.resolution[r[6]] === 'not stated' ? '' : cells.resolution[r[6]]].filter(Boolean).join(' · ');
    return `<div class="item"><a href="#/dataset/GDC${String(r[0]).padStart(7, '0')}">${esc(r[1])}</a><div>${esc(meta)} · <a href="${esc(safeUrl(u))}" rel="noopener">source ↗</a></div></div>`;
  }
  function panel() {
    const cell = st.sel, info = cellInfo(g, cell), b = site.bio_keys[g.key[cell]] || { n: 0, groups: [] }, geoN = g.total[cell];
    const th = g.themes.map((t, i) => ({ label: cap(t), n: g.theme[i][cell] })).filter(t => t.n > 0).sort((a, c) => c.n - a.n).slice(0, 8).map(t => ({ ...t, w: Math.max(2, 100 * t.n / geoN) }));
    const gr = site.bio_groups.map((k, i) => ({ label: glabel(k), n: b.groups[i] || 0 })).filter(t => t.n > 0).sort((a, c) => c.n - a.n).slice(0, 6).map(t => ({ ...t, w: Math.max(2, 100 * t.n / Math.max(1, b.n)) }));
    const nobox = site.geo_region_nobox[info.country ? info.continent : 'oceans'] || 0, place = info.country ? info.continent : 'the oceans';
    const rnames = info.regions.map(x => `"${x}"`).join(', ');
    const rcode = `library(geodatacat)\ngd_download()   # once\nhere <- gd_filter(gd_catalogue(), bbox = c(${info.lon0}, ${info.lat0}, ${info.lon1}, ${info.lat1}),\n                  extent = ${NON_GLOBAL_GEO})`
      + (info.regions.length ? `\n\nlibrary(biodatacat)\nbd_download()   # once\nnamed <- bd_filter(bd_catalogue(), region = c(${rnames}),\n                   extent = ${NON_GLOBAL_BIO})` : '');
    const wkt = encodeURIComponent(`POLYGON((${info.lon0} ${info.lat0},${info.lon1} ${info.lat0},${info.lon1} ${info.lat1},${info.lon0} ${info.lat1},${info.lon0} ${info.lat0}))`);
    const p = app.querySelector('#panel');
    p.innerHTML = `<p class="small muted" style="margin:0">What is here · 2° cell ${esc(info.label)}</p>
      <h3 style="font-size:28px;font-weight:800;margin:4px 0 2px">${esc(info.name)}</h3><p class="small muted" style="margin:0">${esc(info.sub)}</p>
      <div class="tiles"><div class="tile"><b>${fmt(geoN)}</b><span>geospatial entries whose footprint covers this cell</span></div>
        <div class="tile bio"><b>${fmt(b.n)}</b><span>${info.shown.length ? `biodiversity entries that name ${esc(orList(info.shown))}` : 'biodiversity entries: this sea has no region in the catalogue'}</span></div></div>
      <p class="small muted" style="margin:-4px 0 12px">${fmt(g.small[cell])} of the geospatial entries have a footprint of at most 25 cells. Not counted here: ${fmt(site.geo_global.n)} global geospatial entries, ${fmt(site.bio_global.n)} global biodiversity entries${nobox ? ` and ${fmt(nobox)} geospatial entries located only by a place name in ${esc(place)}` : ''}. An entry listed in both catalogues is counted in both.</p>
      <a class="btn dark" href="${hash('search', { cell })}">See all ${fmt(geoN + b.n)} entries for this cell${info.shown.length ? ' and its region' : ''}</a>
      <h4>Themes covering this cell</h4>${bars(th)}
      <h4>Local datasets (footprint of at most 4 cells)</h4>${cells.local[cell].length ? cells.local[cell].map(rec).join('') : '<p class="small muted">None in the core set for this cell.</p>'}
      <h4>Most specific regional layers</h4>${cells.regional[cell].map(rec).join('')}
      ${info.shown.length ? `<h4>Biodiversity datasets for ${esc(orList(info.shown))}, by group</h4>${bars(gr, 'green')}` : ''}
      <h4>Species records here</h4><div class="live" id="live">Asking GBIF and iNaturalist…</div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px"><a class="pill" href="https://www.gbif.org/occurrence/search?geometry=${wkt}" rel="noopener">Open this cell in GBIF ↗</a>
        <a class="pill" href="https://www.inaturalist.org/observations?nelat=${info.lat1}&nelng=${info.lon1}&swlat=${info.lat0}&swlng=${info.lon0}" rel="noopener">Observations on iNaturalist ↗</a></div>
      <h4>Get these lists in R</h4><pre class="code">${esc(rcode)}</pre><button class="btn dark" type="button" id="copy" style="margin-top:8px">Copy R code</button>`;
    p.querySelector('#copy').addEventListener('click', e => navigator.clipboard?.writeText(rcode).then(() => { e.target.textContent = 'Copied'; }, () => {}));
    map.select(cell);
    live.cell(info.lon0, info.lat0, info.lon1, info.lat1).then(L => {
      if (st.sel !== cell) return;
      p.querySelector('#live').innerHTML = `<p style="margin:0 0 8px">In this cell: <strong>${fmt(L.gbif)}</strong> GBIF occurrence records and <strong>${fmt(L.obs)}</strong> iNaturalist observations, with <strong>${fmt(L.species)}</strong> species at research grade.</p>
        ${L.top.length ? '<p style="margin:0 0 6px;font-weight:600">Most observed on iNaturalist</p>' + L.top.map(x => `<div class="row"><span>${esc(x.common)} <em class="muted">${esc(x.name)}</em></span><span class="num">${fmt(x.count)}</span></div>`).join('') : ''}
        <p class="small muted" style="margin:8px 0 0">Live counts from the GBIF and iNaturalist APIs.</p>`;
    }).catch(() => { if (st.sel === cell) p.querySelector('#live').textContent = 'GBIF or iNaturalist did not answer. Use the links below.'; });
  }
  app.querySelectorAll('.seg button').forEach(bt => bt.addEventListener('click', () => { st.mode = bt.dataset.mode; layer(); }));
  themeSel.addEventListener('change', () => { st.theme = +themeSel.value; layer(); });
  groupSel.addEventListener('change', () => { st.group = +groupSel.value; layer(); });
  app.querySelector('#fp').addEventListener('change', e => { st.fp = e.target.checked; layer(); });
  app.querySelectorAll('.jumps button').forEach(bt => bt.addEventListener('click', () => { st.sel = validCell(bt.dataset.cell, g) ?? st.sel; panel(); }));
  layer(); panel();

  const hq = app.querySelector('#hq'), sug = app.querySelector('#sug');
  hq.addEventListener('input', () => {
    const q = hq.value.trim().toLowerCase();
    if (q.length < 2) { sug.hidden = true; return; }
    const items = [{ label: `Search all datasets for “${hq.value.trim()}”`, kind: 'Titles, keywords, taxon groups and themes', go: () => { location.hash = hash('search', { q: hq.value.trim() }); } }];
    site.bio_groups.forEach((k, i) => { const l = glabel(k); if (l.toLowerCase().includes(q) || k.includes(q)) items.push({ label: l, kind: 'Taxon group · shows the biodiversity map', n: site.stats.bio.groups[k], go: () => { st.mode = 'bio'; st.group = i; groupSel.value = String(i); layer(); } }); });
    g.themes.forEach((t, i) => { if (t.includes(q)) items.push({ label: cap(t), kind: 'Theme · shows the geospatial map', n: site.stats.geo.themes[t], go: () => { st.mode = 'geo'; st.theme = i; themeSel.value = String(i); layer(); } }); });
    sug.innerHTML = items.slice(0, 7).map((it, k) => `<button type="button" data-k="${k}"><span><b>${esc(it.label)}</b><small>${esc(it.kind)}</small></span><span class="num">${it.n ? fmt(it.n) : ''}</span></button>`).join('');
    sug.hidden = false;
    sug.querySelectorAll('button').forEach(bt => bt.addEventListener('click', () => { sug.hidden = true; items[+bt.dataset.k].go(); }));
  });
  app.querySelector('#hform').addEventListener('submit', e => { e.preventDefault(); if (hq.value.trim()) location.hash = hash('search', { q: hq.value.trim() }); });
}

// ---------------------------------------------------------------- search
async function searchView(p) {
  const token = viewToken;
  const q = p.get('q') || '', cell = validCell(p.get('cell'), { nr: 90, nc: 180 });
  const f = Object.fromEntries(FACETS.filter(k => p.has(k)).map(k => [k, +p.get(k)]));
  app.innerHTML = `<section class="band"><div class="wrap" style="padding-top:22px;padding-bottom:22px">
    <form class="qform" id="sform" role="search"><label class="sr" for="sq">Search the atlas</label><div class="qbox"><input id="sq" value="${esc(q)}" placeholder="Search titles, keywords, taxon groups and themes"><button class="btn accent" type="submit">Search</button></div></form>
    <h1 id="stitle" style="font-size:clamp(26px,3vw,34px);font-weight:800;margin:18px 0 4px">Searching…</h1><p class="muted" id="ssub" style="margin:0"></p></div></section>
    <div class="wrap section split" style="padding-top:24px"><aside class="facets" id="facets" aria-label="Filters"></aside>
    <div class="results" id="results"><p class="muted">Loading the search index (about 2 MB the first time)…</p></div><aside class="side" id="side"></aside></div>`;
  app.querySelector('#sform').addEventListener('submit', e => { e.preventDefault(); location.hash = hash('search', { q: app.querySelector('#sq').value.trim(), cell }); });
  let regions = [], place = '';
  if (cell !== null) { const { g } = await loadGrid(); const info = cellInfo(g, cell); regions = info.regions; place = `${info.name} (2° cell ${info.label})`; }
  let res;
  try { res = await index.run({ q, f, cell, regions }); } catch (e) { if (!stale(token)) app.querySelector('#results').innerHTML = `<p>The search index did not load (${esc(e.message)}).</p>`; return; }
  if (stale(token)) return;
  const m = index.meta;
  app.querySelector('#stitle').textContent = q ? `${fmt(res.total)} entries match “${q}”` : cell !== null ? `${fmt(res.total)} entries for ${place}` : `All ${fmt(res.total)} entries`;
  app.querySelector('#ssub').textContent = res.missing ? `No entry contains “${res.missing}”. Try a shorter or different word.`
    : (cell !== null ? (q ? `Within ${place}. ` : '') + 'Geospatial entries whose bounding box overlaps the cell, and biodiversity entries that name its continent, sea or ocean. Global entries are not listed, and an entry listed in both catalogues appears twice. ' : '')
      + (q ? 'Every word must appear in the title or in the themes, taxon groups, data types, realms, keywords (geospatial entries), host or repository, or regions of an entry; descriptions are not searched.' : '');
  const names = { cat: ['', 'Geospatial', 'Biodiversity'], theme: m.themes.map(cap), group: m.groups.map(glabel), gtype: m.geo_types.map(cap), btype: m.bio_types.map(tlabel), lic: m.licences, acc: m.access.map(cap), decade: DECADES };
  const titles = { cat: 'Catalogue', theme: 'Theme (geospatial)', group: 'Taxon group (biodiversity)', gtype: 'Data type (geospatial)', btype: 'Data type (biodiversity)', lic: 'Licence', acc: 'Access', decade: 'Publication year' };
  app.querySelector('#facets').innerHTML = `<h2 style="font-size:18px;margin-bottom:10px">Filter</h2>` + FACETS.map(k => {
    const counts = [...(res.facets[k] || new Map()).entries()].filter(([v]) => names[k][v]).sort((a, b) => b[1] - a[1]).slice(0, 12);
    if (!counts.length) return '';
    return `<fieldset><legend>${titles[k]}</legend>${counts.map(([v, n]) => `<button type="button" data-k="${k}" data-v="${v}" aria-pressed="${f[k] === v}"><span>${esc(names[k][v])}</span><span>${fmt(n)}</span></button>`).join('')}</fieldset>`;
  }).join('');
  app.querySelectorAll('#facets button').forEach(bt => bt.addEventListener('click', () => {
    const k = bt.dataset.k, v = +bt.dataset.v, next = { q, cell, ...f };
    if (f[k] === v) delete next[k]; else next[k] = v;
    location.hash = hash('search', next);
  }));
  const out = app.querySelector('#results');
  out.innerHTML = res.total ? `<p style="margin:0 0 8px;font-weight:600" id="shown"></p><div id="cards"></div><button class="btn" type="button" id="more">Show 20 more</button>` : '<p>No datasets match. Remove a filter or change the words.</p>';
  let shown = 0;
  async function more() {
    const recs = await index.records(res.ids.slice(shown, shown + 20));
    if (stale(token)) return;
    shown += 20;
    out.querySelector('#cards').insertAdjacentHTML('beforeend', recs.map(card).join(''));
    out.querySelector('#shown').textContent = `Showing ${fmt(Math.min(shown, res.total))} of ${fmt(res.total)}, ranked by words in the title, then core set, citations and recency`;
    out.querySelector('#more').hidden = shown >= res.total;
  }
  if (res.total) { out.querySelector('#more').addEventListener('click', more); await more(); }
  if (stale(token)) return;
  sidePanel(q, app.querySelector('#side'));
}

function card(r) {
  const chips = (r.cat === 1 ? r.tags.map(cap) : r.tags.map(glabel)).slice(0, 3).map(t => `<span class="chip${r.cat === 2 ? ' g' : ''}">${esc(t)}</span>`)
    .concat((r.cat === 1 ? r.types.map(cap) : r.types.filter(t => t !== 'unclassified').map(tlabel)).slice(0, 2).map(t => `<span class="chip${r.cat === 2 ? ' g' : ''}">${esc(t)}</span>`))
    .concat(r.regions.slice(0, 3).map(t => `<span class="chip">${esc(t)}</span>`)).join('');
  const first = (r.creators || '').split(';')[0].trim(), more = (r.creators || '').includes(';') || / et al\.$/.test(r.creators || '');
  const meta = [r.cat === 1 ? 'Geospatial' : 'Biodiversity', first ? first + (more && !/ et al\.$/.test(first) ? ' et al.' : '') : '', r.year, r.host].filter(Boolean).map(esc).join(' · ');
  const issue = r.issue ? `<p class="small" style="margin:6px 0 0;color:#8a3b12"><strong>Known issue:</strong> ${esc(r.issue)}</p>` : '';
  return `<article class="card"><h3><a href="#/dataset/${r.id}">${esc(r.title)}</a></h3><p class="meta">${meta}</p><div class="chips">${chips}</div>${issue}
    <div class="foot"><span>${esc(r.lic)}</span><span>${esc(cap(r.acc))}</span>${r.cit ? `<span>${fmt(r.cit)} citations reported by ${esc(r.citSource)}</span>` : ''}<a href="${esc(safeUrl(r.url))}" rel="noopener">Open at source ↗</a></div></article>`;
}

async function sidePanel(q, el) {
  const token = viewToken;
  if (!el) return;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const grp = words.map(w => WORDS[w]).find(Boolean);
  const name = grp ? TAXA[grp] : (/^[A-Z][a-z]+( [a-z]+)?$/.test(q.trim()) ? q.trim() : null);
  if (!name) { el.innerHTML = `<div class="panel small"><h2 style="font-size:18px;margin-bottom:8px">Species records</h2><p class="muted" style="margin:0">Search a group of organisms (such as birds or beetles) or a scientific name (such as Apis mellifera) to see live counts from GBIF and iNaturalist.</p></div>`; return; }
  el.innerHTML = `<div class="panel"><h2 style="font-size:18px">Species records for ${esc(name)}</h2><p class="muted small">Asking GBIF and iNaturalist…</p></div>`;
  try {
    const t = await live.taxon(name);
    if (stale(token)) return;
    if (!t) { el.innerHTML = `<div class="panel small"><p class="muted" style="margin:0">GBIF has no exact name match for “${esc(name)}”.</p></div>`; return; }
    el.innerHTML = `<div class="panel"><h2 style="font-size:18px;margin-bottom:6px">Species records for ${esc(t.name)}</h2><p class="small muted" style="margin:0 0 10px">${esc(cap(String(t.rank || '').toLowerCase()))}, GBIF taxon key ${t.key}${t.inat ? `, iNaturalist taxon ${t.inat.id}` : ''}</p>
      <div class="tiles" style="margin:0 0 10px"><div class="tile"><b>${fmt(t.gbif)}</b><span>occurrence records in GBIF</span></div>${t.inat && t.inat.rg !== null ? `<div class="tile bio"><b>${fmt(t.inat.rg)}</b><span>research-grade observations on iNaturalist</span></div>` : ''}</div>
      <p class="small muted">Live counts. Research-grade iNaturalist observations with an open licence are also shared with GBIF, so the two overlap. Cite the DOI of any GBIF download you use.</p>
      <div style="display:flex;flex-wrap:wrap;gap:8px"><a class="pill" href="https://www.gbif.org/occurrence/search?taxon_key=${t.key}" rel="noopener">Search in GBIF ↗</a>${t.inat ? `<a class="pill" href="https://www.inaturalist.org/observations?taxon_id=${t.inat.id}" rel="noopener">Search in iNaturalist ↗</a>` : ''}</div>
      <h3 style="font-size:15px;margin:14px 0 6px">Download with a citable DOI in R</h3><pre class="code">library(rgbif)\n# needs a GBIF account: GBIF_USER, GBIF_PWD and GBIF_EMAIL in .Renviron\nocc_download(pred("taxonKey", ${t.key}), format = "SIMPLE_CSV",\n             checklistKey = "d7dddbf4-2cf0-4f39-9b2a-bb099caae36c")  # GBIF Backbone, as the key</pre></div>`;
  } catch (e) { el.innerHTML = `<div class="panel small"><p class="muted" style="margin:0">GBIF or iNaturalist did not answer (${esc(e.message)}).</p></div>`; }
}

// ---------------------------------------------------------------- dataset page
async function datasetView(id) {
  const token = viewToken;
  app.innerHTML = `<div class="wrap section"><p class="muted">Loading ${esc(id)}…</p></div>`;
  const idx = Index.indexOf(id);
  const [r] = idx === null ? [] : await index.records([idx]).catch(() => []);
  if (stale(token)) return;
  if (!r) { app.innerHTML = `<div class="wrap section"><h1 style="font-size:32px">No entry ${esc(id)}</h1><p><a href="#/search">Search the catalogues</a></p></div>`; return; }
  const sim = r.title.split(/\s+/).filter(w => w.length > 4).slice(0, 3).join(' ');
  const labels = r.cat === 1 ? r.tags.map(cap) : r.tags.map(glabel);
  const types = r.cat === 1 ? r.types.map(cap) : r.types.map(tlabel);
  const rows = [['Entry', `${r.id} in the ${r.cat === 1 ? 'geospatial catalogue, release 1.0.0' : 'biodiversity catalogue, release 1.0.1'}`],
    ['Link', `<a href="${esc(safeUrl(r.url))}" rel="noopener">${esc(r.doi ? 'doi:' + r.doi : r.url)}</a>`], ['Creators', esc(r.creators || 'not stated')],
    [r.cat === 1 ? 'Host and year' : 'Repository and year', esc([r.host || 'host not stated', r.year && r.odd ? r.year + ' (implausible year, as published)' : r.year].filter(Boolean).join(', '))],
    ['Record class', esc(r.cls)], [r.cat === 1 ? 'Themes' : 'Taxon groups', esc(labels.join(', ') || 'none assigned')], ['Data types', esc(types.join(', ') || 'none assigned')],
    ...(r.cat === 1 ? [['Resolution', esc(r.res)], ['Period covered', esc(r.period || 'not stated')], ['Bounding box', r.placeholder ? 'W 0, S 0, E 0, N 0 in the source record (a placeholder; not on the map)' : r.bbox ? esc(`W ${r.bbox[0]}, S ${r.bbox[1]}, E ${r.bbox[2]}, N ${r.bbox[3]}`) : 'none']] : [['Realm', esc((r.realms || []).join(', ') || 'not stated')]]),
    ['Extent and regions', esc([r.ext, r.regions.join(', ')].filter(Boolean).join(' · '))], ['Licence and access', esc(`${r.lic} · ${r.acc}`)], [`Citations (${r.citSource}, at harvest)`, fmt(r.cit)], ...(r.issue ? [['Known issue', `<strong style="color:#8a3b12">${esc(r.issue)}</strong>`]] : [])];
  const rcode = r.cat === 1 ? `library(geodatacat)\ngd_download()   # once: the full release\nx <- gd_catalogue()\nx[x$entry_id == "${r.id}", ]`
    : `library(biodatacat)\nbd_download()   # once: the full release\nx <- bd_catalogue()\nx[x$entry_id == "${r.id}", ]`;
  app.innerHTML = `<div class="wrap section" style="padding-top:22px"><nav aria-label="Breadcrumb" class="small muted" style="margin-bottom:14px"><a href="#/search">Search</a> › ${esc(r.id)}</nav>
    <div class="split" style="gap:32px"><div class="main" style="flex-basis:600px">
      <p style="margin:0 0 6px;font-size:14px;font-weight:600;color:${r.cat === 1 ? 'var(--petrol)' : 'var(--green)'}">${r.cat === 1 ? 'Geospatial dataset' : 'Biodiversity dataset'}${labels.length ? ' · ' + esc(labels.slice(0, 3).join(', ')) : ''}</p>
      <h1 style="font-size:clamp(28px,3.2vw,38px);font-weight:800;max-width:900px">${esc(r.title)}</h1>
      <p class="muted" style="margin:10px 0 18px">${esc([r.creators, r.year, r.host].filter(Boolean).join(' · '))}</p>
      <div style="display:flex;flex-wrap:wrap;gap:10px;margin-bottom:22px"><a class="btn accent" href="${esc(safeUrl(r.url))}" rel="noopener">Open the dataset${r.host ? ' at ' + esc(r.host) : ''} ↗</a>
        <button class="btn" type="button" id="citeBtn">Cite this dataset</button>${sim ? `<a class="btn" href="${hash('search', { q: sim })}">Similar datasets</a>` : ''}</div>
      <div class="live" id="citeBox" hidden style="margin-bottom:20px;font-size:14px"></div>
      <h2 style="font-size:20px;margin-bottom:8px">Description</h2><div id="desc"><p class="muted">${r.doi ? 'Asking DataCite…' : 'The catalogue record has no description; open the dataset for details.'}</p></div>
      <h2 style="font-size:20px;margin:24px 0 10px">Catalogue record</h2><table class="t" style="max-width:820px"><tbody>${rows.map(([k, v]) => `<tr><th scope="row">${k}</th><td>${v}</td></tr>`).join('')}</tbody></table>
      <h2 style="font-size:20px;margin:26px 0 8px">Find it again in R</h2><pre class="code" style="max-width:820px">${esc(rcode)}</pre></div>
    <aside style="flex:1 1 360px;max-width:440px"><div class="panel"><h2 style="font-size:18px;margin-bottom:6px">Where the metadata place it</h2><div id="mini"></div><p class="small muted" id="whereNote" style="margin:8px 0 0"></p></div>
      <div class="panel" style="margin-top:16px" id="dcPanel"><h2 style="font-size:18px;margin-bottom:8px">From DataCite, live</h2><p class="small muted" style="margin:0">${r.doi ? 'Loading…' : 'This entry has no DOI.'}</p></div></aside></div></div>`;
  let citation = `${r.creators ? r.creators + ' ' : ''}(${r.year && !r.odd ? r.year : 'n.d.'}). ${r.title}.${r.host ? ' ' + r.host + '.' : ''} ${r.url}`;
  app.querySelector('#citeBtn').addEventListener('click', () => { const b = app.querySelector('#citeBox'); b.hidden = !b.hidden; b.textContent = citation; });
  const w = await getJSON('data/map/world110.json'), proj = window.d3.geoEqualEarth().scale(w.scale).translate(w.translate);
  if (stale(token)) return;
  let boxPath = '', pointMark = '';
  if (r.bbox && r.bbox[0] === r.bbox[2] && r.bbox[1] === r.bbox[3] && !r.placeholder) {
    const q = proj([r.bbox[0], r.bbox[1]]);
    if (q) pointMark = `<circle cx="${q[0]}" cy="${q[1]}" r="7" fill="rgba(192,57,31,0.35)" stroke="#c0391f" stroke-width="2"></circle>`;
  } else if (r.bbox && !r.placeholder) {
    const [x0, y0, x1, y1] = r.bbox, e = x1 < x0 ? x1 + 360 : x1, ring = [];
    for (let k = 0; k <= 16; k++) ring.push([x0 + (e - x0) * k / 16, y0]);
    for (let k = 0; k <= 16; k++) ring.push([e - (e - x0) * k / 16, y1]);
    boxPath = 'M' + ring.map(([lo, la]) => proj([lo > 180 ? lo - 360 : lo, la]).join(',')).join('L') + 'Z';
  }
  app.querySelector('#mini').innerHTML = `<svg viewBox="0 0 1000 487" style="width:100%;height:auto;display:block" role="img" aria-label="World map of the dataset's location"><path d="${w.sphere}" fill="#e8f0f2"></path>
    ${w.countries.map(c => `<path d="${c.d}" fill="${r.cat === 2 && c.c.some(x => r.regions.includes(x)) ? '#41ab5d' : '#d9e1e3'}" stroke="#fff" stroke-width="0.4"></path>`).join('')}
    ${boxPath ? `<path d="${boxPath}" fill="rgba(192,57,31,0.25)" stroke="#c0391f" stroke-width="2" vector-effect="non-scaling-stroke"></path>` : ''}${pointMark}</svg>`;
  const wrong = r.issue && /swapped|wrong sign/.test(r.issue) ? ' The box is known to be wrong; see the known issue.' : '';
  app.querySelector('#whereNote').textContent = r.placeholder ? 'The source record gives (0, 0, 0, 0) as its box, a placeholder, so the entry is not on the map.'
    : pointMark ? 'The red circle marks the point given by the source.' + wrong
    : r.bbox ? 'The red outline is the bounding box given by the source.' + wrong
    : r.cat === 2 ? (r.regions.length ? `The record names ${r.regions.join(', ')} but gives no coordinates.` : 'The record names no continent or ocean.') : r.ext === 'global' ? 'A global dataset.' : 'The record gives no bounding box.';
  if (!r.doi) return;
  try {
    const a = await live.datacite(r.doi);
    if (stale(token)) return;
    const desc = (a.descriptions || []).find(d => d.description)?.description || '';
    app.querySelector('#desc').innerHTML = desc ? `<p style="max-width:760px;white-space:pre-line">${esc(desc.replace(/<[^>]+>/g, '').slice(0, 1500))}${desc.length > 1500 ? '…' : ''}</p>` : '<p class="muted">DataCite has no description for this DOI.</p>';
    const cr = (a.creators || []).map(c => c.name).filter(Boolean);
    if (cr.length) citation = `${cr.slice(0, 10).join('; ')}${cr.length > 10 ? ' et al.' : ''} (${a.publicationYear}). ${(a.titles || [])[0]?.title || r.title}${a.version ? ' (Version ' + a.version + ')' : ''}. ${a.publisher?.name || a.publisher || ''}. https://doi.org/${r.doi}`;
    const subj = (a.subjects || []).map(s => s.subject).filter(Boolean).slice(0, 14);
    app.querySelector('#dcPanel').innerHTML = `<h2 style="font-size:18px;margin-bottom:8px">From DataCite, live</h2>
      <div class="tiles" style="margin:0 0 10px"><div class="tile"><b>${fmt(a.citationCount)}</b><span>citations</span></div><div class="tile"><b>${fmt(a.viewCount)}</b><span>views</span></div></div>
      <p class="small" style="margin:0 0 6px">${esc([a.types?.resourceTypeGeneral, a.publicationYear, a.publisher?.name || a.publisher].filter(Boolean).join(' · '))}</p>
      ${subj.length ? `<div class="chips" style="margin:8px 0">${subj.map(s => `<span class="chip">${esc(s)}</span>`).join('')}</div>` : ''}
      ${(a.geoLocations || []).length ? `<p class="small muted" style="margin:6px 0 0">${a.geoLocations.length} geographic location${a.geoLocations.length > 1 ? 's' : ''} in the DataCite record, drawn on the map.</p>` : ''}`;
    const marks = (a.geoLocations || []).map(gl => {
      const pt = gl.geoLocationPoint, bx = gl.geoLocationBox;
      if (pt && isFinite(+pt.pointLongitude) && isFinite(+pt.pointLatitude)) {
        const q = proj([+pt.pointLongitude, +pt.pointLatitude]);
        return q ? `<circle cx="${q[0]}" cy="${q[1]}" r="6" fill="#c0391f" stroke="#fff" stroke-width="1.5"></circle>` : '';
      }
      if (bx && [bx.westBoundLongitude, bx.southBoundLatitude, bx.eastBoundLongitude, bx.northBoundLatitude].every(v => isFinite(+v))) {
        const c = [[+bx.westBoundLongitude, +bx.southBoundLatitude], [+bx.eastBoundLongitude, +bx.southBoundLatitude], [+bx.eastBoundLongitude, +bx.northBoundLatitude], [+bx.westBoundLongitude, +bx.northBoundLatitude]].map(proj);
        return c.every(Boolean) ? `<path d="M${c.map(q => q.join(',')).join('L')}Z" fill="rgba(192,57,31,0.25)" stroke="#c0391f" stroke-width="2" vector-effect="non-scaling-stroke"></path>` : '';
      }
      return '';
    }).join('');
    if (marks) {
      app.querySelector('#mini svg').insertAdjacentHTML('beforeend', marks);
      app.querySelector('#whereNote').textContent += ' Red marks: locations in the DataCite record.';
    }
  } catch (e) {
    if (stale(token)) return;
    const why = /HTTP 404/.test(e.message) ? 'DataCite has no record of this DOI; it may be registered with another agency, such as Crossref.' : 'DataCite did not answer.';
    app.querySelector('#desc').innerHTML = `<p class="muted">${why} Open the dataset for its description.</p>`;
    app.querySelector('#dcPanel').innerHTML = `<h2 style="font-size:18px;margin-bottom:8px">From DataCite, live</h2><p class="small muted" style="margin:0">${why}</p>`;
  }
}

// ---------------------------------------------------------------- about
const CITES = `<p style="margin:0 0 12px;font-size:15px">Rahimi, E., &amp; Jung, C. (2026). <em>A global catalogue of geospatial datasets</em> (Version 1.0.0) [Data set]. Zenodo. <a href="https://doi.org/10.5281/zenodo.25416037">https://doi.org/10.5281/zenodo.25416037</a></p>
  <p style="margin:0 0 16px;font-size:15px">Rahimi, E., &amp; Jung, C. (2026). <em>A global catalogue of biodiversity datasets</em> (Version 1.0.1) [Data set]. Zenodo. <a href="https://doi.org/10.5281/zenodo.25175188">https://doi.org/10.5281/zenodo.25175188</a></p>
  <p class="small muted" style="margin:0">Catalogue files: CC BY 4.0. Cite the original datasets you use as well; each entry links to its DOI or landing page.</p>`;

async function aboutView() {
  const token = viewToken;
  const site = await getJSON('data/map/site.json').catch(() => null);
  if (stale(token)) return;
  if (!site) { app.innerHTML = '<div class="wrap section"><p>The site data did not load.</p></div>'; return; }
  const S = site.stats;
  app.innerHTML = `<section class="hero"><div class="wrap"><div style="flex:999 1 560px"><h1>An open atlas of the world’s geospatial and biodiversity datasets</h1>
      <p class="lead" style="margin-bottom:0">GeoBio Atlas shows which datasets exist for a place, a theme or a group of organisms, and where to get them. It reads two versioned catalogues deposited on Zenodo and adds live species records from GBIF and iNaturalist.</p></div>
      <p style="flex:1 1 300px;margin:0;color:#d6e8ec">${fmt(S.geo.entries + S.bio.entries)} catalogue entries · ${fmt(site.series_items)} series items · ${fmt(S.geo.in_bio)} entries listed in both catalogues</p></div></section>
  <section class="wrap section" aria-labelledby="who"><h2 id="who">Who did what</h2>
    <p class="muted" style="margin:10px 0 24px;max-width:760px">The people behind the catalogues and this atlas.</p>
    <div class="people">
      <article><p class="role">Curator and project lead</p><h3 style="font-size:24px;margin:4px 0 2px">Ehsan Rahimi</h3><p class="small muted" style="margin:0 0 12px">Postdoctoral researcher, Gyeongkuk National University, Andong, South Korea</p>
        <p style="margin:0 0 12px">Conceived both catalogues and this atlas, defined their scope and screening rules, and leads the project. Works on pollination ecology, landscape ecology, remote sensing and species distribution modelling.</p>
        <p class="small" style="margin:0"><a href="https://orcid.org/0000-0002-8401-472X">ORCID 0000-0002-8401-472X</a> · <a href="https://scholar.google.com/citations?user=vUdulZUAAAAJ">Google Scholar</a></p></article>
      <article><p class="role">Co-creator of the catalogue releases</p><h3 style="font-size:24px;margin:4px 0 2px">Chuleui Jung</h3><p class="small muted" style="margin:0 0 12px">Gyeongkuk National University</p><p style="margin:0">Co-creator of both Zenodo releases of the catalogues.</p></article></div></section>
  <section class="band" aria-labelledby="how"><div class="wrap section"><h2 id="how">How an entry reaches the map</h2>
    <p class="muted" style="margin:10px 0 26px;max-width:760px">Every step is a script with a frozen configuration, so each release can be rebuilt from its deposited harvest.</p>
    <div class="steps"><div><h3 style="font-size:18px">Harvest</h3><p>2,063,603 records from 17 geospatial sources (19 December 2026) and 902,106 DataCite records (11 December 2026), plus data journals, a library list and curated web resources.</p></div>
      <div><h3 style="font-size:18px">Screen</h3><p>Rules remove out-of-scope, deprecated and duplicate records. Organism data go to the biodiversity catalogue; imagery and environmental layers go to the geospatial one.</p></div>
      <div><h3 style="font-size:18px">Merge and classify</h3><p>Versions, copies and parts become one entry. Themes, data types, taxon groups and regions come from titles, keywords, subjects and coordinates.</p></div>
      <div><h3 style="font-size:18px">Validate</h3><p>Random samples of entries and of removed records are each judged in two automated assessments, run in separate sessions, to estimate how many entries are in scope and how many records were removed by mistake. The geospatial release includes the samples and both assessments (validation_*.csv).</p></div>
      <div><h3 style="font-size:18px">Map and release</h3><p>Bounding boxes fill a 2° grid; region names fill a continent and ocean layer. Each release is a Zenodo deposit with checksums, read by the R packages and this site.</p></div></div></div></section>
  <section class="wrap section cols" aria-labelledby="limits"><div><h2 id="limits" style="font-size:28px;margin-bottom:12px">What the atlas cannot tell you yet</h2>
    <ul style="margin:0;padding-left:20px;display:flex;flex-direction:column;gap:10px"><li>Biodiversity entries carry continent, sea or ocean names, not coordinates: ${fmt(site.bio_no_region)} name no place at all, and ${fmt(site.bio_global.n)} global entries are not drawn; search finds them all.</li>
      <li>The biodiversity catalogue reads continents from country names, so an entry that names Russia counts for Europe, while the map puts Russia east of the Urals in Asia.</li>
      <li>A bounding box overstates coverage. A dataset of a few sites in Europe can have a box that spans the continent.</li>
      <li>Boxes are drawn as the sources publish them, and some sources swap latitude and longitude or drop a minus sign. The known cases are marked on their pages and left out of the lists of local datasets; ${fmt(S.geo.placeholder_boxes)} placeholder boxes at 0°, 0° are not drawn.</li>
      <li>Themes, data types and taxon groups are assigned by rules and can be wrong for single entries. The data type “pathogens and parasites” is also given when the subjects of a record name a species such as Stercorarius parasiticus: ${fmt(site.pathogens.no_term)} of the ${fmt(site.pathogens.n)} entries with that type have no pathogen term in their title or description.</li>
      <li>${fmt(S.geo.in_bio)} geospatial entries are also biodiversity entries, so map cells and search results count them twice.</li>
      <li>Links point to the repositories that hold the data; a page can move or close after a release.</li><li>GBIF and iNaturalist counts are live and change daily; this site does not copy their records.</li></ul></div>
    <div class="panel" id="cite"><h2 style="font-size:24px;margin-bottom:12px">How to cite</h2>${CITES}</div></section>
  <section class="band" aria-labelledby="rely"><div class="wrap section"><h2 id="rely" style="font-size:28px;margin-bottom:16px">Services and data the atlas relies on</h2>
    <div class="people" style="font-size:14px"><article style="background:#fff"><h3 style="font-size:17px;margin-bottom:6px">GBIF</h3><p style="margin:0">Occurrence counts through the GBIF API. Users who download records cite the download DOI under the GBIF data user agreement.</p></article>
      <article style="background:#fff"><h3 style="font-size:17px;margin-bottom:6px">iNaturalist</h3><p style="margin:0">Observation and species counts through the iNaturalist API, kept to about one request per second as its recommended practice asks.</p></article>
      <article style="background:#fff"><h3 style="font-size:17px;margin-bottom:6px">DataCite and catalogue sources</h3><p style="margin:0">Live descriptions and citation counts from DataCite. Entries come from DataCite, NASA’s Common Metadata Repository, data.europa.eu, STAC catalogues, cloud platforms, data journals and specialist archives.</p></article>
      <article style="background:#fff"><h3 style="font-size:17px;margin-bottom:6px">Base map</h3><p style="margin:0">Natural Earth country boundaries and marine areas (public domain). Country to continent assignment from the mledoze/countries data (ODbL), split at the Urals and for overseas territories.</p></article></div>
    <p class="small muted" style="margin:16px 0 0">GeoBio Atlas is an independent project and is not affiliated with or endorsed by GBIF, iNaturalist or DataCite.</p></div></section>
  <section class="wrap section"><h2 style="font-size:24px;margin-bottom:8px">Contact</h2><p style="margin:0">Ehsan Rahimi · ehsanrahimi666@gmail.com. Found a wrong entry or a broken link? Write with the entry number (for example BDC-004231 or GDC0033109) and it is corrected in the next release.</p></section>`;
}

// ---------------------------------------------------------------- router
function route() {
  viewToken++;
  const h = location.hash.replace(/^#\/?/, ''), [path, qs] = h.split('?'), params = new URLSearchParams(qs || '');
  const page = path.startsWith('search') ? 'search' : path.startsWith('dataset/') ? 'search' : path.startsWith('about') ? 'about' : 'explore';
  document.querySelectorAll('.top nav a').forEach(a => { if (a.dataset.page === page) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  window.scrollTo(0, 0);
  if (path.startsWith('search')) searchView(params);
  else if (path.startsWith('dataset/')) { let id = path.slice(8); try { id = decodeURIComponent(id); } catch (e) { /* keep the raw text */ } datasetView(id); }
  else if (path.startsWith('about')) aboutView();
  else exploreView(params);
}
window.addEventListener('hashchange', route);
route();
