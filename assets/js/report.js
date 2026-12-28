// "What is here": the report for a clicked point or square. Catalogue entries with coordinates there, entries that
// name the places there, continent- or ocean-wide and global entries (all filtered by the current search); live
// species records from GBIF, iNaturalist and OBIS; the plants of the botanical area (WCVP); and the place itself.
import { fmt, esc, cap } from './core.js?v=c99f260c44';
import { entriesIn, bySize, capSide, FP_ZOOM, pxPerDeg } from './fp.js?v=c99f260c44';
import { loadPlaces, loadMembers, entriesOf, placesAt, kindLabel, F } from './places.js?v=c99f260c44';
import { occ, species, datasets, inaturalist, obis, wkt, tkParam, IUCN_NAMES, THREAT } from './live.js?v=c99f260c44';
import { areaPlants, plantRows } from './plants.js?v=c99f260c44';
import { downloadBox } from './export.js?v=c99f260c44';

const km = deg => { const x = deg * 111.32; return x >= 10 ? `${fmt(Math.round(x))} km` : x >= 1 ? `${x.toFixed(1)} km` : `${Math.round(x * 1000)} m`; };
const ll = (lat, lon) => `${Math.abs(lat).toFixed(4)}°${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(4)}°${lon >= 0 ? 'E' : 'W'}`;
const theName = r => (/^(Asia|Africa|Europe|North America|South America|Oceania|Antarctica)$/.test(r) ? r : 'the ' + r);
const sec = (id, title, n, body = '', open = false) => `<details class="rsec" id="${id}"${open ? ' open' : ''}><summary><span>${title}</span>${n === null ? '' : `<b>${fmt(n)}</b>`}</summary><div class="rbody">${body}</div></details>`;
const gbifLink = key => `https://www.gbif.org/species/${key}`;

