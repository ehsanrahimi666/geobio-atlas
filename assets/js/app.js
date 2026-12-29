// GeoBio Atlas: router and pages (map, search, dashboard, dataset page, about).
import { Index, getJSON, getGz, getText, fmt, esc, cap, DECADES, safeUrl } from './core.js?v=ba8c7c8315';
import { loadFootprints, entriesIn, bySize, footprint, partsOf, onMap, geoMask, capSide, dcUsable, GEO_N, FP_ZOOM } from './fp.js?v=ba8c7c8315';
import { Atlas, miniMap } from './map.js?v=ba8c7c8315';
import { report, areaReport } from './report.js?v=ba8c7c8315';
import { loadPlaces, loadMembers, entriesOf, placesOfEntry, outlineOf, kindLabel, F as PF, loadEcoGrid, ecoAt } from './places.js?v=ba8c7c8315';
import { liveDatasets, liveList } from './livesearch.js?v=ba8c7c8315';
import { nicheState, setNicheArea, nicheReport } from './tools.js?v=ba8c7c8315';
import { attachSuggest } from './suggest.js?v=ba8c7c8315';
import { downloadBox, save, slug } from './export.js?v=ba8c7c8315';
import { species as gsp, inaturalist, crossref, datacite, tkParam, IUCN_NAMES, taxonDatasets, datasets as gdatasets } from './live.js?v=ba8c7c8315';
import { speciesRange, areaOutlines, rangeGeoJSON } from './plants.js?v=ba8c7c8315';

const app = document.getElementById('app');
const index = new Index();
// Each page gets a number; work that finishes after the reader has moved on is dropped.
let viewToken = 0;
const stale = token => token !== viewToken;
let current = null;

const GL = { vascular_plants: 'Vascular plants', multi_taxon: 'Several groups', algae_protists: 'Algae and protists', other_insects: 'Other insects', fishes: 'Fishes', mammals: 'Mammals', other_invertebrates: 'Other invertebrates', birds: 'Birds', fungi_lichens: 'Fungi and lichens', cnidarians: 'Cnidarians', molluscs: 'Molluscs', reptiles: 'Reptiles', bees: 'Bees', microorganisms: 'Microorganisms', crustaceans: 'Crustaceans', amphibians: 'Amphibians', butterflies_moths: 'Butterflies and moths', beetles: 'Beetles', arachnids: 'Arachnids', pollinators: 'Pollinators', bryophytes: 'Bryophytes' };
const TL = { abundance_monitoring: 'Abundance and monitoring', physiology_behaviour: 'Physiology and behaviour', distribution_ranges: 'Distribution and ranges', unclassified: 'Not classified', interactions: 'Interactions', traits: 'Traits', movement_tracking: 'Movement and tracking', pathogens_parasites: 'Pathogens and parasites', images_sound: 'Images and sound', phylogeny: 'Phylogeny', genetic: 'Genetic', checklists_taxonomy: 'Checklists and taxonomy' };
// Scientific names used to look up a taxon group in GBIF and iNaturalist.
// Taxon groups as keys of the GBIF backbone (a group word is not matched by name: names such as Reptilia do not match)
const TAXA = {
  birds: { label: 'Birds', keys: [212], names: 'the class Aves' }, mammals: { label: 'Mammals', keys: [359], names: 'the class Mammalia' },
  amphibians: { label: 'Amphibians', keys: [131], names: 'the class Amphibia' },
  frogs: { label: 'Frogs and toads', keys: [952], names: 'the order Anura' }, salamanders: { label: 'Salamanders and newts', keys: [953], names: 'the order Caudata' },
  // the backbone has no class Reptilia: the four groups of living reptiles together
  reptiles: { label: 'Reptiles', keys: [11592253, 11418114, 11493978, 11569602], names: 'Squamata, Testudines, Crocodylia and Sphenodontia' },
  butterflies_moths: { label: 'Butterflies and moths', keys: [797], names: 'the order Lepidoptera' }, beetles: { label: 'Beetles', keys: [1470], names: 'the order Coleoptera' },
  other_insects: { label: 'Insects', keys: [216], names: 'the class Insecta' }, arachnids: { label: 'Arachnids', keys: [367], names: 'the class Arachnida' },
  molluscs: { label: 'Molluscs', keys: [52], names: 'the phylum Mollusca' }, fungi_lichens: { label: 'Fungi', keys: [5], names: 'the kingdom Fungi' },
  vascular_plants: { label: 'Vascular plants', keys: [7707728], names: 'the phylum Tracheophyta' }, cnidarians: { label: 'Cnidarians', keys: [43], names: 'the phylum Cnidaria' },
  bryophytes: { label: 'Mosses', keys: [35], names: 'the phylum Bryophyta' },
  // bees have no single taxon in the GBIF backbone: the seven bee families together
  bees: { label: 'Bees', keys: [4334, 7901, 7908, 7905, 7911, 4345, 7916], names: 'the families Apidae, Andrenidae, Halictidae, Colletidae, Megachilidae, Melittidae and Stenotritidae' } };
const WORDS = { bird: 'birds', birds: 'birds', aves: 'birds', mammal: 'mammals', mammals: 'mammals', amphibian: 'amphibians', amphibians: 'amphibians', frog: 'frogs', frogs: 'frogs', toad: 'frogs', toads: 'frogs', salamander: 'salamanders', salamanders: 'salamanders', newt: 'salamanders', newts: 'salamanders', reptile: 'reptiles', reptiles: 'reptiles', butterfly: 'butterflies_moths', butterflies: 'butterflies_moths', moths: 'butterflies_moths', lepidoptera: 'butterflies_moths', beetle: 'beetles', beetles: 'beetles', insect: 'other_insects', insects: 'other_insects', spiders: 'arachnids', arachnids: 'arachnids', molluscs: 'molluscs', fungi: 'fungi_lichens', plants: 'vascular_plants', plant: 'vascular_plants', cnidarians: 'cnidarians', mosses: 'bryophytes', bryophytes: 'bryophytes', bee: 'bees', bees: 'bees' };
const FACETS = ['cat', 'theme', 'group', 'gtype', 'btype', 'lic', 'acc', 'decade'];
// Data colours for the two catalogues (a pair checked for colour-vision separation).
const COL = { 1: '#257de0', 2: '#008a17' };
const glabel = k => GL[k] || cap(k.replace(/_/g, ' '));
const tlabel = k => TL[k] || cap(k.replace(/_/g, ' '));
const hash = (path, params = {}) => { const s = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v !== null && v !== undefined)).toString(); return `#/${path}${s ? '?' + s : ''}`; };
const theName = r => (/^(Asia|Africa|Europe|North America|South America|Oceania|Antarctica)$/.test(r) ? r : 'the ' + r);
const orList = rs => rs.map(theName).join(' or ');
const pct = (n, t) => (t ? `${(100 * n / t).toFixed(n / t < 0.1 ? 1 : 0)}%` : '');
const km = deg => { const x = deg * 111.32; return x >= 10 ? `${fmt(Math.round(x))} km` : x >= 1 ? `${x.toFixed(1)} km` : `${Math.round(x * 1000)} m`; };
const r5 = v => +(+v).toFixed(5);
const atlasUrl = id => `${location.origin}${location.pathname}#/dataset/${id}`;

function range(a, b, pos, neg, d) {
  const f = v => Math.abs(v).toFixed(d);
  if (a >= 0 && b >= 0) return `${f(a)}–${f(b)}°${pos}`;
  if (a <= 0 && b <= 0) return `${f(b)}–${f(a)}°${neg}`;
  return `${f(a)}°${neg}–${f(b)}°${pos}`;
}
function boxLabel([w, s, e, n], d = 2) {
  let lon;
  if (e - w >= 359.999) lon = 'all longitudes';
  else {
    const a = ((((w + 180) % 360) + 360) % 360) - 180, b = a + (e - w);
    lon = b <= 180 ? range(a, b, 'E', 'W', d) : `${Math.abs(a).toFixed(d)}°${a < 0 ? 'W' : 'E'}–${Math.abs(b - 360).toFixed(d)}°${b - 360 < 0 ? 'W' : 'E'}`;
  }
  return `${range(s, n, 'N', 'S', d)}, ${lon}`;
}

// ---------------------------------------------------------------- shared data, filters, charts
// Entries placed only by the continents, seas or oceans they name (no coordinates, no named place, not global):
// data/map/region_only.bin.gz, written by scripts/build_location_stats.py. The regions layer counts them.
let REGION_ONLY = new Uint32Array(0), regionOnlySet = null;
let regionOnlyP = null;
const loadRegionOnly = () => (regionOnlyP ||= getGz('data/map/region_only.bin.gz').then(b => { REGION_ONLY = new Uint32Array(b); regionOnlySet = new Set(REGION_ONLY); }));
const loadSite = () => Promise.all([getJSON('data/map/site.json'), getJSON('data/map/labels.json'), getJSON('data/map/fp_meta.json'), loadRegionOnly()]);

function readFilter(p) {
  const f = {};
  for (const k of FACETS) if (/^\d+$/.test(p.get(k) || '')) f[k] = +p.get(k);
  const regions = (p.get('region') || '').split('|').map(s => s.trim()).filter(Boolean);
  const bb = (p.get('bbox') || '').split(',').map(Number);
  const bbox = bb.length === 4 && bb.every(Number.isFinite) && bb[1] < bb[3] && bb[1] >= -90 && bb[3] <= 90 ? bb : null;
  const place = /^[cspme]:/.test(p.get('place') || '') ? p.get('place') : '';
  return { q: (p.get('q') || '').trim(), f, regions, bbox, place };
}
const hasFilter = F => !!(F.q || Object.keys(F.f).length || F.regions.length || F.place);
const filterParams = (F, extra = {}) => ({ q: F.q, ...F.f, region: F.regions.join('|') || null, bbox: F.bbox ? F.bbox.map(r5).join(',') : null, place: F.place || null, ...extra });

function facetNames(m) {
  return { cat: ['', 'Geospatial', 'Biodiversity'], theme: m.themes.map(cap), group: m.groups.map(glabel), gtype: m.geo_types.map(cap),
    btype: m.bio_types.map(tlabel), lic: m.licences, acc: m.access.map(cap), decade: DECADES, region: m.regions };
}
const FACET_TITLES = { cat: 'Catalogue', theme: 'Theme', group: 'Taxon group', gtype: 'Data type (geospatial)', btype: 'Data type (biodiversity)', lic: 'Licence', acc: 'Access', decade: 'Publication year', region: 'Region' };

// Words describing a filter, for headings and chips: [label, params without it].
function filterChips(F, m, P = null) {
  const names = m ? facetNames(m) : null, out = [];
  if (F.q) out.push([`“${F.q}”`, filterParams({ ...F, q: '' })]);
  for (const [k, v] of Object.entries(F.f)) {
    const f = { ...F.f }; delete f[k];
    out.push([`${FACET_TITLES[k]}: ${names ? names[k][v] ?? v : v}`, filterParams({ ...F, f })]);
  }
  if (F.regions.length) out.push([`Region: ${F.regions.filter(x => x !== 'Antarctic Ocean').join(' or ') || F.regions.join(' or ')}`, filterParams({ ...F, regions: [] })]);
  if (F.place) out.push([`Place: ${P?.byKey.get(F.place)?.name || F.place.slice(2)}`, filterParams({ ...F, place: '' })]);
  if (F.bbox) out.push([`Area: ${boxLabel(F.bbox, 3)}`, filterParams({ ...F, bbox: null })]);
  return out;
}

// Taxon named by a search, for the GBIF and iNaturalist look-ups: a group word, the taxon-group filter, or a
// scientific name (a capitalised word, with up to two lower-case words), unless it is the name of a place.
function taxonOf(F, m, P = null) {
  const words = F.q.toLowerCase().split(/\s+/).filter(Boolean), grp = words.map(w => WORDS[w]).find(Boolean);
  if (grp && TAXA[grp]) return TAXA[grp];
  if (F.f.group !== undefined && m) { const k = m.groups[F.f.group]; if (TAXA[k]) return TAXA[k]; }
  if (!/^[A-Z][a-z]+( [a-z-]+){0,2}$/.test(F.q)) return null;
  const q = fold(F.q);
  if (P && P.rows.some(r => { const n = fold(r.name); return n === q || n.startsWith(q + ' '); })) return null;
  return F.q;
}
const fold = s => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');

// Entries placed only by a region, per region key of the map cells, within the search if there is one.
function regionCounts(site, res) {
  const m = index.meta, R = index.regs, keep = res ? resMask(res) : null;
  const masks = site.bio_keys.map(b => b.regions.reduce((a, nm) => { const k = m.regions.indexOf(nm); return k >= 0 ? a | (1 << k) : a; }, 0));
  const out = new Array(masks.length).fill(0);
  for (const i of REGION_ONLY) {
    if (keep && !keep[i]) continue;
    for (let k = 0; k < masks.length; k++) if (R[i] & masks[k]) out[k]++;
  }
  return out;
}

const tip = Object.assign(document.createElement('div'), { className: 'tip', hidden: true });
tip.setAttribute('role', 'tooltip');
document.body.appendChild(tip);
function bindTips(root) {
  root.querySelectorAll('[data-tip]').forEach(el => {
    const fill = () => { const [v, l] = el.dataset.tip.split('|'); const b = document.createElement('b'), s = document.createElement('span'); b.textContent = v; s.textContent = l || ''; tip.replaceChildren(b, s); tip.hidden = false; };
    const at = (x, y) => { const r = tip.getBoundingClientRect(); tip.style.left = `${Math.min(window.innerWidth - r.width - 8, x + 14)}px`; tip.style.top = `${Math.max(8, y - r.height - 10)}px`; };
    el.addEventListener('pointermove', e => { fill(); at(e.clientX, e.clientY); el.classList.add('on'); });
    el.addEventListener('pointerleave', () => { tip.hidden = true; el.classList.remove('on'); });
    el.addEventListener('focus', () => { fill(); const r = el.getBoundingClientRect(); at(r.left + r.width / 2, r.top); });
    el.addEventListener('blur', () => { tip.hidden = true; });
  });
}

// Horizontal bars, one series: the value at the tip of each bar, the share of the total in the tooltip.
function barChart(items, { color = COL[1], total = 0 } = {}) {
  if (!items.length) return '<p class="small muted">None.</p>';
  const max = Math.max(1, ...items.map(t => t.n));
  return `<div class="bchart">${items.map(t => `<div class="brow" tabindex="0" data-tip="${fmt(t.n)}|${esc(t.label)}${total ? ' · ' + pct(t.n, total) + ' of ' + fmt(total) : ''}">
    <span class="bl">${t.href ? `<a href="${t.href}">${esc(t.label)}</a>` : esc(t.label)}</span>
    <span class="bt"><i style="width:calc((100% - 72px) * ${(t.n / max).toFixed(4)});background:${t.color || color}"></i><em>${fmt(t.n)}</em></span></div>`).join('')}</div>`;
}
const topItems = (obj, label = cap, n = 50, href = null) => Object.entries(obj).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => ({ label: label(k), n: v, href: href ? href(k) : null }));