// env: { index, fp, ctx, listInto(el, ids, empty), entryRows(ids, how, progress), rank(ids), onMap(e), regionEntries(cell, mask),
//        globalEntries(mask), currentToken() }
export function report(env, info) {
  return async (el, back) => {
    const { index, fp, ctx } = env, token = ctx.token, a = ctx.atlas;
    const point = info.z >= FP_ZOOM, k = pxPerDeg(a.map.getZoom());
    // the area asked about: the square at lower zoom, a box of about 12 pixels around the pointer when zoomed in
    const r = 12 / k, box = point ? [Math.max(-180, info.lon - r), Math.max(-90, info.lat - r), Math.min(180, info.lon + r), Math.min(90, info.lat + r)] : info.bin.box;
    const capv = a.st.cap ? capSide(info.z) : Infinity;
    a.highlightBox(point ? [info.lon, info.lat, info.lon, info.lat] : info.bin.box);
    el.innerHTML = `${back ? '<button class="back" type="button">← Back</button>' : ''}<p class="eyebrow">${point ? `At ${ll(info.lat, info.lon)}` : `${info.bin.b}° square around ${ll(info.lat, info.lon)}`}</p>
      <h2 class="ph" id="rname">…</h2><p class="small muted" id="rsub"></p>
      <div class="tiles" id="rtiles"></div><div id="rbody"><p class="small muted">Gathering what is known here…</p></div>`;
    el.querySelector('.back')?.addEventListener('click', () => { a.highlightBox(null); ctx.panel.back(); });
    const stale = () => token !== env.currentToken() || !el.querySelector('#rbody');

    let here, P, M;
    try { [here, P, M] = await Promise.all([placesAt(info.lon, info.lat), loadPlaces(), loadMembers(), index.init()]); }
    catch (e) { if (!stale()) el.querySelector('#rbody').innerHTML = `<p class="small muted">The place data did not load (${esc(e.message)}).</p>`; return; }
    if (stale()) return;
    const water = !here.country && !here.state;
    const placeName = here.state && here.country ? `${here.state.name}, ${here.country.name}` : here.country?.name || here.marine[0]?.name || here.physical[0]?.name || (water ? 'Open sea' : 'Here');
    el.querySelector('#rname').textContent = placeName;
    el.querySelector('#rsub').textContent = [...here.physical.map(p => p.name), ...(here.state || here.country ? here.marine.map(p => p.name) : here.marine.slice(1).map(p => p.name)),
      here.eco ? `${here.eco.name} (${here.eco.biome})` : ''].filter(Boolean).join(' · ');

    // ------------------------------------------------ catalogue entries
    const mask = ctx.resMask;
    const all = new Set(), add = ids => ids.forEach(i => all.add(i));
    const hits = info.hits || [];
    const W = box[0], S = box[1], E = box[2], N = box[3];
    const small = bySize(fp, entriesIn(fp, W, S, E, N, { mask: ctx.mask, maxSide: capv }));
    const large = Number.isFinite(capv) ? bySize(fp, entriesIn(fp, W, S, E, N, { mask: ctx.mask, minSide: capv })) : [];
    const coords = [...new Set([...hits, ...small])];
    add(coords); add(large);
    // entries placed by coordinates and global entries are listed in their own sections, not again under the places
    const skip = e => env.onMap(e) || env.isGlobal(e);
    const named = [];
    const placeRows = [here.state, here.country, ...here.physical, ...here.marine].filter(Boolean);
    for (const p of [...placeRows, ...(here.eco ? P.rows.filter(q => q.kind === 'ecoregion' && (q.eco || []).includes(here.eco.id)) : [])]) {
      const ids = env.rank(entriesOf(M, p.i, { flags: F.named, mask, skip }));
      named.push({ p, ids });
      add(ids);
    }
    const reg = env.regionEntries(info.cell, mask);
    add(reg.ids);
    const glob = env.globalEntries(mask);
    const total = all.size + glob.length;
    const tiles = el.querySelector('#rtiles');
    tiles.innerHTML = `<div class="tile"><b>${fmt(total)}</b><span>catalogue datasets that may hold data here${ctx.F && (ctx.F.q || Object.keys(ctx.F.f).length) ? ' and match the search' : ''}</span></div>
      <div class="tile" id="tgbif"><b>…</b><span>GBIF records in ${point ? 'this spot' : 'this square'}</span></div>
      ${here.botanical ? '<div class="tile" id="tplants"><b>…</b><span>native vascular plant species of the botanical area</span></div>' : ''}`;

    const nm = named.filter(x => x.ids.length);
    const html = [];
    html.push(sec('rcoord', point ? 'Datasets with coordinates at this spot' : 'Datasets with coordinates in this square', coords.length,
      `<p class="small muted">${point ? 'Points and outlines under the pointer and within about ' + km(r) + ', smallest first.' : `Footprints that overlap the square${Number.isFinite(capv) ? `, up to about ${km(capv)} across` : ''}, smallest first.`}</p><div class="rl" data-k="coord"></div>`, true));
    if (large.length) html.push(sec('rlarge', 'Larger footprints that cover it', large.length, '<div class="rl" data-k="large"></div>'));
    for (const x of nm) html.push(sec(`rn${x.p.i}`, `Naming ${esc(x.p.name)} <small>${esc(kindLabel(x.p.kind).toLowerCase())}</small>`, x.ids.length,
      `<p class="small muted">Entries without coordinates whose title, keywords, description or DataCite record name this ${esc(kindLabel(x.p.kind).toLowerCase())}.</p><div class="rl" data-k="n${x.p.i}"></div><p><a class="pill" href="#/search?place=${encodeURIComponent(x.p.key)}${ctx.F?.q ? '&q=' + encodeURIComponent(ctx.F.q) : ''}">List in Search</a></p>`));
    if (reg.ids.length) html.push(sec('rreg', `Naming ${esc(reg.names.map(theName).join(' or '))}`, reg.ids.length,
      '<p class="small muted">Entries without coordinates or a named place that name the continent, sea or ocean; global entries are counted below.</p><div class="rl" data-k="reg"></div>'));
    html.push(sec('rglob', 'Global datasets', glob.length, '<p class="small muted">Entries whose extent is global; they cover every place, so they are listed here and not drawn.</p><div class="rl" data-k="glob"></div>'));
    html.push('<div id="rdl"></div>');
    html.push(sec('rgbif', 'Species records from GBIF', null, '<p class="small muted">Asking GBIF…</p>', false));
    html.push(sec('rinat', 'Observations on iNaturalist', null, '<p class="small muted">Open to ask iNaturalist.</p>'));
    if (water || here.marine.length) html.push(sec('robis', 'Marine species in OBIS', null, '<p class="small muted">Open to ask OBIS.</p>'));
    if (here.botanical) html.push(sec('rplants', `Vascular plants of ${esc(here.botanical.name)}`, null, '<p class="small muted">Loading the checklist…</p>'));
    html.push(sec('rplace', 'About this place', null, placeBody(here, info)));
    el.querySelector('#rbody').innerHTML = html.join('');

    const lists = { coord: coords, large, glob, reg: reg.ids, ...Object.fromEntries(named.map(x => [`n${x.p.i}`, x.ids])) };
    el.querySelectorAll('details.rsec').forEach(d => {
      const box2 = d.querySelector('.rl');
      if (!box2) return;
      const fill = () => { if (!box2.dataset.done) { box2.dataset.done = '1'; env.listInto(box2, lists[box2.dataset.k] || [], 'None here.'); } };
      if (d.open) fill(); else d.addEventListener('toggle', fill, { once: true });
    });
    const dlEl = el.querySelector('#rdl');
    downloadBox(dlEl, { title: `datasets at ${placeName}`, note: 'The catalogue lists of this place, one sheet or section each; long lists take a while to prepare.', get: async progress => {
      const out = [], withGlobal = dlEl.querySelector('.dlglob input')?.checked;
      const sets = [['With coordinates here', coords, 'coordinates'], ['Larger footprints over it', large, 'large footprint'],
        ...named.map(x => [`Naming ${x.p.name}`, x.ids, `named: ${x.p.name}`]), [`Naming ${reg.names.join(' or ')}`, reg.ids, 'continent or ocean named'],
        ...(withGlobal ? [['Global datasets', glob, 'global']] : [])];
      for (const [title, ids, how] of sets) if (ids.length) out.push({ title, ...(await env.entryRows(ids, how, progress)) });
      return out;
    } });
    if (glob.length) dlEl.querySelector('.dlnote').insertAdjacentHTML('beforebegin', `<label class="small dlglob"><input type="checkbox"${glob.length <= 5000 ? ' checked' : ''}> with the ${fmt(glob.length)} global datasets</label>`);

    // ------------------------------------------------ live sections (filled when opened; GBIF at once)
    const taxonKey = ctx.atlas.taxonKey || null;
    gbifSection(el.querySelector('#rgbif'), box, taxonKey, point, () => stale(), el.querySelector('#tgbif'));
    el.querySelector('#rgbif').open = true;
    const lazy = (id, fn) => { const d = el.querySelector('#' + id); if (d) d.addEventListener('toggle', () => { if (d.open && !d.dataset.done) { d.dataset.done = '1'; fn(d.querySelector('.rbody')); } }); };
    lazy('rinat', body => inatSection(body, box, stale));
    lazy('robis', body => obisSection(body, box, stale));
    if (here.botanical) plantsSection(el.querySelector('#rplants .rbody'), here.botanical, stale, el.querySelector('#tplants'));
  };
}

function placeBody(h, info) {
  const rows = [['Coordinates', `${info.lat.toFixed(5)}, ${info.lon.toFixed(5)} (latitude, longitude)`]];
  if (h.country) rows.push(['Country', h.country.name]);
  if (h.state) rows.push(['State or province', h.state.name]);
  if (h.physical.length) rows.push(['Landforms and regions', h.physical.map(p => p.name).join(', ')]);
  if (h.marine.length) rows.push(['Seas and bays', h.marine.map(p => p.name).join(', ')]);
  if (h.eco) rows.push(['Ecoregion', `${h.eco.name}; ${h.eco.biome}; ${h.eco.realm} realm${h.eco.nnh ? '; protection class: ' + h.eco.nnh : ''}`]);
  if (h.botanical) rows.push(['Botanical area (TDWG level 3)', `${h.botanical.name} (${h.botanical.code})`]);
  const a3 = h.country?.country || '';
  const links = [[`https://www.openstreetmap.org/?mlat=${info.lat.toFixed(5)}&mlon=${info.lon.toFixed(5)}#map=12/${info.lat.toFixed(4)}/${info.lon.toFixed(4)}`, 'OpenStreetMap'],
    ...(a3 && /^[A-Z]{3}$/.test(a3) ? [[`https://www.protectedplanet.net/country/${a3}`, 'Protected areas (Protected Planet)']] : []),
    ['https://www.iucnredlist.org/search', 'IUCN Red List search']];
  return `<dl class="kv">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
    <p class="small muted">Borders, landforms and seas: Natural Earth (public domain); ecoregion: RESOLVE Ecoregions 2017 (CC BY 4.0); botanical area: TDWG WGSRPD level 3. Read from a 0.05-degree grid, so places within about 5 km of a border may be named after the neighbour.</p>
    <div class="links">${links.map(([u, t]) => `<a class="pill" href="${u}" target="_blank" rel="noopener">${esc(t)} ↗</a>`).join('')}</div>`;
}