const niceMax = v => { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)), f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; };
const compact = v => (v >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : v >= 1e4 ? `${+(v / 1e3).toFixed(0)}K` : fmt(v));

// Entries per publication year: columns for 2000-2026 and one for the years before, with a table view.
function yearChart(cols, color) {
  const W = 680, H = 210, L = 46, B = 28, T = 12, R = 6, n = cols.length, slot = (W - L - R) / n, bw = Math.min(18, slot - 2);
  const max = niceMax(Math.max(...cols.map(c => c[1]))), y = v => T + (H - T - B) * (1 - v / max);
  const grid = [0, max / 2, max].map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="gl"/><text x="${L - 6}" y="${y(v) + 4}" class="ax" text-anchor="end">${compact(v)}</text>`).join('');
  const bars = cols.map(([lab, v], k) => {
    const x = L + k * slot + (slot - bw) / 2, top = y(v), base = y(0), r = Math.min(4, bw / 2, base - top);
    const d = v ? `M${x},${base}V${top + r}Q${x},${top} ${x + r},${top}H${x + bw - r}Q${x + bw},${top} ${x + bw},${top + r}V${base}Z` : '';
    const show = k === 0 || (k > 1 && /(0|5)$/.test(lab));
    return `<g tabindex="0" data-tip="${fmt(v)}|${esc(lab)}" class="col"><rect x="${L + k * slot}" y="${T}" width="${slot}" height="${H - T - B}" fill="transparent"/>${d ? `<path d="${d}" fill="${color}"/>` : ''}${show ? `<text x="${x + bw / 2}" y="${H - 9}" class="ax" text-anchor="middle">${k === 0 ? '&lt;2000' : lab}</text>` : ''}</g>`;
  }).join('');
  return `<svg class="ychart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Entries per publication year">${grid}${bars}</svg>
    <details class="tview"><summary>Table</summary><table class="t"><thead><tr><th>Year</th><th>Entries</th></tr></thead><tbody>${cols.map(([l, v]) => `<tr><td>${esc(l)}</td><td class="num">${fmt(v)}</td></tr>`).join('')}</tbody></table></details>`;
}
const yearCols = (byYear, before) => [['before 2000', before], ...Array.from({ length: 27 }, (_, k) => [String(2000 + k), byYear[String(2000 + k)] || 0])];

// ---------------------------------------------------------------- lists of entries for downloads
const ENTRY_COLS = [['id', 'Entry'], ['title', 'Title'], ['catalogue', 'Catalogue'], ['year', 'Year'], ['creators', 'Creators'], ['host', 'Host or repository'],
  ['doi', 'DOI'], ['url', 'Link'], ['licence', 'Licence'], ['access', 'Access'], ['tags', 'Themes or taxon groups'], ['types', 'Data types'],
  ['extent', 'Extent'], ['regions', 'Regions named'], ['located', 'Located by'], ['atlas', 'Atlas page']];
async function entryRows(ids, how = '', progress = null) {
  const recs = await index.records(ids, progress);
  return { columns: ENTRY_COLS, rows: recs.map(r => ({ kind: 'dataset', id: r.id, title: r.title, catalogue: r.cat === 1 ? 'geospatial' : 'biodiversity', year: r.odd ? '' : r.year,
    creators: r.creators, host: r.host, doi: r.doi, url: r.url, licence: r.lic, access: r.acc, tags: (r.cat === 1 ? r.tags.map(cap) : r.tags.map(glabel)).join('; '),
    types: (r.cat === 1 ? r.types.map(cap) : r.types.filter(t => t !== 'unclassified').map(tlabel)).join('; '), extent: r.ext, regions: r.regions.join('; '), located: how, atlas: atlasUrl(r.id) })) };
}
// Entries in the order of the search ranking (rank score, then index).
const rankIds = ids => { const A = index.attr; return [...ids].sort((a, b) => (A[4 * b + 3] - A[4 * a + 3]) || a - b); };

// ---------------------------------------------------------------- panel and map explorer (map page and search map tab)
class Panel {
  constructor(el) { this.el = el; this.stack = []; }
  show(render, push = true) { if (push) this.stack.push(render); else this.stack = [render]; this.draw(); }
  back() { if (this.stack.length > 1) this.stack.pop(); this.draw(); }
  draw() { const r = this.stack[this.stack.length - 1]; this.el.scrollTop = 0; if (r) r(this.el, this.stack.length > 1); }
}

// ctx: { atlas, fp, site, labels, meta, panel, F, mask, resMask, res, regionCounts, token, taxon }
function explorer(ctx) {
  const { fp, site, labels } = ctx;
  const backBtn = back => (back ? '<button class="back" type="button">← Back</button>' : '');
  const wireBack = el => el.querySelector('.back')?.addEventListener('click', () => { ctx.atlas.highlightBox(null); ctx.panel.back(); });
  const sizeLabel = id => {
    const parts = partsOf(fp, id), b = parts[0] || (fp.bio2geo.get(id) || []).map(g => footprint(fp, g)).find(Boolean);
    if (!b) return '';
    const w = b[0] > b[2] ? b[2] + 360 - b[0] : b[2] - b[0], h = b[3] - b[1];
    return (w === 0 && h === 0 ? 'point' : `box ${km(Math.max(w, h))} across`) + (parts.length > 1 ? ` and ${parts.length - 1} more` : '');
  };

  // A list of entries, 20 at a time, each opening its details in the panel.
  function listInto(box, ids, empty) {
    if (!ids.length) { box.innerHTML = `<p class="small muted">${empty}</p>`; return; }
    let shown = 0;
    box.innerHTML = '<div class="items"></div><button class="btn sm" type="button">Show 20 more</button>';
    const more = async () => {
      const token = ctx.token, part = ids.slice(shown, shown + 20), recs = await index.records(part);
      if (stale(token)) return;
      shown += part.length;
      box.querySelector('.items').insertAdjacentHTML('beforeend', recs.map(r => {
        const kind = r.cat === 1 ? (r.types[0] ? cap(r.types[0]) : r.tags[0] ? cap(r.tags[0]) : 'Geospatial') : (r.tags[0] ? glabel(r.tags[0]) : 'Biodiversity');
        const meta = [kind, r.year && !r.odd ? r.year : '', r.host, sizeLabel(r.i)].filter(Boolean).map(esc).join(' · ');
        return `<button type="button" class="ditem" data-i="${r.i}"><b>${esc(r.title)}</b><span>${meta}</span></button>`;
      }).join(''));
      box.querySelectorAll('.ditem:not([data-w])').forEach(b => { b.dataset.w = '1'; b.addEventListener('click', () => ctx.panel.show(details(+b.dataset.i))); });
      box.querySelector('.btn').hidden = shown >= ids.length;
    };
    box.querySelector('.btn').addEventListener('click', more);
    more();
  }

  // Entries of the search (or all) placed only by the region of a map cell.
  function regionEntries(cell, mask) {
    const key = labels.key[cell];
    if (key < 0) return { names: [], ids: [] };
    const m = index.meta, R = index.regs, regs = site.bio_keys[key].regions;
    const bits = regs.reduce((a, nm) => { const k = m.regions.indexOf(nm); return k >= 0 ? a | (1 << k) : a; }, 0), out = [];
    for (const i of REGION_ONLY) if ((R[i] & bits) && (!mask || mask[i])) out.push(i);
    const shown = regs.filter(x => x !== 'Antarctic Ocean');
    return { names: shown.length ? shown : regs, ids: rankIds(out) };
  }
  let globalCache = null;
  function globalEntries(mask) {
    if (!globalCache) {
      const m = index.meta, A = index.attr, g = m.extents.indexOf('global'), out = [];
      for (let i = 1; i < m.n; i++) if ((A[4 * i] & 3) && ((A[4 * i] >> 3) & 7) === g && !onMap(fp, i)) out.push(i);
      globalCache = rankIds(out);
    }
    return mask ? globalCache.filter(i => mask[i]) : globalCache;
  }
  let gl = -1;
  const isGlobal = e => { if (gl < 0) gl = index.meta.extents.indexOf('global'); return ((index.attr[4 * e] >> 3) & 7) === gl; };
  const env = { index, fp, ctx, listInto, entryRows, rank: rankIds, onMap: e => onMap(fp, e), isGlobal,
    regionEntries, globalEntries, currentToken: () => viewToken };

  // Species or other taxon named by the search: GBIF match, IUCN category, counts, links, and for plant species the
  // botanical areas of WCVP shaded on the map.
  async function speciesBox(el) {
    const name = ctx.taxon;
    if (!name) return;
    el.innerHTML = '<p class="small muted">Asking GBIF…</p>';
    if (typeof name === 'object') {
      ctx.atlas.taxonKey = name.keys;
      ctx.atlas.setRange(null);
      if (ctx.atlas.st.gbif) ctx.atlas.setGbif(true, name.keys);
      const n = await gsp.occurrences(name.keys).catch(() => null);
      if (!el.isConnected) return;
      el.innerHTML = `<p class="small" style="margin:0 0 6px">${esc(name.label)}: ${esc(name.names)} in the GBIF backbone.</p>
        <div class="tiles"><div class="tile"><b>${n === null ? '?' : fmt(n)}</b><span>occurrence records in GBIF</span></div></div>
        <p class="small muted">${ctx.atlas.st.gbif ? 'The purple and yellow dots are their GBIF records; a click on the map lists the species recorded there.' : 'Tick “GBIF occurrences” in the map layers to see their GBIF records.'}</p>
        <div class="links"><a class="pill" href="https://www.gbif.org/occurrence/search?${tkParam(name.keys, 'taxon_key').slice(1)}" target="_blank" rel="noopener">GBIF records ↗</a></div>`;
      return;
    }
    try {
      const m = await gsp.match(name), oneWord = !name.includes(' ');
      if (!m.usageKey || m.matchType === 'NONE' || m.matchType === 'HIGHERRANK' || (oneWord && m.matchType !== 'EXACT')) {
        ctx.atlas.setRange(null);
        if (oneWord) { el.closest('#vtx')?.previousElementSibling?.remove(); el.remove(); } else el.innerHTML = `<p class="small muted">GBIF has no name match for “${esc(name)}”.</p>`;
        return;
      }
      const key = m.usageKey, canon = m.canonicalName || name, plant = m.kingdom === 'Plantae' && m.rank === 'SPECIES';
      ctx.atlas.taxonKey = key;
      if (ctx.atlas.st.gbif) ctx.atlas.setGbif(true, key);
      const [count, iucn, vern, wcvp, tds] = await Promise.all([gsp.occurrences(key).catch(() => null), gsp.iucn(key), gsp.vernacular(key),
        plant ? speciesRange(canon).catch(() => null) : null, taxonDatasets(key).catch(() => null)]);
      if (!el.isConnected) return;
      const cat = iucn?.code || iucn?.category;
      let rangeHtml = '', rangeBox = null;
      if (wcvp) {
        const outl = await areaOutlines();
        const feats = wcvp.areas.map(([code, f]) => ({ rings: outl[code] || [], status: f & 2 ? 'extinct' : f & 1 ? 'introduced' : 'native', doubtful: !!(f & 4) }));
        ctx.atlas.setRange(feats, canon);
        rangeBox = ringsBox(feats.flatMap(f => f.rings));
        // zoom to the range when it is out of view or small in it (a shared view that shows it is kept)
        const v = ctx.atlas.view(), vArea = (v.e - v.w) * (v.n - v.s);
        if (rangeBox && (rangeBox[2] < v.w || rangeBox[0] > v.e || rangeBox[3] < v.s || rangeBox[1] > v.n || (rangeBox[2] - rangeBox[0]) * (rangeBox[3] - rangeBox[1]) < 0.04 * vArea)) ctx.atlas.fitBox(rangeBox, 7);
        const nat = wcvp.areas.filter(a => !(a[1] & 1)).length, intro = wcvp.areas.length - nat;
        rangeHtml = `<div class="tile"><b>${fmt(nat)}</b><span>botanical areas where it is native (WCVP); ${fmt(intro)} where introduced</span></div>`;
      } else ctx.atlas.setRange(null);
      const powo = wcvp?.ipni ? `https://powo.science.kew.org/taxon/urn:lsid:ipni.org:names:${wcvp.ipni}` : '';
      el.innerHTML = `<p style="margin:0 0 6px"><b><em>${esc(canon)}</em></b>${vern ? ` · ${esc(vern)}` : ''}<br><span class="small muted">${esc([cap(String(m.rank || '').toLowerCase()), m.family, m.order, m.class, m.kingdom].filter(Boolean).join(' · '))}</span></p>
        ${cat ? `<p class="small" style="margin:0 0 6px">IUCN Red List: <span class="iucn i${esc(cat)}">${esc(cat)}</span> ${esc(IUCN_NAMES[cat] || '')} (through GBIF)</p>` : ''}
        <div class="tiles"><div class="tile"><b>${count === null ? '?' : fmt(count)}</b><span>occurrence records in GBIF</span></div><div class="tile"><b>${tds ? fmt(tds.datasets.length) + (tds.datasets.length >= 1000 ? '+' : '') : '?'}</b><span>GBIF datasets with its records (<a href="${hash('search', { q: canon, tab: 'outside' })}">list</a>)</span></div>${rangeHtml}<div class="tile" id="vinat"><b>…</b><span>research-grade iNaturalist observations</span></div></div>
        <p class="small muted">${ctx.atlas.st.gbif ? 'The purple and yellow dots are its GBIF records.' : 'Tick “GBIF occurrences” in the map layers to see its GBIF records.'}${wcvp ? ' Shaded: its botanical areas in the World Checklist of Vascular Plants (green native, orange introduced).' : ''}</p>
        <div class="links"><a class="pill" href="https://www.gbif.org/species/${key}" target="_blank" rel="noopener">GBIF species page ↗</a><a class="pill" href="https://www.gbif.org/occurrence/search?taxon_key=${key}" target="_blank" rel="noopener">GBIF records ↗</a>
          ${powo ? `<a class="pill" href="${powo}" target="_blank" rel="noopener">Plants of the World Online ↗</a>` : ''}<a class="pill" href="https://www.iucnredlist.org/search?query=${encodeURIComponent(canon)}&searchType=species" target="_blank" rel="noopener">IUCN Red List ↗</a>
          <a class="pill" href="https://en.wikipedia.org/wiki/${encodeURIComponent(canon.replace(/ /g, '_'))}" target="_blank" rel="noopener">Wikipedia ↗</a><a class="pill" href="${hash('search', { q: canon, tab: 'publications' })}">Papers about it</a></div>
        ${wcvp ? `<div class="links"><button type="button" class="pill" id="rzoom">Zoom to its range</button><button type="button" class="pill" id="rgeo">Download its botanical areas (GeoJSON)</button></div>` : ''}
        <details class="more"><summary>Download its GBIF records with a citable DOI (R)</summary><pre class="code">library(rgbif)\n# needs a GBIF account: GBIF_USER, GBIF_PWD and GBIF_EMAIL in .Renviron\nocc_download(pred("taxonKey", ${key}), format = "SIMPLE_CSV")</pre></details>`;
      el.querySelector('#rzoom')?.addEventListener('click', () => { if (rangeBox) ctx.atlas.fitBox(rangeBox, 7); });
      el.querySelector('#rgeo')?.addEventListener('click', async () => save(`${slug(canon)}-botanical-areas-wcvp.geojson`, JSON.stringify(await rangeGeoJSON(wcvp), null, 1), 'application/geo+json'));
      inaturalist.taxon(canon).then(t => { const x = el.querySelector('#vinat b'); if (x) x.textContent = t ? fmt(t.rg) : 'none'; }).catch(() => { const x = el.querySelector('#vinat b'); if (x) x.textContent = '?'; });
    } catch (e) { el.innerHTML = `<p class="small muted">GBIF did not answer (${esc(e.message)}).</p>`; }
  }

  // Records outside the catalogue for the search words (Zenodo, DataCite), asked once per search; those with
  // coordinates can be drawn on the map.
  function outsideBox(el) {
    const q = ctx.F.q;
    if (ctx.liveQ !== q) { ctx.liveQ = q; ctx.liveP = liveDatasets(q, { size: 100 }); ctx.liveShown = false; ctx.atlas.setLive(null); }
    ctx.liveP.then(res => {
      if (!el.isConnected) return;
      const items = [...res.zenodo.items, ...res.datacite.items], located = items.filter(it => it.places.length);
      const n = (res.zenodo.total || 0) + (res.datacite.total || 0);
      el.innerHTML = `<div class="tiles"><div class="tile"><b>${res.zenodo.error ? '?' : fmt(res.zenodo.total)}</b><span>records in Zenodo</span></div><div class="tile"><b>${res.datacite.error ? '?' : fmt(res.datacite.total)}</b><span>datasets and images in DataCite</span></div></div>
        <p class="small muted">Records whose words match the search but that are not in the catalogue releases; ${fmt(located.length)} of the best ${fmt(items.length)} give coordinates.</p>
        <div class="links">${located.length ? `<button type="button" class="pill" id="liveMap">${ctx.liveShown ? 'Hide them on the map' : `Draw the ${fmt(located.length)} on the map`}</button>` : ''}<a class="pill" href="${hash('search', filterParams(ctx.F, { tab: 'outside' }))}">List ${n > 200 ? 'the best' : 'all'} in Search</a></div>`;
      el.querySelector('#liveMap')?.addEventListener('click', () => { ctx.liveShown = !ctx.liveShown; ctx.atlas.setLive(ctx.liveShown ? located : null); ctx.panel.draw(); });
    }).catch(e => { if (el.isConnected) el.innerHTML = `<p class="small muted">Zenodo and DataCite could not be asked (${esc(e.message)}).</p>`; });
  }

  function overview() {
    return (el, back) => {
      const a = ctx.atlas, v = a.view(), capv = a.st.cap ? capSide(v.tz) : Infinity, world = v.e - v.w >= 359.9 && v.n - v.s >= 170;
      const small = entriesIn(fp, v.w, v.s, v.e, v.n, { mask: ctx.mask, maxSide: capv });
      const large = Number.isFinite(capv) ? entriesIn(fp, v.w, v.s, v.e, v.n, { mask: ctx.mask, minSide: capv }) : new Set();
      const bbox = world ? null : [v.w, v.s, v.e, v.n];
      const listed = world ? (ctx.res ? ctx.res.total : site.stats.geo.entries + site.stats.bio.entries) : listCount(ctx, entriesIn(fp, v.w, v.s, v.e, v.n));
      const chips = filterChips(ctx.F, index.meta, ctx.P).map(c => c[0]).join(' · ');
      const regionsMode = a.st.mode === 'regions';
      el.innerHTML = `${backBtn(back)}<p class="eyebrow">In this view</p><h2 class="ph">${world ? 'The whole world' : esc(boxLabel([v.w, v.s, v.e, v.n], v.tz >= 8 ? 3 : 1))}</h2>
        ${chips ? `<p class="fline">Search: ${esc(chips)}</p>` : ''}${ctx.res?.missing ? `<p class="issue">No entry contains “${esc(ctx.res.missing)}”. Try a shorter or different word.</p>` : ''}${ctx.res?.empty ? '<p class="issue">The words are too common or too short to search.</p>' : ''}
        <p class="hint">Click anywhere on the map to see everything known there: datasets with coordinates, datasets that name the place, global ones, GBIF records and species, and the plants of the area.</p>
        <div class="tiles"><div class="tile"><b>${fmt(small.size)}</b><span>datasets with coordinates in view${Number.isFinite(capv) && capv < 360 ? `, footprints up to about ${km(capv)} across` : ''}</span></div>
        ${large.size ? `<div class="tile"><b>${fmt(large.size)}</b><span>larger footprints that also overlap the view</span></div>` : ''}</div>
        ${!world && !listed && ctx.res ? `<a class="btn dark wide" href="${hash('search', filterParams(ctx.F))}">List all ${fmt(ctx.res.total)} entries</a>`
          : `<a class="btn dark wide" href="${hash('search', filterParams(ctx.F, { bbox: bbox ? bbox.map(r5).join(',') : null }))}">${world ? `List all ${fmt(listed)} entries` : `List the ${fmt(listed)} entries with coordinates in view`}</a>`}
        ${/\b(biome|ecoregion|ecoreg|realm)/i.test(ctx.F.q) && !a.st.bio ? '<p class="hint">Biomes and ecoregions can be drawn on the map: <button type="button" class="linkish" id="showBio">show the layer of RESOLVE Ecoregions 2017</button>.</p>' : ''}
        ${ctx.taxon ? `<h3>${esc(ctx.taxon.label || ctx.taxon)}</h3><div id="vtx"></div>` : ''}
        ${ctx.F.q ? '<h3>Outside the catalogue</h3><div id="vout"><p class="small muted">Asking Zenodo and DataCite…</p></div>' : ''}
        ${regionsMode ? '<h3>Entries by region</h3><div id="vrg"></div>' : ''}
        <h3>Themes in view</h3><div id="vth"><p class="small muted">Loading…</p></div>
        <h3>Data types in view</h3><div id="vty"></div>
        <p class="small muted note">Squares count datasets with coordinates (${fmt(ctx.meta.geo_footprints)} geospatial and ${fmt(ctx.meta.bio_footprints)} biodiversity entries); circles count entries without coordinates that name a country, state, landform, sea or ecoregion; the <button type="button" class="linkish" id="toRegions">regions</button> layer shows those that only name a continent, sea or ocean. Global entries are listed when you click.</p>`;
      wireBack(el);
      el.querySelector('#toRegions')?.addEventListener('click', () => a.setMode('regions'));
      el.querySelector('#showBio')?.addEventListener('click', () => { a.setBiomes(true); a.on.change?.(a.st); });
      if (ctx.F.q) outsideBox(el.querySelector('#vout'));
      if (regionsMode) {
        const counts = ctx.regionCounts, items = site.bio_keys.map((b, k) => ({ k, label: b.regions.filter(x => x !== 'Antarctic Ocean').join(' · ') || b.regions.join(' · '), n: counts[k] })).filter(t => t.n > 0).sort((x, y) => y.n - x.n);
        el.querySelector('#vrg').innerHTML = barChart(items, { color: COL[2] });
        el.querySelectorAll('#vrg .brow').forEach((row, j) => { row.style.cursor = 'pointer'; row.addEventListener('click', () => ctx.panel.show(region(items[j].k))); });
      }
      if (ctx.taxon) speciesBox(el.querySelector('#vtx'));
      const token = ctx.token;
      index.init().then(() => {
        if (stale(token) || !el.querySelector('#vth')) return;
        const m = index.meta, th = new Map(), ty = new Map(), all = [...small, ...large];
        for (const i of all) {
          if (i >= GEO_N) continue;
          for (let k = 0, t = index.tags[i]; t; k++, t >>>= 1) if (t & 1) th.set(k, (th.get(k) || 0) + 1);
          for (let k = 0, t = index.types[i]; t; k++, t >>>= 1) if (t & 1) ty.set(k, (ty.get(k) || 0) + 1);
        }
        const items = (mp, names) => [...mp.entries()].sort((x, y) => y[1] - x[1]).slice(0, 8).map(([k, n]) => ({ label: cap(names[k]), n }));
        el.querySelector('#vth').innerHTML = barChart(items(th, m.themes), { total: all.length });
        el.querySelector('#vty').innerHTML = barChart(items(ty, m.geo_types), { total: all.length });
        bindTips(el);
      }).catch(() => { const x = el.querySelector('#vth'); if (x) x.innerHTML = '<p class="small muted">The search index did not load.</p>'; });
      bindTips(el);
    };
  }

  function details(id) {
    return async (el, back) => {
      const token = ctx.token;
      el.innerHTML = `${backBtn(back)}<p class="small muted">Loading…</p>`;
      wireBack(el);
      const [r] = await index.records([id]).catch(() => []);
      if (stale(token)) return;
      if (!r) { el.innerHTML = `${backBtn(back)}<p>This entry could not be loaded.</p>`; wireBack(el); return; }
      const geoIds = r.cat === 1 ? [] : (fp.bio2geo.get(r.i) || []);
      const own = partsOf(fp, r.i), box = own[0] || geoIds.map(g => footprint(fp, g)).find(Boolean) || null;
      const twins = r.cat === 1 ? (fp.geo2bio.get(r.i) || []).map(b => 'BDC-' + String(b - GEO_N).padStart(6, '0')) : geoIds.map(g => 'GDC' + String(g).padStart(7, '0'));
      const fpText = !box ? (r.placeholder ? 'A placeholder box (0, 0, 0, 0) in the source record; not on the map' : r.ext === 'global' ? 'Global; not drawn' : r.issue ? 'Not drawn: see the known issue' : 'No coordinates')
        : own.length > 1 ? (fp.meta.extra_sites?.[r.id] ? `${own.length} boxes around its field sites, from ${fp.meta.extra_sites[r.id]}` : `${own.length} points or boxes from the DataCite record`) : box[0] === box[2] && box[1] === box[3] ? `Point at ${box[1].toFixed(4)}, ${box[0].toFixed(4)} (latitude, longitude)` : `Box W ${box[0]}, S ${box[1]}, E ${box[2]}, N ${box[3]}`;
      const labels2 = r.cat === 1 ? r.tags.map(cap) : r.tags.map(glabel), types = r.cat === 1 ? r.types.map(cap) : r.types.filter(t => t !== 'unclassified').map(tlabel);
      const rows = [['Data types', types.join(', ') || 'none assigned'], [r.cat === 1 ? 'Themes' : 'Taxon groups', labels2.join(', ') || 'none assigned'],
        ['Creators', r.creators || 'not stated'], [r.cat === 1 ? 'Host' : 'Repository', r.host || 'not stated'], ['Year', r.year ? r.year + (r.odd ? ' (implausible, as published)' : '') : 'not stated'],
        ['Licence and access', `${r.lic} · ${r.acc}`], ['Where', fpText], ['Extent', [r.ext, r.regions.join(', ')].filter(Boolean).join(' · ')]];
      if (box) ctx.atlas.highlightBox(box);
      el.innerHTML = `${backBtn(back)}<p class="eyebrow" style="color:${COL[r.cat]}">${r.cat === 1 ? 'Geospatial dataset' : 'Biodiversity dataset'} · ${esc(r.id)}</p>
        <h2 class="ph">${esc(r.title)}</h2>
        <div class="btnrow"><a class="btn accent" href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener">Open the dataset ↗</a><a class="btn" href="#/dataset/${r.id}">Full record</a>${box ? '<button class="btn" type="button" id="zoomTo">Zoom to it</button>' : ''}</div>
        <dl class="kv">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}
          <dt>Places named</dt><dd id="dplaces">…</dd>
          <dt>Link</dt><dd><a href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener">${esc(r.doi ? 'doi:' + r.doi : r.url)}</a></dd>
          ${twins.length ? `<dt>Also listed as</dt><dd>${twins.slice(0, 12).map(t => `<a href="#/dataset/${t}">${t}</a>`).join(', ')}${twins.length > 12 ? ` and ${fmt(twins.length - 12)} more` : ''}</dd>` : ''}</dl>
        ${r.issue ? `<p class="issue"><strong>Known issue:</strong> ${esc(r.issue)}</p>` : ''}`;
      wireBack(el);
      el.querySelector('#zoomTo')?.addEventListener('click', () => ctx.atlas.fitBox(box));
      placesLine(r.i).then(h => { const x = el.querySelector('#dplaces'); if (x) x.innerHTML = h; }).catch(() => {});
    };
  }

  // A place that entries name: the entries without coordinates that name it, and those whose coordinates fall in it.
  function place(row) {
    return async (el, back) => {
      const token = ctx.token;
      el.innerHTML = `${backBtn(back)}<p class="small muted">Loading…</p>`;
      wireBack(el);
      const [M] = await Promise.all([loadMembers(), index.init()]);
      if (stale(token)) return;
      const named = rankIds(entriesOf(M, row.i, { flags: PF.named, mask: ctx.resMask, skip: e => onMap(fp, e) || env.isGlobal(e) }));
      const inside = rankIds(entriesOf(M, row.i, { flags: PF.coords, mask: ctx.resMask }));
      outlineOf(row.key).then(r2 => { if (!stale(token)) ctx.atlas.highlightRings(r2); }).catch(() => {});
      el.innerHTML = `${backBtn(back)}<p class="eyebrow">${esc(kindLabel(row.kind))}</p><h2 class="ph">${esc(row.name)}</h2>
        <div class="tiles"><div class="tile"><b>${fmt(named.length)}</b><span>entries without coordinates that name it${hasFilter(ctx.F) ? ' and match the search' : ''} (global ones apart)</span></div>
        <div class="tile"><b>${fmt(inside.length)}</b><span>entries with coordinates inside it (small footprints)</span></div></div>
        <div class="btnrow"><button class="btn" type="button" id="pzoom">Zoom to it</button><a class="btn dark" href="${hash('search', filterParams({ ...ctx.F, place: row.key, bbox: null }))}">List all in Search</a></div>
        <details class="rsec" open><summary><span>Naming ${esc(row.name)}</span><b>${fmt(named.length)}</b></summary><div class="rbody"><div id="plist1"></div></div></details>
        <details class="rsec"><summary><span>With coordinates inside it</span><b>${fmt(inside.length)}</b></summary><div class="rbody"><div id="plist2"></div></div></details>
        <div id="pdl"></div>
        <p class="small muted note">Place names are matched in titles, keywords, descriptions (sentences about funding and affiliations are skipped) and the place names of DataCite records. ${site.located?.precision ? `In a check of ${fmt(site.located.precision.read)} matches drawn at random, ${fmt(site.located.precision.correct)} named the place where the data come from.` : ''}</p>`;
      wireBack(el);
      el.querySelector('#pzoom').addEventListener('click', () => { const [w, s, e, n] = row.bbox; ctx.atlas.fitBox([w, s, e, n], 9); });
      listInto(el.querySelector('#plist1'), named, 'None.');
      const d2 = el.querySelector('#plist2');
      d2.closest('details').addEventListener('toggle', () => { if (!d2.dataset.done) { d2.dataset.done = '1'; listInto(d2, inside, 'None.'); } }, { once: true });
      downloadBox(el.querySelector('#pdl'), { title: `datasets of ${row.name}`, get: async p => [
        { title: `Naming ${row.name}`, ...(await entryRows(named, `named: ${row.name}`, p)) },
        { title: `Coordinates in ${row.name}`, ...(await entryRows(inside, 'coordinates', p)) }] });
    };
  }

  function region(key) {
    return async (el, back) => {
      const token = ctx.token, b = site.bio_keys[key], shown = b.regions.filter(x => x !== 'Antarctic Ocean');
      const names = shown.length ? shown : b.regions, n = ctx.regionCounts[key];
      const params = filterParams({ ...ctx.F, regions: b.regions, bbox: null });
      el.innerHTML = `${backBtn(back)}<p class="eyebrow" style="color:${COL[2]}">Region</p><h2 class="ph">${esc(names.join(' · '))}</h2>
        <div class="tiles"><div class="tile"><b>${fmt(n)}</b><span>entries without coordinates or a named place that name ${esc(orList(names))}${hasFilter(ctx.F) ? ' and match the search' : ''}; global ones are not counted</span></div></div>
        <a class="btn dark wide" href="${hash('search', params)}">Search all entries that name it</a>
        <h3>By taxon group</h3><div id="rg"><p class="small muted">Loading…</p></div>
        <h3>Most relevant</h3><div id="rl"></div>`;
      wireBack(el);
      try {
        const res = await index.run({ q: ctx.F.q, f: ctx.F.f, regions: b.regions, only: regionOnlySet });
        if (stale(token) || !el.querySelector('#rg')) return;
        const m = index.meta, gr = [...(res.facets.group || new Map()).entries()].sort((x, y) => y[1] - x[1]).slice(0, 10).map(([k, v]) => ({ label: glabel(m.groups[k]), n: v }));
        el.querySelector('#rg').innerHTML = barChart(gr, { color: COL[2], total: res.total });
        bindTips(el);
        listInto(el.querySelector('#rl'), res.ids, 'None.');
      } catch (e) { el.querySelector('#rg').innerHTML = `<p class="small muted">The search index did not load (${esc(e.message)}).</p>`; }
    };
  }

  // A click opens its report on top of the overview, so that Back returns to the overview.
  function onClick(info) {
    ctx.panel.stack.length = Math.min(1, ctx.panel.stack.length);
    if (info.mode === 'regions') {
      const key = labels.key[info.cell];
      if (key >= 0) ctx.panel.show(region(key)); else { ctx.atlas.highlightBox(null); ctx.panel.draw(); }
      return;
    }
    ctx.panel.show(report(env, info));
  }
  // A drawn area opens its report on top of the overview.
  function onArea(ring) {
    ctx.panel.stack.length = Math.min(1, ctx.panel.stack.length);
    ctx.panel.show(areaReport(env, ring));
  }
  return { overview, details, region, place, onClick, onArea };
}

// The places an entry names, as links (data/places).
async function placesLine(i) {
  const [P, M] = await Promise.all([loadPlaces(), loadMembers()]);
  const ps = placesOfEntry(M, i).filter(x => x.flags & PF.named).slice(0, 12);
  if (!ps.length) return 'none found';
  const how = f => [f & PF.title ? 'title' : '', f & PF.description ? 'description' : '', f & PF.datacite ? 'DataCite place' : ''].filter(Boolean).join(', ');
  return ps.map(x => { const r = P.rows[x.p]; return `<a href="${hash('', { place: r.key })}">${esc(r.name)}</a> <span class="muted small">(${esc(how(x.flags))})</span>`; }).join('; ');
}

const onOverview = ctx => ctx.panel.stack.length === 1 && ctx.panel.stack[0].overview;

// Entries that the search lists for an area: the entries whose footprint overlaps it and the biodiversity entries
// that share the DOI of a geospatial one, among the results of the current search (ctx.resMask) if there is one.
function listCount(ctx, ids) {
  const seen = new Set(), rm = ctx.resMask;
  let n = 0;
  for (const g of ids) {
    if (!seen.has(g)) { seen.add(g); if (!rm || rm[g]) n++; }
    for (const b of ctx.fp.geo2bio.get(g) || []) if (!seen.has(b)) { seen.add(b); if (!rm || rm[b]) n++; }
  }
  return n;
}
const resMask = res => { if (!res) return null; const m = new Uint8Array(index.meta.n); for (const i of res.ids) m[i] = 1; return m; };