function yearsBars(years) {
  const ys = years.map(x => ({ y: +x.key, n: x.n })).filter(x => x.y >= 1900).sort((a, b) => a.y - b.y);
  if (!ys.length) return '';
  const from = Math.max(ys[0].y, 1950), to = Math.max(from, ys[ys.length - 1].y), by = new Map(ys.map(x => [x.y, x.n]));
  let before = 0;
  for (const x of ys) if (x.y < from) before += x.n;
  const cols = []; for (let y = from; y <= to; y++) cols.push([y, by.get(y) || 0]);
  const max = Math.max(1, ...cols.map(c => c[1]));
  return `<div class="ybars" role="img" aria-label="Records per year">${cols.map(([y, n]) => `<i title="${y}: ${fmt(n)}" style="height:${Math.max(n ? 2 : 0, Math.round(46 * n / max))}px"></i>`).join('')}</div>
    <p class="small muted" style="margin:2px 0 8px">${from}–${to}, records per year${before ? `; ${fmt(before)} records before ${from}` : ''}. Hover a bar for its count.</p>`;
}

async function gbifSection(d, box, taxonKey, point, stale, tile) {
  const body = d.querySelector('.rbody');
  const open = `https://www.gbif.org/occurrence/search?geometry=${encodeURIComponent(wkt(box))}${tkParam(taxonKey, 'taxon_key')}`;
  try {
    const sm = await occ.summary(box, taxonKey);
    if (stale()) return;
    if (tile) tile.querySelector('b').textContent = fmt(sm.count);
    d.querySelector('summary').insertAdjacentHTML('beforeend', `<b>${fmt(sm.count)}</b>`);
    if (!sm.count) { body.innerHTML = `<p class="small">GBIF holds no records with coordinates ${point ? 'at this spot' : 'in this square'}${taxonKey ? ' for the searched taxon' : ''}.</p><div class="links"><a class="pill" href="${open}" target="_blank" rel="noopener">Open in GBIF ↗</a></div>`; return; }
    const [names, dsets, thr] = await Promise.all([species.names(sm.species.slice(0, 25).map(x => x.key)), datasets.titles(sm.datasets.slice(0, 15).map(x => x.key)), occ.threatened(box, taxonKey).catch(() => null)]);
    if (stale()) return;
    const iucnNames = thr ? await species.names(thr.species.slice(0, 30).map(x => x.key)) : [];
    if (stale()) return;
    const cats = sm.iucn.filter(x => THREAT.includes(x.key) || x.key === 'NT' || x.key === 'EX' || x.key === 'EW');
    const spRows = sm.species.slice(0, 25).map((x, j) => ({ key: x.key, n: x.n, name: names[j]?.canonicalName || names[j]?.scientificName || x.key, family: names[j]?.family || '', kingdom: names[j]?.kingdom || '' }));
    body.innerHTML = `<p class="small" style="margin:0 0 6px">${fmt(sm.count)} records${taxonKey ? ' of the searched taxon' : ''} with coordinates ${point ? 'within about ' + km((box[2] - box[0]) / 2) + ' of the pointer' : 'in the square'}, from ${fmt(sm.datasets.length >= 50 ? 50 : sm.datasets.length)}${sm.datasets.length >= 50 ? ' or more' : ''} datasets.</p>
      ${yearsBars(sm.years)}
      ${cats.length ? `<p class="small" style="margin:6px 0"><b>IUCN Red List:</b> ${cats.map(c => `<span class="iucn i${c.key}">${c.key}</span> ${esc(IUCN_NAMES[c.key])} ${fmt(c.n)} records`).join(' · ')}</p>` : ''}
      <h4>Species with most records</h4><div class="rows">${spRows.map(x => `<div class="row"><a href="#/?q=${encodeURIComponent(x.name)}">${esc(x.name)}</a><span class="muted small">${esc(x.family)}</span><span class="num">${fmt(x.n)}</span></div>`).join('')}</div>
      ${thr && thr.species.length ? `<details class="more"><summary>Threatened species recorded here (${fmt(thr.species.length)}${thr.species.length >= 100 ? '+' : ''})</summary><div class="rows">${thr.species.slice(0, 30).map((x, j) => `<div class="row"><a href="${gbifLink(x.key)}" target="_blank" rel="noopener">${esc(iucnNames[j]?.canonicalName || x.key)}</a><span class="muted small">${esc(iucnNames[j]?.family || '')}</span><span class="num">${fmt(x.n)}</span></div>`).join('')}</div><p class="small muted">IUCN categories CR, EN or VU, as GBIF holds them from the IUCN Red List checklist.</p></details>` : ''}
      <h4>Datasets with records here</h4><div class="rows">${sm.datasets.slice(0, 15).map((x, j) => `<div class="row"><a href="https://www.gbif.org/dataset/${esc(x.key)}" target="_blank" rel="noopener">${esc(dsets[j]?.title || x.key)}</a><span class="num">${fmt(x.n)}</span></div>`).join('')}</div>
      <h4>Records</h4><div id="grec"></div>
      <div class="links"><a class="pill" href="${open}" target="_blank" rel="noopener">Open these records in GBIF ↗</a></div><div id="gdl"></div>
      <p class="small muted">Live from the GBIF API. GBIF records are published by their datasets under CC0, CC BY or CC BY-NC; cite the datasets you use (a GBIF download gives one citable DOI).</p>`;
    const recBox = body.querySelector('#grec');
    let off = 0;
    const recRows = [];
    const more = async () => {
      const rr = await occ.records(box, off, taxonKey);
      if (stale()) return;
      off += rr.results.length;
      recRows.push(...rr.results);
      recBox.querySelector('table')?.remove();
      recBox.querySelector('.btn')?.remove();
      recBox.insertAdjacentHTML('beforeend', `<table class="t small rtable"><thead><tr><th>Species</th><th>Date</th><th>Record</th></tr></thead><tbody>${recRows.map(o => `<tr><td><a href="https://www.gbif.org/occurrence/${o.key}" target="_blank" rel="noopener">${esc(o.species || o.name || 'unnamed')}</a>${o.iucn && THREAT.includes(o.iucn) ? ` <span class="iucn i${o.iucn}">${o.iucn}</span>` : ''}</td><td>${esc(o.date)}</td><td>${esc([cap(String(o.basis).toLowerCase().replace(/_/g, ' ')), o.dataset].filter(Boolean).join(' · '))}</td></tr>`).join('')}</tbody></table>${rr.end ? '' : '<button class="btn sm" type="button">Show 20 more records</button>'}`);
      recBox.querySelector('.btn')?.addEventListener('click', more);
    };
    await more();
    downloadBox(body.querySelector('#gdl'), { title: 'GBIF records here', note: 'Species and datasets with counts, and the records shown.', get: async () => [
      { title: 'GBIF species', columns: [['name', 'Species'], ['family', 'Family'], ['kingdom', 'Kingdom'], ['n', 'Records here'], ['key', 'GBIF taxon key'], ['url', 'Link']], rows: spRows.map(x => ({ ...x, url: gbifLink(x.key) })) },
      { title: 'GBIF datasets', columns: [['title', 'Dataset'], ['n', 'Records here'], ['key', 'GBIF dataset key'], ['doi', 'DOI'], ['url', 'Link']], rows: sm.datasets.slice(0, 15).map((x, j) => ({ title: dsets[j]?.title || x.key, n: x.n, key: x.key, doi: dsets[j]?.doi || '', url: `https://www.gbif.org/dataset/${x.key}` })) },
      { title: 'GBIF records', columns: [['species', 'Species'], ['date', 'Date'], ['country', 'Country'], ['locality', 'Locality'], ['lat', 'Latitude'], ['lon', 'Longitude'], ['uncertainty', 'Coordinate uncertainty (m)'], ['basis', 'Basis of record'], ['recordedBy', 'Recorded by'], ['dataset', 'Dataset'], ['license', 'Licence'], ['url', 'Link']], rows: recRows.map(o => ({ ...o, url: `https://www.gbif.org/occurrence/${o.key}` })) },
    ] });
  } catch (e) {
    if (stale()) return;
    if (tile) tile.querySelector('b').textContent = '?';
    body.innerHTML = `<p class="small muted">GBIF did not answer (${esc(e.message)}).</p><div class="links"><a class="pill" href="${open}" target="_blank" rel="noopener">Open in GBIF ↗</a></div>`;
  }
}

async function inatSection(body, box, stale) {
  body.innerHTML = '<p class="small muted">Asking iNaturalist…</p>';
  const url = `https://www.inaturalist.org/observations?nelat=${box[3]}&nelng=${box[2]}&swlat=${box[1]}&swlng=${box[0]}`;
  try {
    const x = await inaturalist.box(box);
    if (stale()) return;
    body.innerHTML = `<p class="small">${x.obs === null ? '?' : fmt(x.obs)} observations; ${x.species === null ? '?' : fmt(x.species)} species at research grade.</p>
      <div class="rows">${x.top.map(t => `<div class="row"><a href="https://www.inaturalist.org/taxa/${t.id}" target="_blank" rel="noopener">${esc(t.common || t.name)}</a><span class="muted small"><em>${esc(t.name)}</em></span><span class="num">${fmt(t.n)}</span></div>`).join('')}</div>
      <div class="links"><a class="pill" href="${url}" target="_blank" rel="noopener">Open in iNaturalist ↗</a></div><div class="idl"></div>`;
    downloadBox(body.querySelector('.idl'), { title: 'iNaturalist species here', get: async () => [{ title: 'iNaturalist species (research grade)', columns: [['name', 'Species'], ['common', 'Common name'], ['n', 'Observations'], ['url', 'Link']], rows: x.top.map(t => ({ ...t, url: `https://www.inaturalist.org/taxa/${t.id}` })) }] });
  } catch (e) { if (!stale()) body.innerHTML = `<p class="small muted">iNaturalist did not answer (${esc(e.message)}). <a href="${url}" target="_blank" rel="noopener">Open in iNaturalist ↗</a></p>`; }
}