// Entries of a place for the search (names it, or a small footprint lies in it).
async function placeSet(key) {
  const [P, M] = await Promise.all([loadPlaces(), loadMembers()]), row = P.byKey.get(key);
  return row ? new Set(entriesOf(M, row.i, { flags: 15 })) : new Set();
}

// Circles of the map: entries without coordinates that name each place, among the search results.
async function placeCounts(ctx) {
  const [P, M] = await Promise.all([loadPlaces(), loadMembers(), index.init()]), counts = new Int32Array(P.rows.length), rm = ctx.resMask, fp = ctx.fp;
  const A = index.attr, gl = index.meta.extents.indexOf('global');
  for (let p = 0; p < P.rows.length; p++) {
    let n = 0;
    for (let k = M.off[p]; k < M.off[p + 1]; k++) {
      const v = M.vals[k];
      if (!(v & PF.named)) continue;
      const e = Math.floor(v / 16);
      if ((rm && !rm[e]) || onMap(fp, e) || ((A[4 * e] >> 3) & 7) === gl) continue;   // on the map, or global
      n++;
    }
    counts[p] = n;
  }
  return { P, counts };
}

// Search state for a map: the index run, the mask of footprints, counts per region and per place.
async function applyFilter(ctx) {
  await index.init();
  ctx.P = await loadPlaces().catch(() => null);
  if (!hasFilter(ctx.F)) { ctx.res = null; ctx.mask = null; ctx.resMask = null; }
  else {
    const only = ctx.F.place ? await placeSet(ctx.F.place) : null;
    ctx.res = await index.run({ q: ctx.F.q, f: ctx.F.f, regions: ctx.F.regions, only });
    ctx.mask = geoMask(ctx.fp, ctx.res.ids);
    ctx.resMask = resMask(ctx.res);
  }
  ctx.taxon = taxonOf(ctx.F, index.meta, ctx.P);
  ctx.regionCounts = regionCounts(ctx.site, ctx.res);
  ctx.atlas.setMask(ctx.mask);
  ctx.atlas.setRegionCounts(ctx.regionCounts);
  if (!ctx.taxon) { ctx.atlas.taxonKey = null; ctx.atlas.setRange(null); if (ctx.atlas.st.gbif) ctx.atlas.setGbif(true, null); }
  placeCounts(ctx).then(({ P, counts }) => ctx.atlas.setPlaces(P.rows, counts)).catch(() => {});
}

const parseView = s => { const v = (s || '').split(',').map(Number); return v.length === 3 && v.every(Number.isFinite) && Math.abs(v[0]) <= 90 && v[2] >= 0 && v[2] <= 17 ? { lat: v[0], lon: v[1], z: v[2] } : {}; };

// Bounding box [w, s, e, n] of rings of [lat, lon] pairs.
const ringsBox = rings => {
  let w = 180, so = 90, e = -180, n = -90;
  for (const r of rings) for (const [la, lo] of r) { w = Math.min(w, lo); e = Math.max(e, lo); so = Math.min(so, la); n = Math.max(n, la); }
  return w <= e ? [w, so, e, n] : null;
};
const parsePt = s => { const v = (s || '').split(',').map(Number); return v.length === 2 && v.every(Number.isFinite) && Math.abs(v[0]) <= 90 && Math.abs(v[1]) <= 180 ? { lat: v[0], lon: v[1] } : null; };

// Map layers and base maps offered when a search begins with their name or a word for them.
const LAYER_SUGGEST = [
  ['Biomes and ecoregions (RESOLVE Ecoregions 2017)', 'map layer · 14 biomes and 846 ecoregions', ['biome', 'ecoregion', 'eco region', 'realm', 'resolve', 'vegetation zone'], { layer: 'bio' }],
  ['Satellite image (Sentinel-2 cloudless 2024)', 'base map', ['satellite', 'sentinel', 'imagery', 'google earth', 'aerial', 'orthophoto'], { base: 'satellite' }],
  ['Topography', 'base map', ['topography', 'topographic', 'terrain', 'elevation', 'altitude', 'dem '], { base: 'topo' }],
  ['Hillshade', 'base map', ['hillshade', 'hill shade', 'shaded relief', 'relief'], { base: 'hillshade' }],
  ['Relief and ocean depth', 'base map', ['bathymetry', 'ocean depth', 'sea floor', 'seafloor', 'relief'], { base: 'relief' }],
  ['Night lights (Black Marble)', 'base map', ['night light', 'nightlight', 'black marble', 'night'], { base: 'night' }],
  ['Streets (OpenStreetMap)', 'base map', ['street', 'road', 'google map', 'openstreetmap', 'osm'], { base: 'osm' }],
  ['Rivers and lakes', 'map layer', ['river', 'lake', 'hydrography', 'stream'], { layer: 'rivers' }],
  ['Place names and borders', 'map layer', ['border', 'boundary', 'boundaries', 'place name', 'labels'], { layer: 'labels' }],
];
const layerSuggestions = () => LAYER_SUGGEST.map(([label, sub, words, pick]) => ({ group: 'Map layers and base maps', label, sub, pick, first: true,
  test: q => q.length >= 3 && words.some(w => w.startsWith(q) || (q.startsWith(w.trim()) && q.length <= w.length + 3)) }));
// Turn on a suggested layer or base map.
function applyLayerPick(atlas, pk) {
  if (pk.base) atlas.setBase(pk.base);
  if (pk.layer === 'bio') atlas.setBiomes(true);
  else if (pk.layer) atlas.setOverlay(pk.layer, true);
}
const layerParams = st => ({ ly: ['bio', 'labels', 'rivers'].filter(k => st[k]).join(',') || null, sq: st.sq === false ? '0' : null });

// Facet suggestions (themes, taxon groups, data types) for the search boxes.
function facetSuggestions(site, S) {
  const out = [];
  site.bio_groups.forEach((k, i) => out.push({ group: 'Taxon groups', label: glabel(k), sub: `biodiversity catalogue · ${fmt(S.bio.groups[k])} entries`, pick: { group: i }, test: q => glabel(k).toLowerCase().includes(q) || k.includes(q) }));
  site.themes.forEach((t, i) => out.push({ group: 'Themes', label: cap(t), sub: `geospatial catalogue · ${fmt(S.geo.themes[t])} entries`, pick: { theme: i }, test: q => t.toLowerCase().includes(q) }));
  return out;
}

// ---------------------------------------------------------------- map page
async function mapView(params, ctl) {
  const token = viewToken;
  document.title = 'GeoBio Atlas: a world map of geospatial and biodiversity datasets';
  app.innerHTML = `<section class="nums mini" aria-label="The catalogues in numbers"><div class="wrap" id="nums"></div></section>
    <section class="mapapp"><div class="mapcol"><div id="atlas" class="atlas"><div class="veil">Loading the map…</div></div><div class="ntray" id="ntray" hidden></div>
      <form class="msearch" id="mform" role="search"><label class="sr" for="mq">Search the datasets</label>
        <div class="qbox"><svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M15.5 15.5 21 21" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
        <input id="mq" autocomplete="off" placeholder="Datasets, places or species: bees, Chile, Quercus brantii…"><button class="btn accent sm" type="submit">Search</button></div>
        <div class="sug" id="sug" hidden role="listbox"></div><div class="fchips" id="fchips"></div></form></div>
    <aside class="mpanel" id="mpanel" aria-live="polite" aria-label="What is on the map"><p class="muted">Loading…</p></aside></section>`;
  let site, labels, meta, fp;
  try { [[site, labels, meta], fp] = await Promise.all([loadSite(), loadFootprints()]); }
  catch (e) { if (!stale(token)) app.querySelector('.veil').textContent = `The map data did not load (${e.message}).`; return; }
  if (stale(token)) return;
  const S = site.stats;
  app.querySelector('#nums').innerHTML = [[S.geo.entries + S.bio.entries, 'catalogue entries'], [site.located?.coordinates ?? meta.footprints, 'placed by coordinates'], [site.places_named, 'placed by place names'],
    [site.series_items, `items in ${fmt(S.geo.record_class.series)} series`], [S.geo.in_bio, 'in both catalogues']]
    .map(([n, l]) => `<div><b>${fmt(n)}</b><span class="muted">${esc(l)}</span></div>`).join('') + `<a href="#/dashboard">Browse by theme or taxon group →</a>`;

  const ctx = { fp, site, labels, meta, token, F: readFilter(params), mask: null, res: null, regionCounts: site.bio_keys.map(() => 0), taxon: null, P: null };
  ctx.panel = new Panel(app.querySelector('#mpanel'));
  const v = parseView(params.get('v'));
  let ex = null, moveTimer = 0;
  const writeUrl = () => {
    const vw = ctx.atlas.view(), p = filterParams({ ...ctx.F, bbox: null }, { v: `${vw.lat.toFixed(3)},${vw.lon.toFixed(3)},${vw.z}`, bm: ctx.atlas.st.base !== 'light' ? ctx.atlas.st.base : null, m: ctx.atlas.st.mode === 'regions' ? 'regions' : null, ...layerParams(ctx.atlas.st) });
    history.replaceState(null, '', hash('', p));
  };
  const ly = new Set((params.get('ly') || '').split(','));
  ctx.atlas = new Atlas(app.querySelector('#atlas'), {
    fp, labels, state: { view: v, base: params.get('bm') || 'light', mode: params.get('m') === 'regions' ? 'regions' : 'squares', sq: params.get('sq') !== '0', bio: ly.has('bio'), labels: ly.has('labels'), rivers: ly.has('rivers') },
    on: {
      click: info => ex.onClick(info),
      area: ring => ex.onArea(ring),
      place: row => { ctx.panel.stack.length = Math.min(1, ctx.panel.stack.length); ctx.panel.show(ex.place(row)); },
      move: () => { clearTimeout(moveTimer); moveTimer = setTimeout(() => { if (stale(token)) return; writeUrl(); if (onOverview(ctx)) ctx.panel.draw(); }, 250); },
      change: () => { writeUrl(); if (onOverview(ctx)) ctx.panel.draw(); },
    },
  });
  ex = explorer(ctx);
  const showOverview = () => { const r = ex.overview(); r.overview = true; ctx.panel.show(r, false); };
  // The niche comparison tray: two areas (ecoregions or drawn areas) set from the reports, compared in the panel.
  const trayEl = app.querySelector('#ntray');
  const openNiche = async () => {
    const grid = await loadEcoGrid(), eco = { at: (x, y) => ecoAt(grid, x, y) };
    ctx.panel.stack.length = Math.min(1, ctx.panel.stack.length);
    ctx.panel.show((el, back) => { nicheReport(el, { A: nicheState.A, B: nicheState.B, eco, back: back ? () => ctx.panel.back() : null }); });
  };
  const drawTray = () => {
    const { A, B } = nicheState;
    trayEl.hidden = !A && !B;
    if (trayEl.hidden) return;
    trayEl.innerHTML = `<b>Climatic niche of two areas</b><div class="slots">${[['A', A], ['B', B]].map(([k, x]) => `<div class="slot"><em>${k}</em><span>${x ? esc(x.name) : `<span class="muted">click a place or draw an area, then “as ${k}”</span>`}</span>${x ? `<button type="button" data-clear="${k}" aria-label="Remove area ${k}">×</button>` : ''}</div>`).join('')}</div>
      <button type="button" class="btn sm dark" id="ncomp"${A && B ? '' : ' disabled'}>Compare A and B</button>`;
    trayEl.querySelectorAll('[data-clear]').forEach(b => b.addEventListener('click', () => setNicheArea(b.dataset.clear, null)));
    trayEl.querySelector('#ncomp').addEventListener('click', openNiche);
  };
  nicheState.listeners.add(drawTray);
  drawTray();
  const chipsUi = () => {
    app.querySelector('#fchips').innerHTML = filterChips(ctx.F, index.meta, ctx.P).map(([label, p]) => `<a class="fchip" href="${hash('', p)}" title="Remove this filter">${esc(label)} <span aria-hidden="true">×</span></a>`).join('');
    app.querySelector('#mq').value = ctx.F.q;
  };
  // A place in the address: zoom to it and open it; a point: open its report.
  const openTargets = async p => {
    if (ctx.F.place && ctx.P) {
      const row = ctx.P.byKey.get(ctx.F.place);
      if (row) { if (!parseView(p.get('v')).z) ctx.atlas.fitBox(row.bbox, 8); ctx.panel.show(ex.place(row)); }
    }
    const pt = parsePt(p.get('pt'));
    if (pt) ex.onClick(ctx.atlas.infoAt(pt.lon, pt.lat));
  };
  const run = async () => {
    chipsUi();
    try { await applyFilter(ctx); } catch (e) { app.querySelector('#fchips').insertAdjacentHTML('beforeend', `<span class="small">The search index did not load (${esc(e.message)}).</span>`); }
    if (stale(token)) return;
    chipsUi();
    showOverview();
  };
  await run();
  if (stale(token)) return;
  await openTargets(params);
  ctl.update = p => {
    ctx.F = readFilter(p);
    const nv = parseView(p.get('v')), mode = p.get('m') === 'regions' ? 'regions' : 'squares', base = p.get('bm') || 'light', ly2 = new Set((p.get('ly') || '').split(','));
    if (nv.z !== undefined) ctx.atlas.map.setView([nv.lat, nv.lon], nv.z);
    if (mode !== ctx.atlas.st.mode) ctx.atlas.setMode(mode);
    if (base !== ctx.atlas.st.base) ctx.atlas.setBase(base);
    if (ly2.has('bio') !== !!ctx.atlas.st.bio) ctx.atlas.setBiomes(ly2.has('bio'));
    for (const k of ['labels', 'rivers']) if (ly2.has(k) !== !!ctx.atlas.st[k]) ctx.atlas.setOverlay(k, ly2.has(k));
    if ((p.get('sq') !== '0') !== ctx.atlas.st.sq) ctx.atlas.setSquares(p.get('sq') !== '0');
    ctx.atlas.highlightBox(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    run().then(() => { if (!stale(token)) openTargets(p); });
  };
  ctl.destroy = () => { nicheState.listeners.delete(drawTray); ctx.atlas.destroy(); };

  // Search box with suggestions: map layers, words of titles, groups and themes, places and species.
  const mq = app.querySelector('#mq'), sug = app.querySelector('#sug');
  attachSuggest(mq, sug, { facets: () => [...layerSuggestions(), ...facetSuggestions(site, S)], onPick: pk => {
    if (pk.layer || pk.base) { applyLayerPick(ctx.atlas, pk); mq.value = ''; writeUrl(); if (onOverview(ctx)) ctx.panel.draw(); return; }
    location.hash = hash('', pk.place ? { place: pk.place } : pk);
  } });
  app.querySelector('#mform').addEventListener('submit', e => { e.preventDefault(); sug.hidden = true; const q = mq.value.trim(); location.hash = hash('', q ? { q } : {}); });
}

// ---------------------------------------------------------------- search page (list, map, dashboard, publications)
async function searchView(p, ctl) {
  const token = viewToken, F = readFilter(p), tab = ['map', 'dashboard', 'publications', 'outside'].includes(p.get('tab')) ? p.get('tab') : 'list';
  document.title = 'Search the datasets · GeoBio Atlas';
  const tabs = [['list', 'List'], ['map', 'Map'], ['dashboard', 'Dashboard'], ['publications', 'Publications'], ['outside', 'Outside the catalogue']];
  app.innerHTML = `<section class="sbar"><div class="wrap">
    <form class="qform" id="sform" role="search"><label class="sr" for="sq">Search the datasets</label><div class="qbox"><input id="sq" autocomplete="off" value="${esc(F.q)}" placeholder="Search titles, keywords, themes, taxon groups and hosts, or a place or species"><button class="btn accent" type="submit">Search</button></div><div class="sug" id="ssug" hidden role="listbox"></div></form>
    <div class="fchips" id="schips"></div>
    <h1 id="stitle">Searching…</h1><p class="muted" id="ssub"></p>
    <nav class="tabs" aria-label="Views of the results">${tabs.map(([k, l]) => `<a href="${hash('search', filterParams(F, { tab: k === 'list' ? null : k }))}"${k === tab ? ' aria-current="page"' : ''}>${l}</a>`).join('')}</nav></div></section>
    <div class="wrap section split" style="padding-top:22px"><aside class="facets" id="facets" aria-label="Filters"></aside>
    <div class="results" id="results"><p class="muted">Loading the search index (about 2 MB the first time)…</p></div><aside class="side" id="side"></aside></div>`;
  const keep = { tab: tab === 'list' ? null : tab };
  const sq = app.querySelector('#sq');
  app.querySelector('#sform').addEventListener('submit', e => { e.preventDefault(); app.querySelector('#ssug').hidden = true; location.hash = hash('search', filterParams({ ...F, q: sq.value.trim() }, keep)); });
  let fp = null, inBox = null, res, P = null;
  try {
    const [site] = await loadSite();
    attachSuggest(sq, app.querySelector('#ssug'), { facets: () => [...layerSuggestions(), ...facetSuggestions(site, site.stats)], onPick: pk => {
      if (pk.layer || pk.base) { location.hash = hash('', pk.base ? { bm: pk.base } : { ly: pk.layer }); return; }
      location.hash = hash('search', filterParams({ ...F, q: pk.q ?? F.q, f: pk.group !== undefined ? { ...F.f, group: pk.group } : pk.theme !== undefined ? { ...F.f, theme: pk.theme } : F.f, place: pk.place || F.place }, keep)); } });
    fp = await loadFootprints();
    P = await loadPlaces().catch(() => null);
    if (F.bbox) {
      inBox = new Set();
      for (const id of entriesIn(fp, ...F.bbox)) { inBox.add(id); for (const b of fp.geo2bio.get(id) || []) inBox.add(b); }
    }
    const only = F.place ? await placeSet(F.place) : null;
    res = await index.run({ q: F.q, f: F.f, inBox, only, regions: F.regions });
    // An area without search words lists the most local datasets first, as the map panel does.
    if (F.bbox && !F.q) {
      const area = i => { const g = fp.first[i] >= 0 ? i : (fp.bio2geo.get(i) || [])[0], q = g === undefined ? -1 : fp.first[g]; return q >= 0 ? fp.area[q] : Infinity; };
      const key = new Map(res.ids.map(i => [i, area(i)]));
      res.ids.sort((a, b) => key.get(a) - key.get(b) || a - b);
      res.bySize = true;
    }
  } catch (e) { if (!stale(token)) app.querySelector('#results').innerHTML = `<p>The search index did not load (${esc(e.message)}).</p>`; return; }
  if (stale(token)) return;
  const m = index.meta, names = facetNames(m);
  app.querySelector('#schips').innerHTML = filterChips(F, m, P).map(([label, pp]) => `<a class="fchip" href="${hash('search', { ...pp, ...keep })}" title="Remove this filter">${esc(label)} <span aria-hidden="true">×</span></a>`).join('');
  app.querySelector('#stitle').textContent = res.missing || res.empty ? 'No match' : hasFilter(F) || F.bbox ? `${fmt(res.total)} entries` : `All ${fmt(res.total)} entries`;
  app.querySelector('#ssub').textContent = res.empty ? 'The words are too common or too short to search.' : res.missing ? `No entry contains “${res.missing}”. Try a shorter or different word.`
    : [F.q ? 'Every word must appear in the title or in the themes, taxon groups, data types, realms, keywords (geospatial entries), host or repository, or regions of an entry; descriptions are not searched.' : '',
      F.place ? 'Place: entries that name the place in their title, keywords, description or DataCite record, and entries whose small footprint lies in it.' : '',
      F.bbox ? 'Area: entries whose footprint overlaps it, with any biodiversity entry that shares the DOI of a geospatial one.' : '',
      F.regions.length ? 'Region: entries that name the region; global entries are left out.' : ''].filter(Boolean).join(' ');
  const facetKeys = [...FACETS, 'region'];
  app.querySelector('#facets').innerHTML = `<h2>Filter</h2>` + facetKeys.map(k => {
    const counts = [...(res.facets[k] || new Map()).entries()].filter(([v]) => names[k][v]).sort((a, b) => b[1] - a[1]).slice(0, 12);
    if (!counts.length) return '';
    return `<fieldset><legend>${FACET_TITLES[k]}</legend>${counts.map(([v, n]) => {
      const on = k === 'region' ? F.regions.length === 1 && F.regions[0] === names.region[v] : F.f[k] === v;
      return `<button type="button" data-k="${k}" data-v="${v}" aria-pressed="${on}"><span>${esc(names[k][v])}</span><span>${fmt(n)}</span></button>`;
    }).join('')}</fieldset>`;
  }).join('');
  app.querySelectorAll('#facets button').forEach(bt => bt.addEventListener('click', () => {
    const k = bt.dataset.k, v = +bt.dataset.v, f = { ...F.f };
    let regions = F.regions;
    if (k === 'region') regions = bt.getAttribute('aria-pressed') === 'true' ? [] : [names.region[v]];
    else if (f[k] === v) delete f[k]; else f[k] = v;
    location.hash = hash('search', filterParams({ ...F, f, regions }, keep));
  }));
  const out = app.querySelector('#results'), side = app.querySelector('#side');
  const taxon = taxonOf(F, m, P);
  const title = [F.q, F.place && P?.byKey.get(F.place)?.name].filter(Boolean).join(' ') || 'search results';

  if (tab === 'list') {
    out.innerHTML = res.total ? '<div id="sdl"></div><p class="shown" id="shown"></p><div id="cards"></div><button class="btn" type="button" id="more">Show 20 more</button>' : '<p>No datasets match. Remove a filter or change the words.</p>';
    let shown = 0;
    const more = async () => {
      const recs = await index.records(res.ids.slice(shown, shown + 20));
      if (stale(token)) return;
      shown += 20;
      out.querySelector('#cards').insertAdjacentHTML('beforeend', recs.map(card).join(''));
      out.querySelector('#shown').textContent = `Showing ${fmt(Math.min(shown, res.total))} of ${fmt(res.total)}, ${res.bySize ? 'smallest footprint first' : 'ranked by words in the title, then core set, citations and recency'}`;
      out.querySelector('#more').hidden = shown >= res.total;
    };
    if (res.total) {
      downloadBox(out.querySelector('#sdl'), { title, note: res.total > 20000 ? `All ${fmt(res.total)} results: this loads up to 41 MB of records.` : `All ${fmt(res.total)} results with their links.`,
        get: async prog => [{ title: `Search: ${title}`, ...(await entryRows(res.ids, 'search', prog)) }] });
      out.querySelector('#more').addEventListener('click', more);
      await more();
    }
    if (!stale(token)) sidePanel(taxon, side);
    return;
  }

  if (tab === 'dashboard') {
    side.innerHTML = '';
    const fc = k => [...(res.facets[k] || new Map()).entries()].filter(([v]) => names[k][v]).sort((a, b) => b[1] - a[1]);
    const chart = (k, color, n = 12) => barChart(fc(k).slice(0, n).map(([v, c]) => ({ label: names[k][v], n: c })), { color, total: res.total });
    const yrs = index.years(res.ids), by = {};
    let before = 0;
    for (const [c, n] of yrs) { if (!c) continue; const y = c + 1899; if (y < 2000) before += n; else by[String(y)] = n; }
    const cats = fc('cat'), geoN = (cats.find(c => c[0] === 1) || [0, 0])[1], bioN = (cats.find(c => c[0] === 2) || [0, 0])[1];
    let coords = 0;
    for (const i of res.ids) if (onMap(fp, i)) coords++;
    out.innerHTML = !res.total ? '<p>No datasets match.</p>' : `<div class="dash">
      <div class="dcard wide"><h3>By catalogue</h3>${barChart([{ label: 'Geospatial', n: geoN, color: COL[1] }, { label: 'Biodiversity', n: bioN, color: COL[2] }].filter(t => t.n), { total: res.total })}</div>
      <div class="dcard wide"><h3>By publication year</h3>${yearChart(yearCols(by, before), COL[1])}<p class="small muted">${fmt(yrs.get(0) || 0)} entries give no year, or an implausible one.</p></div>
      <div class="dcard"><h3>Where they are</h3>${barChart([{ label: 'With coordinates (on the map)', n: coords }, { label: 'Without coordinates', n: res.total - coords }], { total: res.total })}<div id="dplaces2"><p class="small muted">Counting the places named…</p></div></div>
      ${geoN ? `<div class="dcard"><h3>Themes (geospatial)</h3>${chart('theme', COL[1])}</div><div class="dcard"><h3>Data types (geospatial)</h3>${chart('gtype', COL[1])}</div>` : ''}
      ${bioN ? `<div class="dcard"><h3>Taxon groups (biodiversity)</h3>${chart('group', COL[2])}</div><div class="dcard"><h3>Data types (biodiversity)</h3>${chart('btype', COL[2])}</div>` : ''}
      <div class="dcard"><h3>Regions named</h3>${chart('region', COL[2], 15)}</div>
      <div class="dcard"><h3>Licence</h3>${chart('lic', COL[1])}</div><div class="dcard"><h3>Access</h3>${chart('acc', COL[1])}</div></div>`;
    bindTips(out);
    if (res.total) countriesChart(res, out.querySelector('#dplaces2'), token);
    return;
  }

  if (tab === 'publications') {
    side.innerHTML = '';
    publications(F, res, out, token, title);
    return;
  }

  if (tab === 'outside') {
    side.innerHTML = '';
    outsideTab(F, taxon, out, token);
    return;
  }

  // map tab
  const [site, labels, meta] = await loadSite();
  if (stale(token)) return;
  out.innerHTML = `<div id="satlas" class="atlas tabmap"></div><p class="small muted" id="mnote"></p>`;
  side.innerHTML = '<div class="mpanel side-panel" id="spanel"></div>';
  const ctx = { fp, site, labels, meta, token, F, res, P, mask: geoMask(fp, res.ids), resMask: resMask(res), regionCounts: regionCounts(site, res), taxon };
  ctx.panel = new Panel(side.querySelector('#spanel'));
  let ex = null, moveTimer = 0;
  ctx.atlas = new Atlas(out.querySelector('#satlas'), { fp, labels, state: { view: parseView(p.get('v')) }, on: {
    click: info => ex.onClick(info),
    place: row => { ctx.panel.stack.length = Math.min(1, ctx.panel.stack.length); ctx.panel.show(ex.place(row)); },
    move: () => { clearTimeout(moveTimer); moveTimer = setTimeout(() => { if (!stale(token) && onOverview(ctx)) ctx.panel.draw(); }, 250); },
    change: () => { if (onOverview(ctx)) ctx.panel.draw(); } } });
  ctl.destroy = () => ctx.atlas.destroy();
  ex = explorer(ctx);
  ctx.atlas.setMask(ctx.mask);
  ctx.atlas.setRegionCounts(ctx.regionCounts);
  placeCounts(ctx).then(({ P: P2, counts }) => { if (!stale(token)) ctx.atlas.setPlaces(P2.rows, counts); }).catch(() => {});
  if (F.bbox) ctx.atlas.fitBox(F.bbox, 14);
  else if (F.place && P?.byKey.get(F.place)) ctx.atlas.fitBox(P.byKey.get(F.place).bbox, 8);
  let mapped = 0;
  for (const i of res.ids) if (onMap(fp, i)) mapped++;
  out.querySelector('#mnote').textContent = `${fmt(mapped)} of the ${fmt(res.total)} matching entries have coordinates and are drawn as squares; circles count those without coordinates that name a place. Click anywhere on the map for everything known there.`;
  const r = ex.overview(); r.overview = true; ctx.panel.show(r, false);
}

// Records outside the catalogue: Zenodo and DataCite for the search words, 25 and 100 at a time, and for a searched
// species or other taxon the GBIF datasets that hold its records.
async function outsideTab(F, taxon, out, token) {
  const q = [F.q].filter(Boolean).join(' ');
  if (!q) { out.innerHTML = '<p>Type words to search Zenodo and DataCite as well as the catalogue.</p>'; return; }
  out.innerHTML = `<p class="muted">Datasets, software, images and videos that match <b>${esc(q)}</b> in Zenodo and DataCite, which publish new records every day; they are not in the catalogue releases and have not been screened. Records with coordinates are marked.</p>
    <div id="otx"></div><div id="olive"></div><div id="odl"></div>`;
  const { livePager } = await import('./livesearch.js?v=ba8c7c8315');
  const { got } = livePager(out.querySelector('#olive'), q, { esc, fmt, zenSize: 25, dcSize: 100 });
  downloadBox(out.querySelector('#odl'), { title: `outside the catalogue ${q}`, note: 'The records listed so far from each service.', get: async () => ['zenodo', 'datacite'].map(k => ({
    title: k === 'zenodo' ? 'Zenodo' : 'DataCite', columns: [['title', 'Title'], ['year', 'Year'], ['type', 'Type'], ['who', 'Creators'], ['doi', 'DOI'], ['url', 'Link'], ['places', 'Coordinates (W S E N)'], ['placeNames', 'Places named']],
    rows: got[k].map(it => ({ ...it, places: it.places.map(b => b.join(' ')).join('; '), placeNames: it.placeNames.join('; ') })) })) });
  if (taxon && typeof taxon !== 'object') {
    const el = out.querySelector('#otx');
    try {
      const m = await gsp.match(taxon);
      if (!m.usageKey || m.matchType === 'NONE' || m.matchType === 'HIGHERRANK' || stale(token)) return;
      const td = await taxonDatasets(m.usageKey);
      if (stale(token)) return;
      let shown = 0;
      el.innerHTML = `<h4 class="lhead">GBIF datasets with records of <em>${esc(m.canonicalName || taxon)}</em> <span class="muted">${fmt(td.datasets.length)}${td.datasets.length >= 1000 ? '+' : ''} datasets, ${fmt(td.count)} records</span></h4><ul class="llist" id="otl"></ul><button class="btn sm" type="button" id="otm">Show 25 more</button><div id="otdl"></div>`;
      const more = async () => {
        const part = td.datasets.slice(shown, shown + 25), t = await gdatasets.titles(part.map(x => x.key));
        if (stale(token)) return;
        el.querySelector('#otl').insertAdjacentHTML('beforeend', part.map((x, j) => `<li><a href="https://www.gbif.org/dataset/${esc(x.key)}" target="_blank" rel="noopener">${esc(t[j]?.title || x.key)}</a><span class="small muted">${fmt(x.n)} records${t[j]?.publishingOrganizationTitle ? ` · ${esc(t[j].publishingOrganizationTitle)}` : ''}${t[j]?.doi ? ` · doi:${esc(t[j].doi)}` : ''}</span></li>`).join(''));
        shown += part.length;
        el.querySelector('#otm').hidden = shown >= td.datasets.length;
      };
      el.querySelector('#otm').addEventListener('click', more);
      await more();
      downloadBox(el.querySelector('#otdl'), { title: `GBIF datasets ${m.canonicalName || taxon}`, note: 'All datasets with their numbers of records; titles are asked for 25 at a time, so a long list takes a while.', get: async prog => {
        const rows = [];
        for (let i = 0; i < td.datasets.length; i += 25) {
          const part = td.datasets.slice(i, i + 25), t = await gdatasets.titles(part.map(x => x.key));
          part.forEach((x, j) => rows.push({ title: t[j]?.title || '', n: x.n, key: x.key, doi: t[j]?.doi || '', url: `https://www.gbif.org/dataset/${x.key}` }));
          prog?.(`${fmt(Math.min(td.datasets.length, i + 25))} of ${fmt(td.datasets.length)}`);
        }
        return [{ title: 'GBIF datasets', columns: [['title', 'Dataset'], ['n', 'Records of the taxon'], ['key', 'GBIF dataset key'], ['doi', 'DOI'], ['url', 'Link']], rows }];
      } });
    } catch (e) { if (!stale(token)) el.innerHTML = `<p class="small muted">GBIF did not answer (${esc(e.message)}).</p>`; }
  }
}

// Countries named or located by the entries of a search (dashboard).
async function countriesChart(res, el, token) {
  try {
    const [P, M] = await Promise.all([loadPlaces(), loadMembers()]);
    if (stale(token)) return;
    const mask = resMask(res), items = [];
    for (const r of P.rows) {
      if (r.kind !== 'country') continue;
      let n = 0;
      for (let k = M.off[r.i]; k < M.off[r.i + 1]; k++) if (mask[Math.floor(M.vals[k] / 16)]) n++;
      if (n) items.push({ label: r.name, n, href: hash('search', { q: '', place: r.key }) });
    }
    items.sort((a, b) => b.n - a.n);
    el.innerHTML = `<h3 style="margin-top:14px">Countries (named or with coordinates in them)</h3>${barChart(items.slice(0, 15), { color: COL[1] })}`;
    bindTips(el);
  } catch (e) { el.innerHTML = ''; }
}

// Publications: papers that the catalogues link to the datasets found, and journal articles that Crossref finds
// for the search words.
async function publications(F, res, out, token, title) {
  out.innerHTML = `<h2 class="pubh">Papers linked to these datasets</h2><p class="small muted">Papers that the catalogues record as related to the 300 highest-ranked results (DataCite and the catalogue sources), with their metadata from Crossref.</p><div id="plinked"><p class="small muted">Loading…</p></div>
    <h2 class="pubh">Journal articles found by the search words</h2><p class="small muted">${F.q ? `Crossref search for “${esc(F.q)}”, journal articles only (preprints and other posted content are left out), most relevant first.` : 'Enter search words to find articles.'}</p><div id="pfound"></div><div id="pdl"></div>`;
  const lists = {};
  const item = (x, extra = '') => `<article class="card pub"><h3><a href="https://doi.org/${esc(x.doi)}" target="_blank" rel="noopener">${esc(x.title || x.doi)}</a></h3>
    <p class="meta">${esc([x.authors.slice(0, 3).join('; ') + (x.authors.length > 3 ? ' et al.' : ''), x.year, x.journal].filter(Boolean).join(' · '))}</p>
    <div class="foot"><span>doi:${esc(x.doi)}</span>${x.cited ? `<span>${fmt(x.cited)} citations (Crossref)</span>` : ''}${extra}<a href="https://doi.org/${esc(x.doi)}" target="_blank" rel="noopener">Open ↗</a></div></article>`;
  const linkedEl = out.querySelector('#plinked');
  try {
    const recs = await index.records(res.ids.slice(0, 300));
    if (stale(token)) return;
    const by = new Map();
    for (const r of recs) for (const d of r.papers || []) { if (!by.has(d)) by.set(d, []); by.get(d).push(r.id); }
    const dois = [...by.keys()].slice(0, 150);
    const papers = dois.length ? await crossref.byDois(dois) : [];
    if (stale(token)) return;
    papers.sort((a, b) => (by.get(b.doi)?.length || 0) - (by.get(a.doi)?.length || 0) || b.cited - a.cited);
    lists.linked = papers.map(x => ({ ...x, datasets: (by.get(x.doi) || []).join('; ') }));
    linkedEl.innerHTML = papers.length ? papers.slice(0, 40).map(x => item(x, `<span>linked to ${(by.get(x.doi) || []).slice(0, 3).map(id => `<a href="#/dataset/${id}">${id}</a>`).join(', ')}${(by.get(x.doi) || []).length > 3 ? ' …' : ''}</span>`)).join('') + (papers.length > 40 ? `<p class="small muted">And ${fmt(papers.length - 40)} more in the download.</p>` : '')
      : '<p class="small muted">The catalogues record no related papers for these results.</p>';
  } catch (e) { linkedEl.innerHTML = `<p class="small muted">Crossref did not answer (${esc(e.message)}).</p>`; }
  const foundEl = out.querySelector('#pfound');
  if (F.q) {
    let offset = 0;
    lists.found = [];
    const more = async () => {
      try {
        const r = await crossref.search(F.q, offset, 20);
        if (stale(token)) return;
        offset += r.items.length;
        lists.found.push(...r.items);
        foundEl.querySelector('.btn')?.remove();
        foundEl.insertAdjacentHTML('beforeend', (offset === r.items.length ? `<p class="small">${fmt(r.total)} journal articles in Crossref.</p>` : '') + r.items.map(x => item(x)).join('') + (offset < r.total ? '<button class="btn" type="button">Show 20 more</button>' : ''));
        foundEl.querySelector('.btn')?.addEventListener('click', more);
      } catch (e) { foundEl.innerHTML = `<p class="small muted">Crossref did not answer (${esc(e.message)}).</p>`; }
    };
    await more();
  }
  const cols = [['title', 'Title'], ['authors', 'Authors'], ['year', 'Year'], ['journal', 'Journal'], ['volume', 'Volume'], ['issue', 'Issue'], ['pages', 'Pages'], ['doi', 'DOI'], ['cited', 'Citations (Crossref)'], ['datasets', 'Linked datasets']];
  downloadBox(out.querySelector('#pdl'), { title: `papers ${title}`, note: 'The papers shown on this page.', get: async () => [
    { title: 'Papers linked to the datasets', columns: cols, rows: (lists.linked || []).map(x => ({ ...x, kind: 'paper' })) },
    { title: 'Journal articles found', columns: cols, rows: (lists.found || []).map(x => ({ ...x, kind: 'paper' })) }] });
}

function card(r) {
  const chips = (r.cat === 1 ? r.tags.map(cap) : r.tags.map(glabel)).slice(0, 3).map(t => `<span class="chip${r.cat === 2 ? ' g' : ''}">${esc(t)}</span>`)
    .concat((r.cat === 1 ? r.types.map(cap) : r.types.filter(t => t !== 'unclassified').map(tlabel)).slice(0, 2).map(t => `<span class="chip${r.cat === 2 ? ' g' : ''}">${esc(t)}</span>`))
    .concat(r.regions.slice(0, 3).map(t => `<span class="chip">${esc(t)}</span>`)).join('');
  const first = (r.creators || '').split(';')[0].trim(), more = (r.creators || '').includes(';') || / et al\.$/.test(r.creators || '');
  const meta = [r.cat === 1 ? 'Geospatial' : 'Biodiversity', first ? first + (more && !/ et al\.$/.test(first) ? ' et al.' : '') : '', r.year, r.host].filter(Boolean).map(esc).join(' · ');
  const issue = r.issue ? `<p class="issue">Known issue: ${esc(r.issue)}</p>` : '';
  return `<article class="card"><h3><a href="#/dataset/${r.id}">${esc(r.title)}</a></h3><p class="meta">${meta}</p><div class="chips">${chips}</div>${issue}
    <div class="foot"><span>${esc(r.lic)}</span><span>${esc(cap(r.acc))}</span>${r.cit ? `<span>${fmt(r.cit)} citations reported by ${esc(r.citSource)}</span>` : ''}${r.papers?.length ? `<span>${r.papers.length} related paper${r.papers.length > 1 ? 's' : ''}</span>` : ''}<a href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener">Open at source ↗</a></div></article>`;
}

async function sidePanel(name, el) {
  const token = viewToken;
  if (!el) return;
  if (name && typeof name === 'object') {
    const n = await gsp.occurrences(name.keys).catch(() => null);
    if (stale(token)) return;
    el.innerHTML = `<div class="panel"><h2>Species records for ${esc(name.label.toLowerCase())}</h2><p class="small muted" style="margin:0 0 10px">The families ${esc(name.names)}.</p>
      <div class="tiles"><div class="tile"><b>${n === null ? '?' : fmt(n)}</b><span>occurrence records in GBIF</span></div></div>
      <div class="links"><a class="pill" href="${hash('', { group: index.meta.groups.indexOf('bees') })}">Show on the map</a><a class="pill" href="https://www.gbif.org/occurrence/search?${tkParam(name.keys, 'taxon_key').slice(1)}" target="_blank" rel="noopener">Search in GBIF ↗</a></div></div>`;
    return;
  }
  if (!name) { el.innerHTML = '<div class="panel small"><h2>Species records</h2><p class="muted" style="margin:0">Search a group of organisms (such as birds or bees) or a scientific name (such as Apis mellifera) to see live counts from GBIF and iNaturalist, and for plants their botanical areas on the map.</p></div>'; return; }
  el.innerHTML = `<div class="panel"><h2>Species records for ${esc(name)}</h2><p class="muted small">Asking GBIF and iNaturalist…</p></div>`;
  try {
    const m = await gsp.match(name);
    if (stale(token)) return;
    if (!m.usageKey || m.matchType === 'NONE' || m.matchType === 'HIGHERRANK') { el.innerHTML = `<div class="panel small"><p class="muted" style="margin:0">GBIF has no name match for “${esc(name)}”.</p></div>`; return; }
    const [count, t] = await Promise.all([gsp.occurrences(m.usageKey), inaturalist.taxon(m.canonicalName || name).catch(() => null)]);
    if (stale(token)) return;
    el.innerHTML = `<div class="panel"><h2>Species records for ${esc(m.canonicalName || name)}</h2><p class="small muted" style="margin:0 0 10px">${esc(cap(String(m.rank || '').toLowerCase()))}, GBIF taxon key ${m.usageKey}${t ? `, iNaturalist taxon ${t.id}` : ''}</p>
      <div class="tiles"><div class="tile"><b>${fmt(count)}</b><span>occurrence records in GBIF</span></div>${t ? `<div class="tile"><b>${fmt(t.rg)}</b><span>research-grade observations on iNaturalist</span></div>` : ''}</div>
      <p class="small muted">Live counts. Research-grade iNaturalist observations with an open licence are also shared with GBIF, so the two overlap.</p>
      <div class="links"><a class="pill" href="${hash('', { q: m.canonicalName || name })}">Show on the map</a><a class="pill" href="https://www.gbif.org/occurrence/search?taxon_key=${m.usageKey}" target="_blank" rel="noopener">Search in GBIF ↗</a>${t ? `<a class="pill" href="https://www.inaturalist.org/observations?taxon_id=${t.id}" target="_blank" rel="noopener">Search in iNaturalist ↗</a>` : ''}</div>
      <h3>Download with a citable DOI in R</h3><pre class="code">library(rgbif)\n# needs a GBIF account: GBIF_USER, GBIF_PWD and GBIF_EMAIL in .Renviron\nocc_download(pred("taxonKey", ${m.usageKey}), format = "SIMPLE_CSV")</pre></div>`;
  } catch (e) { el.innerHTML = `<div class="panel small"><p class="muted" style="margin:0">GBIF or iNaturalist did not answer (${esc(e.message)}).</p></div>`; }
}

// ---------------------------------------------------------------- dashboard
async function dashboardView() {
  const token = viewToken;
  document.title = 'Dashboard · GeoBio Atlas';
  app.innerHTML = '<div class="wrap section"><p class="muted">Loading…</p></div>';
  let site, meta;
  try { [site, , meta] = await loadSite(); } catch (e) { if (!stale(token)) app.innerHTML = `<div class="wrap section"><p>The site data did not load (${esc(e.message)}).</p></div>`; return; }
  if (stale(token)) return;
  const G = site.stats.geo, B = site.stats.bio, L = site.located || {};
  const tiles = list => `<div class="dtiles">${list.map(([n, l]) => `<div><b>${fmt(n)}</b><span>${esc(l)}</span></div>`).join('')}</div>`;
  const chart = (obj, color, label = cap, n = 50, total = 0, href = null) => barChart(topItems(obj, label, n, href), { color, total });
  const searchHref = (k, names) => v => { const i = names.indexOf(v); return i >= 0 ? hash('search', { [k]: i }) : null; };
  app.innerHTML = `<section class="pagehead"><div class="wrap"><h1>Dashboard</h1><p class="lead">What the two catalogues hold, where the entries are, and by theme, taxon group, data type, year, licence, access and source. Counts come from the releases; an entry can carry several themes, groups or types.</p></div></section>
  <section class="wrap section browse" aria-labelledby="browseh"><h2 class="dh" id="browseh"><i style="background:${COL[1]}"></i>Browse the map by theme or taxon group</h2>
    <p class="muted">Each link opens the map with one theme of the geospatial catalogue or one taxon group of the biodiversity catalogue.</p>
    <div class="cols"><div><h3>Themes</h3><div class="chipset">${site.themes.map((t, i) => `<a class="chip2" href="${hash('', { theme: i })}">${esc(cap(t))}<span>${fmt(G.themes[t])}</span></a>`).join('')}</div></div>
      <div><h3>Taxon groups</h3><div class="chipset">${site.bio_groups.map((k, i) => `<a class="chip2 g" href="${hash('', { group: i })}">${esc(glabel(k))}<span>${fmt(B.groups[k])}</span></a>`).join('')}</div></div></div></section>
  <section class="wrap section"><h2 class="dh"><i style="background:#1a4a2a"></i>Where the entries are</h2>
    ${tiles([[meta.geo_footprints, 'geospatial entries with a bounding box or point'], [meta.bio_footprints, 'biodiversity entries with points or boxes of their own (DataCite record or field sites)'], [meta.bio_with_drawn_twin, 'biodiversity entries placed by the geospatial entry with the same DOI'], [L.named_only || 0, 'further entries that name a country, state, landform, sea or ecoregion'], [L.region_only || 0, 'further entries that only name a continent, sea or ocean'], [L.global || 0, 'global entries'], [L.unplaced || 0, 'entries with no place at all']])}
    <div class="dash"><div class="dcard"><h3>Countries named by the most entries without coordinates</h3>${chart(L.countries || {}, COL[1], x => x, 20)}</div>
      <div class="dcard"><h3>Landforms, seas and ecoregions named most</h3>${chart(L.regions_named || {}, COL[2], x => x, 20)}</div></div></section>
  <section class="band"><div class="wrap section"><h2 class="dh"><i style="background:${COL[1]}"></i>Geospatial catalogue, release 1.0.0</h2>
    ${tiles([[G.entries, 'entries'], [meta.geo_footprints, 'entries with a footprint'], [G.extent.global || 0, 'global entries'], [site.series_items, 'items inside series entries'], [G.core, 'entries in the core set']])}
    <div class="dash">
      <div class="dcard wide"><h3>Entries per publication year</h3>${yearChart(yearCols(G.years.by_year, G.years.before_2000), COL[1])}<p class="small muted">Not shown: ${fmt(G.years.missing)} entries without a year and ${fmt(G.years.implausible)} with an implausible year.</p></div>
      <div class="dcard"><h3>Themes</h3>${chart(G.themes, COL[1], cap, 50, G.entries, searchHref('theme', site.themes))}</div>
      <div class="dcard"><h3>Data types</h3>${chart(G.data_types, COL[1], cap, 50, G.entries)}</div>
      <div class="dcard"><h3>Hosts (the 15 largest)</h3>${chart(G.hosts, COL[1], x => x, 15, G.entries)}</div>
      <div class="dcard"><h3>Harvest sources</h3>${chart(G.sources, COL[1], x => x.replace(/_/g, ' '), 50, G.entries)}</div>
      <div class="dcard"><h3>Licence</h3>${chart(G.licence, COL[1], x => x, 50, G.entries)}</div>
      <div class="dcard"><h3>Access</h3>${chart(G.access, COL[1], cap, 50, G.entries)}</div>
      <div class="dcard"><h3>Extent</h3>${chart(G.extent, COL[1], cap, 50, G.entries)}</div>
      <div class="dcard"><h3>Spatial resolution</h3>${chart(G.resolution_class, COL[1], x => x, 50, G.entries)}</div>
    </div></div></section>
  <section class="wrap section"><h2 class="dh"><i style="background:${COL[2]}"></i>Biodiversity catalogue, release 1.0.1</h2>
    ${tiles([[B.entries, 'entries'], [meta.bio_footprints, 'entries with points or boxes from DataCite'], [B.with_region, 'entries that name a region'], [B.global, 'global entries'], [B.core, 'entries in the core set']])}
    <div class="dash">
      <div class="dcard wide"><h3>Entries per publication year</h3>${yearChart(yearCols(B.years.by_year, B.years.before_2000), COL[2])}<p class="small muted">Not shown: ${fmt(B.years.missing)} entries without a year and ${fmt(B.years.implausible)} with an implausible year.</p></div>
      <div class="dcard"><h3>Taxon groups</h3>${chart(B.groups, COL[2], glabel, 50, B.entries, searchHref('group', site.bio_groups))}</div>
      <div class="dcard"><h3>Data types</h3>${chart(B.data_types, COL[2], tlabel, 50, B.entries)}</div>
      <div class="dcard"><h3>Regions named</h3>${chart(B.regions, COL[2], x => x, 50, B.entries)}</div>
      <div class="dcard"><h3>Repositories (the 15 largest)</h3>${chart(B.repositories, COL[2], x => x, 15, B.entries)}</div>
      <div class="dcard"><h3>Realm</h3>${chart(B.realms, COL[2], cap, 50, B.entries)}</div>
      <div class="dcard"><h3>Licence</h3>${chart(B.licence, COL[2], x => x, 50, B.entries)}</div>
      <div class="dcard"><h3>Access</h3>${chart(B.access, COL[2], x => cap(x.replace(/_/g, ' ')), 50, B.entries)}</div>
      <div class="dcard"><h3>Extent</h3>${chart(B.extent, COL[2], cap, 50, B.entries)}</div>
    </div></div></section>`;
  bindTips(app);
}

// ---------------------------------------------------------------- dataset page
async function datasetView(id, ctl) {
  const token = viewToken;
  app.innerHTML = `<div class="wrap section"><p class="muted">Loading ${esc(id)}…</p></div>`;
  const idx = Index.indexOf(id);
  const [r] = idx === null ? [] : await index.records([idx]).catch(() => []);
  if (stale(token)) return;
  if (!r) { app.innerHTML = `<div class="wrap section"><h1>No entry ${esc(id)}</h1><p><a href="#/search">Search the catalogues</a></p></div>`; return; }
  document.title = `${r.title} · GeoBio Atlas`;
  const fp = await loadFootprints().catch(() => null);
  if (stale(token)) return;
  const geoIds = fp && r.cat === 2 ? fp.bio2geo.get(r.i) || [] : [];
  const own = fp ? partsOf(fp, r.i) : [];
  const boxes = own.length ? own : (fp ? geoIds.map(g => footprint(fp, g)).filter(Boolean) : []), box = boxes[0] || null;
  const twins = fp ? (r.cat === 1 ? (fp.geo2bio.get(r.i) || []).map(b => 'BDC-' + String(b - GEO_N).padStart(6, '0')) : geoIds.map(g => 'GDC' + String(g).padStart(7, '0'))) : [];
  const sim = r.title.split(/\s+/).filter(w => w.length > 4).slice(0, 3).join(' ');
  const labels = r.cat === 1 ? r.tags.map(cap) : r.tags.map(glabel), types = r.cat === 1 ? r.types.map(cap) : r.types.map(tlabel);
  const rows = [['Entry', `${r.id} in the ${r.cat === 1 ? 'geospatial catalogue, release 1.0.0' : 'biodiversity catalogue, release 1.0.1'}`],
    ['Link', `<a href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener">${esc(r.doi ? 'doi:' + r.doi : r.url)}</a>`], ['Creators', esc(r.creators || 'not stated')],
    [r.cat === 1 ? 'Host and year' : 'Repository and year', esc([r.host || 'host not stated', r.year && r.odd ? r.year + ' (implausible year, as published)' : r.year].filter(Boolean).join(', '))],
    ['Record class', esc(r.cls)], [r.cat === 1 ? 'Themes' : 'Taxon groups', esc(labels.join(', ') || 'none assigned')], ['Data types', esc(types.join(', ') || 'none assigned')],
    ...(r.cat === 1 ? [['Resolution', esc(r.res)], ['Period covered', esc(r.period || 'not stated')], ['Bounding box', r.placeholder ? 'W 0, S 0, E 0, N 0 in the source record (a placeholder; not on the map)' : r.bbox ? esc(`W ${r.bbox[0]}, S ${r.bbox[1]}, E ${r.bbox[2]}, N ${r.bbox[3]}`) : 'none']] : [['Realm', esc((r.realms || []).join(', ') || 'not stated')], ['Coordinates', fp?.meta.extra_sites?.[r.id] ? `${own.length} boxes around its field sites, from ${esc(fp.meta.extra_sites[r.id])}` : own.length ? `${own.length} point${own.length > 1 ? 's or boxes' : ''} from the DataCite record` : 'none in the DataCite record']]),
    ['Extent and regions', esc([r.ext, r.regions.join(', ')].filter(Boolean).join(' · '))], ['Places named', '<span id="dplaces">…</span>'], ['Licence and access', esc(`${r.lic} · ${r.acc}`)], [`Citations (${r.citSource}, at harvest)`, fmt(r.cit)],
    ...(twins.length ? [['Also listed as', twins.slice(0, 20).map(t => `<a href="#/dataset/${t}">${t}</a>`).join(', ') + (twins.length > 20 ? ` and ${fmt(twins.length - 20)} more` : '')]] : []), ...(r.issue ? [['Known issue', `<strong class="warn">${esc(r.issue)}</strong>`]] : [])];
  const rcode = r.cat === 1 ? `library(geodatacat)\ngd_download()   # once: the full release\nx <- gd_catalogue()\nx[x$entry_id == "${r.id}", ]`
    : `library(biodatacat)\nbd_download()   # once: the full release\nx <- bd_catalogue()\nx[x$entry_id == "${r.id}", ]`;
  const centre = box ? [((box[1] + box[3]) / 2).toFixed(4), (((box[0] + (box[0] > box[2] ? box[2] + 360 : box[2])) / 2 + 540) % 360 - 180).toFixed(4)] : null;
  app.innerHTML = `<div class="wrap section" style="padding-top:22px"><nav aria-label="Breadcrumb" class="small muted crumb"><a href="#/search">Search</a> › ${esc(r.id)}</nav>
    <div class="split" style="gap:32px"><div class="main" style="flex-basis:600px">
      <p class="eyebrow" style="color:${COL[r.cat]}">${r.cat === 1 ? 'Geospatial dataset' : 'Biodiversity dataset'}${labels.length ? ' · ' + esc(labels.slice(0, 3).join(', ')) : ''}</p>
      <h1 class="dtitle">${esc(r.title)}</h1>
      <p class="muted">${esc([r.creators, r.year, r.host].filter(Boolean).join(' · '))}</p>
      <div class="btnrow"><a class="btn accent" href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener">Open the dataset${r.host ? ' at ' + esc(r.host) : ''} ↗</a>
        <button class="btn" type="button" id="citeBtn">Cite this dataset</button>${centre ? `<a class="btn" href="${hash('', { v: `${centre[0]},${centre[1]},8`, pt: `${centre[0]},${centre[1]}` })}">What else is there</a>` : ''}${sim ? `<a class="btn" href="${hash('search', { q: sim })}">Similar datasets</a>` : ''}</div>
      <div class="live" id="citeBox" hidden></div>
      <h2>Description</h2><div id="desc"><p class="muted">${r.doi ? 'Asking DataCite…' : 'The catalogue record has no description; open the dataset for details.'}</p></div>
      <h2>Catalogue record</h2><table class="t"><tbody>${rows.map(([k, v]) => `<tr><th scope="row">${k}</th><td>${v}</td></tr>`).join('')}</tbody></table>
      ${r.papers?.length ? '<h2>Related papers</h2><div id="dpapers"><p class="small muted">Asking Crossref…</p></div>' : ''}
      <h2>Find it again in R</h2><pre class="code">${esc(rcode)}</pre></div>
    <aside class="dside"><div class="panel"><h2>Where the metadata place it</h2><div id="mini" class="mini"></div><p class="small muted" id="whereNote"></p></div>
      <div class="panel" id="dcPanel"><h2>From DataCite, live</h2><p class="small muted" style="margin:0">${r.doi ? 'Loading…' : 'This entry has no DOI.'}</p></div></aside></div></div>`;
  let citation = `${r.creators ? r.creators + ' ' : ''}(${r.year && !r.odd ? r.year : 'n.d.'}). ${r.title}.${r.host ? ' ' + r.host + '.' : ''} ${r.url}`;
  app.querySelector('#citeBtn').addEventListener('click', () => { const b = app.querySelector('#citeBox'); b.hidden = !b.hidden; b.textContent = citation; });
  const mini = miniMap(app.querySelector('#mini'), boxes.slice(0, 50));
  ctl.destroy = () => { mini.stop(); mini.remove(); };
  placesLine(r.i).then(h => { const x = app.querySelector('#dplaces'); if (x) x.innerHTML = h; }).catch(() => { const x = app.querySelector('#dplaces'); if (x) x.textContent = 'not loaded'; });
  if (r.papers?.length) crossref.byDois(r.papers).then(ps => {
    const el = app.querySelector('#dpapers');
    if (!el) return;
    const known = new Set(ps.map(x => x.doi));
    el.innerHTML = ps.map(x => `<p class="paper"><a href="https://doi.org/${esc(x.doi)}" target="_blank" rel="noopener">${esc(x.title || x.doi)}</a><br><span class="small muted">${esc([x.authors.slice(0, 3).join('; ') + (x.authors.length > 3 ? ' et al.' : ''), x.year, x.journal].filter(Boolean).join(' · '))}</span></p>`).join('')
      + r.papers.filter(d => !known.has(d)).map(d => `<p class="paper"><a href="https://doi.org/${esc(d)}" target="_blank" rel="noopener">doi:${esc(d)}</a></p>`).join('');
  }).catch(() => { const el = app.querySelector('#dpapers'); if (el) el.innerHTML = r.papers.map(d => `<p class="paper"><a href="https://doi.org/${esc(d)}" target="_blank" rel="noopener">doi:${esc(d)}</a></p>`).join(''); });
  // A box that the source gives but the map leaves out is known to be wrong; DataCite holds the same coordinates.
  const notDrawn = r.cat === 1 && !!r.bbox && !r.placeholder && r.ext !== 'global' && !box;
  const wrong = r.issue && /swapped|wrong sign|far from/.test(r.issue) ? ' The box is known to be wrong; see the known issue.' : '';
  app.querySelector('#whereNote').textContent = r.placeholder ? 'The source record gives (0, 0, 0, 0) as its box, a placeholder, so the entry is not on the map.'
    : own.length > 1 ? (fp?.meta.extra_sites?.[r.id] ? `The red marks are the ${own.length} boxes around its field sites (fields grouped by 0.5° cell).` : `The red marks are the ${own.length} points or boxes of the DataCite record.`)
    : box && box[0] === box[2] && box[1] === box[3] ? 'The red circle marks the point given by the source.' + wrong
    : box ? (r.cat === 2 && !own.length ? `The red outline${boxes.length > 1 ? 's are the bounding boxes' : ' is the bounding box'} of the same dataset in the geospatial catalogue.` : 'The red outline is the bounding box given by the source.') + wrong
    : r.cat === 2 ? (r.regions.length ? `The record names ${r.regions.join(', ')} but gives no coordinates.` : 'The record gives no coordinates.') : r.ext === 'global' ? 'A global dataset.' : r.bbox ? 'The box is not drawn because it is known to be wrong; see the known issue.' : 'The record gives no bounding box.';
  if (!r.doi) return;
  try {
    const a = await datacite.doi(r.doi);
    if (stale(token)) return;
    const desc = (a.descriptions || []).find(d => d.description)?.description || '';
    app.querySelector('#desc').innerHTML = desc ? `<p class="desc">${esc(desc.replace(/<[^>]+>/g, '').slice(0, 1500))}${desc.length > 1500 ? '…' : ''}</p>` : '<p class="muted">DataCite has no description for this DOI.</p>';
    const cr = (a.creators || []).map(c => c.name).filter(Boolean);
    if (cr.length) citation = `${cr.slice(0, 10).join('; ')}${cr.length > 10 ? ' et al.' : ''} (${a.publicationYear}). ${(a.titles || [])[0]?.title || r.title}${a.version ? ' (Version ' + a.version + ')' : ''}. ${a.publisher?.name || a.publisher || ''}. https://doi.org/${r.doi}`;
    const subj = (a.subjects || []).map(s => s.subject).filter(Boolean).slice(0, 14);
    const places = (a.geoLocations || []).map(gl => gl.geoLocationPlace).filter(Boolean).slice(0, 8);
    // locations of the live record, drawn only where the build would use them and the entry has no known problem
    const extra = own.length || r.issue ? [] : (a.geoLocations || []).flatMap(gl => {
      const pt = gl.geoLocationPoint, bx = gl.geoLocationBox, out = [];
      if (pt && Number.isFinite(+pt.pointLongitude) && Number.isFinite(+pt.pointLatitude)) out.push([+pt.pointLongitude, +pt.pointLatitude, +pt.pointLongitude, +pt.pointLatitude]);
      if (bx && [bx.westBoundLongitude, bx.southBoundLatitude, bx.eastBoundLongitude, bx.northBoundLatitude].every(v => Number.isFinite(+v))) out.push([+bx.westBoundLongitude, +bx.southBoundLatitude, +bx.eastBoundLongitude, +bx.northBoundLatitude]);
      return out;
    }).map(x => dcUsable(x, fp?.meta?.screen)).filter(Boolean);
    app.querySelector('#dcPanel').innerHTML = `<h2>From DataCite, live</h2>
      <div class="tiles"><div class="tile"><b>${fmt(a.citationCount)}</b><span>citations</span></div><div class="tile"><b>${fmt(a.viewCount)}</b><span>views</span></div></div>
      <p class="small" style="margin:0 0 6px">${esc([a.types?.resourceTypeGeneral, a.publicationYear, a.publisher?.name || a.publisher].filter(Boolean).join(' · '))}</p>
      ${subj.length ? `<div class="chips">${subj.map(s => `<span class="chip">${esc(s)}</span>`).join('')}</div>` : ''}
      ${places.length ? `<p class="small" style="margin:8px 0 0">Places in the record: ${esc(places.join('; '))}</p>` : ''}
      ${extra.length ? `<p class="small muted" style="margin:6px 0 0">${extra.length} geographic location${extra.length > 1 ? 's' : ''} in the DataCite record${notDrawn ? ', not drawn because they hold the known error of the box' : ', drawn as dashed outlines on the map'}.</p>` : ''}`;
    if (extra.length && !notDrawn) mini.addBoxes(extra);
  } catch (e) {
    if (stale(token)) return;
    if (!/HTTP 404/.test(e.message)) {
      app.querySelector('#desc').innerHTML = '<p class="muted">DataCite did not answer. Open the dataset for its description.</p>';
      app.querySelector('#dcPanel').innerHTML = '<h2>From DataCite, live</h2><p class="small muted" style="margin:0">DataCite did not answer.</p>';
      return;
    }
    // not a DataCite DOI: ask Crossref, which registers the DOIs of journal articles and of some data papers
    try {
      const w = await crossref.work(r.doi);
      if (stale(token)) return;
      app.querySelector('#desc').innerHTML = w.abstract ? `<p class="desc">${esc(w.abstract.slice(0, 1500))}${w.abstract.length > 1500 ? '…' : ''}</p><p class="small muted">Abstract from Crossref.</p>` : '<p class="muted">Crossref has no abstract for this DOI. Open the dataset for its description.</p>';
      if (w.authors.length) citation = `${w.authors.slice(0, 10).join('; ')}${w.authors.length > 10 ? ' et al.' : ''} (${w.year}). ${w.title || r.title}. ${[w.journal, w.volume].filter(Boolean).join(', ')}${w.issue ? `(${w.issue})` : ''}${w.pages ? ', ' + w.pages : ''}. https://doi.org/${r.doi}`;
      app.querySelector('#dcPanel').innerHTML = `<h2>From Crossref, live</h2>
        <div class="tiles"><div class="tile"><b>${fmt(w.cited)}</b><span>citations (Crossref)</span></div></div>
        <p class="small" style="margin:0 0 6px">${esc([w.type.replace(/-/g, ' '), w.year, w.journal || w.publisher].filter(Boolean).join(' · '))}</p>
        ${w.subjects.length ? `<div class="chips">${w.subjects.slice(0, 12).map(x => `<span class="chip">${esc(x)}</span>`).join('')}</div>` : ''}`;
    } catch (e2) {
      if (stale(token)) return;
      app.querySelector('#desc').innerHTML = '<p class="muted">Neither DataCite nor Crossref has a record of this DOI. Open the dataset for its description.</p>';
      app.querySelector('#dcPanel').innerHTML = '<h2>Live metadata</h2><p class="small muted" style="margin:0">Neither DataCite nor Crossref has a record of this DOI.</p>';
    }
  }
}

// ---------------------------------------------------------------- about (text in content/about.html)
async function aboutView() {
  const token = viewToken;
  document.title = 'About · GeoBio Atlas';
  let html, site, meta;
  try { [html, [site, , meta]] = await Promise.all([getText('content/about.html'), loadSite()]); }
  catch (e) { if (!stale(token)) app.innerHTML = `<div class="wrap section"><p>The page did not load (${esc(e.message)}).</p></div>`; return; }
  if (stale(token)) return;
  app.innerHTML = html;
  const S = site.stats, L = site.located || {};
  const values = {
    geo_entries: S.geo.entries, bio_entries: S.bio.entries, all_entries: S.geo.entries + S.bio.entries, footprints: meta.footprints, geo_footprints: meta.geo_footprints,
    bio_footprints: meta.bio_footprints, points: meta.points, in_bio: S.geo.in_bio, bio_with_twin: meta.bio_with_twin, bio_with_drawn_twin: meta.bio_with_drawn_twin,
    geo_global: meta.left_out.global_entries, geo_no_box: meta.left_out.no_box, placeholder: meta.left_out.placeholder_boxes, wrong_box: meta.left_out.wrong_box,
    wide_crossing: meta.left_out.wide_crossing_box, antimeridian_gap: meta.left_out.antimeridian_gap_box, geo_left_out: meta.left_out.total,
    wide_crossing_deg: meta.screen ? `${meta.screen.wide_crossing}°` : '', near_full_deg: meta.screen ? `${meta.screen.near_full_width}°` : '', gap_deg: meta.screen ? `${meta.screen.antimeridian_gap}°` : '', edge_deg: meta.screen ? `${180 - meta.screen.antimeridian_edge}°` : '', corner: meta.left_out.corner_points, line: meta.left_out.antimeridian_lines,
    bio_with_region: S.bio.with_region, bio_global: S.bio.global, bio_no_region: S.bio.no_region, series_items: site.series_items, pathogens: site.pathogens.n,
    pathogens_no_term: site.pathogens.no_term, named_only: L.named_only, region_only: L.region_only, global_all: L.global, unplaced: L.unplaced, places_named: site.places_named,
    datacite_records: meta.bio_datacite?.records_with_points_or_boxes, plants_species: site.plants?.species, plants_areas: site.plants?.areas,
    precision_read: L.precision?.read, precision_correct: L.precision?.correct, precision_wrong: L.precision?.wrong,
    agree_entries: L.agreement?.entries, agree_pct: L.agreement?.entries ? `${(100 * L.agreement.touch / L.agreement.entries).toFixed(1)}%` : '', agree_near: L.agreement?.within_1_degree,
    agree_near_deg: L.agreement?.near_degrees !== undefined ? `${L.agreement.near_degrees}°` : '', screen_listed: L.screen?.listed, screen_wrong: L.screen?.wrong,
    screen_unclear: L.screen?.unclear, screen_entries_wrong: L.screen?.entries_wrong, screen_near_deg: L.screen ? `${L.screen.near_degrees}°` : '',
  };
  app.querySelectorAll('[data-stat]').forEach(el => { const v = values[el.dataset.stat]; if (v !== undefined && v !== null) el.textContent = typeof v === 'number' ? fmt(v) : v; });
}

// ---------------------------------------------------------------- router
function route() {
  const h = location.hash.replace(/^#\/?/, ''), [path, qs] = h.split('?'), params = new URLSearchParams(qs || '');
  const page = path.startsWith('search') ? 'search' : path.startsWith('dataset/') ? 'dataset' : path.startsWith('about') ? 'about' : path.startsWith('dashboard') ? 'dashboard' : 'map';
  document.querySelectorAll('.top nav a').forEach(a => { if (a.dataset.page === (page === 'dataset' ? 'search' : page)) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  if (page === 'map' && current?.page === 'map' && current.update) { current.update(params); return; }
  viewToken++;
  try { current?.destroy?.(); } catch (e) { /* the map was already removed */ }
  current = { page };
  document.body.dataset.page = page;
  tip.hidden = true;
  window.scrollTo(0, 0);
  if (page === 'search') searchView(params, current);
  else if (page === 'dataset') { let id = path.slice(8); try { id = decodeURIComponent(id); } catch (e) { /* keep the raw text */ } datasetView(id, current); }
  else if (page === 'about') aboutView();
  else if (page === 'dashboard') dashboardView();
  else mapView(params, current);
}
window.addEventListener('hashchange', route);
route();