async function obisSection(body, box, stale) {
  body.innerHTML = '<p class="small muted">Asking OBIS…</p>';
  const url = `https://mapper.obis.org/?geometry=${encodeURIComponent(wkt(box))}`;
  try {
    const x = await obis.box(box);
    if (stale()) return;
    body.innerHTML = `<p class="small">${fmt(x.total)} marine taxa with records in OBIS.</p>
      <div class="rows">${x.results.map(t => `<div class="row"><span><em>${esc(t.name)}</em></span><span class="muted small">${esc(t.group)}${t.iucn ? ` · <span class="iucn i${esc(t.iucn)}">${esc(t.iucn)}</span>` : ''}</span><span class="num">${fmt(t.n)}</span></div>`).join('')}</div>
      <div class="links"><a class="pill" href="${url}" target="_blank" rel="noopener">Open in the OBIS mapper ↗</a></div><div class="odl"></div>`;
    downloadBox(body.querySelector('.odl'), { title: 'OBIS taxa here', get: async () => [{ title: 'OBIS taxa', columns: [['name', 'Taxon'], ['rank', 'Rank'], ['group', 'Group'], ['n', 'Records'], ['iucn', 'IUCN category']], rows: x.results }] });
  } catch (e) { if (!stale()) body.innerHTML = `<p class="small muted">OBIS did not answer (${esc(e.message)}). <a href="${url}" target="_blank" rel="noopener">Open the OBIS mapper ↗</a></p>`; }
}

async function plantsSection(body, area, stale, tile) {
  try {
    const A = await areaPlants(area.code);
    if (stale()) return;
    const native = A.species.filter(s => !(s[2] & 1)), intro = A.species.length - native.length;
    if (tile) tile.querySelector('b').textContent = fmt(native.length);
    body.closest('details').querySelector('summary').insertAdjacentHTML('beforeend', `<b>${fmt(A.species.length)}</b>`);
    body.innerHTML = `<p class="small">${fmt(native.length)} native and ${fmt(intro)} introduced species in the botanical area <b>${esc(A.name)}</b> (${esc(area.code)}), from the World Checklist of Vascular Plants.</p>
      <input class="pfilter" type="search" placeholder="Filter by name or family" aria-label="Filter the plant list">
      <div class="prows"></div><button class="btn sm" type="button">Show 50 more</button>
      <div class="links"><a class="pill" href="https://powo.science.kew.org/" target="_blank" rel="noopener">Plants of the World Online ↗</a></div><div class="pdl"></div>
      <p class="small muted">WCVP version 16 (Govaerts 2026), CC BY 3.0. Distributions are recorded by botanical area, so a species listed here grows somewhere in the area, not necessarily at this point.</p>`;
    let list = A.species, shown = 0;
    const rowsEl = body.querySelector('.prows'), btn = body.querySelector('.btn');
    const draw = (reset) => {
      if (reset) { rowsEl.innerHTML = ''; shown = 0; }
      rowsEl.insertAdjacentHTML('beforeend', list.slice(shown, shown + 50).map(s => `<div class="row"><a href="https://powo.science.kew.org/taxon/urn:lsid:ipni.org:names:${esc(s[3])}" target="_blank" rel="noopener"><em>${esc(s[0])}</em></a><span class="muted small">${esc(A.families[s[1]])}${s[2] & 1 ? ' · introduced' : ''}${s[2] & 2 ? ' · extinct here' : ''}${s[2] & 4 ? ' · doubtful' : ''}</span><a class="small" href="#/?q=${encodeURIComponent(s[0])}">map</a></div>`).join(''));
      shown += 50;
      btn.hidden = shown >= list.length;
    };
    draw(true);
    btn.addEventListener('click', () => draw(false));
    body.querySelector('.pfilter').addEventListener('input', ev => {
      const q = ev.target.value.trim().toLowerCase();
      list = q ? A.species.filter(s => s[0].toLowerCase().includes(q) || A.families[s[1]].toLowerCase().includes(q)) : A.species;
      draw(true);
    });
    downloadBox(body.querySelector('.pdl'), { title: `vascular plants of ${A.name}`, get: async () => [{ title: `Vascular plants of ${A.name}`, ...plantRows(A) }] });
  } catch (e) { if (!stale()) body.innerHTML = `<p class="small muted">The plant checklist did not load (${esc(e.message)}).</p>`; }
}
